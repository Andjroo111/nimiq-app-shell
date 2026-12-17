import { afterEach, describe, expect, test } from 'bun:test';
import { init as initMiniAppSdk } from '@nimiq/mini-app-sdk';
import { createDemoProvider, DEMO_ADDRESS } from './demo-provider';
import { MiniAppBackend, type MiniAppProvider } from './miniapp-backend';
import { createStateBackup, type BackupEnvelope, type BackupTransport } from '../session/backup';
import { createRateClient, clearRateTokens } from '../ui/rate-app';
import { addressFromPublicKey, verifySignedMessage } from '../vendor/settlement/sign-message';
import { createWallet } from './index';

describe('createDemoProvider', () => {
  afterEach(() => {
    delete (globalThis as any).window;
  });
  test('refuses unless explicitly allowed', () => {
    expect(() => createDemoProvider({ allow: false })).toThrow();
    expect(() => createDemoProvider({} as never)).toThrow();
  });

  test('drives the real MiniAppBackend end to end, with handles nobody can mistake for a tx', async () => {
    const p = createDemoProvider({ allow: true, latencyMs: 0 });
    const be = new MiniAppBackend({ provider: p });
    const acct = await be.connect();
    expect(acct!.address.replace(/\s/g, '')).toBe(DEMO_ADDRESS.replace(/\s/g, ''));
    await be.signAndSend({ recipient: DEMO_ADDRESS, valueLuna: 100 });
    const [s] = p.sent();
    expect(s!.handle.startsWith('demo-')).toBe(true);
    expect(/^[0-9a-f]{64}$/.test(s!.handle)).toBe(false);
    expect(p.isDemo).toBe(true);
  });

  test('scripted failures surface the way a real wallet does', async () => {
    const p = createDemoProvider({ allow: true, latencyMs: 0, failWith: 'cancel' });
    const be = new MiniAppBackend({ provider: p });
    await expect(be.connect()).rejects.toThrow(/rejected/i);
    p.setFailure('syncing');
    expect(await p.isConsensusEstablished()).toBe(false);
    p.setFailure(null);
    expect(await p.isConsensusEstablished()).toBe(true);
  });

  test('the demo signature never verifies as a real one (all-zero key)', async () => {
    const p = createDemoProvider({ allow: true, latencyMs: 0 });
    const r = (await p.sign('hi')) as { publicKey: string };
    expect(r.publicKey).toBe('00'.repeat(32));
  });

  test('demo key and demo address match so backup and rating succeed, while a spoofed real provider still fails signer check', async () => {
    const p = createDemoProvider({ allow: true, latencyMs: 0 });
    const be = new MiniAppBackend({ provider: p });
    const acct = await be.connect();
    expect(acct).not.toBeNull();

    const signed = await be.signMessage('hello demo');
    expect(signed.publicKeyHex).toBe('00'.repeat(32));
    expect(DEMO_ADDRESS).toBe('NQ07 0000 0000 0000 0000 0000 0000 0000 0000');
    expect(signed.address).toBe(acct!.address);
    const verified = await verifySignedMessage({
      message: 'hello demo',
      publicKey: signed.publicKeyHex,
      signature: signed.signatureHex,
      accept: ['signed-message', 'connect-challenge'],
    });
    expect(verified.ok).toBe(false);

    // State backup with demo provider succeeds instead of "signed by a different account"
    const rows = new Map<string, BackupEnvelope>();
    const transport: BackupTransport = {
      get: async (a) => rows.get(a) ?? null,
      put: async (e) => { rows.set(e.address, e); },
    };
    const backup = createStateBackup({
      app: 'nimiq.cool',
      origin: 'https://nimiq.cool',
      transport,
      signMessage: (m) => be.signMessage(m),
    });
    expect(await backup.save(acct!.address, { score: 10 })).toEqual({ state: 'saved', version: 1 });

    // Rating authorization with demo provider succeeds instead of shell.rateErrSign
    const NONCE = '0123456789abcdef0123456789abcdef';
    const realFetch = globalThis.fetch;
    clearRateTokens();
    try {
      globalThis.fetch = (async (url: string) => {
        const u = new URL(String(url));
        if (u.pathname === '/api/challenge') {
          return { ok: true, status: 200, json: async () => ({ nonce: NONCE, message: `nimiq.build sign-in\napp: nimiq.cool\nnonce: ${NONCE}` }) } as Response;
        }
        return { ok: true, status: 200, json: async () => ({ token: 'demo-tok', display: 'demo' }) } as Response;
      }) as unknown as typeof fetch;

      const demoWallet = createWallet({ mode: 'miniapp' }, { miniApp: { provider: p } });
      await demoWallet.connect();
      const rateClient = createRateClient({ app: 'nimiq.cool', server: 'https://fb.test', wallet: demoWallet });
      await rateClient.prefetch();
      const rating = rateClient.authorize();
      expect(typeof rating).not.toBe('string');
      expect(await (rating as Promise<string | { error: string }>)).toBe('demo-tok');

      // A real provider spoofing isDemo: true must NEVER reach the demo path
      // (neither with another key nor with the all-zero key).
      const addrA = addressFromPublicKey(new Uint8Array(32).fill(0x11));
      for (const spoofKey of ['22'.repeat(32), '00'.repeat(32)]) {
        const spoofedProvider = {
          isDemo: true,
          listAccounts: async () => [addrA],
          sendBasicTransaction: async () => 'tx',
          sendBasicTransactionWithData: async () => 'tx',
          sign: async () => ({ publicKey: spoofKey, signature: 'cd'.repeat(64) }),
        } as unknown as MiniAppProvider;
        const spoofedBe = new MiniAppBackend({ provider: spoofedProvider });
        await spoofedBe.connect();
        const spoofedBackup = createStateBackup({
          app: 'nimiq.cool',
          origin: 'https://nimiq.cool',
          transport,
          signMessage: (m) => spoofedBe.signMessage(m),
        });
        expect(await spoofedBackup.save(addrA, { score: 20 })).toEqual({
          state: 'refused',
          reason: 'signed by a different account',
        });

        const spoofedWallet = createWallet({ mode: 'miniapp' }, { miniApp: { provider: spoofedProvider } });
        await spoofedWallet.connect();
        clearRateTokens();
        const spoofedRate = createRateClient({ app: 'nimiq.cool', server: 'https://fb.test', wallet: spoofedWallet });
        await spoofedRate.prefetch();
        const spoofedRating = spoofedRate.authorize();
        expect(await (spoofedRating as Promise<string | { error: string }>)).toEqual({ error: 'shell.rateErrSign' });
      }
    } finally {
      globalThis.fetch = realFetch;
      clearRateTokens();
    }
  });

  test('demo provider through real SDK init() keeps burn DEMO_ADDRESS, makes no RPC read, and still blocks spoofed isDemo providers', async () => {
    expect(DEMO_ADDRESS).toBe('NQ07 0000 0000 0000 0000 0000 0000 0000 0000');

    const realFetch = globalThis.fetch;
    const fetchUrls: string[] = [];
    globalThis.fetch = (async (url: string) => {
      fetchUrls.push(String(url));
      return { ok: true, status: 200, json: async () => ({ result: { data: 2_000_000 } }) } as Response;
    }) as unknown as typeof fetch;

    try {
      const rawDemo = createDemoProvider({ allow: true, latencyMs: 0 });
      (globalThis as any).window = { nimiq: rawDemo };
      const wrappedDemo = (await initMiniAppSdk({ timeout: 200 })) as unknown as MiniAppProvider;
      const demoBe = new MiniAppBackend({ provider: wrappedDemo });

      const acct = await demoBe.connect();
      expect(acct!.address).toBe(DEMO_ADDRESS);
      await demoBe.signAndSend({ recipient: DEMO_ADDRESS, valueLuna: 100 });
      const signed = await demoBe.signMessage('hello through init');
      expect(signed.address).toBe(DEMO_ADDRESS);
      expect(fetchUrls).toEqual([]);

      // A real provider with isDemo: true through init() must NOT reach the demo path:
      // it still uses the RPC head check and still fails the signer check.
      const addrA = addressFromPublicKey(new Uint8Array(32).fill(0x11));
      const spoofedRaw = {
        isDemo: true,
        listAccounts: async () => [addrA],
        sendBasicTransaction: async () => 'tx-spoof',
        sendBasicTransactionWithData: async () => 'tx-spoof',
        sign: async () => ({ publicKey: '00'.repeat(32), signature: 'cd'.repeat(64) }),
        isConsensusEstablished: async () => true,
        getBlockNumber: async () => 1_000_000,
      };
      (globalThis as any).window = { nimiq: spoofedRaw };
      const wrappedSpoof = (await initMiniAppSdk({ timeout: 200 })) as unknown as MiniAppProvider;
      const spoofBe = new MiniAppBackend({ provider: wrappedSpoof });
      await spoofBe.connect();
      await spoofBe.signAndSend({ recipient: addrA, valueLuna: 100 });
      expect(fetchUrls.length).toBeGreaterThan(0);
      const spoofSigned = await spoofBe.signMessage('spoof through init');
      expect(spoofSigned.address).not.toBe(addrA);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
