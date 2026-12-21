import { describe, expect, test } from 'bun:test';
import { bumpReadmeText, gateLeftovers, headingDash, bumpOutputs, localLintUrl, repointScript, stageable, untrackedSet } from './bump-repo';
import { changelogEntry } from './bump-text';

describe('what a bump commits', () => {
  // The v0.43.2 run: party's test gate wrote test-results/.last-run.json and
  // `git add -A` put it in the PR.
  const atStart = untrackedSet('notes/scratch.md\0');
  const beforeGates = untrackedSet('notes/scratch.md\0vendor/nimiq-app-shell-0.43.2.tgz\0vendor/nimiq-app-shell-0.43.2.tgz.sha256\0');
  const afterGates = untrackedSet([...beforeGates, 'test-results/.last-run.json'].join('\0'));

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

describe('a re-run after a failed in-place run', () => {
  // nimiq.life 12-20: the gates failed, the new tarball stayed untracked, and a
  // re-run saw it as "already lying here". It must still be committed.
  const dep = bumpOutputs('dep', '0.43.2', 'public/js/vendor/app-shell.js');
  const owned = (f: string) => dep.includes(f);
  const leftover = untrackedSet('vendor/nimiq-app-shell-0.43.2.tgz\0vendor/nimiq-app-shell-0.43.2.tgz.sha256\0notes/scratch.md\0');

  test('the leftover tarball and sha256 are staged, the stray note is not', () => {
    expect(stageable(leftover, leftover, owned)).toEqual([
      'vendor/nimiq-app-shell-0.43.2.tgz',
      'vendor/nimiq-app-shell-0.43.2.tgz.sha256',
    ]);
  });

  test('only the bump outputs of that model count as owned', () => {
    expect(bumpOutputs('vendor-file', '0.43.2', 'public/js/vendor/app-shell.js')).toEqual(['public/js/vendor/app-shell.js']);
    expect(bumpOutputs('cdn', '0.43.2', 'public/js/vendor/app-shell.js')).toEqual([]);
    expect(owned('public/js/vendor/app-shell.js')).toBe(false);
    expect(owned('vendor/nimiq-app-shell-0.43.2.tgz')).toBe(true);
    expect(owned('vendor/other-1.0.0.tgz')).toBe(false);
    expect(owned('vendor/nimiq-app-shell-0.43.1.tgz')).toBe(false);
    expect(owned('test-results/.last-run.json')).toBe(false);
  });

  test('a name git would quote is read as it is on disk', () => {
    expect([...untrackedSet('dir/a "b".txt\0caf\u00e9.md\0')]).toEqual(['dir/a "b".txt', 'caf\u00e9.md']);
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

  test('one stray em dash heading does not outvote the file (casino after the v0.43.2 bump)', () => {
    expect(headingDash('## [0.62.1] — app-shell v0.43.2\n## [0.62.0] - a\n## [0.61.0] - b\n')).toBe('-');
  });

  test('an en dash file keeps its en dash', () => {
    expect(headingDash('## [1.0.1] – x\n## [1.0.0] – y\n')).toBe('–');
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

  test('a version that ends a sentence moves', () => {
    expect(bumpReadmeText('Uses nimiq-app-shell v0.43.1.', 'v0.43.1', 'v0.43.2')).toBe('Uses nimiq-app-shell v0.43.2.');
  });

  test('a file name with the version is left alone', () => {
    expect(bumpReadmeText('nimiq-app-shell v0.43.1.js', 'v0.43.1', 'v0.43.2')).toBe('nimiq-app-shell v0.43.1.js');
  });

  test('build metadata is left alone', () => {
    expect(bumpReadmeText('nimiq-app-shell v0.43.1+build.1', 'v0.43.1', 'v0.43.2')).toBe('nimiq-app-shell v0.43.1+build.1');
  });

  test('a prerelease is left alone', () => {
    expect(bumpReadmeText('nimiq-app-shell v0.43.1-rc.1', 'v0.43.1', 'v0.43.2')).toBe('nimiq-app-shell v0.43.1-rc.1');
  });

  test('a history line that already names the target is left alone', () => {
    const h = 'Upgraded nimiq-app-shell from v0.43.1 to v0.43.2';
    expect(bumpReadmeText(h, 'v0.43.1', 'v0.43.2')).toBe(h);
  });

  test('a longer version or a prerelease of the target is not the target', () => {
    expect(bumpReadmeText('nimiq-app-shell v0.43.1, then v0.43.20', 'v0.43.1', 'v0.43.2')).toBe('nimiq-app-shell v0.43.2, then v0.43.20');
    expect(bumpReadmeText('nimiq-app-shell v0.43.1 (v0.43.2-rc.1 tested)', 'v0.43.1', 'v0.43.2')).toBe('nimiq-app-shell v0.43.2 (v0.43.2-rc.1 tested)');
  });

  test('two shell lines in a row both move', () => {
    expect(bumpReadmeText('nimiq-app-shell v0.43.1\nnimiq-app-shell v0.43.1', 'v0.43.1', 'v0.43.2')).toBe('nimiq-app-shell v0.43.2\nnimiq-app-shell v0.43.2');
  });

  test('a pin that is not a version (vendored, ?) changes nothing', () => {
    expect(bumpReadmeText(tax, 'vendored', 'v0.43.2')).toBe(tax);
  });
});
