// Pure helpers for what bump-fleet does INSIDE an app's repo. bump-fleet.ts runs
// the fleet as it is imported, so anything that needs a test lives here.
//
// Each one exists because the v0.43.2 run (2026-12-20) got it wrong:
//   - stageable:      `git add -A` committed nimiq.party's test-results/.last-run.json,
//                     written by its own test gate.
//   - localLintUrl:   nimiq.life's lint is `nq lint http://localhost:3000/`, and the
//                     gate ran it with nothing served; the run failed and left the
//                     checkout on the bump branch.
//   - headingDash:    nimiq.casino's CHANGELOG uses `## [x] - title`; the bump wrote
//                     an em dash into it and the PR needed a fix by hand.
//   - bumpReadmeText: nimiq.tax's README said "nimiq-app-shell v0.43.1" next to a
//                     tarball name that had been moved to 0.43.2.

/** Output of `git ls-files -z --others --exclude-standard` as a set. NUL split, so
 *  a name git would quote (spaces, quotes, non-ASCII) comes back as it is on disk. */
export function untrackedSet(nulSeparated: string): Set<string> {
  return new Set(nulSeparated.split('\0').filter(Boolean));
}

/**
 * Files the bump writes on purpose. They are staged even when they were already
 * lying in the checkout: an in-place run that failed at the gates leaves the new
 * tarball untracked, and the re-run must still commit it, or the PR names a
 * tarball it does not hold and CI's sha256 step fails after merge.
 */
export function bumpOutputs(model: 'cdn' | 'dep' | 'vendor-file', bare: string, saleVendor: string): string[] {
  if (model === 'vendor-file') return [saleVendor];
  if (model === 'dep') return [`vendor/nimiq-app-shell-${bare}.tgz`, `vendor/nimiq-app-shell-${bare}.tgz.sha256`];
  return [];
}

/**
 * New files the bump may commit: untracked once the bump was applied and built,
 * but not before it started. Anything the GATES write (test results, coverage,
 * lint caches) appears later and is left out, and so is anything that was
 * already lying in an in-place checkout.
 */
export function stageable(
  beforeBump: Set<string>,
  beforeGates: Set<string>,
  owned: (path: string) => boolean = () => false,
): string[] {
  return [...beforeGates].filter((f) => !beforeBump.has(f) || owned(f)).sort();
}

/** Files the gates left behind, reported so nobody wonders where they came from. */
export function gateLeftovers(beforeGates: Set<string>, afterGates: Set<string>): string[] {
  return [...afterGates].filter((f) => !beforeGates.has(f)).sort();
}

/** The localhost URL a gate script lints, or null when it needs no server. */
export function localLintUrl(script: string | undefined): { url: string; port: number } | null {
  const m = script?.match(/https?:\/\/(?:localhost|127\.0\.0\.1):(\d+)\S*/);
  return m ? { url: m[0], port: Number(m[1]) } : null;
}

/** The same script, pointed at `port` instead of the one it names. */
export function repointScript(script: string, port: number): string {
  return script.replace(/(https?:\/\/(?:localhost|127\.0\.0\.1):)\d+/g, `$1${port}`);
}

/**
 * The dash this CHANGELOG puts between `## [x.y.z]` and the title, so a new entry
 * matches the ones below it. The most used one wins, so one stray heading (an
 * earlier bump's em dash in a hyphen file) does not decide it. An em dash when the
 * file has no titled heading yet, which is what most of the fleet uses.
 */
export function headingDash(changelog: string): '—' | '–' | '-' {
  const count = { '—': 0, '–': 0, '-': 0 };
  for (const m of changelog.matchAll(/^## \[[^\]]+\] ([—–-]) /gm)) count[m[1] as keyof typeof count]++;
  const best = (Object.keys(count) as (keyof typeof count)[]).sort((a, b) => count[b] - count[a])[0]!;
  return count[best] ? best : '—';
}

/**
 * README lines that name nimiq-app-shell and the OLD release get the new one.
 * Only those lines: a README can quote other packages' versions, and a version
 * on a line about something else is not ours to move.
 */
export function bumpReadmeText(readme: string, from: string, to: string): string {
  if (!/^v\d+\.\d+\.\d+$/.test(from)) return readme;
  // Exactly that version: not a longer one (v0.43.10), not a prerelease
  // (v0.43.1-rc.1), but a full stop after it is fine.
  const exact = (v: string, flags: string) => new RegExp(`(?<![\\w.])${v.replace(/\./g, '\\.')}(?![\\w+-]|\\.\\d)`, flags);
  const old = exact(from, 'g');
  const target = exact(to, ''); // no g: .test() on a g regex keeps lastIndex between lines
  return readme
    .split('\n')
    // A line that already names the target is history ("from v0.43.1 to v0.43.2").
    .map((line) => (/nimiq-app-shell/.test(line) && !target.test(line) ? line.replace(old, to) : line))
    .join('\n');
}
