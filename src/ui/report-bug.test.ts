// Report a bug: the pure halves. The sheet's DOM is verified by consumer apps'
// browser passes (this repo has no DOM harness, by convention) — what is pinned
// here is the validation contract and the wire format, because those are what a
// host's server parses and what a failed send has to survive.
import { afterEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import {
  validateFeedbackInput,
  submitFeedback,
  submitToBot,
  scrubAddresses,
  defaultReportBugRepo,
  openReportBugSheet,
  REPORTABLE_REPOS,
  type FeedbackInput,
} from './report-bug';
import { createI18n } from '../i18n';
import { mergeLocales, shellLocales } from '../locales';

const valid: FeedbackInput = {
  type: 'bug',
  title: 'Timer freezes',
  description: 'The egg timer stops at 30 seconds and never finishes.',
};

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function stubFetch(res: Partial<Response> & { json?: () => Promise<unknown> }): typeof fetch {
  const calls: Array<{ url: string; body: unknown }> = [];
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init?.body ?? '{}')) });
    return { ok: true, status: 200, json: async () => ({}), ...res } as Response;
  }) as unknown as typeof fetch;
  (fn as unknown as { calls: typeof calls }).calls = calls;
  return fn;
}
const callsOf = (fn: typeof fetch): Array<{ url: string; body: Record<string, string> }> =>
  (fn as unknown as { calls: Array<{ url: string; body: Record<string, string> }> }).calls;

describe('validateFeedbackInput', () => {
  test('a complete report passes', () => {
    expect(validateFeedbackInput(valid)).toBeNull();
  });

  test('type must come from the fixed set', () => {
    expect(validateFeedbackInput({ ...valid, type: '' })).toBe('shell.fbErrType');
    expect(validateFeedbackInput({ ...valid, type: 'crash' as never })).toBe('shell.fbErrType');
  });

  test('a summary under 5 characters, or all whitespace, is rejected', () => {
    expect(validateFeedbackInput({ ...valid, title: 'help' })).toBe('shell.fbErrTitle');
    expect(validateFeedbackInput({ ...valid, title: '        ' })).toBe('shell.fbErrTitle');
  });

  test('a description under 10 characters is rejected', () => {
    expect(validateFeedbackInput({ ...valid, description: 'broken' })).toBe('shell.fbErrDetails');
  });

  // The validator returns i18n KEYS, not English: the sheet renders in whatever
  // language the visitor picked, and an untranslated error would be the one
  // English string in an otherwise translated dialog.
  test('every message it can return exists in every shipped locale', () => {
    const keys = ['shell.fbErrType', 'shell.fbErrTitle', 'shell.fbErrDetails'];
    for (const [locale, messages] of Object.entries(shellLocales)) {
      for (const key of keys) {
        expect((messages as Record<string, string>)[key], `${locale}:${key}`).toBeDefined();
      }
    }
  });
});

describe('scrubAddresses', () => {
  const UUID = '8f3c1d2e-4b5a-4c7d-8e9f-0a1b2c3d4e5f';

  // The address half is the older clause; it is here so a change to the UUID one
  // cannot quietly break it. (It eats the trailing space of a spaced address —
  // long-standing, harmless, and pinned so nobody "fixes" it by accident.)
  test('a spaced NQ address still goes, which is what it was written for', () => {
    expect(scrubAddresses('paid NQ07 0000 0000 0000 0000 0000 0000 0000 0000 ok'))
      .toBe('paid [address redacted]ok');
  });

  test('a UUID goes, wherever it sits in the line', () => {
    expect(scrubAddresses(`GET /api/kids/${UUID}/jobs → 404`))
      .toBe('GET /api/kids/[id redacted]/jobs → 404');
  });

  test('uppercase and mixed case go too — logs are not consistent about it', () => {
    expect(scrubAddresses(UUID.toUpperCase())).toBe('[id redacted]');
    expect(scrubAddresses('8F3c1D2e-4b5A-4c7D-8e9F-0a1B2c3D4e5F')).toBe('[id redacted]');
  });

  test('every one in a line goes, not just the first', () => {
    expect(scrubAddresses(`${UUID} → ${UUID}`)).toBe('[id redacted] → [id redacted]');
  });

  // Not just v4. The version nibble is the generator's business and a v7 id, or
  // one from a system that never read the RFC, names a child just as well.
  test('any UUID shape goes, not only v4', () => {
    for (const id of [
      '00000000-0000-0000-0000-000000000000',            // nil
      '01890a5d-ac96-774b-bcce-b302099a8057',            // v7
      'ffffffff-ffff-ffff-ffff-ffffffffffff',            // no valid version nibble at all
    ]) expect(scrubAddresses(id)).toBe('[id redacted]');
  });

  // This used to be pinned the other way: "hex that is merely long is left
  // alone", on the grounds that it is a tx hash or a digest and not a person.
  // A private key and an HTLC preimage are the same 64 characters, and nothing
  // on the page can tell them from a hash. So long hex goes, hashes included.
  const KEY = '3fa9'.repeat(16);

  test('a bare 64 hex string goes: a private key or a preimage in an error', () => {
    expect(scrubAddresses(`invalid preimage ${KEY} for htlc`))
      .toBe('invalid preimage [hex redacted] for htlc');
    expect(scrubAddresses(KEY.toUpperCase())).toBe('[hex redacted]');
  });

  test('a 0x-prefixed 64 hex string goes, prefix and all', () => {
    expect(scrubAddresses(`signer 0x${KEY} rejected`)).toBe('signer [hex redacted] rejected');
    expect(scrubAddresses(`0X${KEY.toUpperCase()}`)).toBe('[hex redacted]');
  });

  test('the hex threshold is 32: a 16 byte key goes, 31 digits stay', () => {
    expect(scrubAddresses('checksum d41d8cd98f00b204e9800998ecf8427e')).toBe('checksum [hex redacted]');
    const short = 'd41d8cd98f00b204e9800998ecf8427';
    expect(scrubAddresses(`etag ${short}`)).toBe(`etag ${short}`);
  });

  test('long hex glued into a key name still goes', () => {
    expect(scrubAddresses(`sk_${KEY}_v2`)).toBe('sk_[hex redacted]_v2');
  });

  test('a base64 key goes, padding included', () => {
    const b64 = 'q83vEjRWeJCrze8SNFZ4kKvN7xI0VniQq83vEjRWeJA=';
    expect(scrubAddresses(`bad key ${b64} given`)).toBe('bad key [base64 redacted] given');
  });

  test('a base64url value goes whole, not split at its first hyphen', () => {
    const b64url = 'q83vEjRWeJCrze8SNFZ4kKvN7xI0VniQq83vEjRW-eJ_A';
    expect(scrubAddresses(`token=${b64url}`)).toBe('token=[base64 redacted]');
  });

  test('the base64 threshold is 40 characters', () => {
    const thirtyNine = 'q83vEjRWeJCrze8SNFZ4kKvN7xI0VniQq83vEjR';
    expect(scrubAddresses(thirtyNine)).toBe(thirtyNine);
    expect(scrubAddresses(`${thirtyNine}W`)).toBe('[base64 redacted]');
  });

  // The base64 alphabet also spells every URL path. What separates them is that
  // encoded bytes mix upper case, lower case and digits in one run.
  test('a long path or identifier is not base64', () => {
    for (const line of [
      'GET /api/households/settings/notifications/preferences/list → 500',
      'at https://nimiq.kids/assets/chunks/treasure-box-screen-with-a-long-name/index.js:10:4',
      'missing translation shell.some_really_long_snake_case_message_key_for_the_sheet',
    ]) expect(scrubAddresses(line)).toBe(line);
  });

  test('an ordinary error message is unchanged', () => {
    for (const line of [
      "TypeError: Cannot read properties of undefined (reading 'balance')",
      'Unhandled rejection: Request failed with status 502\n  at fetchRates (https://nimiq.cool/app.js:120:15)',
      'tx 9f8e7d6c failed after 3 retries at block 4821337',
    ]) expect(scrubAddresses(line)).toBe(line);
  });

  // The seed heuristic is twelve plain lowercase words, which is also what a
  // sentence somebody types looks like. So it runs on captured lines only (see
  // report-capture.test.ts) and typed text keeps its words.
  test('typed prose is not mistaken for a seed phrase', () => {
    const typed = 'the button does not work when click send from wallet page today';
    expect(scrubAddresses(typed)).toBe(typed);
  });

  test('a UUID-shaped run with hex glued to its FRONT is not a UUID', () => {
    const glued = `deadbeef${UUID}`;
    expect(scrubAddresses(glued)).toBe(glued);
  });

  test('a UUID-shaped run with hex glued to its END is not a UUID either', () => {
    const glued = `/avatars/${UUID}deadbeef.png`;
    expect(scrubAddresses(glued)).toBe(glued);
  });

  // `\b` would fail this one: it counts `_` as a word character, so the boundary
  // it draws sits in the wrong place for exactly the keys apps build out of ids.
  test('an id embedded in a key or a filename still goes', () => {
    expect(scrubAddresses(`GET /avatars/kid_${UUID}_v2.png → 404`))
      .toBe('GET /avatars/kid_[id redacted]_v2.png → 404');
  });

  test('two ids separated by a single character both go', () => {
    expect(scrubAddresses(`${UUID},${UUID}`)).toBe('[id redacted],[id redacted]');
  });

  test('an id at the very start of the string goes', () => {
    expect(scrubAddresses(`${UUID} failed`)).toBe('[id redacted] failed');
  });

  test('ordinary text with hyphens and hex survives', () => {
    const line = 'error-code 4b5a at 2026-08-03T10:00:00Z in build 1d2e-4b5a';
    expect(scrubAddresses(line)).toBe(line);
  });
});

describe('submitFeedback', () => {
  test('POSTs trimmed fields to the host endpoint', async () => {
    const fetchStub = stubFetch({});
    globalThis.fetch = fetchStub;
    await submitFeedback('/api/feedback', {
      ...valid,
      title: '  Timer freezes  ',
      description: '  The egg timer stops at 30 seconds.  ',
    });
    const [call] = callsOf(fetchStub);
    expect(call!.url).toBe('/api/feedback');
    expect(call!.body.title).toBe('Timer freezes');
    expect(call!.body.description).toBe('The egg timer stops at 30 seconds.');
    expect(call!.body.type).toBe('bug');
  });

  test('host context rides along, and cannot overwrite the report itself', async () => {
    const fetchStub = stubFetch({});
    globalThis.fetch = fetchStub;
    await submitFeedback('/api/feedback', {
      ...valid,
      context: { surface: 'kid', version: '0.97.0', type: 'spoofed' },
    });
    const [call] = callsOf(fetchStub);
    expect(call!.body.surface).toBe('kid');
    expect(call!.body.version).toBe('0.97.0');
    expect(call!.body.type).toBe('bug');
  });

  test('diagnostic is omitted when the visitor unticks the box', async () => {
    const fetchStub = stubFetch({});
    globalThis.fetch = fetchStub;
    await submitFeedback('/api/feedback', valid);
    expect('diagnostic' in callsOf(fetchStub)[0]!.body).toBe(false);
  });

  test('2xx carries the issue number back', async () => {
    globalThis.fetch = stubFetch({ json: async () => ({ ok: true, issueNumber: 42 }) });
    const result = await submitFeedback('/api/feedback', valid);
    expect(result).toMatchObject({ ok: true, status: 200, issueNumber: 42 });
  });

  // The server-not-wired-yet path. It must surface the mailto so the sheet can
  // offer email rather than swallowing what the person just typed.
  test('503 surfaces the server error and its mailto fallback', async () => {
    globalThis.fetch = stubFetch({
      ok: false,
      status: 503,
      json: async () => ({ error: 'feedback channel not configured', fallbackMailto: 'mailto:a@b.c' }),
    });
    const result = await submitFeedback('/api/feedback', valid);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('feedback channel not configured');
    expect(result.fallbackMailto).toBe('mailto:a@b.c');
  });

  test('rejects non-mailto fallbackMailto schemes and non-string error/fallbackMailto fields', async () => {
    for (const bad of ['javascript:alert(1)', 'https://evil.example/', 'data:text/html,<script>', 'mailto:', '  javascript:void(0)']) {
      globalThis.fetch = stubFetch({
        ok: false,
        status: 503,
        json: async () => ({ error: 'down', fallbackMailto: bad }),
      });
      const res = await submitFeedback('/api/feedback', valid);
      expect(res.ok).toBe(false);
      expect(res.fallbackMailto).toBeUndefined();
    }

    globalThis.fetch = stubFetch({
      ok: false,
      status: 503,
      json: async () => ({ error: 123, fallbackMailto: {} }),
    });
    const nonString = await submitFeedback('/api/feedback', valid);
    expect(nonString.ok).toBe(false);
    expect(typeof nonString.error).toBe('string');
    expect(nonString.fallbackMailto).toBeUndefined();
  });

  test('openReportBugSheet never renders a javascript: link and survives non-string server error fields', async () => {
    const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en', initial: 'en' });
    const submitOnce = async (payload: unknown) => {
      const w = new Window();
      const doc = w.document as unknown as Document;
      globalThis.fetch = stubFetch({ ok: false, status: 503, json: async () => payload });
      openReportBugSheet(doc, i18n, { endpoint: '/api/feedback', diagnostics: false });
      (doc.getElementById('nq-fb-summary') as HTMLInputElement).value = valid.title;
      (doc.getElementById('nq-fb-details') as HTMLTextAreaElement).value = valid.description;
      (doc.getElementById('nq-fb-send') as HTMLButtonElement).click();
      await new Promise((r) => setTimeout(r, 20));
      return doc.getElementById('nq-fb-error')!;
    };

    const errJs = await submitOnce({ error: 'down', fallbackMailto: 'javascript:alert(1)' });
    expect(errJs.querySelector('a')).toBeNull();
    expect(errJs.textContent).toContain('down');

    const errBadTypes = await submitOnce({ error: 123, fallbackMailto: {} });
    expect(errBadTypes.querySelector('a')).toBeNull();
    expect(errBadTypes.style.display).toBe('block');
    expect(errBadTypes.textContent).toContain('503');

    const errGood = await submitOnce({ error: 'down', fallbackMailto: 'mailto:help@nimiq.com' });
    const link = errGood.querySelector('a');
    expect(link).not.toBeNull();
    expect(link!.getAttribute('href')).toBe('mailto:help@nimiq.com');
  });

  test('a non-JSON error body still produces a usable message', async () => {
    globalThis.fetch = stubFetch({
      ok: false,
      status: 502,
      json: async () => { throw new Error('not json'); },
    });
    const result = await submitFeedback('/api/feedback', valid);
    expect(result).toMatchObject({ ok: false, status: 502 });
    expect(result.error).toContain('502');
  });

  // Offline is the common case on a tablet. It has to come back as a RESULT,
  // never a thrown exception: the sheet awaits this call and would otherwise
  // stay stuck on "Sending" with the send button disabled.
  test('a thrown fetch comes back as a result, not an exception', async () => {
    globalThis.fetch = (async () => { throw new Error('Failed to fetch'); }) as unknown as typeof fetch;
    const result = await submitFeedback('/api/feedback', valid);
    expect(result).toMatchObject({ ok: false, status: 0, error: 'Failed to fetch' });
  });
});

describe('submitToBot (the nimiq.bot transport)', () => {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  function stubBot(draftRes: Record<string, unknown>, fileRes: Record<string, unknown>, okDraft = true, okFile = true): void {
    calls.length = 0;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      calls.push({ url: String(url), body });
      const isDraft = String(url).endsWith('/api/draft');
      return {
        ok: isDraft ? okDraft : okFile,
        status: (isDraft ? okDraft : okFile) ? 200 : 500,
        json: async () => (isDraft ? draftRes : fileRes),
      } as Response;
    }) as unknown as typeof fetch;
  }
  const draftOk = {
    reportId: 'r1',
    draft: { title: 'Timer freezes at 30 seconds', body: 'The egg timer sticks.', labels: ['bug', 'user-report'] },
  };
  const filedOk = { url: 'https://github.test/i/12', number: 12 };

  test('drafts then files, against the repo it was given', async () => {
    stubBot(draftOk, filedOk);
    const result = await submitToBot({ repo: 'nimiq.kids' }, valid);
    expect(result).toMatchObject({ ok: true, issueNumber: 12, issueUrl: 'https://github.test/i/12' });
    expect(calls.map((c) => c.url)).toEqual([
      'https://bot.nimiq.tech/api/draft',
      'https://bot.nimiq.tech/api/file',
    ]);
    expect(calls[0]!.body.repo).toBe('nimiq.kids');
    expect(calls[1]!.body.reportId).toBe('r1');
  });

  test('host labels ride along with the drafted ones, deduped', async () => {
    stubBot(draftOk, filedOk);
    await submitToBot({ repo: 'nimiq.kids', labels: ['surface:kid', 'bug'] }, valid);
    expect(calls[1]!.body.labels).toEqual(['bug', 'user-report', 'surface:kid']);
  });

  // In bot mode the browser talks to the service directly, so there is no server
  // of ours left to scrub on the way out. If this regresses, kid account ids go
  // into public GitHub issues.
  test('addresses are redacted from the text AND from captured context', async () => {
    stubBot(draftOk, filedOk);
    await submitToBot({ repo: 'nimiq.kids' }, {
      ...valid,
      description: 'it paid NQ07 0000 0000 0000 0000 0000 0000 0000 0000 twice',
      pageContext: {
        consoleErrors: ['balance failed for NQ070000000000000000000000000000000000'],
        url: 'https://nimiq.kids/kid/',
      },
    });
    const sent = JSON.stringify(calls[0]!.body);
    expect(sent).not.toContain('NQ07 0000');
    expect(sent).not.toContain('NQ0700000000');
    expect(sent).toContain('[address redacted]');
  });

  // Second pass, at send. Capture scrubs on the way into its buffer, but a host
  // can hand submitToBot a pageContext it built itself.
  test('a key or a seed phrase in the context never reaches the service', async () => {
    stubBot(draftOk, filedOk);
    const key = '3fa9'.repeat(16);
    const seed = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
    await submitToBot({ repo: 'nimiq.kids' }, {
      ...valid,
      description: `it logged ${key} at me`,
      pageContext: {
        consoleErrors: [`invalid preimage ${key}`, `sign failed 0x${key}`, `could not import: ${seed}`],
        url: 'https://nimiq.kids/kid/',
      },
    });
    const sent = JSON.stringify(calls[0]!.body);
    expect(sent).not.toContain(key);
    expect(sent).not.toContain('abandon');
    expect(sent).toContain('[hex redacted]');
    expect(sent).toContain('could not import: [seed phrase redacted]');
  });

  test('the draft title is scrubbed too, since the service echoes our text back', async () => {
    stubBot({ reportId: 'r1', draft: { title: 'Sent to NQ07 0000 0000 0000 0000 0000 0000 0000 0000', body: 'b' } }, filedOk);
    await submitToBot({ repo: 'nimiq.kids' }, valid);
    expect(String(calls[1]!.body.title)).toContain('[address redacted]');
  });

  // The body is the part that becomes the issue, and it is written by a service
  // we do not run from context we sent it. Scrubbed on its way to /api/file, so
  // nothing the draft quotes back lands in the tracker.
  test('the draft body is scrubbed too, on its way to being filed', async () => {
    const key = '3fa9'.repeat(16);
    stubBot({
      reportId: 'r1',
      draft: {
        title: 'Send fails',
        body: `Console shows \`invalid preimage ${key}\` for NQ07 0000 0000 0000 0000 0000 0000 0000 0000 and 8f3c1d2e-4b5a-4c7d-8e9f-0a1b2c3d4e5f.`,
      },
    }, filedOk);
    await submitToBot({ repo: 'nimiq.kids' }, valid);
    const body = String(calls[1]!.body.body);
    expect(body).not.toContain(key);
    expect(body).not.toContain('NQ07');
    expect(body).not.toContain('8f3c1d2e');
    expect(body).toBe('Console shows `invalid preimage [hex redacted]` for [address redacted]and [id redacted].');
  });

  // The report that actually got filed, reconstructed: a kid taps Buy on a pack
  // she already owns, the 400 lands in networkFailures as
  // `POST /api/kids/<uuid>/buy → 400`, and a parent files "the treasure box
  // won't let her buy anything" hours later. Nothing in that chain is the app's
  // to fix — the id is in the captured context, not in anything anyone typed.
  test('a child UUID in a captured failed request never reaches the service', async () => {
    stubBot(draftOk, filedOk);
    await submitToBot({ repo: 'nimiq.kids' }, {
      ...valid,
      pageContext: {
        networkFailures: ['POST /api/kids/8f3c1d2e-4b5a-4c7d-8e9f-0a1b2c3d4e5f/buy → 400'],
        consoleErrors: ['already_owned for 8F3C1D2E-4B5A-4C7D-8E9F-0A1B2C3D4E5F'],
        url: 'https://nimiq.kids/kid/',
      },
    });
    const sent = JSON.stringify(calls[0]!.body);
    expect(sent).not.toContain('8f3c1d2e');
    expect(sent.toLowerCase()).not.toContain('8f3c1d2e');
    expect(sent).toContain('[id redacted]');
    // The rest of the line is the diagnostic and has to survive: a redaction
    // that ate the route and the status would just be diagnostics: false again.
    expect(sent).toContain('POST /api/kids/[id redacted]/buy → 400');
  });

  test('a UUID typed into the description is redacted as well', async () => {
    stubBot(draftOk, filedOk);
    await submitToBot({ repo: 'nimiq.kids' }, {
      ...valid,
      description: 'support asked me to send this: 550e8400-e29b-41d4-a716-446655440000',
    });
    expect(String(calls[0]!.body.text)).toContain('[id redacted]');
    expect(String(calls[0]!.body.text)).not.toContain('550e8400');
  });

  test('a service error code becomes a sentence, not a code', async () => {
    stubBot({ error: 'rate_limited' }, {}, false);
    const result = await submitToBot({ repo: 'nimiq.kids' }, valid);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('Too many reports just now. Give it a minute.');
  });

  // The widget treats this as success and so must we: the issue exists, and
  // telling someone it failed gets the same bug filed twice.
  test('a non-2xx file response that still carries a url counts as filed', async () => {
    stubBot(draftOk, { url: 'https://github.test/i/13', number: 13 }, true, false);
    const result = await submitToBot({ repo: 'nimiq.kids' }, valid);
    expect(result).toMatchObject({ ok: true, issueNumber: 13 });
  });

  test('a draft with nothing to file does not blindly POST /api/file', async () => {
    stubBot({ reportId: 'r1' }, filedOk);
    const result = await submitToBot({ repo: 'nimiq.kids' }, valid);
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(1);
  });

  test('a custom service origin is honoured, trailing slash and all', async () => {
    stubBot(draftOk, filedOk);
    await submitToBot({ repo: 'nimiq.kids', service: 'https://bot.test/' }, valid);
    expect(calls[0]!.url).toBe('https://bot.test/api/draft');
  });

  test('offline comes back as a result, never a throw', async () => {
    globalThis.fetch = (async () => { throw new Error('Failed to fetch'); }) as unknown as typeof fetch;
    expect(await submitToBot({ repo: 'nimiq.kids' }, valid)).toMatchObject({ ok: false, status: 0 });
  });
});

describe('submitToBot: a missing label must not swallow the report', () => {
  // Found live: the draft asks for `user-report`, the repo does not have that
  // label, GitHub 422s the whole create, and every report dies forever on a
  // config detail nobody can see from the app.
  test('retries without labels when the service reports github_failed', async () => {
    const calls: Array<Record<string, unknown>> = [];
    let fileAttempt = 0;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      calls.push({ url: String(url), ...body });
      if (String(url).endsWith('/api/draft')) {
        return { ok: true, status: 200, json: async () => ({
          reportId: 'r1', draft: { title: 't', body: 'b', labels: ['bug', 'user-report'] } }) } as Response;
      }
      fileAttempt += 1;
      return fileAttempt === 1
        ? { ok: false, status: 502, json: async () => ({ error: 'github_failed' }) } as Response
        : { ok: true, status: 200, json: async () => ({ url: 'https://github.test/i/5', number: 5 }) } as Response;
    }) as unknown as typeof fetch;

    const result = await submitToBot({ repo: 'nimiq.kids', labels: ['surface:kid'] }, valid);
    expect(result).toMatchObject({ ok: true, issueNumber: 5 });
    const fileCalls = calls.filter((c) => String(c.url).endsWith('/api/file'));
    expect(fileCalls).toHaveLength(2);
    expect(fileCalls[0]!.labels).toEqual(['bug', 'user-report', 'surface:kid']);
    expect(fileCalls[1]!.labels).toEqual([]);
  });

  test('does not retry when there were no labels to blame', async () => {
    let fileAttempt = 0;
    globalThis.fetch = (async (url: string) => {
      if (String(url).endsWith('/api/draft')) {
        return { ok: true, status: 200, json: async () => ({
          reportId: 'r1', draft: { title: 't', body: 'b', labels: [] } }) } as Response;
      }
      fileAttempt += 1;
      return { ok: false, status: 502, json: async () => ({ error: 'github_failed' }) } as Response;
    }) as unknown as typeof fetch;

    const result = await submitToBot({ repo: 'nimiq.kids' }, valid);
    expect(result.ok).toBe(false);
    expect(fileAttempt).toBe(1);
  });

  test('does not retry a rate limit, which labels cannot fix', async () => {
    let fileAttempt = 0;
    globalThis.fetch = (async (url: string) => {
      if (String(url).endsWith('/api/draft')) {
        return { ok: true, status: 200, json: async () => ({
          reportId: 'r1', draft: { title: 't', body: 'b', labels: ['bug'] } }) } as Response;
      }
      fileAttempt += 1;
      return { ok: false, status: 429, json: async () => ({ error: 'rate_limited' }) } as Response;
    }) as unknown as typeof fetch;

    const result = await submitToBot({ repo: 'nimiq.kids' }, valid);
    expect(result.error).toBe('Too many reports just now. Give it a minute.');
    expect(fileAttempt).toBe(1);
  });
});

describe('submitToBot: the host fields the service has no place for', () => {
  // nimiq.bot renders an Environment block plus fenced Console errors / Failed
  // requests sections from `context` (its src/issue.ts). What it has no field
  // for is the host's own: surface, app version. Those go in the text; the
  // captured errors must NOT, or every report carries them twice.
  const calls: Array<Record<string, unknown>> = [];
  function stub(): void {
    calls.length = 0;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), ...JSON.parse(String(init?.body ?? '{}')) });
      return String(url).endsWith('/api/draft')
        ? { ok: true, status: 200, json: async () => ({ reportId: 'r', draft: { title: 't', body: 'b', labels: [] } }) } as Response
        : { ok: true, status: 200, json: async () => ({ url: 'u', number: 1 }) } as Response;
    }) as unknown as typeof fetch;
  }

  test('surface and version reach the text, which the service renders verbatim', async () => {
    stub();
    await submitToBot({ repo: 'nimiq.kids' }, {
      ...valid,
      context: { surface: 'kid', version: '0.99.0' },
    });
    const text = String(calls[0]!.text);
    expect(text).toContain('surface: kid');
    expect(text).toContain('version: 0.99.0');
  });

  test('captured errors travel ONCE, as structured context', async () => {
    stub();
    await submitToBot({ repo: 'nimiq.kids' }, {
      ...valid,
      context: { surface: 'kid' },
      pageContext: {
        consoleErrors: ['TypeError: x is not a function'],
        networkFailures: ['GET /api/rates -> 502'],
      },
    });
    const ctx = calls[0]!.context as Record<string, unknown>;
    expect(ctx.consoleErrors).toEqual(['TypeError: x is not a function']);
    // ...and NOT a second time in the prose, which is what the service prints.
    expect(String(calls[0]!.text)).not.toContain('TypeError');
    expect(String(calls[0]!.text)).not.toContain('/api/rates');
  });

  test('no host context adds no trailing rule', async () => {
    stub();
    await submitToBot({ repo: 'nimiq.kids' }, valid);
    expect(String(calls[0]!.text).trim().endsWith('---')).toBe(false);
  });

  test('the appended block is scrubbed like everything else', async () => {
    stub();
    await submitToBot({ repo: 'nimiq.kids' }, {
      ...valid,
      context: { lastAddress: 'NQ07 0000 0000 0000 0000 0000 0000 0000 0000' },
    });
    expect(String(calls[0]!.text)).toContain('[address redacted]');
    expect(String(calls[0]!.text)).not.toContain('NQ07 0000');
  });
});

// The row is DEFAULTED as of v0.21.0, so this function decides where a stranger's
// bug report lands. Its whole job is to be sure or say nothing: filing into the
// wrong repo is worse than the blank row the fleet had before.
describe('defaultReportBugRepo', () => {
  test('a fleet host IS its repo', () => {
    expect(defaultReportBugRepo('nimiq.cool')).toBe('nimiq.cool');
    // Listed before it has a host, on purpose: the row then works the day it
    // deploys rather than the day someone remembers this line exists.
    expect(defaultReportBugRepo('nimiq.multisend')).toBe('nimiq.multisend');
    expect(defaultReportBugRepo('nimiq.kids')).toBe('nimiq.kids');
    expect(defaultReportBugRepo('nimiq.party')).toBe('nimiq.party');
  });

  test('www and trailing dot and case are all the same host', () => {
    expect(defaultReportBugRepo('www.nimiq.cool')).toBe('nimiq.cool');
    expect(defaultReportBugRepo('NIMIQ.COOL')).toBe('nimiq.cool');
    expect(defaultReportBugRepo('nimiq.cool.')).toBe('nimiq.cool');
  });

  // Andrew tests on the Fly host, and a bug he hits there is a bug in the app.
  test('a preview host resolves to the app it previews', () => {
    expect(defaultReportBugRepo('nimiq-cool.fly.dev')).toBe('nimiq.cool');
    expect(defaultReportBugRepo('nimiq-kids.pages.dev')).toBe('nimiq.kids');
  });

  test('swellet is the one fleet app whose repo is not its hostname', () => {
    expect(defaultReportBugRepo('swellet.app')).toBe('swellet');
  });

  // A developer already has the repo open, and auto-filed issues from a dev
  // server are noise in a public tracker.
  test('no row on a development host', () => {
    expect(defaultReportBugRepo('localhost')).toBeNull();
    expect(defaultReportBugRepo('127.0.0.1')).toBeNull();
    expect(defaultReportBugRepo('192.168.1.250')).toBeNull();
    expect(defaultReportBugRepo('mini.local')).toBeNull();
    expect(defaultReportBugRepo('')).toBeNull();
  });

  // The half that has to hold: anything the derivation is not SURE about gets
  // no row, and the app is exactly where it was before the default existed.
  test('no row for a host it cannot place', () => {
    expect(defaultReportBugRepo('docs.nimiq.cool')).toBeNull();
    // The reason this is an allowlist and not a `nimiq.<word>` pattern: this
    // one matches the pattern and is Nimiq's own site, with no repo of ours.
    expect(defaultReportBugRepo('nimiq.com')).toBeNull();
    expect(defaultReportBugRepo('example.com')).toBeNull();
    expect(defaultReportBugRepo('hashmark.io')).toBeNull();
    expect(defaultReportBugRepo('some-app.fly.dev')).toBeNull();
  });
});

// The drift guard. scripts/fleet.ts is what `bun run bump-fleet` walks, so it is
// the truth about which apps exist; a new app added there and forgotten here
// would ship a mini wallet whose Report a bug row silently never appears.
// One-directional on purpose: extras (nimiq.kids pins the shell on its own
// schedule and is not in fleet.ts) are fine, omissions are not.
test('every app in scripts/fleet.ts can be reported into', async () => {
  const source = await Bun.file(new URL('../../scripts/fleet.ts', import.meta.url)).text();
  const repos = [...source.matchAll(/repo: '([^']+)'/g)].map((m) => m[1]!);
  expect(repos.length).toBeGreaterThan(15);
  for (const repo of repos) {
    expect(REPORTABLE_REPOS, `${repo} is in fleet.ts but not REPORTABLE_REPOS`).toContain(repo);
  }
});
