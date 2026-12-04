// Built-in RECENTS for the mini wallet's send step one (Andrew, 2026-12-03).
//
// The wallet's band shows the last people you paid, and a fleet site that wires
// no address book used to show nothing at all there. So the shell remembers the
// recipients of its own built-in sends, per SENDER: two accounts on one device
// are two people's histories, and offering one's payees to the other is a leak
// and a wrong-recipient trap at once.
//
// Addresses only, public data. Storage can throw (private mode, a full quota,
// a sandboxed iframe), and a send view that refuses to open because of it is
// worse than one without recents, so every touch is wrapped.

export const RECENT_STORE_PREFIX = 'nq-shell:recent:';
/** THREE, like the wallet's row of faces. */
export const RECENT_MAX = 3;

/** Compact upper-case form: the one spelling a key or a comparison may use. */
export function compactAddress(address: string): string {
  return address.replace(/\s+/g, '').toUpperCase();
}

/** The sender's recent recipients, most recent first, compact. Never throws. */
export function readRecents(sender: string): string[] {
  try {
    const raw = localStorage.getItem(RECENT_STORE_PREFIX + compactAddress(sender));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: string[] = [];
    for (const entry of parsed) {
      if (typeof entry !== 'string') continue;
      const compact = compactAddress(entry);
      if (compact && !out.includes(compact)) out.push(compact);
      if (out.length === RECENT_MAX) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** Put `recipient` at the front of `sender`'s recents: deduped, capped. Never throws. */
export function rememberRecent(sender: string, recipient: string): void {
  const to = compactAddress(recipient);
  if (!to || !sender) return;
  try {
    const next = [to, ...readRecents(sender).filter((a) => a !== to)].slice(0, RECENT_MAX);
    localStorage.setItem(RECENT_STORE_PREFIX + compactAddress(sender), JSON.stringify(next));
  } catch {
    /* the money already moved; a lost recent is not a send failure */
  }
}

/** The fallback name for a recent nobody has named: its first two blocks. */
export function shortAddress(address: string): string {
  const compact = compactAddress(address);
  return `${compact.slice(0, 4)} ${compact.slice(4, 8)}`;
}
