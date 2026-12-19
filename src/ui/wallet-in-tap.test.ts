// The Hub's window has to open in the tap (Safari on an iPhone, 2026-12-19): the
// shell loads the Hub code before its own buttons can be tapped, and nothing waits
// between the click and the wallet call.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { mountMiniWallet, type CornerControlOptions } from './corner-control';
import { mountWalletPill } from './wallet-pill';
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
  calls: string[];
}

function fakeWallet(account: Account | null, mode: Wallet['mode']): FakeWallet {
  const listeners: Array<(a: Account | null) => void> = [];
  const w = {
    mode,
    account,
    disconnects: 0,
    calls: [] as string[],
    prepareSigning: async () => { w.calls.push('load'); },
    connect: async () => { w.calls.push('connect'); return null; },
    signAndSend: async () => ({ txHash: '' }),
    pay: async () => { w.calls.push('pay'); return { txHash: 'x' }; },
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

function mount(account: Account | null, opts: Partial<CornerControlOptions> = {}, mode: Wallet['mode'] = 'hub') {
  const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: 'en' });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const wallet = fakeWallet(account, mode);
  const handle = mountMiniWallet(host, { wallet, i18n, reportBug: false, ...opts });
  return { host, handle, wallet, i18n };
}

const account = { address: NQ, label: 'Main' };
const click = (host: HTMLElement, q: string) => (host.querySelector(q) as HTMLElement).click();

/** Both steps of the send sheet, up to its Send button. */
function fillSend(host: HTMLElement, recipient: string): void {
  const field = host.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement;
  field.value = recipient;
  field.dispatchEvent(new (globalThis as unknown as { Event: typeof Event }).Event('input', { bubbles: true }));
  const amount = host.querySelector('.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
  amount.value = '1';
  amount.dispatchEvent(new (globalThis as unknown as { Event: typeof Event }).Event('input', { bubbles: true }));
}

describe('the wallet opens inside the tap', () => {
  test('opening the menu loads the Hub code, and Connect calls the wallet in the click', () => {
    const { host, wallet } = mount(null);
    expect(wallet.calls).toEqual([]);
    click(host, '.nq-cc-face');
    expect(wallet.calls).toEqual(['load']);
    click(host, '.nq-cc-connect');
    expect(wallet.calls).toEqual(['load', 'connect']);
  });

  test('the send sheet loads it again, and Send calls the wallet in the click', () => {
    const { host, wallet } = mount(account);
    click(host, '.nq-cc-face');
    click(host, '.nq-cc-send');
    expect(wallet.calls).toEqual(['load', 'load']);
    fillSend(host, 'NQ12 ACQM 28QL U8T2 L9J1 GVN4 NJPL 1P3G ENVG');
    click(host, '.nq-cc-send-confirm');
    expect(wallet.calls).toEqual(['load', 'load', 'pay']);
  });

  test('Nimiq Pay has no window and loads nothing', () => {
    const { host, wallet } = mount(account, {}, 'miniapp');
    click(host, '.nq-cc-face');
    expect(wallet.calls).toEqual([]);
  });

  test('the pill loads it when it shows Connect, and connects in the click', () => {
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: 'en' });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const wallet = fakeWallet(null, 'hub');
    mountWalletPill(host, { wallet, i18n });
    expect(wallet.calls).toEqual(['load']);
    click(host, '.nq-connect');
    expect(wallet.calls).toEqual(['load', 'connect']);
  });
});
