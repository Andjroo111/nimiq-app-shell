// The fleet fee rule (Andrew yes, 2026-12-03, fees - nimiq chat). One rule,
// shown the same way on every Nimiq site; this file is its only copy in code.
// Source: ~/.claude/state/fleet/research/fees-2026-12-02/RULE.md.
//
//   you are                         fee                     1M NIM   10M NIM
//   paying or sending NIM           0                       0        0
//   swapping                        0.30% of the amount     0.20%    0.10%
//   winning a bet or match          0.75% of winnings       same     same
//   staking in the Cool pool        5% of rewards           5%       5%
//   earning or selling              3% of what you receive  2%       1%
//
// The pool row is flat for everyone (Andrew, 2026-12-03: "Let's do 5%", after
// most big Nimiq pools were found to charge 5%). The stake buys discounts on
// the OTHER apps, not on the pool fee; the table prints its 5% in every column
// rather than "same" so that reads plainly.
//
// The level is the member's stake on nimiq.cool: the LOWEST stake over the last
// 7 days, read from ONE endpoint Cool serves (member.ts). No site keeps its own
// stake clock. Rates are basis points so nothing here is a float.

/** 0 = no level, 1 = 1M NIM staked on Cool, 2 = 10M NIM. */
export type MemberLevel = 0 | 1 | 2;

/** What the fee is charged on. */
export type FeeKind = 'pay' | 'swap' | 'win' | 'pool' | 'earn';

/** 1 NIM = 100,000 luna. */
const NIM = 100_000;

/** Level thresholds in luna: 1M and 10M NIM. */
export const MEMBER_LEVEL_LUNA: readonly [number, number] = [1_000_000 * NIM, 10_000_000 * NIM];

/** The window Cool takes the lowest stake over. */
export const MEMBER_WINDOW_DAYS = 7;

/** A fee goes up only after this much notice. */
export const FEE_NOTICE_DAYS = 30;

export interface FeeRow {
  kind: FeeKind;
  /** Locale key for "you are ...". */
  labelKey: string;
  /** Locale key for the base ("of the amount"), or null when the fee is 0. */
  baseKey: string | null;
  /** Basis points at level 0, 1, 2. */
  bps: readonly [number, number, number];
  /** Print the rate in every column instead of "same" (a flat fee). */
  flat?: boolean;
}

/** The four rows, in the rule's order. */
export const FEE_TABLE: readonly FeeRow[] = [
  { kind: 'pay', labelKey: 'shell.feeRowPay', baseKey: null, bps: [0, 0, 0] },
  { kind: 'swap', labelKey: 'shell.feeRowSwap', baseKey: 'shell.feeBaseAmount', bps: [30, 20, 10] },
  { kind: 'win', labelKey: 'shell.feeRowWin', baseKey: 'shell.feeBaseWinnings', bps: [75, 75, 75] },
  { kind: 'pool', labelKey: 'shell.feeRowPool', baseKey: 'shell.feeBaseRewards', bps: [500, 500, 500], flat: true },
  { kind: 'earn', labelKey: 'shell.feeRowEarn', baseKey: 'shell.feeBaseReceive', bps: [300, 200, 100] },
];

/** The shared fee words, one locale key each. "Fee" is OURS; the chain's cost
 *  is always "Network fee". Total includes every line above it. */
export const FEE_WORDS = {
  fee: 'shell.fee',
  makersMarkup: 'shell.makersMarkup',
  makerIsHouse: 'shell.makerIsHouse',
  networkFee: 'shell.networkFee',
  total: 'shell.total',
  baseAmount: 'shell.feeBaseAmount',
  baseWinnings: 'shell.feeBaseWinnings',
  baseReceive: 'shell.feeBaseReceive',
  baseRewards: 'shell.feeBaseRewards',
  nimNoNetworkFee: 'shell.nimNoNetworkFee',
  notice: 'shell.feeNotice',
} as const;

/** The level a stake (in luna) earns. Anything not a finite number is level 0. */
export function levelForStake(luna: number): MemberLevel {
  if (!Number.isFinite(luna)) return 0;
  if (luna >= MEMBER_LEVEL_LUNA[1]) return 2;
  if (luna >= MEMBER_LEVEL_LUNA[0]) return 1;
  return 0;
}

/** The fee in basis points for a kind at a level. */
export function feeBps(kind: FeeKind, level: MemberLevel = 0): number {
  const row = FEE_TABLE.find((r) => r.kind === kind);
  if (!row) throw new Error(`unknown fee kind: ${String(kind)}`);
  return row.bps[level] ?? row.bps[0];
}

/** The fee on `luna`, rounded DOWN in the payer's favour, never below 0. */
export function feeLuna(kind: FeeKind, luna: number, level: MemberLevel = 0): number {
  if (!Number.isFinite(luna) || luna <= 0) return 0;
  // Split so luna x bps never passes 2^53 (it would above ~300M NIM).
  const bps = feeBps(kind, level);
  const whole = Math.floor(luna / 10_000);
  return whole * bps + Math.floor(((luna - whole * 10_000) * bps) / 10_000);
}

/** "3%", "0.30%", "0.75%": whole percents bare, the rest to two places, in
 *  the reader's language. */
export function fmtFeeBps(bps: number, lang?: string): string {
  const whole = bps % 100 === 0;
  const opts: Intl.NumberFormatOptions = {
    style: 'percent',
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  };
  try {
    return new Intl.NumberFormat(lang, opts).format(bps / 10_000);
  } catch {
    return new Intl.NumberFormat(undefined, opts).format(bps / 10_000);
  }
}
