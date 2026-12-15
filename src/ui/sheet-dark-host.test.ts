// The sheets are light surfaces in every colour scheme.
//
// Andrew's phone, nimiq.cool, dark mode, 2026-12-02: the rate sheet's title,
// Review tab, typed text, placeholder and Send were pale lavender on white.
// The sheets portal onto document.body, outside .nq-cc, so they inherited the
// host's dark-mode ink (nimiq.cool maps --nimiq-blue to #ECEAFC). Each sheet
// now declares its own ink on its scrim (SHEET_INK in report-bug.ts).
//
// Rendered here under prefers-color-scheme: dark with a host stylesheet that
// turns every ink token light, then measured: WCAG contrast of each text
// against the surface it sits on must be at least 4.5:1.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { openRateAppSheet } from './rate-app';
import { openReportBugSheet, REPORT_SHEET_CSS } from './report-bug';
import { SHEET_FRAME_CSS } from './sheet-frame';
import { askPayFullscreen } from './fullscreen';
import { confirmHotTopUp, HOT_WARNING_CSS } from '../hotwallet/warning';
import { checkTopUp } from '../hotwallet/cap';
import { createI18n } from '../i18n';
import { mergeLocales, shellLocales } from '../locales';
import type { Wallet } from '../wallet';

const KEYS = ['window', 'document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'Event', 'KeyboardEvent'] as const;
let saved: Record<string, unknown> = {};
let win: Window;
let realFetch: typeof fetch;

/** A host like nimiq.cool: light ink tokens in dark mode, everywhere. */
const DARK_HOST_CSS = `
:root { --nimiq-blue:#1f2348; }
@media (prefers-color-scheme: dark) {
  :root {
    --nimiq-blue:#ECEAFC; --nimiq-light-blue:#c8c2ff;
    --nq-cc-menu-fg:#ECEAFC; --nq-cc-menu-muted:#cfcbe8; --nq-cc-accent:#d9d4ff;
    --nq-cc-connect-bg:#ECEAFC; --nq-cc-connect-fg:#ffffff; --nq-cc-send-bg:#ECEAFC;
  }
}`;

beforeEach(() => {
  const w = new Window({ settings: { device: { prefersColorScheme: 'dark' } } } as never);
  win = w;
  saved = {};
  for (const k of KEYS) {
    saved[k] = (globalThis as Record<string, unknown>)[k];
    (globalThis as Record<string, unknown>)[k] = (w as unknown as Record<string, unknown>)[k] ?? saved[k];
  }
  realFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({ ok: false, status: 503, json: async () => ({}) }) as Response) as unknown as typeof fetch;
  const style = w.document.createElement('style');
  style.textContent = DARK_HOST_CSS;
  w.document.head.appendChild(style);
});
afterEach(() => {
  for (const k of KEYS) (globalThis as Record<string, unknown>)[k] = saved[k];
  globalThis.fetch = realFetch;
});

const ME = 'NQ53 VN1C MLA8 YNXD 7HR1 CDYK DHHF GN7Q 714B';
function wallet(): Wallet {
  return {
    mode: 'hub',
    account: { address: ME, label: 'Me' },
    connect: async () => null,
    signMessage: async () => ({ address: ME, message: '', publicKeyHex: '', signatureHex: '', prefix: 'signed-message' }),
    onAccountChange: () => () => {},
    disconnect: () => {},
  } as unknown as Wallet;
}
const i18n = () => createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: 'en' });

// ---- colour maths -----------------------------------------------------------
type RGBA = [number, number, number, number];
function parse(c: string): RGBA {
  const s = c.trim().toLowerCase();
  if (s === 'white') return [255, 255, 255, 1];
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (m) {
    const h = m[1]!.length === 3 ? m[1]!.replace(/./g, (x) => x + x) : m[1]!;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
  }
  m = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return [+m[1]!, +m[2]!, +m[3]!, a];
  }
  throw new Error(`unparsed colour: ${c}`);
}
const over = (fg: RGBA, bg: RGBA): RGBA =>
  [0, 1, 2].map((i) => fg[i]! * fg[3] + bg[i]! * (1 - fg[3])).concat(1) as RGBA;
function lum([r, g, b]: RGBA): number {
  const f = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(fgCss: string, bgCss: string): number {
  const bg = parse(bgCss);
  const fg = over(parse(fgCss), bg);
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x) as [number, number];
  return (a + 0.05) / (b + 0.05);
}
const cs = (el: Element) => win.getComputedStyle(el as never);
const ratio = (textEl: Element, surfaceEl: Element, prop: 'color' = 'color') =>
  contrast(cs(textEl)[prop], cs(surfaceEl).backgroundColor);

describe('dark-mode host: the rate sheet keeps its own ink', () => {
  test('the host really is dark (the probe would catch nothing otherwise)', () => {
    expect(win.matchMedia('(prefers-color-scheme: dark)').matches).toBe(true);
    const probe = document.createElement('div');
    probe.className = 'probe';
    const st = document.createElement('style');
    st.textContent = '.probe { color: var(--nimiq-blue); }';
    document.head.appendChild(st);
    document.body.appendChild(probe);
    expect(cs(probe).color.toLowerCase()).toBe('#eceafc'); // the leaking ink, outside the sheet
  });

  test('title, typed text, active tab, Send and the line under it are at least 4.5:1', () => {
    openRateAppSheet(document, i18n(), wallet(), { app: 'nimiq.cool', server: 'https://fb.test' });
    const card = document.querySelector('.nq-rate-card')!;
    const text = document.querySelector('#nq-rate-text') as HTMLTextAreaElement;
    const send = document.querySelector('#nq-rate-send')!;
    const review = document.querySelector('[data-kind="review"]')!;
    const measured = {
      title: ratio(document.querySelector('#nq-rate-title')!, card),
      typed: contrast(cs(text).color, cs(text).backgroundColor),
      review: contrast(cs(review).color, cs(review).backgroundColor),
      send: contrast(cs(send).color, cs(send).backgroundColor),
      foot: ratio(document.querySelector('#nq-rate-foot')!, card),
    };
    for (const [k, v] of Object.entries(measured)) expect({ [k]: v >= 4.5 }).toEqual({ [k]: true });
    expect(cs(document.querySelector('.nq-rate-scrim')!).getPropertyValue('color-scheme').trim()).toBe('light');
  });

  test('a host theme passed on purpose still wins (stamped inline on the scrim)', () => {
    openRateAppSheet(document, i18n(), wallet(), {
      app: 'nimiq.cool', server: 'https://fb.test',
      theme: { surface: '#0E241B', text: '#E7F3EE' } as never,
    });
    const card = document.querySelector('.nq-rate-card')!;
    expect(parse(cs(card).backgroundColor).slice(0, 3)).toEqual([14, 36, 27]);
    expect(ratio(document.querySelector('#nq-rate-title')!, card)).toBeGreaterThanOrEqual(4.5);
  });

  test('the shared frame and toast carry the pinned ink in the shipped CSS', () => {
    expect(SHEET_FRAME_CSS).toMatch(/\.nq-sheet-scrim \{ color-scheme:light;[^}]*--nq-cc-menu-fg:#1f2348/);
    expect(REPORT_SHEET_CSS).toMatch(/\.nq-fb-toast \{ color-scheme:light;[^}]*--nq-cc-connect-bg:#1f2348/);
  });
});

describe('dark-mode host: the bug sheet too (same portal, same leak)', () => {
  // Its Send is white on Nimiq light blue (#0582ca), 4.16:1 in EVERY scheme:
  // a brand choice older than this bug, so it is not asserted here. What the
  // leak broke was the navy ink, and that is what is measured.
  test('title and summary text are at least 4.5:1, and Send keeps its light-scheme colours', () => {
    openReportBugSheet(document, i18n(), { endpoint: '/api/feedback' });
    const card = document.querySelector('.nq-fb-card')!;
    const summary = document.querySelector('#nq-fb-summary')!;
    const send = document.querySelector('#nq-fb-send')!;
    expect(ratio(document.querySelector('#nq-fb-title')!, card)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(cs(summary).color, cs(summary).backgroundColor)).toBeGreaterThanOrEqual(4.5);
    expect(parse(cs(send).backgroundColor).slice(0, 3)).toEqual([5, 130, 202]);
    expect(parse(cs(send).color).slice(0, 3)).toEqual([255, 255, 255]);
  });
});

describe('dark-mode host: hot wallet and fullscreen sheets share the pinned ink', () => {
  test('hot wallet sheet title and body stay at least 4.5:1, and the button keeps white on Nimiq light blue', async () => {
    const p = confirmHotTopUp(document, i18n(), {
      amount: '25 NIM', app: 'Hashmark', asset: 'NIM', check: checkTopUp(0n, 25n, null),
    });
    const card = document.querySelector('.nq-hot-card')!;
    const go = document.querySelector('#nq-hot-go')!;
    expect(ratio(document.querySelector('#nq-hot-title')!, card)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(document.querySelector('#nq-hot-warn')!, card)).toBeGreaterThanOrEqual(4.5);
    // Nimiq's own long press button colours, the same brand choice as Send above.
    expect(parse(cs(go).color).slice(0, 3)).toEqual([255, 255, 255]);
    expect(HOT_WARNING_CSS).toMatch(/\.nq-hot-go \{[^}]*#265dd7, #0582ca/);
    expect(cs(document.querySelector('#nq-hot-scrim')!).getPropertyValue('color-scheme').trim()).toBe('light');
    (document.querySelector('#nq-hot-cancel') as HTMLButtonElement).click();
    await p;
  });

  test('fullscreen prompt title stays at least 4.5:1', async () => {
    const p = askPayFullscreen(document, i18n());
    const card = document.querySelector('#nq-fs-scrim .nq-sheet-card')!;
    expect(ratio(document.querySelector('#nq-fs-title')!, card)).toBeGreaterThanOrEqual(4.5);
    expect(cs(document.querySelector('#nq-fs-scrim')!).getPropertyValue('color-scheme').trim()).toBe('light');
    (document.querySelector('#nq-fs-scrim .nq-sheet-close') as HTMLButtonElement).click();
    expect(await p).toBe('no');
  });
});
