# nimiq-app-shell

<!-- nimiq-north-star -->
> 🧭 **North Star** · Every Nimiq project aligns to one shared set of values and a single mission. See the canonical [Nimiq Values & North Star](https://github.com/Andjroo111/nimiq.life/blob/main/NORTH-STAR.md).

Framework-agnostic vanilla-TS **shell** for the Nimiq app fleet. One small
package that gives every chain app the same four things, with no framework
lock-in (the chain apps are vanilla, not Vue):

1. A **dual-mode wallet**, one unified API that auto-detects whether it's running
   inside **Nimiq Pay** (the official mini-app SDK) or as a **standalone web app**
   (the Nimiq **Hub**), and routes every call to the right backend.
2. **nim-format**, the `fmtNim` / `fmtFiat` / `lunaToNim` / `nimToLuna` /
   `parseNim` luna formatter (registry `amount` component semantics, U+202F
   grouping, no float loss).
3. An **i18n engine**, a zero-dependency translator with `?lang=` / Nimiq-Pay /
   `localStorage` / browser language resolution, runtime switching, and no reload.
4. The **mini wallet**, the fleet's ONE header control. Wallet state on the
   face; language, reference currency, balances, receive/send and the bug
   reporter one click away in a single menu. Mountable into any container.

It is built for **Bun** and for **no-bundler vanilla PWAs**. It does **no chain
reads** (balances, settlement watching), that's
[`nimiq-settlement`](https://github.com/Andjroo111/nimiq-settlement)'s job. Its only
cashlink is the Hub's own popup (`wallet.createCashlink()`, Hub mode only); apps
that mint cashlinks themselves do it via `signAndSend` plus their own offline codec.

---

## Install (Bun git-dep)

```jsonc
// package.json
{
  "dependencies": {
    "nimiq-app-shell": "github:Andjroo111/nimiq-app-shell#v0.1.0"
  }
}
```

```bash
bun add github:Andjroo111/nimiq-app-shell#v0.1.0
```

The package exports source TypeScript (`"exports": "./src/index.ts"`), Bun and
modern bundlers consume it directly, the same pattern as `nimiq-settlement`.

Peer deps: `@nimiq/hub-api` and `@nimiq/mini-app-sdk` are runtime dependencies and
come along automatically. `@nimiq/iqons` is an **optional** peer, install it only
if you want real identicons in the profile widget (otherwise it shows the Nimiq
hexagon placeholder).

---

## Dual-mode wallet

```ts
import { createWallet } from 'nimiq-app-shell';

const wallet = createWallet({ appName: 'My Nimiq App' });
// wallet.mode === 'miniapp'  when running inside Nimiq Pay
// wallet.mode === 'hub'      when running as a standalone web app

const account = await wallet.connect(); // { address, label } | null
//  null on a mobile Hub redirect — the account arrives via onAccountChange on return.

wallet.onAccountChange((acc) => render(acc));

const { txHash } = await wallet.signAndSend({
  recipient: 'NQ…',
  valueLuna: 100_000,        // 1 NIM = 100 000 Luna
  // data: 'thanks!',         // optional UTF-8 or Uint8Array — apps encode cashlinks here; a hex string is text, pass bytes
});

// Prove wallet ownership by signing a challenge (Sign-in-with-Nimiq). Requires
// a connected account. The returned proof is the exact shape a Nimiq signed-
// message verifier (e.g. @nimiq-captcha/core) consumes — hand it straight in.
const proof = await wallet.signMessage(serverChallengeString);
// → { address, message, publicKeyHex, signatureHex }

wallet.disconnect();
```

### How detection works

| Signal | Result |
| --- | --- |
| `window.nimiqPay` present (Nimiq Pay injects it before your script runs) | **miniapp** mode → `@nimiq/mini-app-sdk` (`window.nimiq`) |
| `window.nimiq` provider present | **miniapp** mode |
| neither present | **hub** mode → `@nimiq/hub-api` (popup on desktop, redirect on mobile) |

Detection is **synchronous** (`detectModeSync`), it never blocks boot on the
mini-app SDK's `init()` poll (which times out ~10s standalone). You can force a
backend with `createWallet({ mode: 'hub' })` and inject fakes via the advanced
options (used by the tests).

### Routing

| Unified call | miniapp backend | hub backend |
| --- | --- | --- |
| `connect()` | first **basic** account of `provider.listAccounts()` → `{address, label:''}` | `hub.chooseAddress()` → `{address, label}` |
| `signAndSend({…, data})` | `sendBasicTransactionWithData` (data as text, Pay utf-8 encodes it; bytes that are not utf-8 are refused, nothing sent) | `signTransaction` (basic transfer, `extraData` bytes) |
| `signAndSend({…})` | `sendBasicTransaction` | `signTransaction` |
| result | `{ txHash: serializedTx, serializedTx }` | `{ txHash: hash, serializedTx }` |
| `signMessage(message)` | `provider.sign(message)` (hex pubkey/sig) | `hub.signMessage({signer, message})` (bytes → hex) |
| result | `{ address, message, publicKeyHex, signatureHex }` | `{ address, message, publicKeyHex, signatureHex }` |

`signMessage` returns a normalised wallet-proof both backends agree on. The Hub
path is interop-verified against `@nimiq-captcha/core`'s signed-message verifier
(the Nimiq `"\x16Nimiq Signed Message:\n"` prefix convention); pass the
verifier's canonical challenge string **unmodified**.

**The wallet opens inside the tap (v0.42.1).** The Hub opens a window, and Safari
blocks one that opens too late after the tap. On an iPhone a lock request between
the tap and the window was enough (2026-12-19), so put no waits there.
Call `await wallet.prepareSigning()` before you offer the button (it loads the Hub
client, a dynamic import). After that `connect()`, `pay()`, `signMessage()` and
`createCashlink()` open the window in the same tick they are called, so call them
first thing in the click handler: no `await`, lock request or fetch before them.
Fetch whatever you sign (a server challenge) ahead of the tap. `signAndSend()`
does the same when you pass `validityStartHeight`; without it the block height is
read first. Optional on `Wallet`; the mini-app backend has nothing to load.

The mini-app SDK returns the serialized transaction (not a hash), so in miniapp
mode `txHash` carries that serialized form and `serializedTx` is set too, callers
always get a non-empty handle.

Inside Nimiq Pay (SDK 0.2.4) the miniapp backend also:

| guard | what it does |
| --- | --- |
| HTLC filter | with several listed addresses, only a `basic` one (RPC `getAccountByAddress`) can be the identity; none basic means not connected; RPC unreachable keeps Pay's order |
| consensus wait | a send waits up to 20s (`miniApp.consensusTimeoutMs`) for consensus; still syncing throws before anything is sent |
| validity height | `validityStartHeight` = max(Pay height, RPC head) on the host's declared network; an RPC head from another chain is ignored |
| error shapes | a thrown `NimiqProviderError` and a returned `{ error }` become the same `Nimiq Pay: …` Error; declines classify as `cancelled` |

### Fullscreen in Nimiq Pay

Pay 0.2.4 hosts expose native fullscreen, and Pay shows no prompt of its own,
so the app must ask. `offerPayFullscreen` does nothing on older hosts, asks once
per launch, remembers "Don't ask again", and never throws.

```ts
import { offerPayFullscreen, askPayFullscreen, watchPayFullscreen } from 'nimiq-app-shell';

watchPayFullscreen();  // sets html[data-pay-fullscreen] for your inset CSS
await offerPayFullscreen({ ask: () => askPayFullscreen(document, i18n) });
// → 'entered' | 'declined' | 'muted' | 'asked' | 'already' | 'unsupported' | 'failed'
```

---

## NIM formatting (`nim-format`)

The fleet-canonical luna/NIM formatter, the single most re-implemented snippet
in the fleet, now implemented once. String-based digit math (no float loss,
bigint-safe) following the `nq` registry `amount` component's semantics exactly:
half-up rounding, trailing-zero trim padded to `minDecimals`, and integer digit
grouping with U+202F (narrow no-break space) only above 4 integer digits.

```ts
import { fmtNim, fmtFiat, lunaToNim, nimToLuna, parseNim } from 'nimiq-app-shell';

fmtNim(1234567890);                    // '12 345.6789'  (U+202F separators)
fmtNim(500000);                        // '5.00'          (minDecimals 2 default)
fmtNim(123500, { maxDecimals: 2 });    // '1.24'          (half-up)
fmtNim(500000, { signed: true });      // '+5.00'         (tx-feed style)
fmtNim(1234567890, { grouping: false }) // '12345.6789'

fmtFiat(12.5, 'USD', 'en-US');         // '$12.50' (narrow symbol, Intl decimals)

// Same engine at any asset's decimals (v0.10.0) — `fmtNim` is this, pinned to 5.
fmtUnits(45200000n, 6);                // '45.20'    (USDT)
fmtUnits(120000n, 8);                  // '0.0012'   (BTC — maxDecimals defaults
                                       //  to the asset's own width, then trims,
                                       //  so never '0.00120000')
fmtUnits(9007199254740993n, 8);        // '90 071 992.54740993' — exact past
                                       //  2^53, where `Number(x) / 1e8` lands
                                       //  on ...92 and shows a wrong balance

lunaToNim(100000);                     // 1
nimToLuna(12.5);                       // 1250000
parseNim('12 345.6789');               // 1234567890 (validates; throws on junk,
                                       //  >5 decimals, unsafe range)
```

**Vendored bundle:** apps on the scaffold's `build:shell` pattern (esbuild →
`public/vendor/app-shell.js`) get all of this in the same single file:
`import { fmtNim } from './vendor/app-shell.js'`. There is no separate
standalone build, the module rides the shell bundle.

---

## i18n engine

```ts
import { createI18n, shellLocales, mergeLocales } from 'nimiq-app-shell';
import myAppLocales from './locales'; // your own { en: {...}, de: {...}, … }

const i18n = createI18n({
  locales: mergeLocales(shellLocales, myAppLocales), // shell strings + yours
  fallback: 'en',
});

i18n.t('shell.connectWallet');            // → "Connect wallet"
i18n.t('welcome', { name: 'Andjroo' });    // → interpolates {name}
i18n.setLanguage('de');                   // runtime switch, persists, no reload
i18n.onChange((id) => rerender());
```

### Language resolution priority (on init)

1. `?lang=` URL param, for deep-links and the **nimiq.life** handoff
2. `window.nimiqPay?.language`, the language the user picked in Nimiq Pay
3. `localStorage`, the visitor's last explicit choice
4. `navigator.language.split('-')[0]`, e.g. `pt-BR` → `pt`
5. `fallback` (default `'en'`)

The resolved language is persisted to `localStorage`, mirrored to
`document.documentElement.lang`, and `setLanguage` emits `onChange` so the UI
re-renders in place. Unknown keys fall back to the fallback locale, then to the
key itself.

#### `?lang=` and the nimiq.life handoff

A directory/hub like **nimiq.life** can link to any app with `?lang=es`, and the
app boots in Spanish without the visitor touching a switcher, the URL param is
the highest-priority signal, and it persists so subsequent plain visits keep the
language.

### Shell strings

The shell ships its own ~dozen UI strings (`shell.connectWallet`,
`shell.disconnect`, `shell.copyAddress`, …) in **5 locales**: `en` (authoritative)
+ `de`, `es`, `fr`, `pt`. Spread `shellLocales` into your `createI18n` so the
profile widget and switcher render in the active language.

---

## The mini wallet

**This is the standard.** One control in the header corner, not a language
picker next to a wallet button. Mount it and you are done:

```ts
import { mountMiniWallet } from 'nimiq-app-shell';

mountMiniWallet(document.querySelector('#corner')!, { wallet, i18n });
```

The face shows wallet state: outline **Connect wallet ▾**, then identicon +
short label once connected. Everything else lives one click away in a single
menu. The main view holds the signed-out Connect section or the wallet block
(with Receive / Send and the address behind Receive), identity rows, Other
chains (EVM), and a bottom icon strip with Language, an optional **Dark** /
**Light** button, Report, and **More**. On testnet, the Network / Testnet badge stays
below the strip. Language opens the flag-hex grid directly. **More** holds
**Show amounts in**, **Open in Nimiq Pay**, host `menuRows`, **Switch
account**, **Rate this app**, and a quiet Disconnect.

Pass `darkMode: { isDark: () => ..., onToggle: () => ... }` to add the dark mode
cell to the icon strip. It names what a tap does: a moon and **Dark** on a light
site, a sun and **Light** on a dark one. `isDark()` is re-read at mount, at each
menu open, after each tap, and on a language change. The menu stays open. A theme that
switches later than the next tick shows once the menu is reopened.

Inside Nimiq Pay (`wallet.mode === 'miniapp'`) the wallet is ambient, so the
face collapses to the current-language flag. Omit `wallet` for the same pill in
language-only form, for pages with no wallet concept at all. When Language is
the only visible cell, opening the menu goes straight to the language grid with
its back button hidden.

> **Fonts are the host page's job.** The shell names Mulish (and Fira Mono for
> addresses) in its font stacks but never loads a font file: it is a library
> inside your page, and a second copy of a font your page already loads is
> wasted bytes. Load them in your `<head>` as `playground/index.html` does, or
> the controls fall back to `system-ui`. To use your own face instead, pass
> `theme.font` (see [Wearing your brand](#wearing-your-brand-v0190)).

> **Naming.** The component is the **mini wallet** and every doc here calls it
> that. `mountCornerControl` is its original name, kept as an alias so a version
> bump never costs an app an edit. `MiniWalletOptions` / `MiniWalletHandle`
> alias the `CornerControl*` types the same way. New code should use the mini
> wallet names.

### Single-asset and multi-asset are the SAME component

There is one mini wallet, not a NIM edition and a multi-chain edition. Which one
an app gets is decided by which balance seam it wires, and nothing else:

| The app holds | Wire | The account row shows |
| --- | --- | --- |
| NIM, and no node of its own | **nothing** | the NIM balance, read by the shell |
| NIM, with its own reader | `getBalanceLuna` | the NIM balance, from your source |
| more than NIM | `assets` | the fiat **total** over a per-asset stack |
| nothing to show | `balance: false` | no balance block at all |

**The first row is the default as of v0.21.0, and it is a fix, not a feature.**
The balance stack shipped in v0.14 behind an opt-in `getBalanceLuna`, and by
v0.20.3 not one of the nineteen fleet apps had wired one — so every mini wallet
in the fleet showed a connected account with no money in it, which is what
Andrew hit on nimiq.cool. A control that calls itself a wallet has to answer
"how much", so the shell now reads it (`getAccountByAddress` against
`rpc.nimiqwatch.com`, cached 30s, one call per menu open) unless the host says
otherwise. `balance: { rpc }` keeps the read on your own node; `balance: false`
turns it off; `getBalanceLuna` and `assets` both override it outright.

⚠ **It is skipped on `network: 'test'`.** The public testnet RPCs are all dead,
and reading MAINNET figures into a testnet UI is a WRONG number — worse than a
missing one. A testnet app wires `getBalanceLuna` itself.

Two components would mean two things to keep pixel-identical forever, which is
the exact drift this package exists to end. A betting app that adds USDC next
quarter changes one option; it does not migrate to a different control.

### Available and staked

The account row's NIM figure is the SPENDABLE balance and is labelled
"Available". Staked NIM sits in the staking contract, not in the account, so
`getAccountByAddress` never included it; the row now shows it as a quiet second
line ("Staked 10 034 NIM") and never adds it to the figure above. Send's
"Available:" hint and its max cap use the same spendable number.

Both lines are for reading at a glance: whole NIM from 1 000 NIM up, two
decimals below that, always rounded DOWN (`fmtNimBalance`). The Send step
keeps the exact figure, to the luna.

| Wired | Stake line comes from |
| --- | --- |
| nothing (built-in balance) | `getStakerByAddress` on the same node, same 30s cache, one extra request per read |
| `getBalanceLuna` | your `getStakedLuna(address)`, or no line |
| `assets`, `balance: false`, testnet | no line |

A failed or zero stake read hides the line and never touches the spendable
figure. The no-staker answer is an RPC error (`No staker with address`), read as 0.

### Transaction history

Under the Receive and Send bar: the last three transactions, then "All
transactions", a sub-view with month groups that loads older pages on demand.
Each row opens a detail view (full address plate, fee, date, message, and a
`nimiq.watch/#<hash>` link, the explorer the Nimiq wallet links to).

```ts
mountMiniWallet(el, { wallet, i18n, history: false });           // off
mountMiniWallet(el, { wallet, i18n, history: true });            // on, for a host with its own balances
mountMiniWallet(el, { wallet, i18n, history: { fetch: myIndexer } }); // your rows
// fetch(address, { max, startAt }) => Promise<ShellTx[]>, newest first,
// older than the tx hash `startAt` when given.
```

| Host wiring | History |
| --- | --- |
| nothing (built-in balance), Hub wallet, mainnet | ON, built-in read |
| `getBalanceLuna` or `assets` | OFF unless `history: true` or `{ fetch }` |
| `history: false`, `balance: false`, testnet | OFF (a `{ fetch }` still runs on testnet and with `balance: false`) |
| inside Nimiq Pay | OFF, always |

A host that wires its own balances is opt in because its account may not be a
plain wallet address (Hashmark's is a betting key), and the shell does not
guess. The built-in read is `getTransactionsByAddress(address, max, startAt)`
from the balance's node (`balance.rpc` when given). It reads when the menu
opens, never while it is closed, one request per read, and reuses its rows for
30s. Contact names come from
`contacts.list`, faces from `identicon`, fiat from `fiat.rate` at today's rate.
Messages are decoded only when they are clean UTF-8 text and are always set as
text, never markup.

### The older pills

`mountLanguagePill`, `mountWalletPill` and `mountLanguageSwitcher` are the
**superseded** v0.2.x chrome: a separate language control and a separate wallet
control. They still work and are still exported, but they are not the standard
and new apps should not reach for them.

```ts
// superseded — prefer mountMiniWallet
mountLanguagePill(document.querySelector('#lang')!, { i18n });
mountWalletPill(document.querySelector('#wallet')!, { wallet, i18n });
```

- **`mountLanguagePill`**, the compact control: current flag + caret → a
  scrollable white dropdown of the 11 `FEATURED_LANGUAGES`. **Theme-adaptive**
  (`currentColor`), so it reads on a navy header or a light one.
- **`mountWalletPill`**, hashmark-style **Connect wallet** pill that becomes a
  compact identicon pill + profile dropdown (address / copy / disconnect) once
  connected. Theme-adaptive.
- **`mountLanguageSwitcher`**, the flag-hex **row** (one button per language), for
  headers that prefer a row over the pill.
- **`mountProfileWidget`**, identicon + label + address + optional balance + copy /
  disconnect, for embedding a full profile.
- **`buildFlagHex(code)`**, the underlying renderer: a flag clipped into the Nimiq
  hexagon with a faint grey **flags-on-white** edge and per-flag fits (`FLAG_FIT`).
  Flag artwork is **inlined** (data URIs), no CDN, no asset files to vendor.
  The hexagon clip is applied to a `<g>` wrapping the `<image>`, never to the
  `<image>` itself: WebKit skips a `clip-path` referenced directly by an `<image>`
  whose data URI decodes after first paint, and the flag then renders as a rounded
  rectangle (v0.9.3, seen on a real iPhone). `flagHexMarkup(code)` is the same
  renderer returning a string, which is what the tests pin.

All inject their own `<style>` once and return a handle with `destroy()`.

### Multi-asset balances (v0.10.0)

The mini wallet was NIM-only: `getBalanceLuna?: (address) => Promise<number>`
is one address, one chain, luna's 5 decimals. Apps holding more than NIM pass
`assets` instead, and the account row's figure becomes the fiat **total**:

```ts
const account = await hub.chooseAddress({ appName, returnUsdcAddress: true });

mountMiniWallet(el, {
  wallet, i18n,
  assets: () => [
    { ticker: 'NIM',  name: 'Nimiq',      network: 'Nimiq',   decimals: 5,
      balance: () => nimBalance() },
    { ticker: 'USDC', name: 'USD Coin',   network: 'Polygon', decimals: 6,
      balance: () => usdcBalance(), address: account.usdcAddress },
    { ticker: 'USDT', name: 'Tether USD', network: 'Polygon', decimals: 6,
      balance: () => usdtBalance(), address: account.usdcAddress },
  ],
  fiat: { currencies: ['USD', 'EUR'], rate: (fiat, asset) => price(asset, fiat) },
});
```

> ### Bitcoin does not belong in this list
>
> Earlier versions of this example showed a `BTC` row. Through the Hub that row
> cannot be right, and the reason defeats reading as well as sending.
>
> `chooseAddress({ returnBtcAddress: true })` returns **a single unused BTC
> address, a different one on every call**, and change from any spend lands on
> yet another address. So a balance fetched for it is not the user's BTC
> balance; it is a fresh address holding approximately nothing. Sending is shut
> too: `SIGN_BTC_TRANSACTION` is deliberately absent from the Hub's
> third-party whitelist (`nimiq/hub` `src/lib/RpcApi.ts`).
>
> A BTC row is only correct for an app that holds its own BTC key and can
> therefore offer a stable address it derived itself. See issue #124 for the
> three identity models and which one an app is in.

USDC and USDT deliberately share one `address`: Polygon is account-model, so
both tokens live at the same address, and the ticker is what separates them.

**`network` is required** (v0.13.0). A ticker is not enough information to
receive safely: USDT exists on Ethereum, Tron, Polygon, Solana and BSC, and the
mini wallet can only ever accept the one the connected account holds. Someone
reading a bare `USDT` row and withdrawing from an exchange on Tron loses the
money. An optional field is a field that gets forgotten, and the cost of
forgetting this one is somebody's balance, so the compiler asks for it.

It shows in the row (`Tether USD · Polygon`, deduplicated when the name and the
network are the same word) and again on the receive screen, where the decision
is actually made.

### Receiving one asset (v0.13.0)

With `assets` wired, the balance rows are tappable and each opens a receive
screen for **that** asset: its own `address`, its own QR payload, and its chain
named on the screen rather than only in the row it was reached from.

Three things this gets right that one shared receive screen cannot:

- **The address is the asset's.** Before v0.13.0 the receive view always showed
  `wallet.account.address`, so a USDT row led to a NIM address, and
  `ShellAsset.address` was declared but read by nothing.
- **Every address gets the house grid**, at the row count its length calls for
  (see below). A 42-character Polygon address used to wrap as one ragged string
  with a stub second line.
- **The QR payload is not guessed from the ticker.** `nimiq:` is right for NIM
  and wrong for everything else, so it is only applied to the account address.
  An asset's default payload is the bare address, which every scanner
  understands, and `ShellAsset.uri` overrides it for hosts wanting EIP-681 or
  `bitcoin:`.

An asset without its own `address` is **not selectable**, and its row stays a
plain `div`. Falling back to the account address looked harmless and was the
opposite: the screen would print "Send USDT on Polygon only" over a NIM address,
and the warning made that pairing read as deliberate rather than as a bug.
Hashmark is exactly this shape, since its EVM key is not derived until a bet
flow runs, so its USDT row carries no address for most of a session.

### The address grid (v0.14.0)

Ported from the `nq` registry `address-display`, whose two formats agree on one
thing that is easy to miss: **the block is always three rows**. NIM is nine
four-character chunks in three columns; Ethereum is three fourteen-character
chunks in one. Keeping the row count constant is what makes a NIM address and a
Polygon one read as siblings at the same height.

| Address | Cells | Columns |
| --- | --- | --- |
| NIM, 36 chars | 9 of 4 | 3 |
| EVM / bech32, 42 chars | 3 of 14 | 1, upstream verbatim |
| legacy BTC, 34 chars | 3 of 12 and 11 | 1 |
| bech32m, 62 chars | 3 of 21 and 20 | 1 |

`addressGrid(address)` returns `{ cells, columns }` and is exported for hosts
rendering an address of their own.

**One upstream behaviour is deliberately not ported.** The registry does
`address.match(/.{14}/g)`, which returns only whole fourteen-character groups
and silently discards the tail: a 34-character legacy BTC address renders as 28
characters, truncated, and looks perfectly tidy while doing it. For a string
people paste money into that is not a rounding error. Rows here are near-equal
thirds instead, so every character survives at any length, and the 42-character
case still produces exactly the upstream split.

The invariant that matters: **the cells always rejoin to the input**, pinned
across five address formats.

### Languages and currencies (v0.15.0)

The mini wallet offers the **13 `FEATURED_LANGUAGES`** by default, the same 11
`mountLanguagePill` offered, because defaulting to the 5 the shell ships UI
strings for would silently cut every app on the old chrome from eleven languages
to five. nimiq.tech ships full translations for exactly these 11, so the pick is
real even where the shell's own strings fall back to English.

| Set | Count | |
| --- | --- | --- |
| Shell UI strings | 5 | en es de fr pt |
| `FEATURED_LANGUAGES` (the default) | 13 | + hi zh tr ha ko vi tl id |
| Nimiq wallet, for comparison | 9 | has nl ru uk, lacks hi ha ko tr vi |

Pass `languages` to narrow or widen it.

**Currencies: all 40 of the wallet's list carry flag artwork** (v0.16.0). The
package still does not limit them, since the host passes `fiat.currencies` and
an unknown ticker renders text-only rather than being refused. XOF is
deliberately text-only: the West African CFA franc is legal tender in eight
countries, so any single flag names the wrong one.

Both sets are checked against crypto ownership rather than intuition. Of the ten
largest crypto-owning countries, the mini wallet now speaks the language of six
(India, China, USA, Brazil, Vietnam, Nigeria) and shows the currency of nine.
The gaps are the Philippines, Pakistan, Indonesia and Iran; Filipino and
Indonesian are cheap to add, while Urdu and Persian need right-to-left support
this package does not have yet.

### Switching account (v0.14.0)

A quiet **Switch account** row above Disconnect. Connecting again IS the
switcher: `chooseAddress` reopens the Hub's own account picker, which is the
right screen for this and one we do not have to build. It needs no wiring and
appears on any mini wallet with a wallet, hub mode only.

Pass **`menuRows: [{ label, icon, onSelect }]`** to put your own rows in
**More**, above Switch account, for a connected wallet only. Add `signedOut: true` to a row
that should also show with no wallet connected. A tap closes the menu, focuses the wallet button
and runs `onSelect` in the same gesture. Labels stay in the language they had at mount.

`icon` is SVG markup you wrote yourself. It is inserted as HTML, so **never pass anything
a user or a server supplied**. Give it a `viewBox`, colour it with `currentColor`, and use
no `style` attribute or tag.

Pass **`switchAccount: false`** when `connect()` means something other than
"choose an account". Hashmark is the case: its wallet is an adapter over a
betting key, so connect() means "set up betting", changes the funding address
and can route to onboarding. Offering that as "Switch account" would describe an
action the app does not have, one line above the real Disconnect.

There is deliberately no in-menu account list. A fleet app cannot enumerate the
user's accounts (`LIST` is not third-party callable), and a worse copy of a
screen the Hub already ships is not worth owning.

Two things it gets right that are easy to get wrong:

- **Cancelling is a no-op.** Dismissing the Hub picker leaves the current
  account connected. This row sits one line above Disconnect, so an exploratory
  tap must never be destructive.
- **The previous account's money does not survive the switch.** Every balance on
  screen belongs to one address, and the asset list keeps its last value on
  purpose (a flaky RPC must not blank a real balance). Across a switch that rule
  is exactly wrong, so the NIM figure, the asset stack, the fiat total and any
  open receive screen are all cleared the moment the address changes. A dash is
  honest; a stale number is not. `mountAssetList` gained `clear()` for this.

This applies to ANY account change, not only the new row. An app calling
`connect()` again for its own reasons was already showing the old balance.

### Saved recipients (v0.14.0)

Sending means typing 36 characters, or pasting them and hoping. The send view
validates the format, which catches a typo but not a wrong address.

```ts
mountMiniWallet(el, {
  wallet, i18n,
  contacts: {
    list: () => myAddressBook(),                 // may be async, may throw
    add: (entry) => saveToMyAddressBook(entry),  // optional
  },
});
```

Wired, the recipient field grows a row of quiet name pills. Absent, the field is
exactly as it was.

It is a **host** seam because there is no shared address book to read: the Hub
exposes no contacts API to a third-party origin. That is fine, because the host
is the only party that knows anything useful anyway (nimiq.kids knows a child by
name, a POS knows the till), and this package should not grow a second thing it
persists.

- **`asset` scopes an entry to one chain**, and entries without it are NIM.
  Offering a Polygon address while sending NIM is offering a mistake.
- **Picking fills the field rather than bypassing it**, and scrolls it back to
  the start, because an address you cannot see the beginning of is not one you
  can check. Handing an address straight to the signer because a name was tapped
  removes the last chance to notice it is the wrong one.
- **`add` is asked after the send lands**, never between Send and the money
  moving, and only for an address the book does not already hold.
- **A failed contacts read renders no chips** rather than breaking the send view.

### Nimiq names (NNS)

With `names: true`, the send sheet's recipient field takes a name as well as
an address. Type
`gaston`, and a row appears with the face and first blocks of the address the
name proves to. Tapping it fills the field with that address and moves to the
amount step, where the recipient shows as `gaston`.

The registry is [NNS](https://nimiqnames.com) (selfcrypto, MIT), live on
mainnet. The shell does not run its own. Resolution is their
`@nimiqnames/resolver`, pinned exactly: two resolvers must agree, and each
answer's Merkle proof is recombined in the browser. Both resolvers are run by one
operator, as upstream's `resolver/dist/defaults.js` says, and no anchor publisher
is configured, so a found answer rests on that operator's honesty. Agreement
catches a drifted database or a bad deploy, not an operator who lies.

| field state | what the sheet shows |
|---|---|
| proven name | a row to tap; no auto-advance, since `gasto` may be registered too |
| delegated (`shop.gaston`) | the full address and "Address not verified"; only a tap on "Send to this address" continues; the amount sheet shows the first three blocks, not the name, and all nine appear on the row before it |
| parent has no delegation | "shop.gaston does not exist. Its parent name has no delegation" |
| unregistered | "No one holds the name gaston" |
| not a queryable name (`gas`, `@NQ12...`) | "Enter an address without symbols, or a name of at least 5 letters" |
| repointed since the last checkpoint | "gaston just changed. Try again in a minute" |
| resolver down, quorum split, bad proof | "Could not check gaston right now" |
| `NQ..` | the address grid, unchanged, and no lookup |

Off by default since v0.34.1. NNS is a third party, so the field takes an
address only, and makes no lookup, until the host opts in: `names: true` uses
the shipped two resolvers, `names: { resolvers }` adds to them. Leaving the
option out, or passing `names: false`, keeps the address-only field. The pure pieces are exported from
`nimiq-app-shell/names` (`nameQuery`, `createNameResolver`).

### `.nim` names

`alice.nim` is a separate registry, [nimiq.name](https://nimiq.name), read from
its `GET /api/proof/:name`. A `.nim` query never reaches NNS and a bare name never
reaches nimiq.name. The address comes only from the leaf its Merkle proof recombines
to, and it fills the field through the same row.

A proof shows an answer matches the root sent with it. One host can serve a forged
tree that is self-consistent, so two independent hosts must agree, and until a
second one runs `.nim` lookups answer "This site does not check .nim names" with
nothing to tap.
`names: { nim: { singleOperator: true } }` accepts nimiq.name's proof alone, which
trusts its operator with where the money goes. That trust is accepted for now, per
site: a site that wants `.nim` lookup passes this option. `names: { nim: { endpoints } }`
replaces the host list.

| field state | what the sheet shows |
|---|---|
| hosts agree on the address and root | a row to tap |
| same address, different roots | "alice.nim just changed. Try again in a minute" |
| different addresses, too few answers, bad proof | "Could not check alice.nim right now" |
| not registered, or expired past the 90-day grace | "No one holds the name alice.nim" |

### Report a bug (v0.8.0)

The corner control carries the fleet's bug reporter as a **Report** cell in the
menu's bottom icon strip (`aria-label` is **Report a bug**).

**Since v0.21.0 a fleet app gets that row without wiring anything.** Left
undefined, `reportBug` files through nimiq.bot into the repo derived from the
page's own hostname — `nimiq.cool` → `nimiq.cool`, and `nimiq-cool.fly.dev` →
`nimiq.cool` so a preview reports against the app it previews. The derivation
answers only for hosts it can place against `REPORTABLE_REPOS`; anything else
(localhost, a stranger's domain, `nimiq.com` — Nimiq's own site, no repo of
ours) returns null and the row stays hidden, because a report filed into the
wrong repo is worse than no row. `reportBug: false` opts out.

Pass the object to say more than the default can derive — extra labels, a
surface, your app version:

```ts
mountMiniWallet(document.querySelector('#wallet-slot')!, {
  wallet, i18n,
  reportBug: {
    bot: { repo: 'nimiq.kids', labels: ['surface:parent'] },  // files via bot.nimiq.tech
    context: { surface: 'parent', version: '1.4.0' },         // static fields, sent verbatim
  },
});
```

That is the whole integration. **No endpoint of your own and no GitHub token
anywhere**: [nimiq.bot](https://bot.nimiq.tech) drafts the issue with an LLM and
files it into `repo`, exactly as its floating widget does, so a report from the
corner and a report from the widget read the same in your issue tracker.

Apps that must keep reports on their own origin can pass `endpoint: '/api/feedback'`
instead and file them themselves; the payload is flat JSON and a non-2xx with a
`fallbackMailto` in the body becomes an "email instead" link.

**Page context comes for free.** `installReportCapture()` runs at mount and rings
console errors, unhandled rejections and failed requests; the newest 12 errors and
10 failures ship with the report and land as their own sections in the issue.
URLs are cut to the path: no query, no fragment, and no origin on request lines. At mount, not at
open: by the time someone taps the row, the error they are reporting happened
minutes ago and nobody can retype a stack. Whatever you put in `context` rides
along too, as a line under the report, since the service has no field for it.

Deliberate choices worth knowing:

- **No floating button.** The corner is the fleet's one header control; a
  reporter doesn't get to add a second permanent affordance to every page. (The
  nimiq.bot widget does mount one, this is the same service without it.)
- **Ungated by wallet state**, it shows connected or not, hub or mini-app,
  because a bug on a wallet-less page is still a bug.
- **Identifiers are redacted client-side**, NQ addresses **and UUIDs**, from the
  text, the captured context and the title the service returns. In bot mode
  nothing of yours sits between the browser and the issue, so this cannot be a
  server's job. The captured `url` and `referrer` are cut at the first `?` or `#`
  for the same reason: a query string is where an app leaks the ids it never
  meant to send, and a hash route carries them one layer down. (v0.9.2. nimiq.kids
  had to run with `diagnostics: false` until this landed, nearly every call it
  makes is addressed by child UUID, and `POST /api/kids/<uuid>/buy → 400` was
  going into public issues.)
- **Key material is redacted too** (v0.34.2). A console error can quote a
  private key or an HTLC preimage, and
  until this the scrubber let both through. Now, from the same three places:

  | shape | rule | becomes |
  |---|---|---|
  | long hex, with or without `0x` | 32 or more hex digits in a row | `[hex redacted]` |
  | base64 and base64url | 40 or more characters in a row that mix upper case, lower case and a digit | `[base64 redacted]` |
  | seed phrase | 12 or more lowercase words of 3 to 8 letters, with only whitespace, commas, quotes, square brackets, digits or dots between them | `[seed phrase redacted]` |

  Captured lines are scrubbed as they enter the buffer, not only at send, so
  the buffer never holds a key. What it costs: a transaction hash or a checksum
  is long hex and goes as well, and a 40 character path that mixes case and
  digits reads as base64. The seed rule covers a phrase on one line, as a JSON
  array (what `console.error(words)` is captured as), comma separated, one word
  per line, and numbered. So a logged array or list of twelve or more short
  lowercase strings goes too, whatever it was. It runs on captured lines only.
  Twelve plain lowercase words is also what a typed sentence looks like, so the
  description and the issue draft are left out of it.
- **No draft to approve.** The service can hand back an editable issue draft; the
  sheet files straight through. Asking a parent to proofread a GitHub issue is
  not a review step, it is an obstacle.

Pass a function instead (`reportBug: () => openMyOwnForm()`) to keep the row and
render your own UI. `openReportBugSheet`, `submitToBot`, `submitFeedback` and
`validateFeedbackInput` are exported for hosts with another entry point.

**Clearing what was captured.** `clearReportCapture()` empties both buffers and
leaves the hooks installed, so capture carries on from nothing. Call it when the
page has just handled something that must not ride along with a later report:

```ts
import { clearReportCapture } from 'nimiq-app-shell';

await importPrivateKey(file);   // or a seed phrase screen, a logout, an account switch
clearReportCapture();
```

The scrubber only knows the shapes in the table above. This is for everything
else, and it is the host's call because only the host knows when that moment is.

---

### Rate this app (v0.35.0)

A **Rate this app** row sits inside the **More** sub-view, above the Disconnect
divider. It opens a sheet
with five stars, a Review | Idea toggle and a text box, and posts to
[nimiq.build](https://nimiq.build), the fleet's one public board for ratings and
ideas.

| option | does |
|---|---|
| left undefined | app slug derived from the hostname by `defaultReportBugRepo()`, the same function the bug row uses; no match, no row |
| `rateApp: false` | no row |
| `rateApp: { app, server }` | names the slug, or a server other than `https://nimiq.build` |

```ts
mountMiniWallet(slot, { wallet, i18n, rateApp: { app: 'nimiq.cool' } });
```

| tab | sends |
|---|---|
| Review | `PUT /api/apps/:app/rating { stars, text?, anonymous }`; a star is required |
| Idea | `POST /api/apps/:app/posts { kind: 'idea', title, body?, anonymous }`; title is the first line, or the whole text when that line is under 3 characters; stars tapped here go as `{ stars }` |
| Me too | `POST /api/posts/:id/vote` on an idea from "Already suggested" |

How it behaves:

- **A wallet is required.** The row needs a `wallet` option and is hidden in
  identity mode. Signed out, the line under Send reads "Connect a wallet to
  post. It's free." and the first tap turns Send into Connect wallet, with no
  second message; the text stays. After connecting, one more tap sends.
- **Only our own sign-in text is signed.** The rating sheet signs only
  nimiq.build's own sign-in text for this app; any other challenge is refused.
  The session POST carries the wallet's `prefix`.
- **Sign-in is a signature, made inside the tap.** The challenge is fetched
  when the sheet opens (and when an account connects), refreshed every 8
  minutes against its 10 minute TTL, and the Hub client is loaded at the same
  time (`wallet.prepareSigning()`). So Send calls `wallet.signMessage` before
  it awaits anything, and Safari lets the Hub popup open. The token from
  `POST /api/session` lives in memory for the page's lifetime, never in
  localStorage. A 401 drops it and asks for one more tap; it never signs
  outside a tap.
- **An idea posts once.** If the stars half then fails, the sheet closes with
  a note that the stars did not save; nothing is left to resend. Stars from
  the Idea tab go as `{ stars }` alone, and the server keeps the stored text
  and anonymous flag.
- **Nothing is cut.** Over 1000 characters on Review (2000 on Idea) shows a
  live counter and an inline error; the text stays whole.
- **No full address is ever painted.** The sheet shows `NQ12 ... AB34` or
  Anonymous, the board's own display rule.
- **Similar ideas** load while typing on the Idea tab (400 ms debounce, 4
  characters, public read, no signature).
- **Errors stay inside the sheet** with the text intact, like Report a bug.
- **Shown inside Nimiq Pay too**, like Report a bug; the ambient account signs.

`openRateAppSheet` and `createRateClient` are exported for another entry point.

### The send and receive screens (v0.20.0)

Both are the wallet's own, ported from the `nq` registry rather than approximated.

**The recipient field is the wallet's send-modal grid**: nine four-character
blocks in a 3x3 layout, formatting live as you type or paste (a `nimiq:` prefix,
lowercase and dashes all come off). It was one flat line until v0.20.0.

**A recipient identicon appears the moment the address is real**, next to the
label, and goes again if you edit it back into nonsense. That is the point of
the screen: nobody reads 36 characters back, but everybody recognises a face
they have seen before. It needs the `identicon` option wired; without one there
is deliberately no placeholder hexagon, because a placeholder there would say
"identity confirmed" while showing no identity.

**The receive QR is now built in** (registry `qr-code`: rounded modules, the
Nimiq **navy** radial). `qr` stays a seam and still overrides it, but an app that
passes nothing gets the wallet's QR instead of no QR.

⚠ **Navy, not the registry component's light-blue, and the two disagree on
purpose.** `qr-code` is a verbatim port of the wallet's `QrCode.vue`, but the
sheet the wallet actually renders behind Receive ships navy modules. This menu
is a mini version of that sheet, so where the component and the live app
diverge, the app wins (v0.22.0).

```ts
mountMiniWallet(slot, {
  wallet, i18n,
  identicon: (address, size) => Identicons.render(address, size),  // the recipient face
  // qr: myRenderer,   // optional; omit for the built-in
});
```

The QR sits on a white plate (`--nq-cc-qr-plate`). That is not decoration: a
reader needs dark modules on a light field, so a navy QR drawn straight onto a
dark themed card is unscannable, not just off-brand. Retint it with
`--nq-cc-qr-from` / `--nq-cc-qr-to` only if you have checked it still scans.

---

### Matching the wallet's own sheets (v0.22.0, scale in v0.23.0)

Receive and Send are a **mini version of the wallet's sheets**, not a separate
design. A side-by-side against the real ones found four places that had drifted,
all fixed here:

| What | Was | Now |
| --- | --- | --- |
| Receive title | bare `Receive` with no asset selected | `Receive NIM`, the wallet's own wording |
| Receive subtitle | none | `Share your address with the sender.` |
| Send amount | NIM only | the fiat value under the field, always, even at zero |
| Sub-view header | back chevron only | back **and** an X, which are not the same escape |

Back steps up one level and leaves the menu open. The X dismisses the menu
outright, which is what the wallet's X does.

The fiat line reads its rate **once per open** of the send view, not per
keystroke, and the read is dropped when the reference currency changes so the
next open picks up the new one. No `fiat` feed means no line; it never blocks a
send, because the NIM amount is the authoritative one either way.

#### Send is the wallet's TWO sheets (v0.26.0)

⚠ **"A 272px card cannot hold a 390px two-step flow" was wrong**, and it stood
here for four versions. It is not width, it is **steps**, and the QR and request
sheets had already proved the menu stacks sub-views fine. Cramming both of the
wallet's sheets into one is what kept send reading as off however well the
proportions matched: it was TITLED as their step two while holding their step
one's content.

| | Sheet | Holds |
| --- | --- | --- |
| Step 1 | `Send Transaction` | saved contacts, then `Enter address` and the 3x3 grid |
| Step 2 | `Send Amount` | **both parties as faces**, the amount, its fiat value, a public message |

The split is what pays for the second sheet: by step two the recipient is
settled, so the screen can spend its room confirming **who is paying whom**
instead of collecting it. Sender on the left, recipient on the right, the
wallet's own order and the direction the money goes.

**No Next button**, which is the wallet's behaviour too. The field is a fixed 36
characters, so "finished typing" is not a guess, and a button whose only job is
to acknowledge a complete form is a tap for nothing. It advances on a paste and
on a contact chip the same way. Back from step two keeps the address: an amount
you want to change is a different correction from a recipient you want to
change, and losing the address to fix a typo in the number is the worst of both.
Reopening send always lands on step one, because a flow that reopened on the
amount would be offering to pay whoever was in the field last time.

**The public message rides `SendArgs.data`**, so it is the transaction's own
data field and really does go on chain.

⚠ **It is capped at 64 BYTES, not characters.** That is Nimiq core's limit in
`BasicAccount.verifyIncomingTransaction`, and a UTF-8 emoji spends four of them.
A length trim would let 30 emoji through and the node would reject the
transaction after somebody had already been asked to sign it.

##### Step one's shape (v0.27.0)

The split was right and step one still read as a different sheet, because the
pieces were the wrong SHAPE:

| | Was | Now |
| --- | --- | --- |
| Saved recipients | grey text chips | the **book**, a hairline, then up to 3 **faces with names** |
| Address label | `Enter address`, sentence case | a short grey **uppercase eyebrow** |
| Footer | nothing, the sheet just ended | `Address unavailable?`, the cashlink pill, the scanner glyph |
| On open | the field autofocused | nothing focused |

A row of faces reads as people; a row of grey pills reads as filter tags, and
the shape is the thing being recognised. Three recents, like the wallet: a
fourth either shrinks the faces past recognising or pushes the band wider than
the card. The footer only appears when there is a cashlink (the host's
`createCashlink`, else the Hub wallet's own `wallet.createCashlink`) or a
`scan`, because an "Address unavailable?" that offers nothing is worse than no
footer.

##### The frame on every site (2026-12-03)

A site with no address book used to show the field alone in an empty card. Now
the band is always there: the host's contacts (NIM only), then the recipients of
this account's own built-in sends (`nq-shell:recent:<SENDER>` in localStorage,
most recent first, max 3), then empty seats (a faint hexagon over a grey bar) up
to three. A recent is named by the host's book, else a stored account label,
else its first two blocks. On a Hub site the footer always shows, because the
wallet brings its own cashlink.

⚠ **The field is deliberately not focused.** The wallet's sits unfocused with
its grey border; ours opened wearing a blue ring across the whole card, and on
a phone the focus throws the keyboard over the sheet before anybody has decided
to type. The amount field IS focused on advance, because by then they have.

⚠ **Two rules for one class is how a stale background hides.** The v0.20 chip
rules were still supplying a grey pill and 4px/12px of padding under the new
face, which left about 24px for a name in a 54px column and printed "Mu...".
They are deleted now, not overridden, and a test pins that `.nq-cc-contact` has
exactly one rule.

The send grid runs at **14px in a 204px box (75%)** against the wallet's 58%.
Full parity needs 11px, and this is the field where a wrong character costs
money.

#### The scale was the real gap (v0.23.0)

Copy and colour were not enough: at **half** the wallet's type scale the two
sheets still read as different components rather than two sizes of one. The
numbers here are the **registry's own**, which is the ported upstream source:

| | Registry / wallet | Was | Now |
| --- | --- | --- | --- |
| Address grid | `address-display` 3rem = **24px**, 0.875rem = 7px chunk margin | 12px | **24px** |
| Primary button | `.nq-button` 7.5rem = 60px at 2rem = **16px** | 36px / 14px | **52px / 16px** |
| Sheet title | ~24px | 15px | **22px** |
| Send address grid | | 14px | **16px** |
| Amount field | | 14px | **18px** |

⚠ **Width was never the constraint.** `address-display` needs **226px** and the
menu's content box is **244px**: the grid had been running at half size for no
reason at all. What the bigger scale does cost is HEIGHT, so `.nq-cc-menu` now
carries `max-height` and `overflow-y:auto`. `dvh` first with `vh` as the
fallback, because on mobile Safari `vh` is the **large** viewport and overshoots
the visible area by the toolbar.

#### Receive leads with the identicon, and the QR gets its own sheet (v0.23.0)

The wallet's hierarchy, for the wallet's reason: the face is what tells a sender
at a glance that they have the right person, and nobody reads 36 characters
back. The code moves one tap deeper, onto a sheet titled `NIM Address` with the
address on one elided line, which is what the wallet's own QR sheet does.

```ts
mountMiniWallet(slot, {
  wallet, i18n,
  identicon: (address, size) => Identicons.render(address, size),  // makes it the hero
});
```

**Without `identicon` wired, nothing changes**: the QR stays the hero and the
footer glyph stays hidden. There is no placeholder hexagon, because one would
claim an identity it cannot show, and no app may silently lose the one graphic
on this screen a camera can read.

Two blocks a side in the elision, not the wallet's three: three plus the
ellipsis is 33 characters of Fira Mono, which overruns 272px and wraps, and a
wrapped elision is worse than a shorter one. The full 3x3 grid is one tap back.

#### Proportions, not px (v0.25.0)

v0.23.0 matched the wallet's absolute type sizes and made this **worse**, which
is why the sheets still read as different components three passes in. 24px
address type is **6.2%** of a 390px sheet and **8.8%** of a 272px card, so
copying the number made our content relatively BIGGER than the wallet's, in
half its whitespace. A mini version needs the wallet's shares, not its pixels.

Measured off the real screenshots by ink-profiling both sheets, as a share of
each one's own width:

| element | wallet | before | now |
| --- | --- | --- | --- |
| Title | 59.5% | 65.1% | 61.9% |
| Identicon | 36.8% | 43.9% | **36.6%** |
| Address rows | 52.7% | 76.8% | **51.8%** |
| Footer | 58.6% | 80.7% | 64.7% |

And the gaps, which were the other half of it:

| gap | wallet | scaled target | before | now |
| --- | --- | --- | --- | --- |
| above identicon | 60px | 42 | 27.5 | 43 |
| above address | 68px | 47 | 35 | 50 |
| above footer | 78.5px | 55 | 38.5 | 54.5 |

⚠ **The address ink is set by the PLATE, not the font.** The chunks centre in
`1fr` cells, so the span tracks the plate's width and barely moves with type
size: dropping 24px to 16px moved the ink from 209px to 191px, and only
capping the plate at **169px** (the wallet's 62% of its sheet) landed it.
`--nq-cc-addr-plate` moves it.

Three structural fixes came out of the same measurement:

- **Send stopped being a form.** The wallet's amount is a small centred box at
  30.4% of its sheet with the ticker beside it; ours was a full-bleed input at
  89.7% with the ticker tucked inside. Labels, fiat line and contacts centre now
  too.
- **The title rule is gone** from receive, the QR sheet and the request sheet.
  The wallet has no rule there, and ours both drew a line it has not got and
  pushed the subtitle 32px down where the wallet leaves 12. The main menu keeps
  its dividers, which separate sections rather than a title.
- **The footer pill centres**, with the glyph riding the right corner. The
  glyph's width is reserved on both sides so the pill's centre is the card's
  centre and the two cannot collide.

Two places a proportion loses on purpose, both to a legibility floor:

| element | the share says | ships at | why |
| --- | --- | --- | --- |
| Subtitle | 10.4px | **12px** | below 12 it stops being comfortable to read |
| Send address grid | 11px / 158px | **16px / 236px** | this is the field where a wrong character costs money |

The address grid row is superseded below: the 11px figure assumed our extra
block gap, and without it the share says 17px.

#### Set Amount, by share (v0.33)

The send amount step, measured the same way: ink bounding boxes off the
wallet's `send-set-amount-mobile.png` (780 device px for a 390px sheet) and off
our card at 390x844 @2x (544 device px for 272), each as a share of its OWN
width. Owner's decisions 2026-11-11: title **Set Amount**, no fiat line on this
step, **Available** kept and centred, no currency caret.

| element | wallet | before | now |
| --- | --- | --- | --- |
| Title cap height | 4.4% | 5.3% | **4.4%** (19px to 16px, every sub-view) |
| "Set Amount" width | 31.7% | 45.0% ("Send Amount") | **33.1%** |
| Back arrow width | 5.9% | 2.9% (chevron) | **5.7%** (long-tailed arrow) |
| Close disc | 6.2% at 20% navy | 9.6% at 10% | **6.2% at 20%** |
| Identicons | 18.5% | 20.6% | **18.4%** |
| Identicon centres | 20.4% / 79.4% | 24.6% / 75.4% | **20.5% / 79.5%** |
| Party name | navy regular, 24.1% column, fade | grey bold 11px, ellipsis | **navy regular 12px, 24.3% column, fade** |
| Connector | 3.8%, ~10% navy, fading | 8.8% at 18% | **5.1% at 12%, fading** |
| Amount digit height | 12.1% | ~3.7% (14px semibold) | **12.3%** (46px light) |
| Amount box at "0" | 14.9% x 20.5% | 41.2% x 13.2% | **14.9% x 20.3%** |
| NIM ticker cap height | 5.9% | 4.2% | **6.1%** |
| Box to ticker gap | 4.7% | 3.5% | **4.8%** |
| Send button | 79.5% x 14.4% | 89.7% x 19.1% | **79.4% x 16.2%** |
| Button label | SEND NIM, 21.0% wide | Send, 27.6% | **SEND NIM, 24.4%** |
| Send address field | 58.5% | 75.0% | **58.5%** |
| Secondary pills | 34.4 to 35.9% x 6.9% | 54.9% x 14.0% | **45.1 to 48.3% x 10.3%** |

⚠ **The address field was wide because of OUR gap, not the wallet's.** Its
line is a plain `XXXX XXXX XXXX`, one space between blocks, at a 15px advance
on a 390px sheet. By share that is 17px Fira Mono in 159px, so the field got
narrower AND the type got bigger. `--nq-cc-addr-gap` is now `0ch`.

**The amount box hugs its digits** the way the wallet's AmountInput does: a
hidden copy of the text measures the width, and `fitAmount()` shrinks the whole
row (numeral, box, gap and ticker are all in em) when the number would not fit,
down to a 16px floor, past which the ticker wraps under the box rather than
leaving the card. `1234567.12345` lands at 27px on one line. The numeral is
Mulish 300, so a host has to load that weight; one that loads only 400 and up
renders 400.

Where a share loses on purpose:

| element | the share says | ships at | why |
| --- | --- | --- | --- |
| Party names | 11.2px | **12px** | the type floor above |
| Button height | 39px | **44px** | touch-target floor |
| Button label | 11px | **12px** | the type floor |
| Secondary pills | 10px type, 19px tall | **12px, 28px** | type floor and a tappable target, so 45% not 35% |

#### The receive footer, the X, and the request link (v0.24.0)

| What | Was | Now |
| --- | --- | --- |
| Receive footer | the QR glyph alone | **Create request link** pill, glyph to its right |
| Under the address | "Tap the address to copy" | gone |
| The X | a bare stroke glyph | the wallet's **filled disc** |
| Send title | `Send` | `Send Amount` |

The copy hint went because the wallet has no such line and the **Copied**
tooltip already confirms the tap: it explained a thing the interface says for
itself, and left a stranded grey sentence under the plate doing it.

The X wears a disc and the back chevron deliberately does not, which is the
wallet's arrangement too: one dismisses and one steps, so giving both the same
weight would say they are the same control. The button keeps a 34px hit area
and the disc is 26px inside it.

**Request links are the real thing**, `format/request-link.ts`:

```
https://wallet.nimiq.com/#_request/{recipient}/{amount}/{message}_
```

Ported from `@nimiq/utils` `RequestLinkEncoding`, not imported, the same call
`format/nim.ts` makes about `FormattableNumber`: that package is a transitive
dependency here and promoting it to a direct one to reach two string templates
would put its whole surface in every fleet app's bundle.

⚠ **The upstream default would mint dead links from a fleet app.**
`createNimiqRequestLink` defaults `basePath` to `window.location.host`, which is
right inside the wallet and wrong everywhere else: from nimiq.cool it produces
`nimiq.cool/#_request/…`, a page with no idea what that means. Ours defaults to
the wallet and takes `requestLinkBase` for hosts that run their own handler.

An **empty amount is a request for any amount**, not an unfinished form, so the
link is valid and copyable the moment the sheet opens. The link is shown as well
as copied, because people paste these into a chat and a link you cannot read
before sending is one you have to trust. The pill is hidden for a non-NIM asset:
a Nimiq request link over a Polygon address is a link to nothing.

⚠ **A QR that cannot be drawn no longer takes the receive view with it.** The
draw used to be the last thing `openReceive` did, so a host `qr` renderer that
threw aborted the function and left the sheet half-built with nothing surfaced.
The address is the thing being received; the code is the convenience.

---

### Wearing your brand (v0.19.0)

Pass `theme` and the mini wallet stops looking like a Nimiq control someone
dropped onto your page. Eleven tokens, all optional; anything you leave out
stays Nimiq.

**The sheets ignore your page's ink (v0.35.2).** The rate sheet, the bug sheet
and their toast sit on `document.body`, outside the control, so they used to
inherit the page's custom properties: a dark mode that turns `--nimiq-blue`
light made them pale lavender on white. They now declare their own light
surface, ink and `color-scheme: light`. Only `theme` reaches them.

```ts
mountMiniWallet(document.querySelector('#wallet-slot')!, {
  wallet, i18n,
  theme: {
    font: 'inherit',        // take the page's own font
    surface: '#0E241B',     // the menu card
    text: '#E7F3EE',        // text on it
    primary: '#0C8C77',     // the signed-out Connect button
    accent: '#2FD9BE',      // Send, focus rings, the copied address, contacts
    accentText: '#04120C',  // label ON accent, for a brand too bright for white
  },
});
```

| Token | Reaches |
| --- | --- |
| `font` | face and menu |
| `primary`, `primaryText` | the Connect button, its lit corner and its hover |
| `accent`, `accentText` | Send, send-confirm, every focus ring, input focus, the copy tint and tooltip, contact chips |
| `surface`, `text` | the card, and every muted tone, hairline, hover wash, well and scrollbar derived from them |
| `face`, `faceText` | the language-only pill, which sits on YOUR header rather than on the card (defaults to `surface` / `text`) |
| `danger`, `success`, `warning` | send errors and Disconnect hover, the sent confirmation, the wrong-network guard and TESTNET badge |

Two tokens usually carry a dark theme, because the tints derive rather than
being named: `surface` + `text` also darken the address well, the currency grid,
the scrollbar, the hairlines and the hover wash.

**Under it are the `--nq-cc-*` custom properties**, still the mechanism.
`theme` expands into them. Set one directly for anything the tokens do not
reach:

```css
:root {
  --nq-cc-menu-shadow: 0 12px 32px rgba(8, 32, 26, .16);
  --nq-cc-menu-border: 1.5px solid rgba(236, 242, 235, .12);
}
```

Each var holds a WHOLE value rather than a component of one, so
`--nq-cc-connect-image` can be a flat colour where Nimiq uses a radial. `theme`
is stamped inline on the mounted element, so it wins where both are set, and two
mini wallets on one page can wear different brands.

A value may be any CSS colour, including a `var()` pointing at your own design
token: `accent: 'var(--brand-teal)'` works, and follows your dark-mode switch
for free.

### Other wallets: EVM browser wallets and `wallets`

```ts
mountMiniWallet(el, { wallet, i18n, evm: true });

// or, when the app also needs the account:
import { createEvmWallet } from 'nimiq-app-shell/evm';
const evm = createEvmWallet();            // Polygon; { network: 'test' } is Amoy
mountMiniWallet(el, { wallet, i18n, evm });

// and with additional wallets (such as Bitcoin wallets):
mountMiniWallet(el, { wallet, i18n, evm, wallets: [xverse, unisat] });
```

Both `evm` and `wallets` sit behind one **Add a wallet** row on the main menu
(labelled **Other wallets** while no wallet of any kind, Nimiq included, is
connected), with up to four logos of the wallets left to connect. Connected
wallets move out to the main menu with their logo, name, short address, coin
marks and a chevron. Without either option (or when there are no connected
wallets and none left to connect) nothing renders and no stray divider is added.

| state | what the menu shows |
|---|---|
| signed out of all | one **Other wallets** row with up to 4 logos of wallets left to connect |
| any wallet connected | one row per connected wallet, plus **Add a wallet** if any remain |
| Add a wallet view | one row per way to connect with coin marks and a Connect pill; one connect at a time across all wallets; planned EVM rows stay plain text marked Soon at the end |
| not ready, desktop | shows "Install {name}, then reload" (MetaMask uses its own message) |
| not ready, phone | opens `appLink` (https only; anything else is refused) or MetaMask's app link; without an https link shows "Open this page in the {name} app" |
| one wallet's view | wallet name, centred short address, assets through `mountAssetList` (tapping opens receive with the network warning), or coin marks with names and no numbers if `assets()` is omitted, and a centred Disconnect |

Each entry in `wallets` implements `MenuWallet` (exported from the package root
along with `MenuWalletCoin`):

```ts
import type { MenuWallet, MenuWalletCoin } from 'nimiq-app-shell';

const xverse: MenuWallet = {
  id: 'xverse',               // unique in the list
  name: 'Xverse',
  icon: '/logos/xverse.png',
  coins: ['btc'],
  ready: true,
  account: null,              // { address: 'bc1q...' } when connected
  appLink: 'https://...',     // optional https link to open this page in the wallet app
  connect: async () => {},    // called synchronously inside the tap; reject with code 4001 on cancel
  disconnect: () => {},       // local forget only
  onChange: (cb) => () => {},
  assets: () => [],           // optional; omit to show coin marks and names with no numbers
};
```

`wallets` works with or without `evm`, is drawn after `evm` wallets, and is
ignored in identity mode and inside Nimiq Pay. Wallet names are rendered as
plain text and icons only through `img.src` (a broken image falls back to the
neutral glyph). Balances are read only when the wallet's view or the menu opens,
never at mount.

For `evm`, it is a **connector list**, not a MetaMask special case:
`evm.connectors` carries every way to connect, and WalletConnect or Ledger
become one more entry. No viem or ethers: calls are raw EIP-1193 `request`s,
and `balanceOf` is a hand-encoded `eth_call` decoded as a `bigint`. Balances are
read through the connected wallet and checked against the chain id before and
after, or through `rpcUrl` when passed. Sending from the EVM account is not in
the shell; the app builds its own transactions on `evm.provider()`. A closed
wallet prompt (4001) reads "Cancelled" and is never an error. Token addresses
(native USDC, USDT) match nimiq.markets' `app/src/shared/evm-chains.ts`.

### Identity-only accounts

```ts
mountMiniWallet(el, {
  wallet, i18n,
  identity: { rows: [{ label: 'Back up phrase', onSelect: openBackup }] },
});
```

For a wallet whose account has **no Nimiq address the shell may show or act
on**: nimiq.ninja's account is a stealth meta-address (`nqstealth:1:...`) held
in the browser, with no single balance. `identity: true` is the same with no
rows.

| | connected with `identity` |
|---|---|
| face | the host's `identicon` (if passed, else nothing, not even the placeholder hexagon) and `account.label`, else "Account" |
| menu | the label, your `rows` (a tap calls `onSelect`, then closes the menu), Language, Report (when configured), and Disconnect (inside More) |
| never | any part of `account.address`, rename (it is keyed on the address), balance, staked, fiat total, Receive, Send and the built-in send view, history, contacts, scan, cashlink, other wallets, Show amounts in, Switch account |
| network | none: no balance, staked or history reader and no name resolver is created, whatever `balance`, `getBalanceLuna`, `assets`, `history`, `names`, `evm` or `fiat` say |

Signed out it is the ordinary **Connect wallet** control, and an account change
switches between the two live. Report a bug and Open in Nimiq Pay keep their own
options. The wallet is presented as a Hub one even if its `mode` says
`miniapp`.

### Strict CSP

The mini wallet's styles are `<style>` elements it creates at mount. Under a
`style-src` with no `'unsafe-inline'`, pick one:

| route | what to set |
|---|---|
| nonce | `styleNonce: '<the page nonce>'`; every `<style>` the mini wallet and what it mounts (asset stack, other wallets token stack, bug sheet) create carries it |
| no injection | `injectStyles: false`, and ship the CSS yourself: link `dist/app-shell.css`, or write `MINI_WALLET_CSS` (exported from the package root) into your own stylesheet; they are the same string |

- `injectStyles: false` now also covers the asset stack, the other wallets
  token stack and the bug sheet, which used to inject their own `<style>`
  regardless. A host that already passed `false` must ship the whole
  `dist/app-shell.css` (or `MINI_WALLET_CSS`), not only the corner's old CSS.
- Only the mini wallet takes these options. The standalone components
  (`mountLanguagePill`, `mountLanguageSwitcher`, `mountProfileWidget`,
  `mountWalletPill`, `mountOpenInPayGate`) still inject a `<style>` with no nonce
  option; their `injectStyles: false` is the only route for them.
- No markup the mini wallet inserts carries a `style="..."` attribute (a test
  scans `src/ui` for one). Positions it computes at runtime are CSSOM writes
  (`el.style.setProperty`), which `style-src` does not govern.
- The CSS and the language flags use `data:` URIs (CSS masks, flag `<image>`
  artwork), so `img-src` needs `data:`.
- `script-src 'self'` needs nothing extra: there is no `eval`, `new Function`,
  inline script or `javascript:` URL in the source or in `dist/app-shell.js`.
  Serve the JS from your own origin, not the CDN.
- `connect-src 'self'` blocks the built-in public-node reads (balance, staked,
  history) and, where the host turned `names` on, name lookups; `identity`
  makes none of those. Report a bug posts
  to its own endpoint (nimiq.bot by default) only on submit; `reportBug: false`
  removes it.
- `bun run build:dist` writes `dist/app-shell.css` alongside `dist/app-shell.js`.
  The committed `dist/app-shell.js` is only rebuilt in release commits, so
  between releases the two committed files can come from different builds;
  `MINI_WALLET_CSS` from the source you import is always current.

---

## Use without a bundler (prebuilt ESM)

Apps with **no build step** (raw `<script type="module">`, no bundler) can't
import the TS source. For them the shell ships a **prebuilt, self-contained browser
ESM** (`dist/app-shell.js`, all deps inlined) that jsDelivr serves straight from a
git tag, no install, no bundler, no vendored assets:

```html
<div id="lang"></div>
<div id="wallet"></div>
<script type="module">
  import {
    createI18n, createWallet, mergeLocales, shellLocales,
    mountLanguagePill, mountWalletPill,
  } from 'https://cdn.jsdelivr.net/gh/Andjroo111/nimiq-app-shell@v0.20.0/dist/app-shell.js';

  const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
  const wallet = createWallet({ appName: 'My App' });
  mountLanguagePill(document.getElementById('lang'), { i18n });
  mountWalletPill(document.getElementById('wallet'), { wallet, i18n });
</script>
```

Rebuild the bundle with `bun run build:dist` (it's committed so the CDN can serve
it at the tagged ref). Bundled apps should keep importing the TS source instead.
The bundle leaves out NNS's published reserved-word list and its anchor contract
bytecode, which nothing on the read path consults; see `scripts/build-dist.ts`.

---

## What's intentionally NOT here

- **Chain reads** (balance, settlement watching) → use `nimiq-settlement`.
- **Cashlink minting**, beyond the Hub's own popup (`wallet.createCashlink()`);
  mint via `signAndSend` + your own offline codec.
- **HTLC / contract-creation signing**, the Hub backend signs basic transfers
  only; apps needing HTLC drop to `@nimiq/hub-api` directly (see Hashmark).

### What the Hub will not let a fleet app do at all

Several things missing here are missing because the Hub refuses them to any
origin that is not Nimiq's own, not because nobody got to them. Dropping to
`@nimiq/hub-api` directly does not help. Read from `nimiq/hub@master`
`src/lib/RpcApi.ts`, where `_3rdPartyRequestWhitelist` is the enforcement:

**Allowed:** `CHECKOUT`, `SIGN_TRANSACTION`, `SIGN_STAKING`, `SIGN_MESSAGE`,
`CHOOSE_ADDRESS`, `CREATE_CASHLINK`, `MANAGE_CASHLINK`, `CONNECT_ACCOUNT`,
`SIGN_POLYGON_TRANSACTION`. Everything else answers
`<origin> is unauthorized to call <requestType>`.

| Wanted | Why it cannot be done |
| --- | --- |
| Rename in the wallet | `RenameRequest` needs `accountId`; `chooseAddress` never returns one, and `RENAME` is not whitelisted |
| Backup / export recovery words | same `accountId` blocker, and `EXPORT` is not whitelisted |
| Add an address, log out, change password | same, all `SimpleRequest` |
| List the user's accounts | `LIST` is not whitelisted |
| Send BTC | `SIGN_BTC_TRANSACTION` is deliberately excluded (see the Bitcoin note above) |
| `HubApi.onboard` | excluded on purpose: "exposes internal accountIds" |

Two consequences worth stating plainly, because both look like bugs otherwise:

- **The mini wallet's rename is local (localStorage, per address) and always
  will be.** It is not a placeholder for a Hub rename that someone will wire
  later. `onRename` exists so a host that has an `accountId` by some other route
  can sync it further.
- **The "New to Nimiq? Create a wallet" row must be wired to `connect()`**, not
  to `HubApi.onboard`. The choose-address flow offers wallet creation to a
  visitor who has none, which reaches the same funnel by an allowed route.

---

## Playground

```bash
bun run playground     # builds dist/, serves http://localhost:4321
```

A blank page with the mini wallet in two headers, navy and light, because
theme-adaptivity is a claim worth falsifying in one glance. Alongside them sits
**every seam as a live switch**: hub vs miniapp, connected vs not, wallet vs
language-only, no balance vs NIM-only vs multi-asset, and each of send / scan /
cashlink / onboard / openInPay / reportBug / receive / identicon / qr / testnet.
Flipping one remounts both corners.

The wallet is a **mock** by default, implementing the same `Wallet` interface
the mini wallet consumes, the way Hashmark's betting-key adapter does. That
means you can click through every state with no Hub, no chain and no network.
Switch the backend to **Real Hub** to drive the actual popup.

Three things worth using it for:

- **Failure modes.** Toggle *USDT reader throws* and watch the row keep its last
  value rather than blanking. Toggle *BTC has no price* and watch it drop out of
  the fiat total instead of counting as zero. Toggle *Slow BTC read* and watch
  the other rows land without waiting on it.
- **The event log**, which is the only way to see that a seam fired.
- **Console cleanliness.** It ends at zero errors; if it does not, something
  regressed.

It loads the real `dist/app-shell.js`, so it tests the artifact jsDelivr serves
rather than a separately-compiled copy that could drift. After editing `src/`,
run `bun run build:dist` and reload.

### Deep-link a state (v0.19.1)

```
?state=menu|receive|send   ?brand=swellet|hashmark|cool   ?connected=1   ?corner=light
?evm=announced|injected|none   ?evmGranted=1
```

The menu, the receive view and the send view sit behind `[hidden]` and
`display:none` until two clicks, and **`nq lint` probes the page as loaded**.
Every one of its rules is gated on `visible()`, so those three states were
therefore never linted at all: the same markup reports `1 error FAIL` when shown
and `0 errors clean pass` inside a `display:none` block. A URL that lands on a
state makes it reachable to the linter, reproducible as a screenshot, and
sendable as a bug report.

It drives ONE corner (navy by default). A click inside either menu dismisses
every other open one, which is what closes a menu you clicked away from, so
driving both left the first shut the moment the second was clicked.

## Develop

```bash
bun install
bun test        # bun:test — wallet mode detection + routing, i18n, asset-list DOM
bun run check   # tsc --noEmit
```

The DOM-level tests use `happy-dom`. Most of the suite pins SHAPE rather than
rendering, but the mini wallet's balance stack has real mount behaviour that a
type test cannot reach, and did ship a bug there once.

**Consumers compile our source.** A fleet app imports `src/` as TypeScript, under its own
tsconfig, so `src/` must build with lib `["ES2022", "DOM"]` and no `DOM.Iterable`: iterate
a NodeList with `Array.from` or `.forEach`, never `for...of` or a spread.
`src/contracts/no-dom-iterable.test.ts` runs that compile (`tsconfig.no-dom-iterable.json`)
in `bun test`. v0.35.0 broke nimiq.tips this way.

## License

MIT

### One home for the cashlink (v0.28.0)

`createCashlink` used to render **twice**: an opt-in main-menu row and the send
footer pill. Same action, two doors to one room. The menu row is **gone**; it
lives under the send field, beneath `Address unavailable?`, which is where the
wallet has it and for the wallet's reason: a cashlink is what you make when you
have no address to send to.

The **option is unchanged**, so no app has to edit anything. An app that wired
`createCashlink` keeps it, in one place instead of two. A test pins that exactly
one control in the whole menu offers it.

