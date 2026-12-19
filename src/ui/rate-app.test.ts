// Rate this app: the row's place in the menu, the opt-out, the wire format the
// nimiq.build contract fixes, and the two promises the sheet makes to the
// person using it: a failed send keeps their text, and no full address is
// ever painted.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { mountMiniWallet, MINI_WALLET_CSS, type CornerControlOptions } from './corner-control';
import {
  createRateClient,
  clearRateTokens,
  defaultRateApp,
  resolveRateApp,
  shortAddress,
  splitIdea,
  validateRateInput,
  openRateAppSheet,
  RATE_SHEET_CSS,
  expectedChallenge,
  CHALLENGE_FRESH_MS,
  CHALLENGE_REFRESH_MS,
  type RateClock,
} from './rate-app';
import { defaultReportBugRepo } from './report-bug';
import { createI18n } from '../i18n';
import { mergeLocales, shellLocales } from '../locales';
import type { Wallet } from '../wallet';

const ME = 'NQ53 VN1C MLA8 YNXD 7HR1 CDYK DHHF GN7Q 714B';
const ME_COMPACT = ME.replace(/ /g, '');
const SERVER = 'https://fb.test';
const NONCE = '0123456789abcdef0123456789abcdef';
const KEYS = ['window', 'document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'Event', 'KeyboardEvent'] as const;

let saved: Record<string, unknown> = {};
let realFetch: typeof fetch;

type Call = { method: string; url: string; body: unknown; bearer: string | null };
let calls: Call[] = [];
/** Route by "METHOD path". A function answer gets the call. */
let routes: Record<string, (c: Call) => { status?: number; json?: unknown }> = {};

function defaultRoutes(): typeof routes {
  return {
    'GET /api/challenge': () => ({ json: { nonce: NONCE, message: `nimiq.build sign-in\napp: nimiq.cool\nnonce: ${NONCE}` } }),
    'POST /api/session': () => ({ json: { token: 'tok-1', display: 'NQ53 ... 714B' } }),
    'PUT /api/apps/nimiq.cool/rating': () => ({ json: { rating: {} } }),
    'POST /api/apps/nimiq.cool/posts': () => ({ json: { post: { id: 'p9' } } }),
    'POST /api/posts/p1/vote': () => ({ json: { votes: 24, voted: true } }),
    'GET /api/apps/nimiq.cool/similar': () => ({ json: { posts: [{ id: 'p1', title: 'Sort and filter the shop', votes: 23 }] } }),
  };
}

beforeEach(() => {
  const w = new Window();
  saved = {};
  for (const k of KEYS) {
    saved[k] = (globalThis as Record<string, unknown>)[k];
    (globalThis as Record<string, unknown>)[k] = (w as unknown as Record<string, unknown>)[k] ?? saved[k];
  }
  realFetch = globalThis.fetch;
  calls = [];
  routes = defaultRoutes();
  clearRateTokens();
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const call: Call = {
      method: init?.method ?? 'GET',
      url,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      bearer: headers.Authorization ?? null,
    };
    calls.push(call);
    const route = routes[`${call.method} ${u.pathname}`];
    if (!route) return { ok: true, status: 200, json: async () => ({ result: { data: null } }) } as Response;
    const { status = 200, json = {} } = route(call);
    return { ok: status >= 200 && status < 300, status, json: async () => json } as Response;
  }) as unknown as typeof fetch;
});
afterEach(() => {
  for (const k of KEYS) (globalThis as Record<string, unknown>)[k] = saved[k];
  globalThis.fetch = realFetch;
});

function makeWallet(connected = true, sign: 'ok' | 'decline' = 'ok'): Wallet & { signed: string[]; connectElsewhere: () => void } {
  let account: { address: string; label: string } | null = connected ? { address: ME, label: 'Me' } : null;
  const signed: string[] = [];
  const listeners = new Set<(a: typeof account) => void>();
  return {
    mode: 'hub',
    get account() { return account; },
    connect: async () => { account = { address: ME, label: 'Me' }; return account; },
    signAndSend: async () => ({ txHash: '' }),
    pay: async () => ({ txHash: 'x' }),
    signMessage: async (message: string) => {
      if (sign === 'decline') throw new Error('User cancelled');
      signed.push(message);
      return { address: ME, message, publicKeyHex: 'ab'.repeat(32), signatureHex: 'cd'.repeat(64), prefix: 'signed-message' };
    },
    onAccountChange: (cb: (a: typeof account) => void) => { listeners.add(cb); return () => listeners.delete(cb); },
    disconnect: () => { account = null; },
    /** A connect from outside the sheet, e.g. the corner menu. */
    connectElsewhere: () => { account = { address: ME, label: 'Me' }; for (const cb of listeners) cb(account); },
    signed,
  } as unknown as Wallet & { signed: string[]; connectElsewhere: () => void };
}

const i18n = () => createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: 'en' });
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const path = (c: Call) => `${c.method} ${new URL(c.url).pathname}`;

function mount(extra: Partial<CornerControlOptions> = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  mountMiniWallet(host, { wallet: makeWallet(), i18n: i18n(), balance: false, ...extra });
  return host;
}

/** The More sub-view's rows, in paint order. */
function rows(host: HTMLElement): string[] {
  return [...host.querySelector('.nq-cc-view-more')!.children].map((c) => {
    if (c.classList.contains('nq-cc-divider')) return c.classList.contains('nq-cc-footer-divider') ? 'divider:footer' : 'divider';
    if (c.classList.contains('nq-cc-rate')) return 'rate';
    if (c.classList.contains('nq-cc-footer')) return 'footer';
    if (c.classList.contains('nq-cc-row')) return c.textContent?.includes('Switch') ? 'switch' : 'row';
    return 'section';
  });
}

function openSheet(wallet = makeWallet()) {
  openRateAppSheet(document, i18n(), wallet, { app: 'nimiq.cool', server: SERVER });
  const scrim = document.querySelector('.nq-rate-scrim') as HTMLElement;
  expect(scrim).not.toBeNull();
  const $ = <T extends Element>(sel: string) => scrim.querySelector(sel) as unknown as T;
  return {
    scrim,
    wallet,
    text: $<HTMLTextAreaElement>('#nq-rate-text'),
    send: $<HTMLButtonElement>('#nq-rate-send'),
    msg: $<HTMLElement>('#nq-rate-msg'),
    foot: $<HTMLElement>('#nq-rate-foot'),
    anon: $<HTMLInputElement>('#nq-rate-anon'),
    star: (n: number) => $<HTMLButtonElement>(`[data-star="${n}"]`),
    kind: (k: string) => $<HTMLButtonElement>(`[data-kind="${k}"]`),
  };
}

describe('the menu row', () => {
  const both = { rateApp: { app: 'nimiq.cool' }, reportBug: { bot: { repo: 'nimiq.cool' } } } as const;

  test('sits in More below Switch account and directly above the Disconnect divider; Report sits in the strip', () => {
    const host = mount(both);
    const order = rows(host);
    const i = order.indexOf('rate');
    expect(i).toBeGreaterThan(-1);
    expect(order[i - 1]).toBe('switch');
    expect(order[i + 1]).toBe('divider:footer');
    expect(host.querySelector('.nq-cc-strip .nq-cc-report')).not.toBeNull();
  });

  test('carries the star glyph and the label, and no wallet-state gate', () => {
    const host = mount(both);
    const row = host.querySelector('.nq-cc-rate')!;
    expect(row.textContent).toBe('Rate this app');
    expect(row.querySelector('.nq-cc-cashlink-slot svg')).not.toBeNull();
    expect(row.className).not.toContain('nq-cc-when-');
  });

  test('with Open in Nimiq Pay above the switch row, the shared divider is ungated because Rate is ungated', () => {
    const host = mount({ rateApp: { app: 'nimiq.cool' }, reportBug: false, openInPay: 'https://wallet.nimiq.com' });
    const order = rows(host);
    expect(order).toContain('rate');
    const divider = host.querySelector('.nq-cc-view-more')!.children[order.indexOf('switch') - 1]!;
    expect(divider.className).not.toContain('nq-cc-when-connected');
  });

  test('rateApp: false removes it', () => {
    expect(rows(mount({ ...both, rateApp: false }))).not.toContain('rate');
  });

  test('undefined derives from the hostname, and a host it cannot place gets no row', () => {
    // happy-dom's page is about:blank, which derives to nothing, like localhost.
    expect(rows(mount({ reportBug: false }))).not.toContain('rate');
  });

  test('no wallet, or an identity account, means no row: there is nothing to sign with', () => {
    expect(rows(mount({ ...both, wallet: undefined }))).not.toContain('rate');
    expect(rows(mount({ ...both, identity: true }))).not.toContain('rate');
  });

  test('tapping it closes the menu and opens the sheet', () => {
    const host = mount(both);
    (host.querySelector('.nq-cc-rate') as HTMLElement).click();
    expect(document.querySelector('.nq-rate-scrim')).not.toBeNull();
    expect(document.querySelector('#nq-rate-title')!.textContent).toBe("How's your experience?");
  });
});

describe('the app slug', () => {
  test('is the bug reporter derivation, not a copy of it', () => {
    for (const h of ['nimiq.cool', 'nimiq-cool.fly.dev', 'www.nimiq.kids', 'swellet.app', 'nimiq.com', 'localhost', '10.0.0.4']) {
      expect(defaultRateApp(h)).toBe(defaultReportBugRepo(h));
    }
  });

  test('object form overrides app and server; server defaults to nimiq.build', () => {
    expect(resolveRateApp(undefined, 'nimiq-cool.fly.dev')).toMatchObject({ app: 'nimiq.cool', server: 'https://nimiq.build' });
    expect(resolveRateApp({ app: 'nimiq.tips', server: 'https://x.test/' }, 'localhost')).toMatchObject({ app: 'nimiq.tips', server: 'https://x.test' });
    expect(resolveRateApp(false, 'nimiq.cool')).toBeNull();
    expect(resolveRateApp({}, 'localhost')).toBeNull();
  });
});

describe('pure helpers', () => {
  test('shortAddress is first four and last four, nothing between', () => {
    expect(shortAddress(ME)).toBe('NQ53 ... 714B');
    expect(shortAddress(ME_COMPACT)).toBe('NQ53 ... 714B');
  });

  test('a review needs a star; an idea needs a title of 3 characters', () => {
    expect(validateRateInput({ kind: 'review', stars: 0, text: 'great', anonymous: false })).toBe('shell.rateErrStars');
    expect(validateRateInput({ kind: 'review', stars: 4, text: '', anonymous: false })).toBeNull();
    expect(validateRateInput({ kind: 'idea', stars: 0, text: ' ab ', anonymous: false })).toBe('shell.rateErrIdea');
    expect(validateRateInput({ kind: 'idea', stars: 0, text: 'Dark mode', anonymous: false })).toBeNull();
  });

  // Review finding 5: the old check counted the whole text, so "Hi\n..." passed
  // and then sent the server a 2 character title it refuses.
  test('a short first line gives way to the whole text as the title, and it validates on the title', () => {
    expect(splitIdea('Hi\nplease add dark mode')).toEqual({ title: 'Hi please add dark mode', body: 'Hi\nplease add dark mode' });
    expect(splitIdea('1.\n2.')).toEqual({ title: '1. 2.', body: '1.\n2.' });
    expect(validateRateInput({ kind: 'idea', stars: 0, text: 'ab\n', anonymous: false })).toBe('shell.rateErrIdea');
    expect(validateRateInput({ kind: 'idea', stars: 0, text: 'Hi\nmore', anonymous: false })).toBeNull();
    const long = `x\n${'word '.repeat(40).trim()}`;
    expect(splitIdea(long).title.length).toBeLessThanOrEqual(120);
  });

  test('an idea title is its first line, capped at 120, and nothing typed is dropped', () => {
    expect(splitIdea('  Sort by price  ')).toEqual({ title: 'Sort by price' });
    expect(splitIdea('Sort by price\nand by date too')).toEqual({ title: 'Sort by price', body: 'Sort by price\nand by date too' });
    const long = 'word '.repeat(600).trim();
    const s = splitIdea(long);
    expect(s.title.length).toBeLessThanOrEqual(120);
    expect(s.body).toBe(long); // not cut at 2000: validation refuses it instead
  });

  // Review finding 6: over the limit is an error, never a silent cut.
  test('over 1000 on Review, or 2000 on Idea, is refused, not trimmed', () => {
    const r = (text: string, kind: 'review' | 'idea') => validateRateInput({ kind, stars: 4, text, anonymous: false });
    expect(r('a'.repeat(1000), 'review')).toBeNull();
    expect(r('a'.repeat(1001), 'review')).toBe('shell.rateErrLong');
    expect(r(`Idea\n${'a'.repeat(1990)}`, 'idea')).toBeNull();
    expect(r(`Idea\n${'a'.repeat(2001)}`, 'idea')).toBe('shell.rateErrLong');
  });

  test('every string the sheet uses exists in every locale', () => {
    const keys = Object.keys(shellLocales.en as Record<string, string>).filter((k) => k.startsWith('shell.rate'));
    expect(keys.length).toBeGreaterThanOrEqual(22); // rateSub and rateConnectFirst removed with the approved copy
    for (const [loc, m] of Object.entries(shellLocales)) {
      for (const k of keys) expect((m as Record<string, string>)[k], `${loc}:${k}`).toBeDefined();
    }
  });
});

describe('the wire format (nimiq.build v1)', () => {
  const client = (w = makeWallet(), now?: () => number) =>
    createRateClient({ app: 'nimiq.cool', server: SERVER, wallet: w, now });

  /** prefetch, then authorize in "the tap", then wait for the token. */
  async function signedIn(c: ReturnType<typeof client>): Promise<string> {
    await c.prefetch();
    const pending = c.authorize();
    if (typeof pending === 'string') throw new Error(pending);
    const token = await pending;
    if (typeof token !== 'string') throw new Error(token.error);
    return token;
  }

  test('a rating: prefetched challenge, signature, session, then PUT with the bearer', async () => {
    const w = makeWallet();
    const c = client(w);
    const token = await signedIn(c);
    const r = await c.rate(token, { stars: 4, text: '  love it ', anonymous: true });
    expect(r.ok).toBe(true);
    expect(calls.map(path)).toEqual(['GET /api/challenge', 'POST /api/session', 'PUT /api/apps/nimiq.cool/rating']);
    expect(new URL(calls[0]!.url).searchParams.get('app')).toBe('nimiq.cool');
    expect(w.signed).toEqual([`nimiq.build sign-in\napp: nimiq.cool\nnonce: ${NONCE}`]);
    expect(calls[1]!.body).toEqual({ nonce: NONCE, publicKey: 'ab'.repeat(32), signature: 'cd'.repeat(64), prefix: 'signed-message' });
    expect(calls[2]!.bearer).toBe('Bearer tok-1');
    expect(calls[2]!.body).toEqual({ stars: 4, text: 'love it', anonymous: true });
  });

  // Review finding 1: Safari only opens the Hub popup inside the gesture.
  test('authorize() calls signMessage synchronously, before any await', async () => {
    const w = makeWallet();
    const c = client(w);
    await c.prefetch();
    const n = calls.length;
    const pending = c.authorize();
    expect(w.signed).toHaveLength(1); // already signed, in the same tick
    expect(calls.length).toBe(n); // and no request went out first
    expect(typeof pending).not.toBe('string');
    await pending;
  });

  test('with no fresh challenge in hand, the tap does not sign; it fetches one and says not-ready', async () => {
    const w = makeWallet();
    const c = client(w);
    expect(c.authorize()).toBe('not-ready');
    expect(w.signed).toHaveLength(0);
    await tick(5);
    expect(calls.map(path)).toEqual(['GET /api/challenge']);
    const next = c.authorize(); // the next tap signs
    expect(typeof next).not.toBe('string');
    await next;
  });

  test('a challenge is refreshed before its TTL, and a stale one is never signed', async () => {
    let t = 0;
    const w = makeWallet();
    const c = client(w, () => t);
    await c.prefetch();
    t = CHALLENGE_REFRESH_MS + 1;
    await c.prefetch(); // the 8 minute refresh refetches
    expect(calls.filter((x) => path(x) === 'GET /api/challenge')).toHaveLength(2);
    t += CHALLENGE_FRESH_MS; // now stale
    expect(c.authorize()).toBe('not-ready');
    expect(w.signed).toHaveLength(0);
  });

  test('prefetch warms the wallet signer (the Hub client import)', async () => {
    let warmed = 0;
    const w = makeWallet();
    (w as unknown as { prepareSigning: () => Promise<void> }).prepareSigning = async () => { warmed += 1; };
    await client(w).prefetch();
    expect(warmed).toBe(1);
  });

  test('a stars-only rating sends { stars } alone: no text, no anonymous', async () => {
    const c = client();
    const token = await signedIn(c);
    await c.rate(token, { stars: 5 });
    expect(calls.at(-1)!.body).toEqual({ stars: 5 });
    await c.rate(token, { stars: 5, text: '   ', anonymous: false });
    expect(calls.at(-1)!.body).toEqual({ stars: 5, anonymous: false });
  });

  test('an idea POSTs kind idea with a title, and the token is reused: one signature per page', async () => {
    const w = makeWallet();
    const c = client(w);
    const token = await signedIn(c);
    await c.postIdea(token, { text: 'Let me sort the shop by price', anonymous: false });
    const again = c.authorize();
    expect(typeof again).not.toBe('string');
    await c.vote((await again) as string, 'p1');
    expect(calls.map(path)).toEqual([
      'GET /api/challenge', 'POST /api/session',
      'POST /api/apps/nimiq.cool/posts', 'POST /api/posts/p1/vote',
    ]);
    expect(calls[2]!.body).toEqual({ kind: 'idea', title: 'Let me sort the shop by price', anonymous: false });
    expect(calls[3]!.bearer).toBe('Bearer tok-1');
    expect(w.signed).toHaveLength(1);
  });

  // Review finding 1, second half: never sign again outside a tap.
  test('a 401 drops the token and asks for one more tap; it does not sign again by itself', async () => {
    routes['PUT /api/apps/nimiq.cool/rating'] = () => ({ status: 401, json: { error: 'unauthorized' } });
    const w = makeWallet();
    const c = client(w);
    const token = await signedIn(c);
    const r = await c.rate(token, { stars: 3, anonymous: false });
    expect(r).toMatchObject({ ok: false, status: 401, error: 'shell.rateErrAgain' });
    expect(w.signed).toHaveLength(1);
    expect(c.hasToken()).toBe(false);
    await tick(5);
    expect(calls.at(-1)!.url).toContain('/api/challenge'); // a fresh one, ready for that tap
  });

  test('the similar lookup is public: no challenge, no signature', async () => {
    const w = makeWallet();
    const posts = await client(w).similar('sort shop');
    expect(posts).toEqual([{ id: 'p1', title: 'Sort and filter the shop', votes: 23, voted: false }]);
    expect(calls.map(path)).toEqual(['GET /api/apps/nimiq.cool/similar']);
    expect(new URL(calls[0]!.url).searchParams.get('q')).toBe('sort shop');
    expect(w.signed).toHaveLength(0);
  });

  test('server codes become i18n keys, and a declined signature opens no session', async () => {
    routes['PUT /api/apps/nimiq.cool/rating'] = () => ({ status: 429, json: { error: 'rate_limited' } });
    const c = client();
    expect((await c.rate(await signedIn(c), { stars: 3 })).error).toBe('shell.rateErrLimited');
    clearRateTokens();
    routes['GET /api/challenge'] = () => ({ status: 404, json: { error: 'unknown_app' } });
    const c2 = client();
    await c2.prefetch();
    expect(c2.authorize()).toBe('not-ready');
    await tick(5);
    expect(c2.prefetchError()).toBe('shell.rateErrUnknownApp');
    routes = defaultRoutes();
    calls = [];
    const c3 = client(makeWallet(true, 'decline'));
    await c3.prefetch();
    const out = await (c3.authorize() as Promise<string | { error: string }>);
    // A Hub wallet that declines says where to log in (12-03, Brave knew no wallet).
    expect(out).toEqual({ error: 'shell.rateErrSignHub' });
    expect(calls.map(path)).not.toContain('POST /api/session');
    // Nimiq Pay has no Hub to log in to: it keeps the plain message.
    const pay = Object.assign(makeWallet(true, 'decline'), { mode: 'miniapp' as const });
    const c4 = client(pay);
    await c4.prefetch();
    expect(await (c4.authorize() as Promise<string | { error: string }>)).toEqual({ error: 'shell.rateErrSign' });
  });
});

/** Hold every request whose URL contains `part` until release() is called. */
function holdRequests(part: string): () => void {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  const inner = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).includes(part)) await gate;
    return inner(url, init);
  }) as unknown as typeof fetch;
  return () => release();
}

describe('the sheet', () => {
  test('a failed send keeps the sheet, the stars and the text, and says why inside it', async () => {
    routes['PUT /api/apps/nimiq.cool/rating'] = () => ({ status: 503, json: { error: 'down' } });
    const s = openSheet();
    await tick(5);
    s.star(4).click();
    s.text.value = 'The timer froze but I still love it';
    s.send.click();
    await tick(10);
    expect(document.querySelector('.nq-rate-scrim')).not.toBeNull();
    expect(s.text.value).toBe('The timer froze but I still love it');
    expect(s.msg.hidden).toBe(false);
    expect(s.msg.textContent).toBe('That did not send.');
    expect(s.star(4).classList.contains('nq-rate-on')).toBe(true);
    expect(s.send.disabled).toBe(false);
  });

  test('opening the sheet prefetches the challenge, so Send signs inside the tap', async () => {
    const s = openSheet();
    await tick(5);
    expect(calls.map(path)).toEqual(['GET /api/challenge']);
    s.star(5).click();
    s.send.click();
    expect(s.wallet.signed).toHaveLength(1); // synchronous with the click
    await tick(10);
    expect(document.querySelector('.nq-rate-scrim')).toBeNull();
    expect(calls.at(-1)!.body).toEqual({ stars: 5, anonymous: false });
  });

  test('a tap before the challenge arrives says to tap once more, and keeps everything', async () => {
    const release = holdRequests('/api/challenge');
    const s = openSheet();
    s.star(3).click();
    s.text.value = 'keep';
    s.send.click();
    expect(s.wallet.signed).toHaveLength(0);
    expect(s.msg.textContent).toBe('Almost ready. Tap once more.');
    expect(s.text.value).toBe('keep');
    release();
    await tick(10);
    s.send.click();
    expect(s.wallet.signed).toHaveLength(1);
    await tick(10);
  });

  // Review finding 2.
  test('an idea that posted is never posted again; a failed stars half closes with a note', async () => {
    routes['PUT /api/apps/nimiq.cool/rating'] = () => ({ status: 503, json: {} });
    const s = openSheet();
    await tick(5);
    s.star(4).click();
    s.kind('idea').click();
    s.text.value = 'Sort the shop by price';
    s.send.click();
    await tick(15);
    expect(calls.filter((c) => path(c) === 'POST /api/apps/nimiq.cool/posts')).toHaveLength(1);
    expect(document.querySelector('.nq-rate-scrim')).toBeNull();
    expect(document.querySelector('.nq-fb-toast')!.textContent).toBe('Your idea is posted. The stars did not save.');
  });

  // Review finding 4.
  test('stars from the Idea tab go as { stars } alone', async () => {
    const s = openSheet();
    await tick(5);
    s.star(2).click();
    s.kind('idea').click();
    s.anon.checked = true;
    s.text.value = 'Sort the shop by price';
    s.send.click();
    await tick(15);
    const rating = calls.find((c) => path(c) === 'PUT /api/apps/nimiq.cool/rating')!;
    expect(rating.body).toEqual({ stars: 2 });
    const idea = calls.find((c) => path(c) === 'POST /api/apps/nimiq.cool/posts')!;
    expect(idea.body).toEqual({ kind: 'idea', title: 'Sort the shop by price', anonymous: true });
  });

  // Review finding 6.
  test('over 1000 on Review: live counter, inline error, nothing cut, nothing sent', async () => {
    const s = openSheet();
    await tick(5);
    expect(s.text.hasAttribute('maxlength')).toBe(false);
    const count = document.querySelector('#nq-rate-count') as HTMLElement;
    s.star(4).click();
    s.text.value = 'a'.repeat(950);
    s.text.dispatchEvent(new Event('input'));
    expect(count.hidden).toBe(false);
    expect(count.textContent).toBe('950 / 1000');
    expect(s.msg.hidden).toBe(true);
    s.text.value = 'a'.repeat(1004);
    s.text.dispatchEvent(new Event('input'));
    expect(count.textContent).toBe('1004 / 1000');
    expect(count.classList.contains('nq-rate-over')).toBe(true);
    expect(s.msg.textContent).toBe('That is over 1000 characters. Shorten it to send.');
    const before = calls.length;
    s.send.click();
    await tick(5);
    expect(calls.length).toBe(before);
    expect(s.wallet.signed).toHaveLength(0);
    expect(s.text.value.length).toBe(1004);
    s.text.value = 'a'.repeat(999);
    s.text.dispatchEvent(new Event('input'));
    expect(s.msg.hidden).toBe(true);
  });

  test('no star on Review is caught before any signature', async () => {
    const s = openSheet();
    await tick(5);
    s.send.click();
    expect(s.msg.textContent).toBe('Tap a star first.');
    expect(s.wallet.signed).toHaveLength(0);
  });

  test('signed out, Send asks to connect first and keeps the text; nothing is signed', async () => {
    const s = openSheet(makeWallet(false));
    s.star(3).click();
    s.text.value = 'keep me';
    s.send.click();
    await tick(5);
    expect(s.msg.hidden).toBe(true); // the line under Send already says it
    expect(s.send.textContent).toBe('Connect wallet');
    // Said exactly once on the sheet, not twice.
    const said = (document.querySelector('.nq-rate-scrim')!.textContent ?? '').split("Connect a wallet to post. It's free.").length - 1;
    expect(said).toBe(1);
    // Only the challenge prefetch (it is not tied to an account): nothing signed or written.
    expect(calls.map(path)).toEqual(['GET /api/challenge']);
    s.send.click(); // now it connects, and stops there
    await tick(5);
    expect(s.wallet.account).not.toBeNull();
    expect(s.send.textContent).toBe('Send');
    expect(s.text.value).toBe('keep me');
    expect(s.wallet.signed).toHaveLength(0);
    expect(calls.map(path).every((p) => p === 'GET /api/challenge')).toBe(true); // ready for the next tap
  });

  test('connecting from the corner menu after the first tap turns the button back to Send', async () => {
    const s = openSheet(makeWallet(false));
    s.star(4).click();
    s.send.click();
    expect(s.send.textContent).toBe('Connect wallet');
    s.wallet.connectElsewhere();
    expect(s.send.textContent).toBe('Send');
    expect(s.foot.textContent).toBe('Posts publicly as NQ53 ... 714B');
    await tick(5);
    s.send.click(); // a real send now, not a second connect
    expect(s.wallet.signed).toHaveLength(1);
    await tick(10);
    expect(document.querySelector('.nq-rate-scrim')).toBeNull();
  });

  test('the full address is never painted; the short form or Anonymous is', () => {
    const s = openSheet();
    const text = () => document.body.textContent ?? '';
    const html = () => document.body.innerHTML;
    expect(s.foot.textContent).toBe('Posts publicly as NQ53 ... 714B');
    s.anon.checked = true;
    s.anon.dispatchEvent(new Event('change'));
    expect(s.foot.textContent).toBe('Posts publicly as Anonymous');
    for (const full of [ME, ME_COMPACT]) {
      expect(text().includes(full)).toBe(false);
      expect(html().includes(full)).toBe(false);
    }
  });

  test('the full address is not painted in the menu row either, with the sheet open', () => {
    const host = mount({ rateApp: { app: 'nimiq.cool', server: SERVER }, reportBug: false, receive: false });
    (host.querySelector('.nq-cc-rate') as HTMLElement).click();
    const sheet = document.querySelector('.nq-rate-scrim')!;
    expect(sheet.textContent!.includes(ME_COMPACT)).toBe(false);
    expect(sheet.textContent!.includes(ME)).toBe(false);
  });

  test('Idea: typing looks up similar ideas (debounced), and Me too votes in the tap', async () => {
    const s = openSheet();
    await tick(5);
    s.kind('idea').click();
    s.text.value = 'Sort the shop';
    s.text.dispatchEvent(new Event('input'));
    s.text.value = 'Sort the shop by price';
    s.text.dispatchEvent(new Event('input'));
    await tick(450);
    const lookups = calls.filter((c) => path(c) === 'GET /api/apps/nimiq.cool/similar');
    expect(lookups).toHaveLength(1); // debounced: two keystrokes, one request
    const item = document.querySelector('.nq-rate-similar-item')!;
    expect(item.textContent).toContain('Sort and filter the shop');
    const metoo = item.querySelector('.nq-rate-metoo') as HTMLButtonElement;
    expect(metoo.textContent).toBe('23 Me too');
    metoo.click();
    expect(s.wallet.signed).toHaveLength(1); // signed in the tap
    await tick(10);
    expect(metoo.textContent).toBe('24 Me too');
    expect(metoo.getAttribute('aria-pressed')).toBe('true');
    expect(calls.map(path)).toContain('POST /api/posts/p1/vote');
  });

  // Review finding 3: an answer in flight must not paint after the text drops
  // below the lookup floor.
  test('a lookup still in flight never paints once the query is gone', async () => {
    const release = holdRequests('/similar');
    const s = openSheet();
    s.kind('idea').click();
    s.text.value = 'Sort the shop';
    s.text.dispatchEvent(new Event('input'));
    await tick(450); // timer fired, request pending
    s.text.value = 'So';
    s.text.dispatchEvent(new Event('input'));
    release();
    await tick(10);
    expect(document.querySelector('.nq-rate-similar-item')).toBeNull();
    expect((document.querySelector('#nq-rate-similar') as HTMLElement).hidden).toBe(true);
  });

  test('server titles are text, never markup', async () => {
    routes['GET /api/apps/nimiq.cool/similar'] = () => ({ json: { posts: [{ id: 'x', title: '<img src=x onerror=alert(1)>', votes: 1 }] } });
    const s = openSheet();
    s.kind('idea').click();
    s.text.value = 'anything here';
    s.text.dispatchEvent(new Event('input'));
    await tick(450);
    expect(document.querySelector('.nq-rate-similar-item img')).toBeNull();
    expect(document.querySelector('.nq-rate-similar-title')!.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  test('backdrop pointerdown dismisses; a tap inside the card does not', () => {
    const s = openSheet();
    s.scrim.querySelector('.nq-rate-card')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(document.querySelector('.nq-rate-scrim')).not.toBeNull();
    s.scrim.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(document.querySelector('.nq-rate-scrim')).toBeNull();
  });

  test('close button dismisses the sheet and stops the refresh timer', async () => {
    const fc = fakeClock();
    openRateAppSheet(document, i18n(), makeWallet(), { app: 'nimiq.cool', server: SERVER, clock: fc.clock });
    await tick(5);
    expect(fc.timers.filter((x) => x.on)).toHaveLength(1);
    const close = document.querySelector('.nq-rate-scrim .nq-sheet-close') as HTMLButtonElement;
    expect(close).not.toBeNull();
    expect(close.getAttribute('aria-label')).toBe('Close');
    close.click();
    expect(document.querySelector('.nq-rate-scrim')).toBeNull();
    expect(fc.timers.filter((x) => x.on)).toHaveLength(0);
  });
});

/** A fake clock: `every` timers fire as `advance` walks time forward, and
 *  each tick's fetch is let settle before the next. */
function fakeClock(start = 0) {
  let t = start;
  const timers: Array<{ fn: () => void; ms: number; next: number; on: boolean }> = [];
  const clock: RateClock = {
    now: () => t,
    every: (fn, ms) => {
      const timer = { fn, ms, next: t + ms, on: true };
      timers.push(timer);
      return () => { timer.on = false; };
    },
  };
  async function advance(ms: number): Promise<void> {
    const end = t + ms;
    for (;;) {
      const due = timers.filter((x) => x.on && x.next <= end).sort((a, b) => a.next - b.next)[0];
      if (!due) break;
      t = due.next;
      due.next += due.ms;
      due.fn();
      await tick(2);
    }
    t = end;
  }
  return { clock, advance, set: (v: number) => { t = v; }, get: () => t, timers };
}

// Re-review of #36: an 8 minute interval started at open, against a challenge
// stamped when its fetch returned, skipped the first refresh and left Send
// "not ready" from 9 to 16 minutes.
describe('the challenge stays fresh for as long as the sheet is open', () => {
  test('Send at 9m30s signs immediately, with a slow first fetch', async () => {
    const fc = fakeClock();
    const release = holdRequests('/api/challenge');
    const w = makeWallet();
    openRateAppSheet(document, i18n(), w, { app: 'nimiq.cool', server: SERVER, clock: fc.clock });
    fc.set(2_000); // the first challenge comes back 2 s after open
    release();
    await tick(5);
    await fc.advance(9 * 60_000 + 30_000 - 2_000);
    expect(fc.get()).toBe(570_000);
    const scrim = document.querySelector('.nq-rate-scrim')!;
    (scrim.querySelector('[data-star="5"]') as HTMLElement).click();
    (scrim.querySelector('#nq-rate-send') as HTMLElement).click();
    expect(w.signed).toHaveLength(1); // signed inside the tap
    expect((scrim.querySelector('#nq-rate-msg') as HTMLElement).hidden).toBe(true); // not "Almost ready"
    await tick(10);
    expect(document.querySelector('.nq-rate-scrim')).toBeNull();
    expect(calls.filter((c) => path(c) === 'GET /api/challenge').length).toBeGreaterThanOrEqual(2);
  });

  test('signMessage runs inside the tap at 9m30s (client level, same clock)', async () => {
    const fc = fakeClock();
    const w = makeWallet();
    const c = createRateClient({ app: 'nimiq.cool', server: SERVER, wallet: w, clock: fc.clock });
    const stop = c.startRefresh();
    await c.prefetch();
    await fc.advance(570_000);
    const pending = c.authorize();
    expect(w.signed).toHaveLength(1);
    await pending;
    stop();
  });

  test('a challenge fetched later (an account change at 5m) is kept fresh the same way', async () => {
    const fc = fakeClock();
    const w = makeWallet();
    const c = createRateClient({ app: 'nimiq.cool', server: SERVER, wallet: w, clock: fc.clock });
    const stop = c.startRefresh();
    await fc.advance(5 * 60_000);
    await c.prefetch(true); // what the sheet's onAccountChange does
    await fc.advance(570_000);
    const pending = c.authorize();
    expect(w.signed).toHaveLength(1);
    await pending;
    stop();
  });

  test('closing the sheet stops the refresh', async () => {
    const fc = fakeClock();
    openRateAppSheet(document, i18n(), makeWallet(), { app: 'nimiq.cool', server: SERVER, clock: fc.clock });
    await tick(5);
    expect(fc.timers.filter((x) => x.on)).toHaveLength(1);
    document.querySelector('.nq-rate-scrim')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(fc.timers.filter((x) => x.on)).toHaveLength(0);
  });
});

describe('the approved copy (Andrew, 2026-12-01)', () => {
  test('title has no app name, and there is no subtitle in markup or in any locale', () => {
    openSheet();
    expect(document.querySelector('#nq-rate-title')!.textContent).toBe("How's your experience?");
    expect(document.querySelector('.nq-rate-sub')).toBeNull();
    expect(RATE_SHEET_CSS).not.toContain('.nq-rate-sub');
    for (const [loc, m] of Object.entries(shellLocales)) {
      expect((m as Record<string, string>)['shell.rateSub'], loc).toBeUndefined();
      expect((m as Record<string, string>)['shell.rateConnectFirst'], loc).toBeUndefined();
    }
  });

  test('the line under Send is one short sentence, balanced if it ever wraps', () => {
    const s = openSheet();
    expect(s.foot.textContent).toBe('Posts publicly as NQ53 ... 714B');
    expect(RATE_SHEET_CSS).toMatch(/\.nq-rate-foot \{[^}]*text-wrap:balance/);
    const out = openSheetSignedOut();
    expect(out.textContent).toBe("Connect a wallet to post. It's free.");
  });

  test('placeholders, labels and the thanks toast', async () => {
    const s = openSheet();
    expect(s.text.placeholder).toBe("What works? What's missing?");
    s.kind('idea').click();
    expect(s.text.placeholder).toBe('What should we add?');
    expect(document.querySelector('.nq-rate-similar-head')!.textContent).toBe('Already suggested');
    expect(document.querySelector('.nq-rate-anon')!.textContent).toBe('Post anonymously');
    s.kind('review').click();
    await tick(5);
    s.star(5).click();
    s.send.click();
    await tick(10);
    expect(document.querySelector('.nq-fb-toast')!.textContent).toBe('Thanks! Posted.');
  });

  test('no shipped rate string carries an em or en dash', () => {
    for (const [loc, m] of Object.entries(shellLocales)) {
      for (const [k, v] of Object.entries(m as Record<string, string>)) {
        if (k.startsWith('shell.rate')) expect(/[\u2013\u2014]/.test(v), `${loc}:${k}`).toBe(false);
      }
    }
  });
});

/** A signed-out sheet's foot line, in its own document so it does not collide
 *  with an open one. */
function openSheetSignedOut(): HTMLElement {
  document.querySelector('.nq-rate-scrim')?.remove();
  openRateAppSheet(document, i18n(), makeWallet(false), { app: 'nimiq.cool', server: SERVER });
  return document.querySelector('#nq-rate-foot') as HTMLElement;
}

// Security (v0.35.1): the rating sheet signs only nimiq.build's own sign-in
// text for this app; any other challenge is refused.
describe('only our own sign-in text is ever signed', () => {
  const FOREIGN = 'a foreign fixed text\nsigned for some other purpose';
  const bad: Array<[string, Record<string, unknown>]> = [
    ['a foreign fixed text', { nonce: NONCE, message: FOREIGN }],
    ['any other text', { nonce: NONCE, message: 'Transfer 1000 NIM to NQ00' }],
    ['a different app slug', { nonce: NONCE, message: `nimiq.build sign-in\napp: nimiq.tips\nnonce: ${NONCE}` }],
    ['extra lines after ours', { nonce: NONCE, message: `nimiq.build sign-in\napp: nimiq.cool\nnonce: ${NONCE}\n${FOREIGN}` }],
    ['extra lines before ours', { nonce: NONCE, message: `${FOREIGN}\nnimiq.build sign-in\napp: nimiq.cool\nnonce: ${NONCE}` }],
    ['a trailing newline', { nonce: NONCE, message: `nimiq.build sign-in\napp: nimiq.cool\nnonce: ${NONCE}\n` }],
    ['CRLF line ends', { nonce: NONCE, message: `nimiq.build sign-in\r\napp: nimiq.cool\r\nnonce: ${NONCE}` }],
    ['a nonce field that does not match the message', { nonce: 'f'.repeat(32), message: `nimiq.build sign-in\napp: nimiq.cool\nnonce: ${NONCE}` }],
    ['a nonce carrying a payload', { nonce: `${NONCE}\n${FOREIGN}`, message: `nimiq.build sign-in\napp: nimiq.cool\nnonce: ${NONCE}\n${FOREIGN}` }],
    ['a nonce of the wrong shape', { nonce: 'n1', message: 'nimiq.build sign-in\napp: nimiq.cool\nnonce: n1' }],
    ['an upper case nonce', { nonce: NONCE.toUpperCase(), message: `nimiq.build sign-in\napp: nimiq.cool\nnonce: ${NONCE.toUpperCase()}` }],
    ['a message that is not a string', { nonce: NONCE, message: { toString: () => FOREIGN } }],
  ];

  for (const [name, body] of bad) {
    test(`refuses ${name}: signMessage is never called`, async () => {
      routes['GET /api/challenge'] = () => ({ json: body });
      const w = makeWallet();
      const c = createRateClient({ app: 'nimiq.cool', server: SERVER, wallet: w });
      await c.prefetch();
      expect(c.authorize()).toBe('not-ready');
      expect(c.prefetchError()).toBe('shell.rateErrSign');
      await tick(5);
      expect(c.authorize()).toBe('not-ready'); // and again after the refetch
      expect(w.signed).toHaveLength(0);
      expect(calls.map(path)).not.toContain('POST /api/session');
    });
  }

  test('through the sheet: a bad challenge shows the error, signs nothing, keeps the text', async () => {
    routes['GET /api/challenge'] = () => ({ json: { nonce: NONCE, message: FOREIGN } });
    const s = openSheet();
    await tick(5);
    s.star(5).click();
    s.text.value = 'keep me';
    s.send.click();
    expect(s.wallet.signed).toHaveLength(0);
    expect(s.msg.textContent).toBe('The wallet did not sign, so nothing was sent.');
    expect(s.text.value).toBe('keep me');
    await tick(10);
    expect(s.wallet.signed).toHaveLength(0);
    expect(calls.map(path)).not.toContain('POST /api/session');
  });

  test('a correct challenge still signs inside the tap, our own text, and sends the prefix', async () => {
    const w = makeWallet();
    const c = createRateClient({ app: 'nimiq.cool', server: SERVER, wallet: w });
    await c.prefetch();
    const pending = c.authorize();
    expect(w.signed).toEqual([`nimiq.build sign-in\napp: nimiq.cool\nnonce: ${NONCE}`]);
    await pending;
    const session = calls.find((x) => path(x) === 'POST /api/session')!;
    expect(session.body).toEqual({ nonce: NONCE, publicKey: 'ab'.repeat(32), signature: 'cd'.repeat(64), prefix: 'signed-message' });
  });

  test('expectedChallenge accepts exactly the server nonce shape', () => {
    expect(expectedChallenge('nimiq.cool', NONCE)).toBe(`nimiq.build sign-in\napp: nimiq.cool\nnonce: ${NONCE}`);
    for (const n of ['', 'a'.repeat(31), 'a'.repeat(33), 'g'.repeat(32), NONCE.toUpperCase(), ` ${NONCE}`, 32]) {
      expect(expectedChallenge('nimiq.cool', n)).toBeNull();
    }
  });

  test('refuses a signature whose address does not match the connected account and caches no token', async () => {
    const OTHER = 'NQ21 8LNC MJD3 D7T4 8FSX N5M8 5V2M A9GY 4KUJ';
    const w = makeWallet();
    w.signMessage = async (message: string) => ({
      address: OTHER,
      message,
      publicKeyHex: '22'.repeat(32),
      signatureHex: 'cd'.repeat(64),
      prefix: 'signed-message',
    });
    const c = createRateClient({ app: 'nimiq.cool', server: SERVER, wallet: w });
    await c.prefetch();
    const auth = c.authorize();
    expect(auth).not.toBe('not-connected');
    expect(auth).not.toBe('not-ready');
    const res = await (auth as Promise<string | { error: string }>);
    expect(res).toEqual({ error: 'shell.rateErrSign' });
    expect(calls.filter((x) => path(x) === 'POST /api/session')).toHaveLength(0);
    expect(c.hasToken()).toBe(false);
  });
});

describe('strict CSP', () => {
  test('MINI_WALLET_CSS carries the rate sheet', () => {
    expect(MINI_WALLET_CSS.endsWith(RATE_SHEET_CSS)).toBe(true);
    expect(MINI_WALLET_CSS).toContain('.nq-sheet-card {');
    expect(MINI_WALLET_CSS).toContain('.nq-rate-stars {');
  });

  test('styleNonce reaches the rate sheet style; injectStyles false creates none', () => {
    openRateAppSheet(document, i18n(), makeWallet(), { app: 'nimiq.cool', server: SERVER }, { styleNonce: 'n0nce' });
    const ids = [...document.querySelectorAll('style')].map((s) => [s.id, s.getAttribute('nonce')]);
    expect(ids).toContainEqual(['nimiq-shell-sheet-frame-style', 'n0nce']);
    expect(ids).toContainEqual(['nimiq-shell-rate-app-style', 'n0nce']);
    document.querySelector('.nq-rate-scrim')!.remove();
    for (const s of document.querySelectorAll('style')) s.remove();
    openRateAppSheet(document, i18n(), makeWallet(), { app: 'nimiq.cool', server: SERVER }, { injectStyles: false });
    expect(document.querySelectorAll('style')).toHaveLength(0);
    for (const svg of document.querySelectorAll('.nq-rate-scrim svg')) expect(svg.hasAttribute('style')).toBe(false);
  });
});
