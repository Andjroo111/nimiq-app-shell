import { afterEach, describe, expect, test } from 'bun:test';
import { createWallet } from './index';
import { detectModeSync } from './detect';
import type { MiniAppProvider } from './miniapp-backend';
import type { HubClient } from './hub-backend';
import { addressFromPublicKey } from '../vendor/settlement/sign-message';

// ---- fakes -----------------------------------------------------------------

function fakeMiniAppProvider(
  overrides: Partial<MiniAppProvider> = {},
): MiniAppProvider {
  return {
    listAccounts: async () => ['NQ07 0000 0000 0000 0000 0000 0000 0000 0000'],
    sendBasicTransaction: async () => 'serialized-basic',
    sendBasicTransactionWithData: async () => 'serialized-with-data',
    sign: async () => ({ publicKey: 'ab'.repeat(32), signature: 'cd'.repeat(64) }),
    ...overrides,
  };
}

function fakeHubClient(overrides: Partial<HubClient> = {}): HubClient {
  return {
    chooseAddress: async () => ({
      address: 'NQ11 1111 1111 1111 1111 1111 1111 1111 1111',
      label: 'My Wallet',
    }),
    signTransaction: async () => ({ serializedTx: 'hub-serialized', hash: 'hub-hash' }),
    checkout: async () => ({ serializedTx: 'hub-checkout-serialized', hash: 'hub-checkout-hash' }),
    signMessage: async () => ({
      signer: 'NQ11 1111 1111 1111 1111 1111 1111 1111 1111',
      signerPublicKey: new Uint8Array(32).fill(0xab),
      signature: new Uint8Array(64).fill(0xcd),
    }),
    ...overrides,
  };
}

// ---- global cleanup --------------------------------------------------------

afterEach(() => {
  delete (globalThis as any).window;
  delete (globalThis as any).navigator;
  // Something in this run leaves a localStorage on globalThis (a fake from another file, or
  // the runtime's own). A hub `connect()` test persists its account there, and since #115 a
  // persisted account is a LIVE session for the next createWallet, so without this sweep a
  // later "before connect throws" test finds itself connected. Passing before #115 was luck:
  // the leak existed, it just had no effect while the backend ignored the restored account.
  try { (globalThis as any).localStorage?.removeItem?.('nq-shell:hub-account'); } catch { /* none */ }
});

function setWindow(win: Record<string, unknown>): void {
  (globalThis as any).window = win;
}

// ---- mode detection --------------------------------------------------------

describe('mode detection', () => {
  test('window.nimiqPay present → miniapp', () => {
    setWindow({ nimiqPay: { language: 'de' } });
    expect(detectModeSync()).toBe('miniapp');
  });

  test('window.nimiq provider present → miniapp', () => {
    setWindow({ nimiq: fakeMiniAppProvider() });
    expect(detectModeSync()).toBe('miniapp');
  });

  test('neither present → hub', () => {
    setWindow({});
    expect(detectModeSync()).toBe('hub');
  });

  test('no window at all → hub', () => {
    // window deleted in afterEach; detect must not throw
    expect(detectModeSync()).toBe('hub');
  });

  test('createWallet picks miniapp when nimiqPay injected', () => {
    setWindow({ nimiqPay: { language: 'en' }, nimiq: fakeMiniAppProvider() });
    const w = createWallet();
    expect(w.mode).toBe('miniapp');
  });

  test('createWallet picks hub standalone', () => {
    setWindow({});
    const w = createWallet({ appName: 'Test' }, { hub: { client: fakeHubClient() } });
    expect(w.mode).toBe('hub');
  });

  test('explicit mode overrides detection', () => {
    setWindow({ nimiqPay: { language: 'en' } });
    const w = createWallet({ mode: 'hub' }, { hub: { client: fakeHubClient() } });
    expect(w.mode).toBe('hub');
  });
});

// ---- miniapp backend routing ----------------------------------------------

describe('miniapp wallet', () => {
  test('connect maps listAccounts()[0] to the account', async () => {
    const provider = fakeMiniAppProvider();
    setWindow({ nimiqPay: { language: 'en' }, nimiq: provider });
    const w = createWallet({}, { miniApp: { provider } });
    const acc = await w.connect();
    expect(acc).not.toBeNull();
    expect(acc!.address).toBe('NQ07 0000 0000 0000 0000 0000 0000 0000 0000');
    expect(w.account?.address).toBe(acc!.address);
  });

  test('connect with empty account list resolves null', async () => {
    const provider = fakeMiniAppProvider({ listAccounts: async () => [] });
    setWindow({ nimiqPay: {}, nimiq: provider });
    const w = createWallet({}, { miniApp: { provider } });
    expect(await w.connect()).toBeNull();
    expect(w.account).toBeNull();
  });

  test('listAccounts ErrorResponse throws', async () => {
    const provider = fakeMiniAppProvider({
      listAccounts: async () => ({ error: { type: 'denied', message: 'user rejected' } }),
    });
    setWindow({ nimiqPay: {}, nimiq: provider });
    const w = createWallet({}, { miniApp: { provider } });
    await expect(w.connect()).rejects.toThrow(/user rejected/);
  });

  test('signAndSend without data → sendBasicTransaction (value in Luna)', async () => {
    let captured: any = null;
    const provider = fakeMiniAppProvider({
      sendBasicTransaction: async (tx) => {
        captured = tx;
        return 'serialized-basic';
      },
    });
    setWindow({ nimiqPay: {}, nimiq: provider });
    const w = createWallet({}, { miniApp: { provider } });
    const res = await w.signAndSend({ recipient: 'NQ11', valueLuna: 100000 });
    expect(captured).toEqual({
      recipient: 'NQ11',
      value: 100000,
      fee: 0,
      validityStartHeight: undefined,
    });
    expect(res.txHash).toBe('serialized-basic');
    expect(res.serializedTx).toBe('serialized-basic');
  });

  test('signAndSend with data → sendBasicTransactionWithData (as text)', async () => {
    let captured: any = null;
    const provider = fakeMiniAppProvider({
      sendBasicTransactionWithData: async (tx) => {
        captured = tx;
        return 'serialized-with-data';
      },
    });
    setWindow({ nimiqPay: {}, nimiq: provider });
    const w = createWallet({}, { miniApp: { provider } });
    const res = await w.signAndSend({ recipient: 'NQ11', valueLuna: 5, data: 'hi' });
    expect(captured.data).toBe('hi');
    expect(captured.value).toBe(5);
    expect(res.txHash).toBe('serialized-with-data');
  });

  test('onAccountChange fires on connect and disconnect', async () => {
    const provider = fakeMiniAppProvider();
    setWindow({ nimiqPay: {}, nimiq: provider });
    const w = createWallet({}, { miniApp: { provider } });
    const seen: (string | null)[] = [];
    w.onAccountChange((a) => seen.push(a ? a.address : null));
    await w.connect();
    w.disconnect();
    expect(seen).toEqual(['NQ07 0000 0000 0000 0000 0000 0000 0000 0000', null]);
    expect(w.account).toBeNull();
  });

  test('signMessage passes hex publicKey/signature through with the connected address', async () => {
    const connected = addressFromPublicKey(new Uint8Array(32).fill(0xab));
    let captured: unknown = null;
    const provider = fakeMiniAppProvider({
      listAccounts: async () => [connected],
      sign: async (m) => {
        captured = m;
        return { publicKey: 'ab'.repeat(32), signature: 'cd'.repeat(64) };
      },
    });
    setWindow({ nimiqPay: {}, nimiq: provider });
    const w = createWallet({}, { miniApp: { provider } });
    await w.connect();
    const proof = await w.signMessage('demo:sign-in:nonce123:1700000000000');
    expect(captured).toBe('demo:sign-in:nonce123:1700000000000');
    expect(proof).toEqual({
      address: connected,
      message: 'demo:sign-in:nonce123:1700000000000',
      publicKeyHex: 'ab'.repeat(32),
      signatureHex: 'cd'.repeat(64),
      prefix: 'unknown',
    });
  });

  // The Keyguard has two envelopes (SIGNED_MESSAGE and CONNECT_CHALLENGE) and
  // the Pay SDK does not say which one it used. Reporting 'signed-message' here
  // would let a verifier accept a connect challenge as an ordinary signed
  // message, which is the impersonation the two envelopes exist to prevent.
  test('signMessage reports an unknown prefix rather than assuming signed-message', async () => {
    const provider = fakeMiniAppProvider({
      sign: async () => ({ publicKey: 'ab'.repeat(32), signature: 'cd'.repeat(64) }),
    });
    setWindow({ nimiqPay: {}, nimiq: provider });
    const w = createWallet({}, { miniApp: { provider } });
    await w.connect();
    expect((await w.signMessage('m')).prefix).toBe('unknown');
  });

  test('signMessage before connect throws', async () => {
    const provider = fakeMiniAppProvider();
    setWindow({ nimiqPay: {}, nimiq: provider });
    const w = createWallet({}, { miniApp: { provider } });
    await expect(w.signMessage('m')).rejects.toThrow(/connect/i);
  });

  test('signMessage surfaces a provider ErrorResponse', async () => {
    const provider = fakeMiniAppProvider({
      sign: async () => ({ error: { type: 'denied', message: 'user rejected' } }),
    });
    setWindow({ nimiqPay: {}, nimiq: provider });
    const w = createWallet({}, { miniApp: { provider } });
    await w.connect();
    await expect(w.signMessage('m')).rejects.toThrow(/user rejected/);
  });

  test('signMessage reports the address derived from the signing public key, falling back when unusable', async () => {
    const addrA = addressFromPublicKey(new Uint8Array(32).fill(0x11));
    const addrB = addressFromPublicKey(new Uint8Array(32).fill(0x22));
    const provider = fakeMiniAppProvider({
      listAccounts: async () => [addrA],
      sign: async () => ({ publicKey: '22'.repeat(32), signature: 'cd'.repeat(64) }),
    });
    setWindow({ nimiqPay: {}, nimiq: provider });
    const w = createWallet({}, { miniApp: { provider } });
    await w.connect();
    const proof = await w.signMessage('m');
    expect(proof.address).toBe(addrB);

    const shortProvider = fakeMiniAppProvider({
      listAccounts: async () => [addrA],
      sign: async () => ({ publicKey: 'not-a-key', signature: 'cd'.repeat(64) }),
    });
    const w2 = createWallet({}, { miniApp: { provider: shortProvider } });
    await w2.connect();
    expect((await w2.signMessage('m')).address).toBe(addrA);
  });
});

// ---- hub backend routing ---------------------------------------------------

describe('hub wallet', () => {
  test('connect resolves {address,label} on desktop', async () => {
    setWindow({});
    const w = createWallet({}, { hub: { client: fakeHubClient(), isMobile: false } });
    const acc = await w.connect();
    expect(acc).toEqual({
      address: 'NQ11 1111 1111 1111 1111 1111 1111 1111 1111',
      label: 'My Wallet',
    });
  });

  test('signAndSend routes a basic transfer and returns the hash', async () => {
    let captured: any = null;
    const client = fakeHubClient({
      signTransaction: async (req) => {
        captured = req;
        return { serializedTx: 'hub-serialized', hash: 'hub-hash' };
      },
    });
    setWindow({});
    const w = createWallet({ appName: 'Demo' }, { hub: { client, isMobile: false } });
    await w.connect();
    const res = await w.signAndSend({ recipient: 'NQ99', valueLuna: 7, feeLuna: 1 });
    expect(captured.recipientType).toBe(0);
    expect(captured.flags).toBe(0);
    expect(captured.sender).toBe('NQ11 1111 1111 1111 1111 1111 1111 1111 1111');
    expect(captured.value).toBe(7);
    expect(captured.fee).toBe(1);
    expect(res.txHash).toBe('hub-hash');
    expect(res.serializedTx).toBe('hub-serialized');
  });

  test('pay routes through checkout with the connected account pinned as sender', async () => {
    let captured: any = null;
    const client = fakeHubClient({
      checkout: async (req) => {
        captured = req;
        return { serializedTx: 'hub-checkout-serialized', hash: 'hub-checkout-hash' };
      },
    });
    setWindow({});
    const w = createWallet({ appName: 'Demo' }, { hub: { client, isMobile: false } });
    await w.connect();
    const res = await w.pay({ recipient: 'NQ99', valueLuna: 12345 });
    expect(captured.sender).toBe('NQ11 1111 1111 1111 1111 1111 1111 1111 1111');
    expect(captured.forceSender).toBe(true);
    expect(captured.recipient).toBe('NQ99');
    expect(captured.value).toBe(12345);
    expect(res.txHash).toBe('hub-checkout-hash');
  });

  test('pay before connect throws', async () => {
    setWindow({});
    const w = createWallet({ appName: 'Demo' }, { hub: { client: fakeHubClient(), isMobile: false } });
    await expect(w.pay({ recipient: 'NQ99', valueLuna: 1 })).rejects.toThrow(/connect/);
  });

  test('signAndSend before connect throws', async () => {
    setWindow({});
    const w = createWallet({}, { hub: { client: fakeHubClient(), isMobile: false } });
    await expect(w.signAndSend({ recipient: 'NQ99', valueLuna: 1 })).rejects.toThrow(
      /connect/i,
    );
  });

  test('signMessage normalises Uint8Array pubkey/sig to hex with the connected address', async () => {
    let captured: any = null;
    const client = fakeHubClient({
      signMessage: async (req) => {
        captured = req;
        return {
          signer: 'NQ11 1111 1111 1111 1111 1111 1111 1111 1111',
          signerPublicKey: new Uint8Array([0x01, 0x02, 0xff]),
          signature: new Uint8Array([0xde, 0xad, 0xbe, 0xef]),
        };
      },
    });
    setWindow({});
    const w = createWallet({ appName: 'Demo' }, { hub: { client, isMobile: false } });
    await w.connect();
    const proof = await w.signMessage('Demo:sign-in:nonceX:1700000000000');
    // Signs the STRING message unmodified, as the connected signer.
    expect(captured.appName).toBe('Demo');
    expect(captured.signer).toBe('NQ11 1111 1111 1111 1111 1111 1111 1111 1111');
    expect(captured.message).toBe('Demo:sign-in:nonceX:1700000000000');
    expect(proof).toEqual({
      address: 'NQ11 1111 1111 1111 1111 1111 1111 1111 1111',
      message: 'Demo:sign-in:nonceX:1700000000000',
      publicKeyHex: '0102ff',
      signatureHex: 'deadbeef',
      // Hub.signMessage takes no prefix argument: this is Keyguard's
      // SIGNED_MESSAGE envelope, never CONNECT_CHALLENGE.
      prefix: 'signed-message',
    });
  });

  test('signMessage before connect throws', async () => {
    setWindow({});
    const w = createWallet({}, { hub: { client: fakeHubClient(), isMobile: false } });
    await expect(w.signMessage('m')).rejects.toThrow(/connect/i);
  });

  test('signMessage reports the actual signer derived from signerPublicKey, falling back when unusable', async () => {
    const addrA = addressFromPublicKey(new Uint8Array(32).fill(0x11));
    const pkB = new Uint8Array(32).fill(0x22);
    const addrB = addressFromPublicKey(pkB);
    const client = fakeHubClient({
      chooseAddress: async () => ({ address: addrA, label: 'A' }),
      signMessage: async () => ({
        signer: addrB,
        signerPublicKey: pkB,
        signature: new Uint8Array(64).fill(0xcd),
      }),
    });
    setWindow({});
    const w = createWallet({ appName: 'Demo' }, { hub: { client, isMobile: false } });
    await w.connect();
    const proof = await w.signMessage('hello');
    expect(proof.address).toBe(addrB);

    const mismatchedSignerClient = fakeHubClient({
      chooseAddress: async () => ({ address: addrA, label: 'A' }),
      signMessage: async () => ({
        signer: addrA,
        signerPublicKey: pkB,
        signature: new Uint8Array(64).fill(0xcd),
      }),
    });
    const wMismatch = createWallet({ appName: 'Demo' }, { hub: { client: mismatchedSignerClient, isMobile: false } });
    await wMismatch.connect();
    expect((await wMismatch.signMessage('hello')).address).toBe(addrB);

    const fallbackClient = fakeHubClient({
      chooseAddress: async () => ({ address: addrA, label: 'A' }),
      signMessage: async () => ({
        signer: '',
        signerPublicKey: new Uint8Array([0x01, 0x02]),
        signature: new Uint8Array([0x03]),
      }),
    });
    const w2 = createWallet({ appName: 'Demo' }, { hub: { client: fallbackClient, isMobile: false } });
    await w2.connect();
    expect((await w2.signMessage('hello')).address).toBe(addrA);
  });
});

// ---- hub persistence (#115) -------------------------------------------------
// A reload restored the wrapper's `account` from localStorage but never told the
// Hub backend, so the pill said connected while pay()/signAndSend() threw
// "connect a wallet before ...". The backend must be rehydrated too.

const PERSISTED = { address: 'NQ22 2222 2222 2222 2222 2222 2222 2222 2222', label: 'Saved' };

function fakeStorage(seed: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(seed));
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k: string) => m.get(k) ?? null,
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => { m.delete(k); },
    setItem: (k: string, v: string) => { m.set(k, v); },
  } as Storage;
}

describe('hub persistence (#115)', () => {
  afterEach(() => {
    delete (globalThis as any).localStorage;
  });

  test('a persisted account is restored into the backend, so pay() reaches checkout with it as the forced sender', async () => {
    setWindow({});
    (globalThis as any).localStorage = fakeStorage({ 'nq-shell:hub-account': JSON.stringify(PERSISTED) });
    const calls: any[] = [];
    const client = fakeHubClient({
      checkout: async (req: any) => { calls.push(req); return { serializedTx: 's', hash: 'h' }; },
    });
    const w = createWallet({ appName: 'Test' }, { hub: { client } });
    expect(w.account?.address).toBe(PERSISTED.address);

    const r = await w.pay({ recipient: 'NQ11 1111 1111 1111 1111 1111 1111 1111 1111', valueLuna: 100_000 });
    expect(r.txHash).toBe('h');
    expect(calls).toHaveLength(1);
    expect(calls[0].sender).toBe(PERSISTED.address);
    expect(calls[0].forceSender).toBe(true);
  });

  test('signAndSend works on a restored session too', async () => {
    setWindow({});
    (globalThis as any).localStorage = fakeStorage({ 'nq-shell:hub-account': JSON.stringify(PERSISTED) });
    const calls: any[] = [];
    const client = fakeHubClient({
      signTransaction: async (req: any) => { calls.push(req); return { serializedTx: 's', hash: 'h' }; },
    });
    const w = createWallet({ appName: 'Test' }, { hub: { client, getBlockHeight: async () => 42 } });
    await w.signAndSend({ recipient: 'NQ11 1111 1111 1111 1111 1111 1111 1111 1111', valueLuna: 1 });
    expect(calls[0].sender).toBe(PERSISTED.address);
    expect(calls[0].validityStartHeight).toBe(42);
  });

  test('nothing persisted: account is null and pay() still refuses before any popup', async () => {
    setWindow({});
    (globalThis as any).localStorage = fakeStorage();
    let opened = 0;
    const client = fakeHubClient({ checkout: async () => { opened++; return { serializedTx: 's', hash: 'h' }; } });
    const w = createWallet({ appName: 'Test' }, { hub: { client } });
    expect(w.account).toBeNull();
    await expect(w.pay({ recipient: 'NQ11 1111 1111 1111 1111 1111 1111 1111 1111', valueLuna: 1 })).rejects.toThrow(/connect a wallet/);
    expect(opened).toBe(0);
  });

  test('persist:false ignores storage and does not restore', () => {
    setWindow({});
    (globalThis as any).localStorage = fakeStorage({ 'nq-shell:hub-account': JSON.stringify(PERSISTED) });
    const w = createWallet({ appName: 'Test', persist: false }, { hub: { client: fakeHubClient() } });
    expect(w.account).toBeNull();
  });

  test('disconnect clears the restored session on both sides', async () => {
    setWindow({});
    const store = fakeStorage({ 'nq-shell:hub-account': JSON.stringify(PERSISTED) });
    (globalThis as any).localStorage = store;
    const w = createWallet({ appName: 'Test' }, { hub: { client: fakeHubClient() } });
    w.disconnect();
    expect(w.account).toBeNull();
    expect(store.getItem('nq-shell:hub-account')).toBeNull();
    await expect(w.pay({ recipient: 'NQ11 1111 1111 1111 1111 1111 1111 1111 1111', valueLuna: 1 })).rejects.toThrow(/connect a wallet/);
  });
});
