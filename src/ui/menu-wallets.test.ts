// Non-Nimiq wallets (`wallets` + `evm`) behind one row in the mini wallet menu.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { mountMiniWallet, type CornerControlOptions } from './corner-control';
import { mountEvmSection } from './evm-section';
import { createEvmWallet, METAMASK_RDNS, type Eip1193Provider } from '../evm';
import { createI18n } from '../i18n';
import { mergeLocales, shellLocales } from '../locales';
import type { Account, Wallet } from '../wallet';
import type { MenuWallet, MenuWalletCoin } from '../wallet/menu-wallet';
import type { ShellAsset } from './asset-list';

const NQ = 'NQ07 0000 0000 0000 0000 0000 0000 0000 0000';
const BTC_A = 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh';
const BTC_B = 'bc1q9vza2e8x572nk7a6x7s4d6f8g2h3j4k5l6m7n8';
const EVM_A = '0x71C7656EC7ab88b098defB751B7401B5f6d89A2f';
const ICON = (label: string) =>
  `data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 data-l=%22${label}%22/%3E`;
const settle = (ms = 25) => new Promise((r) => setTimeout(r, ms));

const KEYS = ['window', 'document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'Event'] as const;
let saved: Record<string, unknown> = {};
let win: Window;

beforeEach(() => {
  win = new Window();
  saved = {};
  for (const k of KEYS) {
    saved[k] = (globalThis as Record<string, unknown>)[k];
    (globalThis as Record<string, unknown>)[k] = (win as unknown as Record<string, unknown>)[k] ?? saved[k];
  }
});
afterEach(() => {
  for (const k of KEYS) (globalThis as Record<string, unknown>)[k] = saved[k];
});

function nimWallet(account: Account | null, mode: Wallet['mode'] = 'hub'): Wallet {
  const listeners = new Set<(a: Account | null) => void>();
  const w = {
    mode,
    account,
    connect: async () => null,
    signAndSend: async () => ({ txHash: '' }),
    pay: async () => ({ txHash: 'x' }),
    signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
    onAccountChange(cb: (a: Account | null) => void) {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    disconnect() {
      w.account = null;
      for (const cb of listeners) cb(null);
    },
    set(next: Account | null) {
      w.account = next;
      for (const cb of listeners) cb(next);
    },
  };
  return w as unknown as Wallet;
}

interface FakeMenuWallet extends MenuWallet {
  setAccount(next: { address: string } | null): void;
  unsubs: number;
  listenerCount(): number;
  connectCalls: number;
  disconnectCalls: number;
  balanceCalls: number;
}

function fakeMenuWallet(opts: {
  id: string;
  name?: string;
  icon?: string;
  coins?: readonly MenuWalletCoin[];
  ready?: boolean;
  appLink?: string;
  account?: { address: string } | null;
  connectImpl?: (self: FakeMenuWallet) => Promise<unknown>;
  withAssets?: boolean;
  balanceImpl?: (address: string) => Promise<bigint | number | null>;
}): FakeMenuWallet {
  let account: { address: string } | null = opts.account ?? null;
  const listeners = new Set<() => void>();
  const self: FakeMenuWallet = {
    id: opts.id,
    name: opts.name ?? opts.id,
    icon: opts.icon ?? ICON(opts.id),
    coins: opts.coins ?? ['btc'],
    ready: opts.ready ?? true,
    ...(opts.appLink !== undefined ? { appLink: opts.appLink } : {}),
    unsubs: 0,
    connectCalls: 0,
    disconnectCalls: 0,
    balanceCalls: 0,
    get account() { return account; },
    listenerCount: () => listeners.size,
    setAccount(next) {
      account = next;
      for (const cb of Array.from(listeners)) cb();
    },
    connect() {
      self.connectCalls += 1;
      if (opts.connectImpl) return opts.connectImpl(self);
      self.setAccount({ address: BTC_A });
      return Promise.resolve(account);
    },
    disconnect() {
      self.disconnectCalls += 1;
      self.setAccount(null);
    },
    onChange(cb) {
      listeners.add(cb);
      return () => {
        if (listeners.delete(cb)) self.unsubs += 1;
      };
    },
    ...(opts.withAssets ? {
      assets(): readonly ShellAsset[] {
        const addr = account?.address ?? '';
        return [{
          ticker: 'BTC',
          name: 'Bitcoin',
          network: 'Bitcoin',
          decimals: 8,
          address: addr,
          balance: () => {
            self.balanceCalls += 1;
            return opts.balanceImpl ? opts.balanceImpl(addr) : Promise.resolve(4_285_000n);
          },
        }];
      },
    } : {}),
  };
  return self;
}

function mount(opts: Partial<CornerControlOptions> = {}, nimAcct: Account | null = null, mode: Wallet['mode'] = 'hub') {
  const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: 'en' });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const wallet = nimWallet(nimAcct, mode);
  const handle = mountMiniWallet(host, { wallet, i18n, balance: false, reportBug: false, ...opts });
  const q = (sel: string) => host.querySelector(sel) as HTMLElement | null;
  const all = (sel: string) => Array.from(host.querySelectorAll(sel)) as HTMLElement[];
  return { host, handle, wallet, i18n, q, all };
}

function announceEvm(p: Eip1193Provider, rdns = METAMASK_RDNS, name = 'MetaMask'): void {
  win.dispatchEvent(new win.CustomEvent('eip6963:announceProvider', {
    detail: { info: { rdns, name, icon: ICON('mm') }, provider: p },
  }) as never);
}

describe('menu wallets: rows before and after connecting', () => {
  test('works with wallets alone (no evm): Other wallets signed out, Add a wallet once any connects, max 4 logos', async () => {
    const ws = ['xverse', 'unisat', 'leather', 'okx', 'magic'].map((id) => fakeMenuWallet({ id }));
    const { q, all, handle } = mount({ wallets: ws });
    handle.open();

    // Signed out of all wallets: "Other wallets" and at most 4 logos.
    expect(q('.nq-cc-wl-add-label')?.textContent).toBe('Other wallets');
    expect(all('.nq-cc-wl-stack img')).toHaveLength(4);
    expect(all('.nq-cc-wl-on')).toHaveLength(0);

    // Connect Xverse from the Add view.
    q('.nq-cc-wl-add')!.click();
    expect(handle.el.classList.contains('nq-cc-show-wallets')).toBe(true);
    expect(document.activeElement).toBe(q('.nq-cc-view-wallets .nq-cc-back'));
    q('[data-wallet-id="xverse"]')!.click();
    await settle();

    // Returned to main view with focus on the new wallet's row.
    expect(handle.el.classList.contains('nq-cc-show-wallets')).toBe(false);
    const onRows = all('.nq-cc-wl-on');
    expect(onRows).toHaveLength(1);
    expect(document.activeElement).toBe(onRows[0]!);
    expect(onRows[0]!.querySelector('.nq-cc-evm-name')?.textContent).toBe('xverse');
    expect(onRows[0]!.querySelector('.nq-cc-evm-addr')?.textContent).toBe('bc1qxy…0wlh');
    expect(q('.nq-cc-wl-add-label')?.textContent).toBe('Add a wallet');
  });

  test('Nimiq connected flips the Add row label to "Add a wallet"', () => {
    const xverse = fakeMenuWallet({ id: 'xverse', name: 'Xverse' });
    const { q, handle } = mount({ wallets: [xverse] }, { address: NQ, label: 'Main' });
    handle.open();
    expect(q('.nq-cc-wl-add-label')?.textContent).toBe('Add a wallet');
  });

  test('two wallets connected at once (EVM + MenuWallet), EVM listed first', async () => {
    const p: Eip1193Provider = {
      async request({ method }) {
        if (method === 'eth_requestAccounts') return [EVM_A];
        if (method === 'eth_accounts') return [EVM_A];
        if (method === 'eth_chainId') return '0x89';
        if (method === 'eth_call') return `0x${(245_500_000n).toString(16).padStart(64, '0')}`;
        throw new Error(method);
      },
      on() {},
      removeListener() {},
    };
    const evm = createEvmWallet({ win: win as unknown as globalThis.Window, planned: [] });
    announceEvm(p);
    const xverse = fakeMenuWallet({
      id: 'xverse',
      name: 'Xverse',
      account: { address: BTC_A },
      withAssets: true,
    });
    const unisat = fakeMenuWallet({ id: 'unisat', name: 'UniSat' });

    const { q, all, handle } = mount({ evm, wallets: [xverse, unisat] });
    await settle();
    handle.open();

    const rows = all('.nq-cc-wl-on');
    expect(rows.map((r) => r.querySelector('.nq-cc-evm-name')?.textContent)).toEqual(['MetaMask', 'Xverse']);
    expect(rows[0]!.querySelector('.nq-cc-evm-addr')?.textContent).toBe('0x71C7…9A2f');
    expect(rows[1]!.querySelector('.nq-cc-evm-addr')?.textContent).toBe('bc1qxy…0wlh');
    expect(q('.nq-cc-wl-add-label')?.textContent).toBe('Add a wallet');
    expect(all('.nq-cc-wl-stack img')).toHaveLength(1);
    expect(all('.nq-cc-wl-stack img')[0]!.getAttribute('src')).toBe(ICON('unisat'));
  });
});

describe('connect behaviour', () => {
  test('cancel (code 4001) shows quiet Cancelled; failure shows danger Could not connect', async () => {
    const cancelW = fakeMenuWallet({
      id: 'cancel',
      name: 'Xverse',
      connectImpl: () => Promise.reject(Object.assign(new Error('rejected'), { code: 4001 })),
    });
    const failW = fakeMenuWallet({
      id: 'fail',
      name: 'UniSat',
      connectImpl: () => Promise.reject(new Error('boom')),
    });
    const { q, handle } = mount({ wallets: [cancelW, failW] });
    handle.open();
    q('.nq-cc-wl-add')!.click();

    q('[data-wallet-id="cancel"]')!.click();
    await settle();
    const cancelSub = q('[data-wallet-id="cancel"] .nq-cc-evm-sub')!;
    expect(cancelSub.textContent).toBe('Cancelled');
    expect(cancelSub.hasAttribute('data-error')).toBe(false);

    q('[data-wallet-id="fail"]')!.click();
    await settle();
    const failSub = q('[data-wallet-id="fail"] .nq-cc-evm-sub')!;
    expect(failSub.textContent).toBe('Could not connect');
    expect(failSub.hasAttribute('data-error')).toBe(true);
  });

  test('one connect at a time across ALL wallets, and connect() runs synchronously in the tap', async () => {
    const events: string[] = [];
    let resolveFirst!: () => void;
    const first = fakeMenuWallet({
      id: 'xverse',
      name: 'Xverse',
      connectImpl: (self) => {
        events.push('xverse-connect-called');
        return new Promise((resolve) => {
          resolveFirst = () => {
            self.setAccount({ address: BTC_A });
            resolve(self.account);
          };
        });
      },
    });
    const second = fakeMenuWallet({
      id: 'unisat',
      name: 'UniSat',
      connectImpl: () => {
        events.push('unisat-connect-called');
        return Promise.resolve(null);
      },
    });
    const { q, handle } = mount({ wallets: [first, second] });
    handle.open();
    q('.nq-cc-wl-add')!.click();

    const btn1 = q('[data-wallet-id="xverse"]') as HTMLButtonElement;
    btn1.click();
    // Synchronous: already called before any microtask or await!
    events.push('after-click-sync');
    expect(events).toEqual(['xverse-connect-called', 'after-click-sync']);
    const live1 = q('[data-wallet-id="xverse"]') as HTMLButtonElement;
    const live2 = q('[data-wallet-id="unisat"]') as HTMLButtonElement;
    expect(live1.disabled).toBe(true);
    expect(live2.disabled).toBe(true);
    expect(live1.querySelector('.nq-cc-evm-sub')?.textContent).toBe('Connecting');

    // Second tap while busy is ignored.
    live2.click();
    expect(second.connectCalls).toBe(0);

    resolveFirst();
    await settle();
    expect(handle.el.classList.contains('nq-cc-show-wallets')).toBe(false);
    expect(q('.nq-cc-wl-on')?.querySelector('.nq-cc-evm-name')?.textContent).toBe('Xverse');
  });

  test('an answer arriving after close does not reopen the menu or steal focus', async () => {
    let resolveConnect!: () => void;
    const xverse = fakeMenuWallet({
      id: 'xverse',
      name: 'Xverse',
      connectImpl: (self) => new Promise((resolve) => {
        resolveConnect = () => {
          self.setAccount({ address: BTC_A });
          resolve(self.account);
        };
      }),
    });
    const otherBtn = document.createElement('button');
    document.body.appendChild(otherBtn);
    const { q, handle } = mount({ wallets: [xverse] });
    handle.open();
    q('.nq-cc-wl-add')!.click();
    q('[data-wallet-id="xverse"]')!.click();

    handle.close();
    otherBtn.focus();
    expect(q('.nq-cc-menu')!.hidden).toBe(true);

    resolveConnect();
    await settle();
    expect(q('.nq-cc-menu')!.hidden).toBe(true);
    expect(document.activeElement).toBe(otherBtn);
  });

  test('destroy unsubscribes every onChange and ignores late answers', async () => {
    let resolveConnect!: () => void;
    const xverse = fakeMenuWallet({
      id: 'xverse',
      name: 'Xverse',
      connectImpl: (self) => new Promise((resolve) => {
        resolveConnect = () => {
          self.setAccount({ address: BTC_A });
          resolve(self.account);
        };
      }),
    });
    const { q, handle } = mount({ wallets: [xverse] });
    expect(xverse.listenerCount()).toBe(1);
    handle.open();
    q('.nq-cc-wl-add')!.click();
    q('[data-wallet-id="xverse"]')!.click();

    handle.destroy();
    expect(xverse.unsubs).toBe(1);
    expect(xverse.listenerCount()).toBe(0);

    resolveConnect();
    await settle();
    expect(q('.nq-cc-menu')).toBeNull();
  });
});

describe('not-ready MenuWallet and appLink validation', () => {
  test('on desktop shows "Install {name}, then reload"', () => {
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: 'en' });
    const parent = document.createElement('div');
    const went: string[] = [];
    const xverse = fakeMenuWallet({ id: 'xverse', name: 'Xverse', ready: false, appLink: 'https://xverse.app/open' });
    mountEvmSection(parent, {
      wallets: [xverse],
      i18n,
      glyph: '<svg></svg>',
      isMobile: () => false,
      navigate: (url) => went.push(url),
    });
    (parent.querySelector('[data-wallet-id="xverse"]') as HTMLElement).click();
    expect(went).toEqual([]);
    expect(parent.querySelector('[data-wallet-id="xverse"] .nq-cc-evm-sub')?.textContent)
      .toBe('Install Xverse, then reload');
    expect(xverse.connectCalls).toBe(0);
  });

  test('on phone navigates to https appLink; without one shows "Open this page in the {name} app"', () => {
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: 'en' });
    const parent = document.createElement('div');
    const went: string[] = [];
    const withLink = fakeMenuWallet({ id: 'a', name: 'Xverse', ready: false, appLink: 'https://xverse.app/open' });
    const noLink = fakeMenuWallet({ id: 'b', name: 'UniSat', ready: false });
    mountEvmSection(parent, {
      wallets: [withLink, noLink],
      i18n,
      glyph: '<svg></svg>',
      isMobile: () => true,
      navigate: (url) => went.push(url),
    });
    (parent.querySelector('[data-wallet-id="a"]') as HTMLElement).click();
    expect(went).toEqual(['https://xverse.app/open']);

    (parent.querySelector('[data-wallet-id="b"]') as HTMLElement).click();
    expect(went).toEqual(['https://xverse.app/open']);
    expect(parent.querySelector('[data-wallet-id="b"] .nq-cc-evm-sub')?.textContent)
      .toBe('Open this page in the UniSat app');
  });

  test('on phone refuses non-https appLinks', () => {
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: 'en' });
    for (const bad of ['javascript:alert(1)', 'http://evil.example', 'xverse://open', 'data:text/html,hi']) {
      const parent = document.createElement('div');
      const went: string[] = [];
      const w = fakeMenuWallet({ id: 'bad', name: 'BadWallet', ready: false, appLink: bad });
      mountEvmSection(parent, {
        wallets: [w],
        i18n,
        glyph: '<svg></svg>',
        isMobile: () => true,
        navigate: (url) => went.push(url),
      });
      (parent.querySelector('[data-wallet-id="bad"]') as HTMLElement).click();
      expect(went).toEqual([]);
      expect(parent.querySelector('[data-wallet-id="bad"] .nq-cc-evm-sub')?.textContent)
        .toBe('Open this page in the BadWallet app');
    }
  });
});

describe('single wallet view', () => {
  test('never reads balance at mount; reads when view opens; without assets() shows coin marks and names with no numbers', async () => {
    const withBal = fakeMenuWallet({
      id: 'xverse',
      name: 'Xverse',
      account: { address: BTC_A },
      withAssets: true,
    });
    const noBal = fakeMenuWallet({
      id: 'leather',
      name: 'Leather',
      coins: ['btc'],
      account: { address: BTC_B },
      withAssets: false,
    });
    const { q, all, handle } = mount({ wallets: [withBal, noBal] });
    await settle();
    expect(withBal.balanceCalls).toBe(0);

    handle.open();
    expect(withBal.balanceCalls).toBe(0);

    q('[data-wallet-key="w:xverse"]')!.click();
    await settle();
    expect(withBal.balanceCalls).toBe(1);
    expect(q('.nq-cc-view-wallet .nq-cc-view-title')?.textContent).toBe('Xverse');
    expect(q('.nq-cc-wl-big')?.textContent).toBe('bc1qxy…0wlh');
    expect(q('.nq-cc-wl-big')?.getAttribute('title')).toBe(BTC_A);
    expect(q('.nq-cc-evm-assets .nq-al-units')?.textContent).toBe('0.04285');

    // Back to main returns focus to opener.
    q('.nq-cc-view-wallet .nq-cc-back')!.click();
    expect(document.activeElement).toBe(q('[data-wallet-key="w:xverse"]'));

    // Open wallet without assets(): coin marks and names, no numbers or dash.
    q('[data-wallet-key="w:leather"]')!.click();
    expect(q('.nq-cc-evm-assets .nq-cc-evm-name')?.textContent).toBe('BTC');
    expect(q('.nq-cc-evm-assets .nq-cc-evm-sub')?.textContent).toBe('Bitcoin');
    expect(all('.nq-cc-evm-assets .nq-al-amt')).toHaveLength(0);
    expect(all('.nq-cc-evm-assets svg')).toHaveLength(1);
  });

  test('disconnect returns to main view with focus on the Add row', () => {
    const xverse = fakeMenuWallet({ id: 'xverse', name: 'Xverse', account: { address: BTC_A } });
    const { q, handle } = mount({ wallets: [xverse] });
    handle.open();
    q('[data-wallet-key="w:xverse"]')!.click();
    q('.nq-cc-evm-disconnect')!.click();
    expect(xverse.disconnectCalls).toBe(1);
    expect(handle.el.classList.contains('nq-cc-show-wallet')).toBe(false);
    expect(document.activeElement).toBe(q('.nq-cc-wl-add'));
  });

  test('account change while view is open never shows old address or balance; no account returns to main view', async () => {
    let resolveOld!: (v: bigint) => void;
    const xverse = fakeMenuWallet({
      id: 'xverse',
      name: 'Xverse',
      account: { address: BTC_A },
      withAssets: true,
      balanceImpl: (addr) => {
        if (addr === BTC_A) return new Promise<bigint>((r) => { resolveOld = r; });
        return Promise.resolve(99_000_000n);
      },
    });
    const { q, handle } = mount({ wallets: [xverse] });
    handle.open();
    q('[data-wallet-key="w:xverse"]')!.click();
    expect(q('.nq-cc-wl-big')?.textContent).toBe('bc1qxy…0wlh');

    // Switch account while old balance read is still in flight.
    xverse.setAccount({ address: BTC_B });
    await settle();
    expect(q('.nq-cc-wl-big')?.textContent).toBe('bc1q9v…m7n8');
    expect(q('.nq-cc-evm-assets .nq-al-units')?.textContent).toBe('0.99');

    // Late answer from old address must NOT overwrite new balance!
    resolveOld(123_456_789n);
    await settle();
    expect(q('.nq-cc-evm-assets .nq-al-units')?.textContent).toBe('0.99');

    // Account gone -> returns to main view.
    xverse.setAccount(null);
    expect(handle.el.classList.contains('nq-cc-show-wallet')).toBe(false);
    expect(q('.nq-cc-wl-big')?.textContent).toBe('');
  });

  test('opening receive from wallet view hides wallet view; Back from receive returns to main view', async () => {
    const xverse = fakeMenuWallet({
      id: 'xverse',
      name: 'Xverse',
      account: { address: BTC_A },
      withAssets: true,
    });
    const { q, handle } = mount({ wallets: [xverse] });
    handle.open();
    q('[data-wallet-key="w:xverse"]')!.click();
    await settle();
    q('.nq-cc-evm-assets .nq-al-row')!.click();
    expect(handle.el.classList.contains('nq-cc-show-wallet')).toBe(false);
    expect(handle.el.classList.contains('nq-cc-show-receive')).toBe(true);
    expect(q('.nq-cc-address')?.textContent).toBe(BTC_A);

    q('.nq-cc-view-receive .nq-cc-back')!.click();
    expect(handle.el.classList.contains('nq-cc-show-receive')).toBe(false);
    expect(handle.el.classList.contains('nq-cc-show-wallet')).toBe(false);
  });
});

describe('safety and gating', () => {
  test('a slow balance for an old asset address never lands on the new one, and a change inside a read does not loop', async () => {
    let addr = BTC_A;
    let fire = () => {};
    let reads = 0;
    let answerOld!: (n: bigint) => void;
    const w: MenuWallet = {
      id: 'x', name: 'X', icon: ICON('x'), coins: ['btc'], ready: true, account: { address: BTC_A },
      connect: async () => null, disconnect() {}, onChange: (cb) => { fire = cb; return () => {}; },
      assets: () => {
        const at = addr;
        return [{
          ticker: 'BTC', network: 'Bitcoin', decimals: 8, address: at,
          balance: () => {
            reads += 1;
            if (reads > 50) throw new Error('loop');
            if (at === BTC_A) return new Promise<bigint>((ok) => { answerOld = ok; });
            return Promise.resolve(200_000_000n).then((n) => { fire(); return n; });
          },
        }];
      },
    };
    const { q, handle } = mount({ wallets: [w] });
    handle.open();
    q('[data-wallet-key="w:x"]')!.click();
    await settle();
    addr = BTC_B;
    fire();
    await settle();
    answerOld(100_000_000n);
    await settle();
    expect(q('.nq-al-units')?.textContent).toStartWith('2');
    expect(reads).toBeLessThan(10);
  });

  test('a late success after leaving and coming back does not move the view', async () => {
    let done!: () => void;
    const a = fakeMenuWallet({ id: 'a', connectImpl: () => new Promise<void>((ok) => { done = ok; }) });
    const b = fakeMenuWallet({ id: 'b' });
    const { q, handle } = mount({ wallets: [a, b] });
    handle.open();
    q('.nq-cc-wl-add')!.click();
    q('[data-wallet-id="a"]')!.click();
    a.setAccount({ address: BTC_A });
    q('.nq-cc-view-wallets .nq-cc-back')!.click();
    q('.nq-cc-wl-add')!.click();
    done();
    await settle();
    expect(handle.el.classList.contains('nq-cc-show-wallets')).toBe(true);
  });

  test('Back lands on a wallet row when nothing is left to add', () => {
    const a = fakeMenuWallet({ id: 'a', connectImpl: () => new Promise(() => {}) });
    const { q, handle } = mount({ wallets: [a] });
    handle.open();
    q('.nq-cc-wl-add')!.click();
    q('[data-wallet-id="a"]')!.click();
    a.setAccount({ address: BTC_A });
    q('.nq-cc-view-wallets .nq-cc-back')!.click();
    expect(document.activeElement).toBe(q('.nq-cc-wl-on'));
  });

  test('a Nimiq account change relabels the Add row', async () => {
    const a = fakeMenuWallet({ id: 'a' });
    const { q, wallet, handle } = mount({ wallets: [a] });
    handle.open();
    expect(q('.nq-cc-wl-add-label')?.textContent).toBe('Other wallets');
    (wallet as unknown as { set(x: Account | null): void }).set({ address: NQ, label: 'Me' } as Account);
    await settle();
    expect(q('.nq-cc-wl-add-label')?.textContent).toBe('Add a wallet');
  });

  test('a connect that never answers does not lock the other wallets', async () => {
    const never = () => new Promise<never>(() => {});
    const a = fakeMenuWallet({ id: 'a', connectImpl: never });
    const b = fakeMenuWallet({ id: 'b' });
    const { q, handle } = mount({ wallets: [a, b] });
    handle.open();
    q('.nq-cc-wl-add')!.click();
    q('[data-wallet-id="a"]')!.click();
    expect((q('[data-wallet-id="b"]') as HTMLButtonElement).disabled).toBe(true);
    q('.nq-cc-view-wallets .nq-cc-back')!.click();
    expect((q('[data-wallet-id="b"]') as HTMLButtonElement).disabled).toBe(false);

    // Closing the menu frees them too.
    q('.nq-cc-wl-add')!.click();
    q('[data-wallet-id="a"]')!.click();
    handle.close();
    expect((q('[data-wallet-id="b"]') as HTMLButtonElement).disabled).toBe(false);

    // So does the account arriving while connect() itself still hangs.
    handle.open();
    q('.nq-cc-wl-add')!.click();
    q('[data-wallet-id="a"]')!.click();
    a.setAccount({ address: BTC_A });
    expect((q('[data-wallet-id="b"]') as HTMLButtonElement).disabled).toBe(false);
  });

  test('a late failure from an abandoned connect does not touch the newer one', async () => {
    let failA!: (e: unknown) => void;
    const a = fakeMenuWallet({ id: 'a', connectImpl: () => new Promise((_, no) => { failA = no; }) });
    const b = fakeMenuWallet({ id: 'b', connectImpl: () => new Promise(() => {}) });
    const { q, handle } = mount({ wallets: [a, b] });
    handle.open();
    q('.nq-cc-wl-add')!.click();
    q('[data-wallet-id="a"]')!.click();
    q('.nq-cc-view-wallets .nq-cc-back')!.click();
    q('.nq-cc-wl-add')!.click();
    q('[data-wallet-id="b"]')!.click();
    failA(new Error('late'));
    await settle();
    expect(q('[data-wallet-id="a"] .nq-cc-evm-sub')?.textContent).toBe('');
    expect(q('[data-wallet-id="b"] .nq-cc-evm-sub')?.textContent).not.toBe('');
    expect((q('[data-wallet-id="a"]') as HTMLButtonElement).disabled).toBe(true);
  });

  test('an asset address that changes under the same account is the one Receive opens', async () => {
    let addr = BTC_A;
    let fire = () => {};
    const w: MenuWallet = {
      id: 'x', name: 'X', icon: ICON('x'), coins: ['btc'], ready: true, account: { address: BTC_A },
      connect: async () => null, disconnect() {}, onChange: (cb) => { fire = cb; return () => {}; },
      assets: () => [{ ticker: 'BTC', network: 'Bitcoin', decimals: 8, address: addr, balance: async () => 1n }],
    };
    const { q, handle } = mount({ wallets: [w] });
    handle.open();
    q('[data-wallet-key="w:x"]')!.click();
    await settle();
    addr = BTC_B;
    fire();
    q('.nq-cc-evm-assets .nq-al-row')!.click();
    expect(q('.nq-cc-address')?.textContent).toBe(BTC_B);
  });

  test('assets() or disconnect() throwing never leaves an old address on the main row', () => {
    let account: { address: string } | null = { address: BTC_A };
    let fire = () => {};
    const w: MenuWallet = {
      id: 'x', name: 'X', icon: ICON('x'), coins: ['btc'], ready: true,
      get account() { return account; },
      connect: async () => null, disconnect() { throw new Error('no'); },
      onChange: (cb) => { fire = cb; return () => {}; },
      assets: () => { throw new Error('no'); },
    };
    const { q, handle } = mount({ wallets: [w] });
    handle.open();
    q('[data-wallet-key="w:x"]')!.click();
    account = { address: BTC_B };
    fire();
    expect(q('.nq-cc-wl-on .nq-cc-evm-addr')?.title).toBe(BTC_B);
    expect(q('.nq-cc-wl-big')?.title).toBe(BTC_B);
    q('.nq-cc-evm-disconnect')!.click();
    expect(handle.el.classList.contains('nq-cc-show-wallet')).toBe(false);
  });

  test('a balance asked for after the account moved is never read for the old one', async () => {
    const x = fakeMenuWallet({ id: 'x', account: { address: BTC_A }, withAssets: true });
    let picked: ShellAsset | null = null;
    const host = document.createElement('div');
    const section = mountEvmSection(host, {
      wallets: [x], glyph: '<svg></svg>', onReceive: (a) => { picked = a; },
      i18n: createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: 'en' }),
    });
    section.openWallet('w:x');
    await settle();
    (host.querySelector('.nq-al-row') as HTMLElement).click();
    const calls = x.balanceCalls;
    x.setAccount({ address: BTC_B });
    await settle();
    const after = x.balanceCalls;
    expect(after).toBeGreaterThan(calls);
    expect(await picked!.balance()).toBeNull();
    expect(x.balanceCalls).toBe(after);
    section.destroy();
  });

  test('EVM connect() runs inside the tap', () => {
    const evm = createEvmWallet();
    let calls = 0;
    announceEvm({ request: async () => [] } as unknown as Eip1193Provider);
    evm.connect = () => { calls += 1; return new Promise(() => {}); };
    const { q, handle } = mount({ evm });
    handle.open();
    q('.nq-cc-wl-add')!.click();
    q(`[data-connector="${METAMASK_RDNS}"]`)!.click();
    expect(calls).toBe(1);
    evm.destroy();
  });

  test("another wallet's change leaves an open Receive alone; its own closes it", async () => {
    const a = fakeMenuWallet({ id: 'a', account: { address: BTC_A }, withAssets: true });
    const b = fakeMenuWallet({ id: 'b' });
    const { q, handle } = mount({ wallets: [a, b] });
    handle.open();
    q('[data-wallet-key="w:a"]')!.click();
    await settle();
    q('.nq-cc-evm-assets .nq-al-row')!.click();
    b.setAccount({ address: BTC_B });
    expect(handle.el.classList.contains('nq-cc-show-receive')).toBe(true);
    a.setAccount(null);
    expect(handle.el.classList.contains('nq-cc-show-receive')).toBe(false);
  });

  test('closing the menu leaves every wallet view', () => {
    const a = fakeMenuWallet({ id: 'a', account: { address: BTC_A } });
    const b = fakeMenuWallet({ id: 'b' });
    const { q, handle } = mount({ wallets: [a, b] });
    handle.open();
    q('.nq-cc-wl-add')!.click();
    handle.close();
    expect(handle.el.classList.contains('nq-cc-show-wallets')).toBe(false);
    handle.open();
    q('[data-wallet-key="w:a"]')!.click();
    handle.close();
    expect(handle.el.classList.contains('nq-cc-show-wallet')).toBe(false);
  });

  test('hostile name in the Add list is text, and a broken logo falls back to the glyph', () => {
    const name = '<img src=x onerror=alert(1)>';
    const a = fakeMenuWallet({ id: 'a', name });
    const { q, all, handle } = mount({ wallets: [a] });
    handle.open();
    expect(q('[data-wallet-id="a"] .nq-cc-evm-name')?.textContent).toBe(name);
    expect(all('[data-wallet-id="a"] img')).toHaveLength(1);
    q('[data-wallet-id="a"] img')!.dispatchEvent(new win.Event('error') as never);
    expect(q('[data-wallet-id="a"] .nq-cc-evm-mark img')).toBeNull();
    expect(q('[data-wallet-id="a"] .nq-cc-evm-mark svg')).not.toBeNull();
  });

  test('an asset without an address receives on its own wallet, never on the Nimiq address', async () => {
    const xverse: MenuWallet = {
      id: 'xverse', name: 'Xverse', icon: ICON('x'), coins: ['btc'], ready: true,
      account: { address: BTC_A },
      connect: async () => null, disconnect() {}, onChange: () => () => {},
      assets: () => [{ ticker: 'BTC', network: 'Bitcoin', decimals: 8, balance: async () => 1n }],
    };
    const { q, handle } = mount({ wallets: [xverse] }, { address: NQ, label: 'Me' } as Account);
    handle.open();
    q('[data-wallet-key="w:xverse"]')!.click();
    await settle();
    q('.nq-cc-evm-assets .nq-al-row')!.click();
    expect(q('.nq-cc-address')?.textContent).toBe(BTC_A);
  });

  test('the MetaMask install row carries the MetaMask logo', () => {
    const evm = createEvmWallet();
    const { q } = mount({ evm });
    expect(q('[data-connector="install"] img')?.getAttribute('src')).toStartWith('data:image/svg+xml');
    evm.destroy();
  });

  test('hostile names are shown as plain text, never parsed as HTML', () => {
    const hostile = '<img src=x onerror="window.__xss=1"><b>Evil</b>';
    const w = fakeMenuWallet({ id: 'x', name: hostile, account: { address: BTC_A } });
    const { q, handle } = mount({ wallets: [w] });
    handle.open();
    expect(q('.nq-cc-wl-on .nq-cc-evm-name')?.textContent).toBe(hostile);
    expect(q('.nq-cc-wl-on .nq-cc-evm-name b')).toBeNull();
    expect(q('.nq-cc-wl-on .nq-cc-evm-name img')).toBeNull();

    q('[data-wallet-key="w:x"]')!.click();
    expect(q('.nq-cc-view-wallet .nq-cc-view-title')?.textContent).toBe(hostile);
    expect(q('.nq-cc-view-wallet .nq-cc-view-title img')).toBeNull();
  });

  test('renders nothing in identity mode and inside Nimiq Pay', () => {
    const w = fakeMenuWallet({ id: 'xverse', name: 'Xverse', account: { address: BTC_A } });
    const idMount = mount({ wallets: [w], identity: true }, { address: NQ, label: 'Me' });
    expect(idMount.q('.nq-cc-evm')).toBeNull();
    expect(idMount.q('.nq-cc-view-wallets')).toBeNull();
    expect(idMount.q('.nq-cc-view-wallet')).toBeNull();

    const payMount = mount({ wallets: [w] }, { address: NQ, label: 'Me' }, 'miniapp');
    expect(payMount.q('.nq-cc-evm')).toBeNull();
    expect(payMount.q('.nq-cc-view-wallets')).toBeNull();
    expect(payMount.q('.nq-cc-view-wallet')).toBeNull();
  });
});
