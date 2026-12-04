import { describe, expect, test } from 'bun:test';
import { mountAddressField, renderIdenticon, ADDRESS_FIELD_CSS } from './address-field';
import { CORNER_CONTROL_CSS } from './corner-control';
import { Window } from 'happy-dom';

// Its own DOM: run alone, this file must not lean on globals another test file
// left behind (bun test shares globals across files).
const w = new Window();
for (const key of ['document', 'HTMLElement', 'Event']) {
  (globalThis as unknown as Record<string, unknown>)[key] = (w as unknown as Record<string, unknown>)[key];
}

const VALID = 'NQ60 R21B PBC5 A01G 5KJU FHER 1XVU 8RAK U67S';

describe('mountAddressField', () => {
  test('mounts the wallet field shape: wrapper, rules, 3-row textarea with NQ placeholder', () => {
    const host = document.createElement('div');
    const h = mountAddressField(host, { ariaLabel: 'Recipient', injectStyles: false });
    expect(h.el.className).toBe('nq-cc-addr-field');
    expect(h.el.querySelector('.nq-cc-addr-rules')).not.toBeNull();
    expect(Number(h.input.rows)).toBe(3);
    expect(h.input.placeholder).toBe('NQ');
    expect(h.input.getAttribute('aria-label')).toBe('Recipient');
    h.destroy();
    expect(host.children.length).toBe(0);
  });

  test('formats a prefill into blocks and reports it valid with a compact form', () => {
    const host = document.createElement('div');
    const seen: boolean[] = [];
    const h = mountAddressField(host, { value: VALID.replace(/ /g, '').toLowerCase(), injectStyles: false, onChange: (s) => seen.push(s.valid) });
    expect(h.input.value.replace(/\n/g, ' ')).toBe(VALID);
    expect(h.state()).toEqual({ formatted: h.input.value, compact: VALID.replace(/ /g, ''), valid: true });
    expect(seen).toEqual([true]);
  });

  test('a partial or wrong-checksum address is not valid', () => {
    const host = document.createElement('div');
    const h = mountAddressField(host, { injectStyles: false });
    h.setValue('NQ60 R21B');
    expect(h.state().valid).toBe(false);
    h.setValue(VALID.replace('U67S', 'U67T'));
    expect(h.state().valid).toBe(false);
  });

  test('readOnly holds a fixed address', () => {
    const h = mountAddressField(document.createElement('div'), { value: VALID, readOnly: true, injectStyles: false });
    expect(h.input.readOnly).toBe(true);
  });

  test('the mini wallet ships the same field CSS, so the two cannot drift', () => {
    expect(ADDRESS_FIELD_CSS).toContain('.nq-cc-addr-field {');
    expect(ADDRESS_FIELD_CSS).toContain('.nq-cc-addr-rules {');
    expect(CORNER_CONTROL_CSS).toContain(ADDRESS_FIELD_CSS.trim());
  });
});

describe('renderIdenticon', () => {
  test('is self-sized and starts on the placeholder hexagon', () => {
    const el = renderIdenticon(VALID, 40);
    expect(el.style.width).toBe('40px');
    expect(el.style.height).toBe('40px');
    expect(el.querySelector('img')!.getAttribute('src')!.startsWith('data:image/svg+xml')).toBe(true);
  });

  test('a valid address gets its face, an invalid one never asks for one', async () => {
    const asked: string[] = [];
    const resolve = async (a: string) => { asked.push(a); return 'data:image/png;base64,FACE'; };
    const good = renderIdenticon(VALID, 36, { resolve });
    const bad = renderIdenticon('NQ00 NOPE', 36, { resolve });
    const badWrongSum = renderIdenticon(VALID.replace('U67S', 'U67T'), 36, { resolve });
    await new Promise((r) => setTimeout(r, 0));
    expect(asked).toEqual([VALID]);
    expect(good.querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,FACE');
    expect(bad.querySelector('img')!.getAttribute('src')!.startsWith('data:image/svg+xml')).toBe(true);
    expect(badWrongSum.querySelector('img')!.getAttribute('src')!.startsWith('data:image/svg+xml')).toBe(true);
  });
});
