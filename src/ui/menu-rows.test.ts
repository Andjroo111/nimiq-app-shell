// The app's own rows in an ordinary wallet's menu (`menuRows`).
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

function fakeWallet(account: Account | null): FakeWallet {
  const listeners: Array<(a: Account | null) => void> = [];
  const w = {
    mode: 'hub',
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

function mount(account: Account | null, opts: Partial<CornerControlOptions> = {}) {
  const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: 'en' });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const wallet = fakeWallet(account);
  const handle = mountMiniWallet(host, { wallet, i18n, reportBug: false, ...opts });
  return { host, handle, wallet, i18n };
}

const account = { address: NQ, label: 'Main' };
const rowsOf = (host: HTMLElement) => [...host.querySelectorAll('.nq-cc-app-row')] as HTMLElement[];

describe('menuRows', () => {
  test('stand above Switch account, in order; a tap calls onSelect, then closes the menu', () => {
    const seen: string[] = [];
    const { host, handle } = mount(account, {
      menuRows: [
        { label: 'Play <b>free</b>', icon: '<svg class="mine"></svg>', onSelect: () => seen.push(`free ${menu.hidden}`) },
        { label: 'Rules', onSelect: () => seen.push('rules') },
      ],
    });
    const menu = host.querySelector('.nq-cc-menu') as HTMLElement;
    handle.open();
    const [free, rules] = rowsOf(host);
    expect(free!.textContent).toBe('Play <b>free</b>');
    expect(free!.querySelector('.nq-cc-cashlink-slot .mine')).not.toBeNull();
    expect(rules!.querySelector('.nq-cc-cashlink-slot')!.childElementCount).toBe(0);
    expect(free!.previousElementSibling!.className).toContain('nq-cc-divider');
    expect(free!.nextElementSibling).toBe(rules!);
    expect(rules!.nextElementSibling!.textContent).toBe('Switch account');
    free!.click();
    expect(seen).toEqual(['free false']);
    expect(menu.hidden).toBe(true);
  });

  test('only show while connected, in Nimiq Pay too, and their divider with them', () => {
    const { host } = mount(null, { switchAccount: false, menuRows: [{ label: 'Play free', onSelect() {} }] });
    const [row] = rowsOf(host);
    for (const el of [row!, row!.previousElementSibling!]) {
      expect(el.classList.contains('nq-cc-when-connected')).toBe(true);
      expect(el.classList.contains('nq-cc-when-hub')).toBe(false);
    }
  });

  test('a row that throws still closes the menu', () => {
    const { host, handle } = mount(account, { menuRows: [{ label: 'Broken', onSelect() { throw new Error('app'); } }] });
    handle.open();
    try { rowsOf(host)[0]!.click(); } catch { /* the app's own error */ }
    expect((host.querySelector('.nq-cc-menu') as HTMLElement).hidden).toBe(true);
  });

  test('no option, an empty list and identity mode add nothing', () => {
    const menu = (opts: Partial<CornerControlOptions>) => mount(account, opts).host.querySelector('.nq-cc-menu')!.innerHTML.replace(/nq-flag-\d+/g, 'nq-flag');
    expect(menu({ menuRows: [] })).toBe(menu({}));
    expect(rowsOf(mount(account, { identity: true, menuRows: [{ label: 'x', onSelect() {} }] }).host)).toEqual([]);
  });
});
