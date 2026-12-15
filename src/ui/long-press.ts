// Press-and-hold confirmation button, ported from Nimiq's LongPressButton.vue
// (nimiq/vue3-components) to plain TypeScript with no Vue dependency.
//
// Two nested mix-blend-modes (lighten on the mask, difference on the white
// indicator) invert the button labels over the filling pill so the button's
// own background shines through the text without introducing a new palette.
// Both labels and the optional subline stay mounted so the button never shifts
// size during a hold.

import { injectStyle, type StyleInjection } from './style-inject';

const LONG_PRESS_STYLE_ID = 'nimiq-shell-long-press-style';
const DEFAULT_DURATION_MS = 3000;
const DEFAULT_KEEP_PRESSING = 'Keep pressing\u2026';

export const LONG_PRESS_CSS = `
.nq-lp {
  --nq-lp-label-height: 20px;
  --nq-lp-subline-height: 20px;
  --nq-lp-duration: 3000ms;
  --nq-lp-release-time: min(300ms, var(--nq-lp-duration));
  contain: layout style;
  padding: 0;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  touch-action: manipulation;
}
.nq-lp-mask {
  box-sizing: border-box;
  contain: layout paint style;
  position: relative;
  display: flex;
  width: 100%;
  height: 100%;
  min-height: inherit;
  padding: 10px 52px;
  border-radius: inherit;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  mix-blend-mode: lighten;
}
.nq-lp-indicator {
  contain: layout paint style;
  position: absolute; /* no left: it grows from the centre, as Nimiq's does */
  width: 0;
  max-height: calc(100% - 12px);
  border-radius: 999px;
  overflow: hidden;
  background: #fff;
  mix-blend-mode: difference;
  transition: width var(--nq-lp-release-time) ease-out;
  pointer-events: none;
}
.nq-lp.nq-lp-pressed .nq-lp-indicator {
  width: calc(100% - 12px);
  transition-duration: var(--nq-lp-duration);
}
.nq-lp-indicator::after {
  contain: size layout paint style;
  content: '';
  display: block;
  padding-top: 100%;
}
.nq-lp-label,
.nq-lp-subline {
  contain: style;
  white-space: nowrap;
  transition-property: color, margin;
  transition-timing-function: var(--nimiq-ease, cubic-bezier(.25, 0, 0, 1));
}
.nq-lp-label:not(.nq-lp-show),
.nq-lp-subline:not(.nq-lp-show) {
  color: rgba(255, 255, 255, 0);
}
.nq-lp-label {
  --nq-lp-center-offset: calc(var(--nq-lp-subline-height) / 2 - 1px);
  line-height: var(--nq-lp-label-height);
  color: #fff;
  transition-duration: var(--nq-lp-release-time);
}
.nq-lp-label.nq-lp-center {
  transition-duration: 500ms, 1000ms;
}
.nq-lp-primary.nq-lp-center {
  margin-top: var(--nq-lp-center-offset);
}
.nq-lp-prompt {
  --nq-lp-extra-margin: calc((var(--nq-lp-label-height) - 20px) / 2);
  margin-top: calc(-1 * var(--nq-lp-label-height) + var(--nq-lp-extra-margin));
  margin-bottom: var(--nq-lp-extra-margin);
}
.nq-lp-prompt.nq-lp-center {
  margin-bottom: calc(-1 * var(--nq-lp-center-offset) + var(--nq-lp-extra-margin));
}
.nq-lp-subline {
  font-size: 14px;
  font-weight: 600;
  line-height: var(--nq-lp-subline-height);
  letter-spacing: normal;
  text-transform: none;
  color: rgba(255, 255, 255, .7);
  transition-duration: 1000ms;
}
.nq-lp-subline.nq-lp-show {
  transition-duration: var(--nq-lp-release-time);
}
`;

export interface LongPressTimers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
}

export interface LongPressOptions {
  /** Resting button label. */
  label: string;
  /** Optional helper line shown under the label when not pressed. */
  subline?: string;
  /** Label shown after 40% of the hold duration. Default "Keep pressing\u2026". */
  keepPressing?: string;
  /** Hold duration in milliseconds. Default 3000. */
  duration?: number;
  /** Fired once per hold when the button is held for the full duration. */
  onLongPress: () => void;
  /** Style injection options (strict-CSP nonce or opt-out). */
  style?: StyleInjection;
  /** Optional timer hooks for deterministic tests. */
  timers?: LongPressTimers;
}

export interface LongPressHandle {
  destroy(): void;
}

function isConfirmKey(e: KeyboardEvent): boolean {
  return e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar';
}

export function mountLongPress(button: HTMLButtonElement, opts: LongPressOptions): LongPressHandle {
  const doc = button.ownerDocument;
  const win = doc.defaultView;
  const duration = Math.max(0, opts.duration ?? DEFAULT_DURATION_MS);
  const keepPressing = opts.keepPressing ?? DEFAULT_KEEP_PRESSING;

  const schedule = (fn: () => void, ms: number): unknown =>
    opts.timers ? opts.timers.setTimeout(fn, ms) : globalThis.setTimeout(fn, ms);
  const cancel = (id: unknown): void => {
    if (opts.timers) opts.timers.clearTimeout(id);
    else globalThis.clearTimeout(id as ReturnType<typeof setTimeout>);
  };

  injectStyle(LONG_PRESS_STYLE_ID, LONG_PRESS_CSS, opts.style ?? {}, doc);
  button.classList.add('nq-lp');
  button.style.setProperty('--nq-lp-duration', `${duration}ms`);

  const mask = doc.createElement('span');
  mask.className = 'nq-lp-mask';

  const indicator = doc.createElement('span');
  indicator.className = 'nq-lp-indicator';
  indicator.setAttribute('aria-hidden', 'true');

  const primaryLabel = doc.createElement('span');
  primaryLabel.className = 'nq-lp-label nq-lp-primary nq-lp-show';
  primaryLabel.textContent = opts.label;

  const promptLabel = doc.createElement('span');
  promptLabel.className = 'nq-lp-label nq-lp-prompt';
  promptLabel.textContent = keepPressing;
  promptLabel.setAttribute('aria-hidden', 'true');

  mask.appendChild(indicator);
  mask.appendChild(primaryLabel);
  mask.appendChild(promptLabel);

  let sublineEl: HTMLSpanElement | null = null;
  if (opts.subline) {
    sublineEl = doc.createElement('span');
    sublineEl.className = 'nq-lp-subline nq-lp-show';
    sublineEl.textContent = opts.subline;
    mask.appendChild(sublineEl);
  }

  button.textContent = '';
  button.appendChild(mask);

  let destroyed = false;
  let pressed = false;
  let fired = false;
  let keepTimer: { id: unknown } | null = null;
  let longTimer: { id: unknown } | null = null;

  function clearTimers(): void {
    if (keepTimer !== null) {
      cancel(keepTimer.id);
      keepTimer = null;
    }
    if (longTimer !== null) {
      cancel(longTimer.id);
      longTimer = null;
    }
  }

  function resetVisuals(): void {
    button.classList.remove('nq-lp-pressed');
    primaryLabel.classList.add('nq-lp-show');
    primaryLabel.removeAttribute('aria-hidden');
    primaryLabel.classList.remove('nq-lp-center');
    promptLabel.classList.remove('nq-lp-show');
    promptLabel.setAttribute('aria-hidden', 'true');
    promptLabel.classList.remove('nq-lp-center');
    if (sublineEl) sublineEl.classList.add('nq-lp-show');
  }

  function start(): void {
    if (destroyed || pressed || button.disabled) return;
    pressed = true;
    fired = false;
    button.classList.add('nq-lp-pressed');
    if (sublineEl) {
      primaryLabel.classList.add('nq-lp-center');
      promptLabel.classList.add('nq-lp-center');
      sublineEl.classList.remove('nq-lp-show');
    }
    keepTimer = {
      id: schedule(() => {
        keepTimer = null;
        if (destroyed || !pressed || button.disabled) return;
        primaryLabel.classList.remove('nq-lp-show');
        primaryLabel.setAttribute('aria-hidden', 'true');
        promptLabel.classList.add('nq-lp-show');
        promptLabel.removeAttribute('aria-hidden');
      }, duration * 0.4),
    };
    longTimer = {
      id: schedule(() => {
        longTimer = null;
        if (destroyed || !pressed || fired || button.disabled) return;
        fired = true;
        opts.onLongPress();
      }, duration),
    };
  }

  function release(): void {
    if (!pressed && keepTimer === null && longTimer === null) return;
    clearTimers();
    pressed = false;
    fired = false;
    resetVisuals();
  }

  const onPointerDown = (e: PointerEvent): void => {
    if (typeof e.button === 'number' && e.button !== 0) return;
    if (destroyed || button.disabled) return;
    e.preventDefault();
    start();
  };

  const onMouseDown = (e: MouseEvent): void => {
    if (e.button !== 0) return;
    if (destroyed || button.disabled) return;
    e.preventDefault();
    start();
  };

  const onTouchStart = (e: TouchEvent): void => {
    if (destroyed || button.disabled) return;
    e.preventDefault();
    start();
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (!isConfirmKey(e)) return;
    e.preventDefault();
    if (e.repeat) return;
    start();
  };

  const onKeyUp = (e: KeyboardEvent): void => {
    if (!isConfirmKey(e)) return;
    release();
  };

  const onRelease = (): void => {
    release();
  };

  const onVisibilityChange = (): void => {
    if (doc.hidden || doc.visibilityState === 'hidden') release();
  };

  const onContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  const blockClickOrSubmit = (e: Event): void => {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  };

  button.addEventListener('pointerdown', onPointerDown);
  button.addEventListener('mousedown', onMouseDown);
  button.addEventListener('touchstart', onTouchStart, { passive: false });
  button.addEventListener('pointerup', onRelease);
  button.addEventListener('pointercancel', onRelease);
  button.addEventListener('mouseup', onRelease);
  button.addEventListener('touchend', onRelease);
  button.addEventListener('touchcancel', onRelease);
  button.addEventListener('keydown', onKeyDown);
  button.addEventListener('keyup', onKeyUp);
  button.addEventListener('blur', onRelease);
  button.addEventListener('contextmenu', onContextMenu);
  button.addEventListener('click', blockClickOrSubmit);
  button.addEventListener('submit', blockClickOrSubmit);

  doc.addEventListener('pointerup', onRelease);
  doc.addEventListener('pointercancel', onRelease);
  doc.addEventListener('mouseup', onRelease);
  doc.addEventListener('visibilitychange', onVisibilityChange);
  win?.addEventListener('blur', onRelease);

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    clearTimers();
    pressed = false;
    fired = false;
    resetVisuals();
    button.removeEventListener('pointerdown', onPointerDown);
    button.removeEventListener('mousedown', onMouseDown);
    button.removeEventListener('touchstart', onTouchStart);
    button.removeEventListener('pointerup', onRelease);
    button.removeEventListener('pointercancel', onRelease);
    button.removeEventListener('mouseup', onRelease);
    button.removeEventListener('touchend', onRelease);
    button.removeEventListener('touchcancel', onRelease);
    button.removeEventListener('keydown', onKeyDown);
    button.removeEventListener('keyup', onKeyUp);
    button.removeEventListener('blur', onRelease);
    button.removeEventListener('contextmenu', onContextMenu);
    button.removeEventListener('click', blockClickOrSubmit);
    button.removeEventListener('submit', blockClickOrSubmit);

    doc.removeEventListener('pointerup', onRelease);
    doc.removeEventListener('pointercancel', onRelease);
    doc.removeEventListener('mouseup', onRelease);
    doc.removeEventListener('visibilitychange', onVisibilityChange);
    win?.removeEventListener('blur', onRelease);
  }

  return { destroy };
}
