// Send step one carries the wallet's whole frame on every site (2026-12-03):
// the contacts band is always there (host contacts, then built-in per-sender
// recents, then empty seats up to three), and a Hub wallet brings its own
// cashlink to the "Address unavailable?" footer.
//
// Every mount builds its OWN happy-dom Window: bun shares globals across test
// files, and localStorage is the state under test here.
import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { mountMiniWallet, type CornerControlOptions } from './corner-control';
import { shellLocales, mergeLocales } from '../locales';
import { createI18n } from '../i18n';
import { RECENT_STORE_PREFIX, readRecents, rememberRecent, shortAddress } from './send-recents';
import { createWallet, type Wallet } from '../wallet';
import type { HubClient } from '../wallet/hub-backend';

const ME = 'NQ34 248H 8MB8 8QK2 5RVK EM8Q QJ8N 2Q5R 3XRK';
const OTHER_ME = 'NQ60 R21B PBC5 A01G 5KJU FHER 1XVU 8RAK U67S';
const MUM = 'NQ21 8LNC MJD3 D7T4 8FSX N5M8 5V2M A9GY 4KUJ';
const GASTON = 'NQ12 ACQM 28QL U8T2 L9J1 GVN4 NJPL 1P3G ENVG';
const STAKER = 'NQ53 VN1C MLA8 YNXD 7HR1 CDYK DHHF GN7Q 714B';
const ZERO = 'NQ07 0000 0000 0000 0000 0000 0000 0000 0000';
const compact = (a: string) => a.replace(/\s+/g, '');

function freshWindow(): Window {
  const w = new Window();
  for (const key of ['document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'window', 'Event']) {
    (globalThis as unknown as Record<string, unknown>)[key] = (w as unknown as Record<string, unknown>)[key];
  }
  return w;
}

function mockWallet(extra: Partial<Wallet> = {}, address = ME): Wallet {
  return {
    mode: 'hub',
    account: { address, label: 'Me' },
    connect: async () => null,
    signAndSend: async () => ({ txHash: '' }),
    pay: async () => ({ txHash: 'ok' }),
    signMessage: async () => ({ address: '', message: '', publicKeyHex: '', signatureHex: '', prefix: 'signed-message' }),
    onAccountChange: () => () => {},
    disconnect: () => {},
    ...extra,
  } as Wallet;
}

function mount(opts: Partial<CornerControlOptions> & { wallet?: Wallet } = {}, w = freshWindow()) {
  const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
  const host = w.document.createElement('div') as unknown as HTMLElement;
  mountMiniWallet(host, { wallet: mockWallet(), i18n, getBalanceLuna: async () => 100_000_000, ...opts } as never);
  return { host, w };
}
const settle = (ms = 50) => new Promise((r) => setTimeout(r, ms));
async function openSend(host: HTMLElement): Promise<void> {
  (host.querySelector('.nq-cc-face') as HTMLElement).click();
  (host.querySelector('.nq-cc-send') as HTMLElement).click();
  await settle();
}
const faces = (host: HTMLElement) =>
  [...host.querySelectorAll('.nq-cc-contact')].map((c) => ({
    title: (c as HTMLElement).title,
    name: c.querySelector('.nq-cc-contact-name')?.textContent,
  }));
const slots = (host: HTMLElement) => host.querySelectorAll('.nq-cc-contact-slot');

async function sendTo(host: HTMLElement, recipient: string): Promise<void> {
  const field = host.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement;
  field.value = recipient;
  field.dispatchEvent(new (globalThis as unknown as { Event: typeof Event }).Event('input', { bubbles: true }));
  const amount = host.querySelector('.nq-cc-view-send .nq-cc-amount-row .nq-cc-input') as HTMLInputElement;
  amount.value = '1';
  amount.dispatchEvent(new (globalThis as unknown as { Event: typeof Event }).Event('input', { bubbles: true }));
  (host.querySelector('.nq-cc-send-confirm') as HTMLElement).click();
  await settle();
}

describe('the band is the wallet frame on every site', () => {
  test('no contacts and no recents: three empty seats, inert and hidden from readers', async () => {
    const { host } = mount();
    await openSend(host);
    const band = host.querySelector('.nq-cc-contacts-band') as HTMLElement;
    expect(band.hidden).toBe(false);
    expect(host.querySelectorAll('.nq-cc-contact').length).toBe(0);
    expect(slots(host).length).toBe(3);
    for (const slot of slots(host)) {
      expect(slot.tagName).toBe('SPAN'); // not a button: nothing to tap
      expect(slot.getAttribute('aria-hidden')).toBe('true');
      expect(slot.querySelector('.nq-cc-contact-icon svg')).toBeTruthy();
      expect(slot.querySelector('.nq-cc-contact-bar')).toBeTruthy();
    }
  });

  test('one contact: one face, two seats', async () => {
    const { host } = mount({ contacts: { list: () => [{ label: 'Mum', address: MUM }] } });
    await openSend(host);
    expect(faces(host).map((f) => f.name)).toEqual(['Mum']);
    expect(slots(host).length).toBe(2);
  });
});

describe('built-in recents', () => {
  test('a successful send records the recipient for that sender, and the next open shows it first', async () => {
    const { host, w } = mount({ contacts: { list: () => [{ label: 'Mum', address: MUM }] } });
    await openSend(host);
    await sendTo(host, GASTON);
    expect(readRecents(ME)).toEqual([compact(GASTON)]);
    // Stored under the compact upper-case SENDER.
    expect(w.localStorage.getItem(RECENT_STORE_PREFIX + compact(ME))).toBe(JSON.stringify([compact(GASTON)]));

    // A new mount in the same browser, as a reload would be.
    const again = mount({}, w);
    await openSend(again.host);
    const shown = faces(again.host);
    expect(shown[0]).toEqual({ title: GASTON, name: shortAddress(GASTON) });
    expect(shortAddress(GASTON)).toBe('NQ12 ACQM');
    expect(slots(again.host).length).toBe(2);
  });

  test('a cancelled send records nothing', async () => {
    const { host } = mount({ wallet: mockWallet({ pay: async () => { throw new Error('CANCELED'); } }) });
    await openSend(host);
    await sendTo(host, GASTON);
    expect(readRecents(ME)).toEqual([]);
  });

  test('host contacts come first, then recents not already shown, capped at three', async () => {
    const { host } = mount({ contacts: { list: () => [{ label: 'Mum', address: MUM }] } });
    rememberRecent(ME, MUM);    // already a contact: not shown twice
    rememberRecent(ME, STAKER);
    rememberRecent(ME, GASTON); // most recent
    await openSend(host);
    expect(faces(host).map((f) => f.title)).toEqual([MUM, GASTON, STAKER]);
    expect(slots(host).length).toBe(0);
  });

  test('a recent takes the book label, else a stored account label, else its first two blocks', async () => {
    const { host, w } = mount({
      // The USDT entry is filtered out, so it names nobody here.
      contacts: {
        list: () => [
          { label: 'Mum', address: MUM },
          { label: 'Polygon', address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F', asset: 'USDT' },
        ],
      },
    });
    w.localStorage.setItem('nq-shell:label:' + compact(STAKER), 'Savings');
    rememberRecent(ME, ZERO);
    rememberRecent(ME, STAKER);
    await openSend(host);
    expect(faces(host).map((f) => f.name)).toEqual(['Mum', 'Savings', 'NQ07 0000']);
  });

  test('book entries keep their label; an unnamed recent shows its first two blocks', async () => {
    const { host } = mount({
      contacts: { list: () => [{ label: 'Gaston', address: GASTON, asset: 'NIM' }] },
    });
    rememberRecent(ME, STAKER);
    await openSend(host);
    expect(faces(host).map((f) => f.name)).toEqual(['Gaston', 'NQ53 VN1C']);
  });

  test('tapping a recent fills the field exactly like a contact chip', async () => {
    const { host } = mount();
    rememberRecent(ME, GASTON);
    await openSend(host);
    (host.querySelector('.nq-cc-contact') as HTMLElement).click();
    await settle();
    const field = host.querySelector('.nq-cc-addr-input') as HTMLTextAreaElement;
    expect(compact(field.value)).toBe(compact(GASTON));
    expect(host.querySelector('.nq-cc')?.className).toContain('nq-cc-show-send');
  });

  test('dedupe and cap at three, most recent first', () => {
    const w = freshWindow();
    rememberRecent(ME, MUM);
    rememberRecent(ME, GASTON);
    rememberRecent(ME, 'nq21 8lnc mjd3 d7t4 8fsx n5m8 5v2m a9gy 4kuj'); // Mum again, other spelling
    expect(readRecents(ME)).toEqual([compact(MUM), compact(GASTON)]);
    // Deduped in STORAGE, not merely on read: a stored duplicate would eat a
    // slot and push a real recent out of the three.
    expect(w.localStorage.getItem(RECENT_STORE_PREFIX + compact(ME)))
      .toBe(JSON.stringify([compact(MUM), compact(GASTON)]));
    rememberRecent(ME, STAKER);
    rememberRecent(ME, ZERO);
    expect(readRecents(ME)).toEqual([compact(ZERO), compact(STAKER), compact(MUM)]);
  });

  test('per-sender isolation', async () => {
    const w = freshWindow();
    rememberRecent(ME, GASTON);
    rememberRecent(OTHER_ME, MUM);
    expect(readRecents(ME)).toEqual([compact(GASTON)]);
    expect(readRecents(compact(OTHER_ME).toLowerCase())).toEqual([compact(MUM)]);
    const { host } = mount({ wallet: mockWallet({}, OTHER_ME) }, w);
    await openSend(host);
    expect(faces(host).map((f) => f.title)).toEqual([MUM]);
  });

  test('garbage in storage reads as no recents', () => {
    const w = freshWindow();
    w.localStorage.setItem(RECENT_STORE_PREFIX + compact(ME), '{not json');
    expect(readRecents(ME)).toEqual([]);
    w.localStorage.setItem(RECENT_STORE_PREFIX + compact(ME), JSON.stringify([1, compact(MUM), null]));
    expect(readRecents(ME)).toEqual([compact(MUM)]);
  });

  test('localStorage throwing does not break opening send, or the send itself', async () => {
    const w = freshWindow();
    const boom = () => { throw new Error('SecurityError'); };
    const ls = w.localStorage as unknown as Record<string, unknown>;
    ls.getItem = boom; ls.setItem = boom;
    const { host } = mount({}, w);
    await openSend(host);
    expect(host.querySelector('.nq-cc')?.className).toContain('nq-cc-show-sendto');
    expect(slots(host).length).toBe(3);
    await sendTo(host, GASTON);
    expect(host.querySelector('.nq-cc-send-error')?.textContent ?? '').toBe('');
  });
});

describe('the cashlink comes with a Hub wallet', () => {
  test('a wallet with createCashlink alone shows the footer, and the pill calls it', async () => {
    let calls = 0;
    const { host } = mount({ wallet: mockWallet({ createCashlink: async () => { calls += 1; } }) });
    await openSend(host);
    const foot = host.querySelector('.nq-cc-sendto-foot') as HTMLElement;
    expect(foot.hidden).toBe(false);
    expect(foot.querySelector('.nq-cc-unavailable')?.textContent).toBe('Address unavailable?');
    expect(foot.querySelector('.nq-cc-scan-open')).toBeNull();
    (foot.querySelector('.nq-cc-request-open') as HTMLElement).click();
    expect(calls).toBe(1);
  });

  test('without one (and no scan) the footer stays out', async () => {
    const { host } = mount();
    await openSend(host);
    expect((host.querySelector('.nq-cc-sendto-foot') as HTMLElement).hidden).toBe(true);
  });

  test('a cancelled cashlink popup surfaces nothing', async () => {
    const seen: unknown[] = [];
    const onUnhandled = (e: unknown) => { seen.push(e); };
    process.on('unhandledRejection', onUnhandled);
    try {
      const { host } = mount({ wallet: mockWallet({ createCashlink: () => Promise.reject(new Error('CANCELED')) }) });
      await openSend(host);
      (host.querySelector('.nq-cc-request-open') as HTMLElement).click();
      await settle();
      expect(seen).toEqual([]);
      expect(host.querySelector('.nq-cc-send-error')?.textContent ?? '').toBe('');
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  test("the host's createCashlink wins over the wallet's", async () => {
    let wallets = 0;
    let hosts = 0;
    const { host } = mount({
      wallet: mockWallet({ createCashlink: async () => { wallets += 1; } }),
      createCashlink: () => { hosts += 1; },
    });
    await openSend(host);
    const pills = host.querySelectorAll('.nq-cc-sendto-foot .nq-cc-request-open');
    expect(pills.length).toBe(1);
    (pills[0] as HTMLElement).click();
    expect([hosts, wallets]).toEqual([1, 0]);
  });
});

describe('wallet.createCashlink', () => {
  test('the Hub facade has it and asks the Hub with the app name', async () => {
    freshWindow();
    const asked: unknown[] = [];
    const client = {
      chooseAddress: async () => ({ address: ME, label: '' }),
      signTransaction: async () => ({ serializedTx: '', hash: '' }),
      checkout: async () => ({ serializedTx: '', hash: '' }),
      signMessage: async () => ({ signer: '', signerPublicKey: new Uint8Array(), signature: new Uint8Array() }),
      createCashlink: async (req: unknown) => { asked.push(req); return { address: 'x' }; },
    } as HubClient;
    const wallet = createWallet({ mode: 'hub', appName: 'nimiq.cool', persist: false }, { hub: { client } });
    expect(typeof wallet.createCashlink).toBe('function');
    await wallet.createCashlink!();
    expect(asked).toEqual([{ appName: 'nimiq.cool' }]);
  });

  test('the popup opens inside the call when the client is loaded (Safari)', () => {
    freshWindow();
    let opened = 0;
    const client = {
      createCashlink: () => { opened += 1; return new Promise(() => {}); },
    } as unknown as HubClient;
    const wallet = createWallet({ mode: 'hub', persist: false }, { hub: { client } });
    void wallet.createCashlink!();
    expect(opened).toBe(1); // synchronously, before any await
  });

  test('a cancel rejects to the caller, it is not swallowed in the backend', async () => {
    freshWindow();
    const client = { createCashlink: () => Promise.reject(new Error('CANCELED')) } as unknown as HubClient;
    const wallet = createWallet({ mode: 'hub', persist: false }, { hub: { client } });
    await expect(wallet.createCashlink!()).rejects.toThrow('CANCELED');
  });

  test('the Nimiq Pay facade has none', () => {
    freshWindow();
    const wallet = createWallet({ mode: 'miniapp' });
    expect(wallet.createCashlink).toBeUndefined();
  });
});
