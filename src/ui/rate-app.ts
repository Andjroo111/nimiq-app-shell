// Rate this app: the fleet's rating and idea sheet, posting to nimiq.build.
//
// One sheet, opened from the corner's "Rate this app" row, which sits directly
// above "Report a bug" (Andrew, 2026-12-01, approved mock). nimiq.build is the
// fleet's one public board for ratings and ideas; the contract this file talks
// to is v1 of its feedback API:
//
//   GET  /api/challenge?app=<app>          -> { nonce, message }
//   POST /api/session { nonce, publicKey, signature } -> { token, display }
//   PUT  /api/apps/:app/rating { stars, text?, anonymous }
//   POST /api/apps/:app/posts  { kind: 'idea', title, body?, anonymous }
//   POST /api/posts/:id/vote
//   GET  /api/apps/:app/similar?q=<text>   -> { posts }
//
// A WALLET IS REQUIRED to rate, vote or post (Andrew's rule): the person signs
// the server's challenge with `wallet.signMessage`, and the bearer token that
// comes back lives in MEMORY for the page's lifetime only. Not localStorage:
// the token is good for 30 days and a script injected into any fleet page could
// lift it from storage; one signature per visit is the cheaper cost.
//
// A FULL ADDRESS IS NEVER RENDERED. The sheet shows `NQ12 ... AB34` (first four
// and last four of the compact address) or "Anonymous", the same display rule
// the board uses.
//
// Kept from the bug reporter, for the same reasons: backdrop dismiss on
// `pointerdown` (iOS Safari never fires `click` on a bare backdrop), a failed
// send renders its error INSIDE the sheet with the person's text intact, and
// the sheet wears the corner's --nq-cc-* tokens.

import type { I18n } from '../i18n';
import type { Wallet } from '../wallet';
import { compactNimAddress } from '../format/address';
import { defaultReportBugRepo, ensureSheetStyles, escapeHtml, sheetToast, SHEET_INK } from './report-bug';
import { applyTheme, type ShellTheme } from './theme';
import { injectStyle, type StyleInjection } from './style-inject';

export const RATE_SERVER = 'https://nimiq.build';

export interface RateAppOptions {
  /** The app slug nimiq.build knows (e.g. 'nimiq.cool'). Default: derived from
   *  the page's hostname exactly as the bug reporter derives its repo. */
  app?: string;
  /** Feedback server origin. Default https://nimiq.build. */
  server?: string;
  /** The host brand. Passed rather than inherited because the sheet portals
   *  onto document.body; the corner forwards its own `theme` here. */
  theme?: ShellTheme;
  /** Called after a successful send. */
  onSubmitted?: (result: RateSubmitResult) => void;
  /** @internal Tests drive the challenge refresh with a fake clock. */
  clock?: RateClock;
}

/** What the corner resolves `rateApp` to: the options with app and server set. */
export interface ResolvedRateApp extends RateAppOptions {
  app: string;
  server: string;
}

/** The app slug for THIS page, or null. The same derivation as Report a bug,
 *  on purpose: one allowlist decides which hosts are fleet apps, so a host the
 *  reporter refuses to guess for is a host the rater refuses to guess for. */
export function defaultRateApp(hostname: string): string | null {
  return defaultReportBugRepo(hostname);
}

/** Resolve the `rateApp` option. `false` and an underivable host both give
 *  null, and the row then stays hidden. */
export function resolveRateApp(
  option: RateAppOptions | false | undefined,
  hostname: string | null,
): ResolvedRateApp | null {
  if (option === false) return null;
  const app = option?.app ?? (hostname ? defaultRateApp(hostname) : null);
  if (!app) return null;
  return { ...(option ?? {}), app, server: (option?.server ?? RATE_SERVER).replace(/\/+$/, '') };
}

/** `NQ12 ... AB34`: the only form of an address this sheet ever shows. */
export function shortAddress(address: string): string {
  const c = compactNimAddress(address);
  if (c.length < 9) return c;
  return `${c.slice(0, 4)} ... ${c.slice(-4)}`;
}

export type RateKind = 'review' | 'idea';

export interface RateInput {
  kind: RateKind;
  /** 0 means no star tapped. */
  stars: number;
  text: string;
  anonymous: boolean;
}

/** The server's text limits: a review is the rating's text, an idea body is
 *  the rest of what was typed. Over the limit is an error the person sees,
 *  never a silent cut. */
export const RATE_MAX = { review: 1000, idea: 2000 } as const;

/** An i18n KEY for the first problem, or null. Review needs a star; an idea
 *  needs a title of 3 characters or more (the server's floor). Over-long text
 *  is refused, not trimmed. */
export function validateRateInput(input: RateInput): string | null {
  if (input.kind === 'review') {
    if (!(input.stars >= 1 && input.stars <= 5)) return 'shell.rateErrStars';
    if (input.text.trim().length > RATE_MAX.review) return 'shell.rateErrLong';
    return null;
  }
  if (splitIdea(input.text).title.length < 3) return 'shell.rateErrIdea';
  if (input.text.trim().length > RATE_MAX.idea) return 'shell.rateErrLong';
  return null;
}

/** Cap a title at the server's 120, on a word boundary where there is one. */
function capTitle(s: string): string {
  if (s.length <= 120) return s;
  const cut = s.slice(0, 117);
  const space = cut.lastIndexOf(' ');
  return `${(space > 60 ? cut.slice(0, space) : cut).trimEnd()}...`;
}

/** An idea's title is its first line, capped at 120. A first line too short
 *  to be a title ("Hi", "1.") gives way to the whole text on one line. When
 *  the title is not everything typed, the body carries all of it, so nothing
 *  is dropped. */
export function splitIdea(text: string): { title: string; body?: string } {
  const trimmed = text.trim();
  const firstLine = trimmed.split('\n')[0]!.trim();
  const source = firstLine.length >= 3 ? firstLine : trimmed.replace(/\s+/g, ' ');
  const title = capTitle(source);
  return trimmed === title ? { title } : { title, body: trimmed };
}

export interface SimilarPost {
  id: string;
  title: string;
  votes: number;
  voted?: boolean;
}

export interface RateSubmitResult {
  ok: boolean;
  status: number;
  /** An i18n KEY describing the failure. */
  error?: string;
}

/** Server error codes to i18n keys. Anything unknown is the generic one. */
function errorKey(status: number, json: Record<string, unknown>): string {
  const code = String(json.error ?? '');
  if (code === 'rate_limited' || status === 429) return 'shell.rateErrLimited';
  if (code === 'unknown_app') return 'shell.rateErrUnknownApp';
  return 'shell.fbFailed';
}

/** Bearer tokens, per server + app + address, for this page's lifetime. */
const tokens = new Map<string, string>();

/** @internal Tests reset it between cases. */
export function clearRateTokens(): void {
  tokens.clear();
}

/** The server's nonce lives 10 minutes. A challenge older than this is
 *  treated as gone, and one is refetched well before that. */
export const CHALLENGE_FRESH_MS = 9 * 60_000;
export const CHALLENGE_REFRESH_MS = 8 * 60_000;
/** How often the age check runs. A tick, not one timer per challenge: an
 *  8 minute interval started at open drifts against `challenge.at` (set when
 *  the fetch RETURNS), skips its first refresh, and leaves a stale challenge
 *  from 9 to 16 minutes. Checking every minute bounds the gap to one tick,
 *  whatever started the fetch (open, connect, an account change, a 401). */
export const CHALLENGE_TICK_MS = 60_000;

/** @internal The clock the refresh runs on. */
export interface RateClock {
  now(): number;
  every(fn: () => void, ms: number): () => void;
}
const realClock: RateClock = {
  now: () => Date.now(),
  every: (fn, ms) => { const id = setInterval(fn, ms); return () => clearInterval(id); },
};

/** What `authorize()` hands back: a token on the way, or the reason there is
 *  none yet. 'not-ready' means no fresh challenge was in hand at tap time; one
 *  is being fetched and the next tap can sign. */
export type Authorization = Promise<string | { error: string }> | 'not-connected' | 'not-ready';

type Call = { res: Response; json: Record<string, unknown> };

/** The nonce nimiq.build issues: randomBytes(16) as lowercase hex
 *  (nimiq.build src/auth.ts, HEX_NONCE). Nothing else is a nonce. */
export const CHALLENGE_NONCE = /^[0-9a-f]{32}$/;

/** The ONLY text this client will ever ask a wallet to sign, built from our
 *  own slug and the server's nonce, or null when the nonce is not one.
 *
 *  SECURITY. The rating sheet signs only nimiq.build's own sign-in text for
 *  this app; any other challenge is refused. The server's message must equal
 *  this, compared with ===, before signMessage, and signMessage is handed this
 *  string, never the server's. */
export function expectedChallenge(app: string, nonce: unknown): string | null {
  if (typeof nonce !== 'string' || !CHALLENGE_NONCE.test(nonce)) return null;
  return `nimiq.build sign-in\napp: ${app}\nnonce: ${nonce}`;
}

/** The client half of the contract. Pure network code: no DOM, so the tests
 *  drive it with a stubbed fetch and a stub wallet.
 *
 *  SIGNING HAPPENS IN THE TAP. The Hub signs in a popup, and Safari only lets
 *  a page open one from inside the user's gesture, synchronously: an `await`
 *  on the network first (the old GET /api/challenge before signMessage) loses
 *  the gesture and the popup is blocked. So the challenge is fetched AHEAD
 *  (`prefetch()`, on open, on connect, every 8 minutes), and `authorize()`
 *  calls `wallet.signMessage` before it awaits anything. */
export function createRateClient(opts: { app: string; server: string; wallet: Wallet; now?: () => number; clock?: RateClock }) {
  const { app, server, wallet } = opts;
  const clock = opts.clock ?? realClock;
  const now = opts.now ?? (() => clock.now());
  const keyFor = (): string | null =>
    wallet.account ? `${server}|${app}|${compactNimAddress(wallet.account.address)}` : null;

  let challenge: { nonce: unknown; message: string; at: number } | null = null;
  let inflight: Promise<void> | null = null;
  let lastPrefetchError: string | null = null;

  async function call(method: string, path: string, body?: unknown, token?: string): Promise<Call> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await globalThis.fetch(`${server}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json: Record<string, unknown> = {};
    try { json = (await res.json()) as Record<string, unknown>; } catch { /* not JSON */ }
    return { res, json };
  }

  const hasToken = (): boolean => {
    const key = keyFor();
    return !!key && tokens.has(key);
  };

  /** Fetch a challenge to sign later. Skipped when a token is already held.
   *  Also warms the wallet's signer (the Hub client's lazy import), which
   *  is the other await that would otherwise sit inside the tap. */
  function prefetch(force = false): Promise<void> {
    void wallet.prepareSigning?.().catch(() => { /* the tap will say so */ });
    if (!force && hasToken()) return Promise.resolve();
    if (!force && challenge && now() - challenge.at < CHALLENGE_REFRESH_MS) return Promise.resolve();
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const ch = await call('GET', `/api/challenge?app=${encodeURIComponent(app)}`);
        const expected = expectedChallenge(app, ch.json.nonce);
        if (ch.res.ok && expected !== null && ch.json.message === expected) {
          challenge = { nonce: ch.json.nonce, message: expected, at: now() };
          lastPrefetchError = null;
        } else if (ch.res.ok) {
          // A challenge that is not exactly ours is never signed.
          challenge = null;
          lastPrefetchError = 'shell.rateErrSign';
        } else {
          lastPrefetchError = errorKey(ch.res.status, ch.json);
        }
      } catch {
        lastPrefetchError = 'shell.fbFailed';
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  /** MUST be called synchronously inside the tap handler. With a token, it
   *  resolves to it. With a fresh challenge, it calls `wallet.signMessage`
   *  right now, then trades the signature for a session token. Without one,
   *  it starts a fetch and says 'not-ready'. */
  function authorize(): Authorization {
    const key = keyFor();
    if (!key) return 'not-connected';
    const cached = tokens.get(key);
    if (cached) return Promise.resolve(cached);
    if (!challenge || now() - challenge.at >= CHALLENGE_FRESH_MS) {
      challenge = null;
      void prefetch(true);
      return 'not-ready';
    }
    const ch = challenge;
    challenge = null; // single use, whatever happens next
    // Checked again at the last moment, so no path can reach signMessage with
    // a text we did not build ourselves.
    const expected = expectedChallenge(app, ch.nonce);
    if (expected === null || ch.message !== expected) {
      return Promise.resolve({ error: 'shell.rateErrSign' });
    }
    let signing: Promise<Awaited<ReturnType<Wallet['signMessage']>>>;
    try {
      signing = wallet.signMessage(expected);
    } catch (e) {
      signing = Promise.reject(e);
    }
    return (async () => {
      let signed;
      try {
        signed = await signing;
      } catch {
        void prefetch(true);
        // A Hub that knows no wallet in THIS browser shows an empty account list,
        // and closing it lands here. Browsers keep the Hub login apart (Brave and
        // Safari on one phone, 12-03), so say where to log in, not only that it failed.
        return { error: wallet.mode === 'hub' ? 'shell.rateErrSignHub' : 'shell.rateErrSign' };
      }
      try {
        const session = await call('POST', '/api/session', {
          nonce: ch.nonce,
          publicKey: signed.publicKeyHex,
          signature: signed.signatureHex,
          // Which envelope the wallet used ('unknown' from Nimiq Pay); the
          // server picks the verifier from it (nimiq.build envelopesFor).
          prefix: signed.prefix,
        });
        const token = session.json.token;
        if (!session.res.ok || typeof token !== 'string') {
          void prefetch(true);
          return { error: errorKey(session.res.status, session.json) };
        }
        tokens.set(key, token);
        return token;
      } catch {
        void prefetch(true);
        return { error: 'shell.fbFailed' };
      }
    })();
  }

  /** A write with a token. A 401 means the token died (expired, revoked):
   *  drop it, fetch a fresh challenge, and ask for one more tap. Signing again
   *  here would be the gesture-less popup this file exists to avoid. */
  async function write(token: string, method: string, path: string, body?: unknown): Promise<RateSubmitResult & { json?: Record<string, unknown> }> {
    try {
      const { res, json } = await call(method, path, body, token);
      if (res.ok) return { ok: true, status: res.status, json };
      if (res.status === 401) {
        for (const [k, v] of tokens) if (v === token) tokens.delete(k);
        void prefetch(true);
        return { ok: false, status: 401, error: 'shell.rateErrAgain' };
      }
      return { ok: false, status: res.status, error: errorKey(res.status, json) };
    } catch {
      return { ok: false, status: 0, error: 'shell.fbFailed' };
    }
  }

  /** Keep a fresh challenge in hand for as long as the sheet is open: an age
   *  check every minute, refetching once the challenge is 8 minutes old.
   *  Returns the stop function. */
  function startRefresh(): () => void {
    return clock.every(() => { void prefetch(); }, CHALLENGE_TICK_MS);
  }

  return {
    prefetch,
    startRefresh,
    authorize,
    hasToken,
    /** Why the last prefetch failed, for a 'not-ready' tap. */
    prefetchError: (): string | null => lastPrefetchError,
    /** PUT the rating. `text` and `anonymous` are sent only when given: from
     *  the Idea tab it is `{ stars }` alone, and the server keeps the stored
     *  review text and anonymous flag (nimiq.build PR #3). */
    rate(token: string, input: { stars: number; text?: string; anonymous?: boolean }) {
      const body: Record<string, unknown> = { stars: input.stars };
      if (input.anonymous !== undefined) body.anonymous = input.anonymous;
      const text = input.text?.trim();
      if (text) body.text = text;
      return write(token, 'PUT', `/api/apps/${encodeURIComponent(app)}/rating`, body);
    },
    postIdea(token: string, input: { text: string; anonymous: boolean }) {
      const { title, body } = splitIdea(input.text);
      const payload: Record<string, unknown> = { kind: 'idea', title, anonymous: input.anonymous };
      if (body) payload.body = body;
      return write(token, 'POST', `/api/apps/${encodeURIComponent(app)}/posts`, payload);
    },
    async vote(token: string, id: string): Promise<RateSubmitResult & { votes?: number; voted?: boolean }> {
      const r = await write(token, 'POST', `/api/posts/${encodeURIComponent(id)}/vote`);
      if (!r.ok) return r;
      return { ok: true, status: r.status, votes: Number(r.json?.votes), voted: !!r.json?.voted };
    },
    /** Public read, no sign-in: a lookup must never pop a wallet prompt. A
     *  token already held rides along so `voted` comes back. Failures are an
     *  empty list; this is a hint, not a step. */
    async similar(q: string): Promise<SimilarPost[]> {
      try {
        const key = keyFor();
        const token = key ? tokens.get(key) : undefined;
        const { res, json } = await call('GET', `/api/apps/${encodeURIComponent(app)}/similar?q=${encodeURIComponent(q)}`, undefined, token);
        if (!res.ok || !Array.isArray(json.posts)) return [];
        return (json.posts as Array<Record<string, unknown>>).slice(0, 3).map((p) => ({
          id: String(p.id),
          title: String(p.title ?? ''),
          votes: Number(p.votes ?? 0),
          voted: p.voted === true,
        }));
      } catch {
        return [];
      }
    },
  };
}

/** The rating sheet's own stars (STAR_FILLED); the menu row uses Nimiq `star`. */
const STAR_PATH = 'M12 2.9l2.72 5.52 6.08.88-4.4 4.29 1.04 6.06L12 16.79l-5.44 2.86 1.04-6.06-4.4-4.29 6.08-.88z';
/** The menu row's star: Nimiq `star` from nimiq-icons.json, verbatim and SOLID,
 *  the same family as the solid bug and the solid card beside it. An outline
 *  star there read as a second icon set. Sized to 16px by the menu CSS. */
export const STAR_ICON =
  '<svg viewBox="0 0 12 12" aria-hidden="true"><path fill="currentColor" ' +
  'd="M5.886 10.22a.23.23 0 01.227 0l2.875 1.618a1.18 1.18 0 001.385-.153 1.16 1.16 0 00.292-1.339L9.54 7.751a.23.23 0 01.058-.264L11.64 5.67a1.16 1.16 0 00.277-1.272 1.14 1.14 0 00-1.08-.706H8.53a.23.23 0 01-.213-.14L7.076.677 7.063.65a1.195 1.195 0 00-2.14.026L3.68 3.551a.23.23 0 01-.213.14H1.16a1.135 1.135 0 00-1.077.7 1.17 1.17 0 00.294 1.292l2.027 1.804a.23.23 0 01.058.264l-1.13 2.598a1.16 1.16 0 00.29 1.34 1.18 1.18 0 001.391.152z"/></svg>';
const STAR_FILLED = `<svg viewBox="2.2 2.5 19.6 18.2" aria-hidden="true"><path fill="currentColor" d="${STAR_PATH}"/></svg>`;
const UP_TRIANGLE = '<svg viewBox="0 0 12 10" aria-hidden="true"><path fill="currentColor" d="M6 0 12 10H0z"/></svg>';

const RATE_STYLE_ID = 'nimiq-shell-rate-app-style';

/** The rate sheet's CSS. Part of MINI_WALLET_CSS for hosts that ship it. A
 *  bottom sheet at phone width (the mock), a centred card from 600px. */
export const RATE_SHEET_CSS = `
.nq-rate-scrim { ${SHEET_INK}
  position:fixed; inset:0; z-index:10000; display:flex; align-items:flex-end;
  justify-content:center;
  background:color-mix(in srgb, var(--nq-cc-scrim, var(--nimiq-blue, #1f2348)) 50%, transparent);
  font-family:var(--nq-cc-font, 'Mulish','Muli',system-ui,sans-serif); }
.nq-rate-card { width:100%; max-width:480px; max-height:calc(100dvh - 24px); overflow:auto;
  padding:24px 20px calc(16px + env(safe-area-inset-bottom, 0px)); border-radius:16px 16px 0 0;
  background:var(--nq-cc-menu-bg, #fff); color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348));
  box-shadow:var(--nq-cc-menu-shadow, 0 4px 28px rgba(0,0,0,.16)); }
@media (min-width:600px) {
  .nq-rate-scrim { align-items:center; padding:16px; }
  .nq-rate-card { border-radius:16px; padding-bottom:20px; }
}
.nq-rate-title { margin:0 0 14px; font-size:21px; font-weight:800; line-height:1.2; }
.nq-rate-stars { display:flex; gap:4px; margin:0 0 14px -4px; }
.nq-rate-star { width:46px; height:46px; padding:4px; border:none; border-radius:8px; background:none;
  cursor:pointer; color:var(--nq-cc-menu-line, rgba(31,35,72,.15)); }
.nq-rate-star svg { display:block; width:100%; height:100%; }
.nq-rate-star.nq-rate-on { color:var(--nq-cc-star, var(--nimiq-orange, #fc8702)); }
.nq-rate-seg { display:grid; grid-template-columns:1fr 1fr; gap:3px; padding:3px; margin-bottom:12px;
  border-radius:500px; background:var(--nq-cc-menu-hover, rgba(31,35,72,.06)); }
.nq-rate-seg-btn { padding:9px 8px; border:none; border-radius:500px; background:none; cursor:pointer;
  font-family:inherit; font-size:15px; font-weight:700; color:var(--nq-cc-menu-muted, rgba(31,35,72,.55)); }
.nq-rate-seg-btn[aria-pressed="true"] { background:var(--nq-cc-card-bg, #fff);
  color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); box-shadow:0 1px 4px rgba(31,35,72,.16); }
.nq-rate-text { min-height:84px; }
.nq-rate-count { margin:4px 2px 0; text-align:right; font-size:12px; font-weight:600;
  color:var(--nq-cc-menu-muted, rgba(31,35,72,.5)); }
.nq-rate-count.nq-rate-over { color:var(--nq-cc-danger, #d94432); }
.nq-rate-count[hidden] { display:none; }
.nq-rate-similar[hidden] { display:none; }
.nq-rate-similar-head { margin:14px 0 6px; font-size:12px; font-weight:700; letter-spacing:.08em;
  text-transform:uppercase; color:var(--nq-cc-menu-muted, rgba(31,35,72,.5)); }
.nq-rate-similar-item { display:flex; align-items:center; justify-content:space-between; gap:10px;
  padding:9px 10px 9px 12px; margin-bottom:6px; border-radius:8px;
  background:var(--nq-cc-menu-hover, rgba(31,35,72,.04)); font-size:15px; font-weight:600; }
.nq-rate-similar-title { min-width:0; overflow-wrap:anywhere; }
.nq-rate-metoo { flex:none; display:inline-flex; align-items:center; gap:5px; padding:5px 11px;
  border:1.5px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); border-radius:500px;
  background:none; cursor:pointer; font-family:inherit; font-size:14px; font-weight:700;
  color:var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); }
.nq-rate-metoo svg { display:block; width:12px; height:10px; }
.nq-rate-metoo[aria-pressed="true"] { background:var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca));
  color:var(--nq-cc-send-fg, #fff); }
.nq-rate-anon { display:flex; align-items:center; gap:8px; margin:12px 0 0; font-size:14px; font-weight:600;
  color:var(--nq-cc-menu-muted, rgba(31,35,72,.6)); cursor:pointer; }
.nq-rate-msg { margin:12px 0 0; font-size:14px; font-weight:600; color:var(--nq-cc-danger, #d94432); }
.nq-rate-msg.nq-rate-info { color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); }
.nq-rate-msg[hidden] { display:none; }
.nq-rate-send { display:block; width:100%; margin-top:14px; padding:14px; border:none; border-radius:500px;
  background:var(--nq-cc-connect-bg, var(--nimiq-blue, #1f2348)); color:var(--nq-cc-connect-fg, #fff);
  cursor:pointer; font-family:inherit; font-size:17px; font-weight:700; }
.nq-rate-send[disabled] { opacity:.6; cursor:default; }
.nq-rate-foot { margin:10px 0 0; text-align:center; font-size:13px; line-height:1.4;
  color:var(--nq-cc-menu-muted, rgba(31,35,72,.55)); text-wrap:balance; }
.nq-rate-star:focus-visible, .nq-rate-seg-btn:focus-visible, .nq-rate-metoo:focus-visible,
.nq-rate-send:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:2px; }
`;

/** Open the rate sheet. Idempotent, like the bug sheet. `wallet` is read at
 *  tap time, never captured, because the person may connect from inside it. */
export function openRateAppSheet(
  doc: Document,
  i18n: I18n,
  wallet: Wallet,
  options: ResolvedRateApp,
  style: StyleInjection = {},
): void {
  if (doc.getElementById('nq-rate-scrim')) return;
  ensureSheetStyles(doc, style); // .nq-fb-input and the toast
  injectStyle(RATE_STYLE_ID, RATE_SHEET_CSS, style, doc);
  const t = (key: string, p?: Record<string, string | number>): string => i18n.t(key, p);
  const client = createRateClient({ app: options.app, server: options.server, wallet, clock: options.clock });

  const scrim = doc.createElement('div');
  scrim.id = 'nq-rate-scrim';
  scrim.className = 'nq-rate-scrim';
  if (options.theme) applyTheme(scrim, options.theme);
  const stars = [1, 2, 3, 4, 5].map((n) =>
    `<button type="button" class="nq-rate-star" data-star="${n}" role="radio" aria-checked="false" ` +
    `aria-label="${escapeHtml(t('shell.rateStars', { n }))}">${STAR_FILLED}</button>`).join('');
  scrim.innerHTML = `
    <div class="nq-rate-card" role="dialog" aria-modal="true" aria-labelledby="nq-rate-title">
      <h2 class="nq-rate-title" id="nq-rate-title">${escapeHtml(t('shell.rateHow'))}</h2>
      <div class="nq-rate-stars" role="radiogroup" aria-label="${escapeHtml(t('shell.rateApp'))}">${stars}</div>
      <div class="nq-rate-seg">
        <button type="button" class="nq-rate-seg-btn" data-kind="review" aria-pressed="true">${escapeHtml(t('shell.rateReview'))}</button>
        <button type="button" class="nq-rate-seg-btn" data-kind="idea" aria-pressed="false">${escapeHtml(t('shell.fbIdea'))}</button>
      </div>
      <textarea class="nq-fb-input nq-rate-text" id="nq-rate-text"
        aria-label="${escapeHtml(t('shell.rateReview'))}" aria-describedby="nq-rate-count"></textarea>
      <div class="nq-rate-count" id="nq-rate-count" aria-live="polite" hidden></div>
      <div class="nq-rate-similar" id="nq-rate-similar" hidden>
        <div class="nq-rate-similar-head">${escapeHtml(t('shell.rateAlready'))}</div>
        <div id="nq-rate-similar-list"></div>
      </div>
      <label class="nq-rate-anon"><input type="checkbox" id="nq-rate-anon" />${escapeHtml(t('shell.rateAnon'))}</label>
      <p class="nq-rate-msg" id="nq-rate-msg" role="alert" hidden></p>
      <button type="button" class="nq-rate-send" id="nq-rate-send">${escapeHtml(t('shell.fbSend'))}</button>
      <p class="nq-rate-foot" id="nq-rate-foot"></p>
    </div>`;
  doc.body.appendChild(scrim);

  const q = <T extends Element>(sel: string): T => scrim.querySelector(sel) as T;
  const textEl = q<HTMLTextAreaElement>('#nq-rate-text');
  const anonEl = q<HTMLInputElement>('#nq-rate-anon');
  const msgEl = q<HTMLElement>('#nq-rate-msg');
  const sendBtn = q<HTMLButtonElement>('#nq-rate-send');
  const footEl = q<HTMLElement>('#nq-rate-foot');
  const countEl = q<HTMLElement>('#nq-rate-count');
  const similarBox = q<HTMLElement>('#nq-rate-similar');
  const similarList = q<HTMLElement>('#nq-rate-similar-list');
  // Array.from, never a spread or for-of over a NodeList: that needs the
  // DOM.Iterable lib, and a fleet app whose tsconfig lacks it fails to
  // typecheck the shell (nimiq.tips, v0.35.0). no-dom-iterable.test.ts guards it.
  const starBtns = Array.from(scrim.querySelectorAll<HTMLButtonElement>('.nq-rate-star'));
  const segBtns = Array.from(scrim.querySelectorAll<HTMLButtonElement>('.nq-rate-seg-btn'));

  let starCount = 0;
  let kind: RateKind = 'review';
  let busy = false;

  const say = (key: string | null, info = false): void => {
    msgEl.hidden = !key;
    msgEl.dataset.key = key ?? '';
    msgEl.textContent = key ? t(key, { max: RATE_MAX[kind] }) : '';
    msgEl.classList.toggle('nq-rate-info', info);
  };

  /** Connected: the short address or Anonymous. Not connected: why a wallet
   *  is needed. Never the full address. */
  function renderFoot(): void {
    const account = wallet.account;
    if (!account) {
      footEl.textContent = t('shell.rateNeedsWallet');
      return;
    }
    const name = anonEl.checked ? t('shell.rateAnonymous') : shortAddress(account.address);
    footEl.textContent = t('shell.rateSignedAs', { name });
  }

  function paintStars(): void {
    starBtns.forEach((b, i) => {
      const on = i < starCount;
      b.classList.toggle('nq-rate-on', on);
      b.setAttribute('aria-checked', String(i + 1 === starCount));
    });
  }
  starBtns.forEach((b) => b.addEventListener('click', () => {
    starCount = Number(b.dataset.star);
    paintStars();
    say(null);
  }));

  function setKind(next: RateKind): void {
    kind = next;
    for (const b of segBtns) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
    textEl.placeholder = t(kind === 'idea' ? 'shell.ratePlaceholderIdea' : 'shell.ratePlaceholderReview');
    textEl.setAttribute('aria-label', t(kind === 'idea' ? 'shell.fbIdea' : 'shell.rateReview'));
    say(null);
    paintCount();
    if (kind === 'review') { similarSeq++; similarBox.hidden = true; } else scheduleSimilar();
  }
  for (const b of segBtns) b.addEventListener('click', () => setKind(b.dataset.kind as RateKind));

  /** The live counter. No maxlength on the box: a paste past the limit is
   *  kept whole and shown as over, never cut. Visible from 90% of the limit,
   *  and an error (with the inline message) once over it. */
  function paintCount(): void {
    const max = RATE_MAX[kind];
    const len = textEl.value.trim().length;
    countEl.textContent = `${len} / ${max}`;
    countEl.hidden = len < max * 0.9;
    const over = len > max;
    countEl.classList.toggle('nq-rate-over', over);
    textEl.setAttribute('aria-invalid', String(over));
    if (over) say('shell.rateErrLong');
    else if (msgEl.dataset.key === 'shell.rateErrLong') say(null);
  }

  // ---- similar ideas, debounced ---------------------------------------------
  let similarTimer: ReturnType<typeof setTimeout> | undefined;
  let similarSeq = 0;
  function scheduleSimilar(): void {
    // Bumped FIRST, before any early return: an answer already in flight for
    // an older query (or for text since cleared) must never paint.
    const seq = ++similarSeq;
    clearTimeout(similarTimer);
    if (kind !== 'idea') return;
    const query = textEl.value.trim();
    if (query.length < 4) { similarBox.hidden = true; return; }
    similarTimer = setTimeout(async () => {
      const posts = await client.similar(query);
      if (seq !== similarSeq || kind !== 'idea' || !scrim.isConnected) return;
      renderSimilar(posts);
    }, 400);
  }

  function renderSimilar(posts: SimilarPost[]): void {
    similarList.textContent = '';
    similarBox.hidden = posts.length === 0;
    for (const post of posts) {
      const item = doc.createElement('div');
      item.className = 'nq-rate-similar-item';
      const title = doc.createElement('span');
      title.className = 'nq-rate-similar-title';
      title.textContent = post.title; // server text, never parsed as markup
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'nq-rate-metoo';
      btn.dataset.post = post.id;
      const paint = (votes: number, voted: boolean): void => {
        btn.innerHTML = `${UP_TRIANGLE}<span>${escapeHtml(`${votes} ${t('shell.rateMeToo')}`)}</span>`;
        btn.setAttribute('aria-pressed', String(voted));
      };
      paint(post.votes, !!post.voted);
      // Synchronous up to authorize(), for the same popup reason as Send.
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        const pending = startAuth();
        if (!pending) return;
        btn.disabled = true;
        void (async () => {
          const token = await pending;
          if (typeof token !== 'string') { btn.disabled = false; say(token.error); return; }
          const r = await client.vote(token, post.id);
          btn.disabled = false;
          if (!r.ok) { say(r.error ?? 'shell.fbFailed'); return; }
          say(null);
          paint(Number.isFinite(r.votes) ? r.votes! : post.votes, !!r.voted);
        })();
      });
      item.append(title, btn);
      similarList.appendChild(item);
    }
  }

  // ---- wallet required, signing in the tap ------------------------------------
  /** Connect, from a tap. The FIRST tap while signed out turns Send into
   *  Connect wallet, with no message: the line under Send already says
   *  "Connect a wallet to post" (Andrew, 2026-12-01). The next tap opens the
   *  wallet. Once connected it
   *  stops: a sign popup opened after the connect popup's promise is outside
   *  any gesture and gets blocked, so sending takes one more tap. */
  let askedToConnect = false;
  async function connectFlow(): Promise<void> {
    if (!askedToConnect) {
      askedToConnect = true;
      say(null);
      sendBtn.textContent = t('shell.connectWallet');
      return;
    }
    try { await wallet.connect(); } catch { /* dismissed: still not connected */ }
    if (!wallet.account) return;
    askedToConnect = false;
    say(null);
    sendBtn.textContent = t('shell.fbSend');
    renderFoot();
    void client.prefetch();
  }

  /** Called synchronously in a tap. Returns the token promise, or null after
   *  saying what the person has to do (connect, or tap once more). */
  function startAuth(): Promise<string | { error: string }> | null {
    if (!wallet.account) { void connectFlow(); return null; }
    const pending = client.authorize();
    if (pending === 'not-connected') { void connectFlow(); return null; }
    if (pending === 'not-ready') {
      say(client.prefetchError() ?? 'shell.rateNotReady', !client.prefetchError());
      return null;
    }
    return pending;
  }

  // The challenge is fetched now, and kept fresh against its 10 minute TTL by
  // a one minute age check (see CHALLENGE_TICK_MS), so
  // the tap that sends can sign without waiting on the network first.
  void client.prefetch();
  const stopRefresh = client.startRefresh();
  // An account can arrive from outside the sheet (the corner menu's Connect).
  // Then Send is Send again: a button saying "Connect wallet" to someone who
  // is connected is the menu and the sheet disagreeing.
  const unsubscribe = wallet.onAccountChange((account) => {
    if (account && askedToConnect) {
      askedToConnect = false;
      sendBtn.textContent = t('shell.fbSend');
    }
    renderFoot();
    void client.prefetch();
  });

  const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') close(); };
  function close(): void {
    clearTimeout(similarTimer);
    stopRefresh();
    unsubscribe();
    similarSeq++;
    scrim.remove();
    doc.removeEventListener('keydown', onKey);
  }
  scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) close(); });
  doc.addEventListener('keydown', onKey);
  textEl.addEventListener('input', () => {
    if (msgEl.dataset.key !== 'shell.rateErrLong') say(null);
    paintCount();
    scheduleSimilar();
  });
  anonEl.addEventListener('change', renderFoot);

  /** Set once the idea is on the board. A retry after that (the rating half
   *  failed) must never post the same idea twice. */
  let ideaPosted = false;

  sendBtn.addEventListener('click', () => {
    if (busy) return;
    const input: RateInput = { kind, stars: starCount, text: textEl.value, anonymous: anonEl.checked };
    const errKey = validateRateInput(input);
    if (errKey) { say(errKey); return; }
    // Nothing above this line awaits: authorize() may open the Hub popup.
    const pending = startAuth();
    if (!pending) return;

    busy = true;
    sendBtn.disabled = true;
    sendBtn.textContent = t('shell.fbSending');
    say(null);
    void (async () => {
      const token = await pending;
      let result: RateSubmitResult;
      let note: string | null = null;
      if (typeof token !== 'string') {
        result = { ok: false, status: 0, error: token.error };
      } else if (kind === 'review') {
        result = await client.rate(token, { stars: starCount, text: input.text, anonymous: input.anonymous });
      } else {
        result = ideaPosted ? { ok: true, status: 200 } : await client.postIdea(token, { text: input.text, anonymous: input.anonymous });
        if (result.ok) {
          ideaPosted = true;
          // Stars tapped on the Idea tab are a rating too, sent as { stars }
          // alone: with no text the server keeps any stored review text, with
          // no anonymous it keeps the stored flag, and a first rating defaults
          // to anonymous (nimiq.build PR #3).
          if (starCount > 0) {
            const r = await client.rate(token, { stars: starCount });
            // The idea is posted; nothing is left to resend. Close, and say
            // the rating half did not save.
            if (!r.ok) note = 'shell.rateIdeaNoRating';
          }
        }
      }
      busy = false;
      sendBtn.disabled = false;
      sendBtn.textContent = t('shell.fbSend');
      renderFoot();

      if (result.ok) {
        close();
        sheetToast(doc, t(note ?? 'shell.rateThanks'), options.theme);
        options.onSubmitted?.(result);
        return;
      }
      // Failed: the sheet stays, the text stays.
      say(result.error ?? 'shell.fbFailed');
    })();
  });

  setKind('review');
  paintStars();
  renderFoot();
  textEl.focus();
}
