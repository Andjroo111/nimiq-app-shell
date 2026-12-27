// Corner control — the fleet's ONE header corner button (locked with Andjroo
// 2026-07-23; reference: nimiq-branding-cli registry/components/corner-control).
//
// The face shows wallet state (outline "Connect wallet ▾" → identicon + short
// label ▾); everything else lives one click away in a single menu: mini-wallet
// block (identicon, tap-to-rename name, NIM-bold-over-fiat-gray balance),
// wallet-verbatim action bar (Receive quiet left ↓ / Send light-blue right ↑ /
// bare QR-scan glyph), the address hidden BEHIND Receive (QR + 3×3 tap-to-copy
// grid with the wallet Copyable's blue-holds-until-blur states), and a bottom
// icon strip (Language, optional Dark / Light button, Report, and More). Language opens
// the flag-hex grid directly; More holds "Show amounts in", "Open in Nimiq
// Pay", host menuRows, "Switch account", "Rate this app", and a quiet
// Disconnect. A network row appears below the strip ONLY on testnet. Inside
// Nimiq Pay (wallet.mode === 'miniapp') the wallet is ambient: the face
// collapses to the current-language flag and, when Language is the only cell,
// opening the menu goes straight to the language picker.
//
// Production seams are OPTIONAL and unwired rows simply don't render (no dead
// buttons): send/scan/onboard/onRename/getBalanceLuna/fiat/qr. The send step
// one carries the wallet's whole frame on every site: the contacts band (host
// contacts, then built-in per-sender recents, then empty seats up to three)
// and, where there is a cashlink, the "Address unavailable?" footer.
// NOTE (verified vs @nimiq/hub-api): HubApi.rename requires an accountId that
// chooseAddress never returns, so ecosystem-wide rename must come from the host
// (e.g. an app holding accountIds via Hub list()) — that is WHY onRename is a
// seam and the name is plain text without it. createCashlink needs only appName,
// so the Hub backend offers it itself (wallet.createCashlink) and the footer
// uses it unless the host passes its own. Disconnect is always the LOCAL forget
// (wallet.disconnect()) — never Hub logout.

import type { I18n } from '../i18n';
import type { Wallet } from '../wallet';
import { describeSendFailure } from '../wallet/send-hint';
import { describeWalletError } from '../wallet/outcome';
import { classifySendResult } from '../wallet/send-handle';
import { sendErrorOutcome } from '../wallet/pay-then-confirm';
import { FEATURED_LANGUAGES, type ShellLanguage } from '../locales';
import { buildFlagHex } from './flag-hex';
import { fmtNim, fmtNimBalance, fmtFiat, lunaToNim, nimToLuna } from '../format/nim';
import { nimiqRequestLink } from '../format/request-link';
import { BUG_ICON, openReportBugSheet, defaultReportBugRepo, REPORT_SHEET_CSS, type ReportBugOptions } from './report-bug';
import { SHEET_FRAME_CSS } from './sheet-frame';
import { installReportCapture } from './report-capture';
import { STAR_ICON, openRateAppSheet, resolveRateApp, RATE_SHEET_CSS, type RateAppOptions } from './rate-app';
import { mountAssetList, ASSET_LIST_CSS, type AssetListHandle, type ShellAsset } from './asset-list';
import { injectStyle, type StyleInjection } from './style-inject';
import { createNimBalanceReader } from '../wallet/balance';
import { createNimStakedReader } from '../wallet/staked';
import { createNimHistoryReader, type HistoryFetchOptions, type ShellTx } from '../history/chain';
import { mountHistoryView, HISTORY_CSS, type HistoryViewHandle } from './history-view';
import { applyTheme, type ShellTheme } from './theme';
import { nimiqQr } from './qr';
import { formatAddressBlocks, reformatInPlace, significantChars } from './address-input';
import { createNameResolver, isNameInput, type NameResolverOptions } from '../names';
import { mountNameLookup, NAME_LOOKUP_CSS } from './name-lookup';
import { compactAddress, readRecents, rememberRecent, shortAddress } from './send-recents';
import { createEvmWallet, type EvmWallet } from '../evm';
import type { MenuWallet } from '../wallet/menu-wallet';
import { EVM_SECTION_CSS, mountEvmSection, type EvmSectionHandle } from './evm-section';

/** A NIM address: NQ + 2 check digits + 32 base32 chars. */
const NIM_ADDRESS_SHAPE = /^NQ[0-9]{2}[0-9A-HJ-NP-VXY]{32}$/;

/** Split an address into the cells of the wallet's address block.
 *
 *  Ported from the nq registry `address-display`, whose two formats agree on
 *  one thing that is easy to miss: **the block is always THREE ROWS**. NIM is
 *  nine four-character chunks in three columns; Ethereum is three fourteen-
 *  character chunks in one. Keeping the row count constant is what makes a NIM
 *  address and a Polygon one read as siblings and occupy the same height.
 *
 *    NIM, 36 chars  ->  9 cells of 4      ->  3 columns
 *    EVM, 42 chars  ->  3 cells of 14     ->  1 column   (upstream, verbatim)
 *    legacy, 34     ->  3 cells of 12/11  ->  1 column
 *    bech32m, 62    ->  3 cells of 21/20  ->  1 column
 *
 *  UPSTREAM BUG NOT PORTED: the registry does `address.match(/.{14}/g)`, which
 *  returns only whole 14-character groups and silently DROPS the tail. A
 *  34-character legacy BTC address renders as 28 characters, truncated, and
 *  looks perfectly tidy while doing it. For a string people paste money into
 *  that is not a rounding error. Rows here are near-equal thirds instead, so
 *  every character survives at any length. */
/** How far to shift a right-anchored menu so it clears the viewport's left edge,
 *  in CSS `right` pixels: 0 to leave it alone, negative to move it right.
 *
 *  Split out from the DOM because `getBoundingClientRect` is the only part that
 *  needs a browser, and the arithmetic is the part that can be wrong. Never
 *  shifts further than the room on the right, so pulling a card away from one
 *  edge cannot push it off the other. */
export function menuShift(left: number, right: number, viewportWidth: number, gutter = 8): number {
  const overLeft = gutter - left;
  if (overLeft <= 0) return 0;
  const roomRight = viewportWidth - gutter - right;
  const shift = Math.min(overLeft, Math.max(0, roomRight));
  return shift > 0 ? -Math.round(shift) : 0;
}

export function addressGrid(address: string): { cells: string[]; columns: number } {
  const compact = address.replace(/\s+/g, '');
  if (!compact) return { cells: [], columns: 1 };

  // NIM keeps its own four-character rhythm, which is the format the wallet
  // shows and the one people read their own address in.
  if (NIM_ADDRESS_SHAPE.test(compact.toUpperCase())) {
    return { cells: compact.match(/.{4}/g) ?? [compact], columns: 3 };
  }

  // Everything else: three rows, near-equal, one cell each.
  const n = compact.length;
  const base = Math.floor(n / 3);
  const wide = n % 3;
  const cells: string[] = [];
  let at = 0;
  for (let i = 0; i < 3; i += 1) {
    const size = base + (i < wide ? 1 : 0);
    if (size === 0) continue; // an address shorter than three characters
    cells.push(compact.slice(at, at + size));
    at += size;
  }
  return { cells, columns: 1 };
}

/** UTF-8 byte length, which is what Nimiq core counts for transaction data. */
function utf8Bytes(text: string): number {
  return typeof TextEncoder === 'function'
    ? new TextEncoder().encode(text).length
    // No TextEncoder is old-Safari territory; unescape(encodeURIComponent()) is
    // the classic shim and is exact for UTF-8.
    : encodeURIComponent(text).replace(/%[0-9A-F]{2}/g, 'x').length;
}

/** One saved recipient. The host owns the list and its storage. */
export interface ShellContact {
  /** What the person is called. This is what the chip shows. */
  label: string;
  /** The address to fill in. Shown on hover so a name never hides what it means. */
  address: string;
  /** Scope the entry to one asset's chain. Omitted means NIM.
   *
   *  Load-bearing: offering a Polygon address while sending NIM is offering a
   *  mistake, and the two address formats are close enough in a small field
   *  that a wrong pick is easy to miss. */
  asset?: string;
}

export interface CornerControlOptions {
  /** The app's wallet. OMIT IT on pages that have no wallet concept at all
   *  (a kid app on device pairing, a portal chooser): the corner then renders
   *  language-only — the flag inside the same outline pill the wallet pages
   *  wear, over the single-section menu it shows inside Nimiq Pay — instead of
   *  offering a Connect button the page can't honour. */
  wallet?: Wallet;
  i18n: I18n;
  /** Languages to offer. Default: the 11 FEATURED_LANGUAGES.
   *
   *  Eleven and not the 5 the shell ships UI strings for, because
   *  `mountLanguagePill` (the v0.2.x chrome this replaces) offered 11, and
   *  defaulting lower would silently cut every app the fleet sweep touches from
   *  eleven languages to five. nimiq.tech ships full translations for exactly
   *  these 11, so the pick is real even where the shell's own strings fall back
   *  to English. */
  languages?: ShellLanguage[];
  /** Identicon renderer for the face + wallet block (self-sized element).
   *
   *  It also decides the RECEIVE view's shape: with one wired, the identicon is
   *  the hero and the QR moves to its own sheet, which is the wallet's
   *  hierarchy. Without one the QR stays the hero, because a placeholder
   *  hexagon would claim an identity it cannot show. */
  identicon?: (address: string, sizePx: number) => HTMLElement;
  /** Where a request link points. Defaults to the wallet, which is the page
   *  that can open a Safe-style `#_request/` link; pass your own only if you
   *  host a handler for them. NEVER defaulted to the current page: upstream
   *  does that and it mints links to a host app that cannot open them. */
  requestLinkBase?: string;
  /** OVERRIDE the receive QR. Without it the mini wallet draws the wallet's own
   *  (registry `qr-code` rounded modules, in the navy of the wallet's own
   *  address sheet rather than the component's light-blue), so this is a
   *  seam rather than a requirement. It was host-only until v0.20.0, which had
   *  nineteen apps about to hand-roll the one graphic here a camera must read. */
  qr?: (text: string, sizePx: number) => HTMLElement;
  /** Show the Receive flow (address + QR behind the Receive button). Default true. */
  receive?: boolean;
  /** OVERRIDE the Send button with an app-specific flow (e.g. a checkout).
   *
   *  The Send button is NOT a seam like the others: it is always present, and
   *  without this option it opens the mini wallet's own BUILT-IN send view
   *  (recipient + amount here, the wallet only for the approval, via
   *  `wallet.pay()`). That built-in view is what makes this a wallet rather
   *  than a connect button, so pass this only when the app genuinely owns the
   *  flow. Passing a no-op replaces a working send with a dead button. */
  send?: () => void;
  /** Wire the QR-scan button. Hidden when absent. */
  scan?: () => void;
  /** OVERRIDE "Create a Cashlink". It appears under the send step-one field,
   *  beneath "Address unavailable?", which is where the wallet puts it.
   *
   *  Usually unnecessary: a Hub wallet already has `wallet.createCashlink`
   *  (HubApi.createCashlink, needs only appName), and the footer uses that when
   *  this is absent. Pass this only for an app-specific cashlink flow; it wins
   *  over the wallet's. With neither (Nimiq Pay, a host wallet without one) and
   *  no `scan`, the footer is left out. Was a main-menu row until v0.28.0. */
  createCashlink?: () => void;
  /** Wire the signed-out "New to Nimiq? Create a wallet" line. Hidden when absent.
   *
   *  NOT `HubApi.onboard`, whatever the older docs said. `ONBOARD` is commented
   *  out of the Hub's `_3rdPartyRequestWhitelist` on purpose ("Do not allow
   *  ONBOARD because it exposes internal accountIds"), so a fleet origin calling
   *  it gets `unauthorized to call onboard`.
   *
   *  Wire it to `connect()` instead: the Hub's choose-address flow offers
   *  wallet creation to a visitor who has none, which is the same funnel by a
   *  route third parties are actually allowed to take. That is what nimiq.kids
   *  does. */
  onboard?: () => void;
  /** Tap-name-to-rename is BUILT IN: the new label persists locally per address
   *  (localStorage) and shows on the face + menu. This hook is an optional
   *  EXTRA — called with the committed label for hosts that can sync it further
   *  (see header note on why Hub rename can't be the default). */
  onRename?: (label: string) => void | Promise<void>;
  /** Balance source in luna. OVERRIDES the built-in read described under
   *  `balance` — pass this when the host already has a node, an indexer or a
   *  cache the shell should not duplicate.
   *
   *  NIM-only by construction: one address, one chain, luna's 5 decimals. Apps
   *  that hold more than NIM pass `assets` instead (this stays for the fleet
   *  already on it, and for the Send view's available-balance cap). */
  getBalanceLuna?: (address: string) => Promise<number>;
  /** The built-in NIM balance read, which is ON by default whenever a wallet is
   *  connected and neither `getBalanceLuna` nor `assets` is wired.
   *
   *  It defaults to on because opt-in did not work: the balance stack shipped
   *  in v0.14 and by v0.20.3 not one of the nineteen fleet apps had wired a
   *  reader, so every mini wallet in the fleet showed an account with no money
   *  in it. A control that calls itself a wallet has to answer "how much".
   *
   *  `false` opts out entirely (the stack hides, exactly as before). `{ rpc }`
   *  keeps the read and points it at your own node.
   *
   *  ⚠ Ignored on `network: 'test'`: the public testnet RPCs are dead, so a
   *  testnet app must pass `getBalanceLuna` itself or show nothing. Silently
   *  reading MAINNET balances into a testnet UI would be worse than a blank. */
  balance?: false | { rpc?: string };
  /** STAKED NIM for the address, in luna, shown as a quiet second line under
   *  the spendable figure. The built-in read supplies it whenever the built-in
   *  balance read is on (same node, same 30s cadence, one extra request); a
   *  host that passes its own `getBalanceLuna` passes this too, or shows no
   *  staked line. A throw hides the line and never touches the spendable one.
   *  Not shown with `assets`, whose account row is a fiat total. */
  getStakedLuna?: (address: string) => Promise<number>;
  /** Transaction history: the last three on the main view, "All transactions"
   *  as a sub-view, one transaction's detail behind each row.
   *
   *  ON by default for a connected Hub wallet on mainnet, read from the same
   *  public node as the built-in balance (`balance.rpc` when given), the way
   *  the balance defaults on. Read when the menu opens, never while it is
   *  closed, one request per read. Off on testnet and inside Nimiq Pay, where
   *  the host wallet already shows it.
   *
   *  A host that wires its own balances (`assets` or `getBalanceLuna`) gets no
   *  history unless it passes `true` or `{ fetch }`: its account may not be a
   *  plain wallet address, and the shell does not guess.
   *
   *  `false` turns it off. `{ fetch }` supplies the rows from your own indexer:
   *  newest first, `opts.max` of them, older than `opts.startAt` (a tx hash)
   *  when given. */
  history?: boolean | { fetch?: (address: string, opts: HistoryFetchOptions) => Promise<ShellTx[]> };
  /** Multi-asset balances. Supersedes `getBalanceLuna`: when present the mini
   *  wallet shows a per-asset stack, and the account row's right-hand figure
   *  becomes the fiat TOTAL across them.
   *
   *  Each asset carries its OWN address and its OWN reader because the shell
   *  cannot derive one from the other: the Hub hands back a BTC and a Polygon
   *  address alongside the NIM one from a single chooseAddress, with no
   *  balances attached, and reading them means a Polygon RPC and a BTC explorer
   *  that this package has no business knowing about. Rows resolve
   *  independently, so the slowest chain does not hold up the rest.
   *
   *  Pass a function for a list that changes with app state; it is re-read on
   *  every refresh, so adding a row never means remounting the corner. */
  assets?: ShellAsset[] | (() => ShellAsset[]);
  /** Reference-currency support: offered tickers + a 1-NIM price feed. Enables
   *  the "Show amounts in" grid.
   *
   *  This does NOT require a wallet or getBalanceLuna. Which currency a person
   *  reads amounts in is a display preference, not a property of being signed
   *  in — and an app can price its own screens off it with no wallet in sight
   *  (nimiq.kids authenticates by device pairing and still shows NIM values).
   *  With a balance the menu's own balance line follows it too. */
  fiat?: {
    currencies: string[];
    /** Default ticker. Default 'USD'. */
    default?: string;
    /** Price of ONE WHOLE unit of `asset` in `ticker`, or null when unknown.
     *  Only called when a balance is being rendered; a fiat-only host may
     *  return null.
     *
     *  `asset` defaults to 'NIM' and is only ever passed when the host wired
     *  `assets`, so the existing 1-arg feeds across the fleet keep working
     *  unchanged. */
    rate: (ticker: string, asset?: string) => Promise<number | null>;
    /** Called whenever the visitor picks a different ticker, and once at mount
     *  with the restored/default one, so a host can price its own UI. */
    onChange?: (ticker: string) => void;
  };
  /** Saved recipients for the send view. Hidden when absent.
   *
   *  A HOST seam, because there is no shared address book to read: the Hub
   *  exposes no contacts API to a third-party origin and `LIST` is not
   *  whitelisted. That is fine, because the host is the only party that knows
   *  anything useful anyway (nimiq.kids knows a child by name, a POS knows the
   *  till). Storage stays entirely the host's; this package should not grow a
   *  second thing it persists.
   *
   *  `list` may be async and may throw; a failed read renders no chips rather
   *  than breaking the send view. */
  contacts?: {
    list: () => ShellContact[] | Promise<ShellContact[]>;
    /** Offer to save an unrecognised recipient after a send lands. Without it
     *  the book is read-only, which is the right default for a host that
     *  manages contacts on its own screens. */
    add?: (entry: ShellContact) => void | Promise<void>;
  };
  /** Show the "Switch account" row. Default TRUE.
   *
   *  The row calls `wallet.connect()` again, which for a real Hub wallet
   *  reopens the account picker, so it is correct with no wiring and that is
   *  why it defaults on.
   *
   *  Pass `false` when `connect()` means something other than "choose an
   *  account". Hashmark is the case: its wallet is an adapter over a betting
   *  key, and connect() means "set up betting", changing the funding address
   *  and possibly routing to onboarding. Offering that as "Switch account"
   *  describes an action the app does not have. */
  switchAccount?: boolean;
  /** 'test' renders the network row (mainnet says nothing). Default 'main'. */
  network?: 'main' | 'test';
  /** Show other wallets behind the "Add a wallet" row: MetaMask, and any other browser wallet
   *  that announces itself over EIP-6963, on Polygon. Absent, nothing renders.
   *
   *  Signed out it is one Connect row per wallet. Connected it is the short 0x
   *  address, a USDC and a USDT row with balances read through the wallet, and
   *  a Disconnect; tapping a token row opens the receive view for it, with the
   *  Polygon-only warning. It shows whether or not the Nimiq wallet is
   *  connected, because the two accounts are unrelated.
   *
   *  `true` has the mini wallet create and own the handle, on Polygon mainnet
   *  or, with `network: 'test'`, on Polygon Amoy. Pass your own
   *  `createEvmWallet()` when the app also needs the account (to build its own
   *  transactions: sending from the EVM account is the app's, not the shell's).
   *
   *  Not rendered inside Nimiq Pay: that WebView has no browser wallet. */
  evm?: EvmWallet | true;
  /** Additional non-Nimiq wallets (for example Bitcoin wallets) shown alongside
   *  `evm` behind one "Add a wallet" / "Other wallets" row and brought out to
   *  the main menu once connected. Drawn after `evm` wallets. Ignored in
   *  identity mode and inside Nimiq Pay, exactly like `evm`. */
  wallets?: readonly MenuWallet[];
  /** "Open in Nimiq Pay" deeplink URL (standalone web only). Hidden when
   *  absent. Pass a function for URLs that depend on late state (e.g. an auth
   *  token that must ride along) — it is called at click time. */
  openInPay?: string | (() => string);
  /** Wire the "Report a bug" cell in the menu icon strip. Hidden when absent,
   *  like every other seam here, so no app grows a dead button.
   *
   *  This is the fleet's ONE bug entry point by design: the corner is already
   *  the only header control, so a reporter that added a second permanent
   *  affordance (a floating dot, say) would cost every app a piece of its
   *  screen. Object form = the shell owns the whole flow (cell, sheet, POST to
   *  your endpoint); function form = the host renders its own UI.
   *
   *  Present in EVERY presentation, including language-only and inside Nimiq
   *  Pay: a bug on a wallet-less page is still a bug someone needs to report.
   *
   *  DEFAULTED since v0.21.0: left undefined, the cell wires itself to nimiq.bot
   *  against the repo `defaultReportBugRepo()` derives from the hostname, so a
   *  fleet app gets a working reporter for free. That derivation returns null
   *  for anything it does not recognise (localhost, a preview of a non-fleet
   *  app, a stranger's domain), and then the cell stays hidden as it always did
   *  - the default can add a reporter, never a wrong one.
   *
   *  `false` opts out even on a host it does recognise. */
  reportBug?: ReportBugOptions | (() => void) | false;
  /** Wire the "Rate this app" row inside the More sub-view. It opens a
   *  sheet that posts a star rating, a review or an idea to nimiq.build, the
   *  fleet's one public board (Andrew, 2026-12-01).
   *
   *  DEFAULTED like `reportBug`: left undefined, the app slug is derived from
   *  the hostname by the SAME function (`defaultReportBugRepo`), and a host it
   *  cannot place gets no row. `false` opts out. The object form names the app
   *  (`app`) or the server (`server`, default https://nimiq.build).
   *
   *  A wallet is REQUIRED to rate (Andrew's rule), so the row needs a `wallet`
   *  option and is hidden in identity mode, whose accounts have no address to
   *  sign as. It is NOT gated on being connected: tapping Send signed out asks
   *  the person to connect first, with what they typed kept. Shown in Nimiq
   *  Pay too, like Report a bug, where the ambient account signs. */
  rateApp?: RateAppOptions | false;
  /** Optional dark-mode cell in the menu icon strip: moon and "Dark" on a light
   *  site, sun and "Light" on a dark one. Hidden when absent.
   *  `isDark()` is re-read at mount, at each menu open, after each tap, and on a
   *  language change; the menu stays open when toggled. A theme that
   *  switches later than the next tick shows once the menu is reopened. */
  darkMode?: { isDark(): boolean; onToggle(): void };
  /** Make the control wear the HOST's brand: eleven semantic tokens (font, the
   *  Connect colour, the act colour, their two label colours, surface, text,
   *  the face pill and its text, and the three status hues), expanded into the
   *  `--nq-cc-*` set and stamped on this instance. Omit it and it is Nimiq.
   *
   *  A token reaches everything derived from it, so a dark surface also darkens
   *  the wells, hairlines, hover washes and scrollbar without naming any of
   *  them. For the one thing the tokens do not cover, set the var directly in
   *  your own CSS — they are the same mechanism, and `theme` is stamped inline
   *  so it wins where both are set. */
  theme?: ShellTheme;
  /** Nimiq names in the send sheet's recipient field: type `gaston`, tap the
   *  row, pay the address it proves to. OFF by default (since v0.34.1): the
   *  registry is NNS (nimiqnames.com), a third party, and a payment sheet does
   *  not send what someone types into its recipient field to a third party
   *  unless the host asked for that.
   *
   *  Left out, `undefined` or `false`: the field takes an address only, no
   *  resolver is created and no lookup is ever made. `true` turns it on with
   *  the shipped resolvers (the same as `{}`); `{ resolvers }` turns it on and
   *  ADDS resolvers. See ../names. A lookup only runs once someone types a
   *  name, so a page that never sends never calls it. */
  names?: boolean | NameResolverOptions;
  /** Inject the component's <style> once. Default true.
   *
   *  `false` covers everything the mini wallet mounts (the asset stack and the
   *  bug sheet too), so the page gets no <style> element from it at all. The
   *  host then ships the CSS itself: `MINI_WALLET_CSS`, or dist/app-shell.css,
   *  which is the same string. For a CSP with no 'unsafe-inline' in style-src. */
  injectStyles?: boolean;
  /** Nonce for every <style> element the mini wallet and what it mounts create
   *  (set as the property and the attribute), for a CSP that admits styles by
   *  nonce. Ignored with `injectStyles: false`. An element an earlier mount on
   *  the same page already created keeps whatever nonce it was given. */
  styleNonce?: string;
  /** The connected wallet has NO Nimiq address the shell may show or act on:
   *  the account is an identity (nimiq.ninja's is a stealth meta-address held
   *  in the browser, with no single balance), not a spendable NQ address.
   *
   *  Connected, the face and menu show the account's label (else the generic
   *  "Account") and never any part of `account.address`; the host's `identicon`
   *  is still called with it when wired, and nothing is drawn when not. The
   *  menu keeps that label, `rows`, Language, Report (when configured), and
   *  Disconnect (inside More). No balance, staked line, fiat total, Receive,
   *  Send, history, contacts, scan, cashlink, other wallets, "Show amounts in"
   *  or Switch account. Open in Nimiq Pay still follows `openInPay`.
   *
   *  It also makes NO network request: no balance, staked or history reader
   *  and no name resolver is created, whatever the other options say (this
   *  wins over `balance`, `getBalanceLuna`, `assets`, `history`, `names`,
   *  `evm` and `fiat`, without throwing). Signed out it is the ordinary
   *  "Connect wallet" control.
   *
   *  `rows` are plain menu rows under the label; a tap calls `onSelect` and
   *  then closes the menu. */
  identity?: true | { rows?: Array<{ label: string; onSelect: () => void }> };
  /** The app's own rows in an ordinary wallet's More sub-view, above Switch
   *  account. Shown while connected, in Nimiq Pay too, and signed out as well
   *  for a row with `signedOut: true`. A tap closes the
   *  menu, puts focus on the wallet button and calls `onSelect` in the same
   *  gesture, so it may open a window, and a dialog it opens gives focus back
   *  to that button. Ignored in identity mode, which has its own `rows`. */
  menuRows?: ReadonlyArray<MenuRow>;
}

/** One app row of `menuRows`. */
export interface MenuRow {
  /** The app's own text, set as text. It keeps the language it had at mount. */
  label: string;
  /** SVG markup the APP wrote, drawn 16px tall in the menu's icon column. It is
   *  inserted as HTML: NEVER pass anything a user or a server supplied. Give it
   *  a `viewBox`, colour it with `currentColor`, and use no `style` attribute or
   *  tag (a strict content security policy refuses them). Without an icon the
   *  label still lines up with the rows around it. */
  icon?: string;
  onSelect: () => void;
  /** Also show the row while no wallet is connected, for a link that is about
   *  the app rather than the account. Default: connected only. */
  signedOut?: boolean;
}

export interface CornerControlHandle {
  el: HTMLDivElement;
  open(): void;
  close(): void;
  destroy(): void;
  /** The ticker amounts are currently shown in, or null when no fiat feed was
   *  passed. Lets a host read the restored choice without waiting for onChange. */
  readonly fiatTicker: string | null;
}

type SendSettled =
  | { kind: 'sent' | 'pending' | 'unconfirmed' | 'cancelled' }
  | { kind: 'failed'; key: string };

/** What stops a second payment. It belongs to the WALLET, not to the mount: an
 *  app that changes its theme destroys the menu and mounts it again, and a new
 *  menu that forgot an open or unconfirmed payment would offer to pay twice. */
interface PayGuard {
  /** Recipients whose last payment has no known outcome, for this page. Only a
   *  payment that went out clears one: a cancelled or failed retry says nothing
   *  about the first payment. */
  unconfirmed: Set<string>;
  sending: { account: { address: string; label: string } | null; recipient: string; amount: string } | null;
  cashlinkInFlight: boolean;
  /** The live mounts, newest last. Each one that started locked on an open
   *  payment is told the answer; when the mount that asked is gone, the newest
   *  one also shows it. */
  mounts: Set<PayGuardMount>;
}
interface PayGuardMount {
  locked(): boolean;
  sendSettled(o: SendSettled, show: boolean): void;
  cashlinkFailed(err: unknown): void;
}
const newestMount = (guard: PayGuard): PayGuardMount | undefined => [...guard.mounts].pop();
const payGuards = new WeakMap<object, PayGuard>();
function payGuardOf(wallet: object | null | undefined): PayGuard {
  const known = wallet ? payGuards.get(wallet) : undefined;
  if (known) return known;
  const fresh: PayGuard = { unconfirmed: new Set(), sending: null, cashlinkInFlight: false, mounts: new Set() };
  if (wallet) payGuards.set(wallet, fresh);
  return fresh;
}

const STYLE_ID = 'nimiq-shell-corner-control-style';
const FIAT_STORE_KEY = 'nq-shell:fiat';
const LABEL_STORE_PREFIX = 'nq-shell:label:';

function storedLabel(address: string): string | null {
  try { return localStorage.getItem(LABEL_STORE_PREFIX + address.replace(/\s+/g, '')); } catch { return null; }
}
function setStoredLabel(address: string, label: string): void {
  try { localStorage.setItem(LABEL_STORE_PREFIX + address.replace(/\s+/g, ''), label); } catch { /* ignore */ }
}

/** What the `names` option asks for: resolver options when the host opted in,
 *  null when it did not. Absent is OFF. Only `true` or an options object turns
 *  the lookup on, so a site that passes nothing sends nothing to the registry. */
export function resolveNamesOption(names: CornerControlOptions['names']): NameResolverOptions | null {
  if (names === true) return {};
  if (names && typeof names === 'object') return names;
  return null;
}

/** Native-language display names (the locked spec shows native names in the
 *  picker; SHELL_LANGUAGES carries English names for other components). */
export const NATIVE_NAMES: Record<string, string> = {
  en: 'English', es: 'Español', de: 'Deutsch', fr: 'Français', pt: 'Português',
  hi: 'हिन्दी', zh: '中文', tr: 'Türkçe', ko: '한국어', vi: 'Tiếng Việt', ha: 'Hausa',
  tl: 'Filipino', id: 'Bahasa Indonesia',
};

/** Fiat ticker → bundled flag artwork (the wallet pairs currencies with country
 *  flags; we clip them into the brand hexagon). Unknown tickers render text-only. */
export const FIAT_FLAGS: Record<string, string> = {
  AED: 'ae', ARS: 'ar', AUD: 'au', BRL: 'br', CAD: 'ca', CHF: 'ch', CLP: 'cl',
  CNY: 'cn', CRC: 'cr', CZK: 'cz', DKK: 'dk', EUR: 'eu', GBP: 'gb', GMD: 'gm',
  GTQ: 'gt', HKD: 'hk', HUF: 'hu', IDR: 'id', ILS: 'il', INR: 'in', JPY: 'jp',
  KRW: 'kr', MXN: 'mx', MYR: 'my', NGN: 'ng', NOK: 'no', NZD: 'nz', PHP: 'ph',
  PKR: 'pk', PLN: 'pl', RUB: 'ru', SEK: 'se', SGD: 'sg', THB: 'th', TRY: 'tr',
  TWD: 'tw', UAH: 'ua', USD: 'us', VND: 'vn', ZAR: 'za',
  // XOF, the West African CFA franc, is deliberately absent. It is legal tender
  // in eight countries, so any single flag would name the wrong one; it renders
  // text-only, which is the honest answer rather than a guess.
};

// Ported from the registry corner-control.css (locked 2026-07-23). EVERY
  // painted value reads a --nq-cc-* var whose default is the Nimiq value it
  // replaced, so an app that sets nothing is unchanged and an app that sets a
  // brand is not fighting a hardcode. See theme.ts for the token layer above
  // these; the derived tints below are why that layer stays eleven tokens wide.
  //
  // Derivation rule: a tint is never a literal. rgba(31,35,72,.06) IS
  // #1f2348 at 6%, and #1f2348 IS the default --nq-cc-menu-fg, so it is written
  // as a color-mix of that var: identical when untouched, and it follows the
  // foreground the moment a host themes one. Same for the light-blue washes,
  // which are --nq-cc-accent at 8% and 12%.
//
// Exported (with the sub-components' CSS, as MINI_WALLET_CSS below) so a
// strict-CSP host can ship it as a file; ensureStyles() injects this string.
export const CORNER_CONTROL_CSS = NAME_LOOKUP_CSS + EVM_SECTION_CSS + HISTORY_CSS + `
.nq-cc { position:relative; display:inline-block;
  font-family:var(--nq-cc-font, 'Mulish','Muli',system-ui,sans-serif); }
.nq-cc-caret { width:10px; height:6px; flex:none; color:currentColor; opacity:.6;
  transition:transform .18s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-face[aria-expanded="true"] .nq-cc-caret,
.nq-cc-face-flag[aria-expanded="true"] .nq-cc-caret { transform:rotate(180deg); }

/* face (hub mode): a pill filled with the HEADER'S OWN INK, so it is the
   opposite of whatever it sits on: white on a navy header, navy on a light
   one. The outline pill it replaces was navy on navy and white on white
   (Andjroo, phone review 2026-11-11). The fill is currentColor, which needs no
   detection; only the ink ON the pill does, and syncInk() sets data-ink for it. */
.nq-cc-face { display:inline-flex; align-items:center; gap:8px; height:40px; padding:0 14px;
  border:none; border-radius:999px;
  background:currentColor; color:inherit; font:inherit; font-size:14px; font-weight:700; line-height:1; cursor:pointer;
  transition:opacity .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-face > * { color:var(--nq-cc-pill-ink, #fff); }
.nq-cc[data-ink="light"] .nq-cc-face > * { color:var(--nq-cc-pill-ink, var(--nimiq-blue, #1f2348)); }
.nq-cc-face:hover { opacity:.88; }
.nq-cc-face:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:3px; }
/* 8px left: the identicon needs air off the pill edge (Andjroo, phone review) */
.nq-cc[data-connected] .nq-cc-face { padding:4px 12px 4px 8px; font-size:13px; }
.nq-cc:not([data-connected]) .nq-cc-face { padding:0 18px; }
.nq-cc-face-icon { width:28px; height:28px; flex:none; border-radius:50%; overflow:hidden; display:inline-flex; }
.nq-cc-face-icon > * { width:100%; height:100%; display:block; }
/* On a NAVY pill (a light header) an identicon whose own background is navy
   disappears into it. So the identicon sits on a hexagon of the pill's ink,
   3px larger all round: the identicon's own shape, never a disc (Andjroo,
   2026-11-11). The mask is the same hexagon path the placeholder draws. A
   white pill needs none of this, every identicon colour reads on white. */
.nq-cc[data-ink="dark"] .nq-cc-face-icon { position:relative; overflow:visible; border-radius:0; }
.nq-cc[data-ink="dark"] .nq-cc-face-icon::before { content:""; position:absolute; inset:-3px;
  background:var(--nq-cc-pill-ink, #fff);
  -webkit-mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 -4 64 64'%3E%3Cpath d='M62.3 25.4L49.2 2.6A5.3 5.3 0 0 0 44.6 0H18.4c-1.9 0-3.6 1-4.6 2.6L.7 25.4c-1 1.6-1 3.6 0 5.2l13.1 22.8c1 1.6 2.7 2.6 4.6 2.6h26.2c1.9 0 3.6-1 4.6-2.6l13-22.8c1-1.6 1-3.6.1-5.2z'/%3E%3C/svg%3E") center/100% 100% no-repeat;
  mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 -4 64 64'%3E%3Cpath d='M62.3 25.4L49.2 2.6A5.3 5.3 0 0 0 44.6 0H18.4c-1.9 0-3.6 1-4.6 2.6L.7 25.4c-1 1.6-1 3.6 0 5.2l13.1 22.8c1 1.6 2.7 2.6 4.6 2.6h26.2c1.9 0 3.6-1 4.6-2.6l13-22.8c1-1.6 1-3.6.1-5.2z'/%3E%3C/svg%3E") center/100% 100% no-repeat; }
.nq-cc[data-ink="dark"] .nq-cc-face-icon > * { position:relative; }
.nq-cc[data-ink="dark"][data-connected] .nq-cc-face { padding-left:11px; }
.nq-cc-face-label { white-space:nowrap; }
/* Mono is for an ADDRESS. A name is set in the control's own face, as the
   wallet sets every name. */
.nq-cc-face-label[data-address] { font-family:'Fira Mono',ui-monospace,monospace; letter-spacing:.02em; }

/* face (mini-app mode): flag only, the wallet is ambient */
.nq-cc-face-flag { display:none; align-items:center; gap:7px; height:38px; padding:0 10px;
  border:none; border-radius:8px; background:none; cursor:pointer; color:inherit;
  transition:background .2s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-face-flag:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
.nq-cc-face-flag:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:2px; }
.nq-cc[data-mode="miniapp"] .nq-cc-face { display:none; }
.nq-cc[data-mode="miniapp"] .nq-cc-face-flag { display:inline-flex; }

/* face (language-only): a SURFACE pill holding the flag.
   Chrome-less is a mini-app statement: inside Nimiq Pay the host wallet is the
   context, so the control recedes. A wallet-less page (the kid app, the portal
   chooser) is not that: the language control is the header's only affordance and
   has to read as a control, exactly like the langpill it replaced and like the
   pill sitting on every wallet page. Both share data-mode="miniapp" for the
   MENU gating; only the face differs, so it keys off data-face.

   It reads as a control through ELEVATION, not an outline (Andjroo, 2026-08-03:
   "remove the gray line ... around the actual white of the pill"). It used to
   carry "border:1px solid currentColor 22%", which this same file already argues
   against thirty lines down: "inputs: inset box-shadow border, never border
   (rule 1)". Nimiq separates with a hairline, whitespace, or a separate surface,
   and a raised white pill is the third.

   The surface and the FOREGROUND ship together. This pill is color:inherit
   and its caret is drawn in currentColor, so on a dark header the old
   borderless-transparent pill inherited a light caret. Painting it white without
   also pinning the text colour would hide the caret on exactly those pages. Both
   are themeable, so a host that wants a dark pill sets the pair. */
.nq-cc[data-face="lang"] .nq-cc-face-flag { height:40px; padding:0 12px;
  border:none; border-radius:999px;
  background:var(--nq-cc-face-bg, #fff);
  color:var(--nq-cc-face-fg, var(--nimiq-blue, #1f2348));
  box-shadow:var(--nq-cc-face-shadow,
    0 2px 2.5px rgba(31,35,72,.02), 0 7px 8.5px rgba(31,35,72,.04), 0 18px 38px rgba(31,35,72,.07));
  transition:box-shadow .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)), background-color .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc[data-face="lang"] .nq-cc-face-flag:hover { background:var(--nq-cc-face-bg-hover, #fff);
  box-shadow:var(--nq-cc-face-shadow-hover,
    0 3px 3.5px rgba(31,35,72,.03), 0 9px 12px rgba(31,35,72,.06), 0 22px 46px rgba(31,35,72,.10)); }
.nq-cc[data-face="lang"] .nq-cc-face-flag:focus-visible { outline-offset:3px; }

/* menu */
/* stays a compact card hanging off the corner on EVERY viewport (Andjroo,
   mobile review 7/23: full-width phone sheet rejected, "it should just come
   out of the corner"); max-width only guards sub-300px screens */
/* The menu SCROLLS now. At the wallet's type scale the receive sheet is ~550px
   tall instead of 379px, and a dropdown hanging off a header has nowhere to put
   that on a short window: it used to run off the bottom with nothing to reach
   it with. dvh first, vh as the fallback, because on mobile Safari vh is the
   LARGE viewport and overshoots the visible area by the toolbar's height. */
.nq-cc-menu { position:absolute; top:calc(100% + 8px); right:var(--nq-cc-menu-shift, 0px); z-index:60; width:272px;
  max-width:calc(100vw - 24px); padding:6px;
  max-height:calc(100vh - 96px); max-height:calc(100dvh - 96px);
  overflow-y:auto; overscroll-behavior:contain;
  background:var(--nq-cc-menu-bg, #fff); border:var(--nq-cc-menu-border, none); border-radius:10px;
  /* 20px blur, not 28: Android Chrome 133 painted the 28px-blur menu inside the sticky
     header with a second icon strip and a see-through middle (MetaMask WebView too). */
  box-shadow:var(--nq-cc-menu-shadow, 0 4px 20px rgba(0,0,0,.16));
  color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); text-align:left; }
.nq-cc-menu[hidden] { display:none; }
.nq-cc-divider { height:1px; margin:6px 4px; background:var(--nq-cc-menu-line, rgba(31,35,72,.08)); }
.nq-cc-divider[hidden] { display:none; }
.nq-cc-section { padding:6px 4px; position:relative; }

/* signed out: navy Connect (bottom-right radial) + the quiet onboard line */
.nq-cc-connect { position:relative; width:100%; height:36px; border:none; border-radius:500px;
  display:flex; align-items:center; justify-content:center; font-family:inherit; font-size:14px;
  font-weight:700; color:var(--nq-cc-connect-fg, #fff); cursor:pointer;
  background-color:var(--nq-cc-connect-bg, var(--nimiq-blue, #1f2348));
  background-image:var(--nq-cc-connect-image,
    radial-gradient(100% 100% at 100% 100%, #260133, var(--nimiq-blue, #1f2348))); }
.nq-cc-connect:hover { background-image:var(--nq-cc-connect-image-hover,
  radial-gradient(100% 100% at 100% 100%, #180021, #151833)); }
.nq-cc-connect:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:2px; }
.nq-cc-connect:disabled { opacity:.7; cursor:default; }
.nq-cc-onboard { width:100%; margin-top:2px; padding:10px 4px; border:none; background:none; cursor:pointer;
  font-family:inherit; font-size:13px; font-weight:600; color:var(--nq-cc-menu-muted, rgba(31,35,72,.6));
  border-radius:6px; transition:color .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-onboard:hover { color:var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); }
.nq-cc-onboard:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:2px; }

/* state gates: the driver stamps data-connected / data-mode / data-testnet */
.nq-cc[data-connected] .nq-cc-when-out { display:none; }
.nq-cc:not([data-connected]) .nq-cc-when-connected { display:none; }
.nq-cc[data-mode="miniapp"] .nq-cc-when-hub { display:none; }

/* mini wallet block */
.nq-cc-wallet { padding:10px 8px 8px; }
/* The account block is a three-row grid beside a large identicon (Andjroo,
   2026-11-11): the name and the fiat value share the first line, then
   "Available N NIM", then "Staked N NIM". Available and Staked are a labelled
   pair in the same unit, so what can be spent is never confused with the
   whole. The balance stack is display:contents so its three spans are grid
   items of this row. */
.nq-cc-account { display:grid; grid-template-columns:68px minmax(0,1fr) auto; column-gap:12px; row-gap:2px;
  align-items:baseline; }
.nq-cc-identicon { display:block; width:68px; height:68px; grid-column:1; grid-row:1 / span 3; align-self:center; }
.nq-cc-account > .nq-cc-name { grid-column:2; grid-row:1; justify-self:start; max-width:100%;
  margin-bottom:8px; }
.nq-cc-identicon > * { width:100%; height:100%; display:block; }
.nq-cc-name { font-size:14px; font-weight:600; min-width:0; overflow:hidden; text-overflow:ellipsis;
  white-space:nowrap; border:none; background:none; font-family:inherit; color:inherit; text-align:left;
  padding:9px 6px; margin:-6px 0 -6px -6px; border-radius:6px;
  transition:background .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
button.nq-cc-name { cursor:pointer; }
button.nq-cc-name:hover { background:var(--nq-cc-menu-hover, rgba(31,35,72,.06)); }
button.nq-cc-name:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:-2px; }
.nq-cc-name-input { width:100%; min-width:0; border:none; border-radius:6px; padding:2px 4px;
  font-family:inherit; font-size:14px; font-weight:600;
  color:var(--nq-cc-input-fg, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)));
  background:var(--nq-cc-input-bg, var(--nq-cc-card-bg, #fff));
  box-shadow:inset 0 0 0 2px color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 10%, transparent); }
.nq-cc-name-input:focus { outline:none;
  box-shadow:inset 0 0 0 2px var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); }
.nq-cc-balance { display:contents; }
.nq-cc-balance[hidden] { display:none; }
.nq-cc-balance-fiat { grid-column:3; grid-row:1; justify-self:end; font-size:14px; font-weight:700;
  color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); }
.nq-cc-balance-avail { grid-column:2 / 4; grid-row:2; }
/* Both lines: the LABEL gives way, the money never does. A long figure in a
   long-worded locale used to push out of its cell, or lose digits to the
   ellipsis. The figure cannot shrink; the label shrinks and ellipsizes. */
.nq-cc-balance-avail, .nq-cc-balance-staked { display:flex; justify-content:flex-end; align-items:baseline; gap:4px;
  min-width:0; max-width:100%; justify-self:stretch; }
.nq-cc-balance-avail > .nq-cc-balance-label, .nq-cc-balance-staked > .nq-cc-balance-label {
  flex:0 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; }
.nq-cc-balance-avail > .nq-cc-balance-nim, .nq-cc-balance-staked > b { flex:none; white-space:nowrap; }
.nq-cc-balance-nim { font-size:12px; font-weight:700; white-space:nowrap;
  color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); }
/* A multi-asset host: the one figure is the fiat total, so it takes the
   headline place beside the name. */
.nq-cc-account[data-total] { align-items:center; }
.nq-cc-account[data-total] .nq-cc-identicon { grid-row:1; }
.nq-cc-account[data-total] > .nq-cc-name { margin-bottom:-6px; }
.nq-cc-account[data-total] .nq-cc-balance-avail { grid-column:3; grid-row:1; justify-self:end; }
.nq-cc-account[data-total] .nq-cc-balance-nim { font-size:14px; }
/* The figure is SPENDABLE and says so; stake is a quieter line under it and is
   never summed in. */
.nq-cc-balance-label { font-size:12px; font-weight:600; white-space:nowrap;
  color:var(--nq-cc-menu-muted, rgba(31,35,72,.5)); }
.nq-cc-balance-staked { grid-column:2 / 4; grid-row:3; font-size:12px; font-weight:600; }
.nq-cc-balance-staked[hidden], .nq-cc-balance-avail[hidden] { display:none; }
.nq-cc-balance-staked b { font-weight:700; color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); }
.nq-cc-balance-label[hidden], .nq-cc-balance-staked[hidden], .nq-cc-balance-fiat[hidden] { display:none; }

/* action bar = the wallet's MobileActionBar verbatim: Receive quiet LEFT ↓,
   Send light-blue RIGHT ↑, bare scan glyph at .4 opacity */
.nq-cc-actions { display:flex; align-items:center; gap:6px; margin-top:8px; position:relative; }
.nq-cc-receive { flex:1; display:inline-flex; align-items:center; justify-content:center; gap:7px; height:32px;
  border:none; border-radius:500px; background:var(--nq-cc-menu-hover, rgba(31,35,72,.07)); font-family:inherit;
  font-size:13px; font-weight:700; color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); cursor:pointer;
  transition:background .2s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-receive:hover, .nq-cc-receive:focus-visible {
  background:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 12%, transparent); }
.nq-cc-receive:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:2px; }
.nq-cc-send { flex:1; display:inline-flex; align-items:center; justify-content:center; gap:7px; height:32px;
  border:none; border-radius:500px; cursor:pointer; font-family:inherit; font-size:13px; font-weight:700;
  color:var(--nq-cc-send-fg, #fff); background-color:var(--nq-cc-send-bg, var(--nimiq-light-blue, #0582ca));
  background-image:var(--nq-cc-send-image,
    radial-gradient(100% 100% at 100% 100%, #265dd7, var(--nimiq-light-blue, #0582ca))); }
.nq-cc-send:hover { background-image:var(--nq-cc-send-image-hover,
  radial-gradient(100% 100% at 100% 100%, #1f4fbc, #0473b3)); }
.nq-cc-send:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:3px; }
.nq-cc-arrow-up { transform:rotate(-90deg); width:11px; height:8px; }
.nq-cc-arrow-down { transform:rotate(90deg); width:11px; height:8px; }
.nq-cc-scan { flex:none; padding:4px; border:none; background:none; cursor:pointer; color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348));
  opacity:.4; border-radius:6px; transition:opacity .2s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-scan:hover, .nq-cc-scan:focus-visible { opacity:.7; }
.nq-cc-scan:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:1px; }
.nq-cc-scan-glyph { display:block; width:24px; height:24px; }

/* receive view: the address lives BEHIND Receive, like the wallet */
.nq-cc-view-receive { display:none; }
.nq-cc.nq-cc-show-receive .nq-cc-view-main { display:none; }
.nq-cc.nq-cc-show-receive .nq-cc-view-receive { display:block; }

/* send view: the mini-wallet send: recipient + amount here, the user's own
   wallet only appears for the approval (Hub checkout / Nimiq Pay confirm) */
/* TWO sheets, because the wallet has two and the split is what makes each of
   ours a mini version of one of theirs rather than a mash of both.
   "Send Transaction" takes the recipient. "Set Amount" takes the amount, and
   by then the recipient is SETTLED, which is what lets it show both parties as
   faces the way the wallet's Set Amount does.
   This was written off as a width constraint for four versions. It is not
   width: it is steps, and the QR and request sheets already proved the menu
   stacks sub-views fine. */
.nq-cc-view-sendto { display:none; }
.nq-cc.nq-cc-show-sendto .nq-cc-view-main { display:none; }
.nq-cc.nq-cc-show-sendto .nq-cc-view-sendto { display:block; }
.nq-cc-view-send { display:none; }
.nq-cc.nq-cc-show-send .nq-cc-view-main { display:none; }
.nq-cc.nq-cc-show-send .nq-cc-view-sendto { display:none; }
.nq-cc.nq-cc-show-send .nq-cc-view-send { display:block; }
.nq-cc-sendto-body { display:flex; flex-direction:column; align-items:center;
  padding:16px 8px 10px; }
/* The wallet's contacts BAND: the book on the left, a hairline, then the saved
   recipients as faces. Text chips were the wrong shape entirely, and the shape
   is the thing being recognised: a row of faces reads as people, a row of grey
   pills reads as filter tags. */
.nq-cc-contacts-band { display:flex; align-items:flex-start; justify-content:center;
  gap:12px; width:100%; margin-top:14px; }
.nq-cc-contacts-band[hidden] { display:none; }
.nq-cc-book { display:flex; flex-direction:column; align-items:center; gap:6px;
  flex:none; color:var(--nq-cc-menu-muted, rgba(31,35,72,.45)); }
.nq-cc-book-glyph { display:block; width:38px; height:46px; }
.nq-cc-book-label { font-size:11px; font-weight:600; }
/* A fixed height, not align-self:stretch: the rule runs past the name bars on
   the wallet's sheet, and stretch would end it at whichever column happens to
   be tallest. */
.nq-cc-contacts-rule { flex:none; width:1px; height:74px; margin-top:2px;
  background:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 12%, transparent); }
.nq-cc-contacts { display:flex; flex-wrap:nowrap; justify-content:flex-start; gap:10px; }
.nq-cc-contacts[hidden] { display:none; }
/* A face and a name, which is what a saved recipient IS. */
.nq-cc-contact { display:flex; flex-direction:column; align-items:center; gap:5px;
  width:54px; padding:0; border:none; background:none; font-family:inherit; cursor:pointer; }
.nq-cc-contact-icon { display:block; width:40px; height:40px; }
.nq-cc-contact-icon > * { display:block; width:100%; height:100%; }
.nq-cc-contact-name { max-width:100%; font-size:10px; font-weight:600; text-align:center;
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
  color:var(--nq-cc-menu-muted, rgba(31,35,72,.6)); }
.nq-cc-contact:hover .nq-cc-contact-name { color:var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); }
.nq-cc-contact:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:2px;
  border-radius:6px; }
/* An EMPTY seat, which is what the wallet shows before you have paid anyone: a
   faint hexagon over a short grey bar where the name will go. The band keeps
   its shape with nobody in it, so a fresh account sees the same frame as a
   busy one instead of a field floating alone in an empty card. */
.nq-cc-contact-slot { display:flex; flex-direction:column; align-items:center; gap:9px;
  width:54px; pointer-events:none; }
.nq-cc-contact-slot .nq-cc-contact-icon { opacity:.45;
  color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); }
.nq-cc-contact-bar { display:block; width:38px; height:5px; border-radius:3px;
  background:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 9%, transparent); }
/* A short GREY uppercase section label, which is the one uppercase nimiq-ui
   allows (rule 17) and exactly what the wallet ships here. */
.nq-cc-eyebrow { margin:46px 0 0; font-size:11px; font-weight:700; text-transform:uppercase;
  letter-spacing:.08em; text-align:center; color:var(--nq-cc-menu-muted, rgba(31,35,72,.45)); }
/* The wallet's escape hatch: what to do when you have no address to send to. */
.nq-cc-sendto-foot { position:relative; display:flex; flex-direction:column;
  align-items:center; gap:8px; width:100%; margin-top:40px; padding-inline:42px;
  box-sizing:border-box; }
.nq-cc-sendto-foot[hidden] { display:none; }
.nq-cc-unavailable { margin:0; font-size:12px; font-weight:600;
  color:var(--nq-cc-menu-muted, rgba(31,35,72,.5)); }
.nq-cc-sendto-foot .nq-cc-scan-open { position:absolute; right:0; bottom:2px;
  display:inline-flex; align-items:center; justify-content:center;
  width:38px; height:38px; padding:0; border:none; border-radius:8px; background:none;
  color:var(--nq-cc-menu-muted, rgba(31,35,72,.6)); cursor:pointer; }
.nq-cc-sendto-foot .nq-cc-scan-open:hover { background:var(--nq-cc-menu-hover, rgba(31,35,72,.06)); }
.nq-cc-sendto-foot .nq-cc-scan-open:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca));
  outline-offset:-2px; }
.nq-cc-sendto-foot .nq-cc-scan-glyph { display:block; width:22px; height:22px; }
/* Both parties, faces first, with the wallet's hairline dash between them.
   Sender on the left, recipient on the right, which is the direction the money
   goes and the same order the wallet uses. */
/* v0.33, measured as shares of each sheet: the wallet's faces are 18.5% of
   its width with centres at 20.4% and 79.4%. The outer columns are 34.2% of the
   244px body, which with the 14px of menu and body padding puts the centres at
   55.8px and 216.2px of the 272px card, the same two shares. */
.nq-cc-parties { display:grid; grid-template-columns:34.2% 1fr 34.2%; align-items:start;
  width:100%; margin:0; }
.nq-cc-party { display:flex; flex-direction:column; align-items:center; gap:7px; min-width:0; }
.nq-cc-party-icon { display:block; width:50px; height:50px; }
.nq-cc-party-icon > * { display:block; width:100%; height:100%; }
/* Navy and regular, the wallet's name, not a grey bold caption. The column the
   wallet clips a name to is 24.2% of its sheet (66px here), and a name or an
   address that runs past it FADES rather than ending in an ellipsis: an
   ellipsis says "the rest is unimportant", which of an address is the wrong
   message. The fade only goes on when the text really overflows (nq-cc-fade,
   set after layout), so a short name keeps every letter at full ink. */
.nq-cc-party-name { max-width:66px; font-size:12px; font-weight:400; line-height:1.3; text-align:center;
  overflow:hidden; white-space:nowrap;
  color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); }
.nq-cc-party-name.nq-cc-fade { text-align:left;
  -webkit-mask-image:linear-gradient(90deg, black 70%, transparent);
  mask-image:linear-gradient(90deg, black 70%, transparent); }
.nq-cc-party-name.nq-cc-mono { font-family:'Fira Mono',ui-monospace,monospace; font-size:12px; }
/* A faint short hairline that fades toward the recipient: 3.8% of the wallet's
   sheet, a tenth of navy at its strong end. It was an 18% rule twice as long,
   which read as a minus sign between two faces. */
.nq-cc-party-dash { align-self:start; justify-self:center; width:14px; height:1px; margin-top:25px;
  background:linear-gradient(90deg,
    color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 12%, transparent), transparent); }

/* The QR gets its own sheet, the way the wallet's "NIM Address" does. It sits
   UNDER receive rather than beside it: receive is what the corner opens, and
   the code is one tap further in, for the moment somebody is actually pointing
   a camera at it. It hides the receive view as well as the main one. */
.nq-cc-view-qr { display:none; }
.nq-cc.nq-cc-show-qr .nq-cc-view-main { display:none; }
.nq-cc.nq-cc-show-qr .nq-cc-view-receive { display:none; }
.nq-cc.nq-cc-show-qr .nq-cc-view-qr { display:block; }

/* The request-link sheet, one level under receive like the QR sheet. */
.nq-cc-view-request { display:none; }
.nq-cc.nq-cc-show-request .nq-cc-view-main { display:none; }
.nq-cc.nq-cc-show-request .nq-cc-view-receive { display:none; }
.nq-cc.nq-cc-show-request .nq-cc-view-request { display:block; }
.nq-cc-request-body { display:flex; flex-direction:column; gap:10px; padding:16px 8px 8px; }
/* The link itself, shown rather than merely copied: people paste these into a
   chat and a link you cannot see before you send it is a link you have to
   trust. Wraps, because an address is 36 characters and this is 272px. */
.nq-cc-request-link { margin:2px 0 0; padding:9px 10px; border-radius:6px;
  background:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 4%, transparent);
  font-family:'Fira Mono',ui-monospace,monospace; font-size:11px; line-height:1.45;
  overflow-wrap:anywhere; color:var(--nq-cc-menu-muted, rgba(31,35,72,.6)); }
.nq-cc-request-hint { margin:0; font-size:12px; font-weight:600;
  color:var(--nq-cc-menu-muted, rgba(31,35,72,.45)); }
.nq-cc-qr-body { display:flex; flex-direction:column; align-items:center; padding:12px 8px 8px; }
/* One line, middle elided, which is the wallet's own treatment on this sheet.
   Repeating the 3x3 grid here would say the two sheets are the same thing at
   two sizes; the grid is the sheet you came from. */
.nq-cc-qr-line { margin:22px 0 0; font-family:'Fira Mono',ui-monospace,monospace; font-size:13px;
  letter-spacing:.02em; text-align:center; white-space:nowrap;
  color:var(--nq-cc-menu-muted, rgba(31,35,72,.5)); }
.nq-cc-qr-scan { margin:51px 4px 2px; text-align:center; font-size:13px; font-weight:600;
  line-height:1.35; color:var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); }
/* The identicon hero. 120px, not the wallet's ~150: the same share of a 272px
   card that theirs is of a 390px one. */
.nq-cc-receive-hero { display:block; width:100px; height:100px; margin:34px 0 0; }
.nq-cc-receive-hero > * { display:block; width:100%; height:100%; }
.nq-cc-receive-hero[hidden] { display:none; }
/* The pill CENTRES and the glyph rides the right corner, which is the wallet's
   arrangement. space-between pushed the pill to the left edge and spread the
   footer to 80.7% of the card against the wallet's 58.6%. */
.nq-cc-receive-foot { position:relative; display:flex; align-items:center;
  justify-content:center; width:100%; margin-top:30px;
  padding-inline:42px; box-sizing:border-box; }
.nq-cc-receive-foot .nq-cc-qr-open { position:absolute; right:0; top:50%;
  transform:translateY(-50%); }
/* The glyph's width is reserved on BOTH sides, so the pill's centre is the
   card's centre and the two can never collide at 272px. */
.nq-cc-receive-foot .nq-cc-request-open { max-width:100%; padding:0 12px;
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.nq-cc-receive-foot[hidden] { display:none; }
.nq-cc-qr-open { display:inline-flex; align-items:center; justify-content:center;
  width:38px; height:38px; padding:0; border:none; border-radius:8px; background:none;
  color:var(--nq-cc-menu-muted, rgba(31,35,72,.6)); cursor:pointer;
  transition:background .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-qr-open:hover { background:var(--nq-cc-menu-hover, rgba(31,35,72,.06)); }
.nq-cc-qr-open:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:-2px; }
.nq-cc-qr-glyph { display:block; width:22px; height:22px; }
/* The wallet's secondary pill: a grey capsule, never a coloured one. The one
   coloured button in this menu is Send, and a second would make neither read
   as the primary.
   v0.33, by share: the wallet's pill is 35% of its sheet wide and 6.9% tall,
   which here would be 95px by 19px and 10px type. It stops at the 12px type
   floor and a 28px target instead, which lands near 42% by 10%, down from
   55% by 14%. */
.nq-cc-request-open { min-height:28px; padding:0 11px; border:none; border-radius:500px;
  font-family:inherit; font-size:12px; font-weight:700; cursor:pointer;
  color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348));
  background:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 6%, transparent);
  transition:background .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-request-open:hover {
  background:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 11%, transparent); }
.nq-cc-request-open:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:2px; }
.nq-cc-send-body { display:flex; flex-direction:column; gap:10px; padding:16px 8px 8px; }
/* display is DECLARED, not inherited from the host. A page with a global
   label{display:flex} (the playground had exactly that, for its own control
   rows) turns this into a flex container, and then text-align does nothing
   because flex packs its children to the start instead. The component cannot
   assume anything about a bare element selector on the page it is dropped
   into. */
.nq-cc-field-label { display:block; font-size:13px; font-weight:600;
  color:var(--nq-cc-menu-muted, rgba(31,35,72,.5)); }
/* The identicon sits LEFT and the label centres on the card, independently.
   Same three-column grid as the view header above it, and for the same reason:
   the label lines up with the title and the block grid, all three centred on
   the menu, while the face keeps the left edge an avatar belongs on. Centring
   the PAIR instead put the label off-centre by half an identicon, which is the
   version Andrew rejected.

   The third column is the identicon's width again, so the label's centre is
   the card's centre rather than whatever is left beside the face. The slot
   holds its width whether or not a face is in it, so nothing shifts at the
   moment the address becomes valid. Amount stays left over its full-width
   input, which has nothing to centre against. */
.nq-cc-field-head { display:grid; grid-template-columns:36px 1fr 36px;
  align-items:center; min-height:36px; }
.nq-cc-field-head .nq-cc-field-label { grid-column:2; text-align:center; }
.nq-cc-recipient-icon { display:block; width:36px; height:36px; flex:none; }
.nq-cc-recipient-icon > * { display:block; width:100%; height:100%; }

/* Recipient: nine four-char blocks in a 3x3 grid, the wallet's send-modal field
   scaled to this menu. One textarea holding a 14-character line per row
   ("XXXX XXXX XXXX"), so the blocks sit at fixed FRACTIONS of the line in any
   monospace font. Everything below is in ch for that reason: a px or rem
   geometry drifts the moment Fira Mono is missing and the fallback's advance
   differs, which is the documented cause of address grids looking wonky.

   Inset box-shadow for the border, never border (rule 1). */
.nq-cc-addr-field { position:relative; border-radius:8px; padding:7px 0;
  /* The block gap, ONE declaration read by the text and by the tick rules.
     EXTRA space on top of the one space between blocks. v0.33 measured the
     wallet's field: a plain "XXXX XXXX XXXX" line, one space between blocks,
     a 15px advance on a 390px sheet. By share that is 17px Fira Mono with no
     extra gap in a field 58.5% of the card (159px), where the old 4ch gap at
     14px needed 204px (75%). Bigger type in a narrower field. */
  --nq-cc-addr-gap:0ch;
  width:100%; max-width:159px; margin-inline:auto; box-sizing:border-box;
  background:var(--nq-cc-input-bg, var(--nq-cc-card-bg, #fff));
  box-shadow:inset 0 0 0 2px color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 12%, transparent);
  transition:box-shadow .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-addr-field:focus-within { box-shadow:inset 0 0 0 2px var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); }
/* A formatted line is 14 characters plus two block gaps. The gap is
   WORD-SPACING rather than a bigger font or letter-spacing, because the
   reference is tight four-character blocks separated by air: widening the
   letters would space the characters inside a block too, and the four
   characters of a block read as one unit. */
.nq-cc-addr-input { display:block; margin:0 auto; padding:0; border:none;
  width:calc(14ch + 2 * var(--nq-cc-addr-gap));
  word-spacing:var(--nq-cc-addr-gap);
  outline:none; resize:none; overflow:hidden; background:transparent;
  font-family:'Fira Mono',ui-monospace,monospace; font-size:17px; line-height:28px;
  /* LEFT, not centred. A full address fills the field exactly, so this only
     moves a partial one and the placeholder, and those are the two states that
     were wrong: the wallet's "NQ" sits at the start of the first cell and ours
     floated in the middle of the box. */
  text-transform:uppercase; text-align:left;
  color:var(--nq-cc-input-fg, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348))); }
.nq-cc-addr-input::placeholder { opacity:.32; }
/* The separators, drawn on ONE element behind the text so the textarea keeps a
   single caret and a single selection.

   The column rules sit in the two gaps between blocks, at characters 4.5 and
   9.5 of the 14-character line, which is 2.5ch either side of centre. This
   element must carry the same font as the textarea, or its ch unit is Mulish's
   and the rules land in the middle of the text.
   NOTE: this block is a JS template literal, so it must never contain a
   backtick. Writing ch in code quotes here is what broke the build once. */
.nq-cc-addr-rules { position:absolute; inset:7px 0; pointer-events:none;
  font-family:'Fira Mono',ui-monospace,monospace; font-size:17px;
  --nq-cc-addr-rule:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 10%, transparent);
  /* Block 1 ends at char 4 and block 2 starts at char 5 plus the gap, so the
     gap centre is 2.5ch + half a gap either side of the line's centre. Derived
     rather than eyeballed, so changing the gap moves the rules with it. */
  --nq-cc-addr-rule-x:calc(2.5ch + var(--nq-cc-addr-gap) / 2);
  /* Six ticks, two columns by three rows, each one line tall and centred in
     its row. A full-height rule turns the field into a table with nine cells;
     the wallet's ticks read as separators inside one field, which is what it
     is. */
  --nq-cc-addr-tick:1px 16px;
  background:
    linear-gradient(var(--nq-cc-addr-rule), var(--nq-cc-addr-rule)) calc(50% - var(--nq-cc-addr-rule-x)) 16.667%/var(--nq-cc-addr-tick) no-repeat,
    linear-gradient(var(--nq-cc-addr-rule), var(--nq-cc-addr-rule)) calc(50% + var(--nq-cc-addr-rule-x)) 16.667%/var(--nq-cc-addr-tick) no-repeat,
    linear-gradient(var(--nq-cc-addr-rule), var(--nq-cc-addr-rule)) calc(50% - var(--nq-cc-addr-rule-x)) 50%/var(--nq-cc-addr-tick) no-repeat,
    linear-gradient(var(--nq-cc-addr-rule), var(--nq-cc-addr-rule)) calc(50% + var(--nq-cc-addr-rule-x)) 50%/var(--nq-cc-addr-tick) no-repeat,
    linear-gradient(var(--nq-cc-addr-rule), var(--nq-cc-addr-rule)) calc(50% - var(--nq-cc-addr-rule-x)) 83.333%/var(--nq-cc-addr-tick) no-repeat,
    linear-gradient(var(--nq-cc-addr-rule), var(--nq-cc-addr-rule)) calc(50% + var(--nq-cc-addr-rule-x)) 83.333%/var(--nq-cc-addr-tick) no-repeat,
    linear-gradient(var(--nq-cc-addr-rule), var(--nq-cc-addr-rule)) 50% 33.333%/calc(100% - 12px) 1px no-repeat,
    linear-gradient(var(--nq-cc-addr-rule), var(--nq-cc-addr-rule)) 50% 66.667%/calc(100% - 12px) 1px no-repeat; }
/* inputs: inset box-shadow border, never border (rule 1) */
.nq-cc-input { width:100%; border:none; border-radius:8px; padding:11px 12px; font-family:inherit; font-size:18px;
  font-size:14px; font-weight:600;
  color:var(--nq-cc-input-fg, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)));
  background:var(--nq-cc-input-bg, var(--nq-cc-card-bg, #fff));
  box-shadow:inset 0 0 0 2px color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 12%, transparent); }
.nq-cc-input:focus { outline:none; box-shadow:inset 0 0 0 2px var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); }
.nq-cc-input::placeholder { font-weight:600;
  color:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 30%, transparent); }
/* The amount is a small centred box with the ticker BESIDE it, which is the
   wallet's arrangement (its box is 30.4% of the sheet). A full-bleed input
   with the ticker inside it is what a settings form looks like. */
.nq-cc-amount-row { display:flex; align-items:center; justify-content:center; gap:8px; }
.nq-cc-amount-row .nq-cc-input { width:auto; max-width:112px; padding:9px 10px;
  text-align:center; }
.nq-cc-amount-suffix { flex:none; font-size:16px; font-weight:700; pointer-events:none;
  color:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 45%, transparent); }
/* The SEND amount is the wallet's AmountInput, by share (v0.33). Its "0" is
   12.1% of the sheet tall, so the numeral is light Mulish at 46px here (a 33px
   digit on a 272px card), in a thin box that HUGS the digits: 14.9% of the
   sheet wide at "0", 1.2em tall, a 1.5px hairline at a tenth of navy. The
   ticker is half the numeral, grey, on the same baseline, 0.28em off the box.
   Everything is in em so fitAmount() can shrink the whole row by setting one
   font-size when a long amount would not fit, and the box width is measured
   off a hidden copy of the text (nq-cc-amount-sizer) because an input does
   not size to its value. Light (300) needs the host to load that weight; a
   page that loads only 400 and up renders the nearest, which is 400. */
.nq-cc-amount-hero { position:relative; align-items:baseline; align-content:center; flex-wrap:wrap;
  gap:0 .23em; min-height:55px; margin-top:34px; font-size:46px; line-height:1; }
.nq-cc-amount-hero .nq-cc-input { flex:0 1 auto; width:1.4em; min-width:0; max-width:100%; height:1.2em;
  box-sizing:border-box; padding:0 .12em; border-radius:4px;
  font-size:1em; font-weight:300; line-height:1.2; letter-spacing:0; text-align:center;
  box-shadow:inset 0 0 0 1.5px color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 10%, transparent); }
.nq-cc-amount-hero .nq-cc-input:focus {
  box-shadow:inset 0 0 0 1.5px var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); }
.nq-cc-amount-hero .nq-cc-input::placeholder { font-weight:300;
  color:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 50%, transparent); }
.nq-cc-amount-hero .nq-cc-amount-suffix { font-size:.5em; font-weight:600;
  color:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 50%, transparent); }
.nq-cc-amount-sizer { position:absolute; left:0; top:0; visibility:hidden; pointer-events:none;
  white-space:pre; font-family:inherit; font-size:1em; font-weight:300; }
/* Centred, because the field it labels is centred. */
.nq-cc-send-body .nq-cc-field-label, .nq-cc-request-body .nq-cc-field-label { text-align:center; }
.nq-cc-request-hint { text-align:center; }
/* Underlined-by-nothing and bordered by nothing, which is how the wallet draws
   it: a plain centred line of text that happens to be typeable. A bordered box
   here would read as a second required field next to the amount. */
.nq-cc-message { width:100%; margin-top:4px; padding:6px 4px; border:none; background:none;
  font-family:inherit; font-size:13px; text-align:center; outline:none;
  color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); }
.nq-cc-message::placeholder { color:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 50%, transparent); }
.nq-cc-message:focus { box-shadow:inset 0 -1px 0 0 var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); }
/* Centred under the amount, in the slot where the wallet puts its fiat line
   (which this step does not show: the owner's call, 2026-11-11). */
.nq-cc-send-hint { margin:0; font-size:12px; font-weight:600; text-align:center;
  color:var(--nq-cc-menu-muted, rgba(31,35,72,.5)); }
.nq-cc-send-hint:empty { display:none; }
.nq-cc-send-body .nq-cc-amount-hero + .nq-cc-send-hint { margin-top:-2px; }
.nq-cc-send-body .nq-cc-message { margin-top:9px; }
.nq-cc-send-confirm, .nq-cc-request-copy { width:100%; height:52px; border:none; border-radius:500px; margin-top:4px;
  font-family:inherit; font-size:16px; font-weight:700; cursor:pointer;
  color:var(--nq-cc-send-fg, #fff); background-color:var(--nq-cc-send-bg, var(--nimiq-light-blue, #0582ca));
  background-image:var(--nq-cc-send-image,
    radial-gradient(100% 100% at 100% 100%, #265dd7, var(--nimiq-light-blue, #0582ca))); }
.nq-cc-send-confirm:hover:not(:disabled), .nq-cc-request-copy:hover { background-image:var(--nq-cc-send-image-hover,
  radial-gradient(100% 100% at 100% 100%, #1f4fbc, #0473b3)); }
.nq-cc-send-confirm:focus-visible, .nq-cc-request-copy:focus-visible {
  outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:3px; }
.nq-cc-send-confirm:disabled { opacity:.4; cursor:default; }
/* The send button by share (v0.33): 79.5% of the sheet wide, centred, its
   label the wallet's uppercase and letter-spaced SEND NIM. 88.5% of the 244px
   body is 216px, which is 79.5% of the card. 44px tall rather
   than the share's 39px, which is the touch-target floor. Disabled is the
   wallet's grey pill, a 7% navy wash with 35% ink, not the live gradient at
   40% opacity, which still read as a blue button that might work. */
.nq-cc-send-body .nq-cc-send-confirm { align-self:center; width:88.5%; height:44px; margin-top:22px;
  font-size:12px; letter-spacing:.1em; text-transform:uppercase; }
.nq-cc-send-body .nq-cc-send-confirm:disabled { opacity:1; background-image:none;
  background-color:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 7%, transparent);
  color:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 35%, transparent); }
.nq-cc-send-error { font-size:12px; font-weight:600; text-align:center;
  color:var(--nq-cc-danger, #d94432); }
.nq-cc-send-error:empty { display:none; }
.nq-cc-send-done { display:none; flex-direction:column; align-items:center; gap:6px;
  padding:16px 0 10px; color:var(--nq-cc-success, #13b59d); font-size:14px; font-weight:700; }
.nq-cc-send-done.nq-cc-unsure { color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); }
.nq-cc-view-send.nq-cc-sent .nq-cc-send-body { display:none; }
.nq-cc-view-send.nq-cc-sent .nq-cc-send-done { display:flex; }
.nq-cc-send-pending { max-width:240px; text-align:center; }
/* Sub-view header: back chevron left, the view's name CENTRED in the card.
   Three columns and not a flex row, so the title is centred on the menu rather
   than on whatever is left over beside the button. The third column is the
   chevron's width again, holding the symmetry. */
.nq-cc-view-head { display:grid; grid-template-columns:34px 1fr 34px; align-items:center;
  padding:2px 2px 0; }
/* PROPORTIONS, not absolute sizes. v0.23.0 matched the wallet's own px and
   made this worse: 24px address type is 6.2% of a 390px sheet and 8.8% of a
   272px card, so copying the number made our content RELATIVELY bigger than
   the wallet's, and the card read as cramped rather than small.
   Every size below is the wallet's share of its own sheet, measured off the
   real screenshots and applied to 272px. Scale is 272/390 = 0.697.
   v0.33: the title was still 19px, a 5.3% cap height against the wallet's
   4.4% on every sheet (Receive NIM, Send Transaction, Set Amount), so "Set
   Amount" spanned 39.2% of the card to the wallet's 31.7%. 16px matches. */
.nq-cc-view-title { grid-column:2; min-width:0; text-align:center; font-size:16px; font-weight:700;
  line-height:1.2; text-wrap:balance; color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); }
.nq-cc-view-sub { margin:2px 12px 0; text-align:center; font-size:12px; font-weight:600;
  line-height:1.35; color:var(--nq-cc-menu-muted, rgba(31,35,72,.5)); }
.nq-cc-back, .nq-cc-shut { grid-column:1; display:inline-flex; align-items:center; justify-content:center;
  width:34px; height:34px; padding:0; border:none; border-radius:50%; background:none;
  font-family:inherit; color:var(--nq-cc-menu-muted, rgba(31,35,72,.6)); cursor:pointer;
  transition:background .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-back:hover { background:var(--nq-cc-menu-hover, rgba(31,35,72,.06)); }
.nq-cc-back[hidden] { display:none; }
.nq-cc-back:focus-visible, .nq-cc-shut:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:-2px; }
/* The X is a FILLED DISC, which is what the wallet ships and what a bare
   stroke glyph on a white card was not: the disc is what makes it read as a
   button at all. 26px inside the 34px hit area, so the target stays a finger's
   worth while the mark stays small. The back chevron is deliberately NOT a
   disc, in the wallet either: one dismisses, one steps, and giving both the
   same weight says they are the same control. */
/* v0.33: the disc is the wallet's close.svg, sized to its share of the sheet
   (48 of 780 device px, 6.2%, so 17px here, down from 26px at 9.6%) and painted
   at the wallet's 20% navy, twice the old 10% that read as disabled. The cross
   is knocked out of the disc, so it is whatever the card is. The disc sits 5px
   above the title's centre line and 5px further out, where the wallet puts it. */
.nq-cc-shut { width:34px; height:34px; }
.nq-cc-shut-disc { display:inline-flex; align-items:center; justify-content:center;
  width:17px; height:17px; transform:translate(5px, -5px);
  color:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 20%, transparent);
  transition:color .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-shut:hover .nq-cc-shut-disc {
  color:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 32%, transparent); }
/* The back arrow at the wallet's 40% navy and 5.9% of the sheet wide. */
.nq-cc-back { color:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 40%, transparent); }
.nq-cc-back:hover { color:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 70%, transparent); }
.nq-cc-arrow-back { display:block; width:16px; height:12.5px; }
/* The X shares every pixel of the back button but its column, so it shares
   the rule too rather than restating it and drifting from it. */
.nq-cc-shut { grid-column:3; }
.nq-cc-cross { display:block; width:17px; height:17px; }
.nq-cc-receive-body { display:flex; flex-direction:column; align-items:center; padding:0 8px 8px; }
.nq-cc-qr { display:block; padding:10px; border-radius:8px;
  background:var(--nq-cc-qr-plate, #fff); }
.nq-cc-qr:empty { display:none; padding:0; }
.nq-cc-qr > * { display:block; width:164px; height:164px; }
.nq-cc-receive-hint { font-size:13px; font-weight:600; color:var(--nq-cc-menu-muted, rgba(31,35,72,.45)); margin:10px 0 2px; }

/* tap-to-copy address: upstream Copyable verbatim: light-blue tooltip, tinted
   field, and the blue HOLDS after copy until focus leaves */
.nq-cc-copy-wrap { position:relative; display:block; margin-top:28px; width:100%;
  text-align:center; }
.nq-cc-address { display:grid; grid-template-columns:repeat(var(--nq-cc-addr-cols, 3), 1fr); gap:10px 0; justify-items:center;
  width:100%; max-width:var(--nq-cc-addr-plate, 169px); margin-inline:auto; padding:14px 6px; border:none; border-radius:6px; cursor:pointer;
  background:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 4%, transparent);
  font-family:'Fira Mono',ui-monospace,monospace; font-size:16px; line-height:1.11;
  color:var(--nq-cc-menu-muted, rgba(31,35,72,.7));
  transition:background .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)), color .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-address:hover, .nq-cc-address:focus,
.nq-cc-copy-wrap.nq-cc-copied .nq-cc-address, .nq-cc-copy-wrap.nq-cc-copied-hold .nq-cc-address {
  background:color-mix(in srgb, var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)) 8%, transparent);
  color:var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); }
.nq-cc-address:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:2px; }
/* The wrong-chain guard. Orange because it is a WARNING: red would read as an
   error that already happened, and grey would read as fine print, which is
   exactly what this must not be.
   Colours are the nq registry status-alert warning triplet verbatim
   (colors-orange on colors-orange-400 with a colors-orange-500 ring), not an
   approximation of it. NOTE: this block is a JS template literal, so it must
   never contain a backtick. */
.nq-cc-net-warn { margin:8px 0 0; padding:8px 10px; border-radius:6px;
  background:var(--nq-cc-warn-bg, oklch(0.951 0.0221 74.1));
  outline:1.5px solid var(--nq-cc-warn-line, oklch(0.9396 0.0436 71.7)); outline-offset:-1.5px;
  color:var(--nq-cc-warning, oklch(0.7387 0.179 56.67));
  font-size:11.5px; font-weight:700; line-height:1.4; text-align:center; }
.nq-cc-net-warn[hidden] { display:none; }

/* Saved recipients: a wrapping row of quiet pills under the address field.
   Pills because every actionable thing in this menu is a pill, and quiet
   because they are a shortcut, not the primary way to fill the field.

   QUIET IS NOT SMALL. These shipped 47x23, and a 23px-tall control that fills
   in who gets paid is the one mis-tap in this menu that costs money. The pill
   now clears 36px on its shortest side, which is the floor nq lint enforces and
   the size the Connect button already was. The text stays 11.5px and the fill
   stays a wash: what grew is the target, not the voice. */
/* The v0.20 chip rules are GONE, not overridden. They were still supplying a
   grey pill background and 4px/12px of padding under the new face-and-name
   contact, which is where the "Mu..." came from: the padding left ~24px for a
   name in a 46px column. Two rules for one class is how that hides. */
.nq-cc-copy-tooltip { position:absolute; left:50%; bottom:calc(100% + 10px);
  transform:translateX(-50%) translateY(4px); padding:8px 12px; border-radius:4px;
  background-image:var(--nq-cc-send-image,
    radial-gradient(100% 100% at 100% 100%, #265dd7, var(--nimiq-light-blue, #0582ca)));
  color:var(--nq-cc-send-fg, #fff); font-size:13px;
  font-weight:600; line-height:1.1; white-space:nowrap; pointer-events:none; opacity:0; z-index:30;
  box-shadow:0 2px 2.5px rgba(31,35,72,.02), 0 7px 8.5px rgba(31,35,72,.04), 0 18px 38px rgba(31,35,72,.07);
  transition:opacity .3s var(--nimiq-ease, cubic-bezier(.25,0,0,1)), transform .3s var(--nimiq-ease, cubic-bezier(.25,0,0,1));
  transition-delay:.2s; }
.nq-cc-copy-tooltip::after { content:''; position:absolute; left:50%; top:calc(100% - 1px); width:14px; height:7px;
  margin-left:-7px; transform:scaleY(-1);
  background-image:var(--nq-cc-send-image,
    radial-gradient(100% 100% at 100% 100%, #265dd7, var(--nimiq-light-blue, #0582ca)));
  -webkit-mask-image:url('data:image/svg+xml,<svg viewBox="0 0 18 16" xmlns="http://www.w3.org/2000/svg"><path d="M9 7.12c-.47 0-.93.2-1.23.64L3.2 14.29A4 4 0 0 1 0 16h18a4 4 0 0 1-3.2-1.7l-4.57-6.54c-.3-.43-.76-.64-1.23-.64z" fill="white"/></svg>');
  mask-image:url('data:image/svg+xml,<svg viewBox="0 0 18 16" xmlns="http://www.w3.org/2000/svg"><path d="M9 7.12c-.47 0-.93.2-1.23.64L3.2 14.29A4 4 0 0 1 0 16h18a4 4 0 0 1-3.2-1.7l-4.57-6.54c-.3-.43-.76-.64-1.23-.64z" fill="white"/></svg>');
  -webkit-mask-size:100% 100%; mask-size:100% 100%; }
.nq-cc-copy-wrap.nq-cc-copied .nq-cc-copy-tooltip { opacity:1; transform:translateX(-50%) translateY(0); }

/* rows + accordion value rows */
.nq-cc-row { display:flex; align-items:center; gap:8px; position:relative; width:100%; padding:7px 10px;
  border:none; border-radius:6px; background:none; font-family:inherit; text-align:left; cursor:pointer;
  transition:background .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-row:hover { background:var(--nq-cc-menu-hover, rgba(31,35,72,.06)); }
.nq-cc-row:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:-2px; }
.nq-cc-label { font-size:13px; font-weight:600; color:var(--nq-cc-menu-muted, rgba(31,35,72,.6)); white-space:nowrap; }
.nq-cc-strong { font-size:14px; font-weight:600; color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); }
/* One icon column, one label column, across these rows and the EVM wallet rows
   (.nq-cc-evm-mark): a 28px slot whose left edge and label gap match theirs. The
   wallet rows sit in a .nq-cc-section, 4px further in, and keep a 12px gap; these
   rows sit straight in the menu with the row's 8px gap, so the slot carries 4px
   either side. Glyphs centre in the slot at their own size. */
.nq-cc-cashlink-slot { display:flex; align-items:center; justify-content:center; width:28px; height:24px;
  margin:0 4px; flex:none; color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); }
.nq-cc-cashlink-slot svg { display:block; width:24px; height:24px; }
/* The star is solid, so 16px of ink matches the 17px solid card. */
.nq-cc-rate .nq-cc-cashlink-slot svg { width:16px; height:16px; }
/* An outline needs a little more size than a solid glyph to look as big. */
.nq-cc-switch .nq-cc-cashlink-slot svg { width:20px; height:18.6px; }
/* An app's own row icon (menuRows) is drawn at the star's height. */
.nq-cc-app-row .nq-cc-cashlink-slot svg { width:20px; height:16px; }
.nq-cc-hexlogo { display:block; width:20px; height:18px; flex:none; }

/* icon strip: replaces the rows below the wallet sections */
.nq-cc-strip { display:flex; align-items:stretch; gap:2px; padding:4px 2px 2px; }
.nq-cc-cell { flex:1 1 0; min-width:0; min-height:48px; display:flex; flex-direction:column;
  align-items:center; justify-content:center; gap:4px; padding:6px 2px;
  border:none; border-radius:6px; background:none; font-family:inherit; cursor:pointer;
  color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348));
  transition:background .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-cell[hidden] { display:none; }
.nq-cc-cell:hover { background:var(--nq-cc-menu-hover, rgba(31,35,72,.06)); }
.nq-cc-cell:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:-2px; }
.nq-cc-cell-icon { display:flex; align-items:center; justify-content:center; height:24px; flex:none; }
.nq-cc-cell-icon svg { display:block; width:18px; height:18px; }
.nq-cc-cell-lang .nq-cc-cell-icon svg { width:24px; height:21.6px; }
.nq-cc-cell-dark .nq-cc-cell-icon svg.nq-cc-sun { width:21px; height:21px; }
.nq-cc-cell-report .nq-cc-cell-icon svg { width:18.9px; height:17.5px; }
.nq-cc-cell-more .nq-cc-cell-icon svg { width:19.5px; height:18px; }
.nq-cc-cell-label { max-width:100%; font-size:11.5px; font-weight:600; line-height:1.45;
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }

/* language and more sub-views */
.nq-cc-view-lang, .nq-cc-view-more { display:none; }
.nq-cc.nq-cc-show-lang .nq-cc-view-main,
.nq-cc.nq-cc-show-more .nq-cc-view-main { display:none; }
.nq-cc.nq-cc-show-lang .nq-cc-view-lang { display:block; }
.nq-cc.nq-cc-show-more .nq-cc-view-more { display:block; }
.nq-cc .nq-cc-view-lang .nq-cc-grid { max-height:336px; }
.nq-cc-acc { display:flex; align-items:center; justify-content:space-between; gap:8px; width:100%;
  padding:7px 10px; border:none; border-radius:6px; background:none; font-family:inherit; text-align:left;
  cursor:pointer; transition:background .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-acc:hover { background:var(--nq-cc-menu-hover, rgba(31,35,72,.06)); }
.nq-cc-acc:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:-2px; }
.nq-cc-acc-value { display:inline-flex; align-items:center; gap:7px; margin-left:auto; }
.nq-cc-acc[aria-expanded="true"] .nq-cc-caret { transform:rotate(180deg); }
.nq-cc-acc-body { display:none; }
.nq-cc-acc-body.nq-cc-open { display:block; }

/* flag-hex card grids on the faint well; ALWAYS-VISIBLE slim gutter slider.
   TRAP: standard scrollbar-width/scrollbar-color make Chrome 121+ ignore
   ::-webkit-scrollbar, they live in the Firefox-only @supports block. */
.nq-cc-grid-wrap { position:relative; margin-top:6px; }
/* Scroll affordance. The grid has a styled scrollbar, but macOS and iOS hide
   overlay scrollbars until you actually scroll, so a list of 40 currencies
   looks like a list of 12. A fade on the bottom edge says "there is more"
   without adding chrome; it is removed once you reach the end, so a fully
   visible grid never wears one. */
.nq-cc-grid-wrap::after { content:''; position:absolute; left:0; right:0; bottom:0; height:34px;
  pointer-events:none; opacity:1; transition:opacity .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1));
  /* plain transparent, not rgba(255,255,255,0): gradients interpolate in
     PREMULTIPLIED alpha, so the old white-with-zero-alpha stop was a workaround
     for a browser bug that is gone, and it made the fade travel through white
     on any surface that is not. */
  background:linear-gradient(to bottom, transparent, var(--nq-cc-menu-bg, #fff));
  border-radius:0 0 6px 6px; }
/* A chevron sitting IN the fade. The fade alone was not read as an affordance
   (Andrew, twice), and on iOS there is nothing else to read: WebKit ignores
   ::-webkit-scrollbar there, so an overlay scrollbar never appears until a
   finger is already moving. A downward chevron is the one mark people already
   associate with "more below". It rides the same on/off state as the fade. */
.nq-cc-grid-more { position:absolute; left:50%; bottom:5px; transform:translateX(-50%);
  display:flex; align-items:center; justify-content:center; width:22px; height:22px;
  border-radius:50%; background:var(--nq-cc-menu-bg, #fff); pointer-events:none;
  box-shadow:0 1px 4px color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 18%, transparent); opacity:1;
  transition:opacity .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-grid-more svg { width:11px; height:11px; color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); opacity:.75; }
.nq-cc-grid-wrap[data-at-end]::after, .nq-cc-grid-wrap[data-no-scroll]::after,
.nq-cc-grid-wrap[data-at-end] .nq-cc-grid-more,
.nq-cc-grid-wrap[data-no-scroll] .nq-cc-grid-more { opacity:0; }
/* A real track on pointer devices. iOS ignores this entirely, which is why the
   chevron above is the primary signal rather than the fallback. */
.nq-cc-grid { scrollbar-width:thin;
  scrollbar-color:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 28%, transparent) transparent; }
.nq-cc-grid { display:grid; gap:4px; padding:4px; padding-right:8px; max-height:196px; overflow-y:auto;
  background:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 4%, transparent); border-radius:6px; }
.nq-cc-grid.nq-cc-cols-2 { grid-template-columns:1fr 1fr; }
.nq-cc-grid.nq-cc-cols-3 { grid-template-columns:repeat(3, 1fr); }
.nq-cc-grid::-webkit-scrollbar { width:11px; }
.nq-cc-grid::-webkit-scrollbar-track { background:transparent; margin:4px 0; }
.nq-cc-grid::-webkit-scrollbar-thumb { border-radius:500px;
  background:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 28%, transparent);
  border:3px solid transparent; background-clip:padding-box; }
.nq-cc-grid::-webkit-scrollbar-thumb:hover {
  background-color:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 45%, transparent); }
@supports (-moz-appearance: none) {
  .nq-cc-grid { scrollbar-width:thin;
    scrollbar-color:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 28%, transparent) transparent; }
}
.nq-cc-card { display:flex; align-items:center; justify-content:flex-start; gap:7px; height:42px; padding:0 8px;
  border:none; border-radius:6px; background:none; cursor:pointer; font-family:inherit;
  color:var(--nq-cc-menu-muted, rgba(31,35,72,.6)); min-width:0;
  transition:background .3s var(--nimiq-ease, cubic-bezier(.25,0,0,1)), color .3s var(--nimiq-ease, cubic-bezier(.25,0,0,1)), box-shadow .3s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-card:hover { background:var(--nq-cc-menu-hover, rgba(31,35,72,.06)); color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); }
.nq-cc-card:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:-2px; }
.nq-cc-card.nq-cc-current { background:var(--nq-cc-card-bg, #fff); color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348));
  box-shadow:0 .3px 2px rgba(0,0,0,.025), 0 1.5px 3px rgba(0,0,0,.05), 0 4px 16px rgba(0,0,0,.07); }
.nq-cc-card-art { display:block; width:26px; height:24px; flex:none; }
.nq-cc-card-art:empty { display:none; }
.nq-cc-card-name { font-size:13px; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.nq-cc-card-ticker { font-size:12px; font-weight:700; letter-spacing:.06em; }

/* footer: Disconnect centred inside More; network row ONLY on testnet in main view */
.nq-cc-footer { display:flex; align-items:center; justify-content:center; padding:6px 10px 8px;
  font-size:12px; font-weight:600; color:var(--nq-cc-menu-muted, rgba(31,35,72,.45)); }
.nq-cc-footer[hidden] { display:none; }
.nq-cc-more-footer { padding-top:2px; padding-bottom:6px; }
.nq-cc-net-group { display:none; align-items:center; gap:8px; }
.nq-cc[data-testnet] .nq-cc-net-group { display:inline-flex; }
.nq-cc-net-footer, .nq-cc-net-divider { display:none; }
.nq-cc[data-testnet] .nq-cc-net-divider { display:block; }
.nq-cc[data-testnet] .nq-cc-net-footer { display:flex; }
.nq-cc-disconnect { padding:10px 8px; margin:-8px; border:none; background:none; cursor:pointer;
  font-family:inherit; font-size:12px; font-weight:600; color:var(--nq-cc-menu-muted, rgba(31,35,72,.45));
  transition:color .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
.nq-cc-disconnect:hover { color:var(--nq-cc-danger, #d94432); }
.nq-cc-disconnect:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:2px; border-radius:3px; }
.nq-cc-badge { font-size:12px; line-height:1; font-weight:700; letter-spacing:.09em; text-transform:uppercase;
  color:var(--nq-cc-warning, #fc8702);
  background:color-mix(in srgb, var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)) 7%, transparent);
  padding:5px 8px; border-radius:4px; }
.nq-cc:not([data-connected]) .nq-cc-more-footer,
.nq-cc:not([data-connected]) .nq-cc-footer-divider,
.nq-cc[data-mode="miniapp"] .nq-cc-more-footer,
.nq-cc[data-mode="miniapp"] .nq-cc-footer-divider { display:none; }

/* Were style attributes in inserted markup, which a style-src without
   'unsafe-inline' drops. Classes carry them now. */
.nq-cc-wallet-glyph { flex:none; }
.nq-cc-evm-mark .nq-cc-wallet-glyph { width:17px; height:10.3px; }
.nq-flag-hex { display:block; overflow:visible; }

/* identity (data-identity): the label is not a rename button */
.nq-cc[data-identity] .nq-cc-name { cursor:default; }
/* No address means no money rows: the block is the label, and the identicon
   only when the host draws one. Its own display rule would outrank [hidden]. */
.nq-cc[data-identity] .nq-cc-account { display:flex; align-items:center; gap:12px; }
.nq-cc[data-identity] .nq-cc-identicon { width:40px; height:40px; flex:none; }
.nq-cc[data-identity] .nq-cc-identicon[hidden] { display:none; }
.nq-cc[data-identity] .nq-cc-name { margin-top:0; }

`;

/** Every rule the mini wallet can need on a page: its own (which already
 *  carries the name lookup, EVM section and history CSS), the multi-asset
 *  stack, the shared popup frame, and the bug and rate sheets. One string, so
 *  a host that passes `injectStyles: false` can ship exactly this
 *  (dist/app-shell.css is it). */
export const MINI_WALLET_CSS = CORNER_CONTROL_CSS + ASSET_LIST_CSS + SHEET_FRAME_CSS + REPORT_SHEET_CSS + RATE_SHEET_CSS;

function ensureStyles(style: StyleInjection): void {
  injectStyle(STYLE_ID, CORNER_CONTROL_CSS, style);
}

/** The wallet's close mark: @nimiq/style close.svg verbatim, as the registry's
 *  close-button ships it. The cross is a KNOCKOUT (evenodd), not a white
 *  stroke, so it shows whatever surface the card is on: white on Nimiq, the
 *  host's dark surface on a themed one, never a white cross on a dark card. */
const CROSS =
  '<svg class="nq-cc-cross" viewBox="0 0 24 24" aria-hidden="true">' +
  '<path fill-rule="evenodd" clip-rule="evenodd" d="M3.528 3.52c4.683-4.684 12.275-4.686 16.96-.005 4.678 4.69 4.678 12.28 0 16.97-4.685 4.68-12.277 4.678-16.96-.005-4.682-4.684-4.682-12.276 0-16.96zm13.145 13.133a1 1 0 0 0 .036-1.374l-3.11-3.11a.25.25 0 0 1 0-.352l3.11-3.11a1 1 0 1 0-1.414-1.415l-3.11 3.11a.25.25 0 0 1-.354 0l-3.11-3.11a1 1 0 0 0-1.41 1.415l3.11 3.11a.249.249 0 0 1 0 .353l-3.11 3.109a1 1 0 0 0 0 1.415c.396.38 1.021.38 1.416 0l3.109-3.11a.252.252 0 0 1 .354 0l3.11 3.11a1 1 0 0 0 1.373-.041z" fill="currentColor"/></svg>';
/** The wallet's long-tailed back arrow: the registry page-header's arrow
 *  verbatim (23x18, stroke 2). A bare chevron read as a disclosure caret. */
const ARROW_BACK =
  '<svg class="nq-cc-arrow-back" viewBox="0 0 23 18" aria-hidden="true">' +
  '<path d="M22 9L3 9" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<path d="M9 16L2 9L9 2" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const CARET =
  '<svg class="nq-cc-caret" viewBox="0 0 10 6" aria-hidden="true">' +
  '<path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const MOON_ICON =
  '<svg viewBox="0 0 12 12" aria-hidden="true">' +
  '<path fill="currentColor" d="M4.252.295A.214.214 0 003.98.014 6.18 6.18 0 000 5.792 6.21 6.21 0 006.208 12a6.18 6.18 0 005.778-3.979.214.214 0 00-.281-.273c-.64.263-1.34.399-2.072.399-3.19 0-5.78-2.59-5.78-5.78 0-.732.136-1.432.4-2.071"/></svg>';

/** Shown on a dark site, where a tap goes light (Andrew's pick, 2026-12-26). */
const SUN_ICON =
  '<svg class="nq-cc-sun" viewBox="0 0 24 24" aria-hidden="true"><circle fill="currentColor" cx="12" cy="12" r="5.6"/>' +
  '<path fill="currentColor" stroke="currentColor" stroke-width=".8" stroke-linejoin="round" d="M10.03 4.66L12 .6l1.97 4.06zM15.8 5.42l4.26-1.48-1.48 4.26zM19.34 10.03L23.4 12l-4.06 1.97zM18.58 15.8l1.48 4.26-4.26-1.48zM13.97 19.34L12 23.4l-1.97-4.06zM8.2 18.58l-4.26 1.48 1.48-4.26zM4.66 13.97L.6 12l4.06-1.97zM5.42 8.2L3.94 3.94 8.2 5.42z"/></svg>';

const GEAR_ICON =
  '<svg viewBox="0 0 13 12" aria-hidden="true">' +
  '<path fill="currentColor" d="m11 4.658.656.225c.242.08.452.231.6.432a1.15 1.15 0 010 1.375c-.148.2-.358.352-.6.432l-.66.225a.7.7 0 00-.252.15.68.68 0 00-.219.514q.005.146.07.276l.296.61a1.15 1.15 0 01-.248 1.342c-.179.172-.409.287-.658.33s-.507.01-.737-.092l-.634-.285a.73.73 0 00-.823.147.7.7 0 00-.155.243l-.234.63c-.086.23-.244.43-.453.571a1.27 1.27 0 01-1.424 0 1.2 1.2 0 01-.452-.57l-.234-.63a.7.7 0 00-.155-.244.72.72 0 00-.535-.213.7.7 0 00-.288.066l-.634.285c-.23.103-.487.135-.737.092a1.25 1.25 0 01-.659-.33 1.17 1.17 0 01-.343-.633 1.15 1.15 0 01.096-.709l.296-.61a.664.664 0 00-.153-.79.7.7 0 00-.252-.15l-.656-.225a1.23 1.23 0 01-.594-.435 1.16 1.16 0 010-1.37c.147-.2.354-.352.594-.434l.656-.225a.7.7 0 00.25-.15.7.7 0 00.222-.514.7.7 0 00-.067-.276l-.296-.605a1.15 1.15 0 01-.102-.71c.043-.241.162-.464.34-.638a1.28 1.28 0 011.399-.242l.635.29a.74.74 0 00.822-.149.7.7 0 00.155-.241l.234-.635c.087-.23.245-.43.453-.571a1.27 1.27 0 011.424 0c.209.14.367.34.453.57l.234.636a.7.7 0 00.155.243.7.7 0 00.535.213.7.7 0 00.287-.066l.635-.29c.23-.104.488-.136.739-.094.25.043.481.159.66.332s.3.395.343.636.01.49-.1.71l-.295.6a.66.66 0 00.149.801q.11.101.256.15zM3.93 6.922A2.52 2.52 0 005.29 8.2c.608.242 1.29.25 1.903.022a2.46 2.46 0 001.352-1.3 2.32 2.32 0 000-1.84 2.5 2.5 0 00-1.358-1.288 2.63 2.63 0 00-1.907-.011 2.46 2.46 0 00-1.352 1.3 2.32 2.32 0 000 1.84"/></svg>';

// Neutral hexagon placeholder when no identicon renderer is injected (same as
// the wallet pill; a flag is a language mark, never an identity mark).
const PLACEHOLDER_HEX =
  '<svg viewBox="0 -4 64 64" aria-hidden="true"><path opacity=".25" d="M62.3 25.4L49.2 2.6A5.3 5.3 0 0 0 44.6 0H18.4c-1.9 0-3.6 1-4.6 2.6L.7 25.4c-1 1.6-1 3.6 0 5.2l13.1 22.8c1 1.6 2.7 2.6 4.6 2.6h26.2c1.9 0 3.6-1 4.6-2.6l13-22.8c1-1.6 1-3.6.1-5.2z" fill="currentColor"/></svg>';

/** The EVM wallet rows' fallback mark: Nimiq `duotone-credit-card` filled SOLID
 *  in currentColor, the same family as the solid star and bug in the rows below
 *  (an outline card beside them read as a second icon set). Its body and bottom
 *  band are the duotone's shapes verbatim; the viewBox crops to the card.
 *
 *  Filled solid, a card is a grey bar, so a magnetic stripe is knocked out where
 *  Nimiq's own `credit-card` line glyph draws its line. It is a rect SUBPATH
 *  under evenodd, not a <mask>: this markup lands once per wallet row, and three
 *  copies of one mask id resolve to whichever comes first in the document, which
 *  draws nothing once that row is hidden. The duotone's chip cut-out sits wholly
 *  inside the stripe, so it is left out: under evenodd it would fill back in. */
const WALLET_ICON =
  '<svg class="nq-cc-wallet-glyph" viewBox="0 5 24 14.545" aria-hidden="true">' +
  '<path fill="currentColor" fill-rule="evenodd" d="M23.749 5.637c.164.241.251.526.251.818v9.818H0V6.455A1.455 1.455 0 011.442 5h21.104a1.45 1.45 0 011.203.637' +
  'M0 8.1h24v3.2H0z' +
  'M0 16.273h24v1.818a1.454 1.454 0 01-1.454 1.454H1.454A1.454 1.454 0 010 18.091z"/></svg>';

// wallet-verbatim arrow (MobileActionBar) — rotated by CSS for up/down
const ARROW =
  '<svg width="16" height="12" viewBox="0 0 16 12" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" class="%CLS%">' +
  '<path d="M10,1l5,5l-5,5" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<line x1="14" y1="6" x2="1" y2="6" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// wallet-verbatim ScanQrCodeIcon (upstream nimiq-style scan-qr-code.svg)
// The Nimiq `qr` glyph, verbatim from assets/icons/nimiq-icons.json. NOT the
// scanner icon further down this file: that one means "read someone else's
// code" and this one means "show mine". Never redrawn (nimiq-ui rule 15).
// The Nimiq `contact-book` glyph, verbatim from assets/icons/nimiq-icons.json.
const CONTACT_BOOK =
  '<svg class="nq-cc-book-glyph" viewBox="0 0 10 12" aria-hidden="true">' +
  '<path fill="currentColor" fill-rule="evenodd" d="M8.75 1.776c0 .117.083.22.201.244a1 1 0 01.798.98v8a1 1 0 01-.999 1H1.501A1.5 1.5 0 010 10.499V1.5A1.5 1.5 0 011.501 0h6.25a1 1 0 011 1zM7.501 9.583a2.505 2.505 0 00-2.505-2.334A2.51 2.51 0 002.5 9.473a.25.25 0 00.25.276h4.592a.157.157 0 00.157-.166zM3.49 5.248a1.506 1.506 0 110 .003zM1.499 1.002a.5.5 0 000 1.001h6.125a.124.124 0 00.125-.125v-.754a.125.125 0 00-.123-.122h-6.13z" clip-rule="evenodd"/>' +
  '</svg>';

const QR_GLYPH =
  '<svg class="nq-cc-qr-glyph" viewBox="0 0 13 13" aria-hidden="true">' +
  '<g fill="none"><path fill="currentColor" d="M5.796 1.902a.304.304 0 00-.304-.305H1.938a.305.305 0 00-.304.305v3.553c0 .168.136.305.304.305h3.553a.305.305 0 00.305-.305zm-.609 3.249H2.243V2.206h2.944z"/><path stroke="currentColor" stroke-width=".091" d="M5.796 1.902a.304.304 0 00-.304-.305H1.938a.305.305 0 00-.304.305v3.553c0 .168.136.305.304.305h3.553a.305.305 0 00.305-.305zm0 0h-.049m-.56 3.249H2.243V2.206h2.944z"/><path fill="currentColor" stroke="currentColor" stroke-width=".091" d="M3.067 4.632h1.296a.305.305 0 00.305-.305V3.03a.305.305 0 00-.305-.304H3.067a.305.305 0 00-.305.304v1.297c0 .168.137.305.305.305Zm.304-1.297h.688v.688H3.37zM7.509 5.76h3.553a.304.304 0 00.304-.305V1.902a.304.304 0 00-.304-.305H7.509a.305.305 0 00-.305.305v3.553c0 .168.136.305.305.305Zm.304-3.554h2.944v2.945H7.813z"/><path fill="currentColor" stroke="currentColor" stroke-width=".091" d="M9.933 2.726H8.636a.304.304 0 00-.304.304v1.297c0 .168.136.305.304.305h1.297a.305.305 0 00.305-.305V3.03a.305.305 0 00-.305-.304Zm-.305 1.297h-.687v-.688h.687z"/><path fill="currentColor" d="M5.796 7.472a.304.304 0 00-.304-.304H1.938a.304.304 0 00-.304.304v3.553c0 .169.136.305.304.305h3.553a.305.305 0 00.305-.305zm-.609 3.249H2.243V7.777h2.944z"/><path stroke="currentColor" stroke-width=".091" d="M5.796 7.472a.304.304 0 00-.304-.304H1.938a.304.304 0 00-.304.304v3.553c0 .169.136.305.304.305h3.553a.305.305 0 00.305-.305zm0 0h-.049m-.56 3.249H2.243V7.777h2.944z"/><path fill="currentColor" stroke="currentColor" stroke-width=".091" d="M3.067 10.202h1.296a.305.305 0 00.305-.305V8.6a.304.304 0 00-.305-.304H3.067a.304.304 0 00-.305.304v1.297c0 .168.137.305.305.305Zm.304-1.297h.688v.688H3.37zm7.995 2.12V7.472a.304.304 0 00-.304-.304H7.509a.304.304 0 00-.305.304v3.553c0 .169.136.305.305.305h3.553a.305.305 0 00.304-.305Zm-.609-.304H7.813V7.777h2.944z"/><path fill="currentColor" stroke="currentColor" stroke-width=".091" d="M8.637 10.202h1.297a.304.304 0 00.304-.305V8.6a.304.304 0 00-.304-.304H8.637a.304.304 0 00-.304.304v1.297c0 .168.136.305.304.305Zm.305-1.297h.687v.688h-.687zM.353 3.323a.305.305 0 00.305-.304V.658h2.36a.305.305 0 000-.61H.353A.305.305 0 00.05.354V3.02c0 .168.136.304.304.304ZM12.647.049H9.982a.304.304 0 100 .609h2.36v2.361a.305.305 0 10.61 0V.353a.304.304 0 00-.305-.304Zm-.001 9.556a.304.304 0 00-.304.304v2.36h-2.36a.304.304 0 100 .61h2.664a.304.304 0 00.305-.305V9.91a.304.304 0 00-.305-.304ZM3.018 12.27H.658V9.91a.304.304 0 10-.61 0v2.664c0 .169.137.305.305.305h2.665a.305.305 0 100-.61Z"/></g>' +
  '</svg>';

const SCAN_QR =
  '<svg class="nq-cc-scan-glyph" viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><g fill="currentColor"><path d="M1.21 7.06c.67 0 1.21-.54 1.21-1.21l-.04-3.12a.3.3 0 0 1 .3-.3H5.7a1.21 1.21 0 1 0 0-2.43H2.37A2.4 2.4 0 0 0 0 2.42v3.43c0 .67.54 1.21 1.21 1.21zM5.69 37.58H2.73a.3.3 0 0 1-.3-.3v-3.13a1.21 1.21 0 1 0-2.43 0v3.43A2.4 2.4 0 0 0 2.37 40H5.7a1.21 1.21 0 0 0 0-2.42zM38.79 32.94c-.67 0-1.21.54-1.21 1.21l.04 3.12a.3.3 0 0 1-.3.3H34.3a1.21 1.21 0 1 0 0 2.43h3.32A2.4 2.4 0 0 0 40 37.58v-3.43c0-.67-.54-1.21-1.21-1.21zM37.63 0H34.3a1.21 1.21 0 1 0 0 2.42h2.96c.17 0 .3.14.3.3v3.13a1.21 1.21 0 0 0 2.43 0V2.42A2.4 2.4 0 0 0 37.63 0z"/><path fill-rule="evenodd" clip-rule="evenodd" d="M13.94 15.15H6.67c-.67 0-1.22-.54-1.22-1.21V6.67c0-.67.55-1.21 1.22-1.21h7.27c.67 0 1.21.54 1.21 1.2v7.28c0 .67-.54 1.21-1.21 1.21zM8.18 7.88a.3.3 0 0 0-.3.3v4.24c0 .17.13.3.3.3h4.24a.3.3 0 0 0 .3-.3V8.18a.3.3 0 0 0-.3-.3H8.18zM6.67 24.85h7.27c.67 0 1.21.54 1.21 1.21v7.27c0 .67-.54 1.22-1.21 1.22H6.67c-.67 0-1.22-.55-1.22-1.22v-7.27c0-.67.55-1.21 1.22-1.21zm5.75 7.27a.3.3 0 0 0 .3-.3v-4.24a.3.3 0 0 0-.3-.3H8.18a.3.3 0 0 0-.3.3v4.24c0 .17.13.3.3.3h4.24zM26.06 5.45h7.27c.67 0 1.21.55 1.21 1.22v7.27c0 .67-.54 1.21-1.2 1.21h-7.28c-.67 0-1.21-.54-1.21-1.21V6.67c0-.67.54-1.22 1.21-1.22zm5.76 7.28a.3.3 0 0 0 .3-.3V8.17a.3.3 0 0 0-.3-.3h-4.24a.3.3 0 0 0-.3.3v4.24c0 .17.13.3.3.3h4.24z"/><path d="M17.58 10.6h1.2a.9.9 0 1 0 0-1.81.3.3 0 0 1-.3-.3V6.66a.9.9 0 1 0-1.81 0V9.7c0 .5.4.9.9.9zM21.21 7.58c.17 0 .3.13.3.3v6.66a.9.9 0 1 0 1.82 0V6.67c0-.5-.4-.91-.9-.91H21.2a.9.9 0 1 0 0 1.82zM12.42 18.18c0 .5.41.91.91.91h4.25c.5 0 .9-.4.9-.9v-4.86a.9.9 0 1 0-1.81 0v3.64a.3.3 0 0 1-.3.3h-3.04c-.5 0-.9.4-.9.91z"/><path d="M9.09 17.27c-.5 0-.9.4-.9.91v3.03a.3.3 0 0 1-.31.3H6.67a.9.9 0 1 0 0 1.82h15.75c.5 0 .91-.4.91-.9v-3.64a.9.9 0 0 0-1.82 0v2.42a.3.3 0 0 1-.3.3h-10.9a.3.3 0 0 1-.31-.3v-3.03c0-.5-.4-.9-.91-.9zM22.12 26.06c0-.5-.4-.9-.9-.9h-3.64c-.5 0-.91.4-.91.9v4.85a.9.9 0 1 0 1.81 0v-3.64c0-.16.14-.3.3-.3h2.43c.5 0 .91-.4.91-.9zM33.33 32.42h-10.3a.3.3 0 0 1-.3-.3V29.7a.9.9 0 1 0-1.82 0v3.63c0 .5.4.91.9.91h11.52a.9.9 0 0 0 0-1.82z"/><path fill-rule="evenodd" clip-rule="evenodd" d="M29.1 30h-3.65a.9.9 0 0 1-.9-.91v-3.64c0-.5.4-.9.9-.9h3.64c.5 0 .91.4.91.9v3.64c0 .5-.4.91-.9.91zm-2.43-3.64a.3.3 0 0 0-.3.3v1.22c0 .17.13.3.3.3h1.2a.3.3 0 0 0 .31-.3v-1.21a.3.3 0 0 0-.3-.3h-1.21z"/><path d="M32.73 20.9c-.5 0-.91.42-.91.92v7.88a.9.9 0 0 0 1.82 0v-7.88c0-.5-.41-.91-.91-.91zM33.64 17.58c0-.5-.41-.91-.91-.91h-6.67c-.5 0-.9.4-.9.9v3.64a.9.9 0 0 0 1.8 0V18.8c0-.17.15-.3.31-.3h5.46c.5 0 .9-.41.9-.91z"/></g></svg>';

// Switch-account glyph: the Nimiq hexagon IS the two arrows.
//
// Andrew drew this one, 2026-08-14, after the first pass put arrows inside a
// hexagon frame: the outline itself is cut at the left and right points into
// two halves, and each half ends in an arrowhead pointing the way it was
// travelling. Rotational, the way a refresh mark is, but in the brand's shape.
//
// Both halves are slices of the shipped `logos-nimiq-hexagon-outline-mono`
// path, VERBATIM (rule 2: never reconstruct an SVG path). The four rounded
// corners come along with them, which is what makes it read as the hexagon
// rather than as a generic six-sided ring; the only pieces removed are the two
// pointed tips, and those are exactly where the gaps go.
//
// currentColor, never gold. Gold belongs to the logo, and this is a UI icon.
//
// Stroke 1.28 on the 18 viewBox is 1.81px at 24. It was 0.72 (0.95px), matched to
// the cashlink and to the bug when the bug was still an OUTLINE. v0.20.2 filled the
// bug, and a silhouette carries far more weight than a hairline, so the row read as
// one heavy glyph beside two faint ones. Raising this stroke closes that gap while
// leaving the drawing alone.
//
// ⚠ THE SHAPE IS NOT THE PROBLEM AND MUST NOT BE "FIXED" (Andrew, 2026-08-15:
// "I like the arrows that I originally created"). A filled version was drawn and
// rejected: solid readings of a hexagon either lose the two arrows entirely or turn
// the cut ends into ragged notches. The mismatch was always WEIGHT, so weight is the
// only thing that moves. The asset ships at 1.5, which is its weight as a standalone
// logo; in August that drew too dark here, and it ran at 1.28 until the
// 2026-12-03 pick below put it back to 1.5 with solid heads.
//
// EACH HALF STOPS 0.9 SHORT OF ITS POINT. Ending exactly at the tips left the
// two arrowheads nearly touching, and at 24px on a phone they read as one
// continuous outline rather than as two arrows going opposite ways (Andrew,
// 2026-08-14). Pulling both ends back along their own edge opens the break
// without shortening the shape enough to stop being the hexagon: 1.4 and 2.0
// were also drawn, and past about 1 the halves start reading as two chevrons.
//
// SOLID ARROWHEADS (Andrew, 2026-12-03, pick D of four): the open 2.1 barbs
// at 1.28 vanished at arm's length on a phone; only the arrowheads are solid,
// the hexagon stays an outline, so the 2026-08-15 rule above still holds. Each
// head is a filled triangle 3.4 long at 30 degrees either side of the travel
// axis, its tip 0.9 past the half's end along the same edge, with a 0.6 round
// stroke to soften the corners. The outline goes to 1.5, the star and bug
// rows' weight at this size. Every coordinate is stated rather than computed,
// because this is a static asset: an icon that does trigonometry at runtime is
// a drawing pretending to be code.
//
// WEIGHT AGAIN (Andrew, 2026-12-19: "all the icons also match in weight"): the
// outline goes to 2.1 and the heads' stroke to 1.2, beside the solid star, shop
// and bug. Shape unchanged. At 2.5 the two gaps begin to close, so 2.1 is the
// most it carries; the viewBox grows to hold the thicker line.
const SWITCH_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-.7 -.7 19.4 18" aria-hidden="true">' +
  '<g fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" ' +
  'stroke-linejoin="round">' +
  '<path d="M16.603 6.779l-2.987-5.306a1.37 1.37 0 00-1.189-.702H5.57c-.489 0-.941.267-1.186.703L1.396 6.779"/>' +
  '<path d="M1.396 9.752l2.988 5.304a1.36 1.36 0 001.186.703h6.858a1.36 1.36 0 001.186-.703l2.988-5.304"/></g>' +
  '<path fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" ' +
  'd="M0.954 7.563L3.881 5.832L0.918 4.163ZM17.044 8.968L14.117 10.699L17.080 12.368Z"/></svg>';

/** The gold brand hexagon for the "Open in Nimiq Pay" row. The gradient id is
 *  minted per instance (rule 3: never reuse a gradient id on one page). */
let hexUid = 0;
function goldHex(): string {
  const id = `nq-cc-hex-${(hexUid += 1)}`;
  return (
    '<svg class="nq-cc-hexlogo" viewBox="0 0 20 18" aria-hidden="true"><g fill="none">' +
    `<path fill="url(#${id})" d="M19.964 8.156 15.758.844A1.69 1.69 0 0014.299 0H5.887c-.6 0-1.156.32-1.456.844L.225 8.156c-.3.523-.3 1.165 0 1.688l4.206 7.312c.3.523.856.844 1.456.844h8.412c.6 0 1.156-.32 1.456-.844l4.206-7.312a1.69 1.69 0 00.003-1.688"/>` +
    `<defs><radialGradient id="${id}" cx="0" cy="0" r="1" gradientTransform="matrix(20.1956 0 0 20.2552 15.188 17.766)" gradientUnits="userSpaceOnUse">` +
    '<stop stop-color="#ec991c"/><stop offset="1" stop-color="#e9b213"/></radialGradient></defs></g></svg>'
  );
}

function shortLabel(account: { label?: string; address: string }, fallback: string): string {
  const local = account.address ? storedLabel(account.address) : null;
  if (local) return local;
  if (account.label) return account.label;
  const addr = account.address?.trim() ?? '';
  if (!addr) return fallback;
  return `${addr.slice(0, 7)}…${addr.slice(-4)}`;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  parent?: HTMLElement,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (parent) parent.appendChild(node);
  return node;
}


/** Keep a grid's bottom fade honest: on while there is more to scroll to, off at
 *  the end, and off entirely when nothing overflows. Re-measured on scroll and
 *  whenever the grid's contents change, since the language and currency lists
 *  are built after the wrapper exists. */
function wireScrollFade(wrap: HTMLElement, grid: HTMLElement): void {
  const more = document.createElement('div');
  more.className = 'nq-cc-grid-more';
  more.setAttribute('aria-hidden', 'true');
  more.innerHTML =
    '<svg viewBox="0 0 12 8" fill="none" aria-hidden="true">' +
    '<path d="M1 1.5 6 6.5l5-5" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round"/></svg>';
  wrap.appendChild(more);
  const sync = (): void => {
    const overflows = grid.scrollHeight - grid.clientHeight > 2;
    wrap.toggleAttribute('data-no-scroll', !overflows);
    wrap.toggleAttribute(
      'data-at-end',
      overflows && grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 2,
    );
  };
  grid.addEventListener('scroll', sync, { passive: true });
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(sync).observe(grid);
  sync();
}

/** Mount the mini wallet into `container`. Owns its state + listeners.
 *
 *  NAMING (2026-08-13): the fleet calls this the **mini wallet**, and so does
 *  everything written about it. `mountCornerControl` is kept as an alias below
 *  because 25 apps import it by that name and a rename that breaks them all to
 *  save a word is not a rename worth doing. New code should use this one. */
/** The reporter an app gets when it wires nothing: nimiq.bot, the repo derived
 *  from this page's hostname, and no context beyond what report-capture already
 *  collects. Returns undefined off-browser and on any host the derivation does
 *  not recognise, and the row then stays hidden.
 *
 *  Deliberately NO `labels`: a label the fleet has not agreed on is a label
 *  nobody filters by, and the bot's own draft already picks sensible ones. An
 *  app that wants `surface:kid` passes the whole object, as nimiq.kids does. */
function defaultReportBug(): ReportBugOptions | undefined {
  if (typeof window === 'undefined' || !window.location) return undefined;
  const repo = defaultReportBugRepo(window.location.hostname);
  return repo ? { bot: { repo } } : undefined;
}

export function mountMiniWallet(
  container: HTMLElement,
  options: CornerControlOptions,
): CornerControlHandle {
  const { wallet, i18n } = options;
  const languages = options.languages ?? FEATURED_LANGUAGES;
  // Identity mode: the account has no address this shell may show or act on.
  // Resolved first because it switches off every reader below, whatever the
  // other options say.
  const identity: { rows: Array<{ label: string; onSelect: () => void }> } | null =
    options.identity && wallet
      ? { rows: options.identity === true ? [] : options.identity.rows ?? [] }
      : null;
  const showReceive = !identity && options.receive !== false;
  const hasAssets = !identity && !!options.assets;
  // Resolve the balance source ONCE, here, so everything downstream reads one
  // name and no branch has to re-decide which of three seams is live.
  //
  //   assets            → the stack owns the figures; no built-in read at all.
  //   getBalanceLuna    → the host's own reader wins.
  //   balance: false    → off, the pre-v0.21 behaviour.
  //   network: 'test'   → off; there is no public testnet RPC left alive, and
  //                       reading MAINNET into a testnet UI is a wrong number,
  //                       which is worse than a missing one.
  //   otherwise         → the built-in read, which is the new default.
  const balanceReader: ((address: string) => Promise<number>) | undefined =
    identity ? undefined
    : options.getBalanceLuna
    ?? (hasAssets || options.balance === false || options.network === 'test'
      ? undefined
      : createNimBalanceReader(
        options.balance && options.balance.rpc ? { rpc: options.balance.rpc } : {},
      ));
  // The asset stack carries its own balances, so it satisfies the same "there
  // is a balance to show" gate the single NIM line used to. Both are true only
  // while a host is migrating; the stack wins the account row either way.
  const hasBalance = !!balanceReader || hasAssets;
  // Stake rides the same decision: the host's seam, else the built-in read only
  // when the built-in BALANCE is the one running (a host with its own reader
  // knows where its stake lives; the shell would be guessing).
  const builtInBalance = !options.getBalanceLuna && !!balanceReader;
  const balanceRpc = options.balance && options.balance.rpc ? { rpc: options.balance.rpc } : {};
  const stakedReader: ((address: string) => Promise<number>) | undefined =
    hasAssets || identity ? undefined
      : options.getStakedLuna ?? (builtInBalance ? createNimStakedReader(balanceRpc) : undefined);
  // History: a Hub wallet only (inside Nimiq Pay the host wallet is the
  // context), off on testnet for the balance's reason, off on `history: false`.
  const historyFetch: ((address: string, opts: HistoryFetchOptions) => Promise<ShellTx[]>) | undefined =
    !wallet || identity || wallet.mode === 'miniapp' || options.history === false
      ? undefined
      : (typeof options.history === 'object' ? options.history.fetch : undefined)
        ?? (options.network === 'test' || options.balance === false
          // A host that wires its own balances (assets, getBalanceLuna) has an
          // account that may not be a plain wallet address: Hashmark's is a
          // betting key. Its transfers are not shown unless it asks (true).
          || (!builtInBalance && options.history !== true)
          ? undefined : createNimHistoryReader(balanceRpc));
  // Currency choice stands on its own: a wallet-less page (the language-only
  // corner from v0.5.0) still wants to offer it, so this is gated on the fiat
  // feed alone. It used to require hasBalance, which made the picker
  // unreachable on exactly those pages.
  const hasFiat = !identity && !!options.fiat && options.fiat.currencies.length > 0;
  const styleOpts: StyleInjection = { injectStyles: options.injectStyles, styleNonce: options.styleNonce };
  ensureStyles(styleOpts);

  // Inside Nimiq Pay there is no browser wallet to find, so the section is not
  // built there at all. A wallet-less page (no `wallet` option) still gets it.
  const ownsEvm = options.evm === true && !identity;
  const evm: EvmWallet | null = !options.evm || identity || wallet?.mode === 'miniapp'
    ? null
    : options.evm === true ? createEvmWallet({ network: options.network }) : options.evm;
  const extraWallets: readonly MenuWallet[] = identity || wallet?.mode === 'miniapp'
    ? []
    : (options.wallets ?? []);
  const hasOtherWallets = !!evm || extraWallets.length > 0;

  let fiatTicker = options.fiat?.default ?? 'USD';
  try {
    const stored = localStorage.getItem(FIAT_STORE_KEY);
    if (stored && options.fiat?.currencies.includes(stored)) fiatTicker = stored;
  } catch { /* storage unavailable */ }
  if (options.fiat && !options.fiat.currencies.includes(fiatTicker)) {
    fiatTicker = options.fiat.currencies[0]!;
  }

  const root = el('div', 'nq-cc');
  // No wallet → the wallet is not merely ambient (mini-app) but absent, and the
  // menu's own when-hub / when-connected gates already collapse it to the
  // language section alone. Reuse that state rather than inventing a third mode.
  //
  // An identity wallet is always presented as a Hub one: its menu is the
  // when-hub sections, and a miniapp mode would hide them all.
  root.dataset.mode = !wallet || (wallet.mode === 'miniapp' && !identity) ? 'miniapp' : 'hub';
  // ...but the FACE is not shared: mini-app recedes into the host wallet's
  // chrome, a wallet-less page keeps the outline pill (see the data-face rules).
  if (!wallet) root.dataset.face = 'lang';
  if (options.network === 'test') root.dataset.testnet = '';
  // Before the first paint, and on the ROOT rather than the document, so two
  // mini wallets on one page can wear different brands and neither leaks.
  if (options.theme) applyTheme(root, options.theme);
  container.appendChild(root);

  const langOf = (id: string): ShellLanguage =>
    languages.find((l) => l.id === id) ?? languages[0]!;
  const nativeName = (lang: ShellLanguage): string => NATIVE_NAMES[lang.id] ?? lang.name;

  // ---- faces ----------------------------------------------------------------
  const face = el('button', 'nq-cc-face', root);
  face.type = 'button';
  face.setAttribute('aria-haspopup', 'menu');
  face.setAttribute('aria-expanded', 'false');

  const faceFlag = el('button', 'nq-cc-face-flag', root);
  faceFlag.type = 'button';
  faceFlag.setAttribute('aria-haspopup', 'menu');
  faceFlag.setAttribute('aria-expanded', 'false');

  /** Is the header's ink light or dark? The pill is filled with that ink, so
   *  what is drawn ON the pill has to be the other one. Read through a canvas
   *  because a computed colour can come back as rgb(), color() or oklch().
   *  Memoised on the computed string, so a call that finds nothing changed
   *  costs one getComputedStyle. */
  let inkSeen: string | null = null;
  let inkCtx: CanvasRenderingContext2D | null | undefined;
  function syncInk(): void {
    let ink = '';
    try { ink = getComputedStyle(root).color; } catch { /* detached */ }
    if (ink === inkSeen && root.dataset.ink) return;
    inkSeen = ink;
    let light = false;
    try {
      if (inkCtx === undefined) inkCtx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      if (inkCtx && ink) {
        inkCtx.clearRect(0, 0, 1, 1);
        inkCtx.fillStyle = ink;
        inkCtx.fillRect(0, 0, 1, 1);
        const [r, g, b] = inkCtx.getImageData(0, 0, 1, 1).data;
        // 0.5 is where white and navy text give about the same contrast.
        light = (0.2126 * r! + 0.7152 * g! + 0.0722 * b!) / 255 > 0.5;
      }
    } catch { /* no canvas (tests, an old WebView): keep the dark-ink default */ }
    root.dataset.ink = light ? 'light' : 'dark';
  }
  syncInk();
  // The fill follows the host live, because it is currentColor. The ink on it
  // has to be told, and a host can change its header colour in ways nothing
  // announces: a class on any ancestor, a media query, a colour transition
  // that is still running when the class lands, a header inserted after this
  // mounted. The observer makes the common case immediate; the tick is what
  // makes the rest correct, and it is one memoised style read.
  const inkWatch = typeof MutationObserver === 'undefined' ? null : new MutationObserver(syncInk);
  for (const node of [document.documentElement, document.body]) {
    if (node) inkWatch?.observe(node, { attributes: true });
  }
  const inkTick = setInterval(syncInk, 500);

  function renderFace(): void {
    syncInk();
    face.textContent = '';
    const account = wallet?.account ?? null;
    if (account && identity) {
      // The label and nothing derived from the address: no slice of it, no
      // stored rename (keyed on it), no mono address styling. The host's
      // identicon is its own call; without one there is no placeholder either.
      root.dataset.connected = '';
      root.dataset.identity = '';
      if (options.identicon) el('span', 'nq-cc-face-icon', face).appendChild(options.identicon(account.address, 28));
      el('span', 'nq-cc-face-label', face).textContent = account.label || i18n.t('shell.account');
    } else if (account) {
      root.dataset.connected = '';
      delete root.dataset.identity;
      const icon = el('span', 'nq-cc-face-icon', face);
      if (options.identicon) icon.appendChild(options.identicon(account.address, 28));
      else icon.innerHTML = PLACEHOLDER_HEX;
      const label = el('span', 'nq-cc-face-label', face);
      label.textContent = shortLabel(account, i18n.t('shell.account'));
      const named = !!((account.address && storedLabel(account.address)) || account.label);
      if (!named && account.address) label.dataset.address = '';
    } else {
      // Signed out the control is the words and nothing else: no wallet glyph,
      // no caret. One shape fleet-wide (Andjroo, 2026-11-11), and with more
      // than one kind of wallet behind it a single glyph would name the wrong one.
      delete root.dataset.connected;
      delete root.dataset.identity;
      const label = el('span', 'nq-cc-face-label', face);
      label.textContent = i18n.t('shell.connectWallet');
      return;
    }
    face.insertAdjacentHTML('beforeend', CARET);
  }

  function renderFaceFlag(): void {
    faceFlag.textContent = '';
    const lang = langOf(i18n.getLanguage());
    faceFlag.setAttribute('aria-label', i18n.t('shell.language'));
    faceFlag.appendChild(buildFlagHex(lang.flag, { size: 24 }));
    faceFlag.insertAdjacentHTML('beforeend', CARET);
  }

  // ---- menu skeleton --------------------------------------------------------
  const menu = el('div', 'nq-cc-menu', root);
  menu.hidden = true;

  // receive + send views (each behind its action button, like the wallet)
  const viewReceive = el('div', 'nq-cc-view-receive', menu);
  const viewQr = el('div', 'nq-cc-view-qr', menu);
  const viewRequest = el('div', 'nq-cc-view-request', menu);
  const viewSend = el('div', 'nq-cc-view-send', menu);
  const viewSendTo = el('div', 'nq-cc-view-sendto', menu);
  const viewLang = el('div', 'nq-cc-view-lang', menu);
  const viewMore = el('div', 'nq-cc-view-more', menu);
  const viewWallets = hasOtherWallets ? el('div', 'nq-cc-view-wallets', menu) : null;
  const viewWallet = hasOtherWallets ? el('div', 'nq-cc-view-wallet', menu) : null;
  const viewMain = el('div', 'nq-cc-view-main', menu);
  // An identity has no address, so none of the views built around one are on
  // the page: they are still built (the code below wires them) but detached,
  // and their openers return early too.
  if (identity) for (const v of [viewReceive, viewQr, viewRequest, viewSendTo, viewSend]) v.remove();

  // Declared before viewHeader and before any sub-view pushes into them, so no
  // const is read from its own temporal dead zone at mount.
  const backLabels: HTMLElement[] = [];
  const shutLabels: HTMLElement[] = [];
  const reportLabels: HTMLElement[] = [];
  // A placeholder is an attribute, so the i18n subscription's tNode pass does
  // not reach it either.
  const messageLabels: HTMLInputElement[] = [];
  const amountLabels: HTMLInputElement[] = [];
  const qrLabels: HTMLElement[] = [];

  /** A sub-view header: a back ARROW on the left, the view's name centred.
   *
   *  The name used to BE the back button ("< Send"), which asked the one
   *  control on the screen to mean two things at once, and the one it looked
   *  like was "send". A title is not an action. The arrow is the action, the
   *  centred name says where you are, and the two stop competing.
   *
   *  Three columns rather than a flex row: the title is centred in the CARD, so
   *  it does not shift by the width of the arrow beside it. */
  function viewHeader(parent: HTMLElement, titleKey: string, onBack: () => void): HTMLElement {
    const head = el('div', 'nq-cc-view-head', parent);
    const btn = el('button', 'nq-cc-back', head);
    btn.type = 'button';
    btn.setAttribute('aria-label', i18n.t('shell.back'));
    btn.insertAdjacentHTML('beforeend', ARROW_BACK);
    const title = el('span', 'nq-cc-view-title', head);
    if (titleKey) tNode(title, titleKey);
    btn.addEventListener('click', onBack);
    // The i18n subscription retranslates tNode content, but an aria-label is an
    // attribute and is not one of those nodes.
    backLabels.push(btn);
    // The wallet gives its sheets both escapes because they are not the same
    // one: back steps up a level, the X dismisses the menu outright. Leaving a
    // view you opened by mistake took two taps before this.
    const shut = el('button', 'nq-cc-shut', head);
    shut.type = 'button';
    shut.setAttribute('aria-label', i18n.t('shell.close'));
    // The glyph lives inside a disc span rather than straight in the button:
    // the button owns the 34px hit area and the disc owns the 17px mark.
    const disc = el('span', 'nq-cc-shut-disc', shut);
    disc.insertAdjacentHTML('beforeend', CROSS);
    shut.addEventListener('click', () => setOpen(false));
    shutLabels.push(shut);
    return title;
  }

  // translatable text registry: node -> i18n key
  const i18nNodes: Array<[HTMLElement, string]> = [];
  function tNode(node: HTMLElement, key: string): void {
    i18nNodes.push([node, key]);
    node.textContent = i18n.t(key);
  }
  /** Re-stated after every language change. The receive view's back label and
   *  chain warning are interpolated per asset, so the plain key-to-text pass
   *  above would overwrite them with the un-suffixed string and blank the
   *  warning. Assigned once the receive view exists. */
  let repaintReceive: () => void = () => {};
  function applyLang(): void {
    for (const [node, key] of i18nNodes) node.textContent = i18n.t(key);
    repaintReceive();
  }

  // ---- signed-out section (hub only) ---------------------------------------
  const signedOut = el('div', 'nq-cc-section nq-cc-when-out nq-cc-when-hub', viewMain);
  const connectBtn = el('button', 'nq-cc-connect', signedOut);
  connectBtn.type = 'button';
  tNode(connectBtn, 'shell.connectWallet');
  connectBtn.addEventListener('click', async () => {
    if (!wallet) return; // language-only: this button is never rendered
    connectBtn.disabled = true;
    connectBtn.textContent = i18n.t('shell.connecting');
    try {
      await wallet.connect();
      setOpen(false);
      connectBtn.textContent = i18n.t('shell.connectWallet');
    } catch {
      connectBtn.textContent = i18n.t('shell.retry');
    } finally {
      connectBtn.disabled = false;
    }
  });
  if (options.onboard) {
    const onboardBtn = el('button', 'nq-cc-onboard', signedOut);
    onboardBtn.type = 'button';
    tNode(onboardBtn, 'shell.newToNimiq');
    onboardBtn.addEventListener('click', () => options.onboard!());
  }
  el('div', 'nq-cc-divider nq-cc-when-out nq-cc-when-hub', viewMain);

  // ---- mini wallet block (hub + connected) ---------------------------------
  const walletSection = el('div', 'nq-cc-section nq-cc-wallet nq-cc-when-connected nq-cc-when-hub', viewMain);
  const accountRow = el('div', 'nq-cc-account', walletSection);
  const identiconSlot = el('span', 'nq-cc-identicon', accountRow);
  // the name IS the rename affordance (tap to edit) — always on, local-first.
  // Not for an identity: the rename is stored under the address, and there is
  // no address to key it on.
  let nameEl: HTMLElement;
  if (identity) {
    nameEl = el('span', 'nq-cc-name', accountRow);
  } else {
    const btn = el('button', 'nq-cc-name', accountRow);
    btn.type = 'button';
    btn.addEventListener('click', () => startRename(btn));
    nameEl = btn;
  }
  const balanceStack = el('div', 'nq-cc-balance', accountRow);
  balanceStack.hidden = true;
  // "Available N NIM" is ONE grid item, so the fiat figure alone sets the
  // width of the column beside the name and the name keeps its room.
  const balanceAvail = el('span', 'nq-cc-balance-avail', balanceStack);
  const balanceLabel = el('span', 'nq-cc-balance-label', balanceAvail);
  tNode(balanceLabel, 'shell.available');
  balanceAvail.append(' ');
  const balanceNim = el('span', 'nq-cc-balance-nim', balanceAvail);
  const balanceFiat = el('span', 'nq-cc-balance-fiat', balanceStack);
  // Under the row, not in the stack: a long stake in the stack widened it and
  // pushed the account name down to two letters.
  const balanceStaked = el('div', 'nq-cc-balance-staked', accountRow);
  balanceStaked.hidden = true;

  // Multi-asset: the per-asset stack sits under the account row and above the
  // action bar, and the account row's figure becomes the fiat total. Mounted
  // once here rather than per render, so balances survive a name change.
  let assetList: AssetListHandle | null = null;
  if (hasAssets) {
    assetList = mountAssetList(walletSection, {
      assets: options.assets!,
      fiatTicker: () => fiatTicker,
      rate: hasFiat
        ? (asset) => options.fiat!.rate(fiatTicker, asset)
        : undefined,
      // The corner reads on menu-open (refreshBalance below), so it opts out of
      // the list's own mount read. Leaving it on would hit a Polygon RPC on
      // every page load of every app, for a panel most visitors never open.
      autoRefresh: false,
      injectStyles: options.injectStyles,
      ...(options.styleNonce ? { styleNonce: options.styleNonce } : {}),
      // Tapping a row receives THAT asset. Only offered when the receive flow
      // is on at all, so `receive: false` does not leave rows that look
      // pressable and do nothing.
      onSelect: showReceive ? (asset) => openReceive(asset) : undefined,
    });
  }

  function startRename(btn: HTMLElement): void {
    if (btn.querySelector('input')) return;
    const current = btn.textContent ?? '';
    btn.textContent = '';
    const inp = document.createElement('input');
    inp.className = 'nq-cc-name-input';
    inp.value = current;
    inp.maxLength = 24;
    btn.appendChild(inp);
    inp.focus();
    inp.select();
    const commit = (): void => {
      const value = inp.value.trim() || current;
      btn.textContent = value;
      if (value !== current) {
        if (wallet?.account) setStoredLabel(wallet.account.address, value);
        renderFace();
        if (options.onRename) void options.onRename(value);
      }
    };
    inp.addEventListener('blur', commit);
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') inp.blur();
      if (e.key === 'Escape') { inp.value = current; inp.blur(); }
    });
  }

  // action bar (wallet MobileActionBar order: Receive LEFT, Send RIGHT, scan).
  // Send is ALWAYS there: the built-in send view makes the menu a real mini
  // wallet (recipient + amount here, the wallet only for the approval); an
  // options.send override redirects it to an app-specific flow instead.
  // An identity has nothing to send from or receive to, so it gets no bar.
  if (!identity) {
    const actions = el('div', 'nq-cc-actions', walletSection);
    if (showReceive) {
      const btn = el('button', 'nq-cc-receive', actions);
      btn.type = 'button';
      btn.insertAdjacentHTML('beforeend', ARROW.replace('%CLS%', 'nq-cc-arrow-down'));
      const span = el('span', undefined, btn);
      tNode(span, 'shell.receive');
      btn.addEventListener('click', () => openReceive());
    }
    {
      const btn = el('button', 'nq-cc-send', actions);
      btn.type = 'button';
      btn.insertAdjacentHTML('beforeend', ARROW.replace('%CLS%', 'nq-cc-arrow-up'));
      const span = el('span', undefined, btn);
      tNode(span, 'shell.send');
      btn.addEventListener('click', () => {
        if (options.send) {
          // app override CLOSES the menu — its handoff happens underneath,
          // and an open menu on top reads as a dead button
          setOpen(false);
          options.send();
        } else {
          openSend();
        }
      });
    }
    if (options.scan) {
      const btn = el('button', 'nq-cc-scan', actions);
      btn.type = 'button';
      btn.setAttribute('aria-label', 'Scan QR code');
      btn.insertAdjacentHTML('beforeend', SCAN_QR);
      btn.addEventListener('click', () => { setOpen(false); options.scan!(); });
    }
  }
  el('div', 'nq-cc-divider nq-cc-when-connected nq-cc-when-hub', viewMain);

  // ---- identity rows (the host's own actions for the account) ---------------
  if (identity && identity.rows.length) {
    const rows = el('div', 'nq-cc-section nq-cc-identity-rows nq-cc-when-connected nq-cc-when-hub', viewMain);
    for (const item of identity.rows) {
      const row = el('button', 'nq-cc-row', rows);
      row.type = 'button';
      el('span', 'nq-cc-strong', row).textContent = item.label;
      row.addEventListener('click', () => {
        item.onSelect();
        setOpen(false);
      });
    }
    el('div', 'nq-cc-divider nq-cc-when-connected nq-cc-when-hub', viewMain);
  }

  // ---- no cashlink row here any more ---------------------------------------
  // It lives in ONE place, the send step-one footer, which is where the wallet
  // has it and for the wallet's reason: a cashlink is what you make when you
  // have no address to send to, which is exactly the question that footer asks
  // ("Address unavailable?"). The same action on a main-menu row AND under the
  // send field was two doors to one room (Andrew, 2026-09-16: "we could just
  // have that cash link creation in one place").
  //
  // `createCashlink` is unchanged as an option, so no app has to edit anything.

  // ---- other wallets (EVM browser wallets + MenuWallets) -------------------
  // Under the Nimiq connect when signed out, under the wallet block when
  // connected. No nq-cc-when-* gate: these accounts are unrelated to Nimiq.
  let evmSection: EvmSectionHandle | null = null;
  let walletsBack: HTMLButtonElement | null = null;
  let walletBack: HTMLButtonElement | null = null;
  function openWallets(): void {
    root.classList.add('nq-cc-show-wallets');
    walletsBack?.focus();
  }
  function closeWallets(returnFocus = true): void {
    root.classList.remove('nq-cc-show-wallets');
    evmSection?.cancelConnect();
    if (returnFocus) evmSection?.focusAdd();
  }
  function openWalletView(): void {
    root.classList.add('nq-cc-show-wallet');
    walletBack?.focus();
  }
  function closeWallet(returnFocus = true): void {
    const prior = evmSection?.openWalletKey() ?? null;
    root.classList.remove('nq-cc-show-wallet');
    evmSection?.closeViews();
    if (returnFocus && prior) evmSection?.focusWallet(prior);
  }
  if (hasOtherWallets && viewWallets && viewWallet) {
    viewHeader(viewWallets, 'shell.addWallet', () => closeWallets(true));
    walletsBack = viewWallets.querySelector('.nq-cc-back') as HTMLButtonElement;
    const walletsBody = el('div', 'nq-cc-section', viewWallets);

    const walletTitle = viewHeader(viewWallet, '', () => closeWallet(true));
    walletBack = viewWallet.querySelector('.nq-cc-back') as HTMLButtonElement;
    const walletBody = el('div', 'nq-cc-section', viewWallet);

    const evmDivider = el('div', 'nq-cc-divider', viewMain);
    evmSection = mountEvmSection(viewMain, {
      evm,
      wallets: extraWallets,
      i18n,
      glyph: WALLET_ICON,
      ...styleOpts,
      walletsHost: walletsBody,
      walletHost: walletBody,
      walletTitle,
      hasNimiqAccount: () => !!wallet?.account,
      isMenuOpen: () => menu.hidden === false,
      onOpenAdd: openWallets,
      onOpenWallet: openWalletView,
      onCloseWallet: (reason) => {
        root.classList.remove('nq-cc-show-wallet');
        if (reason === 'disconnect' && menu.hidden === false) evmSection?.focusAdd();
      },
      onConnected: (key) => {
        if (menu.hidden !== false) return;
        if (!root.classList.contains('nq-cc-show-wallets')) return;
        root.classList.remove('nq-cc-show-wallets');
        evmSection?.focusWallet(key);
      },
      onVisibilityChange: (visible) => {
        evmDivider.hidden = !visible;
      },
      onReceive: showReceive ? (asset) => openReceive(asset) : undefined,
      // A receive view left open on a wallet whose account changed or left is
      // now showing an address that is no longer connected.
      onAccountChange: (key) => {
        if (receiveAsset && evmSection?.owns(receiveAsset, key)) dropReceive();
      },
    });
    // Put the divider right after the wallet section.
    viewMain.appendChild(evmDivider);
    evmDivider.hidden = !evmSection.hasContent();
    // Silent: eth_accounts never prompts. A visitor who connected before sees
    // their account without tapping anything.
    if (evm) void evm.restore();
  }

  // ---- icon strip (bottom of main view) -------------------------------------
  // Everything below the wallet sections collapses into one equal-width icon
  // strip; Language and More open their own sub-views.
  const reportBug: ReportBugOptions | (() => void) | undefined =
    options.reportBug === false ? undefined
      : options.reportBug ?? defaultReportBug();
  // installReportCapture must run at mount: by the time someone taps Report
  // the error they are reporting has already happened.
  if (typeof reportBug === 'object' && reportBug.bot) {
    installReportCapture(reportBug.bot.service ?? 'https://bot.nimiq.tech');
  }
  const showSwitch = !!wallet && !identity && options.switchAccount !== false;
  // Rate this app: derived from the hostname like the reporter, and only with
  // a wallet that can sign (identity accounts have no address to sign as).
  const rateApp = wallet && !identity
    ? resolveRateApp(options.rateApp, typeof window !== 'undefined' && window.location ? window.location.hostname : null)
    : null;
  const menuRows = wallet && !identity ? options.menuRows ?? [] : [];

  const strip = el('div', 'nq-cc-strip', viewMain);

  // 1. Language cell
  const langCell = el('button', 'nq-cc-cell nq-cc-cell-lang', strip);
  langCell.type = 'button';
  const langFlagSlot = el('span', 'nq-cc-cell-icon', langCell);
  langFlagSlot.setAttribute('aria-hidden', 'true');
  const langValue = el('span', 'nq-cc-cell-label', langCell);
  langCell.addEventListener('click', () => openLang(false));

  // 2. Dark / Light cell (only when option is passed). It names what a tap does:
  // moon and "Dark" on a light site, sun and "Light" on a dark one.
  let darkCell: HTMLButtonElement | null = null;
  let darkIcon: HTMLElement | null = null;
  let darkLabel: HTMLElement | null = null;
  if (options.darkMode) {
    darkCell = el('button', 'nq-cc-cell nq-cc-cell-dark', strip);
    darkCell.type = 'button';
    darkIcon = el('span', 'nq-cc-cell-icon', darkCell);
    darkIcon.setAttribute('aria-hidden', 'true');
    darkLabel = el('span', 'nq-cc-cell-label', darkCell);
    darkCell.addEventListener('click', () => {
      options.darkMode!.onToggle();
      // A host that remounts the menu on a theme change has removed this one.
      const reread = (): void => { if (root.isConnected) syncDark(); };
      reread();
      // A Vue or React host updates its state after this tap, so read once more.
      setTimeout(reread, 0);
    });
  }
  function syncDark(): void {
    if (!darkCell || !darkIcon || !darkLabel || !options.darkMode) return;
    const isDark = !!options.darkMode.isDark();
    darkIcon.innerHTML = isDark ? SUN_ICON : MOON_ICON;
    darkLabel.textContent = i18n.t(isDark ? 'shell.light' : 'shell.dark');
    darkCell.setAttribute('aria-label', i18n.t(isDark ? 'shell.lightMode' : 'shell.darkMode'));
  }

  // 3. Report cell (only when reportBug resolves; ungated by wallet state)
  let reportCell: HTMLButtonElement | null = null;
  if (reportBug) {
    const row = el('button', 'nq-cc-cell nq-cc-cell-report nq-cc-report', strip);
    row.type = 'button';
    row.setAttribute('aria-label', i18n.t('shell.reportBug'));
    reportLabels.push(row);
    const glyph = el('span', 'nq-cc-cell-icon', row);
    glyph.setAttribute('aria-hidden', 'true');
    glyph.insertAdjacentHTML('beforeend', BUG_ICON);
    const label = el('span', 'nq-cc-cell-label', row);
    tNode(label, 'shell.reportShort');
    row.addEventListener('click', () => {
      // Close first: the sheet lands on top, and a menu left open underneath
      // shows through its scrim.
      setOpen(false);
      const target = reportBug;
      if (typeof target === 'function') target();
      // Forward the brand: the sheet portals to body, so it cannot inherit the
      // vars stamped on this root and has to be handed them.
      else openReportBugSheet(document, i18n, options.theme ? { ...target, theme: target.theme ?? options.theme } : target, styleOpts);
    });
    reportCell = row;
  }

  // 4. More cell (hidden when nothing inside More is visible)
  const moreCell = el('button', 'nq-cc-cell nq-cc-cell-more', strip);
  moreCell.type = 'button';
  const moreIcon = el('span', 'nq-cc-cell-icon', moreCell);
  moreIcon.setAttribute('aria-hidden', 'true');
  moreIcon.insertAdjacentHTML('beforeend', GEAR_ICON);
  const moreLabel = el('span', 'nq-cc-cell-label', moreCell);
  tNode(moreLabel, 'shell.more');
  moreCell.addEventListener('click', () => openMore());

  // ---- testnet footer (stays below the strip on main view) ------------------
  el('div', 'nq-cc-divider nq-cc-net-divider', viewMain);
  const netFooter = el('div', 'nq-cc-footer nq-cc-net-footer', viewMain);
  const netGroup = el('span', 'nq-cc-net-group', netFooter);
  const netLabel = el('span', undefined, netGroup);
  tNode(netLabel, 'shell.network');
  const badge = el('span', 'nq-cc-badge', netGroup);
  badge.textContent = 'Testnet';

  // ---- language sub-view ----------------------------------------------------
  let langCloseTimer: number | undefined;
  viewHeader(viewLang, 'shell.language', () => closeLang(true));
  const langBack = viewLang.querySelector('.nq-cc-back') as HTMLButtonElement;
  const langGridWrap = el('div', 'nq-cc-grid-wrap', viewLang);
  const langGrid = el('div', 'nq-cc-grid nq-cc-cols-2', langGridWrap);
  wireScrollFade(langGridWrap, langGrid);
  langGrid.setAttribute('role', 'listbox');
  langGrid.setAttribute('aria-label', i18n.t('shell.language'));

  const langCards = new Map<string, HTMLButtonElement>();
  for (const lang of languages) {
    const card = el('button', 'nq-cc-card', langGrid);
    card.type = 'button';
    card.setAttribute('role', 'option');
    const art = el('span', 'nq-cc-card-art', card);
    art.appendChild(buildFlagHex(lang.flag, { size: 26 }));
    const name = el('span', 'nq-cc-card-name', card);
    name.textContent = nativeName(lang);
    card.addEventListener('click', () => {
      i18n.setLanguage(lang.id);
      if (langCloseTimer !== undefined) window.clearTimeout(langCloseTimer);
      langCloseTimer = window.setTimeout(() => {
        langCloseTimer = undefined;
        if (!root.classList.contains('nq-cc-show-lang')) return;
        if (langBack.hidden) setOpen(false);
        else closeLang(true);
      }, 260);
    });
    langCards.set(lang.id, card);
  }

  function openLang(auto = false): void {
    langBack.hidden = auto;
    root.classList.add('nq-cc-show-lang');
    if (!auto) langBack.focus();
  }
  function closeLang(returnFocus = true): void {
    if (langCloseTimer !== undefined) { window.clearTimeout(langCloseTimer); langCloseTimer = undefined; }
    root.classList.remove('nq-cc-show-lang');
    if (returnFocus) langCell.focus();
  }

  function renderLangValue(): void {
    const lang = langOf(i18n.getLanguage());
    const name = nativeName(lang);
    langFlagSlot.textContent = '';
    langFlagSlot.appendChild(buildFlagHex(lang.flag, { size: 24 }));
    langValue.textContent = name;
    langCell.setAttribute('aria-label', `${i18n.t('shell.language')}: ${name}`);
    for (const [id, card] of langCards) {
      const active = id === lang.id;
      card.classList.toggle('nq-cc-current', active);
      card.setAttribute('aria-selected', String(active));
    }
  }

  // ---- more sub-view --------------------------------------------------------
  viewHeader(viewMore, 'shell.more', () => closeMore(true));
  const moreBack = viewMore.querySelector('.nq-cc-back') as HTMLButtonElement;

  function openMore(): void {
    root.classList.add('nq-cc-show-more');
    moreBack.focus();
  }
  function closeMore(returnFocus = true): void {
    root.classList.remove('nq-cc-show-more');
    if (returnFocus) moreCell.focus();
  }

  // ---- fiat accordion (inside More; needs fiat feed) ------------------------
  let fiatFlagSlot: HTMLElement | null = null;
  let fiatValue: HTMLElement | null = null;
  const fiatCards = new Map<string, HTMLButtonElement>();
  if (hasFiat) {
    // With a balance the row belongs to the signed-in block and follows it.
    // Without one there is nothing to be signed in TO, so it is always visible.
    const gate = hasBalance ? ' nq-cc-when-connected' : '';
    const section = el('div', `nq-cc-section${gate}`, viewMore);
    const acc = el('button', 'nq-cc-acc', section);
    acc.type = 'button';
    acc.setAttribute('aria-expanded', 'false');
    const label = el('span', 'nq-cc-label', acc);
    tNode(label, 'shell.amountsIn');
    const valueWrap = el('span', 'nq-cc-acc-value', acc);
    fiatFlagSlot = el('span', undefined, valueWrap);
    fiatValue = el('span', 'nq-cc-strong', valueWrap);
    acc.insertAdjacentHTML('beforeend', CARET);
    const body = el('div', 'nq-cc-acc-body', section);
    const wrap = el('div', 'nq-cc-grid-wrap', body);
    const grid = el('div', 'nq-cc-grid nq-cc-cols-3', wrap);
    wireScrollFade(wrap, grid);
    grid.setAttribute('role', 'listbox');
    grid.setAttribute('aria-label', i18n.t('shell.amountsIn'));
    for (const ticker of options.fiat!.currencies) {
      const card = el('button', 'nq-cc-card', grid);
      card.type = 'button';
      card.setAttribute('role', 'option');
      const art = el('span', 'nq-cc-card-art', card);
      const flag = FIAT_FLAGS[ticker];
      if (flag) art.appendChild(buildFlagHex(flag, { size: 26 }));
      const tick = el('span', 'nq-cc-card-ticker', card);
      tick.textContent = ticker;
      card.addEventListener('click', () => {
        if (ticker === fiatTicker) { window.setTimeout(() => collapse(acc, body), 260); return; }
        fiatTicker = ticker;
        try { localStorage.setItem(FIAT_STORE_KEY, ticker); } catch { /* ignore */ }
        renderFiatValue();
        if (hasBalance) void refreshBalance(true);
        options.fiat!.onChange?.(ticker);
        window.setTimeout(() => collapse(acc, body), 260);
      });
      fiatCards.set(ticker, card);
    }
    wireAccordion(acc, body);
  }

  function renderFiatValue(): void {
    if (!fiatFlagSlot || !fiatValue) return;
    fiatFlagSlot.textContent = '';
    const flag = FIAT_FLAGS[fiatTicker];
    if (flag) fiatFlagSlot.appendChild(buildFlagHex(flag, { size: 24 }));
    fiatValue.textContent = fiatTicker;
    for (const [ticker, card] of fiatCards) {
      const active = ticker === fiatTicker;
      card.classList.toggle('nq-cc-current', active);
      card.setAttribute('aria-selected', String(active));
    }
  }

  // ---- Open in Nimiq Pay (hub only, inside More) ----------------------------
  const fiatDivider = hasFiat && options.openInPay
    ? el('div', `nq-cc-divider nq-cc-when-hub${hasBalance ? ' nq-cc-when-connected' : ''}`, viewMore)
    : null;
  if (options.openInPay) {
    const row = el('button', 'nq-cc-row nq-cc-when-hub', viewMore);
    row.type = 'button';
    row.insertAdjacentHTML('beforeend', goldHex());
    const label = el('span', 'nq-cc-strong', row);
    tNode(label, 'shell.openInPay');
    row.addEventListener('click', () => {
      setOpen(false);
      const target = options.openInPay!;
      window.location.href = typeof target === 'function' ? target() : target;
    });
  }

  // ---- menuRows, switch account, Rate this app (inside More) ----------------
  const hasActionsAbove = hasFiat || !!options.openInPay;
  const hasActions = menuRows.length > 0 || showSwitch || !!rateApp;
  const actionsDivider = hasActionsAbove && hasActions
    ? el(
      'div',
      `nq-cc-divider${rateApp || menuRows.some((m) => m.signedOut) ? '' : menuRows.length ? ' nq-cc-when-connected' : ' nq-cc-when-connected nq-cc-when-hub'}`,
      viewMore,
    )
    : null;

  for (const item of menuRows) {
    const row = el('button', `nq-cc-row nq-cc-app-row${item.signedOut ? '' : ' nq-cc-when-connected'}`, viewMore);
    row.type = 'button';
    const glyph = el('span', 'nq-cc-cashlink-slot', row);
    glyph.setAttribute('aria-hidden', 'true');
    if (item.icon) glyph.insertAdjacentHTML('beforeend', item.icon);
    el('span', 'nq-cc-strong', row).textContent = item.label;
    row.addEventListener('click', () => {
      setOpen(false);
      // Nimiq Pay shows the flag button in place of the wallet face.
      (root.dataset.mode === 'miniapp' ? faceFlag : face).focus();
      item.onSelect();
    });
  }

  // Connecting again IS the switcher: chooseAddress reopens the Hub's own
  // account picker, which is the right screen for this and one we do not have
  // to build. There is deliberately no in-menu account list, because a fleet
  // app cannot enumerate the user's accounts (LIST is not third-party callable)
  // and a worse copy of a screen the Hub already ships is not worth owning.
  //
  // Hub only. Inside Nimiq Pay the account is the host wallet's, not ours.
  if (showSwitch) {
    const switchRow = el('button', 'nq-cc-row nq-cc-switch nq-cc-when-connected nq-cc-when-hub', viewMore);
    switchRow.type = 'button';
    // Same glyph slot every other row uses so the label column stays aligned.
    const switchGlyph = el('span', 'nq-cc-cashlink-slot', switchRow);
    switchGlyph.insertAdjacentHTML('beforeend', SWITCH_ICON);
    const switchLabel = el('span', 'nq-cc-strong', switchRow);
    tNode(switchLabel, 'shell.switchAccount');
    switchRow.addEventListener('click', async () => {
      setOpen(false);
      try {
        // Cancelling the Hub picker resolves null and MUST be a no-op: the
        // current account stays connected.
        await wallet!.connect();
      } catch {
        /* the picker was dismissed, or the popup was blocked. Either way the
           account we already had is still the account we have. */
      }
    });
  }

  // No nq-cc-when-* gate: signed out, Send asks for a wallet instead of the row
  // vanishing, and inside Nimiq Pay the ambient account signs.
  if (rateApp) {
    const row = el('button', 'nq-cc-row nq-cc-rate', viewMore);
    row.type = 'button';
    const glyph = el('span', 'nq-cc-cashlink-slot', row);
    glyph.insertAdjacentHTML('beforeend', STAR_ICON);
    const label = el('span', 'nq-cc-strong', row);
    tNode(label, 'shell.rateApp');
    row.addEventListener('click', () => {
      setOpen(false);
      openRateAppSheet(document, i18n, wallet!, options.theme ? { ...rateApp, theme: rateApp.theme ?? options.theme } : rateApp, styleOpts);
    });
  }

  // ---- Disconnect footer (inside More) --------------------------------------
  const moreFooterDivider = el('div', 'nq-cc-divider nq-cc-footer-divider nq-cc-when-connected nq-cc-when-hub', viewMore);
  const moreFooter = el('div', 'nq-cc-footer nq-cc-more-footer nq-cc-when-connected nq-cc-when-hub', viewMore);
  const disconnectBtn = el('button', 'nq-cc-disconnect nq-cc-when-connected nq-cc-when-hub', moreFooter);
  disconnectBtn.type = 'button';
  tNode(disconnectBtn, 'shell.disconnect');
  disconnectBtn.addEventListener('click', () => {
    wallet?.disconnect();
    setOpen(false);
  });

  function syncMore(): void {
    const isHub = root.dataset.mode !== 'miniapp';
    const connected = root.hasAttribute('data-connected');
    const fiatVisible = hasFiat && (!hasBalance || connected);
    const openInPayVisible = !!options.openInPay && isHub;
    const menuRowsVisible = menuRows.some((m) => connected || m.signedOut);
    const switchVisible = showSwitch && connected && isHub;
    const rateVisible = !!rateApp;
    const disconnectVisible = !!wallet && connected && isHub;
    const anyActions = menuRowsVisible || switchVisible || rateVisible;
    const anyAboveDisconnect = fiatVisible || openInPayVisible || anyActions;

    moreCell.hidden = !(anyAboveDisconnect || disconnectVisible);
    if (fiatDivider) fiatDivider.hidden = !(fiatVisible && openInPayVisible);
    if (actionsDivider) actionsDivider.hidden = !((fiatVisible || openInPayVisible) && anyActions);
    moreFooterDivider.hidden = !(anyAboveDisconnect && disconnectVisible);
    moreFooter.hidden = !disconnectVisible;
  }

  /** Close Language, More, and wallet sub-views without moving focus. */
  function leaveStripViews(): void {
    closeLang(false);
    closeMore(false);
    closeWallets(false);
    closeWallet(false);
  }

  /** With Language as the only thing in the menu, show the languages at once.
   *  Never in Hub mode: Connect and the wallet block live on the main view. The
   *  other-chain wallets and the Testnet badge keep the main view too. Also run
   *  on an account change, which can add or remove the More cell while open. */
  function syncLanguageOnly(): void {
    const only = root.dataset.mode === 'miniapp' && !evmSection?.hasContent() && options.network !== 'test'
      && !darkCell && !reportCell && moreCell.hidden;
    if (only) openLang(true);
    else if (langBack.hidden) { closeLang(false); langBack.hidden = false; }
  }

  // ---- transaction history ------------------------------------------------
  // Its recent rows land at the END of the wallet block, under the action bar;
  // its two sub-views hang off the card like receive's. Built here, after the
  // header helper's arrays exist, because it uses that helper.
  const history: HistoryViewHandle | null = historyFetch
    ? mountHistoryView({
      root,
      menu,
      slot: walletSection,
      i18n,
      fetch: historyFetch,
      address: () => wallet?.account?.address ?? null,
      ...(options.identicon ? { identicon: options.identicon } : {}),
      placeholder: PLACEHOLDER_HEX,
      ...(options.contacts ? { contacts: () => options.contacts!.list() } : {}),
      ...(hasFiat ? {
        fiat: async () => {
          const rate = await options.fiat!.rate(fiatTicker);
          return rate === null ? null : { rate, ticker: fiatTicker };
        },
      } : {}),
      network: options.network ?? 'main',
      header: viewHeader,
    })
    : null;

  // ---- receive view content -------------------------------------------------
  // The title carries the asset when one is being received, so repaintReceive
  // holds it: "Receive USDC" rather than a bare "Receive" over a Polygon address.
  const receiveTitle = viewHeader(
    viewReceive, 'shell.receive', () => root.classList.remove('nq-cc-show-receive'),
  );
  // No divider under the title on this sheet, or the QR and request ones: the
  // wallet's sheets have no rule there, and ours both drew a line it does not
  // have and pushed the subtitle 32px down where the wallet leaves 12.
  // The main menu keeps its dividers; those separate SECTIONS, not a title.
  //
  // The wallet's own one-line instruction. Receive is the one view where the
  // user's job is not on the screen: everything here is READ and handed to
  // someone else, so the line that says so is not decoration.
  const receiveSub = el('p', 'nq-cc-view-sub', viewReceive);
  tNode(receiveSub, 'shell.receiveSub');
  const receiveBody = el('div', 'nq-cc-receive-body', viewReceive);
  // The hero is the IDENTICON, which is the wallet's own hierarchy and the
  // right one: the face is what tells the sender at a glance that they have the
  // correct person, and 36 characters is not something anybody reads back.
  //
  // It needs `identicon` wired. Without one, the QR stays the hero exactly as
  // before, because the alternative is a placeholder hexagon that claims an
  // identity it cannot show, and because nineteen apps must not silently lose
  // the one graphic on this screen a camera can read.
  const receiveHero = el('div', 'nq-cc-receive-hero', receiveBody);
  receiveHero.hidden = true;
  const qrSlot = el('div', 'nq-cc-qr', receiveBody);
  const copyWrap = el('span', 'nq-cc-copy-wrap', receiveBody);
  const addressBtn = el('button', 'nq-cc-address', copyWrap);
  addressBtn.type = 'button';
  addressBtn.title = i18n.t('shell.copyAddress');
  const copyTip = el('span', 'nq-cc-copy-tooltip', copyWrap);
  copyTip.setAttribute('aria-hidden', 'true');
  tNode(copyTip, 'shell.copied');
  // No "Tap the address to copy". The wallet does not carry one, and the
  // Copied tooltip already confirms the tap, so the line explained a thing the
  // interface says for itself and left a stranded grey sentence under the
  // plate doing it.
  //
  // The footer is the wallet's: a Create request link pill, with the QR glyph
  // to its right.
  const receiveFoot = el('div', 'nq-cc-receive-foot', receiveBody);
  receiveFoot.hidden = true;
  const requestOpen = el('button', 'nq-cc-request-open', receiveFoot);
  requestOpen.type = 'button';
  tNode(requestOpen, 'shell.requestLink');
  requestOpen.addEventListener('click', () => openRequest());
  const qrOpen = el('button', 'nq-cc-qr-open', receiveFoot);
  qrOpen.type = 'button';
  qrOpen.setAttribute('aria-label', i18n.t('shell.showQr'));
  qrOpen.insertAdjacentHTML('beforeend', QR_GLYPH);
  qrOpen.addEventListener('click', () => root.classList.add('nq-cc-show-qr'));
  qrLabels.push(qrOpen);
  // The wrong-chain guard. Below the address rather than above it, because it
  // is the last thing read before the address is copied, and it is only ever
  // filled for a specific asset (the account's own NIM address needs no
  // warning, and a warning on every screen is a warning nobody reads).
  const netWarn = el('p', 'nq-cc-net-warn', receiveBody);
  netWarn.hidden = true;

  // ---- the QR sheet -------------------------------------------------------
  // Its own view, titled for the asset, the way the wallet's "NIM Address"
  // sheet is. Back returns to receive rather than dismissing outright, which is
  // one better than the wallet: its sheet offers only the X.
  const qrTitle = viewHeader(
    viewQr, 'shell.addressSheet', () => root.classList.remove('nq-cc-show-qr'),
  );

  const qrBody = el('div', 'nq-cc-qr-body', viewQr);
  const qrBig = el('div', 'nq-cc-qr', qrBody);
  const qrLine = el('p', 'nq-cc-qr-line', qrBody);
  const qrScan = el('p', 'nq-cc-qr-scan', qrBody);

  /** First three blocks, an ellipsis, last three. The wallet elides the middle
   *  rather than the tail: the ends are the halves a person recognises as their
   *  own, and a trailing "..." hides exactly the part that differs between two
   *  addresses starting the same way. */
  function elideAddress(compact: string): string {
    const blocks = compact.toUpperCase().match(/.{1,4}/g) ?? [compact];
    if (blocks.length <= 4) return blocks.join(' ');
    return `${blocks.slice(0, 2).join(' ')} \u2022\u2022\u2022 ${blocks.slice(-2).join(' ')}`;
  }

  // ---- the request-link sheet ---------------------------------------------
  const requestTitle = viewHeader(
    viewRequest, 'shell.requestTitle', () => root.classList.remove('nq-cc-show-request'),
  );

  const requestBody = el('div', 'nq-cc-request-body', viewRequest);
  const requestAmountLabel = el('label', 'nq-cc-field-label', requestBody);
  tNode(requestAmountLabel, 'shell.amount');
  const requestAmountRow = el('div', 'nq-cc-amount-row', requestBody);
  const requestAmount = el('input', 'nq-cc-input', requestAmountRow);
  requestAmount.placeholder = '0';
  requestAmount.inputMode = 'decimal';
  requestAmount.autocomplete = 'off';
  const requestSuffix = el('span', 'nq-cc-amount-suffix', requestAmountRow);
  requestSuffix.textContent = 'NIM';
  // An empty amount is not an incomplete form, it is a request for any amount,
  // which is how you say "pay me" without naming a price. Said out loud so the
  // empty field does not read as something waiting to be filled.
  const requestHint = el('p', 'nq-cc-request-hint', requestBody);
  tNode(requestHint, 'shell.anyAmount');
  const requestLinkOut = el('p', 'nq-cc-request-link', requestBody);
  const requestCopyWrap = el('span', 'nq-cc-copy-wrap', requestBody);
  const requestCopy = el('button', 'nq-cc-request-copy', requestCopyWrap);
  requestCopy.type = 'button';
  tNode(requestCopy, 'shell.copyLink');
  const requestCopyTip = el('span', 'nq-cc-copy-tooltip', requestCopyWrap);
  requestCopyTip.setAttribute('aria-hidden', 'true');
  tNode(requestCopyTip, 'shell.copied');

  /** The link the Copy button will put on the clipboard. Recomputed as the
   *  amount is typed, so what is shown is always what gets copied. */
  function renderRequestLink(): void {
    const address = receiveAddress ?? wallet?.account?.address;
    if (!address) return;
    const nim = Number(requestAmount.value.replace(',', '.'));
    const luna = Number.isFinite(nim) && nim > 0 ? nimToLuna(nim) : 0n;
    requestLinkOut.textContent = nimiqRequestLink(address, {
      amountLuna: luna,
      basePath: options.requestLinkBase,
    });
  }
  requestAmount.addEventListener('input', renderRequestLink);

  function openRequest(): void {
    if (identity) return;
    if (!wallet?.account) return;
    requestAmount.value = '';
    renderRequestLink();
    requestTitle.textContent = i18n.t('shell.requestTitle', { ticker: 'NIM' });
    root.classList.add('nq-cc-show-request');
  }

  let requestCopyTimer: ReturnType<typeof setTimeout> | undefined;
  requestCopy.addEventListener('click', () => {
    const link = requestLinkOut.textContent;
    if (!link) return;
    try { void navigator.clipboard.writeText(link); } catch { /* clipboard unavailable */ }
    requestCopyWrap.classList.add('nq-cc-copied');
    clearTimeout(requestCopyTimer);
    requestCopyTimer = setTimeout(() => requestCopyWrap.classList.remove('nq-cc-copied'), 1200);
  });

  /** Whichever address the receive view is currently showing. Defaults to the
   *  account, and is repointed per asset by openReceive. Copy must read THIS,
   *  not the account, or tapping a USDT address copies the NIM one. */
  let receiveAddress: string | null = null;

  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  addressBtn.addEventListener('click', () => {
    const addr = receiveAddress ?? wallet?.account?.address;
    if (!addr) return;
    try { void navigator.clipboard.writeText(addr); } catch { /* clipboard unavailable */ }
    copyWrap.classList.add('nq-cc-copied', 'nq-cc-copied-hold');
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => copyWrap.classList.remove('nq-cc-copied'), 800);
  });
  addressBtn.addEventListener('blur', () => copyWrap.classList.remove('nq-cc-copied-hold'));

  // ---- send view content ----------------------------------------------------
  // "Set Amount", not "Send": the wallet splits this into Send Transaction
  // then Set Amount, and the half this sheet is standing in for is the second.
  // ---- step one: who ------------------------------------------------------
  viewHeader(viewSendTo, 'shell.sendTransaction', () => closeSend());
  const sendToBody = el('div', 'nq-cc-sendto-body', viewSendTo);
  // The identicon still rides the label, and still IS the validity signal: it
  // appears the moment the address is real and goes again if you edit it back
  // into nonsense. Recognising a face beats reading 36 characters back.
  const recipientHead = el('div', 'nq-cc-field-head', sendToBody);
  const recipientIcon = el('span', 'nq-cc-recipient-icon', recipientHead);
  const recipientLabel = el('label', 'nq-cc-eyebrow', recipientHead);
  // Names are OPT-IN. This is the one place the option is read: everything
  // below asks `nameOptions`, so there is no second default to drift from it.
  // Identity mode never reaches this sheet, and gets null either way.
  const nameOptions = identity ? null : resolveNamesOption(options.names);
  tNode(recipientLabel, nameOptions ? 'shell.enterAddressOrName' : 'shell.enterAddress');

  // Nine four-char blocks in a 3x3 grid, the wallet's own send-modal field.
  const recipientWrap = el('div', 'nq-cc-addr-field', sendToBody);
  el('span', 'nq-cc-addr-rules', recipientWrap);
  const recipientInput = el('textarea', 'nq-cc-addr-input', recipientWrap);
  recipientInput.rows = 3;
  recipientInput.placeholder = 'NQ';
  recipientInput.autocomplete = 'off';
  recipientInput.spellcheck = false;
  recipientInput.setAttribute('aria-label', i18n.t('shell.recipient'));
  // Format as they type, and after a paste, which is how most addresses arrive.
  // A name is left as typed: the blocks are an address's shape, and `gaston`
  // upper-cased into `GAST ON` reads as neither.
  recipientInput.addEventListener('input', () => {
    const isName = nameOptions !== null && isNameInput(recipientInput.value);
    recipientWrap.classList.toggle('nq-cc-addr-is-name', isName);
    if (!isName) reformatInPlace(recipientInput);
  });
  // The one way code writes this field. Setting .value fires no input event, so
  // a write that went around this would leave the name row answering for text
  // the field no longer holds. A test fails on any other write.
  function writeRecipient(text: string): void {
    recipientInput.value = text;
    names?.fieldWritten();
  }
  // Enter would add a fourth line to a three-line field.
  recipientInput.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Enter') e.preventDefault();
  });
  // Saved recipients. Chips rather than a dropdown: there are only ever a
  // handful of people you pay repeatedly, and a select would hide them behind a
  // tap while a row of names is readable at a glance.
  //
  // Picking FILLS the field rather than bypassing it, so the address stays on
  // screen and checkable before confirming. Handing an address straight to the
  // signer because a name was tapped removes the last chance to notice it is
  // the wrong one.
  // The band, above the field where the wallet puts it: a saved recipient is a
  // way to SKIP the typing, and an offer to skip work belongs before the work.
  // ALWAYS shown (2026-12-03): with nobody to offer, it holds three empty
  // seats, which is the wallet's own first-run frame.
  const contactsBand = el('div', 'nq-cc-contacts-band', sendToBody);
  const book = el('div', 'nq-cc-book', contactsBand);
  book.insertAdjacentHTML('beforeend', CONTACT_BOOK);
  const bookLabel = el('span', 'nq-cc-book-label', book);
  tNode(bookLabel, 'shell.contacts');
  el('div', 'nq-cc-contacts-rule', contactsBand);
  const contactsRow = el('div', 'nq-cc-contacts', contactsBand);
  sendToBody.insertBefore(contactsBand, recipientHead);

  // The cashlink: the host's hook wins, else the wallet's own (the Hub
  // backend has one, Nimiq Pay does not). One at a time: ignore a second tap
  // until the first settles, and surface clear failures or unknown outcomes
  // with the same messages the send sheet uses.
  let destroyed = false;
  const payGuard = payGuardOf(wallet);
  let cashlinkErrorKey: string | null = null;
  const hasCashlink = Boolean(options.createCashlink ?? wallet?.createCashlink);
  // The footer, which only exists when there is something for it. An
  // "Address unavailable?" that offers nothing is worse than no footer. On a
  // Hub site the wallet's own cashlink means it is always there.
  const sendToFoot = el('div', 'nq-cc-sendto-foot', sendToBody);
  sendToFoot.hidden = !hasCashlink && !options.scan;
  const cashlinkError = el('p', 'nq-cc-send-error', sendToBody);
  function cashlinkFailed(err: unknown): void {
    const outcome = sendErrorOutcome(err);
    if (outcome.state === 'pending') {
      const isRealPending = describeWalletError(err).kind === 'pending';
      setOpen(true);
      leaveStripViews();
      showSendOutcome(isRealPending ? 'pending' : 'unconfirmed');
      root.classList.remove('nq-cc-show-sendto');
      root.classList.add('nq-cc-show-send');
    } else if (outcome.state === 'failed') {
      const f = describeSendFailure(err);
      cashlinkErrorKey = f.hintKey ?? 'shell.sendFailed';
      cashlinkError.textContent = i18n.t(cashlinkErrorKey);
      setOpen(true);
      leaveStripViews();
      root.classList.remove('nq-cc-show-send');
      root.classList.add('nq-cc-show-sendto');
    }
  }
  function runCashlink(): void {
    if (options.createCashlink) {
      if (payGuard.cashlinkInFlight) return;
      setOpen(false);
      const res = options.createCashlink() as unknown;
      if (res && typeof (res as PromiseLike<unknown>).then === 'function') {
        payGuard.cashlinkInFlight = true;
        void Promise.resolve(res).finally(() => { payGuard.cashlinkInFlight = false; });
      }
      return;
    }
    if (!wallet?.createCashlink || payGuard.cashlinkInFlight) return;
    payGuard.cashlinkInFlight = true;
    cashlinkErrorKey = null;
    cashlinkError.textContent = '';
    setOpen(false);
    let p: Promise<void>;
    try {
      p = wallet.createCashlink();
    } catch (err) {
      p = Promise.reject(err);
    }
    void p.then(
      () => {
        payGuard.cashlinkInFlight = false;
        balanceFetchedAt = 0;
      },
      (err) => {
        payGuard.cashlinkInFlight = false;
        if (destroyed) newestMount(payGuard)?.cashlinkFailed(err);
        else cashlinkFailed(err);
      },
    );
  }
  if (hasCashlink) {
    const ask = el('p', 'nq-cc-unavailable', sendToFoot);
    tNode(ask, 'shell.addressUnavailable');
    const pill = el('button', 'nq-cc-request-open', sendToFoot);
    pill.type = 'button';
    tNode(pill, 'shell.createCashlink');
    // Called synchronously inside the tap: the Hub opens its popup before its
    // first await when its client is loaded (openSend warms it), and Safari
    // blocks a popup opened after one.
    pill.addEventListener('click', runCashlink);
  }
  if (options.scan) {
    const scanBtn = el('button', 'nq-cc-scan-open', sendToFoot);
    scanBtn.type = 'button';
    scanBtn.setAttribute('aria-label', 'Scan QR code');
    scanBtn.insertAdjacentHTML('beforeend', SCAN_QR);
    scanBtn.addEventListener('click', () => { setOpen(false); options.scan!(); });
  }

  /** After a send lands, offer to save a recipient the book does not hold.
   *
   *  A prompt() rather than a bespoke sheet, deliberately: naming a contact is
   *  one short string, the send has already succeeded so nothing is at stake,
   *  and a second modal on top of the sent state would be a lot of component
   *  for a rename box. Hosts wanting their own flow leave `add` unwired and
   *  save from their own screens. */
  async function offerToSave(address: string): Promise<void> {
    const add = options.contacts?.add;
    if (!add) return;
    const compact = address.replace(/\s+/g, '').toUpperCase();
    try {
      const known = (await options.contacts!.list()) ?? [];
      if (known.some((c) => c.address.replace(/\s+/g, '').toUpperCase() === compact)) return;
      const label = window.prompt(i18n.t('shell.saveContact'))?.trim();
      if (!label) return;
      await add({ label, address, asset: 'NIM' });
    } catch {
      /* the host's book refused the read or the write. The money already moved,
         so this must never surface as a send failure. */
    }
  }

  /** Fill the recipient field from a face in the band, contact or recent. */
  function pickRecipient(address: string): void {
    writeRecipient(formatAddressBlocks(address));
    validateSend();
    recipientInput.focus();
    // Caret to the START. The grid shows all nine blocks at once now, so
    // this is no longer about scrolling the first ones back into view; it
    // is so the field reads from its beginning, which is the half people
    // actually recognise, rather than parking mid-address.
    recipientInput.setSelectionRange(0, 0);
    advanceToAmount();
  }

  async function renderContacts(): Promise<void> {
    let entries: ShellContact[] = [];
    if (options.contacts) {
      try {
        entries = (await options.contacts.list()) ?? [];
      } catch {
        // The host's address book is the host's problem. A send view that
        // refuses to open because a contacts read failed is worse than one
        // without chips.
        entries = [];
      }
    }
    // Only contacts for the asset being sent. Offering a Polygon address while
    // sending NIM is offering a mistake; an entry with no asset is NIM, which
    // is what the built-in send view moves.
    const usable = entries.filter((c) => (c.asset ?? 'NIM') === 'NIM');
    // THREE, like the wallet's row of recents. A fourth would either shrink the
    // faces past recognising or push the band wider than the card. The host's
    // book first, then the people this account paid from here lately.
    const shown: { label: string; address: string }[] = usable.slice(0, 3);
    const sender = wallet?.account?.address;
    if (sender) {
      for (const recent of readRecents(sender)) {
        if (shown.length >= 3) break;
        if (shown.some((c) => compactAddress(c.address) === recent)) continue;
        // A name the person already gave beats the bare blocks: the host's
        // book first, then a label stored for one of their own accounts.
        const named = usable.find((c) => compactAddress(c.address) === recent);
        shown.push({
          label: named?.label ?? storedLabel(recent) ?? shortAddress(recent),
          address: recent.replace(/(.{4})(?=.)/g, '$1 '),
        });
      }
    }
    contactsRow.textContent = '';
    for (const contact of shown) {
      const chip = el('button', 'nq-cc-contact', contactsRow);
      chip.type = 'button';
      chip.title = contact.address;
      const face = el('span', 'nq-cc-contact-icon', chip);
      if (options.identicon) face.appendChild(options.identicon(contact.address, 40));
      else face.insertAdjacentHTML('beforeend', PLACEHOLDER_HEX);
      const name = el('span', 'nq-cc-contact-name', chip);
      name.textContent = contact.label;
      chip.addEventListener('click', () => pickRecipient(contact.address));
    }
    // Empty seats up to three, never tappable and never read out: there is
    // nobody in them.
    for (let i = shown.length; i < 3; i += 1) {
      const slot = el('span', 'nq-cc-contact-slot', contactsRow);
      slot.setAttribute('aria-hidden', 'true');
      const face = el('span', 'nq-cc-contact-icon', slot);
      face.insertAdjacentHTML('beforeend', PLACEHOLDER_HEX);
      el('span', 'nq-cc-contact-bar', slot);
    }
  }
  let sendInFlight = false;
  let sendStartedAccount: { address: string; label: string } | null = null;
  let sendStartedAddress: string | null = null;
  let sawOtherAccountWhileSending = false;
  let deferredAccountChange = false;
  let sendStaleAccount = false;
  let sentCloseTimer: ReturnType<typeof setTimeout> | undefined;
  const unconfirmedRecipients = payGuard.unconfirmed;

  // ---- step two: how much -------------------------------------------------
  viewHeader(viewSend, 'shell.setAmount', () => {
    if (sendStaleAccount || sendInFlight || viewSend.classList.contains('nq-cc-sent')) { closeSend(); return; }
    // Back goes to the address step, NOT out of the flow: an amount you want
    // to change is a different correction from a recipient you want to change,
    // and losing the address to fix a typo in the number is the worst of both.
    root.classList.remove('nq-cc-show-send');
    root.classList.add('nq-cc-show-sendto');
  });
  const sendBody = el('div', 'nq-cc-send-body', viewSend);
  // BOTH parties, which is the whole reason the wallet can afford a second
  // sheet: by here the recipient is settled, so the screen can spend its room
  // confirming who is paying whom instead of collecting it.
  const parties = el('div', 'nq-cc-parties', sendBody);
  const senderParty = el('div', 'nq-cc-party', parties);
  const senderIcon = el('span', 'nq-cc-party-icon', senderParty);
  const senderName = el('span', 'nq-cc-party-name', senderParty);
  el('span', 'nq-cc-party-dash', parties);
  const recipientParty = el('div', 'nq-cc-party', parties);
  const recipientPartyIcon = el('span', 'nq-cc-party-icon', recipientParty);
  const recipientPartyName = el('span', 'nq-cc-party-name nq-cc-mono', recipientParty);

  // No "Amount" label over the field: the wallet has none, and a large numeral
  // beside a NIM ticker says what it is. The name is on the input for a screen
  // reader instead, and the language switch restates it.
  const amountRow = el('div', 'nq-cc-amount-row nq-cc-amount-hero', sendBody);
  const amountSizer = el('span', 'nq-cc-amount-sizer', amountRow);
  amountSizer.setAttribute('aria-hidden', 'true');
  const amountInput = el('input', 'nq-cc-input', amountRow);
  amountInput.placeholder = '0';
  amountInput.inputMode = 'decimal';
  amountInput.autocomplete = 'off';
  amountInput.setAttribute('aria-label', i18n.t('shell.amount'));
  amountLabels.push(amountInput);
  const amountSuffix = el('span', 'nq-cc-amount-suffix', amountRow);
  amountSuffix.textContent = 'NIM';
  // No fiat line on this step (owner's call, 2026-11-11): the price under the
  // number being typed is a second number to read while choosing the first.
  // The fiat value stays everywhere else it is shown. "Available" takes the
  // slot the wallet's fiat line sits in, centred under the amount.
  const availableHint = el('p', 'nq-cc-send-hint', sendBody);
  // The wallet's public message, which fits now that the amount has a sheet of
  // its own. It rides SendArgs.data, so it is the transaction's own data field
  // and it really does go on chain, which is why the limit below is real.
  const messageInput = el('input', 'nq-cc-message', sendBody);
  messageInput.type = 'text';
  messageInput.autocomplete = 'off';
  messageInput.placeholder = i18n.t('shell.publicMessage');
  messageLabels.push(messageInput);
  // 64 BYTES, not characters: that is Nimiq core's cap in
  // BasicAccount.verifyIncomingTransaction, and a UTF-8 emoji spends four of
  // them. Trimming by length would let a message of 30 emoji through and the
  // node would reject the transaction after the wallet had already asked
  // somebody to sign it.
  messageInput.addEventListener('input', () => {
    while (utf8Bytes(messageInput.value) > 64) {
      messageInput.value = [...messageInput.value].slice(0, -1).join('');
    }
  });
  const sendError = el('p', 'nq-cc-send-error', sendBody);
  const sendConfirm = el('button', 'nq-cc-send-confirm', sendBody);
  sendConfirm.type = 'button';
  tNode(sendConfirm, 'shell.sendNim');
  const sendDone = el('div', 'nq-cc-send-done', viewSend);
  sendDone.insertAdjacentHTML(
    'beforeend',
    '<svg width="36" height="36" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2"/>' +
      '<path d="M7.5 12.5l3 3 6-6.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
  );
  const sendDoneTick = sendDone.firstElementChild as Element;
  const sendDoneLabel = el('span', undefined, sendDone);
  tNode(sendDoneLabel, 'shell.sent');
  // A PENDING answer is a real payment still propagating. It gets the sent
  // view with its own line, never the error line: "Something went wrong"
  // next to a live Send button is how a user pays twice.
  const sendPendingLabel = el('span', 'nq-cc-send-pending', sendDone);
  tNode(sendPendingLabel, 'shell.sendPending');
  sendPendingLabel.hidden = true;
  let sendPendingKey: 'shell.sendPending' | 'shell.sendUnconfirmed' = 'shell.sendPending';

  // 36 chars in Nimiq's base32 alphabet (no I, O, W, Z), NQ + check + 8 blocks
  const NIM_ADDRESS_RE = /^NQ\d{2}[0-9A-HJ-NP-VXY]{32}$/;

  /** Draw (or clear) the recipient identicon. Only ever called with an address
   *  that already passed the shape check, so it never renders a face for
   *  something half-typed: a face appearing early would be read as "this is
   *  who you are paying" while the address is still wrong.
   *
   *  A host that wired no `identicon` renderer gets nothing rather than the
   *  neutral hexagon the account face falls back to. The hexagon is a
   *  PLACEHOLDER, and a placeholder here would say "identity confirmed" while
   *  showing no identity at all. */
  let recipientIconFor = '';
  function renderRecipientIcon(address: string | null): void {
    if (!options.identicon || recipientIconFor === (address ?? '')) return;
    recipientIconFor = address ?? '';
    recipientIcon.textContent = '';
    // visibility, not hidden: the slot holds its width either way, so the label
    // beside it does not jump sideways the moment the address becomes valid.
    recipientIcon.style.visibility = address ? '' : 'hidden';
    if (address) recipientIcon.appendChild(options.identicon(address, 36));
  }
  const compactRecipient = (): string => significantChars(recipientInput.value);
  // Name mode wins over the characters. `@NQ12...` and `NQ12....nim` both spell an
  // address once the punctuation is stripped, and neither is one the sender typed
  // as an address, so neither may move toward paying it.
  // With names off the input handler has already reformatted the text into blocks,
  // so this reads an address there too.
  const recipientIsAddress = (): boolean =>
    !isNameInput(recipientInput.value) && NIM_ADDRESS_RE.test(compactRecipient());
  const amountNim = (): number => {
    const n = Number(amountInput.value.replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  };
  /** Size the amount box to its digits, and shrink the row when they would
   *  not fit. The wallet's AmountInput does the same: the box hugs the number
   *  and the type steps down rather than letting the number scroll out of
   *  sight inside a fixed field.
   *
   *  Every size in the row is in em, so one font-size scales the numeral, the
   *  box, the gap and the ticker together. The sizer is a hidden copy of the
   *  text in the input's own font, because an input does not size to its
   *  value. A row that is not laid out (the view is hidden, or there is no
   *  layout engine) measures 0 and is left alone. Past the 16px floor the box
   *  stops growing at the row's width and the input scrolls, which is still
   *  inside the card. */
  const AMOUNT_PX = 46;
  const AMOUNT_MIN_PX = 16;
  function fitAmount(): void {
    amountSizer.textContent = amountInput.value || amountInput.placeholder;
    amountRow.style.fontSize = '';
    const text = amountSizer.getBoundingClientRect().width;
    const room = amountRow.clientWidth;
    if (!text || !room) return;
    const em = text / AMOUNT_PX;
    // box = text + .24em padding + 2px for the caret; then the gap and ticker
    const need = (em + 0.24 + 0.23) * AMOUNT_PX + 2 + amountSuffix.getBoundingClientRect().width;
    const px = need > room ? Math.max(AMOUNT_MIN_PX, Math.floor(AMOUNT_PX * room / need)) : AMOUNT_PX;
    if (px !== AMOUNT_PX) amountRow.style.fontSize = px + 'px';
    amountInput.style.width = 'calc(' + (em + 0.24).toFixed(3) + 'em + 2px)';
  }

  function validateSend(): void {
    // Kept in step with the field on every path that writes it (typing, a
    // contact chip, a name pick), not only on input events.
    recipientWrap.classList.toggle('nq-cc-addr-is-name',
      nameOptions !== null && isNameInput(recipientInput.value));
    const okAddress = recipientIsAddress();
    renderRecipientIcon(okAddress ? compactRecipient() : null);
    const nim = amountNim();
    const okAmount = nim > 0 && (balanceLuna === null || nim <= lunaToNim(balanceLuna));
    // The recipient is settled by the time this sheet is up, so the button is
    // gated on the amount alone. okAddress stays in the condition as a belt: a
    // step-two with an invalid address should never be reachable, and if it
    // ever is, it must not be able to pay.
    sendConfirm.disabled = !(okAddress && okAmount) || sendStaleAccount || sendInFlight;
  }
  recipientInput.addEventListener('input', validateSend);
  amountInput.addEventListener('input', validateSend);
  amountInput.addEventListener('input', fitAmount);

  /** Draw the two faces on the amount sheet. Both, not just the recipient:
   *  "am I paying the right person" and "from which of my accounts" are two
   *  questions and this screen is the last place to ask either. */
  function renderParties(): void {
    const from = sendInFlight && sendStartedAccount ? sendStartedAccount : wallet?.account;
    if (!from) return;
    senderName.textContent = from.label || formatAddressBlocks(from.address).slice(0, 9);
    const blocks = compactRecipient().match(/.{1,4}/g) ?? [];
    // The name when the address came from one, but the blocks stay in the
    // tooltip: the name is how you recognise them, the address is what pays.
    const name = names?.nameFor(compactRecipient()) ?? null;
    recipientPartyName.textContent = name ?? blocks.slice(0, 3).join(' ');
    recipientPartyName.classList.toggle('nq-cc-is-name', name !== null);
    recipientPartyName.title = blocks.join(' ');
    if (!options.identicon) return;
    senderIcon.textContent = '';
    senderIcon.appendChild(options.identicon(from.address, 56));
    recipientPartyIcon.textContent = '';
    recipientPartyIcon.appendChild(options.identicon(compactRecipient(), 56));
  }

  /** Fade a party label at its edge only when it really runs past its column.
   *  A mask on a name that fits would grey its last letters for nothing. Run
   *  after the sheet is shown, since a hidden label measures 0 and so never
   *  overflows. */
  function fadeOverflow(label: HTMLElement): void {
    label.classList.remove('nq-cc-fade');
    label.classList.toggle('nq-cc-fade', label.scrollWidth > label.clientWidth + 1);
  }

  function renderSendHint(): void {
    const recipient = compactRecipient();
    if (recipient && unconfirmedRecipients.has(recipient)) {
      availableHint.textContent = i18n.t('shell.sendUnconfirmed');
      return;
    }
    availableHint.textContent =
      balanceLuna !== null ? `${i18n.t('shell.available')}: ${fmtNim(balanceLuna)} NIM` : '';
  }

  /** Step one to step two, the moment the address is real.
   *
   *  No Next button, which is the wallet's behaviour too: the field is a fixed
   *  36 characters, so "finished typing" is not a guess, and a button whose
   *  only job is to acknowledge a complete form is a tap for nothing. It fires
   *  on a paste and on a contact chip the same way. */
  function advanceToAmount(): void {
    if (!recipientIsAddress()) return;
    if (root.classList.contains('nq-cc-show-send')) return;
    renderParties();
    renderSendHint();
    root.classList.remove('nq-cc-show-sendto');
    root.classList.add('nq-cc-show-send');
    fitAmount();
    fadeOverflow(senderName);
    fadeOverflow(recipientPartyName);
    amountInput.focus();
  }
  recipientInput.addEventListener('input', advanceToAmount);

  const names = nameOptions === null ? null : mountNameLookup({
    field: recipientInput,
    after: recipientWrap,
    resolver: createNameResolver(nameOptions),
    i18n,
    ...(options.identicon ? { identicon: options.identicon } : {}),
    onPick: (address) => {
      writeRecipient(formatAddressBlocks(address));
      validateSend();
      advanceToAmount();
    },
  });

  function openSend(): void {
    if (identity) return;
    if (!wallet?.account) return;
    if (sentCloseTimer !== undefined) { clearTimeout(sentCloseTimer); sentCloseTimer = undefined; }
    sendStaleAccount = false;
    cashlinkErrorKey = null;
    cashlinkError.textContent = '';
    sendError.textContent = sendInFlight ? i18n.t('shell.sending') : '';
    viewSend.classList.remove('nq-cc-sent');
    if (!sendDoneTick.parentNode) sendDone.prepend(sendDoneTick);
    sendDoneLabel.hidden = false;
    sendPendingLabel.hidden = true;
    sendPendingKey = 'shell.sendPending';
    sendPendingLabel.textContent = i18n.t('shell.sendPending');
    names?.reset();
    validateSend();
    if (sendInFlight) {
      renderParties();
      root.classList.remove('nq-cc-show-sendto');
      root.classList.add('nq-cc-show-send');
      fitAmount();
      fadeOverflow(senderName);
      fadeOverflow(recipientPartyName);
      return;
    }
    renderSendHint();
    // Step ONE, always. A flow that reopened on the amount sheet would be
    // offering to pay whoever was in the field last time.
    root.classList.add('nq-cc-show-sendto');
    // Deliberately NOT focused. The wallet's field sits unfocused, ours opened
    // wearing a blue ring across the whole card, and on a phone the focus
    // throws the keyboard over the sheet before anybody has decided to type.
    // The amount field IS focused on advance, because by then they have.
    // Read on open, not at mount: the host's book can change between sends, and
    // a list captured at mount goes stale in a long-lived page.
    void renderContacts();
    // Again here, in case it could not be loaded when the menu opened: both
    // "Send" and "Create a Cashlink" open the Hub's window in their own tap.
    if (wallet.mode === 'hub') void wallet.prepareSigning?.().catch(() => {});
  }
  function closeSend(): void {
    if (sentCloseTimer !== undefined) { clearTimeout(sentCloseTimer); sentCloseTimer = undefined; }
    sendStaleAccount = false;
    root.classList.remove('nq-cc-show-send');
    root.classList.remove('nq-cc-show-sendto');
  }

  /** Show the send sheet's outcome view. Real `sent` and `pending` answers keep
   *  the tick and auto-close; an `unconfirmed` outcome omits the tick and "Sent"
   *  and stays up until the person closes it. */
  function showSendOutcome(kind: 'sent' | 'pending' | 'unconfirmed'): void {
    if (destroyed) return;
    if (kind === 'unconfirmed') {
      sendDoneTick.remove();
    } else if (!sendDoneTick.parentNode) {
      sendDone.prepend(sendDoneTick);
    }
    sendDone.classList.toggle('nq-cc-unsure', kind === 'unconfirmed');
    sendDoneLabel.hidden = kind !== 'sent';
    sendPendingLabel.hidden = kind === 'sent';
    if (kind !== 'sent') {
      sendPendingKey = kind === 'pending' ? 'shell.sendPending' : 'shell.sendUnconfirmed';
      sendPendingLabel.textContent = i18n.t(sendPendingKey);
    }
    viewSend.classList.add('nq-cc-sent');
    if (sentCloseTimer !== undefined) { clearTimeout(sentCloseTimer); sentCloseTimer = undefined; }
    if (kind !== 'unconfirmed') {
      sentCloseTimer = (typeof window !== 'undefined' ? window.setTimeout : setTimeout)(() => {
        sentCloseTimer = undefined;
        closeSend();
        void refreshBalance(true);
      }, kind === 'pending' ? 4000 : 1800);
    }
  }

  /** The money moved (or is moving): show the done view, clear the fields so
   *  the button cannot fire again, and close. `pending` keeps the sheet up
   *  longer, with a line saying not to send again. */
  function markSent(spaced: string, pending: boolean, sender: string): void {
    showSendOutcome(pending ? 'pending' : 'sent');
    // Offer to save BEFORE the fields are cleared, and only for an address
    // the book does not already hold. Asked after the send rather than
    // before it, because a prompt between "Send" and the money moving is an
    // obstacle at the worst possible moment.
    void offerToSave(spaced);
    // Remember who was paid, under who paid them, for the next step one.
    rememberRecent(sender, spaced);
    writeRecipient('');
    amountInput.value = '';
    fitAmount();
    balanceFetchedAt = 0; // the balance just changed — refetch on next look
  }

  /** Outcome is unknown: warn without tick or "Sent", keep the message open
   *  until closed, clear the fields, and remember the recipient in memory
   *  for this page. */
  function markUnconfirmed(compact: string): void {
    unconfirmedRecipients.add(compact);
    showSendOutcome('unconfirmed');
    writeRecipient('');
    amountInput.value = '';
    fitAmount();
    balanceFetchedAt = 0;
  }

  /** The wallet answered: unlock the sheet, then act on an account switch that
   *  waited for the answer. */
  function endSend(keepSendOpen: boolean): void {
    sendInFlight = false;
    sendStartedAccount = null;
    sendConfirm.textContent = i18n.t('shell.sendNim');
    messageInput.value = '';
    if (deferredAccountChange) {
      deferredAccountChange = false;
      const switched = sawOtherAccountWhileSending
        || normAddress(wallet?.account?.address) !== sendStartedAddress;
      sawOtherAccountWhileSending = false;
      if (switched) {
        if (!keepSendOpen) closeSend();
        else if (!viewSend.classList.contains('nq-cc-sent')) sendStaleAccount = true;
      }
    }
    validateSend();
  }

  const thisMount: PayGuardMount = {
    locked: () => sendInFlight,
    sendSettled(o, show) {
      if (o.kind === 'failed') {
        sendError.textContent = i18n.t(o.key);
      } else if (o.kind === 'cancelled') {
        sendError.textContent = '';
      } else {
        const watching = root.classList.contains('nq-cc-show-send');
        // An unknown answer is always said, as it is for a cashlink. The other
        // two only where the person is looking at the sheet.
        if (show && o.kind === 'unconfirmed' && !watching) {
          setOpen(true);
          leaveStripViews();
          root.classList.remove('nq-cc-show-sendto');
          root.classList.add('nq-cc-show-send');
        }
        if (watching || (show && o.kind === 'unconfirmed')) showSendOutcome(o.kind);
        else { balanceFetchedAt = 0; void refreshBalance(true); }
        // Paid, or maybe paid: the fields must not be ready to pay again.
        writeRecipient('');
        amountInput.value = '';
        fitAmount();
        balanceFetchedAt = 0;
      }
      endSend(o.kind !== 'cancelled');
    },
    cashlinkFailed,
  };

  sendConfirm.addEventListener('click', async () => {
    if (!wallet || sendInFlight || payGuard.sending) return; // language-only: the send view is never reachable
    const compact = compactRecipient();
    const spaced = compact.replace(/(.{4})(?=.)/g, '$1 ');
    const valueLuna = nimToLuna(amountNim());
    // Captured before the wallet dialog: the account could change under it.
    const senderAccount = wallet.account
      ? { address: wallet.account.address, label: wallet.account.label }
      : null;
    const sender = senderAccount?.address ?? '';
    sendInFlight = true;
    payGuard.sending = { account: senderAccount, recipient: spaced, amount: amountInput.value };
    let settled: SendSettled = { kind: 'cancelled' };
    sendStartedAccount = senderAccount;
    sendStartedAddress = normAddress(sender);
    sawOtherAccountWhileSending = false;
    deferredAccountChange = false;
    sendConfirm.disabled = true;
    sendError.textContent = '';
    sendConfirm.textContent = i18n.t('shell.sending');
    let keepSendOpen = false;
    const forgetUnconfirmed = () => {
      if (unconfirmedRecipients.delete(compact)) renderSendHint();
    };
    try {
      const message = messageInput.value.trim();
      const result = await wallet.pay({
        recipient: spaced,
        valueLuna,
        ...(message ? { data: message } : {}),
      });
      if (classifySendResult(result)) {
        forgetUnconfirmed();
        markSent(spaced, false, sender);
        settled = { kind: 'sent' };
        keepSendOpen = true;
      } else {
        // An empty wallet answer (no result or no hash/serializedTx) may still
        // have broadcast: treat it as an unknown outcome, not a silent close.
        markUnconfirmed(compact);
        settled = { kind: 'unconfirmed' };
        keepSendOpen = true;
      }
    } catch (err) {
      // One classifier for both payThenConfirm and the send sheet: anything
      // that could have happened after signing locks the sheet so a second tap
      // cannot pay twice.
      const outcome = sendErrorOutcome(err);
      // The hint replaces the generic line: it already says what went wrong,
      // and joining two sentences breaks punctuation in zh, ko and hi.
      if (outcome.state === 'pending') {
        if (describeWalletError(err).kind === 'pending') {
          forgetUnconfirmed();
          markSent(spaced, true, sender);
          settled = { kind: 'pending' };
        } else {
          markUnconfirmed(compact);
          settled = { kind: 'unconfirmed' };
        }
        keepSendOpen = true;
      } else if (outcome.state === 'failed') {
        const f = describeSendFailure(err);
        const key = f.hintKey ?? 'shell.sendFailed';
        sendError.textContent = i18n.t(key);
        settled = { kind: 'failed', key };
        keepSendOpen = true;
      } else {
        sendError.textContent = '';
      }
    } finally {
      payGuard.sending = null;
      endSend(keepSendOpen);
      const heir = destroyed ? newestMount(payGuard) : undefined;
      for (const other of [...payGuard.mounts]) {
        if (other !== thisMount && (other === heir || other.locked())) other.sendSettled(settled, other === heir);
      }
    }
  });

  let qrFor = '';

  /** The asset the receive view is showing, or null for the account's own NIM
   *  address. Held so a language switch can restate the label and warning. */
  let receiveAsset: ShellAsset | null = null;
  repaintReceive = (): void => {
    // The bare "Receive" is gone. With no asset this view IS the account's own
    // NIM address, and the wallet's sheet names the coin ("Receive NIM"), which
    // is also the last place to notice you opened the wrong asset.
    const ticker = receiveAsset ? receiveAsset.ticker : 'NIM';
    receiveTitle.textContent = `${i18n.t('shell.receive')} ${ticker}`;
    qrTitle.textContent = i18n.t('shell.addressSheet', { ticker });
    qrScan.textContent = i18n.t('shell.scanToSend', { ticker });
    netWarn.hidden = !receiveAsset;
    netWarn.textContent = receiveAsset
      ? i18n.t('shell.networkOnly', {
          ticker: receiveAsset.ticker,
          network: receiveAsset.network,
        })
      : '';
  };

  /** Close the receive view AND empty it. Leaving the old address in the DOM
   *  behind a hidden class is a stale address waiting for the next thing that
   *  reveals the view without repainting it. */
  function dropReceive(): void {
    root.classList.remove('nq-cc-show-receive');
    root.classList.remove('nq-cc-show-qr');
    root.classList.remove('nq-cc-show-request');
    receiveAsset = null;
    receiveAddress = null;
    qrFor = '';
    addressBtn.textContent = '';
    receiveHero.textContent = '';
    qrSlot.textContent = '';
    qrBig.textContent = '';
    qrLine.textContent = '';
    requestLinkOut.textContent = '';
  }

  /** Show the receive view. With an asset, it shows THAT asset's address, chain
   *  and QR payload; without one, the account's own NIM address as before.
   *
   *  An asset with no address of ITS OWN is refused rather than falling back to
   *  the account address. The fallback looked harmless and was the opposite: it
   *  printed "Send USDT on Polygon only" over a NIM address, and the warning
   *  made that pairing read as deliberate. The row is also left unselectable
   *  (see asset-list), so this is the second of two guards on the same hazard. */
  function openReceive(asset?: ShellAsset): void {
    if (identity) return;
    const account = wallet?.account ?? null;
    if (asset && !asset.address) return;
    // An asset brings its own address, so it needs no Nimiq account: the EVM
    // rows open this view while the Nimiq wallet is signed out.
    const address = asset?.address ?? account?.address;
    if (!address) return;
    // Opening receive from a wallet view hides that view so Back lands on main.
    root.classList.remove('nq-cc-show-wallets');
    root.classList.remove('nq-cc-show-wallet');
    evmSection?.closeViews();
    root.classList.add('nq-cc-show-receive');

    const compact = address.replace(/\s+/g, '');
    receiveAddress = compact;

    addressBtn.textContent = '';
    const grid = addressGrid(compact);
    // The column count is the format's, not a constant: NIM is three columns of
    // four, everything else is one column of three rows.
    addressBtn.style.setProperty('--nq-cc-addr-cols', String(grid.columns));
    for (const block of grid.cells) {
      const span = el('span', undefined, addressBtn);
      span.textContent = block;
    }

    receiveAsset = asset ?? null;
    repaintReceive();

    // `nimiq:` is correct for NIM and wrong for every other chain, so it is only
    // applied to the account address. An asset says what it wants via `uri`, and
    // the default is the bare address, which every scanner understands.
    // Hero mode: an identicon leads and the code lives on its own sheet, which
    // is the wallet's hierarchy. Without an `identicon` renderer there is no
    // hero to lead with, so the QR stays where it was.
    const hero = !!options.identicon;
    receiveHero.hidden = !hero;
    receiveFoot.hidden = !hero;
    // A Nimiq request link over a Polygon address is a link to nothing, the
    // same hazard the `nimiq:` QR payload is already guarded against.
    requestOpen.hidden = !!asset;
    qrSlot.hidden = hero;
    if (hero) {
      receiveHero.textContent = '';
      receiveHero.appendChild(options.identicon!(address, 100));
    }

    // BEFORE the QR, because it does not depend on it. See the catch below.
    qrLine.textContent = elideAddress(compact);

    const payload = asset ? (asset.uri?.(compact) ?? compact) : `nimiq:${compact}`;
    if (qrFor !== payload) {
      // The host's renderer wins; without one this is the wallet's own QR
      // rather than nothing, which is what it used to be.
      //
      // Bigger on the sheet than inline: the sheet is a whole screen whose only
      // job is being scanned, and a phone held at arm's length is the case it
      // has to work for.
      const slot = hero ? qrBig : qrSlot;
      const size = hero ? 200 : 164;
      try {
        slot.textContent = '';
        slot.appendChild(options.qr ? options.qr(payload, size) : nimiqQr(payload, size, slot));
        qrFor = payload;
      } catch {
        // A QR that cannot be drawn must not take the receive view with it, and
        // it used to: the draw was the LAST thing openReceive did, so a host
        // renderer that threw aborted the function and left the sheet
        // half-built with no error surfaced anywhere. The ADDRESS is the thing
        // being received and it is already on screen; the code is the
        // convenience. Found by a test, on a canvas-less DOM.
        slot.textContent = '';
        qrFor = '';
      }
    }
  }

  // ---- accordions -----------------------------------------------------------
  function wireAccordion(acc: HTMLElement, body: HTMLElement): void {
    acc.addEventListener('click', () => {
      const open = body.classList.toggle('nq-cc-open');
      acc.setAttribute('aria-expanded', String(open));
    });
  }
  function collapse(acc: HTMLElement, body: HTMLElement): void {
    body.classList.remove('nq-cc-open');
    acc.setAttribute('aria-expanded', 'false');
  }

  // ---- balance --------------------------------------------------------------
  let balanceFetchedAt = 0;
  let balanceLuna: number | null = null;
  /** Staked luna, or null for none / unknown. Display only: never added to
   *  balanceLuna, which is what Send caps against. */
  let stakedLuna: number | null = null;
  async function refreshBalance(force = false): Promise<void> {
    const account = wallet?.account ?? null;
    if (!hasBalance || !account) return;
    // A read that was in flight when the account changed must not paint: it
    // would put the previous account's figure beside the new name. Checked
    // after every await below.
    const stale = (): boolean => normAddress(wallet?.account?.address) !== normAddress(account.address);
    if (assetList) {
      // The stack owns the rows; the account row shows their fiat total. It is
      // painted AFTER the refresh rather than per row, so the headline figure
      // never counts a half-filled list and jumps as the slow chains land.
      await assetList.refresh(force);
      if (stale()) return;
      const total = assetList.total();
      balanceStack.hidden = total === null;
      balanceNim.textContent = total === null ? '' : fmtFiat(total, fiatTicker);
      balanceFiat.hidden = true;
      balanceLabel.hidden = true;
      accountRow.dataset.total = '';
      // Keep the NIM figure the Send view caps against in sync with the stack.
      const nimUnits = assetList.units('NIM');
      if (nimUnits !== null) balanceLuna = Number(nimUnits);
      if (!balanceReader) return;
    }
    const now = Date.now();
    if (!force && now - balanceFetchedAt < 30_000 && balanceLuna !== null) {
      renderBalance();
      return;
    }
    // Spendable and staked side by side, and settled separately: a failed stake
    // read hides its own line and nothing else.
    const [spend, stake] = await Promise.allSettled([
      balanceReader!(account.address),
      stakedReader ? stakedReader(account.address) : Promise.resolve(null),
    ]);
    if (stale()) return;
    if (spend.status === 'fulfilled') {
      balanceLuna = spend.value;
      balanceFetchedAt = now;
    } /* else keep the last known value */
    stakedLuna = stake.status === 'fulfilled' && typeof stake.value === 'number'
      && Number.isFinite(stake.value) && stake.value > 0 ? stake.value : null;
    renderBalance();
    if (hasFiat && !assetList && balanceLuna !== null) {
      try {
        const rate = await options.fiat!.rate(fiatTicker);
        if (stale()) return;
        if (rate !== null && wallet?.account) {
          balanceFiat.textContent = fmtFiat(lunaToNim(balanceLuna) * rate, fiatTicker);
          balanceFiat.hidden = false;
        } else {
          balanceFiat.hidden = true;
        }
      } catch {
        balanceFiat.hidden = true;
      }
    }
  }
  function renderStaked(): void {
    balanceStaked.hidden = stakedLuna === null;
    balanceStaked.textContent = '';
    if (stakedLuna === null) return;
    // Label quiet, figure in ink: the same pairing as the Available line above.
    el('span', 'nq-cc-balance-label', balanceStaked).textContent = i18n.t('shell.staked');
    // Not drawn inside a flex row; it is there so the line still READS as
    // "Staked 2.00 NIM" to a screen reader and in a copy.
    balanceStaked.append(' ');
    el('b', undefined, balanceStaked).textContent = `${fmtNimBalance(stakedLuna)} NIM`;
  }
  function renderBalance(): void {
    // With a stack mounted, the account row belongs to its fiat total and this
    // NIM line would clobber it. balanceLuna is still tracked, for the Send cap.
    if (assetList) return;
    if (balanceLuna === null) { balanceStack.hidden = true; balanceStaked.hidden = true; return; }
    balanceStack.hidden = false;
    // Glanceable, rounded down. The Send step shows the exact figure.
    balanceNim.textContent = `${fmtNimBalance(balanceLuna)} NIM`;
    renderStaked();
    if (!hasFiat) balanceFiat.hidden = true;
  }

  // ---- wallet block render --------------------------------------------------
  function renderWalletBlock(): void {
    const account = wallet?.account ?? null;
    if (!account) return;
    identiconSlot.textContent = '';
    if (identity) {
      identiconSlot.hidden = !options.identicon;
      if (options.identicon) identiconSlot.appendChild(options.identicon(account.address, 68));
      nameEl.textContent = account.label || i18n.t('shell.account');
      return;
    }
    if (options.identicon) identiconSlot.appendChild(options.identicon(account.address, 68));
    else identiconSlot.innerHTML = PLACEHOLDER_HEX;
    nameEl.textContent = shortLabel(account, i18n.t('shell.account'));
    qrFor = '';
    void refreshBalance();
  }

  // ---- open / close ---------------------------------------------------------
  /** Nudge the card back on-screen when the trigger is not the rightmost thing
   *  in its header. The menu hangs off the corner (`right:0`), which only lands
   *  on-screen when the mount slot is at least a card-width from the left edge.
   *  nimiq.ninja puts an "Open the wallet" CTA to the right of the pill, so at
   *  430px the card started 14px past the left edge, and at 360px, 36px past.
   *  Shifting beats re-anchoring to the left: the card stays under its own
   *  trigger, which is what the corner is for. */
  function clampMenu(): void {
    menu.style.setProperty('--nq-cc-menu-shift', '0px');
    const r = menu.getBoundingClientRect();
    const shift = menuShift(r.left, r.right, window.innerWidth);
    if (shift) menu.style.setProperty('--nq-cc-menu-shift', `${shift}px`);
  }
  function setOpen(open: boolean): void {
    menu.hidden = !open;
    face.setAttribute('aria-expanded', String(open));
    faceFlag.setAttribute('aria-expanded', String(open));
    if (open) {
      syncDark();
      syncMore();
      langBack.hidden = false;
      syncLanguageOnly();
      clampMenu();
      window.addEventListener('resize', clampMenu);
      document.addEventListener('click', onDocClick, true);
      document.addEventListener('keydown', onKeydown);
      // Connect and Send open the Hub's window in their own tap, so its code has
      // to be here before that tap.
      if (wallet?.mode === 'hub') void wallet.prepareSigning?.().catch(() => {});
      void refreshBalance();
      // History reads HERE and nowhere else: a closed menu makes no request.
      void history?.refresh();
      void evmSection?.refresh();
    } else {
      history?.close();
      if (langCloseTimer !== undefined) { window.clearTimeout(langCloseTimer); langCloseTimer = undefined; }
      root.classList.remove('nq-cc-show-receive');
      root.classList.remove('nq-cc-show-qr');
      root.classList.remove('nq-cc-show-request');
      root.classList.remove('nq-cc-show-sendto');
      root.classList.remove('nq-cc-show-send');
      root.classList.remove('nq-cc-show-lang');
      root.classList.remove('nq-cc-show-more');
      root.classList.remove('nq-cc-show-wallets');
      root.classList.remove('nq-cc-show-wallet');
      evmSection?.cancelConnect();
      evmSection?.closeViews();
      window.removeEventListener('resize', clampMenu);
      document.removeEventListener('click', onDocClick, true);
      document.removeEventListener('keydown', onKeydown);
    }
  }
  function onDocClick(e: MouseEvent): void {
    if (!root.contains(e.target as Node)) setOpen(false);
  }
  function onKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') setOpen(false);
  }
  // TS 6's lib.dom types `hidden` as boolean | 'until-found', so it is compared, not passed:
  // anything but an explicit false is a closed menu, and a click opens it.
  const toggle = (): void => setOpen(menu.hidden !== false);
  face.addEventListener('click', toggle);
  faceFlag.addEventListener('click', toggle);

  // ---- boot + subscriptions -------------------------------------------------
  renderFace();
  renderFaceFlag();
  renderLangValue();
  renderFiatValue();
  syncDark();
  syncMore();
  // Announce the restored/default ticker so a host renders in the right currency
  // on first paint, rather than flashing USD until the visitor touches the menu.
  if (hasFiat) options.fiat!.onChange?.(fiatTicker);
  if (wallet?.account) renderWalletBlock();

  // Every balance on screen belongs to ONE address. When that address changes,
  // all of it stops being true at once: the NIM figure, the asset stack, the
  // fiat total, and the receive screen if it happens to be open. Keeping any of
  // it would show one account's money under another account's name, which is
  // worse than showing nothing, and the list's keep-the-last-value rule (right
  // for a flaky RPC) would otherwise do exactly that.
  const normAddress = (address: string | null | undefined): string | null =>
    address ? compactAddress(address) || null : null;
  let shownAddress: string | null = normAddress(wallet?.account?.address);
  let lastNonNullAddress: string | null = shownAddress;
  const NULL_CLOSE_DELAY_MS = 20;
  let nullCloseTimer: number | undefined;

  function clearNullCloseTimer(): void {
    if (nullCloseTimer !== undefined) {
      window.clearTimeout(nullCloseTimer);
      nullCloseTimer = undefined;
    }
  }

  function resetAccountState(next: string | null, keepSendOpen: boolean): void {
    shownAddress = next;
    if (next) lastNonNullAddress = next;
    balanceLuna = null;
    stakedLuna = null;
    balanceStaked.hidden = true;
    // The previous account's figures beside the new name are the same lie
    // as its history: gone until this account's own read lands.
    balanceStack.hidden = true;
    balanceFetchedAt = 0;
    assetList?.clear();
    // Another address's payments under this one's name would be the same
    // lie as its balance.
    history?.clear();
    if (!menu.hidden) void history?.refresh();
    // A receive, QR, request, or send sheet left open now belongs to the
    // previous account. Closed AND emptied: leaving the old address in the
    // DOM behind a hidden class is a stale address waiting for the next
    // thing that reveals the view without repainting it.
    dropReceive();
    if (!keepSendOpen) closeSend();
    leaveStripViews();
  }

  function applyAccountChange(opts: { forceReset?: boolean; keepSendOpen?: boolean; fromNullTimer?: boolean } = {}): void {
    if (!wallet) return;
    const next = normAddress(wallet.account?.address);
    const keepSendOpen = opts.keepSendOpen
      ?? (sendInFlight || (root.classList.contains('nq-cc-show-send') && viewSend.classList.contains('nq-cc-sent')));

    if (next === null && shownAddress !== null && !opts.fromNullTimer && !opts.forceReset) {
      // Wait for the next account event, or one short fixed delay, before null
      // closes anything: a transient null followed by the same address keeps
      // an open QR intact, while a real disconnect closes it after the delay.
      if (nullCloseTimer === undefined) {
        nullCloseTimer = window.setTimeout(() => {
          nullCloseTimer = undefined;
          applyAccountChange({ fromNullTimer: true });
        }, NULL_CLOSE_DELAY_MS);
      }
      renderFace();
      syncMore();
      balanceStack.hidden = true;
      balanceStaked.hidden = true;
      return;
    }

    clearNullCloseTimer();

    if (opts.forceReset) {
      resetAccountState(next, keepSendOpen);
    } else if (next !== shownAddress) {
      // Null followed by the same address (with no other account in between)
      // closes nothing; a real switch or disconnect still closes and clears.
      const sameAfterNull = shownAddress === null && next !== null
        && (lastNonNullAddress === null || next === lastNonNullAddress);
      if (sameAfterNull) {
        shownAddress = next;
        lastNonNullAddress = next;
        if (!menu.hidden) void history?.refresh();
      } else {
        resetAccountState(next, keepSendOpen);
      }
    }
    renderFace();
    syncMore();
    evmSection?.applyLang();
    if (!menu.hidden) syncLanguageOnly();
    if (wallet.account) { renderWalletBlock(); void refreshBalance(true); }
    else { balanceStack.hidden = true; balanceStaked.hidden = true; }
  }

  const unsubWallet = wallet
    ? wallet.onAccountChange(() => {
      if (sendInFlight) {
        const next = normAddress(wallet.account?.address);
        if (next !== null && next !== sendStartedAddress) sawOtherAccountWhileSending = true;
        deferredAccountChange = true;
      }
      applyAccountChange();
    })
    : () => { /* language-only: no wallet to subscribe to */ };
  const unsubLang = i18n.onChange(() => {
    applyLang();
    syncDark();
    sendPendingLabel.textContent = i18n.t(sendPendingKey);
    if (cashlinkErrorKey) cashlinkError.textContent = i18n.t(cashlinkErrorKey);
    renderSendHint();
    for (const btn of backLabels) btn.setAttribute('aria-label', i18n.t('shell.back'));
    for (const btn of shutLabels) btn.setAttribute('aria-label', i18n.t('shell.close'));
    for (const btn of qrLabels) btn.setAttribute('aria-label', i18n.t('shell.showQr'));
    for (const btn of reportLabels) btn.setAttribute('aria-label', i18n.t('shell.reportBug'));
    for (const f of messageLabels) f.placeholder = i18n.t('shell.publicMessage');
    for (const f of amountLabels) f.setAttribute('aria-label', i18n.t('shell.amount'));
    renderLangValue();
    renderFaceFlag();
    renderFace();
    renderStaked();
    // The identity fallback label ("Account") is translated text.
    if (identity && wallet?.account) renderWalletBlock();
    if (sendInFlight) {
      sendConfirm.textContent = i18n.t('shell.sending');
      if (sendError.textContent) sendError.textContent = i18n.t('shell.sending');
    }
    evmSection?.applyLang();
  });

  // A payment the mount before this one started: show it, and stay locked
  // until the wallet answers.
  if (payGuard.sending) {
    const open = payGuard.sending;
    sendInFlight = true;
    sendStartedAccount = open.account;
    sendStartedAddress = normAddress(open.account?.address);
    // The account may have changed before this mount could hear it. Without
    // this the sheet would name the old account and pay from the new one.
    deferredAccountChange = normAddress(wallet?.account?.address) !== sendStartedAddress;
    writeRecipient(open.recipient);
    amountInput.value = open.amount;
    sendConfirm.disabled = true;
    sendConfirm.textContent = i18n.t('shell.sending');
  }
  payGuard.mounts.add(thisMount);

  return {
    el: root,
    get fiatTicker() { return hasFiat ? fiatTicker : null; },
    open: () => setOpen(true),
    close: () => setOpen(false),
    destroy() {
      destroyed = true;
      payGuard.mounts.delete(thisMount);
      window.clearTimeout(sentCloseTimer);
      sentCloseTimer = undefined;
      if (langCloseTimer !== undefined) { clearTimeout(langCloseTimer); langCloseTimer = undefined; }
      clearNullCloseTimer();
      unsubWallet();
      unsubLang();
      inkWatch?.disconnect();
      clearInterval(inkTick);
      setOpen(false);
      // Before root.remove(): the list has in-flight chain reads that must see
      // the destroyed flag, or a slow RPC repaints a detached node.
      assetList?.destroy();
      history?.destroy();
      evmSection?.destroy();
      // Only the handle this mount created. A host's own outlives the menu.
      if (ownsEvm) evm?.destroy();
      root.remove();
    },
  };
}

/** Back-compat alias for {@link mountMiniWallet}.
 *
 *  The component was shipped as "corner control" (locked 2026-07-23) and 25
 *  fleet apps import that name. The fleet calls the thing a mini wallet, so the
 *  canonical export follows the fleet; this stays so no app has to change a
 *  line to take a version bump. */
export const mountCornerControl = mountMiniWallet;
