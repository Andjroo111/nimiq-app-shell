# Changelog

Started at v0.35.0. Earlier releases are in the git log (`release:` commits) and in
docs/NEXT-SESSION.md.

## Unreleased

- The dark mode cell in the menu strip shows what a tap does: a moon and "Dark" on a light site, a sun and "Light" on a dark one, in the same colour as the other icons (it turned blue before). It is now a plain button: `role="switch"` and `aria-checked` are gone, so a test that reads them should read the label. Screen readers hear "Dark mode" or "Light mode". `onToggle` must switch the theme before it returns. New locale keys `shell.light`, `shell.darkMode` and `shell.lightMode` in all 13 locales.
- Popup sheet shadow blur is now 20px, down from 28px. A 28px blur painted the wallet menu broken on Android Chrome 133 (#73), and the sheet scrolls with a sticky close button the same way. Hosts that set `--nq-cc-menu-shadow` are unchanged.

## v0.43.3

| Change | What it does for an app |
|---|---|
| Stricter member level reads | A level reply from nimiq.cool now counts only when its `address` matches the one asked for, `minStakeLuna` is a whole luna amount, `windowDays` (when sent) is a whole 7 or more, and `asOf` (when sent) is a number no more than 5 minutes ahead. Anything else, including `null` for either field, reads as level 0, the full fee. A missing `windowDays` still reads as 7 and a missing `asOf` as unknown. `parseMemberStanding(body, expectedAddress?, now?)` checks the address only when `expectedAddress` is passed (the reader always passes it), so it no longer works as a bare `.map` callback: write `bodies.map((b) => parseMemberStanding(b))`. |

## v0.43.2

| Change | What it does for an app |
|---|---|
| Member level and pool yield read from nimiq.cool | `COOL_API_BASE` is `https://nimiq.cool`, not the Fly origin, which answers 403 once cool locks it. Without this bump, every member reads level 0 (the full fee) and the yield shows nothing after the lock. A site that passes its own `base` keeps it. |
| The menu paints whole on Android Chrome | The default menu shadow blurs 20px, not 28px. At 28px, Android Chrome 133 and the MetaMask WebView painted a second icon strip over a sticky header and left the middle see-through. A host that sets `--nq-cc-menu-shadow` keeps its own value. |
| Empty `txHash` note | From the Hub, a send result with an empty `txHash` and no `serializedTx` means not confirmed: tell the user to check their history before sending again. It never means sent and never means not sent. With `serializedTx` set, the send went out; an app that uses `payThenConfirm` returns `result.txHash || result.serializedTx` from `send`, or it reads that sent payment as pending. |

## v0.43.1

| Change | What it does for an app |
|---|---|
| The guards against paying twice outlive a remount | An app that remounts the mini wallet for a theme change no longer loses an open payment, an open Cashlink, or the warning on an unconfirmed recipient. The new menu stays locked until the wallet answers, then shows the answer. Keep passing the same `wallet` object. |

## v0.43.0

| Change | What it does for an app |
|---|---|
| Short mini wallet menu with an icon strip | Everything below the wallet sections moves into one bottom icon strip (Language, optional Dark switch, Report, More) and two sub-views (Language and More). On testnet, the Network / Testnet badge stays below the strip on the main view. Language-only and Nimiq Pay menus with Language as the only visible cell open straight to the language grid with its back button hidden. |
| `darkMode` option | Pass `darkMode: { isDark, onToggle }` to show the Dark switch (`role="switch"`) in the icon strip. It re-reads `isDark()` on mount, on menu open, and after each tap, and leaves the menu open. |
| More sub-view | Holds Show amounts in, Open in Nimiq Pay, host `menuRows`, Switch account, Rate this app, and Disconnect. The More cell hides whenever nothing inside More is visible in the current state and updates on every account change. |
| `signedOut` on a `menuRows` row | The row also shows while no wallet is connected. Default stays connected only. |
| Icon weight (Andrew, 2026-12-19) | The Switch account outline is thicker, and app row icons draw at the star's 16px height, so every glyph in the strip and in More carries about the same weight. |
| Migration note | Hosts that insert their own rows into `.nq-cc-view-main` or look up `.nq-cc-acc` must move to `menuRows` and `darkMode`. |
| New locale keys | `shell.dark`, `shell.more`, and `shell.reportShort` added to all 13 shipped locales. |
| Language cell | The strip's Language cell has the class `.nq-cc-cell-lang` and shows the language's own name ("English"); the Report cell shows the short word. The full phrases are in `aria-label`. Tests that look for "Language" or "Report a bug" as text need this. |
| `wallets` option and unified wallet row | All non-Nimiq wallets (`evm` and host-supplied `MenuWallet` entries) now sit behind one **Add a wallet** row (labelled **Other wallets** while no wallet of any kind is connected) with up to 4 logos. Connected wallets appear on the main menu with logo, name, short address, coin marks, and chevron, and open a per-wallet view with centred short address, assets (or coin marks and names when `assets()` is absent), and centred Disconnect. Removes the "Other chains" heading and the "Nimiq" label above the signed-out Connect button. |
| New public types and coin marks | Exports `MenuWallet` and `MenuWalletCoin` (`src/wallet/menu-wallet.ts`) from the package root. Adds verbatim BTC, USDC and USDT SVG marks in `src/ui/coin-icons.ts`. |
| `mountEvmSection` layout (breaking if you call it directly) | Token rows and Disconnect now show after the connected wallet's row is tapped, not at once. `mountMiniWallet` callers change nothing. |
| Wallet locale keys updated | Adds `shell.addWallet`, `shell.otherWallets`, `shell.walletOpenInApp`, and `shell.walletInstall` to all 13 shipped locales; removes unused `shell.evmOtherChains` and `shell.evmSub`. |

## v0.42.1

| Change | What it does for an app |
|---|---|
| `connect` and `pay` open the Hub's window in the tap itself | Safari blocks a window that opens too late after the tap; on an iPhone a lock request in between was enough. Once the Hub code is loaded, both now open it at once, as `signMessage` and `createCashlink` already did. `signAndSend` does too when you pass `validityStartHeight`; without it the block height is read first. |
| The shell loads the Hub code before the tap | When the wallet menu opens and when the pill shows Connect. An app with its own button must `await wallet.prepareSigning()` before it offers the button, and must not await anything between the tap and the wallet call. |
| One load of the Hub code | Callers who ask while it loads share that load. A failed load is tried again at the next call. |
| A payment stays with its account | If the account is disconnected or switched while the Hub code or the block height loads, `pay` and `signAndSend` refuse before the Hub opens ("connect a wallet before paying" or "sending"), so nothing was sent. |

## v0.42.0

| Change | What it does for an app |
|---|---|
| App rows in the wallet menu (`menuRows`) | An app can put its own rows above Switch account, with a label, an optional icon and `onSelect`. They show only while connected, in Nimiq Pay too. Without the option nothing changes. |
| Guards against paying twice (#63) | While a payment or Cashlink from the wallet menu is open, a second tap does nothing. After an unclear wallet answer (timeout, lost connection, closed window, empty answer) `payThenConfirm` reports `pending`, never `cancelled` or `failed`. The send sheet empties its fields, shows "We could not confirm this payment. Check your history before sending again." instead of a tick, and warns again at the next payment to the same address. It warns, it does not block. |
| Details follow the account (#63) | After an account switch the name, address, QR code and balances change at once. A signature reports the address that really signed, worked out from the returned public key. Only the shell's own demo wallet counts as a demo. |
| Dead mainnet fallback node dropped | `rpc.mainnet.nimiq.network` no longer exists, so a failed read now reports the real error from `rpc.nimiqwatch.com` sooner. There is no second mainnet node until a working one is chosen. |

## v0.41.0

| Change | What it does for an app |
|---|---|
| Transaction page counts (`parseNimTransactionPage`, `createNimHistoryPageReader`) | Returns `{ rows, rawCount, droppedCount, harmlessCount, lastRawHash }` so an app can tell a complete history from a partial one and advance cursors past dropped tail rows. The page reader names the node that served a page; pass that page back as `after` and the same node answers. It throws on a page with no valid last hash and on a `max` outside 1 to 500. HTTP errors carry a numeric `status` property (`NimHistoryHttpError`), so 429 rate limits are recognisable. `parseNimTransactions` and `createNimHistoryReader` keep their existing behaviour. |
| Account types on `ShellTx` (`senderType`, `recipientType`) | Optional fields decoded from `fromType` and `toType` (0 to 3 or `basic`, `vesting`, `htlc`, `staking`). Unknown values stay undefined and never drop a row. |

## v0.40.0

| Change | What it does for an app |
|---|---|
| Hot wallet limit and top-up sheet (Andrew, 2026-12-15) | `readHotCap` / `writeHotCap` keep the player's own limit on the device. `runHotTopUp` runs a top-up: checks the limit, shows `confirmHotTopUp`, checks again, then sends, one at a time across tabs. An amount handed to the wallet counts against the limit until it arrives; `send` throws `TopUpNotSent` when nothing left the wallet. Browsers without Web Locks get `blocked`. A damaged limit record counts as 0, so nothing is added until the player sets a new one. |
| Press and hold button | `mountLongPress` is a port of Nimiq's LongPressButton: 3 seconds, fills from the centre. |
| Pop-ups take the Nimiq wallet frame (Andrew, 2026-12-15) | Add funds, Report a bug, Rate this app and the fullscreen prompt share one frame: flush with the bottom, full width up to 420px, then centred. No app change is needed, unless the app injects no styles (`injectStyles: false`): then load `SHEET_FRAME_CSS` too, or `MINI_WALLET_CSS`, which carries it. |

## v0.39.1

| Change | What it does for an app |
|---|---|
| One icon column in the menu, solid glyphs (#54) | Rate this app, Report a bug and Switch account line up with the Other chains wallet rows: icon in a 28px column at the same x, label 12px after it. The star is Nimiq `star`, solid; the wallet fallback mark is the solid credit card; the bug draws 16px tall. No app change is needed; a host that patched these icons in its own CSS can drop the patch. |

## v0.39.0

| Change | What it does for an app |
|---|---|
| Send step one carries the wallet frame (Andrew, 2026-12-03) | The Enter Address screen always shows the Contacts row: the last 3 recipients per sender (kept on the device), padded with placeholder seats. It always offers "Address unavailable? Create a Cashlink" in Hub mode, through the new optional `Wallet.createCashlink()`. A host `createCashlink` option still wins. No app change is needed. |

## v0.38.0

| Change | What it does for an app |
|---|---|
| Flat 5% Cool pool row (Andrew, 2026-12-03) | New fee kind `pool`: 5% of rewards at every level, printed in every column of the fee table. `feeBps('pool')` is 500. Earn (3 / 2 / 1%) is store sales and name resales. New keys `shell.feeRowPool`, `shell.feeBaseRewards` in 13 locales. |

## v0.37.0

| Change | What it does for an app |
|---|---|
| The fleet fee rule (Andrew yes, 2026-12-03) | `FEE_TABLE`, `feeBps`, `feeLuna` (rounds down for the payer), `levelForStake` (1M / 10M NIM), `fmtFeeBps`, `FEE_WORDS`, `FEE_NOTICE_DAYS`. One copy of the rule for every site. |
| Shared fee words, 13 locales | Fee (ours), Maker's markup, The house is the maker, Network fee, Total, of the amount / of winnings / of what you receive, "NIM transfers here carry no network fee.", "Fees only go up after 30 days notice." |
| `mountFeeTable` | The four-row fee table, the reader's level column marked, the notice line under it. `FEE_TABLE_CSS` for strict-CSP hosts. |
| `createMemberLevelReader` | The member level from Cool's `GET /api/level/:address`, cached 5 min. Every failure reads as level 0, the full fee. Default base `https://nimiq-cool.fly.dev` while the apex sits behind Cloudflare Access. Returns level 0 until Cool ships the route. |
| `readNetworkYieldBps` | The one staking yield figure, Cool's measured `apyBps`; null renders nothing. |
| Transaction detail | The chain cost is labelled "Network fee", no longer "Fee". |

## v0.36.1

| Change | What it does for an app |
|---|---|
| Transactions are collapsed in the menu | The main view shows one "View transactions" link and no rows (Andrew, 2026-12-03). The list and its history read open on tap; opening the menu makes no history request. New locale key `shell.viewTransactions` in all 13 locales replaces `shell.allTransactions`. |
| Switch account icon | Solid arrowheads and a 1.5 outline, so the two arrows read at arm's length on a phone. |
| Includes v0.35.3 | The rate sheet's Hub log-in hint. |

## v0.36.0 (do not use)

A mis-tag: it points at the v0.35.3 commit, whose dist has none of the above, and the repo's tag rules keep it from being deleted. Pin v0.36.1.

## v0.35.3

| Change | What it does for an app |
|---|---|
| Rate this app says where to log in | When the Hub knows no wallet in this browser it shows an empty account list, and closing it used to end on "The wallet did not sign". In Hub mode the sheet now adds: log in to your Nimiq Wallet in this browser at wallet.nimiq.com, then try again. Browsers keep the Hub login apart (Brave and Safari on one iPhone, 12-03). Nimiq Pay keeps the plain message. |

## v0.35.2

| Change | What it does for an app |
|---|---|
| The rate sheet, the bug sheet and their toast keep their own ink | On a host whose dark mode turns its ink light, the sheets' title, typed text, tabs and Send were pale lavender on white (nimiq.cool, iPhone, dark mode). The sheets sit outside `.nq-cc` and inherited that ink. Each scrim now pins its surface, ink, muted, accent and button tokens and `color-scheme: light`, so no host needs a patch. A `theme` passed to the mini wallet still wins. |
| Placeholders | Use the muted ink, readable on the white field. |

## v0.35.1

| Change | What it does for an app |
|---|---|
| **Security** | The rating sheet now signs only nimiq.build's own sign-in text for this app; any other challenge is refused. Upgrade from v0.35.0. |
| `/api/session` gets `prefix` | The envelope the wallet reports (`signed-message`, or `unknown` from Nimiq Pay), so the server picks the right verifier. |
| `rate-app.ts` iterates NodeLists with `Array.from` | The shell typechecks again in apps whose tsconfig has no `DOM.Iterable` lib (nimiq.tips failed its v0.35.0 bump with TS2488). No behaviour change. |
| Guard test | `bun test` now compiles `src/` with lib `["ES2022", "DOM"]` only, so a spread or `for...of` over a NodeList fails here, not in a fleet app. |

## v0.35.0

| Change | What it does for an app |
|---|---|
| "Rate this app" row and sheet | A row directly above Report a bug opens a sheet with five stars, a Review or Idea toggle, "Already suggested" ideas with a Me too vote, and an anonymous switch. It posts to nimiq.build, the fleet's public board for ratings and ideas, signed with the person's wallet. A full address is never shown: `NQ12 ... AB34` or Anonymous. |
| `rateApp` option on `mountMiniWallet` | Left undefined, the app slug is derived from the hostname by the same function as `reportBug`, and an unknown host gets no row. `false` opts out. `{ app, server }` overrides; the server defaults to `https://nimiq.build`. Hidden without a `wallet` and for identity accounts. |
| `Wallet.prepareSigning()` | New, optional. Loads what `signMessage` would load on first use (the Hub client), so a later `signMessage` inside a tap needs no await. |
| `HubBackend.signMessage` | Opens the Hub popup inside the tap once the client is loaded, instead of after an await that Safari treats as outside the gesture. Same result shape. |
| Strings | 22 new `shell.rate*` keys in all 13 locales (the 12 non-English ones machine translated). |
| CSS | `RATE_SHEET_CSS`, included in `MINI_WALLET_CSS` and dist/app-shell.css. No style attributes; `styleNonce` reaches it. |

Exports added: `openRateAppSheet`, `createRateClient`, `defaultRateApp`, `shortAddress`,
`validateRateInput`, `splitIdea`, `RATE_SERVER` and the `RateAppOptions`, `RateInput`,
`RateKind`, `RateSubmitResult`, `SimilarPost` types.

For a fleet app nothing needs wiring: on a fleet hostname the row appears once nimiq.build
lists the app in its `APPS` and `ALLOWED_ORIGINS`.
