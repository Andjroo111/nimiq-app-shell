import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const corner = readFileSync(join(import.meta.dir, 'corner-control.ts'), 'utf8');
const sheet = readFileSync(join(import.meta.dir, 'sheet-frame.ts'), 'utf8');

describe('menu shadow', () => {
  test('the default menu shadow blurs at most 20px', () => {
    // Android Chrome 133 and the MetaMask WebView painted the menu with a 28px
    // blur as a second icon strip over the header and a see-through middle.
    // 20px and below painted clean on the same emulator (2026-12-20).
    const rule = corner.slice(corner.indexOf('.nq-cc-menu { position:absolute;'));
    const m = /box-shadow:var\(--nq-cc-menu-shadow, 0 4px (\d+)px /.exec(rule.slice(0, rule.indexOf('}')));
    expect(m).not.toBeNull();
    expect(Number(m?.[1])).toBeLessThanOrEqual(20);
  });

  test('the default sheet shadow blurs at most 20px', () => {
    // The sheet card scrolls with a sticky close button, the same setup that
    // broke the 28px menu on Android Chrome 133.
    const rule = sheet.slice(sheet.indexOf('.nq-sheet-card { box-sizing:border-box; position:relative;'));
    const m = /box-shadow:var\(--nq-cc-menu-shadow, 0 4px (\d+)px /.exec(rule.slice(0, rule.indexOf('}')));
    expect(m).not.toBeNull();
    expect(Number(m?.[1])).toBeLessThanOrEqual(20);
  });
});
