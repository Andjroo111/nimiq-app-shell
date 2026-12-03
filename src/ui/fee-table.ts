// The fleet fee table: the four rows of the fee rule, the same on every site
// (Andrew yes, 2026-12-03). Data from src/fees/rule.ts, words from the shell
// locales, so a site cannot drift from the rule by retyping it.
//
// Every cell is textContent. The member's own column is marked when `level` is
// given, so "what do I pay" is answered without reading the whole grid.

import type { I18n } from '../i18n';
import { FEE_TABLE, fmtFeeBps, type MemberLevel } from '../fees/rule';
import { injectStyle, type StyleInjection } from './style-inject';

export const FEE_TABLE_CSS = `
.nq-fees { width:100%; border-collapse:collapse; font-family:'Mulish',system-ui,sans-serif; font-size:13px; line-height:1.3;
  color:var(--nq-fees-fg, inherit); }
.nq-fees th, .nq-fees td { padding:8px 6px; text-align:left; vertical-align:top;
  border-bottom:1px solid color-mix(in srgb, currentColor 12%, transparent); }
.nq-fees thead th { font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:.04em;
  color:color-mix(in srgb, currentColor 55%, transparent); }
.nq-fees tbody th { font-weight:600; }
.nq-fees td { font-weight:700; white-space:nowrap; }
.nq-fees .nq-fees-base { display:block; font-weight:600; white-space:normal;
  color:color-mix(in srgb, currentColor 60%, transparent); }
.nq-fees [data-mine] { background:color-mix(in srgb, var(--nq-fees-accent, var(--nimiq-light-blue, #0582ca)) 9%, transparent); }
.nq-fees-notice { margin:8px 6px 0; font-family:'Mulish',system-ui,sans-serif; font-size:12px; font-weight:600;
  color:color-mix(in srgb, var(--nq-fees-fg, currentColor) 60%, transparent); }
`;

const STYLE_ID = 'nimiq-shell-fee-table-style';

export interface FeeTableOptions extends StyleInjection {
  i18n: I18n;
  /** The reader's level, to mark their column. Omit for a neutral table. */
  level?: MemberLevel;
  /** Show the 30 days notice line under the table. Default true. */
  notice?: boolean;
}

export interface FeeTableHandle {
  el: HTMLDivElement;
  setLevel(level: MemberLevel | undefined): void;
  destroy(): void;
}

export function mountFeeTable(target: HTMLElement, o: FeeTableOptions): FeeTableHandle {
  injectStyle(STYLE_ID, FEE_TABLE_CSS, o);
  const { i18n } = o;
  let level = o.level;
  const root = document.createElement('div');
  root.className = 'nq-fees-wrap';
  target.appendChild(root);

  function cell(tag: 'th' | 'td', row: HTMLElement, text: string, col: number, scope?: string): HTMLElement {
    const c = document.createElement(tag);
    c.textContent = text;
    if (scope) c.setAttribute('scope', scope);
    if (level !== undefined && col === level + 1) c.setAttribute('data-mine', '');
    row.appendChild(c);
    return c;
  }

  function render(): void {
    root.textContent = '';
    const lang = i18n.getLanguage();
    const table = document.createElement('table');
    table.className = 'nq-fees';
    const head = document.createElement('tr');
    cell('th', head, i18n.t('shell.feeYouAre'), -1, 'col');
    cell('th', head, i18n.t('shell.fee'), 1, 'col');
    cell('th', head, i18n.t('shell.feeLevel1'), 2, 'col');
    cell('th', head, i18n.t('shell.feeLevel2'), 3, 'col');
    table.createTHead().appendChild(head);
    const body = table.createTBody();
    for (const r of FEE_TABLE) {
      const tr = document.createElement('tr');
      tr.dataset.kind = r.kind;
      cell('th', tr, i18n.t(r.labelKey), -1, 'row');
      r.bps.forEach((bps, i) => {
        const same = i > 0 && !r.flat && bps === r.bps[0] && bps !== 0;
        const c = cell('td', tr, same ? i18n.t('shell.feeSame') : bps === 0 ? '0' : fmtFeeBps(bps, lang), i + 1);
        if (i === 0 && r.baseKey && bps !== 0) {
          const base = document.createElement('span');
          base.className = 'nq-fees-base';
          base.textContent = i18n.t(r.baseKey);
          c.appendChild(base);
        }
      });
      body.appendChild(tr);
    }
    root.appendChild(table);
    if (o.notice !== false) {
      const p = document.createElement('p');
      p.className = 'nq-fees-notice';
      p.textContent = i18n.t('shell.feeNotice');
      root.appendChild(p);
    }
  }

  render();
  const unsub = i18n.onChange(() => render());
  return {
    el: root,
    setLevel(next) { level = next; render(); },
    destroy() { unsub(); root.remove(); },
  };
}
