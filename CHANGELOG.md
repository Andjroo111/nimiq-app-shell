# Changelog

Started at v0.35.0. Earlier releases are in the git log (`release:` commits) and in
docs/NEXT-SESSION.md.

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
