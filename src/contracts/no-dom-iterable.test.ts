// Consumer contract: the shell's source must typecheck with lib ["ES2022", "DOM"]
// and NO "DOM.Iterable".
//
// Fleet apps import the shell as TypeScript source (a Bun git dep), so the
// consumer's tsconfig compiles our files. nimiq.tips has lib ["ESNext", "DOM"];
// v0.35.0 spread a NodeList in rate-app.ts and its bump PR failed with TS2488
// ("NodeListOf<HTMLButtonElement> must have a [Symbol.iterator]"). Iterate a
// NodeList or HTMLCollection with Array.from or .forEach, never for-of or `...`.
//
// ES2022 rather than ESNext: it is the oldest lib any fleet app is likely to
// pin, and anything newer in src would break that app the same way.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..', '..');

describe('src compiles for a consumer without DOM.Iterable', () => {
  test('tsc -p tsconfig.no-dom-iterable.json reports no errors', () => {
    const run = Bun.spawnSync(
      [process.execPath, 'x', 'tsc', '--noEmit', '-p', 'tsconfig.no-dom-iterable.json'],
      { cwd: ROOT, stdout: 'pipe', stderr: 'pipe' },
    );
    const out = `${run.stdout.toString()}${run.stderr.toString()}`;
    const errors = out.split('\n').filter((l) => l.includes('error TS'));
    expect(errors).toEqual([]);
    expect(run.exitCode).toBe(0);
  }, 60_000);

  test('the guard config really drops DOM.Iterable and covers every non-test file in src', async () => {
    const cfg = await Bun.file(join(ROOT, 'tsconfig.no-dom-iterable.json')).json();
    expect(cfg.compilerOptions.lib).toEqual(['ES2022', 'DOM']);
    expect(cfg.include).toEqual(['src/**/*.ts']);
    expect(cfg.exclude).toEqual(['src/**/*.test.ts']);
  });
});
