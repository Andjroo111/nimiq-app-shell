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
import { defaultReportBugRepo, ensureSheetStyles, escapeHtml, sheetToast } from './report-bug';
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

/** An i18n KEY for the first problem, or null. Review needs a star; an idea
 *  needs words (the server's title floor is 3 characters). */
export function validateRateInput(input: RateInput): string | null {
  if (input.kind === 'review') {
    if (!(input.stars >= 1 && input.stars <= 5)) return 'shell.rateErrStars';
    return null;
  }
  if (input.text.trim().length < 3) return 'shell.rateErrIdea';
  return null;
}

/** An idea's title is its first line, capped at the server's 120; anything
 *  more goes in the body whole, so nothing typed is dropped. */
export function splitIdea(text: string): { title: string; body?: string } {
  const trimmed = text.trim();
  const firstLine = trimmed.split('\n')[0]!.trim();
  let title = firstLine;
  if (title.length > 120) {
    const cut = title.slice(0, 117);
    const space = cut.lastIndexOf(' ');
    title = `${(space > 60 ? cut.slice(0, space) : cut).trimEnd()}...`;
  }
  return trimmed === title ? { title } : { title, body: trimmed.slice(0, 2000) };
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

class SignDeclined extends Error {}

/** The client half of the contract. Pure network code: no DOM, so the tests
 *  drive it with a stubbed fetch and a stub wallet. */
export function createRateClient(opts: { app: string; server: string; wallet: Wallet }) {
  const { app, server, wallet } = opts;
  const keyFor = (): string | null =>
    wallet.account ? `${server}|${app}|${compactNimAddress(wallet.account.address)}` : null;

  async function call(
    method: string,
    path: string,
    body?: unknown,
    token?: string,
  ): Promise<{ res: Response; json: Record<string, unknown> }> {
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

  /** Sign in once per page per account: challenge, sign, session. */
  async function signIn(): Promise<string> {
    const key = keyFor();
    if (!key) throw new SignDeclined('not connected');
    const cached = tokens.get(key);
    if (cached) return cached;
    const ch = await call('GET', `/api/challenge?app=${encodeURIComponent(app)}`);
    if (!ch.res.ok) throw Object.assign(new Error('challenge'), { status: ch.res.status, json: ch.json });
    const message = String(ch.json.message ?? '');
    let signed;
    try {
      signed = await wallet.signMessage(message);
    } catch {
      throw new SignDeclined('declined');
    }
    const session = await call('POST', '/api/session', {
      nonce: ch.json.nonce,
      publicKey: signed.publicKeyHex,
      signature: signed.signatureHex,
    });
    const token = session.json.token;
    if (!session.res.ok || typeof token !== 'string') {
      throw Object.assign(new Error('session'), { status: session.res.status, json: session.json });
    }
    tokens.set(key, token);
    return token;
  }

  /** A write, signed in. A 401 means the token died (expired, revoked): drop
   *  it and sign once more, never in a loop. */
  async function write(method: string, path: string, body?: unknown): Promise<{ res: Response; json: Record<string, unknown> }> {
    let token = await signIn();
    let out = await call(method, path, body, token);
    if (out.res.status === 401) {
      const key = keyFor();
      if (key) tokens.delete(key);
      token = await signIn();
      out = await call(method, path, body, token);
    }
    return out;
  }

  async function guarded(fn: () => Promise<{ res: Response; json: Record<string, unknown> }>): Promise<RateSubmitResult & { json?: Record<string, unknown> }> {
    try {
      const { res, json } = await fn();
      if (res.ok) return { ok: true, status: res.status, json };
      return { ok: false, status: res.status, error: errorKey(res.status, json) };
    } catch (e) {
      if (e instanceof SignDeclined) return { ok: false, status: 0, error: 'shell.rateErrSign' };
      const status = (e as { status?: number }).status ?? 0;
      const json = (e as { json?: Record<string, unknown> }).json ?? {};
      return { ok: false, status, error: errorKey(status, json) };
    }
  }

  return {
    signIn,
    /** PUT the rating. `text` is left out when empty, so a stars-only rating
     *  does not send an empty string. */
    rate(input: { stars: number; text?: string; anonymous: boolean }) {
      const body: Record<string, unknown> = { stars: input.stars, anonymous: input.anonymous };
      const text = input.text?.trim();
      if (text) body.text = text.slice(0, 1000);
      return guarded(() => write('PUT', `/api/apps/${encodeURIComponent(app)}/rating`, body));
    },
    postIdea(input: { text: string; anonymous: boolean }) {
      const { title, body } = splitIdea(input.text);
      const payload: Record<string, unknown> = { kind: 'idea', title, anonymous: input.anonymous };
      if (body) payload.body = body;
      return guarded(() => write('POST', `/api/apps/${encodeURIComponent(app)}/posts`, payload));
    },
    async vote(id: string): Promise<RateSubmitResult & { votes?: number; voted?: boolean }> {
      const r = await guarded(() => write('POST', `/api/posts/${encodeURIComponent(id)}/vote`));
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

/** The star, outlined, for the menu row. Same stroke weight as the corner's
 *  other line glyphs, round joins, sized by .nq-cc-cashlink-slot's 24px box. */
const STAR_PATH = 'M12 2.9l2.72 5.52 6.08.88-4.4 4.29 1.04 6.06L12 16.79l-5.44 2.86 1.04-6.06-4.4-4.29 6.08-.88z';
export const STAR_ICON =
  `<svg viewBox="1.6 1.9 20.8 19.6" aria-hidden="true"><path fill="none" stroke="currentColor" ` +
  `stroke-width="1.7" stroke-linejoin="round" d="${STAR_PATH}"/></svg>`;
const STAR_FILLED = `<svg viewBox="2.2 2.5 19.6 18.2" aria-hidden="true"><path fill="currentColor" d="${STAR_PATH}"/></svg>`;
const UP_TRIANGLE = '<svg viewBox="0 0 12 10" aria-hidden="true"><path fill="currentColor" d="M6 0 12 10H0z"/></svg>';

const RATE_STYLE_ID = 'nimiq-shell-rate-app-style';

/** The rate sheet's CSS. Part of MINI_WALLET_CSS for hosts that ship it. A
 *  bottom sheet at phone width (the mock), a centred card from 600px. */
export const RATE_SHEET_CSS = `
.nq-rate-scrim { position:fixed; inset:0; z-index:10000; display:flex; align-items:flex-end;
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
.nq-rate-title { margin:0; font-size:21px; font-weight:800; line-height:1.2; }
.nq-rate-sub { margin:4px 0 14px; font-size:15px; color:var(--nq-cc-menu-muted, rgba(31,35,72,.6)); }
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
  color:var(--nq-cc-menu-muted, rgba(31,35,72,.55)); }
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
  const client = createRateClient({ app: options.app, server: options.server, wallet });
  const site = (() => { try { return new URL(options.server).host; } catch { return options.server; } })();

  const scrim = doc.createElement('div');
  scrim.id = 'nq-rate-scrim';
  scrim.className = 'nq-rate-scrim';
  if (options.theme) applyTheme(scrim, options.theme);
  const stars = [1, 2, 3, 4, 5].map((n) =>
    `<button type="button" class="nq-rate-star" data-star="${n}" role="radio" aria-checked="false" ` +
    `aria-label="${escapeHtml(t('shell.rateStars', { n }))}">${STAR_FILLED}</button>`).join('');
  scrim.innerHTML = `
    <div class="nq-rate-card" role="dialog" aria-modal="true" aria-labelledby="nq-rate-title">
      <h2 class="nq-rate-title" id="nq-rate-title">${escapeHtml(t('shell.rateHow', { app: options.app }))}</h2>
      <p class="nq-rate-sub">${escapeHtml(t('shell.rateSub'))}</p>
      <div class="nq-rate-stars" role="radiogroup" aria-label="${escapeHtml(t('shell.rateApp'))}">${stars}</div>
      <div class="nq-rate-seg">
        <button type="button" class="nq-rate-seg-btn" data-kind="review" aria-pressed="true">${escapeHtml(t('shell.rateReview'))}</button>
        <button type="button" class="nq-rate-seg-btn" data-kind="idea" aria-pressed="false">${escapeHtml(t('shell.fbIdea'))}</button>
      </div>
      <textarea class="nq-fb-input nq-rate-text" id="nq-rate-text" maxlength="1000"
        aria-label="${escapeHtml(t('shell.rateReview'))}"></textarea>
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
  const similarBox = q<HTMLElement>('#nq-rate-similar');
  const similarList = q<HTMLElement>('#nq-rate-similar-list');
  const starBtns = [...scrim.querySelectorAll<HTMLButtonElement>('.nq-rate-star')];
  const segBtns = [...scrim.querySelectorAll<HTMLButtonElement>('.nq-rate-seg-btn')];

  let starCount = 0;
  let kind: RateKind = 'review';
  let busy = false;

  const say = (key: string | null, info = false): void => {
    msgEl.hidden = !key;
    msgEl.textContent = key ? t(key) : '';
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
    footEl.textContent = t('shell.rateSignedAs', { name, site });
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
    textEl.maxLength = kind === 'idea' ? 2000 : 1000;
    textEl.placeholder = t(kind === 'idea' ? 'shell.ratePlaceholderIdea' : 'shell.ratePlaceholderReview');
    textEl.setAttribute('aria-label', t(kind === 'idea' ? 'shell.fbIdea' : 'shell.rateReview'));
    say(null);
    if (kind === 'review') similarBox.hidden = true;
    else scheduleSimilar();
  }
  for (const b of segBtns) b.addEventListener('click', () => setKind(b.dataset.kind as RateKind));

  // ---- similar ideas, debounced ---------------------------------------------
  let similarTimer: ReturnType<typeof setTimeout> | undefined;
  let similarSeq = 0;
  function scheduleSimilar(): void {
    clearTimeout(similarTimer);
    if (kind !== 'idea') return;
    const query = textEl.value.trim();
    if (query.length < 4) { similarBox.hidden = true; return; }
    similarTimer = setTimeout(async () => {
      const seq = ++similarSeq;
      const posts = await client.similar(query);
      // A slower answer to an older query must not overwrite a newer one.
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
      btn.addEventListener('click', async () => {
        if (!(await ensureConnected())) return;
        btn.disabled = true;
        const r = await client.vote(post.id);
        btn.disabled = false;
        if (!r.ok) { say(r.error ?? 'shell.fbFailed'); return; }
        say(null);
        paint(Number.isFinite(r.votes) ? r.votes! : post.votes, !!r.voted);
        renderFoot();
      });
      item.append(title, btn);
      similarList.appendChild(item);
    }
  }

  // ---- wallet required -------------------------------------------------------
  /** True when an account is connected. Otherwise the FIRST tap explains and
   *  turns Send into Connect wallet; the next one opens the wallet. The text
   *  stays where it is either way. */
  let askedToConnect = false;
  async function ensureConnected(): Promise<boolean> {
    if (wallet.account) return true;
    if (!askedToConnect) {
      askedToConnect = true;
      say('shell.rateConnectFirst', true);
      sendBtn.textContent = t('shell.connectWallet');
      return false;
    }
    try { await wallet.connect(); } catch { /* dismissed: still not connected */ }
    if (!wallet.account) return false;
    askedToConnect = false;
    say(null);
    sendBtn.textContent = t('shell.fbSend');
    renderFoot();
    // Connected, and deliberately NOT carried on into signing: the Hub opens
    // its signing popup as a new window, and a popup opened at the end of
    // another popup's promise is no longer inside a user gesture, so browsers
    // block it. One more tap on Send is the reliable route.
    return false;
  }

  const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') close(); };
  function close(): void {
    clearTimeout(similarTimer);
    scrim.remove();
    doc.removeEventListener('keydown', onKey);
  }
  scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) close(); });
  doc.addEventListener('keydown', onKey);
  textEl.addEventListener('input', () => { say(null); scheduleSimilar(); });
  anonEl.addEventListener('change', renderFoot);

  sendBtn.addEventListener('click', async () => {
    if (busy) return;
    const input: RateInput = { kind, stars: starCount, text: textEl.value, anonymous: anonEl.checked };
    const errKey = validateRateInput(input);
    if (errKey) { say(errKey); return; }
    if (!(await ensureConnected())) return;

    busy = true;
    sendBtn.disabled = true;
    sendBtn.textContent = t('shell.fbSending');
    say(null);
    let result: RateSubmitResult;
    if (kind === 'review') {
      result = await client.rate({ stars: starCount, text: input.text, anonymous: input.anonymous });
    } else {
      result = await client.postIdea({ text: input.text, anonymous: input.anonymous });
      // Stars tapped on the Idea tab are a rating too. Sent without text, so
      // an earlier written review is the server's to keep (see the contract).
      if (result.ok && starCount > 0) {
        const r = await client.rate({ stars: starCount, anonymous: input.anonymous });
        if (!r.ok) result = r;
      }
    }
    busy = false;
    sendBtn.disabled = false;
    sendBtn.textContent = t('shell.fbSend');
    renderFoot();

    if (result.ok) {
      close();
      sheetToast(doc, t('shell.rateThanks'), options.theme);
      options.onSubmitted?.(result);
      return;
    }
    // Failed: the sheet stays, the text stays.
    say(result.error ?? 'shell.fbFailed');
  });

  setKind('review');
  paintStars();
  renderFoot();
  textEl.focus();
}
