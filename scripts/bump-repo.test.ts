import { describe, expect, test } from 'bun:test';
import { bumpReadmeText, gateLeftovers, headingDash, localLintUrl, repointScript, stageable, untrackedSet } from './bump-repo';
import { changelogEntry } from './bump-text';

describe('what a bump commits', () => {
  // The v0.43.2 run: party's test gate wrote test-results/.last-run.json and
  // `git add -A` put it in the PR.
  const atStart = untrackedSet('notes/scratch.md\n');
  const beforeGates = untrackedSet('notes/scratch.md\nvendor/nimiq-app-shell-0.43.2.tgz\nvendor/nimiq-app-shell-0.43.2.tgz.sha256\n');
  const afterGates = untrackedSet([...beforeGates, 'test-results/.last-run.json'].join('\n'));

  test('the new vendored tarball and its sha256 are staged', () => {
    expect(stageable(atStart, beforeGates)).toEqual([
      'vendor/nimiq-app-shell-0.43.2.tgz',
      'vendor/nimiq-app-shell-0.43.2.tgz.sha256',
    ]);
  });

  test('a file that was already lying in the checkout is not', () => {
    expect(stageable(atStart, beforeGates)).not.toContain('notes/scratch.md');
  });

  test('what the gates wrote is not staged, and is reported', () => {
    expect(stageable(atStart, beforeGates)).not.toContain('test-results/.last-run.json');
    expect(gateLeftovers(beforeGates, afterGates)).toEqual(['test-results/.last-run.json']);
  });
});

describe('a gate that lints a served page', () => {
  test("nimiq.life's lint names a localhost URL", () => {
    expect(localLintUrl('nq lint http://localhost:3000/')).toEqual({ url: 'http://localhost:3000/', port: 3000 });
    expect(localLintUrl('nq lint http://127.0.0.1:8080/app')?.port).toBe(8080);
  });

  test('file linters need no server', () => {
    expect(localLintUrl('biome check .')).toBeNull();
    expect(localLintUrl('oxlint --deny-warnings src')).toBeNull();
    expect(localLintUrl(undefined)).toBeNull();
    expect(localLintUrl('curl https://nimiq.cool:443/')).toBeNull();
  });

  test('the script is pointed at the port the app was served on', () => {
    expect(repointScript('nq lint http://localhost:3000/', 51234)).toBe('nq lint http://localhost:51234/');
  });
});

describe('CHANGELOG heading dash', () => {
  test('a file with hyphen headings gets a hyphen (nimiq.casino)', () => {
    const casino = '# Changelog\n\n## [0.62.0] - Duel lobby\n\n- x\n';
    expect(headingDash(casino)).toBe('-');
    const entry = changelogEntry({ version: 'v0.43.2', from: 'v0.43.1', note: 'n.' }, '0.62.1', headingDash(casino));
    expect(entry.startsWith('## [0.62.1] - app-shell v0.43.2\n')).toBe(true);
  });

  test('em dash files, and files with no titled heading, keep the em dash', () => {
    expect(headingDash('## [1.2.3] — app-shell v0.43.1\n')).toBe('—');
    expect(headingDash('# Changelog\n\n## [1.0.0]\n')).toBe('—');
    expect(headingDash('')).toBe('—');
  });

  test('a version range in an older title does not decide it', () => {
    expect(headingDash('## [2.0.0] — pages 1-2 moved\n')).toBe('—');
  });
});

describe('README version text', () => {
  // nimiq.tax README:42 after the v0.43.2 bump, before the fix by hand.
  const tax =
    '- **Shell:** [`nimiq-app-shell`](https://github.com/Andjroo111/nimiq-app-shell) v0.43.1,\n' +
    '  vendored as `vendor/nimiq-app-shell-0.43.2.tgz` (private repo, pinned by sha256):\n' +
    '- **Biome:** v0.43.1 of something else entirely\n';

  test('a line naming the shell moves to the new release', () => {
    expect(bumpReadmeText(tax, 'v0.43.1', 'v0.43.2').split('\n')[0]).toContain('nimiq-app-shell) v0.43.2,');
  });

  test('a line about anything else keeps its version', () => {
    expect(bumpReadmeText(tax, 'v0.43.1', 'v0.43.2').split('\n')[2]).toContain('v0.43.1 of something else');
  });

  test('a longer version that starts the same is left alone', () => {
    expect(bumpReadmeText('nimiq-app-shell v0.43.10', 'v0.43.1', 'v0.43.2')).toBe('nimiq-app-shell v0.43.10');
  });

  test('a pin that is not a version (vendored, ?) changes nothing', () => {
    expect(bumpReadmeText(tax, 'vendored', 'v0.43.2')).toBe(tax);
  });
});
