// The Hub opens its signing popup with window.open, and Safari only allows that
// inside the user's gesture, synchronously. So once the client is loaded
// (prepareSigning), signMessage must reach client.signMessage in the same tick
// it is called, with no await in between. Review of PR #36, finding 1.
import { describe, expect, test } from 'bun:test';
import { HubBackend } from './hub-backend';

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
