// Icon strip, Language sub-view, and More sub-view in the mini wallet menu.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { mountMiniWallet, type CornerControlOptions } from './corner-control';
import { createI18n } from '../i18n';
import { mergeLocales, shellLocales } from '../locales';
import type { Account, Wallet } from '../wallet';

const NQ = 'NQ07 0000 0000 0000 0000 0000 0000 0000 0000';
const KEYS = ['window', 'document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'Event'] as const;
let saved: Record<string, unknown> = {};
let realFetch: typeof fetch;

beforeEach(() => {
  const w = new Window();
  saved = {};
  for (const k of KEYS) {
    saved[k] = (globalThis as Record<string, unknown>)[k];
    (globalThis as Record<string, unknown>)[k] = (w as unknown as Record<string, unknown>)[k] ?? saved[k];
  }
  realFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    return { ok: true, status: 200, json: async () => ({ result: { data: null } }) } as Response;
  }) as unknown as typeof fetch;
});
afterEach(() => {
  for (const k of KEYS) (globalThis as Record<string, unknown>)[k] = saved[k];
  globalThis.fetch = realFetch;
});

interface FakeWallet extends Wallet {
  set(next: Account | null): void;
  disconnects: number;
}

function fakeWallet(account: Account | null, mode: Wallet['mode'] = 'hub'): FakeWallet {
  const listeners: Array<(a: Account | null) => void> = [];
  const w = {
    mode,
    account,
    disconnects: 0,
    connect: async () => null,
    signAndSend: async () => ({ txHash: '' }),
    pay: async () => ({ txHash: 'x' }),
    signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '' }),
    onAccountChange: (fn: (a: Account | null) => void) => {
      listeners.push(fn);
      return () => {};
    },
    disconnect: () => { w.disconnects += 1; },
    set(next: Account | null) {
      w.account = next;
      for (const fn of listeners) fn(next);
    },
  };
  return w as unknown as FakeWallet;
}

function mount(opts: Partial<CornerControlOptions> = {}, mode: Wallet['mode'] = 'hub', account: Account | null = { address: NQ, label: 'Main' }) {
  const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: 'en' });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const wallet = fakeWallet(account, mode);
  const handle = mountMiniWallet(host, { wallet, i18n, balance: false, ...opts });
  return { host, handle, wallet, i18n };
}

function mountLangOnly(opts: Partial<CornerControlOptions> = {}) {
  const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: 'en' });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const handle = mountMiniWallet(host, { i18n, reportBug: false, ...opts });
  return { host, handle, i18n };
}

const stripCells = (host: HTMLElement) => [...host.querySelectorAll('.nq-cc-strip > .nq-cc-cell')] as HTMLButtonElement[];

describe('menu icon strip', () => {
  test('renders cells in order: lang, dark, report, more', () => {
    let dark = false;
    const { host, handle } = mount({
      darkMode: { isDark: () => dark, onToggle: () => { dark = !dark; } },
      reportBug: () => {},
    });
    handle.open();
    const cells = stripCells(host);
    expect(cells.map((c) => c.className)).toEqual([
      'nq-cc-cell nq-cc-cell-lang',
      'nq-cc-cell nq-cc-cell-dark',
      'nq-cc-cell nq-cc-cell-report nq-cc-report',
      'nq-cc-cell nq-cc-cell-more',
    ]);
    expect(cells[0]!.getAttribute('aria-label')).toContain('Language');
    expect(cells[0]!.getAttribute('aria-label')).toContain('English');
    expect(cells[2]!.textContent).toBe('Report');
    expect(cells[2]!.getAttribute('aria-label')).toBe('Report a bug');
    expect(cells[3]!.textContent).toBe('More');
    expect(host.querySelector('.nq-cc-cell-more svg')!.getAttribute('viewBox')).toBe('0 0 13 12');
    expect(host.querySelector('.nq-cc-cell-dark svg')!.getAttribute('viewBox')).toBe('0 0 12 12');
    expect(host.querySelector('.nq-cc-view-main')!.lastElementChild!.classList.contains('nq-cc-net-footer')).toBe(true);
    expect(host.querySelector('.nq-cc-strip')!.nextElementSibling!.classList.contains('nq-cc-net-divider')).toBe(true);
  });

  test('dark cell follows a host that switches just after the tap (Vue, React)', async () => {
    let dark = false;
    const { host, handle } = mount({
      darkMode: { isDark: () => dark, onToggle: () => { queueMicrotask(() => { dark = !dark; }); } },
    });
    handle.open();
    const btn = host.querySelector('.nq-cc-cell-dark') as HTMLButtonElement;
    btn.click();
    await new Promise((done) => setTimeout(done, 5));
    expect(btn.textContent).toBe('Light');
    expect(btn.querySelector('svg.nq-cc-sun')).not.toBeNull();
  });

  for (const [when, run] of [['during', (f: () => void) => f()], ['just after', queueMicrotask]] as const) {
    test(`a menu removed ${when} its own dark tap does not ask the host again`, async () => {
      let reads = 0;
      const { host, handle } = mount({
        darkMode: { isDark: () => { reads += 1; return false; }, onToggle: () => { reads = 0; run(() => { handle.destroy(); reads = 0; }); } },
      });
      handle.open();
      (host.querySelector('.nq-cc-cell-dark') as HTMLButtonElement).click();
      await new Promise((done) => setTimeout(done, 5));
      expect(reads).toBe(0);
    });
  }

  test('dark cell only renders with darkMode option, toggles without closing, and names what a tap does on tap, open and language change', () => {
    const plain = mount({ reportBug: false });
    expect(plain.host.querySelector('.nq-cc-cell-dark')).toBeNull();

    let dark = false;
    let toggles = 0;
    const { host, handle, i18n } = mount({
      reportBug: () => {},
      darkMode: {
        isDark: () => dark,
        onToggle: () => { toggles += 1; dark = !dark; },
      },
    });
    const menu = host.querySelector('.nq-cc-menu') as HTMLElement;
    const btn = host.querySelector('.nq-cc-cell-dark') as HTMLButtonElement;
    const sun = () => btn.querySelector('svg.nq-cc-sun') !== null;
    const moon = () => btn.querySelector('svg')!.getAttribute('viewBox') === '0 0 12 12';
    expect(btn.hasAttribute('aria-checked')).toBe(false);
    expect(btn.hasAttribute('role')).toBe(false);
    expect(btn.getAttribute('aria-label')).toBe('Dark mode');
    expect(moon()).toBe(true);
    expect(btn.textContent).toBe('Dark');
    expect(sun()).toBe(false);

    handle.open();
    btn.click();
    expect(toggles).toBe(1);
    expect(btn.textContent).toBe('Light');
    expect(sun()).toBe(true);
    expect(btn.querySelectorAll('svg').length).toBe(1);
    expect(btn.getAttribute('aria-label')).toBe('Light mode');
    const report = host.querySelector('.nq-cc-cell-report')!;
    expect(getComputedStyle(btn).color).toBe(getComputedStyle(report).color);
    for (const part of btn.querySelectorAll('svg [fill], svg [stroke]')) {
      expect(part.getAttribute('fill')).toBe('currentColor');
      expect(part.getAttribute('stroke') ?? 'currentColor').toBe('currentColor');
    }
    expect(menu.hidden).toBe(false);

    i18n.setLanguage('de');
    expect(btn.textContent).toBe('Hell');
    expect(btn.getAttribute('aria-label')).toBe('Hellmodus');
    i18n.setLanguage('en');
    expect(btn.textContent).toBe('Light');

    // External state change is picked up on next open.
    dark = false;
    handle.close();
    handle.open();
    expect(btn.textContent).toBe('Dark');
    expect(sun()).toBe(false);
    expect(moon()).toBe(true);
  });

  test('More cell hides when empty and returns after connecting', () => {
    const { host, handle, wallet } = mount({ reportBug: false, rateApp: false }, 'hub', null);
    const more = host.querySelector('.nq-cc-cell-more') as HTMLButtonElement;
    expect(more.hidden).toBe(true);

    wallet.set({ address: NQ, label: 'Main' });
    expect(more.hidden).toBe(false);

    handle.open();
    expect(more.hidden).toBe(false);
    // Disconnect button is inside More and works.
    more.click();
    expect(handle.el.classList.contains('nq-cc-show-more')).toBe(true);
    (host.querySelector('.nq-cc-disconnect') as HTMLButtonElement).click();
    expect(wallet.disconnects).toBe(1);
    expect((host.querySelector('.nq-cc-menu') as HTMLElement).hidden).toBe(true);
  });

  test('both sub-views open with back focused, return focus to their cell on back, and reset on close', () => {
    const { host, handle } = mount({ reportBug: () => {} });
    const langCell = host.querySelector('.nq-cc-cell-lang') as HTMLButtonElement;
    const moreCell = host.querySelector('.nq-cc-cell-more') as HTMLButtonElement;
    const langBack = host.querySelector('.nq-cc-view-lang .nq-cc-back') as HTMLButtonElement;
    const moreBack = host.querySelector('.nq-cc-view-more .nq-cc-back') as HTMLButtonElement;

    handle.open();
    langCell.click();
    expect(handle.el.classList.contains('nq-cc-show-lang')).toBe(true);
    expect(langBack.hidden).toBe(false);
    expect(document.activeElement).toBe(langBack);
    langBack.click();
    expect(handle.el.classList.contains('nq-cc-show-lang')).toBe(false);
    expect(document.activeElement).toBe(langCell);

    moreCell.click();
    expect(handle.el.classList.contains('nq-cc-show-more')).toBe(true);
    expect(document.activeElement).toBe(moreBack);
    moreBack.click();
    expect(handle.el.classList.contains('nq-cc-show-more')).toBe(false);
    expect(document.activeElement).toBe(moreCell);

    langCell.click();
    handle.close();
    expect(handle.el.classList.contains('nq-cc-show-lang')).toBe(false);

    handle.open();
    moreCell.click();
    handle.close();
    expect(handle.el.classList.contains('nq-cc-show-more')).toBe(false);
  });

  test('language-only mode opens straight to the language view with back hidden', () => {
    const { host, handle } = mountLangOnly();
    handle.open();
    expect(handle.el.classList.contains('nq-cc-show-lang')).toBe(true);
    const langBack = host.querySelector('.nq-cc-view-lang .nq-cc-back') as HTMLButtonElement;
    expect(langBack.hidden).toBe(true);
    handle.close();
    expect(handle.el.classList.contains('nq-cc-show-lang')).toBe(false);
  });

  test('Nimiq Pay with Language as the only cell also opens straight to languages', () => {
    const { host, handle } = mount({ reportBug: false, rateApp: false }, 'miniapp');
    handle.open();
    expect(handle.el.classList.contains('nq-cc-show-lang')).toBe(true);
    const langBack = host.querySelector('.nq-cc-view-lang .nq-cc-back') as HTMLButtonElement;
    expect(langBack.hidden).toBe(true);
  });

  test('a Hub menu never opens on the languages: Connect stays on screen when Language is the only cell', () => {
    for (const extra of [{}, { identity: true as const }]) {
      const { host, handle } = mount({ reportBug: false, rateApp: false, ...extra }, 'hub', null);
      handle.open();
      expect((host.querySelector('.nq-cc-cell-more') as HTMLElement).hidden).toBe(true);
      expect(handle.el.classList.contains('nq-cc-show-lang')).toBe(false);
      expect(host.querySelector('.nq-cc-view-main .nq-cc-connect')).not.toBeNull();
    }
  });

  test('on testnet the main view stays, with its Testnet badge', () => {
    const { handle } = mount({ reportBug: false, rateApp: false, network: 'test' }, 'miniapp');
    handle.open();
    expect(handle.el.classList.contains('nq-cc-show-lang')).toBe(false);
  });

  test('Nimiq Pay: an account arriving while open brings the strip back when More has something', () => {
    const { host, handle, wallet } = mount({ reportBug: false, rateApp: false, menuRows: [{ label: 'Play', onSelect() {} }] }, 'miniapp', null);
    handle.open();
    expect(handle.el.classList.contains('nq-cc-show-lang')).toBe(true);
    wallet.set({ address: NQ, label: 'Main' });
    expect(handle.el.classList.contains('nq-cc-show-lang')).toBe(false);
    expect((host.querySelector('.nq-cc-cell-more') as HTMLElement).hidden).toBe(false);
  });

  test('Nimiq Pay: switching account keeps the languages open when they are all there is', () => {
    const { handle, wallet } = mount({ reportBug: false, rateApp: false }, 'miniapp');
    handle.open();
    wallet.set({ address: 'NQ20 1111 1111 1111 1111 1111 1111 1111 1111', label: 'Other' });
    expect(handle.el.classList.contains('nq-cc-show-lang')).toBe(true);
  });

  test('report handler runs and closes the menu', () => {
    let calls = 0;
    const { host, handle } = mount({ reportBug: () => { calls += 1; } });
    handle.open();
    (host.querySelector('.nq-cc-cell-report') as HTMLButtonElement).click();
    expect(calls).toBe(1);
    expect((host.querySelector('.nq-cc-menu') as HTMLElement).hidden).toBe(true);
  });
});
