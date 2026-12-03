import { describe, expect, test } from 'bun:test';
import { cdnUrl, firstPinRef, pinToCommit, refToVersion } from './cdn-pin';

const SHA = '0cdbf14df4d545a4318246c491b4b9a3ca689a2b';
const OLD = 'f'.repeat(40);
const tagged = `import { x } from 'https://cdn.jsdelivr.net/gh/Andjroo111/nimiq-app-shell@v0.35.1/dist/app-shell.js';`;
const pinned = `import { x } from 'https://cdn.jsdelivr.net/gh/Andjroo111/nimiq-app-shell@${OLD}/dist/app-shell.js';`;

describe('CDN apps pin the shell by commit', () => {
  test('a tag pin is rewritten to the commit', () => {
    expect(pinToCommit(tagged, SHA)).toBe(tagged.replace('@v0.35.1', `@${SHA}`));
  });
  test('a commit pin moves to the new commit', () => {
    expect(pinToCommit(pinned, SHA)).toContain(`@${SHA}/dist/app-shell.js`);
    expect(pinToCommit(pinned, SHA)).not.toContain(OLD);
  });
  test('every pin in a file moves, and nothing else does', () => {
    const page = `${tagged}\n<!-- nimiq-app-shell@v0.20.0 in a note -->\n${pinned}\n`;
    const out = pinToCommit(page, SHA);
    expect(out.match(new RegExp(SHA, 'g'))?.length).toBe(2);
    expect(out).toContain('nimiq-app-shell@v0.20.0 in a note');
  });
  test('a short or non-hex sha is refused, never written', () => {
    expect(() => pinToCommit(tagged, 'v0.35.2')).toThrow();
    expect(() => pinToCommit(tagged, SHA.slice(0, 7))).toThrow();
  });
  test('the first pin is read whether it is a tag or a commit', () => {
    expect(firstPinRef(tagged)).toBe('v0.35.1');
    expect(firstPinRef(pinned)).toBe(OLD);
    expect(firstPinRef('no pin here')).toBeNull();
    expect(firstPinRef(tagged)).toBe('v0.35.1'); // global regex state does not leak between calls
  });
  test('a commit reads as the release tag on it, or null', () => {
    expect(refToVersion('v0.35.1', () => [])).toBe('v0.35.1');
    expect(refToVersion(SHA, () => ['v0.35.2', 'not-a-release'])).toBe('v0.35.2');
    expect(refToVersion(SHA, () => [])).toBeNull();
  });
  test('the URL is the dist bundle at that ref', () => {
    expect(cdnUrl(SHA)).toBe(`https://cdn.jsdelivr.net/gh/Andjroo111/nimiq-app-shell@${SHA}/dist/app-shell.js`);
  });
});
