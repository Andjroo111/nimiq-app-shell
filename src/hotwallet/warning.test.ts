import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { createI18n } from '../i18n';
import { mergeLocales, shellLocales } from '../locales';
import { checkTopUp } from './cap';
import { confirmHotTopUp } from './warning';

const cap = { units: 100n, asset: 'NIM', setAt: 0 };

let now = 0;
let nextId = 0;
const fakeTimers = new Map<number, { fn: () => void; at: number }>();
let realSetTimeout: typeof globalThis.setTimeout;
let realClearTimeout: typeof globalThis.clearTimeout;

function advance(ms: number): void {
  const target = now + ms;
  while (true) {
    let nextKey: number | null = null;
    let nextEntry: { fn: () => void; at: number } | null = null;
    for (const [id, entry] of fakeTimers) {
      if (entry.at <= target && (!nextEntry || entry.at < nextEntry.at)) {
        nextKey = id;
        nextEntry = entry;
      }
    }
    if (nextKey === null || !nextEntry) break;
    now = nextEntry.at;
    fakeTimers.delete(nextKey);
    nextEntry.fn();
  }
  now = target;
}

beforeEach(() => {
  now = 0;
  nextId = 0;
  fakeTimers.clear();
  realSetTimeout = globalThis.setTimeout;
  realClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = ((fn: () => void, ms = 0) => {
    const id = nextId++;
    fakeTimers.set(id, { fn, at: now + Math.max(0, ms) });
    return id as unknown as ReturnType<typeof setTimeout>;
  }) as typeof globalThis.setTimeout;
  globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
    fakeTimers.delete(id as unknown as number);
  }) as typeof globalThis.clearTimeout;
});

afterEach(() => {
  fakeTimers.clear();
  globalThis.setTimeout = realSetTimeout;
  globalThis.clearTimeout = realClearTimeout;
});

function setup(lang = 'en') {
  const w = new Window();
  const doc = w.document as unknown as Document;
  const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: lang });
  const $ = (s: string) => doc.querySelector(s) as HTMLElement | null;
  const holdGo = (ms = 3000) => {
    $('#nq-hot-go')!.dispatchEvent(new w.PointerEvent('pointerdown', { button: 0 }) as unknown as Event);
    advance(ms);
  };
  return { w, doc, i18n, $, holdGo };
}

describe('hot wallet top-up warning', () => {
  test('shows the warning every time; plain click does not confirm and full hold resolves true', async () => {
    const { w, doc, i18n, $, holdGo } = setup();
    const p = confirmHotTopUp(doc, i18n, { amount: '25 NIM', app: 'Hashmark', asset: 'NIM', cap: '100 NIM', check: checkTopUp(10n, 25n, cap) });
    expect($('.nq-hot-card')?.getAttribute('aria-describedby')).toBe('nq-hot-warn nq-hot-safe nq-hot-own');
    expect($('#nq-hot-title')?.textContent).toBe('Add 25 NIM to your hot wallet?');
    expect($('#nq-hot-warn')?.textContent).toBe('Your NIM stays in this browser, so you pay with one tap instead of approving each payment. Anyone who can use this browser can spend it.');
    expect($('#nq-hot-safe')?.textContent).toBe('Closing the browser is safe. Sign back in to Hashmark with the same Nimiq wallet to get your funds back.');
    expect($('#nq-hot-own')?.textContent).toBe('Only add what you can afford to lose. Only you hold these funds. We cannot recover them for you.');
    expect($('#nq-hot-limit')?.textContent).toBe('Your limit: 100 NIM. Change it in Settings.');
    expect($('#nq-hot-go .nq-lp-primary')?.textContent).toBe('Add funds');
    expect($('#nq-hot-go .nq-lp-subline')?.textContent).toBe('Long press to confirm');
    expect($('#nq-hot-go .nq-lp-prompt')?.textContent).toBe('Keep pressing…');

    // A plain click does not confirm
    $('#nq-hot-go')!.click();
    expect($('#nq-hot-scrim')).not.toBeNull();

    // Early release does not confirm
    holdGo(2700);
    doc.dispatchEvent(new w.PointerEvent('pointerup') as unknown as Event);
    advance(5000);
    expect($('#nq-hot-scrim')).not.toBeNull();

    // A full 3s hold confirms
    holdGo(3000);
    expect(await p).toBe(true);
    expect($('#nq-hot-scrim')).toBeNull();

    // the next top-up warns again: nothing is remembered
    const again = confirmHotTopUp(doc, i18n, { amount: '1 NIM', app: 'Hashmark', asset: 'NIM', betting: true, check: checkTopUp(0n, 1n, null) });
    expect($('#nq-hot-own')?.textContent).toBe('Only bet what you can afford to lose. Only you hold these funds. We cannot recover them for you.');
    expect($('#nq-hot-limit')?.textContent).toBe('No limit set. Set one in Settings.');
    $('#nq-hot-cancel')!.click();
    expect(await again).toBe(false);
  });

  test('over the cap: Add funds is disabled with no subline, and a full hold after re-enabling still refuses', async () => {
    const { doc, i18n, $, holdGo } = setup();
    const p = confirmHotTopUp(doc, i18n, { amount: '95 NIM', app: 'Hashmark', asset: 'NIM', cap: '100 NIM', check: checkTopUp(10n, 95n, cap) });
    const go = $('#nq-hot-go') as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    expect($('#nq-hot-go .nq-lp-subline')).toBeNull();
    expect($('#nq-hot-limit')?.textContent).toBe('This passes your limit of 100 NIM.');
    expect(doc.activeElement).toBe($('#nq-hot-cancel'));

    go.disabled = false; // a hostile page script re-enabling it
    go.click();
    holdGo(3000);
    expect($('#nq-hot-scrim')).not.toBeNull();
    $('#nq-hot-cancel')!.click();
    expect(await p).toBe(false);
  });

  test('initial focus ignores stale Enter repeat from opening the sheet; fresh Enter hold confirms', async () => {
    const { w, doc, i18n, $ } = setup();
    const p = confirmHotTopUp(doc, i18n, { amount: '5 NIM', app: 'Hashmark', asset: 'NIM', check: checkTopUp(0n, 5n, null) });
    const go = $('#nq-hot-go') as HTMLButtonElement;
    expect(doc.activeElement).toBe(go);

    // Enter still held from opening the sheet (repeat: true) must not start the hold
    go.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true }) as unknown as Event);
    advance(5000);
    expect($('#nq-hot-scrim')).not.toBeNull();

    // Fresh Enter hold confirms after full duration
    go.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', repeat: false, cancelable: true }) as unknown as Event);
    advance(3000);
    expect(await p).toBe(true);
  });

  test('Escape, Cancel and backdrop cancel and clear any active hold timer; a second sheet cannot stack', async () => {
    const { w, doc, i18n, $, holdGo } = setup();
    const opts = { amount: '5 NIM', app: 'Hashmark', asset: 'NIM', check: checkTopUp(0n, 5n, null) };
    const p = confirmHotTopUp(doc, i18n, opts);
    expect(await confirmHotTopUp(doc, i18n, opts)).toBe(false);

    // Start a hold, then hit Escape mid-hold: timers must be destroyed
    holdGo(1500);
    expect(fakeTimers.size).toBeGreaterThan(0);
    doc.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' }) as unknown as Event);
    expect(fakeTimers.size).toBe(0);
    advance(5000);
    expect(await p).toBe(false);

    // Backdrop mid-hold also clears timers
    const q = confirmHotTopUp(doc, i18n, opts);
    holdGo(1000);
    expect(fakeTimers.size).toBeGreaterThan(0);
    $('#nq-hot-scrim')!.dispatchEvent(new w.Event('pointerdown') as unknown as Event);
    expect(fakeTimers.size).toBe(0);
    advance(5000);
    expect(await q).toBe(false);

    // Cancel mid-hold also clears timers
    const r = confirmHotTopUp(doc, i18n, opts);
    holdGo(1000);
    expect(fakeTimers.size).toBeGreaterThan(0);
    $('#nq-hot-cancel')!.click();
    expect(fakeTimers.size).toBe(0);
    advance(5000);
    expect(await r).toBe(false);

    // Close button mid-hold behaves like Cancel: resolves false and leaves no timers
    const s = confirmHotTopUp(doc, i18n, opts);
    holdGo(1000);
    expect(fakeTimers.size).toBeGreaterThan(0);
    const close = $('.nq-sheet-close') as HTMLButtonElement;
    expect(close).not.toBeNull();
    expect(close.getAttribute('aria-label')).toBe('Close');
    close.click();
    expect(fakeTimers.size).toBe(0);
    expect($('#nq-hot-scrim')).toBeNull();
    advance(5000);
    expect(await s).toBe(false);
  });

  test('an invalid amount never opens the sheet; a limit without its text is a caller error', async () => {
    const { doc, i18n, $ } = setup();
    expect(await confirmHotTopUp(doc, i18n, { amount: '0 NIM', app: 'Hashmark', asset: 'NIM', check: checkTopUp(0n, 0n, null) })).toBe(false);
    expect(() => confirmHotTopUp(doc, i18n, { amount: '95 NIM', app: 'Hashmark', asset: 'NIM', check: checkTopUp(10n, 95n, cap) })).toThrow('cap');
    expect($('#nq-hot-scrim')).toBeNull();
  });

  test('amount, app, and asset are text, never markup', async () => {
    const { doc, i18n, $ } = setup();
    const xss = '<img src=x onerror=alert(1)>';
    const p = confirmHotTopUp(doc, i18n, { amount: xss, app: xss, asset: xss, check: checkTopUp(0n, 1n, null) });
    expect(doc.querySelector('#nq-hot-title img')).toBeNull();
    expect(doc.querySelector('#nq-hot-warn img')).toBeNull();
    expect(doc.querySelector('#nq-hot-safe img')).toBeNull();
    expect($('#nq-hot-warn')?.textContent).toContain(xss);
    expect($('#nq-hot-safe')?.textContent).toContain(xss);
    $('#nq-hot-cancel')!.click();
    await p;
  });

  test('translated, not English, in German', async () => {
    const { doc, i18n, $ } = setup('de');
    const p = confirmHotTopUp(doc, i18n, { amount: '5 NIM', app: 'Hashmark', asset: 'NIM', check: checkTopUp(0n, 5n, null) });
    expect($('#nq-hot-warn')?.textContent).toBe('Dein NIM bleibt in diesem Browser, damit du mit einem Tipp zahlst, statt jede Zahlung einzeln zu bestätigen. Jeder, der diesen Browser nutzen kann, kann es ausgeben.');
    expect($('#nq-hot-safe')?.textContent).toBe('Den Browser zu schließen ist sicher. Melde dich mit derselben Nimiq Wallet wieder bei Hashmark an, um dein Guthaben zurückzubekommen.');
    expect($('#nq-hot-own')?.textContent).toBe('Füge nur so viel hinzu, wie du dir leisten kannst zu verlieren. Nur du hältst dieses Guthaben. Wir können es nicht für dich wiederherstellen.');
    expect($('#nq-hot-go .nq-lp-primary')?.textContent).toBe('Guthaben hinzufügen');
    expect($('#nq-hot-go .nq-lp-subline')?.textContent).toBe('Zum Bestätigen gedrückt halten');
    expect($('#nq-hot-go .nq-lp-prompt')?.textContent).toBe('Weiter gedrückt halten…');
    $('#nq-hot-cancel')!.click();
    await p;

    const bet = confirmHotTopUp(doc, i18n, { amount: '5 NIM', app: 'Hashmark', asset: 'NIM', betting: true, check: checkTopUp(0n, 5n, null) });
    expect($('#nq-hot-own')?.textContent).toBe('Setze nur ein, was du dir leisten kannst zu verlieren. Nur du hältst dieses Guthaben. Wir können es nicht für dich wiederherstellen.');
    $('#nq-hot-cancel')!.click();
    await bet;
  });
});
