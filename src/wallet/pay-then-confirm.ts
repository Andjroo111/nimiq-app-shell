// Pay once, then poll a confirmation until it settles (recon C1-408).
//
// Ported from nimiq-radio (MIT, Copyright (c) 2026 PanoramicRum; see
// THIRD_PARTY.md), apps/web/src/lib/payFlow.ts, with three changes the money
// path needs:
//   - the send happens EXACTLY ONCE. Running out of confirmation attempts is
//     `pending`, never a failure and never a resend: the payment may still land.
//   - a send error is classified by describeWalletError, so a `PENDING:` answer
//     is pending (keep polling elsewhere), a cancel is a cancel, and only a
//     real refusal is `failed`.
//   - no timeout ever wraps the send (the shell's rule); waits are between
//     confirmation attempts only.
// `onSent` runs the instant the wallet answers, before any confirmation, so
// the caller can persist the raw handle (see createPendingTxStore).

import { describeWalletError } from './outcome';
import { isValidityWindowError } from './validity';

export type ConfirmAttempt = { status: 'ok' } | { status: 'pending'; progress?: string } | { status: 'fail'; error?: string };

export type PayThenConfirmResult =
  | { state: 'paid'; handle: string }
  | { state: 'cancelled' }
  /** The send itself was refused; nothing to confirm. */
  | { state: 'failed'; error: string }
  /** The confirmation said this payment is wrong (amount, recipient, failed on chain). */
  | { state: 'rejected'; handle: string; error?: string }
  /** Sent (or possibly sent) but not confirmed yet. Never resend: resume confirming later. */
  | { state: 'pending'; handle: string | null; message: string };

// After send() has been called, a broad keyword match is not enough: "connection
// aborted", "WebView closed", "No wallet response received", "Not connected to
// the network", "user session closed" or a timeout can all follow a broadcast.
// Only an unmistakable user refusal is `cancelled`, only a refusal that can only
// happen before signing is `failed`; everything else is `pending` (outcome unknown).
const EXPLICIT_USER_REFUSAL =
  /\buser\b[^.]{0,40}\b(reject(?:ed)?|denied|deny|cancell?ed|cancel|declin(?:ed|e)?|dismiss(?:ed)?)\b|\b(reject(?:ed)?|denied|cancell?ed|declined)\s+by\s+(?:the\s+)?user\b|\buser\s+closed(?:\s+(?:the|this))?\s+(?:popup|sheet|dialog|window|modal|prompt)\b|\b(?:popup|sheet|dialog|window|modal|prompt)\s+closed\s+by\s+(?:the\s+)?user\b/i;
const BARE_REFUSAL =
  /^\s*(request\s+)?(rejected|cancell?ed|denied)\s*\.?\s*$|action_rejected|\b4001\b/i;
// Any text saying the transaction was sent, broadcast, submitted, relayed,
// partly/partially processed, went through or is pending always stays locked,
// unless explicitly negated (e.g. "no transaction was sent", "could not be sent",
// "was not broadcast", "not submitted", "nothing was submitted") or referring to
// a "pending request" rather than the payment itself. Stripping only those safe
// phrases before checking ensures text holding both a negated and a plain
// statement still stays locked.
const NEGATED_SENT =
  /\b(?:no\s+(?:transaction|tx|payment|transfer|funds)(?:\s+(?:was|were|has\s+been|have\s+been|could\s+be|can\s+be))?|nothing(?:\s+(?:was|has\s+been))?|not(?:\s+(?:yet|been))?|never(?:\s+(?:was|were|been|has\s+been))?|(?:was|were|is|are)\s+not(?:\s+yet)?|(?:wasn|weren|isn|aren)['’]t(?:\s+yet)?|(?:has|have)\s+not\s+been|(?:hasn|haven)['’]t\s+been|(?:could|can)\s+not\s+be|(?:couldn|can)['’]t\s+be|cannot\s+be)\s+(?:sent|broadcast(?:ed)?|submitted|relayed|went\s+through)\b/gi;
const PENDING_REQUEST = /\bpending\s+requests?\b/gi;
const MAY_HAVE_SENT =
  /\b(?:sent|broadcast(?:ed|ing)?|pending|submitted|partly|partially|relayed|went\s+through)\b/i;
const PRE_SIGN_REFUSAL =
  /\binsufficient (?:balance|funds|spendable|available)\b|\bvalue exceeds balance\b|\bbalance (?:is )?(?:still )?unconfirmed\b|\binvalid (?:recipient|address|amount|value)\b|\bno (?:wallet|provider) (?:found|connected|available|installed)\b|\b(?:wallet|provider) (?:is )?not connected\b|\bnot installed\b|\bamount (?:must|should) be\b|\bnothing was (?:sent|submitted)\b|\bconnect a wallet before (?:paying|sending)\b|\bfailed to open popup\b|\bfailed to fetch dynamically imported module\b|\berror loading dynamically imported module\b|\bimporting a module script failed\b|\bfailed to load (?:the )?(?:wallet )?module\b|\bloading (?:css )?chunk\b[^\n]{0,40}\bfailed\b|\bcannot find (?:module|package)\b|\bthis client cannot create cashlinks\b/i;
const REFUSAL_TYPES = new Set([
  'USER_REJECTED',
  'PERMISSION_DENIED',
  'USER_CANCELLED',
  'USER_CANCELED',
  'ACTION_REJECTED',
]);
const REFUSAL_STRING_CODES = new Set(['4001', 'ACTION_REJECTED']);

function mentionsSentOrPending(message: string): boolean {
  return MAY_HAVE_SENT.test(message.replace(NEGATED_SENT, ' ').replace(PENDING_REQUEST, ' '));
}

function hasSentOrPendingText(input: unknown, seen = new Set<object>()): boolean {
  if (typeof input === 'string') return mentionsSentOrPending(input);
  if (!input || typeof input !== 'object' || seen.has(input)) return false;
  seen.add(input);
  const obj = input as { message?: unknown; cause?: unknown; error?: unknown; data?: unknown; reason?: unknown };
  if (typeof obj.message === 'string' && mentionsSentOrPending(obj.message)) return true;
  for (const child of [obj.cause, obj.error, obj.data, obj.reason]) {
    if (hasSentOrPendingText(child, seen)) return true;
  }
  return false;
}

function inspectCodeAndType(
  input: unknown,
  seen = new Set<object>(),
): { hasTypeOrCode: boolean; isRefusal: boolean } {
  if (!input || typeof input !== 'object') return { hasTypeOrCode: false, isRefusal: false };
  if (seen.has(input)) return { hasTypeOrCode: false, isRefusal: false };
  seen.add(input);
  const obj = input as { code?: unknown; type?: unknown; cause?: unknown; error?: unknown };
  const hasCode =
    (typeof obj.code === 'number' && !Number.isNaN(obj.code)) ||
    (typeof obj.code === 'string' && obj.code.trim() !== '');
  const hasType = typeof obj.type === 'string' && obj.type.trim() !== '';
  let hasTypeOrCode = hasCode || hasType;
  let isRefusal =
    obj.code === 4001 ||
    (typeof obj.code === 'string' && REFUSAL_STRING_CODES.has(obj.code.trim().toUpperCase())) ||
    (hasType && REFUSAL_TYPES.has((obj.type as string).trim().toUpperCase()));
  for (const child of [obj.cause, obj.error]) {
    const sub = inspectCodeAndType(child, seen);
    if (sub.hasTypeOrCode) hasTypeOrCode = true;
    if (sub.isRefusal) isRefusal = true;
  }
  return { hasTypeOrCode, isRefusal };
}

/** Internal classifier shared with the mini-wallet send sheet so both paths agree. */
export function sendErrorOutcome(e: unknown): PayThenConfirmResult {
  const err = describeWalletError(e);
  if (err.kind === 'pending') return { state: 'pending', handle: null, message: err.message };
  if (mentionsSentOrPending(err.message) || hasSentOrPendingText(e)) {
    return { state: 'pending', handle: null, message: `outcome unknown: ${err.message}` };
  }
  const { hasTypeOrCode, isRefusal } = inspectCodeAndType(e);
  if (isRefusal || EXPLICIT_USER_REFUSAL.test(err.message)) {
    return { state: 'cancelled' };
  }
  if (!hasTypeOrCode && BARE_REFUSAL.test(err.message)) {
    return { state: 'cancelled' };
  }
  if (PRE_SIGN_REFUSAL.test(err.message) || isValidityWindowError(e)) {
    return { state: 'failed', error: err.message };
  }
  return { state: 'pending', handle: null, message: `outcome unknown: ${err.message}` };
}

const safe = (fn: (() => void) | undefined) => {
  try {
    fn?.();
  } catch {
    /* a UI callback must never decide a payment's outcome */
  }
};

export async function payThenConfirm(o: {
  /** The wallet send (signAndSend / pay). Called once. */
  send: () => Promise<string>;
  /** Ask the server whether `handle` paid this order. Thrown errors count as pending. */
  confirm: (handle: string) => Promise<ConfirmAttempt>;
  /** Persist the handle before confirming. A throw here does not stop the flow. */
  onSent?: (handle: string) => void | Promise<void>;
  onStatus?: (s: { phase: 'sending' } | { phase: 'confirming'; attempt: number; of: number; progress?: string }) => void;
  /** Give up waiting on onSent after this long (it keeps running). Default 5000. */
  onSentTimeoutMs?: number;
  attempts?: number;
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<PayThenConfirmResult> {
  const attempts = o.attempts ?? 20;
  const delayMs = o.delayMs ?? 3000;
  if (!Number.isInteger(attempts) || attempts < 1 || !Number.isFinite(delayMs) || delayMs < 0) {
    throw new RangeError('payThenConfirm: attempts must be an integer >= 1 and delayMs a finite number >= 0');
  }
  const sleep = o.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));

  const onSentTimeoutMs = o.onSentTimeoutMs ?? 5000;
  if (!Number.isFinite(onSentTimeoutMs) || onSentTimeoutMs < 0) throw new RangeError('payThenConfirm: onSentTimeoutMs must be finite');

  safe(() => o.onStatus?.({ phase: 'sending' }));
  let handle: string;
  try {
    handle = await o.send();
  } catch (e) {
    return sendErrorOutcome(e);
  }
  if (typeof handle !== 'string' || handle.trim() === '') {
    // The wallet answered but gave nothing to confirm with: it may have sent.
    return { state: 'pending', handle: null, message: 'the wallet returned no transaction reference' };
  }
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([Promise.resolve().then(() => o.onSent?.(handle)), new Promise((r) => (t = setTimeout(r, onSentTimeoutMs)))]);
  } catch {
    /* persistence is best effort; confirming still proceeds */
  } finally {
    clearTimeout(t);
  }

  for (let i = 1; i <= attempts; i++) {
    let r: ConfirmAttempt;
    try {
      const got = (await o.confirm(handle)) as ConfirmAttempt | null | undefined;
      // Junk (null, { status: 'OK' }) is not an answer: keep waiting.
      r = got && (got.status === 'ok' || got.status === 'fail' || got.status === 'pending') ? got : { status: 'pending' };
    } catch {
      r = { status: 'pending' };
    }
    const progress = r.status === 'pending' && r.progress ? r.progress : undefined;
    safe(() => o.onStatus?.({ phase: 'confirming', attempt: i, of: attempts, ...(progress ? { progress } : {}) }));
    if (r.status === 'ok') return { state: 'paid', handle };
    if (r.status === 'fail') return { state: 'rejected', handle, ...(r.error ? { error: r.error } : {}) };
    if (i < attempts) await sleep(delayMs);
  }
  return { state: 'pending', handle, message: 'not confirmed yet; if it went through it will appear shortly' };
}
