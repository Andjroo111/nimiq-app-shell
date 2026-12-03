// How a CDN app pins the shell on jsDelivr.
//
// WHY A COMMIT AND NOT A TAG. A jsDelivr `@v0.35.2` URL follows the tag, and an ES
// module import cannot carry an integrity hash, so a moved tag reaches every CDN
// app, swellet's Send page included, with nothing to stop it. Tags here have been
// moved once already (the 2026-09 history scrub). `@<40-hex commit>` is immutable:
// the same bytes forever. security - lead's public-repo review, 2026-12-02.
//
// The bump WRITES the commit. It still READS a tag pin, so an app still on
// `@vX.Y.Z` moves to a commit on its next bump with no hand edit.

export const CDN_BASE = 'cdn.jsdelivr.net/gh/Andjroo111/nimiq-app-shell';

/** Every shell pin on jsDelivr: a release tag or a full commit. */
export const CDN_PIN = /(cdn\.jsdelivr\.net\/gh\/Andjroo111\/nimiq-app-shell)@(v\d+\.\d+\.\d+|[0-9a-f]{40})/g;

/** The ref of the first pin in `text`, or null. */
export function firstPinRef(text: string): string | null {
  CDN_PIN.lastIndex = 0;
  const m = CDN_PIN.exec(text);
  CDN_PIN.lastIndex = 0;
  return m ? m[2]! : null;
}

/** Read a ref as a release: a tag is itself, a commit is the tag that points at
 *  it (null when no release tag does, which the caller reports as unknown). */
export function refToVersion(ref: string, tagsAt: (commit: string) => string[]): string | null {
  if (ref.startsWith('v')) return ref;
  const tags = tagsAt(ref).filter((t) => /^v\d+\.\d+\.\d+$/.test(t));
  return tags.sort().at(-1) ?? null;
}

/** Point every shell pin in `text` at `commit`. Anything else is untouched. */
export function pinToCommit(text: string, commit: string): string {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`not a full commit sha: ${commit}`);
  return text.replace(CDN_PIN, `$1@${commit}`);
}

export const cdnUrl = (ref: string): string => `https://${CDN_BASE}@${ref}/dist/app-shell.js`;
