// The Hub opens its signing popup with window.open, and Safari only allows that
// inside the user's gesture, synchronously. So once the client is loaded
// (prepareSigning), signMessage must reach client.signMessage in the same tick
// it is called, with no await in between. Review of PR #36, finding 1.
import { describe, expect, test } from 'bun:test';
import { HubBackend } from './hub-backend';
import { createWallet } from './index';
import { sendErrorOutcome } from './pay-then-confirm';

// Matches the 32 zero-byte dummy public key returned by fakeClient below.
const ADDR = 'NQ73 H7MG SSLA D4ES UB6H BT83 D69H RQ59 97NA';

function fakeClient(log: string[]) {
  return {
    chooseAddress: async () => ({ address: ADDR, label: 'A' }),
    signMessage: (req: { message: string }) => {
      log.push(`sign:${req.message}`);
      return Promise.resolve({ signerPublicKey: new Uint8Array(32), signature: new Uint8Array(64) });
    },
  };
}

describe('HubBackend.signMessage after prepareSigning', () => {
  test('reaches the Hub client synchronously, inside the caller\'s tick', async () => {
    const log: string[] = [];
    let built = 0;
    const hub = new HubBackend({ getClient: async () => { built += 1; return fakeClient(log) as never; } });
    await hub.connect();
    await hub.prepareSigning();
    const p = hub.signMessage('hello');
    expect(log).toEqual(['sign:hello']); // no microtask boundary before the popup
    const r = await p;
    expect(r.address).toBe(ADDR);
    expect(r.prefix).toBe('signed-message');
    expect(built).toBe(1);
  });

  test('without prepareSigning it still signs, after loading the client', async () => {
    const log: string[] = [];
    const hub = new HubBackend({ getClient: async () => fakeClient(log) as never });
    hub.restore({ address: ADDR, label: 'A' });
    const r = await hub.signMessage('late');
    expect(log).toEqual(['sign:late']);
    expect(r.publicKeyHex).toHaveLength(64);
  });

  test('signed out rejects, it does not throw synchronously', async () => {
    const hub = new HubBackend({ getClient: async () => fakeClient([]) as never });
    await hub.prepareSigning();
    await expect(hub.signMessage('x')).rejects.toThrow('connect a wallet');
  });
});

// The same rule for paying and connecting: nothing waits between the tap and the
// Hub's window. `log` is read before any microtask can run.
describe('the Hub window opens in the caller\'s tick', () => {
  const PAY = { recipient: ADDR, valueLuna: 5 };
  function client(log: string[]) {
    const result = { serializedTx: 'tx', hash: 'hash' };
    return {
      chooseAddress: async () => { log.push('connect'); return { address: ADDR, label: 'A' }; },
      checkout: async () => { log.push('pay'); return result; },
      signTransaction: async (req: { validityStartHeight: number }) => { log.push(`sign:${req.validityStartHeight}`); return result; },
    } as never;
  }
  const make = (log: string[], hub: object = {}) =>
    createWallet({ mode: 'hub', persist: false }, { hub: { getClient: async () => client(log), ...hub } });

  test('connect and pay, through createWallet, once the client is loaded', async () => {
    const log: string[] = [];
    const wallet = make(log);
    await wallet.prepareSigning!();
    const connecting = wallet.connect();
    expect(log).toEqual(['connect']);
    expect((await connecting)?.address).toBe(ADDR);
    const paying = wallet.pay(PAY);
    expect(log).toEqual(['connect', 'pay']);
    expect(await paying).toEqual({ txHash: 'hash', serializedTx: 'tx' });
  });

  test('without prepareSigning both still work, after loading', async () => {
    const log: string[] = [];
    const wallet = make(log);
    const connecting = wallet.connect();
    expect(log).toEqual([]);
    await connecting;
    expect((await wallet.pay(PAY)).txHash).toBe('hash');
  });

  test('signAndSend opens at once with a given height, and reads one first without it', async () => {
    const log: string[] = [];
    const wallet = make(log, { getBlockHeight: async () => 77 });
    await wallet.connect();
    const given = wallet.signAndSend({ ...PAY, validityStartHeight: 9 });
    expect(log).toEqual(['connect', 'sign:9']);
    await given;
    const read = wallet.signAndSend(PAY);
    expect(log).toHaveLength(2);
    await read;
    expect(log.at(-1)).toBe('sign:77');
  });

  test('signed out, or a client that throws, is a rejection and never a throw', async () => {
    const wallet = make([]);
    await wallet.prepareSigning!();
    await expect(wallet.pay(PAY)).rejects.toThrow('connect a wallet before paying');
    await expect(wallet.signAndSend(PAY)).rejects.toThrow('connect a wallet before sending');
    const broken = make([], { getClient: async () => ({ chooseAddress() { throw new Error('Failed to open popup'); } }) as never });
    await broken.prepareSigning!();
    await expect(broken.connect()).rejects.toThrow('Failed to open popup');
  });

  test('signed out says so even when no block height can be read', async () => {
    const wallet = make([], { getBlockHeight: async () => { throw new Error('offline'); } });
    await expect(wallet.signAndSend(PAY)).rejects.toThrow('connect a wallet before sending');
  });

  test('a load that failed is tried again', async () => {
    let tries = 0;
    const log: string[] = [];
    const wallet = make(log, { getClient: async () => { if (!tries++) throw new Error('offline'); return client(log); } });
    await expect(wallet.prepareSigning!()).rejects.toThrow('Hub: failed to load wallet module: offline');
    expect((await wallet.connect())?.address).toBe(ADDR);
  });

  test('callers who ask while the Hub code loads share one load', async () => {
    let loads = 0;
    const log: string[] = [];
    const wallet = make(log, { getClient: async () => { loads += 1; await Bun.sleep(1); return client(log); } });
    await Promise.all([wallet.prepareSigning!(), wallet.prepareSigning!(), wallet.connect()]);
    expect([loads, log]).toEqual([1, ['connect']]);
    await wallet.prepareSigning!();
    expect(loads).toBe(1);
  });

  // After a wait the Hub must not open for an account the caller did not ask for.
  const OTHER = 'NQ07 0000 0000 0000 0000 0000 0000 0000 0000';
  for (const [name, change] of [
    ['a disconnect', (hub: HubBackend) => hub.disconnect()],
    ['a switch', (hub: HubBackend) => hub.restore({ address: OTHER, label: 'B' })],
  ] as const) {
    test(`${name} while the Hub code or the block height loads refuses before the window`, async () => {
      for (const go of ['pay', 'signAndSend', 'height'] as const) {
        const log: string[] = [];
        const height = Promise.withResolvers<number>();
        const hub = new HubBackend({
          getClient: async () => client(log),
          ...(go === 'height' ? { getBlockHeight: () => height.promise } : {}),
        });
        hub.restore({ address: ADDR, label: 'A' });
        if (go === 'height') await hub.prepareSigning();
        const result = go === 'pay' ? hub.pay(PAY) : hub.signAndSend(PAY);
        change(hub);
        height.resolve(7);
        const err = await result.then(() => null, (e: unknown) => e);
        expect((err as Error).message).toBe(`Hub: connect a wallet before ${go === 'pay' ? 'paying' : 'sending'}`);
        expect(sendErrorOutcome(err).state).toBe('failed'); // nothing was sent: the send lock may go
        expect(log).toEqual([]);
      }
    });

    test(`${name} after the Hub opened does not turn its answer into an error`, async () => {
      for (const go of ['pay', 'signAndSend'] as const) {
        const answer = Promise.withResolvers<{ serializedTx: string; hash: string }>();
        const senders: string[] = [];
        const open = (req: { sender: string }) => { senders.push(req.sender); return answer.promise; };
        const hub = new HubBackend({ client: { checkout: open, signTransaction: open } as never });
        hub.restore({ address: ADDR, label: 'A' });
        const result = hub[go](PAY);
        expect(senders).toEqual([ADDR]);
        change(hub);
        answer.resolve({ serializedTx: 'tx', hash: 'hash' });
        expect(await result).toEqual({ txHash: 'hash', serializedTx: 'tx' });
      }
    });
  }
});
