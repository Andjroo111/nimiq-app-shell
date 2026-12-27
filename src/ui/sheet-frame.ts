// Shared modal/sheet frame for every shell popup, matching Nimiq Wallet's
// Modal.vue: full-width bottom sheet up to 768px (flush edges, 10px top
// corners, 96% max-height, safe-area bottom padding, 450ms slide-up), centered
// 420px card above 768px (10px corners, subtle rise+scale), 60% scrim, 22px
// bold centered title, and a 24px top-right close disc with a 44px hit target.

import type { I18n } from '../i18n';
import { injectStyle, type StyleInjection } from './style-inject';

export const SHEET_FRAME_STYLE_ID = 'nimiq-shell-sheet-frame-style';

/** @internal The ink a portalled sheet declares for ITSELF.
 *
 *  A sheet is a PORTAL on document.body, outside .nq-cc, so it inherits the
 *  host page's custom properties. A host whose dark mode turns its ink light
 *  (nimiq.cool maps --nimiq-blue to #ECEAFC) then painted the white rate
 *  sheet's title, typed text and Send in pale lavender on white (Andrew's
 *  phone, 2026-12-02). The sheet is a light surface in every scheme, so it
 *  pins its surface, ink, muted, line, accent and button tokens here, on the
 *  scrim, where they beat anything inherited. A host that wants its brand in
 *  the sheet passes `theme`, which is stamped INLINE on the scrim and so still
 *  wins over these. `color-scheme: light` keeps the textarea, checkbox and
 *  caret on light UI too. */
export const SHEET_INK = `color-scheme:light;
  --nimiq-blue:#1f2348; --nq-cc-menu-bg:#fff; --nq-cc-card-bg:#fff; --nq-cc-menu-fg:#1f2348;
  --nq-cc-menu-muted:rgba(31,35,72,.6); --nq-cc-menu-line:rgba(31,35,72,.15);
  --nq-cc-menu-hover:rgba(31,35,72,.06); --nq-cc-accent:#0582ca; --nq-cc-danger:#d94432;
  --nq-cc-connect-bg:#1f2348; --nq-cc-connect-fg:#fff; --nq-cc-send-bg:#0582ca; --nq-cc-send-fg:#fff;
  --nq-cc-star:#fc8702; --nq-cc-scrim:#1f2348;`;

/** @internal HTML-escape interpolated copy. */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** @nimiq/style close.svg: 24px round disc with an evenodd knockout X so the
 *  cross shows white on the default card and matches any custom card surface. */
export const SHEET_CLOSE_ICON =
  '<svg class="nq-sheet-close-icon" viewBox="0 0 24 24" aria-hidden="true">' +
  '<path fill-rule="evenodd" clip-rule="evenodd" d="M3.528 3.52c4.683-4.684 12.275-4.686 16.96-.005 4.678 4.69 4.678 12.28 0 16.97-4.685 4.68-12.277 4.678-16.96-.005-4.682-4.684-4.682-12.276 0-16.96zm13.145 13.133a1 1 0 0 0 .036-1.374l-3.11-3.11a.25.25 0 0 1 0-.352l3.11-3.11a1 1 0 1 0-1.414-1.415l-3.11 3.11a.25.25 0 0 1-.354 0l-3.11-3.11a1 1 0 0 0-1.41 1.415l3.11 3.11a.249.249 0 0 1 0 .353l-3.11 3.109a1 1 0 0 0 0 1.415c.396.38 1.021.38 1.416 0l3.109-3.11a.252.252 0 0 1 .354 0l3.11 3.11a1 1 0 0 0 1.373-.041z" fill="currentColor"/></svg>';

/** Shared popup frame CSS. Included in MINI_WALLET_CSS for hosts that ship
 *  the stylesheet themselves instead of injecting <style> tags. */
export const SHEET_FRAME_CSS = `
@keyframes nq-sheet-scrim-in { from { opacity:0; } to { opacity:1; } }
@keyframes nq-sheet-slide-up { from { transform:translateY(100%); } to { transform:translateY(0); } }
@keyframes nq-sheet-pop-in { from { opacity:0; transform:translateY(16px) scale(.99); } to { opacity:1; transform:translateY(0) scale(1); } }
@keyframes nq-sheet-fade-in { from { opacity:0; } to { opacity:1; } }
.nq-sheet-scrim { ${SHEET_INK}
  box-sizing:border-box; position:fixed; inset:0; z-index:10000;
  display:flex; align-items:flex-end; justify-content:center; padding:0;
  background:color-mix(in srgb, var(--nq-cc-scrim, var(--nimiq-blue, #1f2348)) 60%, transparent);
  font-family:var(--nq-cc-font, 'Mulish','Muli',system-ui,sans-serif);
  animation:nq-sheet-scrim-in 450ms var(--nimiq-ease, cubic-bezier(.25,0,0,1)) both; }
.nq-sheet-card { box-sizing:border-box; position:relative; width:100%; max-width:420px;
  max-height:96%; overflow:auto; overscroll-behavior:contain;
  padding:24px 20px calc(20px + env(safe-area-inset-bottom, 0px));
  border-radius:10px 10px 0 0;
  background:var(--nq-cc-menu-bg, #fff); color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348));
  /* 20px blur, not 28: the same blur painted the menu broken on Android Chrome 133
     (see corner-control .nq-cc-menu); the sheet scrolls with a sticky close button too. */
  box-shadow:var(--nq-cc-menu-shadow, 0 4px 20px rgba(0,0,0,.11));
  animation:nq-sheet-slide-up 450ms var(--nimiq-ease, cubic-bezier(.25,0,0,1)) both; }
.nq-sheet-card *, .nq-sheet-card *::before, .nq-sheet-card *::after { box-sizing:border-box; }
.nq-sheet-head { box-sizing:border-box; display:flex; align-items:center; justify-content:center; gap:8px;
  margin:0 0 16px; padding-inline:40px; }
.nq-sheet-head svg { display:block; width:22px; height:22px; flex:none; }
.nq-sheet-title { box-sizing:border-box; margin:0 0 16px; padding-inline:40px;
  text-align:center; font-size:22px; font-weight:700; line-height:1.25; }
.nq-sheet-head .nq-sheet-title { margin:0; padding-inline:0; }
/* Sticky, so it stays in reach when a long sheet scrolls. Sticky counts from inside
   the 24px padding, so -18px is 6px from the edge. The margins put it 6px
   from the top right corner and take its height back out of the flow. */
.nq-sheet-close { box-sizing:border-box; position:sticky; top:-18px; z-index:1;
  float:right; margin:-18px -14px -26px 0;
  width:44px; height:44px; padding:0; border:none; border-radius:50%; background:none;
  display:inline-flex; align-items:center; justify-content:center; cursor:pointer;
  color:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 20%, transparent);
  transition:color .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-sheet-close:hover {
  color:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 35%, transparent); }
.nq-sheet-close:focus-visible {
  outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:-6px; }
.nq-sheet-close-icon { display:block; width:24px; height:24px; border-radius:50%; background:var(--nq-cc-menu-bg, #fff); }
@media (min-width:769px) {
  .nq-sheet-scrim { align-items:center; padding:16px; }
  .nq-sheet-card { width:420px; max-width:100%; padding:24px; border-radius:10px;
    animation-name:nq-sheet-pop-in; }
  .nq-sheet-close { margin-right:-18px; }
}
@media (prefers-reduced-motion:reduce) {
  .nq-sheet-card { animation-name:nq-sheet-fade-in; }
}
`;

export function ensureSheetFrameStyles(doc: Document, style: StyleInjection = {}): void {
  injectStyle(SHEET_FRAME_STYLE_ID, SHEET_FRAME_CSS, style, doc);
}

/** Markup for the top-right close button, labelled from the shared `shell.close` key. */
export function sheetCloseButton(i18n: I18n): string {
  return `<button type="button" class="nq-sheet-close" aria-label="${escapeHtml(i18n.t('shell.close'))}">${SHEET_CLOSE_ICON}</button>`;
}

/** Wire the frame's close button inside `root` to run `onClose`. */
export function wireSheetClose(root: ParentNode, onClose: () => void): HTMLButtonElement | null {
  const btn = root.querySelector('.nq-sheet-close') as HTMLButtonElement | null;
  btn?.addEventListener('click', onClose);
  return btn;
}
