import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { LONG_PRESS_CSS, mountLongPress, type LongPressTimers } from './long-press';

interface FakeClock {
  timers: LongPressTimers;
  advance(ms: number): void;
  pendingCount(): number;
}

function createFakeClock(): FakeClock {
  let now = 0;
  let nextId = 0;
  const entries = new Map<number, { fn: () => void; at: number }>();

  const timers: LongPressTimers = {
    setTimeout(fn, ms) {
      const id = nextId++;
      entries.set(id, { fn, at: now + Math.max(0, ms) });
      return id;
    },
    clearTimeout(id) {
      entries.delete(id as number);
    },
  };

  function advance(ms: number): void {
    const target = now + ms;
    while (true) {
      let nextKey: number | null = null;
      let nextEntry: { fn: () => void; at: number } | null = null;
      for (const [id, entry] of entries) {
        if (entry.at <= target && (!nextEntry || entry.at < nextEntry.at)) {
          nextKey = id;
          nextEntry = entry;
        }
      }
      if (nextKey === null || !nextEntry) break;
      now = nextEntry.at;
      entries.delete(nextKey);
      nextEntry.fn();
    }
    now = target;
  }

  return { timers, advance, pendingCount: () => entries.size };
}

function setup(opts?: { subline?: string; duration?: number; disabled?: boolean; style?: { injectStyles?: boolean; styleNonce?: string } }) {
  const w = new Window();
  const doc = w.document as unknown as Document;
  const button = doc.createElement('button');
  button.type = 'button';
  if (opts?.disabled) button.disabled = true;
  doc.body.appendChild(button);
  const clock = createFakeClock();
  let fired = 0;
  const handle = mountLongPress(button, {
    label: 'Add funds',
    subline: opts && 'subline' in opts ? opts.subline : 'Long press to confirm',
    keepPressing: 'Keep pressing…',
    duration: opts?.duration,
    onLongPress: () => { fired++; },
    style: opts?.style,
    timers: clock.timers,
  });
  return { w, doc, button, clock, handle, fired: () => fired };
}

describe('mountLongPress', () => {
  test('full hold fires once, switches label at 40%, and hides subline while held', () => {
    const { w, doc, button, clock, fired } = setup();
    const primary = button.querySelector('.nq-lp-primary')!;
    const prompt = button.querySelector('.nq-lp-prompt')!;
    const subline = button.querySelector('.nq-lp-subline')!;

    expect(primary.textContent).toBe('Add funds');
    expect(prompt.textContent).toBe('Keep pressing…');
    expect(subline.textContent).toBe('Long press to confirm');
    expect(primary.classList.contains('nq-lp-show')).toBe(true);
    expect(prompt.classList.contains('nq-lp-show')).toBe(false);
    expect(subline.classList.contains('nq-lp-show')).toBe(true);

    button.dispatchEvent(new w.PointerEvent('pointerdown', { button: 0 }) as unknown as Event);
    expect(button.classList.contains('nq-lp-pressed')).toBe(true);
    expect(subline.classList.contains('nq-lp-show')).toBe(false);
    expect(primary.classList.contains('nq-lp-center')).toBe(true);

    clock.advance(1199);
    expect(primary.classList.contains('nq-lp-show')).toBe(true);
    expect(prompt.classList.contains('nq-lp-show')).toBe(false);
    expect(fired()).toBe(0);

    clock.advance(1); // 1200ms = 40%
    expect(primary.classList.contains('nq-lp-show')).toBe(false);
    expect(prompt.classList.contains('nq-lp-show')).toBe(true);
    expect(fired()).toBe(0);

    clock.advance(1799); // 2999ms
    expect(fired()).toBe(0);

    clock.advance(1); // 3000ms
    expect(fired()).toBe(1);

    // Staying held never fires a second time
    clock.advance(5000);
    expect(fired()).toBe(1);

    // Releasing resets visuals and allows a subsequent fresh hold
    doc.dispatchEvent(new w.PointerEvent('pointerup') as unknown as Event);
    expect(button.classList.contains('nq-lp-pressed')).toBe(false);
    expect(primary.classList.contains('nq-lp-show')).toBe(true);
    expect(prompt.classList.contains('nq-lp-show')).toBe(false);
    expect(subline.classList.contains('nq-lp-show')).toBe(true);
  });

  test('release at 90% does not fire and cancels pending timers', () => {
    const { w, doc, button, clock, fired } = setup();
    button.dispatchEvent(new w.PointerEvent('pointerdown', { button: 0 }) as unknown as Event);
    clock.advance(2700); // 90%
    expect(fired()).toBe(0);

    doc.dispatchEvent(new w.PointerEvent('pointerup') as unknown as Event);
    expect(button.classList.contains('nq-lp-pressed')).toBe(false);
    expect(clock.pendingCount()).toBe(0);

    clock.advance(5000);
    expect(fired()).toBe(0);
  });

  test('click() and quick tap do not fire and click handlers are stopped', () => {
    const { w, doc, button, clock, fired } = setup();
    let clicked = 0;
    button.addEventListener('click', () => { clicked++; });

    button.click();
    expect(fired()).toBe(0);
    expect(clicked).toBe(0);
    expect(clock.pendingCount()).toBe(0);

    // Quick tap
    button.dispatchEvent(new w.PointerEvent('pointerdown', { button: 0 }) as unknown as Event);
    clock.advance(100);
    doc.dispatchEvent(new w.PointerEvent('pointerup') as unknown as Event);
    clock.advance(5000);
    expect(fired()).toBe(0);
  });

  test('ignores non-left mouse buttons; supports touch and cancels contextmenu', () => {
    const { w, button, clock, fired } = setup();
    button.dispatchEvent(new w.PointerEvent('pointerdown', { button: 2 }) as unknown as Event);
    button.dispatchEvent(new w.MouseEvent('mousedown', { button: 1 }) as unknown as Event);
    expect(button.classList.contains('nq-lp-pressed')).toBe(false);
    expect(clock.pendingCount()).toBe(0);

    const ctx = new w.Event('contextmenu', { cancelable: true }) as unknown as Event;
    button.dispatchEvent(ctx);
    expect(ctx.defaultPrevented).toBe(true);

    // Touch hold + early pointercancel
    button.dispatchEvent(new w.Event('touchstart', { cancelable: true }) as unknown as Event);
    expect(button.classList.contains('nq-lp-pressed')).toBe(true);
    clock.advance(2000);
    button.dispatchEvent(new w.Event('pointercancel') as unknown as Event);
    expect(button.classList.contains('nq-lp-pressed')).toBe(false);
    clock.advance(3000);
    expect(fired()).toBe(0);

    // Full touch hold
    button.dispatchEvent(new w.Event('touchstart', { cancelable: true }) as unknown as Event);
    clock.advance(3000);
    expect(fired()).toBe(1);
  });

  test('keyboard Enter and Space: ignores key repeat before and during hold', () => {
    const { w, button, clock, fired } = setup();

    // Repeat Enter (e.g. still held from opening a sheet) must not start the hold
    const stale = new w.KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true }) as unknown as Event;
    button.dispatchEvent(stale);
    expect(stale.defaultPrevented).toBe(true);
    expect(button.classList.contains('nq-lp-pressed')).toBe(false);
    expect(clock.pendingCount()).toBe(0);

    // Fresh Enter starts the hold
    button.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', repeat: false, cancelable: true }) as unknown as Event);
    expect(button.classList.contains('nq-lp-pressed')).toBe(true);

    // Key repeats mid-hold must not restart the timer
    clock.advance(1500);
    button.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true }) as unknown as Event);
    clock.advance(1000);
    button.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true }) as unknown as Event);
    clock.advance(500); // total 3000ms from fresh press
    expect(fired()).toBe(1);

    button.dispatchEvent(new w.KeyboardEvent('keyup', { key: 'Enter' }) as unknown as Event);
    expect(button.classList.contains('nq-lp-pressed')).toBe(false);

    // Space key early keyup cancels
    button.dispatchEvent(new w.KeyboardEvent('keydown', { key: ' ', repeat: false, cancelable: true }) as unknown as Event);
    clock.advance(2000);
    button.dispatchEvent(new w.KeyboardEvent('keyup', { key: ' ' }) as unknown as Event);
    clock.advance(3000);
    expect(fired()).toBe(1);
  });

  test('blur and page hidden release the hold', () => {
    const { w, doc, button, clock, fired } = setup();

    // Blur mid-hold
    button.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', repeat: false }) as unknown as Event);
    clock.advance(2000);
    button.dispatchEvent(new w.Event('blur') as unknown as Event);
    expect(button.classList.contains('nq-lp-pressed')).toBe(false);
    expect(clock.pendingCount()).toBe(0);
    clock.advance(3000);
    expect(fired()).toBe(0);

    // Window loses focus mid-hold (another app, a system prompt)
    button.dispatchEvent(new w.PointerEvent('pointerdown', { button: 0 }) as unknown as Event);
    clock.advance(2000);
    w.dispatchEvent(new w.Event('blur'));
    expect(button.classList.contains('nq-lp-pressed')).toBe(false);
    expect(clock.pendingCount()).toBe(0);

    // Page hidden mid-hold
    button.dispatchEvent(new w.PointerEvent('pointerdown', { button: 0 }) as unknown as Event);
    clock.advance(2000);
    Object.defineProperty(doc, 'hidden', { value: true, configurable: true });
    doc.dispatchEvent(new w.Event('visibilitychange') as unknown as Event);
    expect(button.classList.contains('nq-lp-pressed')).toBe(false);
    expect(clock.pendingCount()).toBe(0);
    clock.advance(3000);
    expect(fired()).toBe(0);
  });

  test('disabled button never starts or fires mid-hold', () => {
    const { w, button, clock, fired } = setup({ disabled: true });
    button.dispatchEvent(new w.PointerEvent('pointerdown', { button: 0 }) as unknown as Event);
    button.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', repeat: false }) as unknown as Event);
    expect(button.classList.contains('nq-lp-pressed')).toBe(false);
    expect(clock.pendingCount()).toBe(0);
    clock.advance(5000);
    expect(fired()).toBe(0);

    // Re-enable, start hold, then disable mid-hold
    button.disabled = false;
    button.dispatchEvent(new w.PointerEvent('pointerdown', { button: 0 }) as unknown as Event);
    clock.advance(1500);
    button.disabled = true;
    clock.advance(3000);
    expect(fired()).toBe(0);
  });

  test('destroy mid-hold clears timers and prevents firing', () => {
    const { w, button, clock, handle, fired } = setup();
    button.dispatchEvent(new w.PointerEvent('pointerdown', { button: 0 }) as unknown as Event);
    clock.advance(1500);
    expect(clock.pendingCount()).toBe(1);

    handle.destroy();
    expect(clock.pendingCount()).toBe(0);
    expect(button.classList.contains('nq-lp-pressed')).toBe(false);

    clock.advance(5000);
    expect(fired()).toBe(0);

    // Subsequent presses after destroy do nothing
    button.dispatchEvent(new w.PointerEvent('pointerdown', { button: 0 }) as unknown as Event);
    clock.advance(5000);
    expect(fired()).toBe(0);
  });

  test('CSS uses px (no rem), nested mix-blend-modes, and respects style injection options', () => {
    expect(LONG_PRESS_CSS).not.toMatch(/\drem\b/);
    expect(LONG_PRESS_CSS).toContain('mix-blend-mode: lighten');
    expect(LONG_PRESS_CSS).toContain('mix-blend-mode: difference');
    // Nimiq's fill: from the centre, over the hold time, easing out; quick on release
    const fill = LONG_PRESS_CSS.match(/\.nq-lp-indicator \{[^}]*\}/)![0];
    expect(fill).not.toMatch(/\n\s*left:/);
    expect(fill).toContain('transition: width var(--nq-lp-release-time) ease-out');
    expect(LONG_PRESS_CSS).toMatch(/\.nq-lp-pressed \.nq-lp-indicator \{[^}]*transition-duration: var\(--nq-lp-duration\)/);

    const noStyle = setup({ subline: undefined, style: { injectStyles: false } });
    expect(noStyle.doc.querySelector('#nimiq-shell-long-press-style')).toBeNull();
    expect(noStyle.button.querySelector('.nq-lp-subline')).toBeNull();

    const withNonce = setup({ style: { styleNonce: 'csp123' } });
    const el = withNonce.doc.querySelector('#nimiq-shell-long-press-style') as HTMLStyleElement;
    expect(el).not.toBeNull();
    expect(el.getAttribute('nonce')).toBe('csp123');
  });
});
