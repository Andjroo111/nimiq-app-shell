import { afterEach, describe, expect, test } from 'bun:test';
import { init as initMiniAppSdk } from '@nimiq/mini-app-sdk';
import { payThenConfirm, type ConfirmAttempt } from './pay-then-confirm';
import { MiniAppBackend, type MiniAppProvider } from './miniapp-backend';

const fast = { sleep: async () => {}, delayMs: 0 };

describe('payThenConfirm', () => {
  test('sends once, persists before confirming, pays on ok', async () => {
    const order: string[] = [];
    let sends = 0;
    const answers: ConfirmAttempt[] = [{ status: 'pending' }, { status: 'pending', progress: '2 of 10' }, { status: 'ok' }];
    const r = await payThenConfirm({
      ...fast,
      send: async () => (sends++, order.push('send'), 'tx1'),
      onSent: (h) => void order.push(`save:${h}`),
      confirm: async () => (order.push('confirm'), answers.shift()!),
    });
    expect(r).toEqual({ state: 'paid', handle: 'tx1' });
    expect(sends).toBe(1);
    expect(order.slice(0, 3)).toEqual(['send', 'save:tx1', 'confirm']);
  });

  test('running out of attempts is pending, never failed, and never resends', async () => {
    let sends = 0;
    const r = await payThenConfirm({ ...fast, attempts: 3, send: async () => (sends++, 'tx'), confirm: async () => ({ status: 'pending' }) });
    expect(r).toMatchObject({ state: 'pending', handle: 'tx' });
    expect(sends).toBe(1);
  });

  test('send errors: cancel, PENDING:, and a real refusal', async () => {
    expect(await payThenConfirm({ ...fast, send: async () => { throw new Error('User rejected the request'); }, confirm: async () => ({ status: 'ok' }) })).toEqual({ state: 'cancelled' });
    expect((await payThenConfirm({ ...fast, send: async () => { throw new Error('PENDING: propagating'); }, confirm: async () => ({ status: 'ok' }) })).state).toBe('pending');
    expect(await payThenConfirm({ ...fast, send: async () => { throw new Error('insufficient balance'); }, confirm: async () => ({ status: 'ok' }) })).toEqual({ state: 'failed', error: 'insufficient balance' });
  });

  test('an empty handle may still have sent: pending, no confirm calls', async () => {
    let confirms = 0;
    const r = await payThenConfirm({ ...fast, send: async () => '', confirm: async () => (confirms++, { status: 'ok' }) });
    expect(r.state).toBe('pending');
    expect(confirms).toBe(0);
  });

  test('a fail is rejected; a throwing confirm or onSent does not end the flow', async () => {
    expect(await payThenConfirm({ ...fast, send: async () => 'tx', confirm: async () => ({ status: 'fail', error: 'wrong amount' }) })).toEqual({ state: 'rejected', handle: 'tx', error: 'wrong amount' });
    let n = 0;
    const r = await payThenConfirm({
      ...fast,
      send: async () => 'tx',
      onSent: () => { throw new Error('quota'); },
      confirm: async () => { if (n++ === 0) throw new Error('503'); return { status: 'ok' }; },
    });
    expect(r.state).toBe('paid');
  });

  test('bad options throw before anything is sent', async () => {
    let sends = 0;
    await expect(payThenConfirm({ send: async () => (sends++, 'tx'), confirm: async () => ({ status: 'ok' }), attempts: 0 })).rejects.toThrow();
    await expect(payThenConfirm({ send: async () => (sends++, 'tx'), confirm: async () => ({ status: 'ok' }), delayMs: NaN })).rejects.toThrow();
    expect(sends).toBe(0);
  });

  test('errors that can follow a broadcast are pending, never cancelled or failed', async () => {
    for (const m of ['transaction cancelled by network', 'WebView closed', 'connection aborted', 'Request timed out after broadcast', 'something odd']) {
      const r = await payThenConfirm({ ...fast, send: async () => { throw new Error(m); }, confirm: async () => ({ status: 'ok' }) });
      expect(r.state).toBe('pending');
    }
    for (const e of [new Error('User rejected the request'), new Error('Cancelled'), Object.assign(new Error('x'), { code: 4001 }), { code: 4001 }]) {
      expect((await payThenConfirm({ ...fast, send: async () => { throw e; }, confirm: async () => ({ status: 'ok' }) })).state).toBe('cancelled');
    }
  });

  test('junk confirm answers and throwing UI callbacks never end the flow', async () => {
    const answers: unknown[] = [null, { status: 'OK' }, undefined, { status: 'ok' }];
    const r = await payThenConfirm({
      ...fast,
      send: async () => 'tx',
      confirm: async () => answers.shift() as ConfirmAttempt,
      onStatus: () => { throw new Error('ui'); },
    });
    expect(r).toEqual({ state: 'paid', handle: 'tx' });
  });

  test('a hung onSent does not stop confirmation', async () => {
    const r = await payThenConfirm({ ...fast, onSentTimeoutMs: 10, send: async () => 'tx', onSent: () => new Promise(() => {}), confirm: async () => ({ status: 'ok' }) });
    expect(r.state).toBe('paid');
  });
});

describe('payThenConfirm through real @nimiq/mini-app-sdk init()', () => {
  const A = 'NQ45 78MF K2AA NREJ B39U YLRH C8B3 7S1X MH44';
  const prevWindow = (globalThis as Record<string, unknown>).window;

  afterEach(() => {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
  });

  async function runThroughInit(reply: () => Promise<unknown>) {
    let calls = 0;
    const raw: MiniAppProvider = {
      listAccounts: async () => [A],
      sendBasicTransaction: async () => {
        calls++;
        return (await reply()) as string;
      },
      sendBasicTransactionWithData: async () => 'ser',
      sign: async () => ({ publicKey: 'ab'.repeat(32), signature: 'cd'.repeat(64) }),
    };
    (globalThis as Record<string, unknown>).window = { nimiq: raw };
    const provider = (await initMiniAppSdk({ timeout: 200 })) as unknown as MiniAppProvider;
    const be = new MiniAppBackend({ provider });
    const result = await payThenConfirm({
      ...fast,
      send: () => be.pay({ recipient: A, valueLuna: 100 }).then((x) => x.txHash),
      confirm: async () => ({ status: 'ok' }),
    });
    return { result, calls };
  }

  const cases: Array<[string, () => Promise<unknown>, 'pending' | 'cancelled' | 'failed' | 'paid']> = [
    // Point 1: four browser rows
    ['Request timed out', async () => { throw new Error('Request timed out'); }, 'pending'],
    ['Failed to fetch', async () => { throw new Error('Failed to fetch'); }, 'pending'],
    ['connection aborted', async () => { throw new Error('connection aborted'); }, 'pending'],
    ['User rejected the request', async () => { throw new Error('User rejected the request'); }, 'cancelled'],

    // Point 2: three unclear answers must be pending
    ['No wallet response received', async () => { throw new Error('No wallet response received'); }, 'pending'],
    ['Not connected to the network', async () => { throw new Error('Not connected to the network'); }, 'pending'],
    ['user session closed', async () => { throw new Error('user session closed'); }, 'pending'],
    // Point 2: narrowed pre-sign and explicit user-closed answers release
    ['no wallet found', async () => { throw new Error('no wallet found'); }, 'failed'],
    ['no wallet connected', async () => { throw new Error('no wallet connected'); }, 'failed'],
    ['wallet not connected', async () => { throw new Error('wallet not connected'); }, 'failed'],
    ['no provider available', async () => { throw new Error('no provider available'); }, 'failed'],
    ['User closed the popup', async () => { throw new Error('User closed the popup'); }, 'cancelled'],

    // Point 3: submitted, partly, partially, relayed, went through (plain, code 4001, refusal type)
    ['Transaction was submitted', async () => { throw new Error('Transaction was submitted'); }, 'pending'],
    ['code 4001 + submitted', async () => { throw { code: 4001, message: 'User rejected after transaction was submitted' }; }, 'pending'],
    ['USER_REJECTED + submitted', async () => ({ error: { type: 'USER_REJECTED', message: 'Transaction submitted' } }), 'pending'],
    ['Payment partly sent', async () => { throw new Error('Payment partly sent'); }, 'pending'],
    ['code 4001 + partly', async () => { throw { code: 4001, message: 'Payment partly completed' }; }, 'pending'],
    ['Transaction partially completed', async () => { throw new Error('Transaction partially completed'); }, 'pending'],
    ['USER_REJECTED + partially', async () => ({ error: { type: 'USER_REJECTED', message: 'Transaction partially executed' } }), 'pending'],
    ['Transaction relayed', async () => { throw new Error('Transaction relayed to peers'); }, 'pending'],
    ['code 4001 + relayed', async () => { throw { code: 4001, message: 'User rejected; transaction relayed' }; }, 'pending'],
    ['Payment went through', async () => { throw new Error('Payment went through'); }, 'pending'],
    ['code 4001 + went through', async () => { throw { code: 4001, message: 'User rejected, payment went through' }; }, 'pending'],
    ['USER_REJECTED + went through', async () => ({ error: { type: 'USER_REJECTED', message: 'Payment went through' } }), 'pending'],
    // Point 3: negated forms of submitted (like negated forms of sent)
    ['code 4001 + not submitted', async () => { throw { code: 4001, message: 'Transaction not submitted' }; }, 'cancelled'],
    ['code 4001 + nothing was submitted', async () => { throw { code: 4001, message: 'nothing was submitted' }; }, 'cancelled'],
    ['User rejected: not submitted', async () => { throw new Error('User rejected: not submitted'); }, 'cancelled'],
    ['nothing was submitted', async () => { throw new Error('nothing was submitted'); }, 'failed'],
    ['code 4001 + not submitted; previous submitted', async () => { throw { code: 4001, message: 'not submitted; previous transaction was submitted' }; }, 'pending'],

    // Every reason of describeSendFailure
    ['unconfirmed-balance: value exceeds balance', async () => { throw new Error('Nimiq Pay: Transaction value exceeds balance'); }, 'failed'],
    ['unconfirmed-balance: insufficient spendable', async () => { throw new Error('Insufficient spendable balance'); }, 'failed'],
    ['unconfirmed-balance: balance is still unconfirmed', async () => { throw new Error('Balance is still unconfirmed'); }, 'failed'],
    ['unconfirmed-balance: balance is still pending (ambiguous)', async () => { throw new Error('Balance is still pending'); }, 'pending'],
    ['syncing with nothing was sent', async () => { throw new Error('Nimiq Pay: still syncing with the network, nothing was sent. Try again in a moment'); }, 'failed'],
    ['syncing without nothing was sent: still syncing', async () => { throw new Error('Your wallet is still syncing your account'); }, 'pending'],
    ['syncing without nothing was sent: no consensus', async () => { throw new Error('no consensus'); }, 'pending'],
    ['syncing without nothing was sent: consensus not established', async () => { throw new Error('consensus not established'); }, 'pending'],
    ['validity-window: validity window ended', async () => { throw new Error('Transaction validity window has ended'); }, 'failed'],
    ['validity-window: transaction expired', async () => { throw new Error('Transaction has expired'); }, 'failed'],
    ['validity-window: invalid for current height', async () => { throw new Error('Invalid for the current height'); }, 'failed'],
    ['insufficient funds', async () => { throw new Error('insufficient funds'); }, 'failed'],

    // Hub client cases: blocked popup and failed module load are pre-sign failures; closed popup stays pending
    ['Hub blocked popup', async () => { throw new Error('Failed to open popup'); }, 'failed'],
    ['Hub module load failure (Chrome)', async () => { throw new TypeError('Failed to fetch dynamically imported module: https://example.com/hub-api.js'); }, 'failed'],
    ['Hub module load failure (Firefox)', async () => { throw new TypeError('error loading dynamically imported module: https://example.com/hub-api.js'); }, 'failed'],
    ['Hub module load failure (Safari)', async () => { throw new TypeError('Importing a module script failed.'); }, 'failed'],
    ['Hub closed popup (string)', async () => { throw 'Connection was closed'; }, 'pending'],
    ['Hub closed popup (Error)', async () => { throw new Error('Connection was closed.'); }, 'pending'],

    // Empty / whitespace / null answers are unknown (pending)
    ['empty string answer', async () => '', 'pending'],
    ['whitespace string answer', async () => '   ', 'pending'],
    ['null answer', async () => null, 'pending'],
    ['undefined answer', async () => undefined, 'pending'],

    // PENDING: and success
    ['PENDING:', async () => { throw new Error('PENDING: tx abc still propagating'); }, 'pending'],
    ['success', async () => 'ser-ok', 'paid'],
  ];

  test('classifies every wallet answer consistently through real SDK init()', async () => {
    for (const [label, reply, expected] of cases) {
      const { result, calls } = await runThroughInit(reply);
      expect(calls, label).toBe(1);
      expect(result.state, label).toBe(expected);
    }
  });
});
