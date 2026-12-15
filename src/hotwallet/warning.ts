// The warning shown EVERY time a player tops up an app's hot wallet (Andrew,
// 2026-12-14/15). It never remembers a "don't show again": the risk does not
// shrink because the player has read it before.
//
// The words are Andrew's (2026-12-15). A top-up past the player's own cap is
// refused here, before the wallet is asked to sign; the player can raise the cap
// in the app's settings, never from inside this sheet, so the limit cannot be
// waved through with one more tap.

import type { I18n } from '../i18n';
import { ensureSheetStyles, escapeHtml, SHEET_INK } from '../ui/report-bug';
import { applyTheme, type ShellTheme } from '../ui/theme';
import { injectStyle, type StyleInjection } from '../ui/style-inject';
import { mountLongPress } from '../ui/long-press';
import type { TopUpCheck } from './cap';

const HOT_STYLE_ID = 'nimiq-shell-hot-wallet-style';

export interface HotWarningOptions {
  /** The top-up, already formatted by the app ("25 NIM"). */
  amount: string;
  /** The site's name ("Hashmark"). */
  app: string;
  /** The asset symbol or name ("NIM"). */
  asset: string;
  /** True for betting apps (uses "Only bet..." instead of "Only add..."). */
  betting?: boolean;
  /** The cap, formatted ("100 NIM"). Required whenever the check carries one. */
  cap?: string;
  check: TopUpCheck;
  theme?: ShellTheme;
  style?: StyleInjection;
}

export const HOT_WARNING_CSS = `
.nq-hot-scrim { ${SHEET_INK}
  position:fixed; inset:0; z-index:10000; display:flex; align-items:flex-end; justify-content:center;
  background:color-mix(in srgb, var(--nq-cc-scrim, var(--nimiq-blue, #1f2348)) 50%, transparent);
  font-family:var(--nq-cc-font, 'Mulish','Muli',system-ui,sans-serif); }
.nq-hot-card { width:100%; max-width:480px; max-height:calc(100dvh - 24px); overflow:auto;
  padding:24px 20px calc(16px + env(safe-area-inset-bottom, 0px)); border-radius:16px 16px 0 0;
  background:var(--nq-cc-menu-bg, #fff); color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348));
  box-shadow:var(--nq-cc-menu-shadow, 0 4px 28px rgba(0,0,0,.16)); }
@media (min-width:600px) { .nq-hot-scrim { align-items:center; padding:16px; } .nq-hot-card { border-radius:16px; } }
.nq-hot-title { margin:0 0 10px; font-size:21px; font-weight:800; line-height:1.2; }
.nq-hot-warn { margin:0 0 12px; font-size:16px; line-height:1.5; }
.nq-hot-limit { margin:0 0 16px; font-size:14px; font-weight:700; color:var(--nq-cc-menu-muted, rgba(31,35,72,.6)); }
.nq-hot-limit.nq-hot-over { color:var(--nq-cc-danger, #d94432); }
.nq-hot-go, .nq-hot-cancel { display:block; width:100%; min-height:48px; padding:12px; border-radius:500px;
  cursor:pointer; font-family:inherit; font-size:17px; font-weight:700; }
/* Nimiq's own long press button: light blue, 60px, capitals. Not themed: its labels are always white. */
.nq-hot-go { min-height:60px; padding:0; border:none; color:#fff; font-size:16px; line-height:1; letter-spacing:.094em;
  text-transform:uppercase; box-shadow:0 4px 16px rgba(0,0,0,.15);
  background:var(--nimiq-light-blue-bg, radial-gradient(100% 100% at bottom right, #265dd7, #0582ca)); }
.nq-hot-go[disabled] { opacity:.45; cursor:default; }
.nq-hot-cancel { margin-top:8px; border:none; background:none; color:var(--nq-cc-menu-muted, rgba(31,35,72,.6)); }
.nq-hot-go:focus-visible, .nq-hot-cancel:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:2px; }
`;

/** Show the warning. Resolves true only when the player holds Add funds on a
 *  top-up within their cap (or with no cap set). Backdrop, Escape and Cancel
 *  resolve false. Only one sheet at a time; a second call while one is open
 *  resolves false. */
export function confirmHotTopUp(doc: Document, i18n: I18n, opts: HotWarningOptions): Promise<boolean> {
  if (doc.getElementById('nq-hot-scrim') || opts.check.kind === 'invalid') return Promise.resolve(false);
  if (opts.check.kind !== 'no-cap' && !opts.cap) throw new Error('confirmHotTopUp: `cap` text is required when a limit is set');
  ensureSheetStyles(doc, opts.style ?? {});
  injectStyle(HOT_STYLE_ID, HOT_WARNING_CSS, opts.style ?? {}, doc);
  const t = (k: string, p?: Record<string, string | number>): string => escapeHtml(i18n.t(k, p));
  const over = opts.check.kind === 'over';
  const limit = opts.check.kind === 'no-cap'
    ? t('shell.hotNoCap')
    : t(over ? 'shell.hotOver' : 'shell.hotLimit', { cap: opts.cap ?? '' });

  const scrim = doc.createElement('div');
  scrim.id = 'nq-hot-scrim';
  scrim.className = 'nq-hot-scrim';
  if (opts.theme) applyTheme(scrim, opts.theme);
  scrim.innerHTML = `
    <div class="nq-hot-card" role="alertdialog" aria-modal="true" aria-labelledby="nq-hot-title" aria-describedby="nq-hot-warn nq-hot-safe nq-hot-own">
      <h2 class="nq-hot-title" id="nq-hot-title">${t('shell.hotTitle', { amount: opts.amount })}</h2>
      <p class="nq-hot-warn" id="nq-hot-warn">${t('shell.hotWarn', { asset: opts.asset })}</p>
      <p class="nq-hot-warn" id="nq-hot-safe">${t('shell.hotSafe', { app: opts.app })}</p>
      <p class="nq-hot-warn" id="nq-hot-own">${t(opts.betting ? 'shell.hotOwnBet' : 'shell.hotOwn')}</p>
      <p class="nq-hot-limit${over ? ' nq-hot-over' : ''}" id="nq-hot-limit">${limit}</p>
      <button type="button" class="nq-hot-go" id="nq-hot-go"${over ? ' disabled' : ''}>${t('shell.hotGo')}</button>
      <button type="button" class="nq-hot-cancel" id="nq-hot-cancel">${t('shell.hotCancel')}</button>
    </div>`;
  doc.body.appendChild(scrim);

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const go = scrim.querySelector('#nq-hot-go') as HTMLButtonElement;
    const longPress = mountLongPress(go, {
      label: i18n.t('shell.hotGo'),
      subline: over ? undefined : i18n.t('shell.holdConfirm'),
      keepPressing: i18n.t('shell.holdKeep'),
      onLongPress: () => { if (!over) done(true); },
      style: opts.style,
    });
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') done(false); };
    function done(ok: boolean): void {
      if (settled) return;
      settled = true;
      longPress.destroy();
      doc.removeEventListener('keydown', onKey);
      scrim.remove();
      resolve(ok);
    }
    scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) done(false); });
    doc.addEventListener('keydown', onKey);
    (scrim.querySelector('#nq-hot-cancel') as HTMLButtonElement).addEventListener('click', () => done(false));
    (over ? (scrim.querySelector('#nq-hot-cancel') as HTMLButtonElement) : go).focus();
  });
}
