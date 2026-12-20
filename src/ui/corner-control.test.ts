// Data pins for the corner control, plus a DOM block for the receive view.
//
// Most of this file pins data rather than rendering. The receive block is the
// exception and earns it: showing one asset's address under another asset's
// name is the one failure in this component that costs somebody money.
import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { init as initMiniAppSdk } from '@nimiq/mini-app-sdk';
import { FIAT_FLAGS, NATIVE_NAMES, addressGrid, menuShift, mountMiniWallet, type CornerControlOptions, type ShellContact } from './corner-control';
import { FLAG_SVG } from '../flags/data';
import { SHELL_LANGUAGES, FEATURED_LANGUAGES, shellLocales, mergeLocales } from '../locales';
import { createI18n } from '../i18n';
import { formatAddressBlocks, significantChars } from './address-input';
import { createWallet, MiniAppBackend, payThenConfirm, type HubClient, type MiniAppProvider, type Wallet } from '../wallet';

describe('corner-control data', () => {
  test('every fiat flag code has bundled artwork', () => {
    for (const [ticker, code] of Object.entries(FIAT_FLAGS)) {
      expect(FLAG_SVG[code], `${ticker} → ${code}`).toBeDefined();
    }
  });

  test('every shell + featured language has a native display name', () => {
    for (const lang of [...SHELL_LANGUAGES, ...FEATURED_LANGUAGES]) {
      expect(NATIVE_NAMES[lang.id], lang.id).toBeDefined();
    }
  });

  test('the menu strings exist in every shipped locale', () => {
    const keys = [
      'shell.receive', 'shell.amountsIn', 'shell.openInPay', 'shell.network',
      'shell.createCashlink', 'shell.newToNimiq',
    ];
    for (const [locale, messages] of Object.entries(shellLocales)) {
      for (const key of keys) {
        expect((messages as Record<string, string>)[key], `${locale}:${key}`).toBeDefined();
      }
    }
  });

  // Wallet-less pages (a kid app on device pairing, a portal chooser) mount the
  // corner WITHOUT a wallet and get the language-only presentation. tsc is the
  // real gate here; this pins the contract so `wallet` can't quietly go required
  // again — that would push those pages back onto the mismatched language pill.
  test('the corner mounts without a wallet (language-only pages)', () => {
    const langOnly: CornerControlOptions = { i18n: {} as never };
    expect(langOnly.wallet).toBeUndefined();
  });

  // v0.5.0 gave those pages the mini-app FACE too — chrome-less flag, no pill —
  // so the nimiq.kids portal header lost the control outline every wallet page
  // still wore (Andjroo, 7/31). The menu gating is legitimately shared; the face
  // is not. No DOM in this suite, so pin both halves at the source: the mount
  // stamps data-face, and data-face carries the pill.
  test('a wallet-less corner wears the outline pill, not the mini-app flag', async () => {
    const src = await Bun.file(new URL('./corner-control.ts', import.meta.url)).text();
    expect(src).toContain("if (!wallet) root.dataset.face = 'lang';");
    expect(src).toMatch(/\.nq-cc\[data-face="lang"\] \.nq-cc-face-flag \{[^}]*border-radius:999px/);
  });

  // v0.9.0 traded the outline for elevation (Andjroo, 8/3: "remove the gray line
  // ... around the actual white of the pill"). The pill must still READ as a
  // control on the 16 hosts that style nothing themselves, so what replaced the
  // border is pinned here: a surface and a shadow, and the foreground that has to
  // travel with them — the caret is currentColor, so a white pill with an
  // inherited light colour would be a blank white lozenge on a dark header.
  test('the language pill reads through elevation, never a border', async () => {
    const src = await Bun.file(new URL('./corner-control.ts', import.meta.url)).text();
    const rule = src.match(/\.nq-cc\[data-face="lang"\] \.nq-cc-face-flag \{[^}]*\}/)?.[0] ?? '';
    expect(rule).toContain('border:none');
    expect(rule).not.toMatch(/border:\s*1px/);
    expect(rule).toContain('--nq-cc-face-bg');
    expect(rule).toContain('--nq-cc-face-fg');
    expect(rule).toContain('--nq-cc-face-shadow');
  });

  // The currency grid used to be gated on getBalanceLuna, which made it
  // unreachable on exactly the wallet-less pages above — a display preference
  // hidden behind being signed in. These pin the decoupled contract: `fiat`
  // stands alone, and `onChange` is how a fiat-only host prices its own screens.
  test('fiat needs no wallet and no balance source', () => {
    const fiatOnly: CornerControlOptions = {
      i18n: {} as never,
      fiat: { currencies: ['USD', 'EUR'], rate: async () => null },
    };
    expect(fiatOnly.wallet).toBeUndefined();
    expect(fiatOnly.getBalanceLuna).toBeUndefined();
    expect(fiatOnly.fiat!.currencies).toHaveLength(2);
  });

  test('fiat.onChange is part of the contract', () => {
    const seen: string[] = [];
    const withHook: CornerControlOptions = {
      i18n: {} as never,
      fiat: {
        currencies: ['USD'], rate: async () => null,
        onChange: (ticker) => seen.push(ticker),
      },
    };
    withHook.fiat!.onChange!('EUR');
    expect(seen).toEqual(['EUR']);
  });

  // The bug row is a seam like every other one here: absent option, no row. It
  // takes either an options object (the shell owns the sheet) or a plain
  // callback (the host renders its own).
  test('reportBug is optional, and accepts either form', () => {
    const none: CornerControlOptions = { i18n: {} as never };
    expect(none.reportBug).toBeUndefined();

    const shellOwned: CornerControlOptions = {
      i18n: {} as never,
      reportBug: { endpoint: '/api/feedback', context: { surface: 'kid' } },
    };
    expect(typeof shellOwned.reportBug).toBe('object');

    let opened = 0;
    const hostOwned: CornerControlOptions = { i18n: {} as never, reportBug: () => { opened += 1; } };
    (hostOwned.reportBug as () => void)();
    expect(opened).toBe(1);
  });

  // A bug on a wallet-less page is still a bug. The row must NOT carry the
  // nq-cc-when-hub / nq-cc-when-connected gates the wallet rows use, or the kid
  // app and every mini-app surface would render the menu without it.
  test('the bug row is ungated by wallet state', async () => {
    const src = await Bun.file(new URL('./corner-control.ts', import.meta.url)).text();
    const row = src.match(/const row = el\('button', 'nq-cc-cell nq-cc-cell-report nq-cc-report'[^;]*;/);
    expect(row).not.toBeNull();
    expect(row![0]).not.toContain('nq-cc-when-');
  });

  test('the bug row strings exist in every shipped locale', () => {
    const keys = [
      'shell.reportBug', 'shell.fbType', 'shell.fbBug', 'shell.fbIdea', 'shell.fbQuestion',
      'shell.fbSummary', 'shell.fbDetails', 'shell.fbIncludeDiag', 'shell.fbSend',
      'shell.fbSending', 'shell.fbThanks', 'shell.fbFailed', 'shell.fbFailEmail',
    ];
    for (const [locale, messages] of Object.entries(shellLocales)) {
      for (const key of keys) {
        expect((messages as Record<string, string>)[key], `${locale}:${key}`).toBeDefined();
      }
    }
  });

  test('every ticker a host may offer has flag artwork', () => {
    // The Nimiq wallet's full FIAT_CURRENCIES_OFFERED, minus XOF which is
    // deliberately text-only (eight countries share it, so any one flag names
    // the wrong country). Andrew's own crypto-ownership data is why this list
    // matters: PHP, NGN, PKR and IDR are top-ten crypto markets that used to
    // render as bare text.
    const walletOffered = ['AED', 'ARS', 'AUD', 'BRL', 'CAD', 'CHF', 'CLP', 'CNY', 'CRC',
      'CZK', 'DKK', 'EUR', 'GBP', 'GMD', 'GTQ', 'HKD', 'HUF', 'IDR', 'ILS', 'INR', 'JPY',
      'KRW', 'MXN', 'MYR', 'NGN', 'NOK', 'NZD', 'PHP', 'PKR', 'PLN', 'RUB', 'SEK', 'SGD',
      'THB', 'TRY', 'TWD', 'UAH', 'USD', 'VND', 'ZAR'];
    for (const ticker of walletOffered) {
      expect(FIAT_FLAGS[ticker], `${ticker} needs a flag`).toBeDefined();
      expect(FLAG_SVG[FIAT_FLAGS[ticker]!], `art for ${ticker}`).toBeDefined();
    }
    expect(FIAT_FLAGS.XOF, 'XOF stays text-only on purpose').toBeUndefined();

    // nimiq.kids offers all 14 its rate feed returns; each needs a hexagon.
    const offered = ['USD', 'EUR', 'GBP', 'MXN', 'BRL', 'CNY', 'INR',
      'JPY', 'CHF', 'CAD', 'AUD', 'KRW', 'TRY', 'VND'];
    for (const ticker of offered) expect(FIAT_FLAGS[ticker], ticker).toBeDefined();
  });
});

describe('receive view names the chain it is showing', () => {
  const NIM_ADDRESS = 'NQ34 248H 8MB8 8QK2 5RVK EM8Q QJ8N 2Q5R 3XRK';
  const POLYGON_ADDRESS = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';

  function mount() {
    const w = new Window();
    for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle']) {
      (globalThis as unknown as Record<string, unknown>)[key] =
        (w as unknown as Record<string, unknown>)[key];
    }
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    const wallet = {
      mode: 'hub',
      account: { address: NIM_ADDRESS, label: 'Test' },
      connect: async () => null,
      signAndSend: async () => ({ txHash: '' }),
      pay: async () => ({ txHash: '' }),
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: () => () => {},
      disconnect: () => {},
    } as unknown as Wallet;
    const host = w.document.createElement('div') as unknown as HTMLElement;
    mountMiniWallet(host, {
      wallet,
      i18n,
      assets: [
        { ticker: 'NIM', name: 'Nimiq', network: 'Nimiq', decimals: 5,
          address: NIM_ADDRESS, balance: async () => 1n },
        { ticker: 'USDT', name: 'Tether USD', network: 'Polygon', decimals: 6,
          address: POLYGON_ADDRESS, balance: async () => 1n },
      ],
    });
    return { host, i18n };
  }
  const settle = () => new Promise((r) => setTimeout(r, 40));

  // The whole point of #120: before this, tapping any row showed the NIM
  // address, because the receive view only ever read wallet.account.
  test('selecting an asset shows THAT asset address, not the account one', async () => {
    const { host } = mount();
    await settle();
    const rows = host.querySelectorAll('.nq-al-row');
    (rows[1] as HTMLElement).click();
    await settle();
    const shown = host.querySelector('.nq-cc-address')?.textContent ?? '';
    expect(shown).toContain('0x71C7656EC7ab88b098defB751B7401B5f6d8976F');
    expect(shown).not.toContain('NQ34');
  });

  test('the chain is stated on the receive screen, not only in the row', async () => {
    const { host } = mount();
    await settle();
    (host.querySelectorAll('.nq-al-row')[1] as HTMLElement).click();
    await settle();
    const warn = host.querySelector('.nq-cc-net-warn');
    expect(warn?.hasAttribute('hidden')).toBe(false);
    expect(warn?.textContent).toContain('Polygon');
    expect(warn?.textContent).toContain('USDT');
  });

  // Both are three-row blocks, which is what upstream keeps constant: NIM as
  // nine four-char cells in three columns, Polygon as three fourteens in one.
  // Neither wraps as a ragged string.
  test('each address renders as a three-row block', async () => {
    const { host } = mount();
    await settle();

    (host.querySelectorAll('.nq-al-row')[1] as HTMLElement).click();
    await settle();
    const polygonCells = host.querySelectorAll('.nq-cc-address span');
    expect(polygonCells).toHaveLength(3);
    expect([...polygonCells].map((c) => c.textContent).join(''))
      .toBe('0x71C7656EC7ab88b098defB751B7401B5f6d8976F');

    (host.querySelectorAll('.nq-al-row')[0] as HTMLElement).click();
    await settle();
    const nimCells = host.querySelectorAll('.nq-cc-address span');
    expect(nimCells).toHaveLength(9);
    expect([...new Set([...nimCells].map((c) => c.textContent?.length))]).toEqual([4]);
  });

  // The account's own NIM address is not a wrong-chain hazard, and a warning on
  // every screen is a warning nobody reads.
  test('the NIM row warns too, but the bare account view does not', async () => {
    const { host } = mount();
    await settle();
    (host.querySelectorAll('.nq-al-row')[0] as HTMLElement).click();
    await settle();
    expect(host.querySelector('.nq-cc-net-warn')?.textContent).toContain('Nimiq');
  });

  // applyLang() rewrites every i18n node from its key, which would blank an
  // interpolated warning and drop the asset ticker from the back label.
  test('a language switch keeps the warning and the per-asset label', async () => {
    const { host, i18n } = mount();
    await settle();
    (host.querySelectorAll('.nq-al-row')[1] as HTMLElement).click();
    await settle();
    i18n.setLanguage('de');
    await settle();
    const warn = host.querySelector('.nq-cc-net-warn')?.textContent ?? '';
    expect(warn).toContain('Polygon');
    expect(warn).toContain('USDT');
    // The ticker rides the view TITLE now, not the back button: the back
    // control is a bare chevron, because a label that is also the way out asks
    // one control to mean two things.
    expect(host.querySelector('.nq-cc-view-title')?.textContent).toContain('USDT');
  });
});

describe('switching account drops the previous account money', () => {
  const A = 'NQ34 248H 8MB8 8QK2 5RVK EM8Q QJ8N 2Q5R 3XRK';
  const B = 'NQ21 8LNC MJD3 D7T4 8FSX N5M8 5V2M A9GY 4KUJ';

  function mount(
    read: () => Promise<bigint> = async () => 4_218_37500n,
    extra: Partial<CornerControlOptions> = {},
  ) {
    const w = new Window();
    for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'window']) {
      (globalThis as unknown as Record<string, unknown>)[key] =
        (w as unknown as Record<string, unknown>)[key];
    }
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    let account: { address: string; label: string } | null = { address: A, label: 'A' };
    const listeners = new Set<(a: unknown) => void>();
    const wallet = {
      mode: 'hub',
      get account() { return account; },
      connect: async () => { account = { address: B, label: 'B' }; for (const l of listeners) l(account); return account; },
      signAndSend: async () => ({ txHash: '' }),
      pay: async () => ({ txHash: 'ok' }),
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: (cb: (a: unknown) => void) => { listeners.add(cb); return () => listeners.delete(cb); },
      disconnect: () => { account = null; for (const l of listeners) l(null); },
    } as unknown as Wallet;
    const host = w.document.createElement('div') as unknown as HTMLElement;
    mountMiniWallet(host, {
      wallet,
      i18n,
      assets: [{ ticker: 'NIM', name: 'Nimiq', network: 'Nimiq', decimals: 5,
        address: A, balance: read }],
      ...extra,
    });
    return { host, wallet };
  }
  const settle = () => new Promise((r) => setTimeout(r, 50));

  // The bug this closes: the balance rows keep their last value on purpose (a
  // flaky RPC must not blank a real balance), which across an account switch
  // means showing one account's money under another account's name.
  //
  // The second account's read is held open so the WINDOW between the switch and
  // the new figure is observable. That window is the whole bug: without the
  // clear it shows the previous account's balance, confidently.
  test('the previous balance does not survive the switch', async () => {
    let releaseSecondRead: (v: bigint) => void = () => {};
    let readCount = 0;
    const { host, wallet } = mount(() => {
      readCount += 1;
      if (readCount === 1) return Promise.resolve(4_218_37500n);
      return new Promise<bigint>((resolve) => { releaseSecondRead = resolve; });
    });
    await settle();
    expect(host.querySelector('.nq-al-units')?.textContent).toContain('4');

    await wallet.connect();
    await settle();
    const during = host.querySelector('.nq-al-units');
    expect(during?.textContent).toBe('—');
    expect(during?.className).toContain('nq-al-pending');

    releaseSecondRead(11_100000n);
    await settle();
    expect(host.querySelector('.nq-al-units')?.textContent).toContain('11');
  });

  // A receive screen left open after a switch would be showing the previous
  // account's address, which is where money arrives.
  test('an open receive screen closes on the switch', async () => {
    const { host, wallet } = mount();
    await settle();
    (host.querySelectorAll('.nq-al-row')[0] as HTMLElement).click();
    await settle();
    expect(host.querySelector('.nq-cc')?.className).toContain('nq-cc-show-receive');
    await wallet.connect();
    await settle();
    expect(host.querySelector('.nq-cc')?.className).not.toContain('nq-cc-show-receive');
  });

  test('receive rows open the new account address after an account switch and ignore a slow balance from the old account', async () => {
    const EVM_A = '0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    const EVM_B = '0xBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
    let currentEvm = EVM_A;
    let releaseOldBalance: (v: bigint) => void = () => {};
    let reads = 0;

    const w = new Window();
    for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'window']) {
      (globalThis as unknown as Record<string, unknown>)[key] =
        (w as unknown as Record<string, unknown>)[key];
    }
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    let account: { address: string; label: string } | null = { address: A, label: 'A' };
    const listeners = new Set<(a: unknown) => void>();
    const wallet = {
      mode: 'hub',
      get account() { return account; },
      connect: async () => {
        account = { address: B, label: 'B' };
        currentEvm = EVM_B;
        for (const l of listeners) l(account);
        return account;
      },
      signAndSend: async () => ({ txHash: '' }),
      pay: async () => ({ txHash: 'ok' }),
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: (cb: (a: unknown) => void) => { listeners.add(cb); return () => listeners.delete(cb); },
      disconnect: () => { account = null; for (const l of listeners) l(null); },
    } as unknown as Wallet;
    const host = w.document.createElement('div') as unknown as HTMLElement;
    mountMiniWallet(host, {
      wallet,
      i18n,
      assets: () => [{
        ticker: 'USDC',
        network: 'Polygon',
        decimals: 6,
        address: currentEvm,
        balance: () => {
          reads += 1;
          if (reads === 1) return new Promise<bigint>((r) => { releaseOldBalance = r; });
          return new Promise<bigint>(() => {});
        },
      }],
    });
    await settle();

    await wallet.connect();
    releaseOldBalance(777_000_000n);
    await settle();

    expect(host.querySelector('.nq-al-units')?.textContent).toBe('—');
    (host.querySelector('.nq-al-row') as HTMLElement).click();
    await settle();
    const shown = host.querySelector('.nq-cc-address')?.textContent ?? '';
    expect(shown.toUpperCase()).toContain('BBBB');
    expect(shown.toUpperCase()).not.toContain('AAAA');
  });

  test('switching account or disconnecting closes and clears QR, request-link, and send sheets', async () => {
    const fakeIcon = (addr: string) => {
      const s = document.createElement('span');
      s.textContent = addr.slice(0, 9);
      return s;
    };
    const fakeQr = (payload: string) => {
      const s = document.createElement('span');
      s.textContent = payload;
      return s;
    };

    // 1. Account switch closes QR, request-link, and send sheets
    const { host, wallet } = mount(undefined, { identicon: fakeIcon, qr: fakeQr, getBalanceLuna: async () => 500_000 });
    await settle();
    const root = host.querySelector('.nq-cc')!;

    // Open receive -> QR sheet -> request sheet
    (host.querySelector('.nq-cc-receive') as HTMLElement).click();
    (host.querySelector('.nq-cc-qr-open') as HTMLElement).click();
    expect(root.classList.contains('nq-cc-show-qr')).toBe(true);
    expect(host.querySelector('.nq-cc-view-qr .nq-cc-qr')?.textContent).toContain(A.replace(/\s+/g, ''));
    expect(host.querySelector('.nq-cc-qr-line')?.textContent).toContain('NQ34');

    (host.querySelector('.nq-cc-request-open') as HTMLElement).click();
    expect(root.classList.contains('nq-cc-show-request')).toBe(true);
    expect(host.querySelector('.nq-cc-request-link')?.textContent).toContain(A.replace(/\s+/g, ''));

    // Also open send step 2
    (host.querySelector('.nq-cc-send') as HTMLElement).click();
    const addrField = host.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement;
    addrField.value = B;
    addrField.dispatchEvent(new window.Event('input'));
    expect(root.classList.contains('nq-cc-show-send')).toBe(true);

    // Switch account from A to B
    await wallet.connect();
    await settle();

    expect(root.classList.contains('nq-cc-show-receive')).toBe(false);
    expect(root.classList.contains('nq-cc-show-qr')).toBe(false);
    expect(root.classList.contains('nq-cc-show-request')).toBe(false);
    expect(root.classList.contains('nq-cc-show-sendto')).toBe(false);
    expect(root.classList.contains('nq-cc-show-send')).toBe(false);
    expect(host.querySelector('.nq-cc-view-qr .nq-cc-qr')?.textContent).toBe('');
    expect(host.querySelector('.nq-cc-qr-line')?.textContent).toBe('');
    expect(host.querySelector('.nq-cc-request-link')?.textContent).toBe('');

    // 2. Disconnect also closes and clears them
    (host.querySelector('.nq-cc-receive') as HTMLElement).click();
    (host.querySelector('.nq-cc-qr-open') as HTMLElement).click();
    (host.querySelector('.nq-cc-request-open') as HTMLElement).click();
    (host.querySelector('.nq-cc-send') as HTMLElement).click();
    expect(root.classList.contains('nq-cc-show-qr')).toBe(true);
    expect(root.classList.contains('nq-cc-show-request')).toBe(true);
    expect(root.classList.contains('nq-cc-show-sendto')).toBe(true);

    wallet.disconnect();
    await settle();

    expect(root.classList.contains('nq-cc-show-receive')).toBe(false);
    expect(root.classList.contains('nq-cc-show-qr')).toBe(false);
    expect(root.classList.contains('nq-cc-show-request')).toBe(false);
    expect(root.classList.contains('nq-cc-show-sendto')).toBe(false);
    expect(root.classList.contains('nq-cc-show-send')).toBe(false);
    expect(host.querySelector('.nq-cc-view-qr .nq-cc-qr')?.textContent).toBe('');
    expect(host.querySelector('.nq-cc-qr-line')?.textContent).toBe('');
    expect(host.querySelector('.nq-cc-request-link')?.textContent).toBe('');
  });

  test('in-flight payment keeps send sheet open for pending warning and errors, then applies account switch', async () => {
    function mountControllable(payImpl: () => Promise<{ txHash: string }>) {
      const w = new Window();
      for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'window']) {
        (globalThis as unknown as Record<string, unknown>)[key] =
          (w as unknown as Record<string, unknown>)[key];
      }
      const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
      let account: { address: string; label: string } | null = { address: A, label: 'A' };
      const listeners = new Set<(a: unknown) => void>();
      const setAccount = (next: { address: string; label: string } | null) => {
        account = next;
        for (const l of listeners) l(account);
      };
      const wallet = {
        mode: 'hub',
        get account() { return account; },
        connect: async () => { setAccount({ address: B, label: 'B' }); return account; },
        signAndSend: async () => ({ txHash: '' }),
        pay: payImpl,
        signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
        onAccountChange: (cb: (a: unknown) => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        disconnect: () => setAccount(null),
      } as unknown as Wallet;
      const host = w.document.createElement('div') as unknown as HTMLElement;
      const fakeIcon = (addr: string) => { const s = document.createElement('span'); s.textContent = addr.slice(0, 9); return s; };
      const fakeQr = (payload: string) => { const s = document.createElement('span'); s.textContent = payload; return s; };
      mountMiniWallet(host, {
        wallet,
        i18n,
        balance: false,
        identicon: fakeIcon,
        qr: fakeQr,
      });
      return { host, wallet, setAccount };
    }

    function startSend(host: HTMLElement) {
      (host.querySelector('.nq-cc-send') as HTMLElement).click();
      const addrField = host.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement;
      addrField.value = B;
      addrField.dispatchEvent(new window.Event('input'));
      const amount = host.querySelector('.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
      amount.value = '1';
      amount.dispatchEvent(new window.Event('input'));
      (host.querySelector('.nq-cc-send-confirm') as HTMLButtonElement).click();
    }

    // 1. Account switch while pay() is in flight -> PENDING keeps warning visible
    {
      let rejectPay: (e: unknown) => void = () => {};
      const { host, setAccount } = mountControllable(() => new Promise((_, rej) => { rejectPay = rej; }));
      const root = host.querySelector('.nq-cc')!;
      startSend(host);
      expect(root.classList.contains('nq-cc-show-send')).toBe(true);

      setAccount({ address: B, label: 'B' });
      expect(root.classList.contains('nq-cc-show-send')).toBe(true);

      rejectPay(new Error('PENDING: tx propagating'));
      await settle();

      expect(root.classList.contains('nq-cc-show-send')).toBe(true);
      const pendingEl = host.querySelector('.nq-cc-send-pending') as HTMLElement;
      expect(pendingEl.hidden).toBe(false);
      expect(pendingEl.textContent).toContain("Still confirming, so don't send it again");
    }

    // 2. Account switch while pay() is in flight -> clear pre-sign failure keeps error visible and disables resending
    {
      let rejectPay: (e: unknown) => void = () => {};
      const { host, setAccount } = mountControllable(() => new Promise((_, rej) => { rejectPay = rej; }));
      const root = host.querySelector('.nq-cc')!;
      startSend(host);

      setAccount({ address: B, label: 'B' });
      expect(root.classList.contains('nq-cc-show-send')).toBe(true);

      rejectPay(new Error('insufficient funds'));
      await settle();

      expect(root.classList.contains('nq-cc-show-send')).toBe(true);
      expect(host.querySelector('.nq-cc-send-error')?.textContent).not.toBe('');
      expect((host.querySelector('.nq-cc-send-confirm') as HTMLButtonElement).disabled).toBe(true);
    }
    // 2b. Account switch while pay() is in flight -> unknown error keeps pending warning visible and disables resending
    {
      let rejectPay: (e: unknown) => void = () => {};
      const { host, setAccount } = mountControllable(() => new Promise((_, rej) => { rejectPay = rej; }));
      const root = host.querySelector('.nq-cc')!;
      startSend(host);

      setAccount({ address: B, label: 'B' });
      expect(root.classList.contains('nq-cc-show-send')).toBe(true);

      rejectPay(new Error('rpc exploded'));
      await settle();

      expect(root.classList.contains('nq-cc-show-send')).toBe(true);
      expect(host.querySelector('.nq-cc-send-error')?.textContent).toBe('');
      expect((host.querySelector('.nq-cc-send-pending') as HTMLElement).hidden).toBe(false);
      expect((host.querySelector('.nq-cc-send-confirm') as HTMLButtonElement).disabled).toBe(true);
    }

    // 3. Account switch while pay() is in flight -> cancel closes sheet after settle
    {
      let rejectPay: (e: unknown) => void = () => {};
      const { host, setAccount } = mountControllable(() => new Promise((_, rej) => { rejectPay = rej; }));
      const root = host.querySelector('.nq-cc')!;
      startSend(host);

      setAccount({ address: B, label: 'B' });
      expect(root.classList.contains('nq-cc-show-send')).toBe(true);

      rejectPay(new Error('User rejected'));
      await settle();

      expect(root.classList.contains('nq-cc-show-send')).toBe(false);
    }

    // 4. Same account with different spacing/case closes nothing, including an open QR
    {
      const { host, setAccount } = mountControllable(async () => ({ txHash: 'ok' }));
      const root = host.querySelector('.nq-cc')!;
      (host.querySelector('.nq-cc-receive') as HTMLElement).click();
      (host.querySelector('.nq-cc-qr-open') as HTMLElement).click();
      expect(root.classList.contains('nq-cc-show-qr')).toBe(true);
      const qrBefore = host.querySelector('.nq-cc-view-qr .nq-cc-qr')?.textContent;

      setAccount({ address: A.replace(/\s+/g, '').toLowerCase(), label: 'A' });
      await settle();

      expect(root.classList.contains('nq-cc-show-qr')).toBe(true);
      expect(root.classList.contains('nq-cc-show-receive')).toBe(true);
      expect(host.querySelector('.nq-cc-view-qr .nq-cc-qr')?.textContent).toBe(qrBefore);
    }

    // 5. Null followed by the same address closes nothing when no other account came between;
    //    another account in between DOES apply the switch
    {
      let rejectPay: (e: unknown) => void = () => {};
      const { host, setAccount } = mountControllable(() => new Promise((_, rej) => { rejectPay = rej; }));
      const root = host.querySelector('.nq-cc')!;
      startSend(host);

      setAccount(null);
      setAccount({ address: A.replace(/\s+/g, '').toLowerCase(), label: 'A' });
      rejectPay(new Error('User rejected'));
      await settle();

      expect(root.classList.contains('nq-cc-show-send')).toBe(true);
    }
    {
      let rejectPay: (e: unknown) => void = () => {};
      const { host, setAccount } = mountControllable(() => new Promise((_, rej) => { rejectPay = rej; }));
      const root = host.querySelector('.nq-cc')!;
      startSend(host);

      setAccount(null);
      setAccount({ address: B, label: 'B' });
      setAccount({ address: A, label: 'A' });
      rejectPay(new Error('User rejected'));
      await settle();

      expect(root.classList.contains('nq-cc-show-send')).toBe(false);
    }
    // Outside send: null followed by the same address after disconnect does not close an open EVM QR
    {
      const EVM = '0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
      const w = new Window();
      for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'window']) {
        (globalThis as unknown as Record<string, unknown>)[key] =
          (w as unknown as Record<string, unknown>)[key];
      }
      const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
      let account: { address: string; label: string } | null = { address: A, label: 'A' };
      const listeners = new Set<(a: unknown) => void>();
      const setAccount = (next: { address: string; label: string } | null) => {
        account = next;
        for (const l of listeners) l(account);
      };
      const wallet = {
        mode: 'hub',
        get account() { return account; },
        connect: async () => account,
        signAndSend: async () => ({ txHash: '' }),
        pay: async () => ({ txHash: 'ok' }),
        signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
        onAccountChange: (cb: (a: unknown) => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        disconnect: () => setAccount(null),
      } as unknown as Wallet;
      const host = w.document.createElement('div') as unknown as HTMLElement;
      const fakeIcon = (addr: string) => { const s = document.createElement('span'); s.textContent = addr.slice(0, 9); return s; };
      const fakeQr = (payload: string) => { const s = document.createElement('span'); s.textContent = payload; return s; };
      mountMiniWallet(host, {
        wallet, i18n, identicon: fakeIcon, qr: fakeQr,
        assets: [{ ticker: 'USDC', network: 'Polygon', decimals: 6, address: EVM, balance: async () => 1_000_000n }],
      });
      await settle();
      const root = host.querySelector('.nq-cc')!;
      setAccount(null);
      await settle();
      (host.querySelector('.nq-al-row') as HTMLElement).click();
      (host.querySelector('.nq-cc-qr-open') as HTMLElement).click();
      expect(root.classList.contains('nq-cc-show-qr')).toBe(true);

      setAccount({ address: A.replace(/\s+/g, '').toLowerCase(), label: 'A' });
      await settle();
      expect(root.classList.contains('nq-cc-show-qr')).toBe(true);
    }
  });

  test('a payment that never settles does not freeze the menu on account switch and reopening send disables the button with sending text', async () => {
    const w = new Window();
    for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'window']) {
      (globalThis as unknown as Record<string, unknown>)[key] =
        (w as unknown as Record<string, unknown>)[key];
    }
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    let account: { address: string; label: string } | null = { address: A, label: 'Account A' };
    const listeners = new Set<(a: unknown) => void>();
    const setAccount = (next: { address: string; label: string } | null) => {
      account = next;
      for (const l of listeners) l(account);
    };
    let payCalls = 0;
    const wallet = {
      mode: 'hub',
      get account() { return account; },
      connect: async () => account,
      signAndSend: async () => ({ txHash: '' }),
      pay: () => {
        payCalls += 1;
        return new Promise<{ txHash: string }>(() => {});
      },
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: (cb: (a: unknown) => void) => { listeners.add(cb); return () => listeners.delete(cb); },
      disconnect: () => setAccount(null),
    } as unknown as Wallet;
    const host = w.document.createElement('div') as unknown as HTMLElement;
    const fakeIcon = (addr: string) => { const s = document.createElement('span'); s.textContent = addr.slice(0, 9); return s; };
    const fakeQr = (payload: string) => { const s = document.createElement('span'); s.textContent = payload; return s; };
    const handle = mountMiniWallet(host, {
      wallet,
      i18n,
      balance: false,
      identicon: fakeIcon,
      qr: fakeQr,
    });
    const root = host.querySelector('.nq-cc')!;

    // Start a payment from A that never settles, then open A's QR too
    handle.open();
    (host.querySelector('.nq-cc-send') as HTMLElement).click();
    const addrField = host.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement;
    addrField.value = B;
    addrField.dispatchEvent(new window.Event('input'));
    const amount = host.querySelector('.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
    amount.value = '1';
    amount.dispatchEvent(new window.Event('input'));
    (host.querySelector('.nq-cc-send-confirm') as HTMLButtonElement).click();
    expect(payCalls).toBe(1);

    // Close menu, reopen, and open A's QR while payment is still in flight
    handle.close();
    handle.open();
    (host.querySelector('.nq-cc-receive') as HTMLElement).click();
    (host.querySelector('.nq-cc-qr-open') as HTMLElement).click();
    expect(root.classList.contains('nq-cc-show-qr')).toBe(true);
    expect(host.querySelector('.nq-cc-view-qr .nq-cc-qr')?.textContent).toContain(A.replace(/\s+/g, ''));

    // Switch account A -> B while the payment has never settled:
    // menu name updates immediately and A's QR closes (never keeps A's address).
    setAccount({ address: B, label: 'Account B' });
    expect(host.querySelector('.nq-cc-name')?.textContent).toBe('Account B');
    expect(host.querySelector('.nq-cc-face-label')?.textContent).toBe('Account B');
    expect(root.classList.contains('nq-cc-show-qr')).toBe(false);
    expect(host.querySelector('.nq-cc-view-qr .nq-cc-qr')?.textContent).toBe('');

    // Reopening the send sheet while that payment is still open disables the button,
    // shows A as the sender (not B), and shows "Sending" (not "Sent" / pending text).
    (host.querySelector('.nq-cc-send') as HTMLElement).click();
    expect(root.classList.contains('nq-cc-show-send')).toBe(true);
    const confirmBtn = host.querySelector('.nq-cc-send-confirm') as HTMLButtonElement;
    const msgEl = host.querySelector('.nq-cc-send-error') as HTMLElement;
    const senderNameEl = host.querySelector('.nq-cc-parties .nq-cc-party:first-child .nq-cc-party-name') as HTMLElement;
    const senderIconEl = host.querySelector('.nq-cc-parties .nq-cc-party:first-child .nq-cc-party-icon') as HTMLElement;
    expect(senderNameEl.textContent).toBe('Account A');
    expect(senderIconEl.textContent).toBe(A.slice(0, 9));
    expect(confirmBtn.disabled).toBe(true);
    expect(confirmBtn.textContent).toBe(i18n.t('shell.sending'));
    expect(msgEl.textContent).toBe(i18n.t('shell.sending'));
    expect(msgEl.textContent).not.toContain('Sent');
    expect(host.querySelector('.nq-cc-view-send')?.classList.contains('nq-cc-sent')).toBe(false);

    // Typing a fresh recipient/amount must NOT re-enable the send button.
    addrField.value = A;
    addrField.dispatchEvent(new window.Event('input'));
    amount.value = '2';
    amount.dispatchEvent(new window.Event('input'));
    expect(confirmBtn.disabled).toBe(true);
    expect(msgEl.textContent).toBe(i18n.t('shell.sending'));
    confirmBtn.click();
    expect(payCalls).toBe(1);

    handle.destroy();
  });

  test('reopened in-flight send keeps sender A and uses Sending across languages until wallet answers pending', async () => {
    const w = new Window();
    for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'window']) {
      (globalThis as unknown as Record<string, unknown>)[key] =
        (w as unknown as Record<string, unknown>)[key];
    }
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    let account: { address: string; label: string } | null = { address: A, label: 'Account A' };
    const listeners = new Set<(a: unknown) => void>();
    const setAccount = (next: { address: string; label: string } | null) => {
      account = next;
      for (const l of listeners) l(account);
    };
    let rejectPay!: (err: unknown) => void;
    const wallet = {
      mode: 'hub',
      get account() { return account; },
      connect: async () => account,
      signAndSend: async () => ({ txHash: '' }),
      pay: () => new Promise<{ txHash: string }>((_, rej) => { rejectPay = rej; }),
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: (cb: (a: unknown) => void) => { listeners.add(cb); return () => listeners.delete(cb); },
      disconnect: () => setAccount(null),
    } as unknown as Wallet;
    const host = w.document.createElement('div') as unknown as HTMLElement;
    const fakeIcon = (addr: string) => { const s = document.createElement('span'); s.textContent = addr.slice(0, 9); return s; };
    const handle = mountMiniWallet(host, {
      wallet,
      i18n,
      balance: false,
      identicon: fakeIcon,
    });

    // Start payment from A while wallet has not answered yet
    handle.open();
    (host.querySelector('.nq-cc-send') as HTMLElement).click();
    const addrField = host.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement;
    addrField.value = B;
    addrField.dispatchEvent(new window.Event('input'));
    const amount = host.querySelector('.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
    amount.value = '1';
    amount.dispatchEvent(new window.Event('input'));
    (host.querySelector('.nq-cc-send-confirm') as HTMLButtonElement).click();

    // Close menu, switch A -> B, reopen send sheet while wallet is still asking
    handle.close();
    handle.open();
    setAccount({ address: B, label: 'Account B' });
    (host.querySelector('.nq-cc-send') as HTMLElement).click();

    const viewSend = host.querySelector('.nq-cc-view-send') as HTMLElement;
    const confirmBtn = host.querySelector('.nq-cc-send-confirm') as HTMLButtonElement;
    const msgEl = host.querySelector('.nq-cc-send-error') as HTMLElement;
    const senderNameEl = host.querySelector('.nq-cc-parties .nq-cc-party:first-child .nq-cc-party-name') as HTMLElement;
    const senderIconEl = host.querySelector('.nq-cc-parties .nq-cc-party:first-child .nq-cc-party-icon') as HTMLElement;
    const doneLabel = host.querySelector('.nq-cc-send-done > span:not(.nq-cc-send-pending)') as HTMLElement;
    const pendingLabel = host.querySelector('.nq-cc-send-pending') as HTMLElement;

    expect(senderNameEl.textContent).toBe('Account A');
    expect(senderIconEl.textContent).toBe(A.slice(0, 9));
    expect(confirmBtn.disabled).toBe(true);
    expect(confirmBtn.textContent).toBe('Sending');
    expect(msgEl.textContent).toBe('Sending');
    expect(viewSend.classList.contains('nq-cc-sent')).toBe(false);

    // Every bundled locale has existing shell.sending and shell.sendPending strings
    for (const lang of Object.keys(shellLocales)) {
      const sending = shellLocales[lang]?.['shell.sending'];
      const pending = shellLocales[lang]?.['shell.sendPending'];
      expect(sending, `${lang} shell.sending`).toBeTruthy();
      expect(pending, `${lang} shell.sendPending`).toBeTruthy();
      i18n.setLanguage(lang);
      expect(msgEl.textContent, `${lang} in-flight message`).toBe(sending!);
      expect(msgEl.textContent, `${lang} in-flight not pending`).not.toBe(pending!);
      expect(confirmBtn.textContent, `${lang} in-flight button`).toBe(sending!);
    }

    i18n.setLanguage('en');
    // Only after the wallet answers PENDING does the sheet show the pending text
    rejectPay(new Error('PENDING: transaction still confirming'));
    await Promise.resolve();
    await Promise.resolve();
    expect(viewSend.classList.contains('nq-cc-sent')).toBe(true);
    expect(doneLabel.hidden).toBe(true);
    expect(pendingLabel.hidden).toBe(false);
    expect(pendingLabel.textContent).toBe(i18n.t('shell.sendPending'));

    handle.destroy();
  });

  test('null followed by the same address keeps an open QR open, while a real disconnect closes it after a short delay', async () => {
    const w = new Window();
    for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'window']) {
      (globalThis as unknown as Record<string, unknown>)[key] =
        (w as unknown as Record<string, unknown>)[key];
    }
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    let account: { address: string; label: string } | null = { address: A, label: 'A' };
    const listeners = new Set<(a: unknown) => void>();
    const setAccount = (next: { address: string; label: string } | null) => {
      account = next;
      for (const l of listeners) l(account);
    };
    const wallet = {
      mode: 'hub',
      get account() { return account; },
      connect: async () => account,
      signAndSend: async () => ({ txHash: '' }),
      pay: async () => ({ txHash: 'ok' }),
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: (cb: (a: unknown) => void) => { listeners.add(cb); return () => listeners.delete(cb); },
      disconnect: () => setAccount(null),
    } as unknown as Wallet;
    const host = w.document.createElement('div') as unknown as HTMLElement;
    const fakeIcon = (addr: string) => { const s = document.createElement('span'); s.textContent = addr.slice(0, 9); return s; };
    const fakeQr = (payload: string) => { const s = document.createElement('span'); s.textContent = payload; return s; };
    const handle = mountMiniWallet(host, {
      wallet,
      i18n,
      balance: false,
      identicon: fakeIcon,
      qr: fakeQr,
    });
    const root = host.querySelector('.nq-cc')!;

    // 1. Open QR for A, emit null then same address (synchronously and after 5ms) -> QR stays open
    (host.querySelector('.nq-cc-receive') as HTMLElement).click();
    (host.querySelector('.nq-cc-qr-open') as HTMLElement).click();
    expect(root.classList.contains('nq-cc-show-qr')).toBe(true);
    const qrBefore = host.querySelector('.nq-cc-view-qr .nq-cc-qr')?.textContent;

    setAccount(null);
    setAccount({ address: A.replace(/\s+/g, '').toLowerCase(), label: 'A' });
    await settle();
    expect(root.classList.contains('nq-cc-show-qr')).toBe(true);
    expect(root.classList.contains('nq-cc-show-receive')).toBe(true);
    expect(host.querySelector('.nq-cc-view-qr .nq-cc-qr')?.textContent).toBe(qrBefore);

    setAccount(null);
    await new Promise((r) => setTimeout(r, 5));
    setAccount({ address: A, label: 'A' });
    await settle();
    expect(root.classList.contains('nq-cc-show-qr')).toBe(true);
    expect(host.querySelector('.nq-cc-view-qr .nq-cc-qr')?.textContent).toBe(qrBefore);

    // 2. Null followed by a DIFFERENT account B closes QR immediately
    setAccount(null);
    setAccount({ address: B, label: 'B' });
    expect(root.classList.contains('nq-cc-show-qr')).toBe(false);
    expect(host.querySelector('.nq-cc-view-qr .nq-cc-qr')?.textContent).toBe('');

    // 3. Real disconnect (null with no reconnect) closes QR after the short delay
    (host.querySelector('.nq-cc-receive') as HTMLElement).click();
    (host.querySelector('.nq-cc-qr-open') as HTMLElement).click();
    expect(root.classList.contains('nq-cc-show-qr')).toBe(true);

    setAccount(null);
    // Not closed on the bare null alone
    expect(root.classList.contains('nq-cc-show-qr')).toBe(true);
    // Closed once the short delay elapses
    await settle();
    expect(root.classList.contains('nq-cc-show-qr')).toBe(false);
    expect(root.classList.contains('nq-cc-show-receive')).toBe(false);
    expect(host.querySelector('.nq-cc-view-qr .nq-cc-qr')?.textContent).toBe('');

    handle.destroy();
  });

  // Hashmark's wallet is an adapter over a betting key, where connect() means
  // "set up betting" and can route to onboarding. Offering that as "Switch
  // account" describes an action the app does not have.
  test('switchAccount:false removes the row without touching Disconnect', async () => {
    const { host } = mount(undefined, { switchAccount: false });
    await settle();
    const labels = [...host.querySelectorAll('.nq-cc-row')].map((r) => r.textContent);
    expect(labels.some((l) => l?.includes('Switch account'))).toBe(false);
    expect(host.querySelector('.nq-cc-disconnect')?.textContent).toBe('Disconnect');
  });

  test('the switch row exists and is not the disconnect', async () => {
    const { host } = mount();
    await settle();
    const labels = [...host.querySelectorAll('.nq-cc-row')].map((r) => r.textContent);
    expect(labels.some((l) => l?.includes('Switch account'))).toBe(true);
    expect(host.querySelector('.nq-cc-disconnect')?.textContent).toBe('Disconnect');
  });
});

describe('saved recipients', () => {
  const A = 'NQ34 248H 8MB8 8QK2 5RVK EM8Q QJ8N 2Q5R 3XRK';
  const CONTACTS: ShellContact[] = [
    { label: 'Mum', address: 'NQ21 8LNC MJD3 D7T4 8FSX N5M8 5V2M A9GY 4KUJ' },
    { label: 'Polygon till', address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F', asset: 'USDT' },
  ];

  function mount(contacts?: CornerControlOptions['contacts']) {
    const w = new Window();
    for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'window']) {
      (globalThis as unknown as Record<string, unknown>)[key] =
        (w as unknown as Record<string, unknown>)[key];
    }
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    const wallet = {
      mode: 'hub',
      account: { address: A, label: 'A' },
      connect: async () => null,
      signAndSend: async () => ({ txHash: '' }),
      pay: async () => ({ txHash: 'ok' }),
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: () => () => {},
      disconnect: () => {},
    } as unknown as Wallet;
    const host = w.document.createElement('div') as unknown as HTMLElement;
    mountMiniWallet(host, { wallet, i18n, getBalanceLuna: async () => 100_000_000, contacts });
    return host;
  }
  const settle = () => new Promise((r) => setTimeout(r, 50));
  const openSend = async (host: HTMLElement) => {
    (host.querySelector('.nq-cc-send') as HTMLElement).click();
    await settle();
  };

  test('no contacts wired renders no chips, only empty seats', async () => {
    const host = mount();
    await openSend(host);
    expect(host.querySelectorAll('.nq-cc-contact').length).toBe(0);
    expect(host.querySelectorAll('.nq-cc-contact-slot').length).toBe(3);
  });

  // Offering a Polygon address while sending NIM is offering a mistake.
  test('only contacts for the asset being sent are offered', async () => {
    const host = mount({ list: () => CONTACTS });
    await openSend(host);
    const chips = [...host.querySelectorAll('.nq-cc-contact')].map((c) => c.textContent);
    expect(chips).toContain('Mum');
    expect(chips).not.toContain('Polygon till');
  });

  // Picking fills the field rather than bypassing it, so the address stays
  // visible and checkable before the send is confirmed.
  test('picking a contact fills the recipient field', async () => {
    const host = mount({ list: () => CONTACTS });
    await openSend(host);
    (host.querySelector('.nq-cc-contact') as HTMLElement).click();
    await settle();
    // The field is the 3x3 block grid now, so the value carries the wallet's
    // own formatting. What matters is that the SAME address landed in it.
    const field = host.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement;
    expect(field.value).toBe(formatAddressBlocks(CONTACTS[0]!.address));
    expect(significantChars(field.value)).toBe(
      CONTACTS[0]!.address.replace(/\s+/g, '').toUpperCase(),
    );
  });

  // A send view that refuses to open because the host address book threw is
  // worse than one with no chips.
  test('a throwing contacts read still opens the send view', async () => {
    const host = mount({ list: () => { throw new Error('store offline'); } });
    await openSend(host);
    expect(host.querySelector('.nq-cc')?.className).toContain('nq-cc-show-send');
    expect(host.querySelectorAll('.nq-cc-contact').length).toBe(0);
    expect(host.querySelectorAll('.nq-cc-contact-slot').length).toBe(3);
  });
});

describe('an asset without its own address cannot open receive', () => {
  const NIM = 'NQ34 248H 8MB8 8QK2 5RVK EM8Q QJ8N 2Q5R 3XRK';

  function mount() {
    const w = new Window();
    for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'window']) {
      (globalThis as unknown as Record<string, unknown>)[key] =
        (w as unknown as Record<string, unknown>)[key];
    }
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    const wallet = {
      mode: 'hub',
      account: { address: NIM, label: 'Betting' },
      connect: async () => null,
      signAndSend: async () => ({ txHash: '' }),
      pay: async () => ({ txHash: '' }),
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: () => () => {},
      disconnect: () => {},
    } as unknown as Wallet;
    const host = w.document.createElement('div') as unknown as HTMLElement;
    mountMiniWallet(host, {
      wallet,
      i18n,
      assets: [
        { ticker: 'NIM', name: 'Nimiq', network: 'Nimiq', decimals: 5,
          address: NIM, balance: async () => 1n },
        // Hashmark's real shape: the EVM key is not derived until a bet flow
        // runs, so this row carries no address for most of a session.
        { ticker: 'USDT', name: 'Tether USD', network: 'Polygon', decimals: 6,
          balance: async () => 1n },
      ],
    });
    return host;
  }
  const settle = () => new Promise((r) => setTimeout(r, 40));

  // The money-loss path. Falling back to the account address printed "Send USDT
  // on Polygon only" over a NIM address, and the warning made that pairing read
  // as deliberate rather than as a bug.
  test('the row is not activatable, so it cannot show another chain address', async () => {
    const host = mount();
    await settle();
    const rows = host.querySelectorAll('.nq-al-row');
    expect(rows[0]?.tagName).toBe('BUTTON');   // NIM has its own address
    expect(rows[1]?.tagName).toBe('DIV');      // USDT does not
    (rows[1] as HTMLElement).click();
    await settle();
    expect(host.querySelector('.nq-cc')?.className).not.toContain('nq-cc-show-receive');
  });

  // Second guard on the same hazard, for a host calling the view directly.
  test('the row becomes activatable once the address exists', async () => {
    const w = new Window();
    for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'window']) {
      (globalThis as unknown as Record<string, unknown>)[key] =
        (w as unknown as Record<string, unknown>)[key];
    }
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    let evmAddress: string | undefined;
    const wallet = {
      mode: 'hub',
      account: { address: NIM, label: 'Betting' },
      connect: async () => null,
      signAndSend: async () => ({ txHash: '' }),
      pay: async () => ({ txHash: '' }),
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: () => () => {},
      disconnect: () => {},
    } as unknown as Wallet;
    const host = w.document.createElement('div') as unknown as HTMLElement;
    const handle = mountMiniWallet(host, {
      wallet,
      i18n,
      assets: () => [
        { ticker: 'USDT', name: 'Tether USD', network: 'Polygon', decimals: 6,
          address: evmAddress, balance: async () => 1n },
      ],
    });
    await settle();
    expect(host.querySelector('.nq-al-row')?.tagName).toBe('DIV');

    evmAddress = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
    handle.open();
    await settle();
    expect(host.querySelector('.nq-al-row')?.tagName).toBe('BUTTON');
  });
});

describe('language coverage', () => {
  // The v0.2.x mountLanguagePill offered 11. The corner replacing it must not
  // quietly offer 5, or the fleet sweep downgrades every app it touches.
  test('the corner offers the 13 featured languages by default', () => {
    expect(FEATURED_LANGUAGES).toHaveLength(13);
    const opts: CornerControlOptions = { i18n: {} as never };
    expect(opts.languages).toBeUndefined(); // so the default is what ships
  });

  // Every offered language needs a native name for the picker and artwork for
  // its flag hexagon, or it renders as a gap.
  test('every featured language has a native name and bundled flag art', () => {
    for (const lang of FEATURED_LANGUAGES) {
      expect(NATIVE_NAMES[lang.id], `native name for ${lang.id}`).toBeDefined();
      expect(FLAG_SVG[lang.flag], `flag art for ${lang.id} (${lang.flag})`).toBeDefined();
    }
  });
});

describe('address grid', () => {
  const NIM = 'NQ34248H8MB88QK25RVKEM8QQJ8N2Q5R3XRK';           // 36
  const EVM = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';     // 42
  const P2WPKH = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';  // 42
  const P2TR = 'bc1p5cyxnuxmeuwuvkwfem96l0bqtnhh0hxk8x8gu9v0nc4jqhq8fq3q9k5cxn'; // 62
  const LEGACY = '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2';          // 34
  const ALL = [NIM, EVM, P2WPKH, P2TR, LEGACY];

  // THE invariant, and the one upstream gets wrong. These cells are
  // concatenated back into an address people send money to, so a dropped
  // character is a lost payment that looks perfectly tidy on screen.
  test('the cells always rejoin to exactly the original address', () => {
    for (const address of ALL) {
      expect(addressGrid(address).cells.join(''), address).toBe(address);
    }
  });

  // The registry does address.match(/.{14}/g), which returns only whole
  // 14-character groups and silently discards the tail. A 34-character legacy
  // BTC address renders as 28. This is the case that proves we do not.
  test('a length that is not a multiple of 14 keeps every character', () => {
    const cells = addressGrid(LEGACY).cells;
    expect(cells.join('')).toBe(LEGACY);
    expect(cells.join('').length).toBe(34);
    expect(LEGACY.match(/.{14}/g)!.join('').length).toBe(28); // what upstream would show
  });

  // The block is always three ROWS. That is what upstream keeps constant
  // between its nimiq and ethereum formats, and it is what makes a NIM address
  // and a Polygon one read as siblings at the same height.
  test('every address is three rows', () => {
    for (const address of ALL) {
      const { cells, columns } = addressGrid(address);
      expect(cells.length / columns, address).toBe(3);
    }
  });

  // The wallet ships a 3x3 of four-character blocks for NIM. Changing that
  // would be a visible regression in every app on the shell.
  test('a NIM address is still nine four-character blocks in three columns', () => {
    const { cells, columns } = addressGrid(NIM);
    expect(cells).toHaveLength(9);
    expect(columns).toBe(3);
    expect([...new Set(cells.map((c) => c.length))]).toEqual([4]);
  });

  // 42 characters in three rows of fourteen, one column: upstream's
  // format-ethereum verbatim, which is the point.
  test('a 42-character address matches the upstream ethereum split', () => {
    for (const address of [EVM, P2WPKH]) {
      const { cells, columns } = addressGrid(address);
      expect(columns, address).toBe(1);
      expect(cells, address).toEqual(address.match(/.{14}/g)!);
    }
  });

  // Rows within one character of each other read as even. A wider spread does
  // not, and neither does a short orphan final row.
  test('row lengths never differ by more than one', () => {
    for (const address of ALL) {
      const { cells, columns } = addressGrid(address);
      const rows: number[] = [];
      for (let i = 0; i < cells.length; i += columns) {
        rows.push(cells.slice(i, i + columns).join('').length);
      }
      expect(Math.max(...rows) - Math.min(...rows), address).toBeLessThanOrEqual(1);
    }
  });

  test('spaces in the input do not become cells', () => {
    expect(addressGrid('NQ34 248H 8MB8 8QK2 5RVK EM8Q QJ8N 2Q5R 3XRK').cells.join(''))
      .toBe(NIM);
  });

  test('an empty address yields no cells', () => {
    expect(addressGrid('').cells).toEqual([]);
  });
});

// The menu hangs off the corner at `right:0`, which lands on-screen only when
// the mount slot sits at least a card-width from the left edge. nimiq.ninja puts
// a CTA to the right of the pill, and the card ran off the left edge on every
// phone width until this clamp existed.
describe('menuShift', () => {
  const CARD = 272;

  test('a card already clear of the left edge is left alone', () => {
    expect(menuShift(120, 120 + CARD, 430)).toBe(0);
  });

  test("ninja's real 430px overhang comes back to the gutter", () => {
    // trigger right edge 258 → card left -14
    expect(menuShift(-14, 258, 430)).toBe(-22);
  });

  test("ninja's real 360px overhang comes back to the gutter", () => {
    expect(menuShift(-36, 236, 360)).toBe(-44);
  });

  test('the shift stops at the right-hand gutter rather than overshooting', () => {
    // A card as wide as the viewport can only move as far as the right edge
    // allows, so pulling it off one edge never pushes it off the other.
    const shift = menuShift(-20, 350, 360);
    expect(shift).toBe(-2);
    expect(-20 - shift).toBeLessThanOrEqual(8); // new left, still short of the gutter
    expect(350 - shift).toBeLessThanOrEqual(352); // new right, inside 360 - 8
  });

  test('a card with no room on the right does not move', () => {
    expect(menuShift(-20, 352, 360)).toBe(0);
  });

  test('an exactly-gutter-aligned card does not twitch', () => {
    expect(menuShift(8, 8 + CARD, 430)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The built-in balance read, defaulted ON in v0.21.0.
//
// The bug it closes: the balance stack had shipped since v0.14 and NOT ONE of
// the nineteen fleet apps ever showed a figure, because every one had to wire
// `getBalanceLuna` first and none did. Andrew found it on nimiq.cool — wallet
// connected, no balance anywhere. These tests pin the default itself and, more
// importantly, every route by which a host turns it OFF, because a default that
// cannot be overridden is a worse bug than the one it fixed.
describe('the built-in balance read', () => {
  const A = 'NQ07 0000 0000 0000 0000 0000 0000 0000 0000';

  function connectedWallet(address = A) {
    return {
      mode: 'hub',
      account: { address, label: 'A' },
      connect: async () => ({ address, label: 'A' }),
      signAndSend: async () => ({ txHash: '' }),
      pay: async () => ({ txHash: 'ok' }),
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: () => () => {},
      disconnect: () => {},
    } as unknown as Wallet;
  }

  /** Stub the GLOBAL fetch, which is what the built-in reader resolves at call
   *  time. A test that forgets this makes a LIVE request to the public node. */
  function withStubbedFetch<T>(reply: unknown, run: (urls: string[]) => T): T {
    const urls: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      urls.push(String(url));
      return { ok: true, status: 200, json: async () => reply } as Response;
    }) as unknown as typeof fetch;
    try { return run(urls); } finally { globalThis.fetch = real; }
  }

  const balanceReply = (luna: number) => ({ result: { data: { address: A, balance: luna } } });
  const settle = () => new Promise((r) => setTimeout(r, 20));

  function mount(extra: Partial<CornerControlOptions> = {}) {
    const w = new Window();
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    const host = w.document.createElement('div') as unknown as HTMLElement;
    mountMiniWallet(host, { wallet: connectedWallet(), i18n, ...extra });
    return host;
  }

  test('a wallet with nothing wired now shows a balance', async () => {
    const host = withStubbedFetch(balanceReply(4_218_37500), (urls) => {
      const el = mount();
      return { el, urls };
    });
    await settle();
    expect(host.urls.length).toBeGreaterThan(0);
    expect(host.urls[0]).toContain('rpc');
    const stack = host.el.querySelector('.nq-cc-balance') as HTMLElement | null;
    expect(stack?.hidden).toBe(false);
    expect(host.el.querySelector('.nq-cc-balance-nim')?.textContent).toContain('NIM');
  });

  test('balance: false is the opt-out, and it makes no request at all', async () => {
    const r = withStubbedFetch(balanceReply(1), (urls) => ({ el: mount({ balance: false }), urls }));
    await settle();
    expect(r.urls).toEqual([]);
    expect((r.el.querySelector('.nq-cc-balance') as HTMLElement | null)?.hidden).toBe(true);
  });

  // Reading MAINNET figures into a testnet UI is a WRONG number, and a wrong
  // balance is worse than a missing one. The public testnet nodes are all dead.
  test('testnet gets no built-in read', async () => {
    const r = withStubbedFetch(balanceReply(1), (urls) => ({ el: mount({ network: 'test' }), urls }));
    await settle();
    expect(r.urls).toEqual([]);
  });

  test("the host's own reader wins, and the built-in stays out of the way", async () => {
    let asked = 0;
    const r = withStubbedFetch(balanceReply(1), (urls) => ({
      el: mount({ getBalanceLuna: async () => { asked += 1; return 500_00000; } }),
      urls,
    }));
    await settle();
    expect(asked).toBe(1);
    expect(r.urls).toEqual([]);
  });

  test('an assets stack wins too', async () => {
    const r = withStubbedFetch(balanceReply(1), (urls) => ({
      el: mount({ assets: [{ ticker: 'NIM', name: 'Nimiq', network: 'Nimiq', decimals: 5,
        address: A, balance: async () => 1n }] }),
      urls,
    }));
    await settle();
    expect(r.urls).toEqual([]);
  });

  test('a host can keep the read and point it at its own node', async () => {
    const r = withStubbedFetch(balanceReply(1), (urls) => ({
      el: mount({ balance: { rpc: 'https://node.example/rpc' } }),
      urls,
    }));
    await settle();
    expect(r.urls[0]).toBe('https://node.example/rpc');
  });

  // Signed OUT there is no address to read, so the default must not fire — a
  // request per mount on every visitor who never connects is pure waste.
  test('no request while nobody is connected', async () => {
    const r = withStubbedFetch(balanceReply(1), (urls) => {
      const w = new Window();
      const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
      const el = w.document.createElement('div') as unknown as HTMLElement;
      const wallet = { mode: 'hub', account: null, connect: async () => null,
        onAccountChange: () => () => {}, disconnect: () => {} } as unknown as Wallet;
      mountMiniWallet(el, { wallet, i18n });
      return { el, urls };
    });
    await settle();
    expect(r.urls).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Menu ORDER, pinned because it is a judgement call and judgement calls drift.
//
// Andrew, 2026-08-22: switching accounts is something a person DOES; reporting
// a bug is something that HAPPENS to them. The frequent action goes above the
// rare one, and the rare one sits nearest Disconnect with the other exits.
describe('the menu order below the fold', () => {
  const A = 'NQ07 0000 0000 0000 0000 0000 0000 0000 0000';

  function mount(extra: Partial<CornerControlOptions> = {}) {
    const w = new Window();
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    const host = w.document.createElement('div') as unknown as HTMLElement;
    const wallet = {
      mode: 'hub',
      account: { address: A, label: 'A' },
      connect: async () => ({ address: A, label: 'A' }),
      onAccountChange: () => () => {},
      disconnect: () => {},
    } as unknown as Wallet;
    mountMiniWallet(host, { wallet, i18n, balance: false, ...extra });
    return host;
  }

  /** The More sub-view's rows in the order they are painted. */
  function rows(host: HTMLElement): string[] {
    const more = host.querySelector('.nq-cc-view-more')!;
    return [...more.children].map((child) => {
      if (child.classList.contains('nq-cc-divider')) {
        return child.classList.contains('nq-cc-footer-divider') ? 'divider:footer' : 'divider';
      }
      if (child.classList.contains('nq-cc-footer')) return 'footer';
      if (child.classList.contains('nq-cc-row')) {
        if (child.textContent?.includes('Switch')) return 'switch';
        if (child.textContent?.includes('Open in Nimiq Pay')) return 'pay';
        return 'row';
      }
      return 'section';
    });
  }

  test('Switch account sits in More above the Disconnect divider; Report sits in the strip', () => {
    const host = mount({ reportBug: { bot: { repo: 'nimiq.cool' } } });
    const order = rows(host);
    const i = order.indexOf('switch');
    expect(i).toBeGreaterThan(-1);
    expect(order[i + 1]).toBe('divider:footer');
    expect(order[i + 2]).toBe('footer');
    expect(host.querySelector('.nq-cc-strip .nq-cc-report')).not.toBeNull();
    expect(host.querySelector('.nq-cc-view-more .nq-cc-report')).toBeNull();
  });

  test('no stray divider sits above Switch account when nothing is above it in More', () => {
    const host = mount({ reportBug: false });
    const order = rows(host);
    const i = order.indexOf('switch');
    expect(i).toBe(1); // right after viewHeader ('section')
    expect(order[i - 1]).toBe('section');
  });

  // With something above the switch row in More, the divider between them
  // carries the switch row's gate so a signed-out menu shows no trailing rule.
  test('alone below Open in Nimiq Pay, the switch row takes its divider gate with it', () => {
    const host = mount({ reportBug: false, openInPay: 'https://wallet.nimiq.com' });
    const order = rows(host);
    const i = order.indexOf('switch');
    expect(order[i - 1]).toBe('divider');
    const divider = host.querySelector('.nq-cc-view-more')!.children[i - 1]!;
    expect(divider.className).toContain('nq-cc-when-connected');
  });

  test('neither option renders Switch account nor Report', () => {
    const host = mount({ reportBug: false, switchAccount: false });
    expect(rows(host)).not.toContain('switch');
    expect(host.querySelector('.nq-cc-report')).toBeNull();
  });
});

// v0.22.0 parity pass. The mini wallet is a mini version of the wallet's own
// Receive and Send sheets, and a comparison against the real ones (Andrew,
// 9/15) found four places it had quietly stopped being one. Each test below
// pins the wallet's behaviour, not ours, so a later refactor that drifts back
// fails here rather than in a screenshot nobody takes.
describe('send and receive match the wallet sheets', () => {
  const ADDRESS = 'NQ34 248H 8MB8 8QK2 5RVK EM8Q QJ8N 2Q5R 3XRK';

  function mount(opts: Partial<CornerControlOptions> = {}) {
    const w = new Window();
    // 'Event' rides along: happy-dom rejects an Event built by another realm's
    // constructor, so a test that types into a field has to use the window's.
    for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage',
                       'getComputedStyle', 'Event']) {
      (globalThis as unknown as Record<string, unknown>)[key] =
        (w as unknown as Record<string, unknown>)[key];
    }
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    const wallet = {
      mode: 'hub',
      account: { address: ADDRESS, label: 'Test' },
      connect: async () => null,
      signAndSend: async () => ({ txHash: '' }),
      pay: async () => ({ txHash: '' }),
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: () => () => {},
      disconnect: () => {},
    } as unknown as Wallet;
    const host = w.document.createElement('div') as unknown as HTMLElement;
    mountMiniWallet(host, { wallet, i18n, balance: false, ...opts });
    return { host, i18n };
  }
  const settle = () => new Promise((r) => setTimeout(r, 40));
  const open = (host: HTMLElement) =>
    (host.querySelector('.nq-cc-face') as HTMLElement).click();

  // A bare "Receive" over a NIM address is the one case the asset-aware title
  // used to miss, because no asset was selected. The wallet says "Receive NIM".
  test('the receive title names NIM when no asset is selected', async () => {
    const { host } = mount();
    open(host);
    (host.querySelector('.nq-cc-receive') as HTMLElement).click();
    await settle();
    expect(host.querySelector('.nq-cc-view-title')?.textContent).toBe('Receive NIM');
  });

  test('receive carries the wallet instruction line', async () => {
    const { host } = mount();
    open(host);
    await settle();
    expect(host.querySelector('.nq-cc-view-sub')?.textContent)
      .toBe('Share your address with the sender.');
  });

  // Two escapes, and they are NOT the same escape. Back steps up a level and
  // leaves the menu open; the X dismisses the menu outright.
  test('the X dismisses the whole menu, the chevron only steps back', async () => {
    const { host } = mount();
    open(host);
    (host.querySelector('.nq-cc-receive') as HTMLElement).click();
    await settle();
    const menu = host.querySelector('.nq-cc-menu') as HTMLElement;
    const view = host.querySelector('.nq-cc-view-receive') as HTMLElement;

    (view.querySelector('.nq-cc-back') as HTMLElement).click();
    expect(menu.hidden).toBe(false);

    (host.querySelector('.nq-cc-receive') as HTMLElement).click();
    await settle();
    (view.querySelector('.nq-cc-shut') as HTMLElement).click();
    expect(menu.hidden).toBe(true);
  });

  test('every sub-view header carries both escapes', async () => {
    const { host } = mount();
    open(host);
    await settle();
    for (const head of host.querySelectorAll('.nq-cc-view-head')) {
      expect(head.querySelector('.nq-cc-back'), head.textContent ?? '').toBeTruthy();
      expect(head.querySelector('.nq-cc-shut'), head.textContent ?? '').toBeTruthy();
    }
  });

  // The owner's call (2026-11-11): no price under the amount on this step,
  // even with a fiat feed wired. The fiat value stays everywhere else.
  test('the send amount step carries no fiat line, with or without a feed', async () => {
    for (const opts of [
      { fiat: { currencies: ['USD'], default: 'USD', rate: async () => 0.002 } },
      {},
    ]) {
      const { host } = mount(opts);
      open(host);
      (host.querySelector('.nq-cc-send') as HTMLElement).click();
      await settle();
      const sheet = host.querySelector('.nq-cc-view-send') as HTMLElement;
      expect(sheet.querySelector('.nq-cc-send-fiat')).toBeNull();
      expect(sheet.textContent ?? '').not.toContain('$');
      expect(host.querySelector('.nq-cc-send-confirm')).toBeTruthy();
    }
  });

  // The wallet's amount has no label over it: a large numeral beside a NIM
  // ticker says what it is. A screen reader still gets the name.
  test('the amount field has no visible label but keeps an accessible name', async () => {
    const { host } = mount();
    open(host);
    (host.querySelector('.nq-cc-send') as HTMLElement).click();
    await settle();
    const sheet = host.querySelector('.nq-cc-view-send') as HTMLElement;
    expect(sheet.querySelector('.nq-cc-field-label')).toBeNull();
    const amount = sheet.querySelector('.nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
    expect(amount.getAttribute('aria-label')).toBe('Amount');
    expect(amount.inputMode).toBe('decimal');
    expect(sheet.querySelector('.nq-cc-amount-row')?.classList.contains('nq-cc-amount-hero')).toBe(true);
  });

  // The QR follows the live sheet, not the registry component it was ported
  // from. Pinned at the source because the fill never reaches the DOM.
  test('the receive QR is navy, the wallet sheet colour', async () => {
    const src = await Bun.file(new URL('./qr.ts', import.meta.url)).text();
    expect(src).toContain("const FILL_FROM = '#260133';");
    expect(src).toContain("const FILL_TO = '#1F2348';");
    expect(src).not.toContain('#0582CA');
  });
});

// The scale pass. Matching the wallet's copy and colours was not enough: at
// half its type scale the two sheets still read as different components rather
// than two sizes of one (Andrew, 9/15, "they still look different"). The
// numbers below are the registry's own, which is the ported upstream source.
describe('receive matches the wallet at its own scale', () => {
  const ADDRESS = 'NQ34 248H 8MB8 8QK2 5RVK EM8Q QJ8N 2Q5R 3XRK';

  /** `withIdenticon` rather than a renderer passed in: the renderer needs the
   *  Window this helper creates, so a caller cannot build one first. */
  function mount(withIdenticon = false, opts: Partial<CornerControlOptions> = {}) {
    const w = new Window();
    for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage',
                       'getComputedStyle', 'Event']) {
      (globalThis as unknown as Record<string, unknown>)[key] =
        (w as unknown as Record<string, unknown>)[key];
    }
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    const wallet = {
      mode: 'hub',
      account: { address: ADDRESS, label: 'Test' },
      connect: async () => null,
      signAndSend: async () => ({ txHash: '' }),
      pay: async () => ({ txHash: '' }),
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: () => () => {},
      disconnect: () => {},
    } as unknown as Wallet;
    const identicon = (address: string, size: number) => {
      const d = w.document.createElement('div');
      d.dataset.for = address;
      d.dataset.size = String(size);
      return d as unknown as HTMLElement;
    };
    const host = w.document.createElement('div') as unknown as HTMLElement;
    mountMiniWallet(host, {
      wallet, i18n, balance: false,
      ...(withIdenticon ? { identicon } : {}),
      ...opts,
    });
    return { host };
  }
  const settle = () => new Promise((r) => setTimeout(r, 40));
  function openReceive(host: HTMLElement) {
    (host.querySelector('.nq-cc-face') as HTMLElement).click();
    (host.querySelector('.nq-cc-receive') as HTMLElement).click();
  }

  test('with an identicon wired, the face leads and the QR leaves the view', async () => {
    const { host } = mount(true);
    openReceive(host);
    await settle();
    const hero = host.querySelector('.nq-cc-receive-hero') as HTMLElement;
    expect(hero.hidden).toBe(false);
    expect(hero.firstElementChild?.getAttribute('data-size')).toBe('100');
    expect((host.querySelector('.nq-cc-view-receive .nq-cc-qr') as HTMLElement).hidden).toBe(true);
    expect((host.querySelector('.nq-cc-receive-foot') as HTMLElement).hidden).toBe(false);
  });

  // Nineteen apps ship without an identicon renderer. None of them may lose the
  // one graphic on this screen a camera can read.
  test('with none wired, the QR stays put and the glyph stays hidden', async () => {
    const { host } = mount();
    openReceive(host);
    await settle();
    expect((host.querySelector('.nq-cc-receive-hero') as HTMLElement).hidden).toBe(true);
    expect((host.querySelector('.nq-cc-view-receive .nq-cc-qr') as HTMLElement).hidden).toBe(false);
    expect((host.querySelector('.nq-cc-receive-foot') as HTMLElement).hidden).toBe(true);
  });

  test('the glyph opens the address sheet, and back returns to receive', async () => {
    const { host } = mount(true);
    openReceive(host);
    await settle();
    const root = host.querySelector('.nq-cc') as HTMLElement;
    (host.querySelector('.nq-cc-qr-open') as HTMLElement).click();
    expect(root.classList.contains('nq-cc-show-qr')).toBe(true);
    expect(host.querySelector('.nq-cc-view-qr .nq-cc-view-title')?.textContent)
      .toBe('NIM Address');

    (host.querySelector('.nq-cc-view-qr .nq-cc-back') as HTMLElement).click();
    expect(root.classList.contains('nq-cc-show-qr')).toBe(false);
    expect(root.classList.contains('nq-cc-show-receive')).toBe(true);
  });

  // Two blocks a side, not the wallet's three: at 272px three plus the ellipsis
  // overruns and wraps, and a wrapped elision is worse than a shorter one.
  test('the sheet elides the address middle, on one line', async () => {
    const { host } = mount(true);
    openReceive(host);
    await settle();
    (host.querySelector('.nq-cc-qr-open') as HTMLElement).click();
    const line = host.querySelector('.nq-cc-qr-line')?.textContent ?? '';
    expect(line).toBe('NQ34 248H ••• 2Q5R 3XRK');
  });

  test('the QR sheet has its own strings in every shipped locale', () => {
    for (const [locale, messages] of Object.entries(shellLocales)) {
      for (const key of ['shell.addressSheet', 'shell.scanToSend', 'shell.showQr']) {
        expect((messages as Record<string, string>)[key], `${locale}:${key}`).toBeTruthy();
      }
    }
  });
});

// The scale numbers themselves, pinned at the source. happy-dom does not
// compute a stylesheet, and these are the values that stop the two sheets
// reading as different components.
describe('the type scale is the wallet\'s, not half of it', () => {
  // The PLATE is what sets the address ink, not the font: the chunks centre in
  // `1fr` cells, so the span tracks the plate's width and barely moves with
  // type size. The wallet's plate is 242 of 390 (62%), which is 169px on a
  // 272px card, and that lands the ink at 51.8% against the wallet's 52.7%.
  //
  // Absolute px are deliberately NOT pinned here. v0.23.0 pinned them and that
  // was the bug: 24px is 6.2% of the wallet's sheet and 8.8% of our card, so
  // copying the number made our content relatively bigger than theirs.
  test('the address plate holds the wallet share of the card, not its px', async () => {
    const src = await Bun.file(new URL('./corner-control.ts', import.meta.url)).text();
    expect(src).toMatch(/\.nq-cc-address \{[\s\S]*?max-width:var\(--nq-cc-addr-plate, 169px\)/);
    expect(src).toMatch(/\.nq-cc-address \{[\s\S]*?margin-inline:auto/);
  });

  test('the primary button carries the nq-button weight', async () => {
    const src = await Bun.file(new URL('./corner-control.ts', import.meta.url)).text();
    // The request sheet's copy button keeps the full-width 52px pill.
    expect(src).toMatch(/\.nq-cc-request-copy[^{]*\{[^}]*height:52px/);
    expect(src).toMatch(/\.nq-cc-request-copy[^{]*\{[^}]*font-size:16px/);
  });

  // Send is the wallet's button by share: 79.5% of the card, uppercase and
  // letter-spaced, and a grey pill when disabled rather than a faded gradient.
  test('the send button is the wallet SEND NIM pill, grey when disabled', async () => {
    const src = await Bun.file(new URL('./corner-control.ts', import.meta.url)).text();
    const rule = src.match(/\.nq-cc-send-body \.nq-cc-send-confirm \{[^}]*\}/)?.[0] ?? '';
    expect(rule).toContain('width:88.5%');
    expect(rule).toContain('text-transform:uppercase');
    expect(rule).toContain('letter-spacing:.1em');
    const disabled = src.match(/\.nq-cc-send-body \.nq-cc-send-confirm:disabled \{[^}]*\}/)?.[0] ?? '';
    expect(disabled).toContain('opacity:1');
    expect(disabled).toContain('background-image:none');
  });

  test('the Available line centres under the amount', async () => {
    const src = await Bun.file(new URL('./corner-control.ts', import.meta.url)).text();
    expect(src).toMatch(/\.nq-cc-send-hint \{[^}]*text-align:center/);
  });

  // The taller sheet has to be reachable on a short window, and `vh` alone is
  // the LARGE viewport on mobile Safari, which overshoots by the toolbar.
  test('the menu scrolls rather than running off the bottom', async () => {
    const src = await Bun.file(new URL('./corner-control.ts', import.meta.url)).text();
    expect(src).toContain('max-height:calc(100dvh - 96px)');
    expect(src).toContain('max-height:calc(100vh - 96px)');
    expect(src).toMatch(/\.nq-cc-menu \{[\s\S]*?overflow-y:auto/);
  });

  // Never redrawn: the glyph is the real one from the Nimiq icon set, and it is
  // the "show mine" QR, not the scanner already in this file.
  test('the footer glyph is the verbatim Nimiq qr icon', async () => {
    const src = await Bun.file(new URL('./corner-control.ts', import.meta.url)).text();
    expect(src).toContain('const QR_GLYPH');
    expect(src).toContain('M5.796 1.902a.304.304 0 00-.304-.305H1.938');
  });
});

// The request-link sheet, plus the footer it hangs off. "Needs to work just
// like the wallet" (Andrew, 9/15), so the link format is the wallet's own and
// pinned in format/request-link.test.ts; this covers the sheet around it.
describe('receive carries a working request link', () => {
  const ADDRESS = 'NQ34 248H 8MB8 8QK2 5RVK EM8Q QJ8N 2Q5R 3XRK';
  const COMPACT = 'NQ34248H8MB88QK25RVKEM8QQJ8N2Q5R3XRK';

  function mount(opts: Partial<CornerControlOptions> = {}) {
    const w = new Window();
    for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage',
                       'getComputedStyle', 'Event']) {
      (globalThis as unknown as Record<string, unknown>)[key] =
        (w as unknown as Record<string, unknown>)[key];
    }
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    const wallet = {
      mode: 'hub',
      account: { address: ADDRESS, label: 'Test' },
      connect: async () => null,
      signAndSend: async () => ({ txHash: '' }),
      pay: async () => ({ txHash: '' }),
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: () => () => {},
      disconnect: () => {},
    } as unknown as Wallet;
    const identicon = (address: string, size: number) => {
      const d = w.document.createElement('div');
      d.dataset.for = address; d.dataset.size = String(size);
      return d as unknown as HTMLElement;
    };
    const host = w.document.createElement('div') as unknown as HTMLElement;
    mountMiniWallet(host, { wallet, i18n, balance: false, identicon, ...opts });
    return { host, w };
  }
  const settle = () => new Promise((r) => setTimeout(r, 40));
  async function openRequest(host: HTMLElement) {
    (host.querySelector('.nq-cc-face') as HTMLElement).click();
    (host.querySelector('.nq-cc-receive') as HTMLElement).click();
    await settle();
    (host.querySelector('.nq-cc-request-open') as HTMLElement).click();
  }

  test('the pill opens a sheet titled for the asset', async () => {
    const { host } = mount();
    await openRequest(host);
    expect((host.querySelector('.nq-cc') as HTMLElement).classList
      .contains('nq-cc-show-request')).toBe(true);
    expect(host.querySelector('.nq-cc-view-request .nq-cc-view-title')?.textContent)
      .toBe('Request NIM');
  });

  // An empty amount is a request for ANY amount, not an unfinished form, so the
  // link is valid and copyable the moment the sheet opens.
  test('an untouched sheet already holds a valid link', async () => {
    const { host } = mount();
    await openRequest(host);
    expect(host.querySelector('.nq-cc-request-link')?.textContent)
      .toBe(`https://wallet.nimiq.com/#_request/${COMPACT}_`);
  });

  test('typing an amount rewrites the link, in NIM', async () => {
    const { host } = mount();
    await openRequest(host);
    const amount = host.querySelector(
      '.nq-cc-view-request .nq-cc-input') as HTMLInputElement;
    amount.value = '125.5';
    amount.dispatchEvent(
      new (globalThis as unknown as { Event: typeof Event }).Event('input', { bubbles: true }));
    expect(host.querySelector('.nq-cc-request-link')?.textContent)
      .toBe(`https://wallet.nimiq.com/#_request/${COMPACT}/125.5_`);
  });

  // What is SHOWN has to be what gets COPIED, or the sheet is lying about the
  // thing a person is about to paste into a chat.
  test('the link on screen is the link on the clipboard', async () => {
    let copied = '';
    const { host, w } = mount();
    // defineProperty, not assignment: happy-dom's navigator.clipboard is a
    // readonly accessor.
    Object.defineProperty((w as unknown as { navigator: object }).navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (t: string) => { copied = t; return Promise.resolve(); } },
    });
    await openRequest(host);
    const shown = host.querySelector('.nq-cc-request-link')?.textContent ?? '';
    (host.querySelector('.nq-cc-request-copy') as HTMLElement).click();
    expect(copied).toBe(shown);
    expect(copied).not.toBe('');
  });

  // A Nimiq request link over a Polygon address is a link to nothing.
  test('the pill is hidden for a non-NIM asset', async () => {
    const { host } = mount({
      assets: [
        { ticker: 'NIM', name: 'Nimiq', network: 'Nimiq', decimals: 5,
          address: ADDRESS, balance: async () => 1n },
        { ticker: 'USDT', name: 'Tether USD', network: 'Polygon', decimals: 6,
          address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F', balance: async () => 1n },
      ],
    } as never);
    (host.querySelector('.nq-cc-face') as HTMLElement).click();
    await settle();
    (host.querySelectorAll('.nq-al-row')[1] as HTMLElement).click();
    await settle();
    expect((host.querySelector('.nq-cc-request-open') as HTMLElement).hidden).toBe(true);
  });

  // The wallet has no such line, and the Copied tooltip already confirms the
  // tap, so it explained a thing the interface says for itself.
  test('the tap-to-copy hint is gone, from the DOM and the locales', async () => {
    const { host } = mount();
    (host.querySelector('.nq-cc-face') as HTMLElement).click();
    (host.querySelector('.nq-cc-receive') as HTMLElement).click();
    await settle();
    expect(host.querySelector('.nq-cc-receive-hint')).toBeNull();
    for (const [locale, messages] of Object.entries(shellLocales)) {
      expect((messages as Record<string, string>)['shell.tapToCopy'], locale).toBeUndefined();
    }
  });

  // The disc is what makes the X read as a button; the back chevron is
  // deliberately NOT one, in the wallet either.
  test('the X wears the wallet disc and the chevron does not', async () => {
    const { host } = mount();
    (host.querySelector('.nq-cc-face') as HTMLElement).click();
    await settle();
    for (const head of host.querySelectorAll('.nq-cc-view-head')) {
      expect(head.querySelector('.nq-cc-shut .nq-cc-shut-disc')).toBeTruthy();
      expect(head.querySelector('.nq-cc-back .nq-cc-shut-disc')).toBeNull();
    }
  });

  test('the send sheet is titled for the step it stands in for', async () => {
    const { host } = mount();
    (host.querySelector('.nq-cc-face') as HTMLElement).click();
    (host.querySelector('.nq-cc-send') as HTMLElement).click();
    await settle();
    expect(host.querySelector('.nq-cc-view-send .nq-cc-view-title')?.textContent)
      .toBe('Set Amount');
  });
});

// Send is TWO sheets now, because the wallet has two and cramming both into
// one is what made it "totally off" (Andrew, 9/15) however well the
// proportions matched. Step one takes the recipient; step two takes the
// amount, and by then the recipient is settled, which is what lets it show
// both parties as faces the way the wallet's Set Amount does.
describe('send is the wallet\'s two sheets', () => {
  const ADDRESS = 'NQ34 248H 8MB8 8QK2 5RVK EM8Q QJ8N 2Q5R 3XRK';
  const OTHER = 'NQ07 0000 0000 0000 0000 0000 0000 0000 0000';

  function mount(opts: Partial<CornerControlOptions> = {}, payImpl?: (args: unknown) => Promise<unknown>) {
    const w = new Window();
    for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage',
                       'getComputedStyle', 'Event', 'TextEncoder']) {
      (globalThis as unknown as Record<string, unknown>)[key] =
        (w as unknown as Record<string, unknown>)[key] ?? (globalThis as never)[key];
    }
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    const paid: unknown[] = [];
    const wallet = {
      mode: 'hub',
      account: { address: ADDRESS, label: 'Test' },
      connect: async () => null,
      signAndSend: async () => ({ txHash: '' }),
      pay: payImpl ?? (async (args: unknown) => { paid.push(args); return { txHash: 'x' }; }),
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: () => () => {},
      disconnect: () => {},
    } as unknown as Wallet;
    const identicon = (address: string, size: number) => {
      const d = w.document.createElement('div');
      d.dataset.for = address; d.dataset.size = String(size);
      return d as unknown as HTMLElement;
    };
    const host = w.document.createElement('div') as unknown as HTMLElement;
    mountMiniWallet(host, { wallet, i18n, balance: false, identicon, ...opts });
    return { host, paid };
  }
  const settle = () => new Promise((r) => setTimeout(r, 40));
  const root = (host: HTMLElement) => host.querySelector('.nq-cc') as HTMLElement;

  function openSend(host: HTMLElement) {
    (host.querySelector('.nq-cc-face') as HTMLElement).click();
    (host.querySelector('.nq-cc-send') as HTMLElement).click();
  }
  function type(host: HTMLElement, value: string) {
    const f = host.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement;
    f.value = value;
    f.dispatchEvent(
      new (globalThis as unknown as { Event: typeof Event }).Event('input', { bubbles: true }));
  }

  test('send opens on the recipient step, not the amount', async () => {
    const { host } = mount();
    openSend(host);
    await settle();
    expect(root(host).classList.contains('nq-cc-show-sendto')).toBe(true);
    expect(root(host).classList.contains('nq-cc-show-send')).toBe(false);
    expect(host.querySelector('.nq-cc-view-sendto .nq-cc-view-title')?.textContent)
      .toBe('Send Transaction');
  });

  // No Next button, which is the wallet's behaviour: the field is a fixed 36
  // characters, so "finished" is not a guess.
  test('a complete address advances by itself', async () => {
    const { host } = mount();
    openSend(host);
    await settle();
    type(host, 'NQ34 248H');
    expect(root(host).classList.contains('nq-cc-show-send')).toBe(false);
    type(host, OTHER);
    expect(root(host).classList.contains('nq-cc-show-send')).toBe(true);
    expect(host.querySelector('.nq-cc-view-send .nq-cc-view-title')?.textContent)
      .toBe('Set Amount');
    expect(host.querySelector('.nq-cc-send-confirm')?.textContent).toBe('Send NIM');
  });

  test('step two shows both parties as faces', async () => {
    const { host } = mount();
    openSend(host);
    await settle();
    type(host, OTHER);
    const icons = host.querySelectorAll('.nq-cc-party-icon > *');
    expect(icons.length).toBe(2);
    expect(icons[0]?.getAttribute('data-for')).toBe(ADDRESS);        // sender
    expect(icons[1]?.getAttribute('data-for')).toBe(OTHER.replace(/\s/g, ''));
    expect(host.querySelector('.nq-cc-party-name')?.textContent).toBe('Test');
  });

  // Back from the amount must not cost the address. Losing it to fix a typo in
  // the number is the worst of both corrections.
  test('back from the amount returns to the recipient, address intact', async () => {
    const { host } = mount();
    openSend(host);
    await settle();
    type(host, OTHER);
    (host.querySelector('.nq-cc-view-send .nq-cc-back') as HTMLElement).click();
    expect(root(host).classList.contains('nq-cc-show-sendto')).toBe(true);
    expect((host.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement).value)
      .toContain('NQ07');
  });

  // Reopening on the amount sheet would offer to pay whoever was in the field
  // last time.
  test('reopening send always lands on the recipient step', async () => {
    const { host } = mount();
    openSend(host);
    await settle();
    type(host, OTHER);
    expect(root(host).classList.contains('nq-cc-show-send')).toBe(true);
    (host.querySelector('.nq-cc-view-send .nq-cc-shut') as HTMLElement).click();
    openSend(host);
    await settle();
    expect(root(host).classList.contains('nq-cc-show-sendto')).toBe(true);
  });

  // 64 BYTES is Nimiq core's cap, and a UTF-8 emoji spends four of them. A
  // length trim would let 30 emoji through and the node would reject the
  // transaction after somebody had already been asked to sign it.
  test('the public message is capped in bytes, not characters', async () => {
    const { host } = mount();
    openSend(host);
    await settle();
    type(host, OTHER);
    const msg = host.querySelector('.nq-cc-message') as HTMLInputElement;
    msg.value = '\u{1F600}'.repeat(30);            // 120 bytes of emoji
    msg.dispatchEvent(
      new (globalThis as unknown as { Event: typeof Event }).Event('input', { bubbles: true }));
    expect(new TextEncoder().encode(msg.value).length).toBeLessThanOrEqual(64);
    // Counted in CODE POINTS, not .length: an emoji is two UTF-16 units, so
    // .length is the wrong unit here for exactly the reason it is the wrong
    // unit in the trim itself. 30 emoji is 120 bytes; 16 of them fit.
    expect([...msg.value].length).toBe(16);
  });

  test('a message rides the transaction data field', async () => {
    const { host, paid } = mount();
    openSend(host);
    await settle();
    type(host, OTHER);
    const amount = host.querySelector(
      '.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
    amount.value = '1';
    amount.dispatchEvent(
      new (globalThis as unknown as { Event: typeof Event }).Event('input', { bubbles: true }));
    const msg = host.querySelector('.nq-cc-message') as HTMLInputElement;
    msg.value = 'coffee';
    msg.dispatchEvent(
      new (globalThis as unknown as { Event: typeof Event }).Event('input', { bubbles: true }));
    (host.querySelector('.nq-cc-send-confirm') as HTMLElement).click();
    await settle();
    expect((paid[0] as { data?: string })?.data).toBe('coffee');
  });

  async function failSend(err: unknown): Promise<string> {
    const { host } = mount({}, async () => { throw err; });
    openSend(host);
    await settle();
    type(host, OTHER);
    const amount = host.querySelector(
      '.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
    amount.value = '1';
    amount.dispatchEvent(
      new (globalThis as unknown as { Event: typeof Event }).Event('input', { bubbles: true }));
    (host.querySelector('.nq-cc-send-confirm') as HTMLElement).click();
    await settle();
    return host.querySelector('.nq-cc-send-error')?.textContent ?? '';
  }

  // Pay's "exceeds balance" means a balance still confirming. Shown as a bare
  // failure it reads as an empty wallet and the user writes to support.
  test('a send failure with a known cause says what to do', async () => {
    const text = await failSend(new Error('Nimiq Pay: Transaction value exceeds balance'));
    expect(text).toBe('Part of your balance is still confirming. Wait a few minutes and try again.');
  });

  test('a clear failure without a specific hint stays the one generic line, and an unknown outcome gets the pending view', async () => {
    expect(await failSend(new Error('Nimiq Pay: insufficient funds'))).toBe('Something went wrong');
    const { host } = mount({}, async () => { throw new Error('Nimiq Pay: boom'); });
    openSend(host);
    await settle();
    type(host, OTHER);
    const amount = host.querySelector(
      '.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
    amount.value = '1';
    amount.dispatchEvent(
      new (globalThis as unknown as { Event: typeof Event }).Event('input', { bubbles: true }));
    (host.querySelector('.nq-cc-send-confirm') as HTMLElement).click();
    await settle();
    expect(host.querySelector('.nq-cc-send-error')?.textContent).toBe('');
    expect(host.querySelector('.nq-cc-view-send')?.classList.contains('nq-cc-sent')).toBe(true);
    expect((host.querySelector('.nq-cc-send-pending') as HTMLElement).hidden).toBe(false);
    expect((host.querySelector('.nq-cc-send-confirm') as HTMLButtonElement).disabled).toBe(true);
  });

  // PENDING means the payment is real and propagating. An error line beside a
  // live Send button is how a user pays twice.
  test('a PENDING answer shows the sent view, never the error, and disarms Send', async () => {
    const { host } = mount({}, async () => { throw new Error('PENDING: tx abc still propagating'); });
    openSend(host);
    await settle();
    type(host, OTHER);
    const amount = host.querySelector(
      '.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
    amount.value = '1';
    amount.dispatchEvent(
      new (globalThis as unknown as { Event: typeof Event }).Event('input', { bubbles: true }));
    (host.querySelector('.nq-cc-send-confirm') as HTMLElement).click();
    await settle();
    expect(host.querySelector('.nq-cc-send-error')?.textContent).toBe('');
    expect(host.querySelector('.nq-cc-view-send')?.classList.contains('nq-cc-sent')).toBe(true);
    const pending = host.querySelector('.nq-cc-send-pending') as HTMLElement;
    expect(pending.hidden).toBe(false);
    expect(pending.textContent).toContain("don't send it again");
    expect(amount.value).toBe('');
    expect((host.querySelector('.nq-cc-send-confirm') as HTMLButtonElement).disabled).toBe(true);
  });

  test('a plain success shows Sent, not the pending line', async () => {
    const { host } = mount();
    openSend(host);
    await settle();
    type(host, OTHER);
    const amount = host.querySelector(
      '.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
    amount.value = '1';
    amount.dispatchEvent(
      new (globalThis as unknown as { Event: typeof Event }).Event('input', { bubbles: true }));
    (host.querySelector('.nq-cc-send-confirm') as HTMLElement).click();
    await settle();
    expect((host.querySelector('.nq-cc-send-pending') as HTMLElement).hidden).toBe(true);
  });

  test('closing the wallet sheet shows nothing', async () => {
    expect(await failSend(Object.assign(new Error('Nimiq Pay: User closed the sheet'), { type: 'USER_REJECTED' }))).toBe('');
  });

  test('no message means no data field at all', async () => {
    const { host, paid } = mount();
    openSend(host);
    await settle();
    type(host, OTHER);
    const amount = host.querySelector(
      '.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
    amount.value = '1';
    amount.dispatchEvent(
      new (globalThis as unknown as { Event: typeof Event }).Event('input', { bubbles: true }));
    (host.querySelector('.nq-cc-send-confirm') as HTMLElement).click();
    await settle();
    expect(paid[0] as object).not.toHaveProperty('data');
  });
});

// Step one's SHAPE, which was the thing still wrong after the split ("looks
// completely different"). Text chips were the wrong shape for what a saved
// recipient is, the label was sentence case where the wallet ships a grey
// uppercase eyebrow, and the sheet simply ended where the wallet offers a way
// out.
describe('step one is the wallet\'s Send Transaction sheet', () => {
  const ADDRESS = 'NQ34 248H 8MB8 8QK2 5RVK EM8Q QJ8N 2Q5R 3XRK';
  const CONTACTS = [
    { label: 'Mum', address: 'NQ07 0000 0000 0000 0000 0000 0000 0000 0000' },
    { label: 'Savings', address: 'NQ21 1111 1111 1111 1111 1111 1111 1111 1111' },
    { label: 'Rent', address: 'NQ32 2222 2222 2222 2222 2222 2222 2222 2222' },
    { label: 'Fourth', address: 'NQ43 3333 3333 3333 3333 3333 3333 3333 3333' },
  ];

  function mount(opts: Partial<CornerControlOptions> = {}) {
    const w = new Window();
    for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage',
                       'getComputedStyle', 'Event']) {
      (globalThis as unknown as Record<string, unknown>)[key] =
        (w as unknown as Record<string, unknown>)[key];
    }
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    const wallet = {
      mode: 'hub',
      account: { address: ADDRESS, label: 'Test' },
      connect: async () => null,
      signAndSend: async () => ({ txHash: '' }),
      pay: async () => ({ txHash: 'x' }),
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: () => () => {},
      disconnect: () => {},
    } as unknown as Wallet;
    const identicon = (address: string, size: number) => {
      const d = w.document.createElement('div');
      d.dataset.for = address; d.dataset.size = String(size);
      return d as unknown as HTMLElement;
    };
    const host = w.document.createElement('div') as unknown as HTMLElement;
    mountMiniWallet(host, {
      wallet, i18n, balance: false, identicon,
      contacts: { list: async () => CONTACTS },
      ...opts,
    } as never);
    return { host };
  }
  const settle = () => new Promise((r) => setTimeout(r, 60));
  async function openSend(host: HTMLElement) {
    (host.querySelector('.nq-cc-face') as HTMLElement).click();
    (host.querySelector('.nq-cc-send') as HTMLElement).click();
    await settle();
  }

  // A row of faces reads as people; a row of grey pills reads as filter tags.
  test('a saved recipient is a face and a name, not a text chip', async () => {
    const { host } = mount();
    await openSend(host);
    const first = host.querySelector('.nq-cc-contact') as HTMLElement;
    expect(first.querySelector('.nq-cc-contact-icon > *')?.getAttribute('data-for'))
      .toBe('NQ07 0000 0000 0000 0000 0000 0000 0000 0000');
    expect(first.querySelector('.nq-cc-contact-name')?.textContent).toBe('Mum');
  });

  // THREE, like the wallet's row of recents: a fourth either shrinks the faces
  // past recognising or pushes the band wider than the card.
  test('at most three recents are shown', async () => {
    const { host } = mount();
    await openSend(host);
    expect(host.querySelectorAll('.nq-cc-contact').length).toBe(3);
  });

  test('the band carries the book and its hairline', async () => {
    const { host } = mount();
    await openSend(host);
    const band = host.querySelector('.nq-cc-contacts-band') as HTMLElement;
    expect(band.hidden).toBe(false);
    expect(band.querySelector('.nq-cc-book-glyph')).toBeTruthy();
    expect(band.querySelector('.nq-cc-book-label')?.textContent).toBe('Contacts');
    expect(band.querySelector('.nq-cc-contacts-rule')).toBeTruthy();
  });

  // The wallet's first-run frame, not a field floating alone (2026-12-03).
  test('no contacts wired still shows the band, with three empty seats', async () => {
    const { host } = mount({ contacts: undefined });
    await openSend(host);
    expect((host.querySelector('.nq-cc-contacts-band') as HTMLElement).hidden).toBe(false);
    expect(host.querySelectorAll('.nq-cc-contact-slot').length).toBe(3);
  });

  // The one uppercase nimiq-ui allows (rule 17, a short grey section label) and
  // exactly what the wallet ships here.
  test('the address label is the grey uppercase eyebrow', async () => {
    // Names are opt-in (v0.34.1): the label only offers a name where the host
    // turned the lookup on.
    const { host } = mount();
    await openSend(host);
    expect(host.querySelector('.nq-cc-view-sendto .nq-cc-eyebrow')?.textContent)
      .toBe('Enter address');
    const named = mount({ names: true });
    await openSend(named.host);
    expect(named.host.querySelector('.nq-cc-view-sendto .nq-cc-eyebrow')?.textContent)
      .toBe('Enter address or name');
    const src = await Bun.file(new URL('./corner-control.ts', import.meta.url)).text();
    expect(src).toMatch(/\.nq-cc-eyebrow \{[^}]*text-transform:uppercase/);
  });

  // An "Address unavailable?" that offers nothing is worse than no footer.
  test('the footer appears only when the host wired a way out', async () => {
    const bare = mount();
    await openSend(bare.host);
    expect((bare.host.querySelector('.nq-cc-sendto-foot') as HTMLElement).hidden).toBe(true);

    const wired = mount({ createCashlink: () => {}, scan: () => {} } as never);
    await openSend(wired.host);
    const foot = wired.host.querySelector('.nq-cc-sendto-foot') as HTMLElement;
    expect(foot.hidden).toBe(false);
    expect(foot.querySelector('.nq-cc-unavailable')?.textContent).toBe('Address unavailable?');
    expect(foot.querySelector('.nq-cc-scan-open')).toBeTruthy();
  });

  // The wallet's field sits unfocused. Ours opened wearing a blue ring across
  // the whole card, and on a phone the focus throws the keyboard over the
  // sheet before anybody has decided to type.
  test('the address field is not focused on open', async () => {
    const src = await Bun.file(new URL('./corner-control.ts', import.meta.url)).text();
    expect(src).not.toMatch(/show-sendto'\);\s*\n\s*recipientInput\.focus\(\)/);
  });

  // Two rules for one class is how a stale background hides: the v0.20 chip
  // rules were still supplying a grey pill and 4px/12px of padding under the
  // new face, which left ~24px for a name in the column and printed "Mu...".
  test('the v0.20 chip rules are gone, not merely overridden', async () => {
    const src = await Bun.file(new URL('./corner-control.ts', import.meta.url)).text();
    expect(src).not.toContain('.nq-cc-contact { max-width:100%; min-height:36px;');
    expect(src.match(/\n\.nq-cc-contact \{/g)?.length ?? 0).toBe(1);
  });
});

// ONE door to the cashlink, not two (Andrew, 2026-09-16). It lives under the
// send field where the wallet has it, beneath "Address unavailable?", which is
// the question a cashlink answers.
describe('the cashlink has exactly one home', () => {
  const ADDRESS = 'NQ34 248H 8MB8 8QK2 5RVK EM8Q QJ8N 2Q5R 3XRK';

  function mount() {
    const w = new Window();
    for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage',
                       'getComputedStyle', 'Event']) {
      (globalThis as unknown as Record<string, unknown>)[key] =
        (w as unknown as Record<string, unknown>)[key];
    }
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    const wallet = {
      mode: 'hub',
      account: { address: ADDRESS, label: 'Test' },
      connect: async () => null,
      signAndSend: async () => ({ txHash: '' }),
      pay: async () => ({ txHash: 'x' }),
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: () => () => {},
      disconnect: () => {},
    } as unknown as Wallet;
    let fired = 0;
    const host = w.document.createElement('div') as unknown as HTMLElement;
    mountMiniWallet(host, {
      wallet, i18n, balance: false, createCashlink: () => { fired += 1; },
    } as never);
    return { host, fired: () => fired };
  }
  const settle = () => new Promise((r) => setTimeout(r, 40));

  test('the main menu no longer carries a cashlink row', async () => {
    const { host } = mount();
    (host.querySelector('.nq-cc-face') as HTMLElement).click();
    await settle();
    const labels = [...host.querySelectorAll('.nq-cc-view-main .nq-cc-row')]
      .map((r) => r.textContent ?? '');
    expect(labels.some((t) => t.includes('Cashlink'))).toBe(false);
  });

  test('it is on the send footer, and it fires', async () => {
    const { host, fired } = mount();
    (host.querySelector('.nq-cc-face') as HTMLElement).click();
    (host.querySelector('.nq-cc-send') as HTMLElement).click();
    await settle();
    const pill = [...host.querySelectorAll('.nq-cc-sendto-foot button')]
      .find((b) => (b.textContent ?? '').includes('Cashlink')) as HTMLElement;
    expect(pill).toBeTruthy();
    pill.click();
    expect(fired()).toBe(1);
  });

  test('exactly one control in the whole menu offers it', async () => {
    const { host } = mount();
    (host.querySelector('.nq-cc-face') as HTMLElement).click();
    await settle();
    const offers = [...host.querySelectorAll('button')]
      .filter((b) => (b.textContent ?? '').includes('Cashlink'));
    expect(offers.length).toBe(1);
  });
});

describe('mounted send sheet two-tap safety and agreement with payThenConfirm', () => {
  const A = 'NQ34 248H 8MB8 8QK2 5RVK EM8Q QJ8N 2Q5R 3XRK';
  const B = 'NQ07 0000 0000 0000 0000 0000 0000 0000 0000';
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const DOM_KEYS = ['document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'Event', 'TextEncoder', 'window'] as const;

  function saveGlobals(): Record<string, unknown> {
    const saved: Record<string, unknown> = {};
    for (const k of DOM_KEYS) saved[k] = (globalThis as Record<string, unknown>)[k];
    return saved;
  }

  function restoreGlobals(saved: Record<string, unknown>): void {
    for (const k of DOM_KEYS) {
      if (saved[k] === undefined) delete (globalThis as Record<string, unknown>)[k];
      else (globalThis as Record<string, unknown>)[k] = saved[k];
    }
  }

  type SendCase = {
    label: string;
    reply: () => Promise<unknown>;
    expected: 'pending' | 'cancelled' | 'failed' | 'paid';
    hintKey?: string;
  };

  const CASES: SendCase[] = [
    // Point 1: four browser rows
    { label: 'Request timed out', reply: async () => { throw new Error('Request timed out'); }, expected: 'pending' },
    { label: 'Failed to fetch', reply: async () => { throw new Error('Failed to fetch'); }, expected: 'pending' },
    { label: 'connection aborted', reply: async () => { throw new Error('connection aborted'); }, expected: 'pending' },
    { label: 'User rejected the request', reply: async () => { throw new Error('User rejected the request'); }, expected: 'cancelled' },

    // Point 2: three unclear answers must stay pending
    { label: 'No wallet response received', reply: async () => { throw new Error('No wallet response received'); }, expected: 'pending' },
    { label: 'Not connected to the network', reply: async () => { throw new Error('Not connected to the network'); }, expected: 'pending' },
    { label: 'user session closed', reply: async () => { throw new Error('user session closed'); }, expected: 'pending' },
    // Point 2: narrowed pre-sign & explicit user-closed answers release
    { label: 'no wallet found', reply: async () => { throw new Error('no wallet found'); }, expected: 'failed' },
    { label: 'no wallet connected', reply: async () => { throw new Error('no wallet connected'); }, expected: 'failed' },
    { label: 'wallet not connected', reply: async () => { throw new Error('wallet not connected'); }, expected: 'failed' },
    { label: 'no provider available', reply: async () => { throw new Error('no provider available'); }, expected: 'failed' },
    { label: 'User closed the popup', reply: async () => { throw new Error('User closed the popup'); }, expected: 'cancelled' },

    // Point 3: submitted, partly, partially, relayed, went through + negated forms
    { label: 'Transaction was submitted', reply: async () => { throw new Error('Transaction was submitted'); }, expected: 'pending' },
    { label: 'code 4001 + submitted', reply: async () => { throw { code: 4001, message: 'User rejected after transaction was submitted' }; }, expected: 'pending' },
    { label: 'USER_REJECTED + submitted', reply: async () => ({ error: { type: 'USER_REJECTED', message: 'Transaction submitted' } }), expected: 'pending' },
    { label: 'Payment partly sent', reply: async () => { throw new Error('Payment partly sent'); }, expected: 'pending' },
    { label: 'code 4001 + partly', reply: async () => { throw { code: 4001, message: 'Payment partly completed' }; }, expected: 'pending' },
    { label: 'Transaction partially completed', reply: async () => { throw new Error('Transaction partially completed'); }, expected: 'pending' },
    { label: 'USER_REJECTED + partially', reply: async () => ({ error: { type: 'USER_REJECTED', message: 'Transaction partially executed' } }), expected: 'pending' },
    { label: 'Transaction relayed', reply: async () => { throw new Error('Transaction relayed to peers'); }, expected: 'pending' },
    { label: 'code 4001 + relayed', reply: async () => { throw { code: 4001, message: 'User rejected; transaction relayed' }; }, expected: 'pending' },
    { label: 'Payment went through', reply: async () => { throw new Error('Payment went through'); }, expected: 'pending' },
    { label: 'code 4001 + went through', reply: async () => { throw { code: 4001, message: 'User rejected, payment went through' }; }, expected: 'pending' },
    { label: 'USER_REJECTED + went through', reply: async () => ({ error: { type: 'USER_REJECTED', message: 'Payment went through' } }), expected: 'pending' },
    { label: 'code 4001 + not submitted', reply: async () => { throw { code: 4001, message: 'Transaction not submitted' }; }, expected: 'cancelled' },
    { label: 'code 4001 + nothing was submitted', reply: async () => { throw { code: 4001, message: 'nothing was submitted' }; }, expected: 'cancelled' },
    { label: 'User rejected: not submitted', reply: async () => { throw new Error('User rejected: not submitted'); }, expected: 'cancelled' },
    { label: 'nothing was submitted', reply: async () => { throw new Error('nothing was submitted'); }, expected: 'failed' },
    { label: 'code 4001 + not submitted; previous submitted', reply: async () => { throw { code: 4001, message: 'not submitted; previous transaction was submitted' }; }, expected: 'pending' },

    // Every reason of describeSendFailure
    { label: 'unconfirmed-balance: value exceeds balance', reply: async () => { throw new Error('Nimiq Pay: Transaction value exceeds balance'); }, expected: 'failed', hintKey: 'shell.hintUnconfirmed' },
    { label: 'unconfirmed-balance: insufficient spendable', reply: async () => { throw new Error('Insufficient spendable balance'); }, expected: 'failed', hintKey: 'shell.hintUnconfirmed' },
    { label: 'unconfirmed-balance: balance is still unconfirmed', reply: async () => { throw new Error('Balance is still unconfirmed'); }, expected: 'failed', hintKey: 'shell.hintUnconfirmed' },
    { label: 'unconfirmed-balance: balance is still pending', reply: async () => { throw new Error('Balance is still pending'); }, expected: 'pending' },
    { label: 'syncing with nothing was sent', reply: async () => { throw new Error('Nimiq Pay: still syncing with the network, nothing was sent. Try again in a moment'); }, expected: 'failed', hintKey: 'shell.hintSyncing' },
    { label: 'syncing without nothing was sent: still syncing', reply: async () => { throw new Error('Your wallet is still syncing your account'); }, expected: 'pending' },
    { label: 'syncing without nothing was sent: no consensus', reply: async () => { throw new Error('no consensus'); }, expected: 'pending' },
    { label: 'syncing without nothing was sent: consensus not established', reply: async () => { throw new Error('consensus not established'); }, expected: 'pending' },
    { label: 'validity-window: validity window ended', reply: async () => { throw new Error('Transaction validity window has ended'); }, expected: 'failed', hintKey: 'shell.hintExpired' },
    { label: 'validity-window: transaction expired', reply: async () => { throw new Error('Transaction has expired'); }, expected: 'failed', hintKey: 'shell.hintExpired' },
    { label: 'validity-window: invalid for current height', reply: async () => { throw new Error('Invalid for the current height'); }, expected: 'failed', hintKey: 'shell.hintExpired' },
    { label: 'insufficient funds', reply: async () => { throw new Error('insufficient funds'); }, expected: 'failed', hintKey: 'shell.sendFailed' },

    // PENDING: and success
    { label: 'PENDING:', reply: async () => { throw new Error('PENDING: tx abc still propagating'); }, expected: 'pending' },
    { label: 'success', reply: async () => 'ser-ok', expected: 'paid' },
  ];

  async function mountWithSdkReply(firstReply: () => Promise<unknown>) {
    const saved = saveGlobals();
    const w = new Window();
    for (const key of DOM_KEYS) {
      (globalThis as Record<string, unknown>)[key] = (w as unknown as Record<string, unknown>)[key];
    }
    let payCalls = 0;
    const raw: MiniAppProvider = {
      listAccounts: async () => [A],
      sendBasicTransaction: async () => {
        payCalls += 1;
        if (payCalls === 1) return (await firstReply()) as string;
        return 'ser-second';
      },
      sendBasicTransactionWithData: async () => 'ser',
      sign: async () => ({ publicKey: 'ab'.repeat(32), signature: 'cd'.repeat(64) }),
    };
    (w as unknown as Record<string, unknown>).nimiq = raw;
    const provider = (await initMiniAppSdk({ timeout: 200 })) as unknown as MiniAppProvider;
    const backend = new MiniAppBackend({ provider });

    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
    let account: { address: string; label: string } | null = { address: A, label: 'Account A' };
    const listeners = new Set<(a: unknown) => void>();
    const setAccount = (next: { address: string; label: string } | null) => {
      account = next;
      for (const l of listeners) l(account);
    };
    const wallet = {
      mode: 'miniapp',
      get account() { return account; },
      connect: async () => account,
      signAndSend: (args: Parameters<MiniAppBackend['signAndSend']>[0]) => backend.signAndSend(args),
      pay: (args: Parameters<MiniAppBackend['pay']>[0]) => backend.pay(args),
      signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
      onAccountChange: (cb: (a: unknown) => void) => { listeners.add(cb); return () => listeners.delete(cb); },
      disconnect: () => setAccount(null),
    } as unknown as Wallet;
    const host = w.document.createElement('div') as unknown as HTMLElement;
    const handle = mountMiniWallet(host, { wallet, i18n, balance: false });

    const openAndFill = () => {
      handle.open();
      (host.querySelector('.nq-cc-send') as HTMLElement).click();
      const addrField = host.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement;
      addrField.value = B;
      addrField.dispatchEvent(new w.Event('input', { bubbles: true }) as unknown as Event);
      const amount = host.querySelector('.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
      amount.value = '1';
      amount.dispatchEvent(new w.Event('input', { bubbles: true }) as unknown as Event);
    };

    return {
      host,
      handle: {
        ...handle,
        destroy() {
          handle.destroy();
          restoreGlobals(saved);
        },
      },
      i18n,
      setAccount,
      openAndFill,
      getPayCalls: () => payCalls,
      button: () => host.querySelector('.nq-cc-send-confirm') as HTMLButtonElement,
      errorText: () => host.querySelector('.nq-cc-send-error')?.textContent ?? '',
      pendingVisible: () => !(host.querySelector('.nq-cc-send-pending') as HTMLElement).hidden
        && host.querySelector('.nq-cc-view-send')!.classList.contains('nq-cc-sent'),
      sentVisible: () => (host.querySelector('.nq-cc-send-pending') as HTMLElement).hidden
        && host.querySelector('.nq-cc-view-send')!.classList.contains('nq-cc-sent'),
    };
  }

  test('mounted send sheet two-tap check for every wallet answer', async () => {
    for (const c of CASES) {
      const m = await mountWithSdkReply(c.reply);
      try {
        m.openAndFill();
        m.button().click();
        await settle();

        const locked = c.expected === 'pending' || c.expected === 'paid';
        expect(m.button().disabled, `${c.label}: button disabled`).toBe(locked);
        if (c.expected === 'pending') {
          expect(m.pendingVisible(), `${c.label}: pending view`).toBe(true);
          expect(m.errorText(), `${c.label}: no error line`).toBe('');
        } else if (c.expected === 'paid') {
          expect(m.sentVisible(), `${c.label}: sent view`).toBe(true);
        } else if (c.expected === 'cancelled') {
          expect(m.errorText(), `${c.label}: cancel clears error`).toBe('');
        } else if (c.hintKey) {
          expect(m.errorText(), `${c.label}: hint text`).toBe(m.i18n.t(c.hintKey));
        }

        // Second tap on Send
        m.button().click();
        await settle();
        expect(m.getPayCalls(), `${c.label}: pay calls after two taps`).toBe(locked ? 1 : 2);
      } finally {
        m.handle.destroy();
      }
    }
  });

  test('close plus reopen and account switch and back keep Send off after an unknown outcome', async () => {
    const m = await mountWithSdkReply(async () => { throw new Error('Request timed out'); });
    try {
      m.openAndFill();
      m.button().click();
      await settle();

      expect(m.pendingVisible()).toBe(true);
      expect(m.button().disabled).toBe(true);
      expect(m.getPayCalls()).toBe(1);

      // Account switch A -> B and back B -> A while pending view is up
      m.setAccount({ address: B, label: 'Account B' });
      expect(m.pendingVisible()).toBe(true);
      expect(m.button().disabled).toBe(true);
      m.setAccount({ address: A, label: 'Account A' });
      expect(m.pendingVisible()).toBe(true);
      expect(m.button().disabled).toBe(true);
      m.button().click();
      await settle();
      expect(m.getPayCalls()).toBe(1);

      // Close sheet via header back button and reopen
      (m.host.querySelector('.nq-cc-view-send .nq-cc-back') as HTMLElement).click();
      (m.host.querySelector('.nq-cc-send') as HTMLElement).click();
      await settle();

      expect(m.button().disabled).toBe(true);
      m.button().click();
      await settle();
      expect(m.getPayCalls()).toBe(1);

      // Close menu and reopen
      m.handle.close();
      m.handle.open();
      (m.host.querySelector('.nq-cc-send') as HTMLElement).click();
      await settle();

      expect(m.button().disabled).toBe(true);
      m.button().click();
      await settle();
      expect(m.getPayCalls()).toBe(1);

      // Account switch A -> B and back B -> A after close + reopen
      m.setAccount({ address: B, label: 'Account B' });
      m.setAccount({ address: A, label: 'Account A' });
      (m.host.querySelector('.nq-cc-send') as HTMLElement).click();
      await settle();

      expect(m.button().disabled).toBe(true);
      m.button().click();
      await settle();
      expect(m.getPayCalls()).toBe(1);
    } finally {
      m.handle.destroy();
    }
  });

  test('mounted send sheet and payThenConfirm through real SDK init() agree on the entire list', async () => {
    for (const c of CASES) {
      // Path 1: mounted send sheet
      const m = await mountWithSdkReply(c.reply);
      let sheetOutcome: 'pending' | 'paid' | 'cancelled' | 'failed';
      let sheetButtonDisabled: boolean;
      let sheetCalls: number;
      try {
        m.openAndFill();
        m.button().click();
        await settle();
        sheetButtonDisabled = m.button().disabled;
        sheetOutcome = m.pendingVisible()
          ? 'pending'
          : m.sentVisible()
            ? 'paid'
            : m.errorText() === ''
              ? 'cancelled'
              : 'failed';
        m.button().click();
        await settle();
        sheetCalls = m.getPayCalls();
      } finally {
        m.handle.destroy();
      }

      // Path 2: payThenConfirm through real SDK init()
      const saved = saveGlobals();
      let ptc: Awaited<ReturnType<typeof payThenConfirm>>;
      try {
        const raw: MiniAppProvider = {
          listAccounts: async () => [A],
          sendBasicTransaction: async () => (await c.reply()) as string,
          sendBasicTransactionWithData: async () => 'ser',
          sign: async () => ({ publicKey: 'ab'.repeat(32), signature: 'cd'.repeat(64) }),
        };
        (globalThis as Record<string, unknown>).window = { nimiq: raw };
        const provider = (await initMiniAppSdk({ timeout: 200 })) as unknown as MiniAppProvider;
        const be = new MiniAppBackend({ provider });
        ptc = await payThenConfirm({
          sleep: async () => {},
          delayMs: 0,
          send: () => be.pay({ recipient: B, valueLuna: 100 }).then((x) => x.txHash),
          confirm: async () => ({ status: 'ok' }),
        });
      } finally {
        restoreGlobals(saved);
      }

      expect(sheetOutcome, `${c.label}: sheet vs payThenConfirm`).toBe(ptc.state as typeof sheetOutcome);
      const locked = ptc.state === 'pending' || ptc.state === 'paid';
      expect(sheetButtonDisabled, `${c.label}: button matches lock`).toBe(locked);
      expect(sheetCalls, `${c.label}: tap count matches lock`).toBe(locked ? 1 : 2);
    }
  });
});

describe('unknown-outcome wording, Hub cases, memory warning, empty answers, and cashlink lock', () => {
  const A = 'NQ34 248H 8MB8 8QK2 5RVK EM8Q QJ8N 2Q5R 3XRK';
  const B = 'NQ07 0000 0000 0000 0000 0000 0000 0000 0000';
  const C = 'NQ45 78MF K2AA NREJ B39U YLRH C8B3 7S1X MH44';
  const UNCONFIRMED = 'We could not confirm this payment. Check your history before sending again.';
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const DOM_KEYS = ['document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'Event', 'TextEncoder', 'window'] as const;

  function saveGlobals(): Record<string, unknown> {
    const saved: Record<string, unknown> = {};
    for (const k of DOM_KEYS) saved[k] = (globalThis as Record<string, unknown>)[k];
    return saved;
  }

  function restoreGlobals(saved: Record<string, unknown>): void {
    for (const k of DOM_KEYS) {
      if (saved[k] === undefined) delete (globalThis as Record<string, unknown>)[k];
      else (globalThis as Record<string, unknown>)[k] = saved[k];
    }
  }

  function mountHub(opts: {
    checkout?: () => Promise<{ serializedTx: string; hash: string }>;
    getClient?: () => Promise<HubClient>;
    createCashlink?: () => Promise<unknown>;
    payOverride?: () => Promise<unknown>;
  }) {
    const saved = saveGlobals();
    const w = new Window();
    for (const k of DOM_KEYS) {
      (globalThis as Record<string, unknown>)[k] = k === 'window'
        ? w
        : ((w as unknown as Record<string, unknown>)[k] ?? saved[k]);
    }
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: 'en' });

    let checkoutCalls = 0;
    let cashlinkCalls = 0;
    let nextAccount = { address: A, label: 'Account A' };
    const client: HubClient = {
      chooseAddress: async () => nextAccount,
      signTransaction: async () => ({ serializedTx: 'ser', hash: 'h' }),
      checkout: async () => {
        checkoutCalls += 1;
        return opts.checkout ? opts.checkout() : { serializedTx: 'ser', hash: 'h' };
      },
      signMessage: async () => ({ signer: A, signerPublicKey: new Uint8Array(), signature: new Uint8Array() }),
      createCashlink: async () => {
        cashlinkCalls += 1;
        return opts.createCashlink ? opts.createCashlink() : { address: 'x' };
      },
    };
    w.localStorage.setItem('nq-shell:hub-account', JSON.stringify({ address: A, label: 'Account A' }));
    const wallet = createWallet(
      { mode: 'hub', persist: true },
      { hub: opts.getClient ? { getClient: opts.getClient } : { client } },
    );
    if (opts.payOverride) {
      wallet.pay = () => {
        checkoutCalls += 1;
        return opts.payOverride!() as Promise<{ txHash: string }>;
      };
    }

    const host = w.document.createElement('div') as unknown as HTMLElement;
    let handle = mountMiniWallet(host, { wallet, i18n, balance: false });

    const openSendTo = (recipient?: string, amountStr?: string) => {
      handle.open();
      (host.querySelector('.nq-cc-send') as HTMLElement).click();
      if (recipient !== undefined) {
        const addrField = host.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement;
        addrField.value = recipient;
        addrField.dispatchEvent(new w.Event('input', { bubbles: true }) as unknown as Event);
      }
      if (amountStr !== undefined) {
        const amount = host.querySelector('.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
        amount.value = amountStr;
        amount.dispatchEvent(new w.Event('input', { bubbles: true }) as unknown as Event);
      }
    };

    return {
      w,
      host,
      i18n,
      openSendTo,
      /** What an app does on a theme change. */
      remount: () => {
        handle.destroy();
        handle = mountMiniWallet(host, { wallet, i18n, balance: false });
      },
      /** A second live menu on the same wallet. */
      mountSecond: () => {
        const el = w.document.createElement('div') as unknown as HTMLElement;
        const second = mountMiniWallet(el, { wallet, i18n, balance: false });
        return { el, destroy: () => second.destroy() };
      },
      switchTo: async (address: string) => {
        nextAccount = { address, label: 'Account C' };
        await wallet.connect();
      },
      getCheckoutCalls: () => checkoutCalls,
      getCashlinkCalls: () => cashlinkCalls,
      button: () => host.querySelector('.nq-cc-send-confirm') as HTMLButtonElement,
      sendError: () => host.querySelector('.nq-cc-send-error')?.textContent ?? '',
      sendToError: () => host.querySelector('.nq-cc-view-sendto .nq-cc-send-error')?.textContent ?? '',
      hintText: () => host.querySelector('.nq-cc-send-hint')?.textContent ?? '',
      doneSvg: () => host.querySelector('.nq-cc-send-done svg'),
      doneLabel: () => host.querySelector('.nq-cc-send-done > span:not(.nq-cc-send-pending)') as HTMLElement,
      pendingLabel: () => host.querySelector('.nq-cc-send-pending') as HTMLElement,
      viewSend: () => host.querySelector('.nq-cc-view-send') as HTMLElement,
      root: () => host.querySelector('.nq-cc') as HTMLElement,
      destroy() {
        handle.destroy();
        restoreGlobals(saved);
      },
    };
  }

  test('three Hub cases with the Hub client error texts: blocked popup, module load failure, closed popup', async () => {
    // 1. Blocked popup ("Failed to open popup" from @nimiq/hub-api): clear failure, button on, retries
    {
      const m = mountHub({ checkout: async () => { throw new Error('Failed to open popup'); } });
      try {
        m.openSendTo(B, '1');
        m.button().click();
        await settle();

        expect(m.viewSend().classList.contains('nq-cc-sent')).toBe(false);
        expect(m.sendError()).toBe('Something went wrong');
        expect(m.button().disabled).toBe(false);
        expect(m.getCheckoutCalls()).toBe(1);

        m.button().click();
        await settle();
        expect(m.getCheckoutCalls()).toBe(2);
      } finally {
        m.destroy();
      }
    }

    // 2. Wallet module failed to load: clear failure, button on, retries
    {
      let loads = 0;
      const m = mountHub({
        getClient: async () => {
          loads += 1;
          throw new TypeError('Failed to fetch dynamically imported module: https://example.com/hub-api.js');
        },
      });
      try {
        m.openSendTo(B, '1');
        await settle();
        const before = loads;
        m.button().click();
        await settle();

        expect(m.viewSend().classList.contains('nq-cc-sent')).toBe(false);
        expect(m.sendError()).toBe('Something went wrong');
        expect(m.button().disabled).toBe(false);
        expect(loads - before).toBe(1);

        m.button().click();
        await settle();
        expect(loads - before).toBe(2);
      } finally {
        m.destroy();
      }
    }

    // 3. Closing the popup ("Connection was closed" from @nimiq/rpc): unknown outcome, no tick, no Sent, button off
    {
      const m = mountHub({ checkout: () => Promise.reject('Connection was closed') });
      try {
        m.openSendTo(B, '1');
        m.button().click();
        await settle();

        expect(m.viewSend().classList.contains('nq-cc-sent')).toBe(true);
        expect(m.doneSvg()).toBeNull();
        expect(m.doneLabel().hidden).toBe(true);
        expect(m.pendingLabel().hidden).toBe(false);
        expect(m.pendingLabel().textContent).toBe(UNCONFIRMED);
        expect(m.pendingLabel().textContent).not.toContain('Sent');
        expect(m.sendError()).toBe('');
        expect(m.button().disabled).toBe(true);
        expect(m.getCheckoutCalls()).toBe(1);

        m.button().click();
        await settle();
        expect(m.getCheckoutCalls()).toBe(1);
      } finally {
        m.destroy();
      }
    }

    // 4. Real PENDING: keeps today's view (tick visible, sendPending text)
    {
      const m = mountHub({ checkout: async () => { throw new Error('PENDING: tx propagating'); } });
      try {
        m.openSendTo(B, '1');
        m.button().click();
        await settle();

        expect(m.viewSend().classList.contains('nq-cc-sent')).toBe(true);
        expect(m.doneSvg()).not.toBeNull();
        expect(m.doneLabel().hidden).toBe(true);
        expect(m.pendingLabel().hidden).toBe(false);
        expect(m.pendingLabel().textContent).toBe(m.i18n.t('shell.sendPending'));
      } finally {
        m.destroy();
      }
    }
  });

  test('unknown outcome message stays open until the person closes it', async () => {
    const m = mountHub({ checkout: () => Promise.reject('Connection was closed') });
    const scheduled: Array<{ fn: () => void; ms: number }> = [];
    let nextTimerId = 1000;
    (m.w as unknown as { setTimeout: typeof setTimeout }).setTimeout = ((fn: () => void, ms?: number) => {
      scheduled.push({ fn, ms: ms ?? 0 });
      return (nextTimerId++) as unknown as ReturnType<typeof setTimeout>;
    }) as unknown as typeof setTimeout;
    try {
      m.openSendTo(B, '1');
      scheduled.length = 0;
      m.button().click();
      await settle();

      expect(m.root().classList.contains('nq-cc-show-send')).toBe(true);
      expect(m.viewSend().classList.contains('nq-cc-sent')).toBe(true);
      expect(m.pendingLabel().textContent).toBe(UNCONFIRMED);
      // No 4s auto-close timer was scheduled
      expect(scheduled.some((t) => t.ms >= 1000)).toBe(false);
      // Even if any timer ran, the sheet stays open until the person closes it
      for (const t of scheduled) t.fn();
      expect(m.root().classList.contains('nq-cc-show-send')).toBe(true);
      expect(m.viewSend().classList.contains('nq-cc-sent')).toBe(true);

      // Closing via back button dismisses it
      (m.host.querySelector('.nq-cc-view-send .nq-cc-back') as HTMLElement).click();
      expect(m.root().classList.contains('nq-cc-show-send')).toBe(false);
    } finally {
      m.destroy();
    }
  });

  test('warns on next send to the same recipient, not another, does not block, and forgets on clear answer', async () => {
    let nextReply: () => Promise<{ serializedTx: string; hash: string }> =
      () => Promise.reject('Connection was closed');
    const m = mountHub({ checkout: () => nextReply() });
    try {
      // First send to B -> unknown outcome
      m.openSendTo(B, '2');
      m.button().click();
      await settle();
      expect(m.getCheckoutCalls()).toBe(1);
      expect(m.pendingLabel().textContent).toBe(UNCONFIRMED);

      // Close sheet
      (m.host.querySelector('.nq-cc-view-send .nq-cc-back') as HTMLElement).click();

      // Next send to ANOTHER recipient C -> no warning on hint line
      m.openSendTo(C);
      expect(m.hintText()).not.toContain(UNCONFIRMED);

      // Back to step 1, enter SAME recipient B -> warning appears in hint slot before tapping Send
      (m.host.querySelector('.nq-cc-view-send .nq-cc-back') as HTMLElement).click();
      const addrField = m.host.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement;
      addrField.value = B;
      addrField.dispatchEvent(new m.w.Event('input', { bubbles: true }) as unknown as Event);
      expect(m.hintText()).toBe(UNCONFIRMED);

      // Does not stop them: entering an amount enables Send and calls the wallet
      const amount = m.host.querySelector('.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
      amount.value = '2';
      amount.dispatchEvent(new m.w.Event('input', { bubbles: true }) as unknown as Event);
      expect(m.button().disabled).toBe(false);

      // Send again and get a clear answer -> remembered warning is forgotten
      nextReply = async () => ({ serializedTx: 'ser-ok', hash: 'a'.repeat(64) });
      m.button().click();
      await settle();
      expect(m.getCheckoutCalls()).toBe(2);
      expect(m.doneSvg()).not.toBeNull();
      expect(m.doneLabel().hidden).toBe(false);

      // Close and open Send to B again -> warning is gone
      (m.host.querySelector('.nq-cc-view-send .nq-cc-back') as HTMLElement).click();
      m.openSendTo(B);
      expect(m.hintText()).not.toContain(UNCONFIRMED);
    } finally {
      m.destroy();
    }
  });

  test('remembers every unconfirmed recipient, also after a cancelled or failed retry', async () => {
    let nextReply: () => Promise<{ serializedTx: string; hash: string }> =
      () => Promise.reject('Connection was closed');
    const m = mountHub({ checkout: () => nextReply() });
    const back = () => (m.host.querySelector('.nq-cc-view-send .nq-cc-back') as HTMLElement).click();
    const send = async (to: string) => {
      m.openSendTo(to, '2');
      m.button().click();
      await settle();
    };
    try {
      await send(B);
      // Not the success green: nothing is known to have worked.
      expect(m.viewSend().querySelector('.nq-cc-send-done')!.classList.contains('nq-cc-unsure')).toBe(true);
      back();
      await send(C);
      back();

      // B is still remembered after C also went unconfirmed.
      for (const reply of ['CANCELED', 'Failed to open popup']) {
        nextReply = () => Promise.reject(new Error(reply));
        m.openSendTo(B, '2');
        expect(m.hintText()).toBe(UNCONFIRMED);
        m.button().click();
        await settle();
        if (m.root().classList.contains('nq-cc-show-send')) back();
      }
      m.openSendTo(B);
      expect(m.hintText()).toBe(UNCONFIRMED);
      back();

      // A payment that went out clears B only.
      nextReply = async () => ({ serializedTx: 'ser-ok', hash: 'a'.repeat(64) });
      await send(B);
      expect(m.viewSend().querySelector('.nq-cc-send-done')!.classList.contains('nq-cc-unsure')).toBe(false);
      back();
      m.openSendTo(B);
      expect(m.hintText()).not.toContain(UNCONFIRMED);
      back();
      m.openSendTo(C);
      expect(m.hintText()).toBe(UNCONFIRMED);
    } finally {
      m.destroy();
    }
  });

  test('empty wallet answers (no result, empty hash) are unknown outcomes and clear fields', async () => {
    for (const [label, empty] of [
      ['undefined result', undefined],
      ['empty txHash', { txHash: '' }],
      ['whitespace txHash', { txHash: '   ', serializedTx: '' }],
    ] as const) {
      const m = mountHub({ payOverride: async () => empty });
      try {
        m.openSendTo(B, '3');
        m.button().click();
        await settle();

        expect(m.root().classList.contains('nq-cc-show-send'), label).toBe(true);
        expect(m.viewSend().classList.contains('nq-cc-sent'), label).toBe(true);
        expect(m.doneSvg(), label).toBeNull();
        expect(m.doneLabel().hidden, label).toBe(true);
        expect(m.pendingLabel().hidden, label).toBe(false);
        expect(m.pendingLabel().textContent, label).toBe(UNCONFIRMED);
        expect((m.host.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement).value, label).toBe('');
        expect((m.host.querySelector('.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement).value, label).toBe('');
        expect(m.button().disabled, label).toBe(true);
        expect(m.getCheckoutCalls(), label).toBe(1);

        // Reopen Send and click Send -> fields were cleared, cannot pay again
        (m.host.querySelector('.nq-cc-view-send .nq-cc-back') as HTMLElement).click();
        m.openSendTo();
        m.button().click();
        await settle();
        expect(m.getCheckoutCalls(), label).toBe(1);
      } finally {
        m.destroy();
      }
    }
  });

  test('menu cashlink ignores a second tap until the first settles and shows failure or unknown messages', async () => {
    let rejectFirst: (e: unknown) => void = () => {};
    let rejectSecond: (e: unknown) => void = () => {};
    let attempt = 0;
    const m = mountHub({
      createCashlink: () => {
        attempt += 1;
        return new Promise((_, rej) => {
          if (attempt === 1) rejectFirst = rej;
          else rejectSecond = rej;
        });
      },
    });
    try {
      m.openSendTo();
      const pill = m.host.querySelector('.nq-cc-sendto-foot .nq-cc-request-open') as HTMLElement;
      expect(pill).toBeTruthy();

      // Double tap while first is in flight
      pill.click();
      pill.click();
      // Even reopening menu and tapping again before first settles is ignored
      m.openSendTo();
      pill.click();
      await settle();
      expect(m.getCashlinkCalls()).toBe(1);

      // Clear failure ("Failed to open popup") shows failure message and lets user try again
      rejectFirst(new Error('Failed to open popup'));
      await settle();
      expect(m.root().classList.contains('nq-cc-show-sendto')).toBe(true);
      expect(m.sendToError()).toBe('Something went wrong');

      // Now a new tap runs
      pill.click();
      await settle();
      expect(m.getCashlinkCalls()).toBe(2);

      // Unknown outcome ("Connection was closed") shows the plain unconfirmed message without tick
      rejectSecond('Connection was closed');
      await settle();
      expect(m.root().classList.contains('nq-cc-show-send')).toBe(true);
      expect(m.viewSend().classList.contains('nq-cc-sent')).toBe(true);
      expect(m.doneSvg()).toBeNull();
      expect(m.doneLabel().hidden).toBe(true);
      expect(m.pendingLabel().hidden).toBe(false);
      expect(m.pendingLabel().textContent).toBe(UNCONFIRMED);
    } finally {
      m.destroy();
    }
  });

  describe('a theme change remounts the menu', () => {
    const deferred = () => {
      let resolve!: (v: { serializedTx: string; hash: string }) => void;
      let reject!: (e: unknown) => void;
      const promise = new Promise<{ serializedTx: string; hash: string }>((a, b) => { resolve = a; reject = b; });
      return { promise, resolve, reject };
    };

    test('an unconfirmed payment is still warned about', async () => {
      const m = mountHub({ checkout: () => Promise.reject('Connection was closed') });
      try {
        m.openSendTo(B, '2');
        m.button().click();
        await settle();
        m.remount();
        m.openSendTo(B);
        expect(m.hintText()).toBe(UNCONFIRMED);
      } finally { m.destroy(); }
    });

    test('an open payment cannot be sent twice, and its answer reaches the new menu', async () => {
      const unsure = 'Connection was closed';
      for (const [name, answer] of [
        ['sent', (d: ReturnType<typeof deferred>) => d.resolve({ serializedTx: 'ser', hash: 'a'.repeat(64) })],
        ['unconfirmed', (d: ReturnType<typeof deferred>) => d.reject(unsure)],
        ['failed', (d: ReturnType<typeof deferred>) => d.reject(new Error('Failed to open popup'))],
        ['cancelled', (d: ReturnType<typeof deferred>) => d.reject(new Error('CANCELED'))],
      ] as const) {
        const d = deferred();
        const m = mountHub({ checkout: () => d.promise });
        const recipient = () => (m.host.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement).value;
        try {
          m.openSendTo(B, '2');
          m.button().click();
          await settle();
          m.remount();
          m.openSendTo();
          expect(m.root().classList.contains('nq-cc-show-send'), name).toBe(true);
          expect(m.button().textContent, name).toBe('Sending');
          expect(m.button().disabled, name).toBe(true);
          m.button().disabled = false;
          m.button().click();
          await settle();
          expect(m.getCheckoutCalls(), name).toBe(1);

          answer(d);
          await settle();
          expect(m.button().textContent, name).not.toBe('Sending');
          const done = m.viewSend().classList.contains('nq-cc-sent');
          if (name === 'sent' || name === 'unconfirmed') {
            expect(done, name).toBe(true);
            expect(recipient(), name).toBe('');
            expect(m.button().disabled, name).toBe(true);
            expect(m.pendingLabel().hidden, name).toBe(name === 'sent');
          } else {
            expect(done, name).toBe(false);
            expect(recipient(), name).not.toBe('');
            expect(m.button().disabled, name).toBe(false);
            expect(m.sendError() !== '', name).toBe(name === 'failed');
          }
        } finally { m.destroy(); }
      }
    });

    test('an account switch before the remount never leaves the old account on a live Send', async () => {
      for (const answer of ['Failed to open popup', 'CANCELED']) {
        const d = deferred();
        const m = mountHub({ checkout: () => d.promise });
        try {
          m.openSendTo(B, '2');
          m.button().click();
          await settle();
          await m.switchTo(C);
          m.remount();
          m.openSendTo();
          d.reject(new Error(answer));
          await settle();
          if (answer === 'CANCELED') {
            expect(m.root().classList.contains('nq-cc-show-send'), answer).toBe(false);
          } else {
            expect(m.sendError(), answer).not.toBe('');
            expect(m.button().disabled, answer).toBe(true);
            m.button().click();
            await settle();
            expect(m.getCheckoutCalls(), answer).toBe(1);
          }
          (m.host.querySelector('.nq-cc-view-send .nq-cc-back') as HTMLElement).click();
          // Opened again, the sheet names the account that will really pay.
          m.openSendTo(B, '2');
          expect(m.viewSend().textContent, answer).toContain('Account C');
          expect(m.viewSend().textContent, answer).not.toContain('Account A');
        } finally { m.destroy(); }
      }
    });

    test('every live menu that started locked unlocks when the wallet answers the first', async () => {
      const d = deferred();
      const m = mountHub({ checkout: () => d.promise });
      const others: { el: HTMLElement; destroy(): void }[] = [];
      try {
        m.openSendTo(B, '2');
        m.button().click();
        await settle();
        others.push(m.mountSecond(), m.mountSecond());
        const confirm = (o: { el: HTMLElement }) => o.el.querySelector('.nq-cc-send-confirm') as HTMLButtonElement;
        for (const o of others) expect(confirm(o).textContent).toBe('Sending');
        d.reject('Connection was closed');
        await settle();
        for (const o of others) {
          expect(confirm(o).textContent).not.toBe('Sending');
          expect((o.el.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement).value).toBe('');
          // The menu that asked shows the warning; the others stay closed.
          expect((o.el.querySelector('.nq-cc-menu') as HTMLElement).hidden).toBe(true);
        }
        expect(m.pendingLabel().textContent).toBe(UNCONFIRMED);
      } finally { for (const o of others) o.destroy(); m.destroy(); }
    });

    test('a second menu mounted before the payment is blocked from sending again while the first is pending', async () => {
      const d = deferred();
      const m = mountHub({ checkout: () => d.promise });
      const second = m.mountSecond();
      try {
        // Mount the second menu before Send is tapped on the first.
        m.openSendTo(B, '2');
        m.button().click();
        await settle();

        expect(m.button().textContent).toBe('Sending');
        expect(m.getCheckoutCalls()).toBe(1);

        // Open Send on the pre-mounted second menu, fill it, and tap Send confirm.
        (second.el.querySelector('.nq-cc-send') as HTMLElement).click();
        const addrField = second.el.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement;
        addrField.value = B;
        addrField.dispatchEvent(new m.w.Event('input', { bubbles: true }) as unknown as Event);
        const amount = second.el.querySelector('.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
        amount.value = '2';
        amount.dispatchEvent(new m.w.Event('input', { bubbles: true }) as unknown as Event);
        const secondConfirm = second.el.querySelector('.nq-cc-send-confirm') as HTMLButtonElement;
        expect(secondConfirm.disabled).toBe(false);
        secondConfirm.click();
        await settle();

        expect(m.getCheckoutCalls()).toBe(1);
        d.resolve({ serializedTx: 'ser', hash: 'a'.repeat(64) });
        await settle();
      } finally {
        second.destroy();
        m.destroy();
      }
    });

    test('destroy removes a mount from payGuard.mounts so it is never told the outcome', async () => {
      const d = deferred();
      const m = mountHub({ checkout: () => d.promise });
      const a = m.mountSecond();
      const b = m.mountSecond();
      try {
        // Start a payment in A while B is mounted after A.
        (a.el.querySelector('.nq-cc-send') as HTMLElement).click();
        const addrField = a.el.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement;
        addrField.value = B;
        addrField.dispatchEvent(new m.w.Event('input', { bubbles: true }) as unknown as Event);
        const amount = a.el.querySelector('.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
        amount.value = '2';
        amount.dispatchEvent(new m.w.Event('input', { bubbles: true }) as unknown as Event);
        (a.el.querySelector('.nq-cc-send-confirm') as HTMLButtonElement).click();
        await settle();

        // Capture B's elements before destroy() detaches its root.
        const bMenu = b.el.querySelector('.nq-cc-menu') as HTMLElement;
        const bRoot = b.el.querySelector('.nq-cc') as HTMLElement;
        const bViewSend = b.el.querySelector('.nq-cc-view-send') as HTMLElement;

        // Destroy B first, then A; m remains the newest live mount.
        b.destroy();
        a.destroy();
        d.reject('Connection was closed');
        await settle();

        expect(bMenu.hidden).toBe(true);
        expect(bRoot.classList.contains('nq-cc-show-send')).toBe(false);
        expect(bViewSend.classList.contains('nq-cc-sent')).toBe(false);
        expect((m.host.querySelector('.nq-cc-menu') as HTMLElement).hidden).toBe(false);
        expect(m.root().classList.contains('nq-cc-show-send')).toBe(true);
        expect(m.pendingLabel().textContent).toBe(UNCONFIRMED);
      } finally {
        b.destroy();
        a.destroy();
        m.destroy();
      }
    });

    test('an unknown answer opens the new menu when nobody is on the sheet', async () => {
      const d = deferred();
      const m = mountHub({ checkout: () => d.promise });
      try {
        m.openSendTo(B, '2');
        m.button().click();
        await settle();
        m.remount();
        d.reject('Connection was closed');
        await settle();
        expect((m.host.querySelector('.nq-cc-menu') as HTMLElement).hidden).toBe(false);
        expect(m.root().classList.contains('nq-cc-show-send')).toBe(true);
        expect(m.pendingLabel().textContent).toBe(UNCONFIRMED);
      } finally { m.destroy(); }
    });

    test('an open cashlink cannot be made twice, and its unknown answer reaches the new menu', async () => {
      const d = deferred();
      const m = mountHub({ createCashlink: () => d.promise });
      const pill = () => m.host.querySelector('.nq-cc-sendto-foot .nq-cc-request-open') as HTMLElement;
      try {
        m.openSendTo();
        pill().click();
        await settle();
        m.remount();
        m.openSendTo();
        pill().click();
        await settle();
        expect(m.getCashlinkCalls()).toBe(1);
        d.reject('Connection was closed');
        await settle();
        expect(m.viewSend().classList.contains('nq-cc-sent')).toBe(true);
        expect(m.pendingLabel().textContent).toBe(UNCONFIRMED);
      } finally { m.destroy(); }
    });
  });
});
