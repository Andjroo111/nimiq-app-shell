import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STAR_ICON } from './rate-app';

const corner = readFileSync(join(import.meta.dir, 'corner-control.ts'), 'utf8');
const evm = readFileSync(join(import.meta.dir, 'evm-section.ts'), 'utf8');
const wallet = corner.slice(corner.indexOf('const WALLET_ICON ='), corner.indexOf("</svg>';", corner.indexOf('const WALLET_ICON =')));

describe('menu: one icon column, one label column, solid glyphs', () => {
  test("Rate, Report and Switch take the wallet rows' 28px column, 12px before the label", () => {
    // Wallet rows: 28px mark, 12px gap, inside a section padded 4px further in.
    expect(evm).toContain('.nq-cc-evm-mark { display:flex; align-items:center; justify-content:center; flex:none; width:28px;');
    expect(evm).toMatch(/\.nq-cc-evm-row \{[^}]*gap:12px;/);
    // Our rows: 8px row gap + 4px either side of a 28px slot lands on the same x.
    expect(corner).toMatch(/\.nq-cc-row \{[^}]*gap:8px;/);
    expect(corner).toMatch(/\.nq-cc-cashlink-slot \{[^}]*justify-content:center; width:28px;[^}]*margin:0 4px;/);
  });

  test('the star is Nimiq `star`, solid, at 16px', () => {
    expect(STAR_ICON).toContain('viewBox="0 0 12 12"');
    expect(STAR_ICON).toContain('fill="currentColor"');
    expect(STAR_ICON).toContain('M5.886 10.22a.23.23 0 01.227 0l2.875 1.618');
    expect(STAR_ICON).not.toContain('stroke');
    expect(corner).toContain('.nq-cc-rate .nq-cc-cashlink-slot svg { width:16px; height:16px; }');
  });

  test('the bug is drawn about 18px in the strip cell', () => {
    expect(corner).toContain('.nq-cc-cell-report .nq-cc-cell-icon svg { width:18.9px; height:17.5px; }');
  });

  test('the wallet card is the solid duotone card, striped with no id to collide across rows', () => {
    expect(wallet).toContain('M23.749 5.637c.164.241.251.526.251.818v9.818H0V6.455');
    expect(wallet).toContain('M0 16.273h24v1.818');
    expect(wallet).toContain('fill-rule="evenodd"');
    expect(wallet).toContain('M0 8.1h24v3.2H0z');
    expect(wallet).not.toMatch(/\bid=|<mask|stroke/);
    expect(corner).toContain('.nq-cc-evm-mark .nq-cc-wallet-glyph { width:17px; height:10.3px; }');
  });
});
