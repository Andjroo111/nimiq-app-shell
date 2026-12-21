// Move the whole fleet to a new mini-wallet release.
//
//   bun run bump-fleet -- v0.20.4 --dry-run
//   bun run bump-fleet -- v0.20.4 --note "Fixes the copy button on iOS. No API change."
//   bun run bump-fleet -- v0.20.4 --note "..." --only nimiq.gift,swellet --no-pr
//
// --note is what this release changes for an app, in one line. It is REQUIRED on
// any run that writes, and it is the only sentence about the release in the
// CHANGELOG entry, the commit message and the PR body (see bump-text.ts for why).
//
// It opens a PR per app and NEVER merges. The gate stays where it was: CI on each
// repo, and Andrew on the merge button.
//
// WHY THIS EXISTS. The fleet is pinned on purpose (docs/NEXT-SESSION.md, "How the
// fleet takes an update"): a floating jsDelivr tag would move the 7 CDN apps and
// reach none of the 12 that bake the shell into their own artifact, and it would
// put an unreviewed tag on live apps that hold a Send button. So the pin stays and
// the BUMP gets cheap instead. The pin was never the slow part; the rebuilds and
// the per-repo version-and-CHANGELOG law were.
//
// WHY BUN AND NOT BASH. macOS ships /bin/bash 3.2, which has no associative
// arrays. A nineteen-record registry in it becomes parallel arrays, and on
// 2026-08-15 that failure mode printed "committed <hash>" for seven repos while
// committing nothing, because the hash it echoed was the pre-existing HEAD. Every
// gate here is `bun run` anyway. bump-fleet.sh is a wrapper onto this file.
//
// WHAT IT REFUSES TO GUESS:
//   - the target tag must exist and be on jsDelivr before any repo is touched
//   - `git remote -v` must name the expected repo (splitlink was nimiq.party
//     renamed, and a push would have fought another app's branch)
//   - a `dep` app must RESOLVE to the target, checked in node_modules, not assumed
//     from the string that was written into package.json
//   - an app that commits its artifact must show that artifact actually moved
//   - a commit is confirmed by re-reading HEAD, never by the fact the call returned
//   - what the release changed: there is no default note, and no "No API change"

import { $ } from 'bun';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cdnUrl, firstPinRef, pinToCommit, refToVersion } from './cdn-pin';
import { changelogEntry, commitMessage, noteProblem, prBody, type Bump } from './bump-text';
import { bumpReadmeText, gateLeftovers, headingDash, bumpOutputs, localLintUrl, repointScript, stageable, untrackedSet } from './bump-repo';
import { FLEET, SALE_VENDOR, type App } from './fleet';

const ROOT = new URL('..', import.meta.url).pathname;

// ---- args -------------------------------------------------------------------

const argv = process.argv.slice(2);
const version = argv.find((a) => /^v\d+\.\d+\.\d+$/.test(a));
const dryRun = argv.includes('--dry-run');
const noPr = argv.includes('--no-pr');
const keepWorktrees = argv.includes('--keep-worktrees');
/** The value of `--name value` or `--name=value`, or undefined when the flag is absent. */
const flag = (name: string): string | undefined => {
  const i = argv.findIndex((a) => a === name || a.startsWith(`${name}=`));
  if (i < 0) return undefined;
  return argv[i]!.includes('=') ? argv[i]!.slice(name.length + 1) : argv[i + 1] ?? '';
};
const onlyArg = flag('--only');
const only = onlyArg === undefined ? null : onlyArg.split(',').map((s) => s.trim()).filter(Boolean);
const note = flag('--note');

if (!version) {
  console.error('usage: bun run bump-fleet -- v0.20.4 --note "what this release changes" [--dry-run] [--only a,b] [--no-pr] [--keep-worktrees]');
  process.exit(2);
}
const bare = version.slice(1); // 0.20.4

// A dry run writes nothing, so it needs no note; if one is given it is still
// checked, so the plan and the real run fail on the same input.
const noteWrong = dryRun && note === undefined ? null : noteProblem(note);
if (noteWrong) {
  console.error(`✗ --note cannot be used: ${noteWrong}.`);
  console.error('  Say what this release changes for an app, in one line. It goes into every');
  console.error('  CHANGELOG entry, commit message and PR body, so read the release diff first.');
  process.exit(2);
}

const apps = FLEET.filter((a) => !only || only.includes(a.repo));
if (only && apps.length !== only.length) {
  const missing = only.filter((r) => !FLEET.some((a) => a.repo === r));
  console.error(`unknown repo(s) in --only: ${missing.join(', ')}`);
  process.exit(2);
}

// ---- helpers ----------------------------------------------------------------

/** Thrown to end an app cleanly as "nothing to do", which is not a failure. */
class SkipApp extends Error {}

type Status = 'ok' | 'skip' | 'fail';
interface Result { repo: string; status: Status; from: string; detail: string; pr?: string }
const results: Result[] = [];

const sh = async (cwd: string, cmd: string): Promise<{ ok: boolean; out: string }> => {
  const r = await $`sh -c ${cmd}`.cwd(cwd).quiet().nothrow();
  return { ok: r.exitCode === 0, out: (r.stdout.toString() + r.stderr.toString()).trim() };
};

/** Untracked, not ignored, files in `cwd` right now. */
const untracked = async (cwd: string): Promise<Set<string>> => {
  const r = await $`git ls-files -z --others --exclude-standard`.cwd(cwd).quiet().nothrow();
  // A failed read would make every old file look new, or hide the new tarball.
  if (r.exitCode !== 0) throw new Error(`git ls-files: ${r.stderr.toString().trim().slice(0, 200)}`);
  return untrackedSet(r.stdout.toString());
};

/** Members of process group `pgid` that are still alive. */
const groupAlive = (pgid: number): boolean =>
  Bun.spawnSync(['pgrep', '-g', String(pgid)]).stdout.toString().trim() !== '';

/**
 * TERM the whole process group, then KILL it if anything is left after 5 s. The
 * server runs in its own group (`detached`), so this reaches a child the start
 * script chained (`build && serve`) or backgrounded and left behind, and nothing
 * outside it.
 */
async function stopGroup(pgid: number): Promise<void> {
  try { process.kill(-pgid, 'SIGTERM'); } catch { return; }
  for (let i = 0; i < 50 && groupAlive(pgid); i++) await Bun.sleep(100);
  try { process.kill(-pgid, 'SIGKILL'); } catch {}
}

/** A free TCP port, from the OS. */
async function freePort(): Promise<number> {
  const s = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
  const port = s.port;
  s.stop(true);
  return port;
}

/**
 * Run one gate. A gate that lints a localhost URL (nimiq.life: `nq lint
 * http://localhost:3000/`) gets the app served first, on a free port, and the
 * script pointed at it: run bare it lints nothing, or whatever else holds :3000.
 */
async function runGate(work: string, gate: string): Promise<{ ok: boolean; out: string }> {
  const pkg = JSON.parse(readFileSync(join(work, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
  const script = pkg.scripts?.[gate];
  const target = localLintUrl(script);
  if (!script || !target) return sh(work, `bun run ${gate}`);
  if (!pkg.scripts?.start) return { ok: false, out: `${gate} lints ${target.url} and the app has no start script to serve it` };
  const port = await freePort();
  const server = Bun.spawn(['bun', 'run', 'start'], {
    cwd: work, env: { ...process.env, PORT: String(port) }, stdout: 'ignore', stderr: 'ignore',
    detached: true, // its own process group, so stopGroup reaches every child
  });
  try {
    let up = false;
    const deadline = Date.now() + 30_000;
    while (!up && server.exitCode === null && Date.now() < deadline) {
      const left = deadline - Date.now();
      if (left <= 0) break;
      up = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(Math.min(2000, left)) })
        .then(async (r) => { await r.body?.cancel(); return true; }, () => false);
      if (!up) await Bun.sleep(Math.max(0, Math.min(500, deadline - Date.now())));
    }
    if (!up && server.exitCode !== null) return { ok: false, out: `${gate}: \`bun run start\` exited ${server.exitCode} before it answered` };
    if (!up) return { ok: false, out: `${gate}: the app did not answer on :${port} within 30 s` };
    // export, not a prefix: a prefix reaches only the first command of `a && b`.
    return await sh(work, `export PATH="$PWD/node_modules/.bin:$PATH"; ${repointScript(script, port)}`);
  } finally {
    // `bun run start` is a launcher; the real server is its child, grandchild, or a
    // background job it left running. Stop its process group, never "whatever
    // listens on the port", which could be anyone's.
    await stopGroup(server.pid);
  }
}

/** The pin ON origin/main, which is what a bump is based on, and the "from" in the
 *  report.
 *
 *  READ FROM origin/main AND NOT THE WORKING TREE. Half these checkouts sit on some
 *  other session's branch — nimiq.tax has been parked on `chore/app-shell-v0.2.0`
 *  for weeks — and reading the tree makes the plan describe a branch nobody is
 *  shipping.
 *
 *  MATCH THE jsDelivr URL, not any `nimiq-app-shell@v…` in the repo. A CHANGELOG
 *  that names an old release sorts before the real URL and the pin reads years out
 *  of date, which is exactly what the first dry run reported. */
function readPin(dir: string, model: App['model']): string {
  if (model === 'vendor-file') return 'vendored';
  if (model === 'dep') {
    const pkg = Bun.spawnSync(['git', 'show', 'origin/main:package.json'], { cwd: dir }).stdout.toString();
    return pkg.match(/nimiq-app-shell#(v[\d.]+)/)?.[1]
      ?? pkg.match(/nimiq-app-shell-([\d.]+)\.tgz/)?.[1]?.replace(/^/, 'v')
      ?? '?';
  }
  // A tag pin or a commit pin (cdn-pin.ts); a commit reads as the release tag on it.
  const hit = Bun.spawnSync(['sh', '-c',
    `git grep -h -o -E "cdn\\.jsdelivr\\.net/gh/Andjroo111/nimiq-app-shell@(v[0-9.]+|[0-9a-f]{40})" origin/main 2>/dev/null | head -1`,
  ], { cwd: dir }).stdout.toString().trim();
  const ref = firstPinRef(hit);
  if (!ref) return '?';
  return refToVersion(ref, (c) =>
    Bun.spawnSync(['git', 'tag', '--points-at', c], { cwd: ROOT }).stdout.toString().split('\n').filter(Boolean),
  ) ?? `?${ref.slice(0, 7)}`;
}

/** True when a CDN app's pin on origin/main is a release tag, not a commit. */
function cdnPinIsTag(dir: string): boolean {
  return Bun.spawnSync(['sh', '-c',
    `git grep -q -E "cdn\\.jsdelivr\\.net/gh/Andjroo111/nimiq-app-shell@v[0-9]" origin/main`,
  ], { cwd: dir }).exitCode === 0;
}

// ---- vendored tarball --------------------------------------------------------
// While app-shell was private (2026-09-17 to 2026-10-10) six dep apps swapped the
// github: pin for file:./vendor/nimiq-app-shell-X.tgz, sha256-checked in CI and
// copied by Docker before install. Rewriting a github: pin cannot move those, so
// the bump re-vendors instead: one `bun pm pack` of the tag, shared by every app.

let packed: { tgz: string; sha: string; commit: string } | null = null;

async function packTag(): Promise<{ tgz: string; sha: string; commit: string }> {
  if (packed) return packed;
  const dir = mkdtempSync(join(tmpdir(), 'bump-fleet-pack-'));
  const src = join(dir, 'src');
  const add = await sh(ROOT, `git worktree add -q --detach ${src} ${version}`);
  if (!add.ok) throw new Error(`pack worktree: ${add.out}`);
  const pack = await sh(src, `bun pm pack --quiet --destination ${dir}`);
  const commit = (await sh(src, 'git rev-parse --short HEAD')).out;
  await sh(ROOT, `git worktree remove --force ${src}`);
  const tgz = join(dir, `nimiq-app-shell-${bare}.tgz`);
  if (!pack.ok || !existsSync(tgz)) throw new Error(`bun pm pack: ${pack.out.slice(-200)}`);
  const sha = (await sh(dir, `shasum -a 256 nimiq-app-shell-${bare}.tgz`)).out.split(/\s+/)[0]!;
  packed = { tgz, sha, commit };
  return packed;
}

/** Swap vendor/nimiq-app-shell-<old>.tgz for the target, and every file that names it. */
async function revendor(work: string, olds: string[]): Promise<void> {
  const { tgz, sha, commit } = await packTag();
  const newName = `nimiq-app-shell-${bare}.tgz`;
  // Every old name: the one on origin/main and, on a retry in place, the one a
  // failed earlier run left in the tree (checkout -B keeps unstaged edits). The
  // target itself is never "old".
  const gone = [...new Set(olds)].filter((o) => o !== bare);
  for (const old of gone) {
    const oldName = `nimiq-app-shell-${old}.tgz`;
    for (const f of [oldName, `${oldName}.sha256`]) rmSync(join(work, 'vendor', f), { force: true });
  }
  copyFileSync(tgz, join(work, 'vendor', newName));
  writeFileSync(join(work, 'vendor', `${newName}.sha256`), `${sha}  ${newName}\n`);
  for (const old of gone) {
    const oldName = `nimiq-app-shell-${old}.tgz`;
    const named = await sh(work,
      `git grep -l -F "${oldName}" -- . ':!bun.lock' ':!CHANGELOG.md' ':!vendor/*.tgz' || true`);
    for (const f of named.out.split('\n').map((x) => x.trim()).filter(Boolean)) {
      const p = join(work, f);
      let s = readFileSync(p, 'utf8').split(oldName).join(newName);
      if (f === 'vendor/README.md') {
        s = s.replace(new RegExp(`tag v${old.replace(/\./g, '\\.')} at commit \`[0-9a-f]+\``),
          `tag ${version} at commit \`${commit}\``);
      }
      writeFileSync(p, s);
    }
    // A stale name anywhere but the lockfile (bun install rewrites that) is a CI
    // sha256 step or a Docker COPY that will fail after merge, not before.
    const left = await sh(work,
      `git grep -n -F "${oldName}" -- . ':!bun.lock' ':!CHANGELOG.md' || true`);
    if (left.out) throw new Error(`${oldName} still named in: ${left.out.slice(0, 200)}`);
  }
}

/** Bump the patch and return the new string. Apps version independently of the shell. */
function bumpPatch(dir: string): string {
  const p = join(dir, 'package.json');
  const s = readFileSync(p, 'utf8');
  const m = s.match(/"version":\s*"(\d+)\.(\d+)\.(\d+)"/);
  if (!m) throw new Error('no semver "version" in package.json');
  const next = `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
  writeFileSync(p, s.replace(/("version":\s*")[\d.]+(")/, `$1${next}$2`));
  return next;
}

function prependChangelog(dir: string, appVersion: string, bump: Bump): void {
  const p = join(dir, 'CHANGELOG.md');
  if (!existsSync(p)) return;
  const s = readFileSync(p, 'utf8');
  const at = s.search(/^## /m);
  const entry = changelogEntry(bump, appVersion, headingDash(s));
  writeFileSync(p, at < 0 ? s + '\n' + entry : s.slice(0, at) + entry + s.slice(at));
}

// ---- preflight --------------------------------------------------------------
// Before nineteen repos are touched: the tag has to exist here, and jsDelivr has
// to be serving it. A CDN app pinned at a tag the CDN cannot resolve is a blank
// header on a live site, and it would ship to seven of them at once.

const tagged = await sh(ROOT, `git tag --list ${version}`);
if (!tagged.out) {
  console.error(`✗ ${version} is not a tag in this repo. Tag and push the release first.`);
  process.exit(1);
}
// CDN apps pin the tag's COMMIT, never the tag (cdn-pin.ts), so the commit is
// what jsDelivr has to serve.
const tagCommit = (await sh(ROOT, `git rev-list -n 1 ${version}`)).out.trim();
const cdn = cdnUrl(tagCommit);
const head = await fetch(cdn, { method: 'HEAD' }).catch(() => null);
if (!head?.ok) {
  console.error(`✗ jsDelivr does not serve ${version} at ${tagCommit} yet (${cdn}).`);
  console.error('  Push the tag and wait for the CDN, or the CDN apps will point at nothing.');
  process.exit(1);
}
console.log(`app-shell ${version}: tagged locally, live on jsDelivr.`);
console.log(`${apps.length} app(s)${dryRun ? ' — DRY RUN, nothing will be written' : ''}\n`);

// ---- per app ----------------------------------------------------------------

for (const app of apps) {
  const label = app.repo.padEnd(15);
  if (!existsSync(app.dir)) {
    results.push({ repo: app.repo, status: 'fail', from: '?', detail: `no checkout at ${app.dir}` });
    console.log(`${label}✗ no checkout at ${app.dir}`);
    continue;
  }

  // The splitlink lesson: a directory name is not an identity. splitlink was
  // nimiq.party renamed, byte-identical chrome and all, and pushing would have
  // fought party's own branch.
  const remote = await sh(app.dir, 'git remote -v');
  if (!remote.out.includes(`/${app.repo}`)) {
    results.push({ repo: app.repo, status: 'fail', from: '?', detail: 'remote does not match the registry' });
    console.log(`${label}✗ ${app.dir} does not point at ${app.repo}`);
    continue;
  }

  // Fetch first: `from` is read off origin/main, and a stale remote ref would
  // describe a plan against a main that moved hours ago.
  await sh(app.dir, 'git fetch -q origin');
  const from = readPin(app.dir, app.model);
  // A CDN app on the right release but still pinned by TAG is not done: the bump
  // moves it to the commit (cdn-pin.ts).
  const tagPinned = app.model === 'cdn' && cdnPinIsTag(app.dir);
  if (from === version && !tagPinned) {
    results.push({ repo: app.repo, status: 'skip', from, detail: 'already on target' });
    console.log(`${label}· already on ${version}`);
    continue;
  }

  if (dryRun) {
    const plan = [
      app.model,
      app.worktree ? 'worktree' : 'in place',
      app.build ? `build:${app.build}` : 'no build',
      app.commitsArtifact ? 'commits artifact' : 'artifact gitignored/none',
      app.law ? 'version+CHANGELOG' : 'no version law',
      app.gates.length ? `gates:${app.gates.join('+')}` : 'no gates',
    ].join(', ');
    console.log(`${label}${from} → ${version}  [${plan}]`);
    if (app.note) console.log(`${' '.repeat(15)}⚠ ${app.note}`);
    results.push({ repo: app.repo, status: 'ok', from, detail: 'planned' });
    continue;
  }

  // A re-pin (same release, tag pin to commit pin) gets its own branch: the
  // release's bump branch is still on the remote, and pushing onto it is
  // rejected as behind (12-02, all five apps of the first re-pin run).
  const repin = tagPinned && from === version;
  const branch = repin ? `chore/app-shell-${version}-commit-pin` : `chore/app-shell-${version}`;
  // `note` passed noteProblem above on every path that reaches here.
  const bump: Bump = { version, from: repin ? `${from} by tag` : from, note: note! };
  let work = app.dir;
  let wt: string | null = null;

  try {
    if (app.worktree) {
      wt = `${process.env.HOME}/gdkc/projects/_worktrees/${app.repo}-${version}${repin ? '-commit-pin' : ''}`;
      await sh(app.dir, `git worktree remove --force ${wt} 2>/dev/null; true`);
      const add = await sh(app.dir, `git worktree add -q -B ${branch} ${wt} origin/main`);
      if (!add.ok) throw new Error(`worktree: ${add.out}`);
      work = wt;
    } else {
      // Branch off origin/main, not the local main. The 2026-09-17 identity scrub
      // rewrote these repos on GitHub, so a checkout still holding the old history
      // can never fast-forward; on 2026-10-10 eight apps failed right here. The
      // local main is left as it is, so nothing on it is lost.
      const co = await sh(app.dir, `git checkout -q -B ${branch} origin/main`);
      if (!co.ok) throw new Error(`checkout: ${co.out}`);
    }

    // What was lying here before the bump: an in-place checkout keeps its
    // untracked files across `checkout -B`, and none of them are ours to commit.
    const untrackedAtStart = await untracked(work);
    // The files this bump writes on purpose. They are staged even when a failed
    // earlier run left them lying here, or the PR names a tarball it lacks.
    const owned = bumpOutputs(app.model, bare, SALE_VENDOR);

    // ---- apply the bump ----------------------------------------------------
    if (app.model === 'cdn') {
      // Search the WHOLE repo minus the noise. An app can keep its pages outside
      // public/ (nimiq.ninja did, under app/), and a `public src` grep reported "no change" while doing nothing.
      const files = await sh(work,
        `grep -rlE "cdn\\.jsdelivr\\.net/gh/Andjroo111/nimiq-app-shell@(v[0-9]|[0-9a-f]{40})" . ` +
        `--exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist --exclude-dir=vendor || true`);
      const list = files.out.split('\n').map((s) => s.trim()).filter(Boolean);
      if (!list.length) throw new Error('no jsDelivr URL found anywhere in the repo');
      for (const f of list) {
        const p = join(work, f);
        writeFileSync(p, pinToCommit(readFileSync(p, 'utf8'), tagCommit));
      }
      console.log(`${label}${from} → ${version} @${tagCommit.slice(0, 7)}  (${list.length} file${list.length > 1 ? 's' : ''})`);
    } else if (app.model === 'dep') {
      const p = join(work, 'package.json');
      const vendored = readFileSync(p, 'utf8').match(/file:\.\/vendor\/nimiq-app-shell-([\d.]+)\.tgz/);
      // Old names from origin/main (`from`) AND the tree: on a retry in place the
      // tree's package.json names whatever the failed run wrote.
      if (vendored) await revendor(work, [...(/^v\d/.test(from) ? [from.slice(1)] : []), vendored[1]!]);
      else writeFileSync(p, readFileSync(p, 'utf8').replace(/(nimiq-app-shell#)v[\d.]+/, `$1${version}`));
      const inst = await sh(work, 'bun install');
      if (!inst.ok) throw new Error(`bun install: ${inst.out.slice(-300)}`);
      // Assert RESOLUTION, not the string we just wrote. A dep can be pinned to a
      // tag and still resolve to something else; then every later check passes on
      // the old code and the bump is a lie.
      const resolved = JSON.parse(
        readFileSync(join(work, 'node_modules/nimiq-app-shell/package.json'), 'utf8'),
      ).version;
      if (resolved !== bare) throw new Error(`resolved ${resolved}, expected ${bare}`);
    } else {
      // vendor-file: the copy IS the upgrade. There is no pin to compare, so
      // compare the BYTES — otherwise a re-run of an already-current fleet fails
      // here on "nothing staged" every single time.
      const dist = readFileSync(join(ROOT, 'dist/app-shell.js'));
      const vend = join(work, SALE_VENDOR);
      if (existsSync(vend) && Buffer.compare(dist, readFileSync(vend)) === 0) {
        throw new SkipApp('vendored copy already matches this dist');
      }
      writeFileSync(vend, dist);
    }

    // ---- rebuild the app's own bundle --------------------------------------
    if (app.build) {
      const b = await sh(work, `bun run ${app.build}`);
      if (!b.ok) throw new Error(`build ${app.build}: ${b.out.slice(-300)}`);
    }
    if (app.commitsArtifact) {
      const st = await sh(work, `git status --porcelain -- '*dist/*' '*vendor/*'`);
      if (!st.out) throw new Error('commitsArtifact is set but no artifact changed — the rebuild did not take');
    }

    // ---- the app's own quirks ----------------------------------------------
    if (app.quirk === 'sale-shell-cache') {
      // The shell is immutable within a CACHE_VERSION, and a committed fingerprint
      // guards it. Bump, then let the guard TELL us the new hash, then write it —
      // and do it AFTER the last shell edit, which is the mistake that shipped a
      // stale hash on 2026-08-15.
      const pol = join(work, 'public/sw-policy.js');
      const s = readFileSync(pol, 'utf8');
      const m = s.match(/CACHE_VERSION:\s*"v(\d+)"/);
      if (!m) throw new Error('no CACHE_VERSION in public/sw-policy.js');
      const next = `v${Number(m[1]) + 1}`;
      writeFileSync(pol, s.replace(/(CACHE_VERSION:\s*")v\d+(")/, `$1${next}$2`));
      const probe = await sh(work, 'bun test src/sw-shell-version.test.ts');
      const hash = probe.out.match(/"hash":\s*"([a-f0-9]{64})"/)?.[1];
      const files = probe.out.match(/"files":\s*(\d+)/)?.[1];
      if (!hash || !files) throw new Error('could not read the new shell fingerprint from the guard');
      writeFileSync(
        join(work, 'src/sw-shell.fingerprint.json'),
        `{\n  "version": "${next}",\n  "files": ${files},\n  "hash": "${hash}"\n}\n`,
      );
    }

    // README text that names the shell by version (nimiq.tax said "v0.43.1"
    // beside a tarball name that had moved to 0.43.2).
    const readme = join(work, 'README.md');
    if (existsSync(readme)) {
      const r = readFileSync(readme, 'utf8');
      const moved = bumpReadmeText(r, from, version);
      if (moved !== r) writeFileSync(readme, moved);
    }

    // ---- per-repo law -------------------------------------------------------
    let appVersion = '';
    if (app.law) {
      appVersion = bumpPatch(work);
      prependChangelog(work, appVersion, bump);
    }

    // ---- gates --------------------------------------------------------------
    // INSTALL FIRST, or the gates measure the worktree instead of the change.
    // The dep model already installed above; the others had not, and a fresh
    // worktree has no node_modules at all. On 2026-08-22 that failed nimiq.sale
    // with `check: Script not found "tsc"` and a test run of 797 of its 1125
    // tests, because the rest could not import their subjects — a red that
    // looked like the bump broke the app and was the harness having no deps.
    // The CDN apps got away with it only because their gates happen not to
    // need a binary. `bun install` on an already-installed tree is a no-op.
    if (app.gates.length && app.model !== 'dep') {
      const inst = await sh(work, 'bun install');
      if (!inst.ok) throw new Error(`bun install before gates: ${inst.out.slice(-300)}`);
    }
    const untrackedBeforeGates = await untracked(work);
    const failed: string[] = [];
    for (const g of app.gates) {
      const r = await runGate(work, g);
      if (!r.ok) failed.push(`${g}: ${r.out.split('\n').slice(-3).join(' ').slice(0, 200)}`);
    }
    if (failed.length) throw new Error(`gates failed — ${failed.join(' | ')}`);

    // ---- commit -------------------------------------------------------------
    const before = (await sh(work, 'git rev-parse HEAD')).out;
    // Tracked changes, plus only the new files the bump itself made (a vendored
    // tarball and its sha256). `git add -A` here committed nimiq.party's
    // test-results/.last-run.json, written by its test gate.
    const addU = await sh(work, 'git add -u');
    if (!addU.ok) throw new Error(`git add -u: ${addU.out.slice(-200)}`);
    const fresh = stageable(untrackedAtStart, untrackedBeforeGates, (f) => owned.includes(f));
    if (fresh.length) {
      const add = await sh(work, `git add -- ${fresh.map((f) => `'${f.replace(/'/g, `'\\''`)}'`).join(' ')}`);
      if (!add.ok) throw new Error(`git add: ${add.out.slice(-200)}`);
    }
    const leftovers = gateLeftovers(untrackedBeforeGates, await untracked(work));
    if (leftovers.length) console.log(`${' '.repeat(15)}not committed, written by the gates: ${leftovers.slice(0, 5).join(', ')}`);
    const staged = await sh(work, 'git diff --cached --name-only');
    if (!staged.out) throw new Error('nothing staged after a bump that reported changes');

    const msg = commitMessage(bump, app, SALE_VENDOR);
    writeFileSync('/tmp/bump-fleet-msg.txt', msg);
    await sh(work, 'git commit -q -F /tmp/bump-fleet-msg.txt');

    // Confirm by RE-READING head. On 2026-08-15 a bash loop reported success for
    // seven repos while committing nothing at all.
    const after = (await sh(work, 'git rev-parse HEAD')).out;
    if (after === before) throw new Error('git commit did not move HEAD');

    // ---- push + PR ----------------------------------------------------------
    let pr = '';
    if (!noPr) {
      const push = await sh(work, `git push -q -u origin ${branch}`);
      if (!push.ok) throw new Error(`push: ${push.out.slice(-200)}`);
      const body = prBody(bump, app);
      writeFileSync('/tmp/bump-fleet-body.txt', body);
      const made = await sh(work,
        `gh pr create --title "Point the mini wallet at app-shell ${version}" --body-file /tmp/bump-fleet-body.txt`);
      pr = made.out.split('\n').filter((l) => l.startsWith('http')).pop() ?? '';
      if (!pr) throw new Error(`gh pr create: ${made.out.slice(-200)}`);
    }

    results.push({
      repo: app.repo, status: 'ok', from,
      detail: [app.model, appVersion && `app ${appVersion}`, app.gates.length ? 'gates green' : 'no gates']
        .filter(Boolean).join(', '),
      pr,
    });
    console.log(`${label}✓ ${pr || 'committed, no PR'}`);
  } catch (err) {
    if (err instanceof SkipApp) {
      results.push({ repo: app.repo, status: 'skip', from, detail: err.message });
      console.log(`${label}· ${err.message}`);
    } else {
      results.push({ repo: app.repo, status: 'fail', from, detail: String(err instanceof Error ? err.message : err) });
      console.log(`${label}✗ ${err instanceof Error ? err.message : err}`);
    }
  } finally {
    // A worktree that failed is left in place ON PURPOSE: it holds the state the
    // failure happened in, which is the only thing worth having at that point.
    const failedHere = results[results.length - 1]?.status === 'fail';
    if (wt && !keepWorktrees && !failedHere) {
      await sh(app.dir, `git worktree remove --force ${wt}`);
    } else if (wt && failedHere) {
      console.log(`${' '.repeat(15)}worktree kept for inspection: ${wt}`);
    }
  }
}

// ---- report -----------------------------------------------------------------

console.log('\n' + '-'.repeat(72));
for (const r of results) {
  const mark = r.status === 'ok' ? '✓' : r.status === 'skip' ? '·' : '✗';
  console.log(`${mark} ${r.repo.padEnd(15)} ${r.from.padEnd(9)} ${r.detail}${r.pr ? `  ${r.pr}` : ''}`);
}
const bad = results.filter((r) => r.status === 'fail').length;
const done = results.filter((r) => r.status === 'ok').length;
console.log('-'.repeat(72));
console.log(`${done} ok, ${results.filter((r) => r.status === 'skip').length} already there, ${bad} failed`);
if (!dryRun && !noPr && done) console.log('\nPRs are OPEN and unmerged. Review, then merge.');
process.exit(bad ? 1 : 0);
