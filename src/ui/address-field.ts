// The wallet's recipient field and identicon, exported for a host that builds
// its own send-shaped form (nimiq.cool's pool join is a staking transaction, so
// it cannot reuse the mini wallet's send view, but it should look like it).
//
// ONE source for the field: the mini wallet's send view mounts the same
// classes and the same ADDRESS_FIELD_CSS, so the two cannot drift. The classes
// keep their nq-cc- prefix for that reason; every colour reads a --nq-cc-*
// variable with a Nimiq fallback, so the field works outside the menu too.

import { isValidNimAddress, compactNimAddress } from '../format/address';
import { reformatInPlace } from './address-input';
import { identiconUrl, PLACEHOLDER_SVG } from './profile';
import { injectStyle, type StyleInjection } from './style-inject';

export const ADDRESS_FIELD_CSS = `
/* Recipient: nine four-char blocks in a 3x3 grid, the wallet's send-modal field
   scaled to this menu. One textarea holding a 14-character line per row
   ("XXXX XXXX XXXX"), so the blocks sit at fixed FRACTIONS of the line in any
   monospace font. Everything below is in ch for that reason: a px or rem
   geometry drifts the moment Fira Mono is missing and the fallback's advance
   differs, which is the documented cause of address grids looking wonky.

   Inset box-shadow for the border, never border (rule 1). */
.nq-cc-addr-field { position:relative; border-radius:8px; padding:7px 0;
  /* The block gap, ONE declaration read by the text and by the tick rules.
     EXTRA space on top of the one space between blocks. v0.33 measured the
     wallet's field: a plain "XXXX XXXX XXXX" line, one space between blocks,
     a 15px advance on a 390px sheet. By share that is 17px Fira Mono with no
     extra gap in a field 58.5% of the card (159px), where the old 4ch gap at
     14px needed 204px (75%). Bigger type in a narrower field. */
  --nq-cc-addr-gap:0ch;
  width:100%; max-width:159px; margin-inline:auto; box-sizing:border-box;
  background:var(--nq-cc-input-bg, var(--nq-cc-card-bg, #fff));
  box-shadow:inset 0 0 0 2px color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 12%, transparent);
  transition:box-shadow .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-addr-field:focus-within { box-shadow:inset 0 0 0 2px var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); }
/* A formatted line is 14 characters plus two block gaps. The gap is
   WORD-SPACING rather than a bigger font or letter-spacing, because the
   reference is tight four-character blocks separated by air: widening the
   letters would space the characters inside a block too, and the four
   characters of a block read as one unit. */
.nq-cc-addr-input { display:block; margin:0 auto; padding:0; border:none;
  width:calc(14ch + 2 * var(--nq-cc-addr-gap));
  word-spacing:var(--nq-cc-addr-gap);
  outline:none; resize:none; overflow:hidden; background:transparent;
  font-family:'Fira Mono',ui-monospace,monospace; font-size:17px; line-height:28px;
  /* LEFT, not centred. A full address fills the field exactly, so this only
     moves a partial one and the placeholder, and those are the two states that
     were wrong: the wallet's "NQ" sits at the start of the first cell and ours
     floated in the middle of the box. */
  text-transform:uppercase; text-align:left;
  color:var(--nq-cc-input-fg, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348))); }
.nq-cc-addr-input::placeholder { opacity:.32; }
/* The separators, drawn on ONE element behind the text so the textarea keeps a
   single caret and a single selection.

   The column rules sit in the two gaps between blocks, at characters 4.5 and
   9.5 of the 14-character line, which is 2.5ch either side of centre. This
   element must carry the same font as the textarea, or its ch unit is Mulish's
   and the rules land in the middle of the text.
   NOTE: this block is a JS template literal, so it must never contain a
   backtick. Writing ch in code quotes here is what broke the build once. */
.nq-cc-addr-rules { position:absolute; inset:7px 0; pointer-events:none;
  font-family:'Fira Mono',ui-monospace,monospace; font-size:17px;
  --nq-cc-addr-rule:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 10%, transparent);
  /* Block 1 ends at char 4 and block 2 starts at char 5 plus the gap, so the
     gap centre is 2.5ch + half a gap either side of the line's centre. Derived
     rather than eyeballed, so changing the gap moves the rules with it. */
  --nq-cc-addr-rule-x:calc(2.5ch + var(--nq-cc-addr-gap) / 2);
  /* Six ticks, two columns by three rows, each one line tall and centred in
     its row. A full-height rule turns the field into a table with nine cells;
     the wallet's ticks read as separators inside one field, which is what it
     is. */
  --nq-cc-addr-tick:1px 16px;
  background:
    linear-gradient(var(--nq-cc-addr-rule), var(--nq-cc-addr-rule)) calc(50% - var(--nq-cc-addr-rule-x)) 16.667%/var(--nq-cc-addr-tick) no-repeat,
    linear-gradient(var(--nq-cc-addr-rule), var(--nq-cc-addr-rule)) calc(50% + var(--nq-cc-addr-rule-x)) 16.667%/var(--nq-cc-addr-tick) no-repeat,
    linear-gradient(var(--nq-cc-addr-rule), var(--nq-cc-addr-rule)) calc(50% - var(--nq-cc-addr-rule-x)) 50%/var(--nq-cc-addr-tick) no-repeat,
    linear-gradient(var(--nq-cc-addr-rule), var(--nq-cc-addr-rule)) calc(50% + var(--nq-cc-addr-rule-x)) 50%/var(--nq-cc-addr-tick) no-repeat,
    linear-gradient(var(--nq-cc-addr-rule), var(--nq-cc-addr-rule)) calc(50% - var(--nq-cc-addr-rule-x)) 83.333%/var(--nq-cc-addr-tick) no-repeat,
    linear-gradient(var(--nq-cc-addr-rule), var(--nq-cc-addr-rule)) calc(50% + var(--nq-cc-addr-rule-x)) 83.333%/var(--nq-cc-addr-tick) no-repeat,
    linear-gradient(var(--nq-cc-addr-rule), var(--nq-cc-addr-rule)) 50% 33.333%/calc(100% - 12px) 1px no-repeat,
    linear-gradient(var(--nq-cc-addr-rule), var(--nq-cc-addr-rule)) 50% 66.667%/calc(100% - 12px) 1px no-repeat; }
`;

const STYLE_ID = 'nimiq-shell-address-field-style';

export interface AddressFieldState {
  /** What the field shows: "NQ07 0000 ..." blocks, upper-cased. */
  formatted: string;
  /** No spaces, upper-cased: the form a node or a Hub call takes. */
  compact: string;
  /** Passes the IBAN checksum. False while partial. */
  valid: boolean;
}

export interface AddressFieldOptions extends StyleInjection {
  /** Prefill, in any spacing. Formatted on mount. */
  value?: string;
  /** Default "NQ", the wallet's own placeholder. */
  placeholder?: string;
  /** The textarea's aria-label. Pass a translated "Recipient". */
  ariaLabel?: string;
  /** Show a fixed address (a pool's) that the user cannot edit. */
  readOnly?: boolean;
  /** Every edit, after formatting. */
  onChange?: (state: AddressFieldState) => void;
}

export interface AddressFieldHandle {
  /** The .nq-cc-addr-field wrapper. */
  readonly el: HTMLElement;
  readonly input: HTMLTextAreaElement;
  state(): AddressFieldState;
  /** Replace the value (formatted). Fires onChange. */
  setValue(value: string): void;
  focus(): void;
  destroy(): void;
}

function stateOf(text: string): AddressFieldState {
  const compact = compactNimAddress(text).toUpperCase();
  return { formatted: text, compact, valid: isValidNimAddress(compact) };
}

/** Mount the wallet's 3x3 recipient field into `target`. */
export function mountAddressField(target: HTMLElement, options: AddressFieldOptions = {}): AddressFieldHandle {
  injectStyle(STYLE_ID, ADDRESS_FIELD_CSS, options);
  const doc = target.ownerDocument;
  const wrap = doc.createElement('div');
  wrap.className = 'nq-cc-addr-field';
  const rules = doc.createElement('span');
  rules.className = 'nq-cc-addr-rules';
  wrap.appendChild(rules);
  const input = doc.createElement('textarea');
  input.className = 'nq-cc-addr-input';
  input.rows = 3;
  input.placeholder = options.placeholder ?? 'NQ';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.readOnly = options.readOnly === true;
  if (options.ariaLabel) input.setAttribute('aria-label', options.ariaLabel);
  wrap.appendChild(input);
  target.appendChild(wrap);

  const emit = (): void => options.onChange?.(stateOf(input.value));
  const onInput = (): void => { reformatInPlace(input); emit(); };
  // Enter would add a fourth line to a three-line field.
  const onKey = (e: KeyboardEvent): void => { if (e.key === 'Enter') e.preventDefault(); };
  input.addEventListener('input', onInput);
  input.addEventListener('keydown', onKey);

  function setValue(value: string): void {
    input.value = value;
    // reformatInPlace moves the caret, which focuses nothing but does need a
    // live selection; a detached or read-only field formats the same way.
    reformatInPlace(input);
    emit();
  }
  if (options.value) setValue(options.value);

  return {
    el: wrap,
    input,
    state: () => stateOf(input.value),
    setValue,
    focus: () => input.focus(),
    destroy: () => {
      input.removeEventListener('input', onInput);
      input.removeEventListener('keydown', onKey);
      wrap.remove();
    },
  };
}

/** A self-sized identicon for `address`: the neutral hexagon at once, then the
 *  real @nimiq/iqons face when that optional peer resolves. Never throws. An
 *  invalid address keeps the placeholder, because a face is a validity signal
 *  in the wallet and must never appear for an address that is not real.
 *  The face needs @nimiq/iqons resolvable from the host's bundle (bun or vite
 *  resolve the optional peer, as nimiq.cool's does). A page that loads the
 *  shell from the CDN with no bundler keeps the placeholder hexagon. */
export interface RenderIdenticonOptions {
  /** The document to build in. Default: the global document. */
  doc?: Document;
  /** Swap the face resolver (a host with its own identicons, or a test).
   *  Default: @nimiq/iqons via the shell's optional-peer import. */
  resolve?: (address: string) => Promise<string>;
}

export function renderIdenticon(address: string, sizePx = 36, opts: RenderIdenticonOptions = {}): HTMLElement {
  const doc = opts.doc ?? document;
  const box = doc.createElement('span');
  box.className = 'nq-identicon';
  box.style.display = 'inline-block';
  box.style.width = `${sizePx}px`;
  box.style.height = `${sizePx}px`;
  const img = doc.createElement('img');
  img.alt = '';
  img.src = PLACEHOLDER_SVG;
  img.style.display = 'block';
  img.style.width = '100%';
  img.style.height = '100%';
  box.appendChild(img);
  if (isValidNimAddress(address)) {
    void (opts.resolve ?? identiconUrl)(address).then((url) => { img.src = url; }, () => {});
  }
  return box;
}
