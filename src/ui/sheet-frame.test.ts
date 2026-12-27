// Shared popup frame: single stylesheet for all four shell popups (hot wallet,
// report a bug, rate this app, fullscreen prompt), matching Nimiq Wallet Modal.vue.
import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { createI18n } from '../i18n';
import { mergeLocales, shellLocales } from '../locales';
import { MINI_WALLET_CSS } from './corner-control';
import { SHEET_FRAME_CSS, SHEET_FRAME_STYLE_ID } from './sheet-frame';
import { openReportBugSheet, REPORT_SHEET_CSS } from './report-bug';
import { RATE_SHEET_CSS } from './rate-app';
import { HOT_WARNING_CSS, confirmHotTopUp } from '../hotwallet/warning';
import { checkTopUp } from '../hotwallet/cap';
import { askPayFullscreen } from './fullscreen';

function makeEnv(lang = 'en') {
  const w = new Window();
  const doc = w.document as unknown as Document;
  const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: lang });
  return { w, doc, i18n };
}

describe('SHEET_FRAME_CSS', () => {
  test('is bundled in MINI_WALLET_CSS and replaces per-popup frame rules', () => {
    expect(MINI_WALLET_CSS).toContain(SHEET_FRAME_CSS);
    for (const css of [REPORT_SHEET_CSS, RATE_SHEET_CSS, HOT_WARNING_CSS]) {
      expect(css).not.toMatch(/\.nq-(?:fb|rate|hot)-(?:scrim|card|title|head)\s*\{/);
    }
  });

  test('matches Nimiq Wallet modal geometry, scrim, shadow, close button and motion', () => {
    // Scrim 60%, shadow 0 4px 20px rgba(0,0,0,.11) (20px, not the Wallet 28px: Android ghost strip, #73)
    expect(SHEET_FRAME_CSS).toContain('60%, transparent');
    expect(SHEET_FRAME_CSS).toContain('0 4px 20px rgba(0,0,0,.11)');
    // Phone bottom sheet: flush edges, 10px top radius, 96% max-height, overscroll-behavior, safe-area
    expect(SHEET_FRAME_CSS).toContain('align-items:flex-end');
    expect(SHEET_FRAME_CSS).toContain('border-radius:10px 10px 0 0');
    // Full width up to 420px, then centred: 0 side gap at 390, 5px at 430, 10px at 440
    expect(SHEET_FRAME_CSS).toContain('width:100%; max-width:420px;');
    // fields stay inside the card on hosts without a border-box reset
    expect(SHEET_FRAME_CSS).toContain('.nq-sheet-card *, .nq-sheet-card *::before, .nq-sheet-card *::after { box-sizing:border-box; }');
    expect(SHEET_FRAME_CSS).toContain('max-height:96%');
    expect(SHEET_FRAME_CSS).toContain('overscroll-behavior:contain');
    expect(SHEET_FRAME_CSS).toContain('env(safe-area-inset-bottom');
    // Desktop > 768px: centered 420px card, 10px radius on all corners
    expect(SHEET_FRAME_CSS).toContain('@media (min-width:769px)');
    expect(SHEET_FRAME_CSS).toContain('width:420px');
    expect(SHEET_FRAME_CSS).toContain('border-radius:10px;');
    // Title: centered, 22px, bold 700, horizontal room for close button
    expect(SHEET_FRAME_CSS).toContain('text-align:center');
    expect(SHEET_FRAME_CSS).toContain('font-size:22px');
    expect(SHEET_FRAME_CSS).toContain('font-weight:700');
    expect(SHEET_FRAME_CSS).toContain('padding-inline:40px');
    // Close button: 44px hit area at top/right 6px -> 24px disc at 16px from top and right, ink at 20%
    // sticky, so a long sheet never scrolls it away
    expect(SHEET_FRAME_CSS).toContain('position:sticky; top:-18px');
    expect(SHEET_FRAME_CSS).toContain('margin:-18px -14px -26px 0');
    expect(SHEET_FRAME_CSS).toContain('width:44px; height:44px');
    expect(SHEET_FRAME_CSS).toContain('width:24px; height:24px');
    expect(SHEET_FRAME_CSS).toContain('20%, transparent');
    // Animations: 450ms cubic-bezier(.25,0,0,1), slide up on phone, translateY(16px) scale(.99) on desktop, fade-only reduced motion
    expect(SHEET_FRAME_CSS).toContain('450ms var(--nimiq-ease, cubic-bezier(.25,0,0,1))');
    expect(SHEET_FRAME_CSS).toContain('translateY(100%)');
    expect(SHEET_FRAME_CSS).toContain('translateY(16px) scale(.99)');
    expect(SHEET_FRAME_CSS).toContain('@media (prefers-reduced-motion:reduce)');
    expect(SHEET_FRAME_CSS).toContain('animation-name:nq-sheet-fade-in');
  });
});

test('opening a sheet never scrolls it past its title', async () => {
  const { w, doc, i18n } = makeEnv();
  const proto = (w as unknown as { HTMLElement: { prototype: HTMLElement } }).HTMLElement.prototype;
  const had = Object.getOwnPropertyDescriptor(proto, 'focus')!;
  const seen: string[] = [];
  Object.defineProperty(proto, 'focus', { configurable: true, value: (o?: FocusOptions) => { seen.push(JSON.stringify(o ?? null)); } });
  try {
    const p = confirmHotTopUp(doc, i18n, { amount: '5 NIM', app: 'Hashmark', asset: 'NIM', check: checkTopUp(0n, 5n, null) });
    (doc.querySelector('.nq-sheet-close') as HTMLButtonElement).click();
    await p;
    const q = askPayFullscreen(doc, i18n);
    (doc.querySelector('.nq-sheet-close') as HTMLButtonElement).click();
    await q;
    openReportBugSheet(doc, i18n, { endpoint: '/api/feedback' });
  } finally {
    Object.defineProperty(proto, 'focus', had);
  }
  expect(seen).toEqual(Array(3).fill('{"preventScroll":true}'));
});

describe('close button and shared frame markup on report-a-bug', () => {
  test('uses the shared frame, keeps icon beside title, and close button closes like Cancel', () => {
    const { doc, i18n } = makeEnv('de');
    openReportBugSheet(doc, i18n, { endpoint: '/api/feedback' });
    const scrim = doc.getElementById('nq-fb-scrim')!;
    expect(scrim.classList.contains('nq-sheet-scrim')).toBe(true);
    expect(scrim.classList.contains('nq-fb-scrim')).toBe(true);
    const card = scrim.querySelector('.nq-fb-card')!;
    expect(card.classList.contains('nq-sheet-card')).toBe(true);
    const head = scrim.querySelector('.nq-fb-head')!;
    expect(head.classList.contains('nq-sheet-head')).toBe(true);
    expect(head.querySelector('svg')).not.toBeNull();
    expect(head.querySelector('#nq-fb-title')?.classList.contains('nq-sheet-title')).toBe(true);

    const close = scrim.querySelector('.nq-sheet-close') as HTMLButtonElement;
    expect(close).not.toBeNull();
    expect(close.getAttribute('aria-label')).toBe('Schließen');
    expect(close.querySelector('svg')?.hasAttribute('style')).toBe(false);
    close.click();
    expect(doc.getElementById('nq-fb-scrim')).toBeNull();
  });

  test('strict CSP styleNonce and injectStyles: false work on hot wallet and fullscreen sheets', async () => {
    const { doc, i18n } = makeEnv();
    const p = confirmHotTopUp(doc, i18n, {
      amount: '5 NIM', app: 'Hashmark', asset: 'NIM',
      check: checkTopUp(0n, 5n, null),
      style: { styleNonce: 'hot-n0nce' },
    });
    const frameStyle = doc.getElementById(SHEET_FRAME_STYLE_ID) as HTMLStyleElement;
    expect(frameStyle).not.toBeNull();
    expect(frameStyle.getAttribute('nonce')).toBe('hot-n0nce');
    (doc.querySelector('#nq-hot-scrim .nq-sheet-close') as HTMLButtonElement).click();
    expect(await p).toBe(false);

    for (const s of Array.from(doc.querySelectorAll('style'))) s.remove();
    const q = askPayFullscreen(doc, i18n, { style: { injectStyles: false } });
    expect(doc.querySelectorAll('style')).toHaveLength(0);
    (doc.querySelector('#nq-fs-scrim .nq-sheet-close') as HTMLButtonElement).click();
    expect(await q).toBe('no');
  });
});
