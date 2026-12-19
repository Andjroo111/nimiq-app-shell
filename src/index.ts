// nimiq-app-shell — the shared shell for the Nimiq app fleet.
//
// Framework-agnostic vanilla TS, for Bun + no-bundler vanilla PWAs (the chain
// apps are vanilla, not Vue). Three pieces, each independently usable:
//
//   1. Dual-mode wallet  — createWallet() auto-detects Nimiq Pay (mini-app SDK)
//      vs standalone web (Hub), behind one unified API.
//   2. nim-format        — fmtNim()/fmtFiat()/parseNim(): the fleet-canonical
//      luna/NIM formatter (registry amount-component semantics).
//   3. i18n engine       — createI18n() with ?lang= / nimiqPay.language /
//      localStorage / navigator resolution, runtime switch, no reload.
//   4. Vanilla UI        — mountProfileWidget(), mountLanguageSwitcher().
//
// Chain READS (balance, settlement) are intentionally NOT here — that's
// nimiq-settlement. Cashlinks are NOT here either — apps mint them via
// signAndSend + their own offline codec.

// ---- wallet ----
export {
  createWallet,
  detectModeSync,
  isMiniAppHost,
  hasNimiqProvider,
  detectMode,
  isNimiqPayUserAgent,
  walletDiagnostics,
  withTimeout,
  waitForSendReady,
  payThenConfirm,
  matchNetworkByHeight,
  walletMatchesNetwork,
  readWalletHeight,
  WALLET_HEAD_TOLERANCE_BLOCKS,
  type NetworkMatch,
  pickValidityStartHeight,
  isValidityWindowError,
  resolveValidityStartHeight,
  createRpcHeadReader,
  MAX_HEIGHT_DISAGREEMENT,
  type ResolveValidityOptions,
  type RpcHeadReaderOptions,
  describeSendFailure,
  SEND_HINT_KEYS,
  SEND_DETAIL_MAX,
  type SendFailure,
  type SendFailureReason,
  createPendingTxStore,
  verifyWithRetry,
  classifyVerifyMessage,
  createSendLock,
  resumablePay,
  type SendLock,
  type SendLockStatus,
  type ResumablePayResult,
  MiniAppBackend,
  HubBackend,
  type Account,
  type AccountChangeListener,
  type CreateWalletOptions,
  type CreateWalletAdvanced,
  type SendArgs,
  type SendResult,
  type SignMessagePrefix,
  type SignMessageResult,
  type Wallet,
  type WalletMode,
  type WalletBackend,
  type MiniAppProvider,
  type MiniAppBackendOptions,
  type HubClient,
  type DetectModeOptions,
  type WalletDiagnostics,
  type WalletResolvedVia,
} from './wallet';
// The mini wallet's own NIM balance read — the one chain read in this package,
// and only because an opt-in balance meant nineteen apps showing none. See the
// file header for why settlement is still not welcome here.
export {
  createNimBalanceReader,
  DEFAULT_NIM_RPC,
  type NimBalanceReaderOptions,
} from './wallet/balance';
export { createNimAccountReader, parseNimAccount, type NimAccount, type NimAccountType } from './wallet/account';
// Staked NIM (the staking contract's record for an address), the account row's second line.
export {
  createNimStakedReader,
  parseNimStaker,
  type NimStake,
  type NimStakedReaderOptions,
} from './wallet/staked';
// The connected address's chain history (getTransactionsByAddress), the mini wallet's history list.
export {
  createNimHistoryReader,
  createNimHistoryPageReader,
  parseNimTransactions,
  parseNimTransactionPage,
  parseNimTx,
  decodeTxMessage,
  groupTxsByMonth,
  NimHistoryHttpError,
  type ShellTx,
  type ShellTxAccountType,
  type NimHistoryPage,
  type NimHistoryServedPage,
  type NimHistoryPageOptions,
  type HistoryFetchOptions,
  type NimHistoryReaderOptions,
  type TxMonthGroup,
} from './history/chain';

// ---- rate-limit-tolerant price cache (fetcher injected) ----
export { createPriceCache, PriceRateLimitError, type PriceCache, type PriceCacheOptions } from './prices/cache';
// ---- network override + explorer links ----
export { queryNetwork, parseNetwork, explorerUrl, type ShellNetwork } from './format/network';
// ---- live updates by version token ----
export { startLivePoll, type LivePoll, type LivePollOptions } from './live/poll';
// ---- device-local, wallet-scoped history ----
export { createDeviceHistory, type DeviceHistory, type HistoryEntry } from './history/device';
// ---- guards for model-written text ----
// Only the combined guard is exported: the split functions in the wrong order miss addresses split by links.
export { guardModelText, stripForgedLines } from './format/llm-guard';
// ---- session token as a header (WebViews drop cookies) ----
export { createSessionTokenStore, type SessionTokenStore, type SessionTokenOptions } from './session/token';
export {
  createStateBackup,
  checkBackupEnvelope,
  backupMessage,
  canonicalJson,
  type StateBackup,
  type BackupEnvelope,
  type BackupTransport,
  type BackupSignatureVerifier,
  type BackupCheck,
  type RestoreResult,
  type SaveResult,
} from './session/backup';
export { nimiqBackupVerifier } from './session/backup-verifier';
// ---- address checksum ----
// Zero-dep IBAN check for NQ addresses; matches @nimiq/utils isValidAddress.
export {
  isValidNimAddress,
  normalizeNimAddress,
  compactNimAddress,
  nimAddressCheckDigits,
  NIMIQ_ALPHABET,
} from './format/address';

// ---- wallet outcomes + send handles ----
// The frozen contracts (v0.29.0): how a wallet rejection is classified, and
// what a send actually handed back. Pure functions, no backend wiring — the
// settlement lane builds against these.
export {
  describeWalletError,
  classifySendResult,
  type WalletError,
  type WalletErrorKind,
  type WalletOutcome,
  type SendHandle,
} from './wallet';

// ---- nim-format ----
export {
  LUNA_PER_NIM,
  NIM_DECIMALS,
  fmtNim,
  fmtNimBalance,
  fmtUnits,
  fmtFiat,
  lunaToNim,
  nimToLuna,
  parseNim,
  type FmtNimOptions,
} from './format/nim';

// ---- memo (the tx data field, which is capped in BYTES, not characters) ----
// Build only. Parsing a memo back apart belongs to another package, by design.
export {
  buildMemo,
  memoByteLength,
  MemoTooLongError,
  MAX_TX_DATA_BYTES,
  MEMO_SEP,
  MEMO_TAG_RE,
  MEMO_ID_RE,
  type BuildMemoArgs,
} from './format/memo';

// ---- i18n ----
export {
  createI18n,
  type I18n,
  type I18nOptions,
  type Locales,
  type LocaleMessages,
  type TranslateParams,
} from './i18n';

// ---- shell strings + helpers ----
export {
  shellLocales,
  mergeLocales,
  SHELL_LANGUAGES,
  FEATURED_LANGUAGES,
  type ShellLanguage,
} from './locales';

// ---- flags (the fleet-standard flag-hex: inlined artwork + per-flag fit) ----
export { FLAG_SVG, flagDataUrl } from './flags/data';
export { FLAG_FIT, type FlagFit } from './flags/fit';
export { buildFlagHex, type FlagHexOptions } from './ui/flag-hex';

// ---- chart geometry (SVG path maths; no data, no colours, no markup) ----
export {
  areaPaths,
  type AreaPaths,
  type AreaPathsOptions,
  donutArcs,
  type DonutArc,
  donutPoint,
} from './ui/chart-geometry';

// ---- vanilla UI ----
export {
  mountProfileWidget,
  type ProfileWidgetOptions,
  type ProfileWidgetHandle,
} from './ui/profile';
export {
  mountLanguageSwitcher,
  type LanguageSwitcherOptions,
  type LanguageSwitcherHandle,
} from './ui/language-switcher';
export {
  mountLanguagePill,
  type LanguagePillOptions,
  type LanguagePillHandle,
} from './ui/language-pill';
export {
  mountWalletPill,
  type WalletPillOptions,
  type WalletPillHandle,
} from './ui/wallet-pill';
// The mini wallet: the fleet's ONE header control. `mountCornerControl` and the
// CornerControl* types are the original names, kept as aliases so a version
// bump never costs an app an edit.
export {
  mountMiniWallet,
  mountCornerControl,
  type CornerControlOptions,
  type CornerControlOptions as MiniWalletOptions,
  type CornerControlHandle,
  type MenuRow,
  type CornerControlHandle as MiniWalletHandle,
  type ShellContact,
  addressGrid,
  menuShift,
  // Every rule the mini wallet can put on a page, for a strict-CSP host that
  // passes `injectStyles: false` and ships it itself (= dist/app-shell.css).
  MINI_WALLET_CSS,
} from './ui/corner-control';
// Host branding. `theme` on the mini wallet is the front door; these are for a
// host that wants the same tokens on a surface of its own, or wants to read the
// expansion (a docs page, a theme picker) without mounting anything.
export { applyTheme, themeVars, type ShellTheme } from './ui/theme';
// Nimiq Pay native fullscreen (SDK 0.2.4 host API): detect, ask first, fail quietly.
export {
  getPayFullscreenHost,
  isPayFullscreenSupported,
  getPayFullscreen,
  enterPayFullscreen,
  exitPayFullscreen,
  watchPayFullscreen,
  offerPayFullscreen,
  askPayFullscreen,
  type PayFullscreenHost,
  type FullscreenAnswer,
  type FullscreenOffer,
  type OfferPayFullscreenOptions,
} from './ui/fullscreen';
// The corner mounts this itself from `assets`; exported for hosts that want the
// balance stack on a page of their own (a wallet screen, a funding view).
export {
  mountAssetList,
  type ShellAsset,
  type AssetListOptions,
  type AssetListHandle,
} from './ui/asset-list';
// EVM browser wallets (MetaMask and anything else on EIP-1193) for the Polygon
// side: discovery, connect, address, ERC-20 balances. Additive, and separate
// from the Nimiq `Wallet`. The mini wallet draws it from its `evm` option.
export * from './evm';
export {
  mountEvmSection,
  type EvmSectionOptions,
  type EvmSectionHandle,
} from './ui/evm-section';
export type { MenuWallet, MenuWalletCoin } from './wallet/menu-wallet';
// The corner's Report a bug row wires itself from `reportBug`; these are for
// hosts that want the sheet from their own entry point, or the validator alone.
export {
  openReportBugSheet,
  defaultReportBugRepo,
  validateFeedbackInput,
  submitFeedback,
  submitToBot,
  scrubAddresses,
  collectDiagnostics,
  type ReportBugOptions,
  type ReportBugBot,
  type ReportBugType,
  type FeedbackInput,
  type SubmitFeedbackResult,
} from './ui/report-bug';
// Rate this app: the corner wires the row from `rateApp`; these are for hosts
// with another entry point.
export {
  openRateAppSheet,
  createRateClient,
  defaultRateApp,
  shortAddress,
  validateRateInput,
  splitIdea,
  RATE_SERVER,
  type RateAppOptions,
  type RateInput,
  type RateKind,
  type RateSubmitResult,
  type SimilarPost,
} from './ui/rate-app';
export {
  installReportCapture,
  clearReportCapture,
  pageContext,
  type PageContext,
} from './ui/report-capture';

// ---- deeplink (open in Nimiq Pay: link builder, opener ladder, gate) ----
export {
  buildOpenInPayUrl,
  payMiniAppSchemeTarget,
  encodeMiniAppUrlValue,
  detectMobilePlatform,
  detectInAppBrowser,
  isInsideNimiqPay,
  openInNimiqPay,
  mountOpenInPayGate,
  APP_STORE_URL,
  PLAY_STORE_URL,
  NIMIQ_PAY_PACKAGE,
  IOS_STORE_FALLBACK_MS,
  autoOpenInNimiqPayOnce,
  type AutoOpenResult,
  type SessionStorageLike,
  type OpenInPayUrls,
  type BuildOpenInPayOptions,
  type MobilePlatform,
  type InAppBrowser,
  type DeeplinkWindow,
  type DeeplinkDocument,
  type OpenInNimiqPayOptions,
  type OpenInNimiqPayResult,
  type OpenRoute,
  type OpenInPayGateOptions,
  type OpenInPayGateHandle,
  type GateVariant,
} from './deeplink';

// ---- names ----
// NNS (nimiqnames.com) resolution for the recipient field. The registry is
// theirs; see names/index.ts for why the fleet reads it rather than runs one.
export {
  nameQuery,
  createNameResolver,
  NNS_RESOLVERS,
  NIM_RESOLVERS,
  nimQuery,
  type NimResolverOptions,
  type NameLookup,
  type NameResolver,
  type NameResolverOptions,
  type NnsResolverEndpoint,
} from './names';

// ---- the fleet fee rule (Andrew yes 2026-12-03): words, table, member level, yield ----
export {
  FEE_TABLE,
  FEE_WORDS,
  FEE_NOTICE_DAYS,
  MEMBER_LEVEL_LUNA,
  MEMBER_WINDOW_DAYS,
  feeBps,
  feeLuna,
  fmtFeeBps,
  levelForStake,
  type FeeKind,
  type FeeRow,
  type MemberLevel,
} from './fees/rule';
export {
  COOL_API_BASE,
  createMemberLevelReader,
  parseMemberStanding,
  type MemberLevelReader,
  type MemberLevelReaderOptions,
  type MemberStanding,
} from './fees/member';
export { readNetworkYieldBps } from './fees/yield';
export { mountFeeTable, FEE_TABLE_CSS, type FeeTableHandle, type FeeTableOptions } from './ui/fee-table';
export {
  mountLongPress,
  LONG_PRESS_CSS,
  type LongPressHandle,
  type LongPressOptions,
  type LongPressTimers,
} from './ui/long-press';

// Hot wallet: the player's own spending cap and the top-up warning (2026-12-15).
export * from './hotwallet';
