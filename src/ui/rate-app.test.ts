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
} from './rate-app';
import { defaultReportBugRepo } from './report-bug';
import { createI18n } from '../i18n';
import { mergeLocales, shellLocales } from '../locales';
import type { Wallet } from '../wallet';

const ME = 'NQ53 VN1C MLA8 YNXD 7HR1 CDYK DHHF GN7Q 714B';
const ME_COMPACT = ME.replace(/ /g, '');
const SERVER = 'https://fb.test';
const KEYS = ['window', 'document', 'HTMLElement', 'navigator', 'localStorage', 'getComputedStyle', 'Event', 'KeyboardEvent'] as const;

let saved: Record<string, unknown> = {};
let realFetch: typeof fetch;

type Call = { method: string; url: string; body: unknown; bearer: string | null };
let calls: Call[] = [];
/** Route by "METHOD path". A function answer gets the call. */
let routes: Record<string, (c: Call) => { status?: number; json?: unknown }> = {};

function defaultRoutes(): typeof routes {
  return {
    'GET /api/challenge': () => ({ json: { nonce: 'n1', message: 'nimiq.build sign-in\napp: nimiq.cool\nnonce: n1' } }),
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

function makeWallet(connected = true, sign: 'ok' | 'decline' = 'ok'): Wallet & { signed: string[] } {
  let account: { address: string; label: string } | null = connected ? { address: ME, label: 'Me' } : null;
  const signed: string[] = [];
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
    onAccountChange: () => () => {},
    disconnect: () => { account = null; },
    signed,
  } as unknown as Wallet & { signed: string[] };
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

/** The main view's rows, in paint order. */
function rows(host: HTMLElement): string[] {
  return [...host.querySelector('.nq-cc-view-main')!.children].map((c) => {
    if (c.classList.contains('nq-cc-divider')) return c.classList.contains('nq-cc-footer-divider') ? 'divider:footer' : 'divider';
    if (c.classList.contains('nq-cc-rate')) return 'rate';
    if (c.classList.contains('nq-cc-report')) return 'report';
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

  test('sits directly above Report a bug, below Switch account, in one group', () => {
    const order = rows(mount(both));
    const i = order.indexOf('rate');
    expect(i).toBeGreaterThan(-1);
    expect(order[i + 1]).toBe('report');
    expect(order[i - 1]).toBe('switch');
    expect(order[i + 2]).toBe('divider:footer');
  });

  test('carries the star glyph and the label, and no wallet-state gate', () => {
    const host = mount(both);
    const row = host.querySelector('.nq-cc-rate')!;
    expect(row.textContent).toBe('Rate this app');
    expect(row.querySelector('.nq-cc-cashlink-slot svg')).not.toBeNull();
    expect(row.className).not.toContain('nq-cc-when-');
  });

  test('alone with the switch row, the shared divider is ungated', () => {
    const host = mount({ rateApp: { app: 'nimiq.cool' }, reportBug: false });
    const order = rows(host);
    expect(order).toContain('rate');
    const divider = host.querySelector('.nq-cc-view-main')!.children[order.indexOf('switch') - 1]!;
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
    expect(document.querySelector('#nq-rate-title')!.textContent).toBe('How is nimiq.cool?');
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

  test('a review needs a star; an idea needs 3 characters', () => {
    expect(validateRateInput({ kind: 'review', stars: 0, text: 'great', anonymous: false })).toBe('shell.rateErrStars');
    expect(validateRateInput({ kind: 'review', stars: 4, text: '', anonymous: false })).toBeNull();
    expect(validateRateInput({ kind: 'idea', stars: 0, text: ' ab ', anonymous: false })).toBe('shell.rateErrIdea');
    expect(validateRateInput({ kind: 'idea', stars: 0, text: 'Dark mode', anonymous: false })).toBeNull();
  });

  test('an idea title is its first line, capped at 120, and nothing typed is dropped', () => {
    expect(splitIdea('  Sort by price  ')).toEqual({ title: 'Sort by price' });
    expect(splitIdea('Sort by price\nand by date too')).toEqual({ title: 'Sort by price', body: 'Sort by price\nand by date too' });
    const long = 'word '.repeat(40).trim();
    const s = splitIdea(long);
    expect(s.title.length).toBeLessThanOrEqual(120);
    expect(s.body).toBe(long);
  });

  test('every string the sheet uses exists in every locale', () => {
    const keys = Object.keys(shellLocales.en as Record<string, string>).filter((k) => k.startsWith('shell.rate'));
    expect(keys.length).toBeGreaterThanOrEqual(20);
    for (const [loc, m] of Object.entries(shellLocales)) {
      for (const k of keys) expect((m as Record<string, string>)[k], `${loc}:${k}`).toBeDefined();
    }
  });
});

describe('the wire format (nimiq.build v1)', () => {
  const client = (w = makeWallet()) => createRateClient({ app: 'nimiq.cool', server: SERVER, wallet: w });

  test('a rating signs the challenge, opens a session, then PUTs with the bearer', async () => {
    const w = makeWallet();
    const r = await client(w).rate({ stars: 4, text: '  love it ', anonymous: true });
    expect(r.ok).toBe(true);
    expect(calls.map(path)).toEqual(['GET /api/challenge', 'POST /api/session', 'PUT /api/apps/nimiq.cool/rating']);
    expect(new URL(calls[0]!.url).searchParams.get('app')).toBe('nimiq.cool');
    expect(w.signed).toEqual(['nimiq.build sign-in\napp: nimiq.cool\nnonce: n1']);
    expect(calls[1]!.body).toEqual({ nonce: 'n1', publicKey: 'ab'.repeat(32), signature: 'cd'.repeat(64) });
    expect(calls[2]!.bearer).toBe('Bearer tok-1');
    expect(calls[2]!.body).toEqual({ stars: 4, text: 'love it', anonymous: true });
  });

  test('a stars-only rating sends no text field at all', async () => {
    await client().rate({ stars: 5, text: '   ', anonymous: false });
    expect(calls.at(-1)!.body).toEqual({ stars: 5, anonymous: false });
  });

  test('an idea POSTs kind idea with a title, and the token is reused: one signature per page', async () => {
    const w = makeWallet();
    const c = client(w);
    await c.postIdea({ text: 'Let me sort the shop by price', anonymous: false });
    await c.vote('p1');
    expect(calls.map(path)).toEqual([
      'GET /api/challenge', 'POST /api/session',
      'POST /api/apps/nimiq.cool/posts', 'POST /api/posts/p1/vote',
    ]);
    expect(calls[2]!.body).toEqual({ kind: 'idea', title: 'Let me sort the shop by price', anonymous: false });
    expect(calls[3]!.bearer).toBe('Bearer tok-1');
    expect(w.signed).toHaveLength(1);
  });

  test('a 401 drops the token and signs exactly once more', async () => {
    let n = 0;
    routes['PUT /api/apps/nimiq.cool/rating'] = () => (++n === 1 ? { status: 401, json: { error: 'unauthorized' } } : { json: {} });
    const w = makeWallet();
    const r = await client(w).rate({ stars: 3, anonymous: false });
    expect(r.ok).toBe(true);
    expect(w.signed).toHaveLength(2);
  });

  test('the similar lookup is public: no challenge, no signature', async () => {
    const w = makeWallet();
    const posts = await client(w).similar('sort shop');
    expect(posts).toEqual([{ id: 'p1', title: 'Sort and filter the shop', votes: 23, voted: false }]);
    expect(calls.map(path)).toEqual(['GET /api/apps/nimiq.cool/similar']);
    expect(new URL(calls[0]!.url).searchParams.get('q')).toBe('sort shop');
    expect(w.signed).toHaveLength(0);
  });

  test('server codes become i18n keys, and a declined signature sends nothing', async () => {
    routes['PUT /api/apps/nimiq.cool/rating'] = () => ({ status: 429, json: { error: 'rate_limited' } });
    expect((await client().rate({ stars: 3, anonymous: false })).error).toBe('shell.rateErrLimited');
    clearRateTokens();
    routes['GET /api/challenge'] = () => ({ status: 404, json: { error: 'unknown_app' } });
    expect((await client().rate({ stars: 3, anonymous: false })).error).toBe('shell.rateErrUnknownApp');
    routes = defaultRoutes();
    calls = [];
    const r = await client(makeWallet(true, 'decline')).rate({ stars: 3, anonymous: false });
    expect(r.error).toBe('shell.rateErrSign');
    expect(calls.map(path)).toEqual(['GET /api/challenge']);
  });
});

describe('the sheet', () => {
  test('a failed send keeps the sheet, the stars and the text, and says why inside it', async () => {
    routes['PUT /api/apps/nimiq.cool/rating'] = () => ({ status: 503, json: { error: 'down' } });
    const s = openSheet();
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

  test('a successful review closes the sheet', async () => {
    const s = openSheet();
    s.star(5).click();
    s.send.click();
    await tick(10);
    expect(document.querySelector('.nq-rate-scrim')).toBeNull();
    expect(calls.at(-1)!.body).toEqual({ stars: 5, anonymous: false });
  });

  test('no star on Review is caught before any request', () => {
    const s = openSheet();
    s.send.click();
    expect(s.msg.textContent).toBe('Tap a star first.');
    expect(calls).toHaveLength(0);
  });

  test('signed out, Send asks to connect first and keeps the text; nothing is sent', async () => {
    const s = openSheet(makeWallet(false));
    s.star(3).click();
    s.text.value = 'keep me';
    s.send.click();
    await tick(5);
    expect(s.msg.textContent).toContain('Connect your wallet first');
    expect(s.send.textContent).toBe('Connect wallet');
    expect(calls).toHaveLength(0);
    s.send.click(); // now it connects, and stops there
    await tick(5);
    expect(s.wallet.account).not.toBeNull();
    expect(s.send.textContent).toBe('Send');
    expect(s.text.value).toBe('keep me');
    expect(calls).toHaveLength(0);
  });

  test('the full address is never painted; the short form or Anonymous is', () => {
    const s = openSheet();
    const text = () => document.body.textContent ?? '';
    const html = () => document.body.innerHTML;
    expect(s.foot.textContent).toBe('Signed with your wallet. Shown as NQ53 ... 714B on fb.test');
    s.anon.checked = true;
    s.anon.dispatchEvent(new Event('change'));
    expect(s.foot.textContent).toBe('Signed with your wallet. Shown as Anonymous on fb.test');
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

  test('Idea: typing looks up similar ideas (debounced), and Me too votes', async () => {
    const s = openSheet();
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
    await tick(10);
    expect(metoo.textContent).toBe('24 Me too');
    expect(metoo.getAttribute('aria-pressed')).toBe('true');
    expect(calls.map(path)).toContain('POST /api/posts/p1/vote');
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
});

describe('strict CSP', () => {
  test('MINI_WALLET_CSS carries the rate sheet', () => {
    expect(MINI_WALLET_CSS.endsWith(RATE_SHEET_CSS)).toBe(true);
    expect(MINI_WALLET_CSS).toContain('.nq-rate-card {');
  });

  test('styleNonce reaches the rate sheet style; injectStyles false creates none', () => {
    openRateAppSheet(document, i18n(), makeWallet(), { app: 'nimiq.cool', server: SERVER }, { styleNonce: 'n0nce' });
    const ids = [...document.querySelectorAll('style')].map((s) => [s.id, s.getAttribute('nonce')]);
    expect(ids).toContainEqual(['nimiq-shell-rate-app-style', 'n0nce']);
    document.querySelector('.nq-rate-scrim')!.remove();
    for (const s of document.querySelectorAll('style')) s.remove();
    openRateAppSheet(document, i18n(), makeWallet(), { app: 'nimiq.cool', server: SERVER }, { injectStyles: false });
    expect(document.querySelectorAll('style')).toHaveLength(0);
    for (const svg of document.querySelectorAll('.nq-rate-scrim svg')) expect(svg.hasAttribute('style')).toBe(false);
  });
});
