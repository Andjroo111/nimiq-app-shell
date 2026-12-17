import { afterEach, describe, expect, test } from 'bun:test';
import { init as initMiniAppSdk } from '@nimiq/mini-app-sdk';
import { resumablePay } from './resumable-pay';
import { createSendLock } from './send-lock';
import { MiniAppBackend, type MiniAppProvider } from './miniapp-backend';
import { HubBackend, type HubClient } from './hub-backend';
import type { StorageLike } from './pending-tx';
import type { ConfirmAttempt } from './pay-then-confirm';

const A = 'NQ45 78MF K2AA NREJ B39U YLRH C8B3 7S1X MH44';
const H = 'a'.repeat(64);
const mem = (): StorageLike => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};
const page = (storage: StorageLike, id: string) => createSendLock({ storage, session: null, instanceId: id });
const sleep = async () => {};
const answers = (...a: ConfirmAttempt[]) => {
  let i = 0;
  return async (): Promise<ConfirmAttempt> => a[Math.min(i++, a.length - 1)]!;
};

describe('resumablePay', () => {
  test('happy path: lock before send, handle saved, released on paid', async () => {
    const storage = mem();
    const lock = page(storage, 'p');
    let stateAtSend = '';
    const r = await resumablePay({
      lock,
      intent: 'o1',
      owner: A,
      send: async () => {
        stateAtSend = lock.status(A).state;
        return H;
      },
      confirm: answers({ status: 'ok' }),
      sleep,
    });
    expect(stateAtSend).toBe('sending');
    expect(r).toEqual({ state: 'paid', handle: H, resumed: false });
    expect(lock.status(A).state).toBe('idle');
  });

  test('reload after the wallet answered: resumes on the saved hash, never sends', async () => {
    const storage = mem();
    const r1 = await resumablePay({ lock: page(storage, 'before'), intent: 'o1', owner: A, send: async () => H, confirm: answers({ status: 'pending' }), attempts: 2, sleep });
    expect(r1).toMatchObject({ state: 'pending', handle: H, resumed: false });

    let sends = 0;
    const seen: string[] = [];
    const r2 = await resumablePay({
      lock: page(storage, 'after'),
      intent: 'o1',
      owner: A,
      send: async () => {
        sends++;
        return 'b'.repeat(64);
      },
      confirm: async (h) => {
        seen.push(h);
        return { status: 'ok' };
      },
      sleep,
    });
    expect(sends).toBe(0);
    expect(seen).toEqual([H]);
    expect(r2).toEqual({ state: 'paid', handle: H, resumed: true });
    expect(page(storage, 'x').status(A).state).toBe('idle');
  });

  test('reload while the wallet was open: ambiguous, no send, lock kept', async () => {
    const storage = mem();
    page(storage, 'dead').begin('o1', A);
    let sends = 0;
    const r = await resumablePay({ lock: page(storage, 'now'), intent: 'o1', owner: A, send: async () => (sends++, H), confirm: answers({ status: 'ok' }), sleep });
    expect(sends).toBe(0);
    expect(r.state).toBe('ambiguous');
    expect(page(storage, 'y').status(A).state).toBe('ambiguous');
  });

  test('ambiguous plus a lookup that finds the tx: adopts it and confirms, no send', async () => {
    const storage = mem();
    page(storage, 'dead').begin('o1', A);
    let sends = 0;
    const r = await resumablePay({
      lock: page(storage, 'now'),
      intent: 'o1',
      owner: A,
      send: async () => (sends++, H),
      lookup: async () => H,
      confirm: answers({ status: 'ok' }),
      sleep,
    });
    expect(sends).toBe(0);
    expect(r).toEqual({ state: 'paid', handle: H, resumed: true });
  });

  test('a lookup that finds nothing or throws stays ambiguous', async () => {
    for (const lookup of [async () => null, async () => '', async () => { throw new Error('down'); }]) {
      const storage = mem();
      page(storage, 'dead').begin('o1', A);
      const r = await resumablePay({ lock: page(storage, 'now'), intent: 'o1', owner: A, send: async () => H, lookup, confirm: answers({ status: 'ok' }), sleep });
      expect(r.state).toBe('ambiguous');
    }
  });

  test('wallet approved but returned no hash: ambiguous, not failed, lock kept', async () => {
    const storage = mem();
    const r = await resumablePay({ lock: page(storage, 'p'), intent: 'o1', owner: A, send: async () => '', confirm: answers({ status: 'ok' }), sleep });
    expect(r.state).toBe('ambiguous');
    expect(page(storage, 'reloaded').status(A).state).toBe('ambiguous');
  });

  test('a send error after the broadcast could have happened is ambiguous', async () => {
    const storage = mem();
    const r = await resumablePay({ lock: page(storage, 'p'), intent: 'o1', owner: A, send: async () => { throw new Error('WebView closed'); }, confirm: answers({ status: 'ok' }), sleep });
    expect(r.state).toBe('ambiguous');
  });

  test('cancel and pre-sign refusal release the lock', async () => {
    const storage = mem();
    const lock = page(storage, 'p');
    expect((await resumablePay({ lock, intent: 'o1', owner: A, send: async () => { throw { code: 4001, message: 'User rejected' }; }, confirm: answers({ status: 'ok' }), sleep })).state).toBe('cancelled');
    expect(lock.status(A).state).toBe('idle');
    expect((await resumablePay({ lock, intent: 'o1', owner: A, send: async () => { throw new Error('Insufficient balance'); }, confirm: answers({ status: 'ok' }), sleep })).state).toBe('failed');
    expect(lock.status(A).state).toBe('idle');
  });

  test('a rejected confirmation releases the lock', async () => {
    const lock = page(mem(), 'p');
    const r = await resumablePay({ lock, intent: 'o1', owner: A, send: async () => H, confirm: answers({ status: 'fail', error: 'wrong amount' }), sleep });
    expect(r).toEqual({ state: 'rejected', handle: H, error: 'wrong amount' });
    expect(lock.status(A).state).toBe('idle');
  });

  test('another intent in flight for this wallet: locked, no send', async () => {
    const storage = mem();
    page(storage, 'other-tab').begin('o1', A);
    let sends = 0;
    const r = await resumablePay({ lock: page(storage, 'p'), intent: 'o2', owner: A, send: async () => (sends++, H), confirm: answers({ status: 'ok' }), sleep });
    expect(sends).toBe(0);
    expect(r.state).toBe('locked');
  });

  test('a throwing onStatus does not change the outcome', async () => {
    const r = await resumablePay({
      lock: page(mem(), 'p'),
      intent: 'o1',
      owner: A,
      send: async () => H,
      confirm: answers({ status: 'ok' }),
      onStatus: () => {
        throw new Error('ui');
      },
      sleep,
    });
    expect(r.state).toBe('paid');
  });

  test('MiniAppBackend cancels and pre-send refusals release the lock while unclear errors stay ambiguous', async () => {
    const providerError = (type: string, message: string, code?: number) =>
      Object.assign(new Error(message), { name: 'NimiqProviderError', type, code });

    const makeProvider = (over: Partial<MiniAppProvider>): MiniAppProvider => ({
      listAccounts: async () => [A],
      sendBasicTransaction: async () => 'ser',
      sendBasicTransactionWithData: async () => 'ser',
      sign: async () => ({ publicKey: 'ab'.repeat(32), signature: 'cd'.repeat(64) }),
      ...over,
    });

    // 1. SDK 0.2 PERMISSION_DENIED with code 4001 -> cancelled, lock released
    {
      const lock = page(mem(), 'p');
      const be = new MiniAppBackend({
        provider: makeProvider({
          sendBasicTransaction: async () => { throw providerError('PERMISSION_DENIED', 'Request failed', 4001); },
        }),
      });
      const r = await resumablePay({
        lock, intent: 'o-perm', owner: A,
        send: () => be.pay({ recipient: A, valueLuna: 100 }).then((x) => x.txHash),
        confirm: answers({ status: 'ok' }), sleep,
      });
      expect(r.state).toBe('cancelled');
      expect(lock.status(A).state).toBe('idle');
    }

    // 2. Legacy { error: { type: 'USER_REJECTED', message: 'Request rejected' } } -> cancelled, lock released
    {
      const lock = page(mem(), 'p');
      const be = new MiniAppBackend({
        provider: makeProvider({
          sendBasicTransaction: async () => ({ error: { type: 'USER_REJECTED', message: 'Request rejected' } }),
        }),
      });
      const r = await resumablePay({
        lock, intent: 'o-rej', owner: A,
        send: () => be.pay({ recipient: A, valueLuna: 100 }).then((x) => x.txHash),
        confirm: answers({ status: 'ok' }), sleep,
      });
      expect(r.state).toBe('cancelled');
      expect(lock.status(A).state).toBe('idle');
    }

    // 3. Shell pre-send consensus timeout -> failed, lock released
    {
      const lock = page(mem(), 'p');
      let t = 0;
      const be = new MiniAppBackend({
        provider: makeProvider({ isConsensusEstablished: async () => false }),
        consensusTimeoutMs: 100,
        sendReadyClock: { sleep: async () => { t += 200; }, now: () => t, pollMs: 50, graceMs: 0 },
      });
      const r = await resumablePay({
        lock, intent: 'o-sync', owner: A,
        send: () => be.pay({ recipient: A, valueLuna: 100 }).then((x) => x.txHash),
        confirm: answers({ status: 'ok' }), sleep,
      });
      expect(r.state).toBe('failed');
      expect(lock.status(A).state).toBe('idle');
    }

    // 4. Shell pre-send non-text data refusal -> failed, lock released
    {
      const lock = page(mem(), 'p');
      const be = new MiniAppBackend({ provider: makeProvider({}) });
      const r = await resumablePay({
        lock, intent: 'o-data', owner: A,
        send: () => be.pay({ recipient: A, valueLuna: 100, data: new Uint8Array([0xff, 0xfe]) }).then((x) => x.txHash),
        confirm: answers({ status: 'ok' }), sleep,
      });
      expect(r.state).toBe('failed');
      expect(lock.status(A).state).toBe('idle');
    }

    // 5. HubBackend disconnected refusal -> failed, lock released
    {
      const lock = page(mem(), 'p');
      const hub = new HubBackend({
        client: {
          chooseAddress: async () => ({ address: A, label: 'A' }),
          signTransaction: async () => ({ serializedTx: '', hash: '' }),
          checkout: async () => ({ serializedTx: '', hash: '' }),
          signMessage: async () => ({ signer: A, signerPublicKey: new Uint8Array(32), signature: new Uint8Array(64) }),
        } as HubClient,
      });
      const r = await resumablePay({
        lock, intent: 'o-hub', owner: A,
        send: () => hub.pay({ recipient: A, valueLuna: 100 }).then((x) => x.txHash),
        confirm: answers({ status: 'ok' }), sleep,
      });
      expect(r.state).toBe('failed');
      expect(lock.status(A).state).toBe('idle');
    }

    // 6. Truly unclear provider errors must stay ambiguous and keep the lock
    for (const err of [
      providerError('NETWORK_ERROR', 'Request failed', -32000),
      providerError('INTERNAL_ERROR', 'Something went wrong', -32603),
      new Error('WebView closed'),
    ]) {
      const lock = page(mem(), 'p');
      const be = new MiniAppBackend({
        provider: makeProvider({
          sendBasicTransaction: async () => { throw err; },
        }),
      });
      const r = await resumablePay({
        lock, intent: 'o-unclear', owner: A,
        send: () => be.pay({ recipient: A, valueLuna: 100 }).then((x) => x.txHash),
        confirm: answers({ status: 'ok' }), sleep,
      });
      expect(r.state).toBe('ambiguous');
      expect(lock.status(A).state).not.toBe('idle');
    }
  });
});

describe('resumablePay through real @nimiq/mini-app-sdk init()', () => {
  afterEach(() => {
    delete (globalThis as any).window;
  });

  async function runTwoTaps(
    firstSend: () => Promise<unknown>,
    opts: { rawDirect?: boolean } = {},
  ) {
    let sends = 0;
    const raw: MiniAppProvider = {
      listAccounts: async () => [A],
      sendBasicTransaction: async () => {
        sends++;
        if (sends === 1) return (await firstSend()) as string;
        return 'ser-second-send';
      },
      sendBasicTransactionWithData: async () => 'ser',
      sign: async () => ({ publicKey: 'ab'.repeat(32), signature: 'cd'.repeat(64) }),
    };

    let provider: MiniAppProvider;
    if (opts.rawDirect) {
      provider = raw;
    } else {
      (globalThis as any).window = { nimiq: raw };
      provider = (await initMiniAppSdk({ timeout: 200 })) as unknown as MiniAppProvider;
    }

    const be = new MiniAppBackend({ provider });
    const lock = page(mem(), 'p');
    const tap = () =>
      resumablePay({
        lock,
        intent: 'o-sdk',
        owner: A,
        send: () => be.pay({ recipient: A, valueLuna: 100 }).then((x) => x.txHash),
        confirm: answers({ status: 'ok' }),
        sleep,
      });

    const first = await tap();
    const lockAfterFirst = lock.status(A).state;
    const second = await tap();
    return { first, lockAfterFirst, second, sends };
  }

  test('non-refusal code or type with cancel-like text stays ambiguous and blocks a second tap', async () => {
    const cases: Array<[string, () => Promise<unknown>, boolean?]> = [
      ['NETWORK_ERROR {code:-32000, message:"Canceled"}', async () => { throw { code: -32000, message: 'Canceled' }; }],
      ['NETWORK_ERROR {code:-32000, message:"cancelled"}', async () => { throw { code: -32000, message: 'cancelled' }; }],
      ['NETWORK_ERROR {code:-32000, message:"Request rejected"}', async () => { throw { code: -32000, message: 'Request rejected' }; }],
      ['NETWORK_ERROR {code:-32000, message:"Rejected."}', async () => { throw { code: -32000, message: 'Rejected.' }; }],
      ['INTERNAL_ERROR {code:-32603, message:"cancelled"}', async () => { throw { code: -32603, message: 'cancelled' }; }],
      ['INTERNAL_ERROR NimiqProviderError "cancelled"', async () => { throw Object.assign(new Error('cancelled'), { name: 'NimiqProviderError', type: 'INTERNAL_ERROR' }); }],
      ['legacy returned {error:{type:"NETWORK_ERROR", message:"Canceled"}} via init()', async () => ({ error: { type: 'NETWORK_ERROR', message: 'Canceled' } })],
      ['legacy returned {error:{type:"NETWORK_ERROR", message:"Request rejected"}} via init()', async () => ({ error: { type: 'NETWORK_ERROR', message: 'Request rejected' } })],
      ['legacy returned {error:{type:"INTERNAL_ERROR", message:"cancelled"}} via init()', async () => ({ error: { type: 'INTERNAL_ERROR', message: 'cancelled' } })],
      ['legacy returned {error:{type:"NETWORK_ERROR", message:"Canceled"}} raw provider', async () => ({ error: { type: 'NETWORK_ERROR', message: 'Canceled' } }), true],
      ['plain prefixed error without type or code (main behavior)', async () => { throw new Error('Nimiq Pay: Canceled'); }],
    ];

    for (const [label, firstSend, rawDirect] of cases) {
      const r = await runTwoTaps(firstSend, { rawDirect });
      expect(r.first.state, label).toBe('ambiguous');
      expect(r.lockAfterFirst, label).not.toBe('idle');
      expect(r.second.state, label).toBe('ambiguous');
      expect(r.sends, label).toBe(1);
    }
  });

  test('explicit refusal type or code 4001 and untyped main cancels release the lock for a second tap', async () => {
    const cases: Array<[string, () => Promise<unknown>]> = [
      ['code 4001 PERMISSION_DENIED', async () => { throw { code: 4001, message: 'Request failed' }; }],
      ['string code "4001" without user text', async () => { throw { code: '4001', message: 'Request failed' }; }],
      ['string code "ACTION_REJECTED" without user text', async () => { throw { code: 'ACTION_REJECTED', message: 'Request failed' }; }],
      ['"User rejected the request" with code -32603', async () => { throw { code: -32603, message: 'User rejected the request' }; }],
      ['"User rejected the request" with code -32000', async () => { throw { code: -32000, message: 'User rejected the request' }; }],
      ['"User rejected the request" with string code "4001"', async () => { throw { code: '4001', message: 'User rejected the request' }; }],
      ['"User rejected the request" with string code "ACTION_REJECTED"', async () => { throw { code: 'ACTION_REJECTED', message: 'User rejected the request' }; }],
      ['legacy returned {error:{type:"INTERNAL_ERROR", message:"User rejected the request"}}', async () => ({ error: { type: 'INTERNAL_ERROR', message: 'User rejected the request' } })],
      ['"User denied the transaction" with code -32603', async () => { throw { code: -32603, message: 'User denied the transaction' }; }],
      ['"User cancelled" with code -32000', async () => { throw { code: -32000, message: 'User cancelled' }; }],
      ['"Request rejected by user" returned as INTERNAL_ERROR', async () => ({ error: { type: 'INTERNAL_ERROR', message: 'Request rejected by user' } })],
      ['legacy returned {error:{type:"USER_REJECTED", message:"Request rejected"}}', async () => ({ error: { type: 'USER_REJECTED', message: 'Request rejected' } })],
      ['untyped Error("Cancelled") (main behavior)', async () => { throw new Error('Cancelled'); }],
      ['untyped Error("User rejected the request") (main behavior)', async () => { throw new Error('User rejected the request'); }],
    ];

    for (const [label, firstSend] of cases) {
      const r = await runTwoTaps(firstSend);
      expect(r.first.state, label).toBe('cancelled');
      expect(r.lockAfterFirst, label).toBe('idle');
      expect(r.second.state, label).toBe('paid');
      expect(r.sends, label).toBe(2);
    }
  });

  test('text saying the transaction was sent, broadcast or is pending always stays locked', async () => {
    const cases: Array<[string, () => Promise<unknown>]> = [
      ['code 4001 with tx was sent', async () => { throw { code: 4001, message: 'User rejected after transaction was sent' }; }],
      ['string code "4001" with tx broadcast', async () => { throw { code: '4001', message: 'User cancelled; transaction was broadcast' }; }],
      ['string code "ACTION_REJECTED" with tx pending', async () => { throw { code: 'ACTION_REJECTED', message: 'User denied while transaction is pending' }; }],
      ['legacy USER_REJECTED with tx broadcast', async () => ({ error: { type: 'USER_REJECTED', message: 'User rejected, tx already broadcast' } })],
      ['code -32603 with user rejected + tx sent', async () => { throw { code: -32603, message: 'User rejected, transaction was sent' }; }],
      ['untyped Error with user cancelled + tx pending', async () => { throw new Error('User cancelled; transaction is pending'); }],
      ['code 4001 with payment was sent', async () => { throw { code: 4001, message: 'Payment was sent' }; }],
      ['code 4001 with transaction was broadcast', async () => { throw { code: 4001, message: 'Transaction was broadcast' }; }],
      ['code 4001 with payment is pending', async () => { throw { code: 4001, message: 'Payment is pending' }; }],
      ['code 4001 with negated + plain sent', async () => { throw { code: 4001, message: 'no transaction was sent; previous transaction was sent' }; }],
      ['code 4001 with not sent + plain broadcast', async () => { throw { code: 4001, message: 'not sent, transaction was broadcast' }; }],
      ['code 4001 with could not be sent + plain pending', async () => { throw { code: 4001, message: 'could not be sent; payment is pending' }; }],
      ['code 4001 with was not broadcast + plain sent', async () => { throw { code: 4001, message: 'was not broadcast, tx sent' }; }],
      ['code 4001 with never sent + plain pending', async () => { throw { code: 4001, message: 'never sent, transaction is pending' }; }],
      ['code 4001 with pending request + plain sent', async () => { throw { code: 4001, message: 'rejected the pending request, transaction was sent' }; }],
      ['code 4001 with pending request + plain pending', async () => { throw { code: 4001, message: 'rejected the pending request; payment is pending' }; }],
      ['code 4001 with comma after No + plain sent', async () => { throw { code: 4001, message: 'No, transaction was sent' }; }],
    ];

    for (const [label, firstSend] of cases) {
      const r = await runTwoTaps(firstSend);
      expect(r.first.state, label).toBe('ambiguous');
      expect(r.lockAfterFirst, label).not.toBe('idle');
      expect(r.second.state, label).toBe('ambiguous');
      expect(r.sends, label).toBe(1);
    }
  });

  test('clear refusals with negated sent/broadcast text or "pending request" release the lock for a second tap', async () => {
    const cases: Array<[string, () => Promise<unknown>]> = [
      ['code 4001 with "no transaction was sent"', async () => { throw { code: 4001, message: 'no transaction was sent' }; }],
      ['code 4001 with "User rejected: no transaction was sent"', async () => { throw { code: 4001, message: 'User rejected: no transaction was sent' }; }],
      ['code 4001 with "not sent"', async () => { throw { code: 4001, message: 'Transaction not sent' }; }],
      ['code 4001 with "could not be sent"', async () => { throw { code: 4001, message: 'Transaction could not be sent' }; }],
      ['code 4001 with "was not broadcast"', async () => { throw { code: 4001, message: 'Transaction was not broadcast' }; }],
      ['code 4001 with "never sent"', async () => { throw { code: 4001, message: 'Transaction never sent' }; }],
      ['code 4001 with "rejected the pending request"', async () => { throw { code: 4001, message: 'rejected the pending request' }; }],
      ['code 4001 with "User rejected the pending request"', async () => { throw { code: 4001, message: 'User rejected the pending request' }; }],
      ['code -32603 with "User rejected: transaction could not be sent"', async () => { throw { code: -32603, message: 'User rejected: transaction could not be sent' }; }],
      ['legacy USER_REJECTED with "Rejected the pending request; no transaction was sent"', async () => ({ error: { type: 'USER_REJECTED', message: 'Rejected the pending request; no transaction was sent' } })],
    ];

    for (const [label, firstSend] of cases) {
      const r = await runTwoTaps(firstSend);
      expect(r.first.state, label).toBe('cancelled');
      expect(r.lockAfterFirst, label).toBe('idle');
      expect(r.second.state, label).toBe('paid');
      expect(r.sends, label).toBe(2);
    }
  });
});
