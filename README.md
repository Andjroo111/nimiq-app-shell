# nimiq-app-shell

One header button adds a Nimiq wallet and payment menu to your web app. The menu speaks 13 languages. It is plain TypeScript with no framework dependency.

I run several Nimiq apps. Each one needs the same things: connect a wallet, show a balance, send, receive, switch language, report a bug. This package holds all of that, so a fix is made once and each app picks it up with a version bump.

## Live apps

![Four live apps on a phone: nimiq.cool, nimiq.markets and nimiq.name with the shared menu open, and nimiq.casino with its own pixel button](docs/img/apps.png)

| app | what it does | how it uses the shell |
|---|---|---|
| [nimiq.cool](https://nimiq.cool) | staking pool | the standard menu |
| [nimiq.markets](https://nimiq.markets) | trade NIM for USDC, USDT and Bitcoin | adds other wallets and dark mode |
| [nimiq.name](https://nimiq.name) | names for Nimiq addresses | the standard menu |
| [nimiq.casino](https://nimiq.casino) | player against player games | its own pixel button and menu rows |

## The menu

![The menu connected to a test wallet, then its receive screen, then its send screen](docs/img/menu.png)

| part | what you get |
|---|---|
| wallet | connect, balance, send, receive, recent recipients, transaction history |
| in a browser | the Nimiq Hub connects the wallet and signs |
| inside Nimiq Pay | Pay handles the wallet and the button shows the language flag |
| languages | 13, switched without a reload |
| your colors | pass a `theme`, or set the CSS variables |
| extras | dark mode, bug reports, other browser wallets, your own menu rows |

The menu never gives your app a private key. The user approves each payment in the Hub or Nimiq Pay.

![The same menu in four color themes](docs/img/brands.png)

## Install

You need Bun, or a bundler that handles TypeScript. Put `<div id="corner"></div>` in your header.

```bash
bun add github:Andjroo111/nimiq-app-shell#v0.43.4
```

```ts
import { createI18n, createWallet, mergeLocales, mountMiniWallet, shellLocales } from 'nimiq-app-shell';

const i18n = createI18n({ locales: mergeLocales(shellLocales), fallback: 'en' });
const wallet = createWallet({ appName: 'My App' });

const corner = document.getElementById('corner');
if (corner) mountMiniWallet(corner, { wallet, i18n });
```

Without a build step, put the same code in a `<script type="module">` and import from this file:

```
https://cdn.jsdelivr.net/gh/Andjroo111/nimiq-app-shell@v0.43.4/dist/app-shell.js
```

## Try it

```bash
git clone https://github.com/Andjroo111/nimiq-app-shell && cd nimiq-app-shell
bun install
bun run playground     # http://localhost:4321
```

The playground starts with a mock wallet, so you can open every screen without an account. Switches on the page change the theme, the balances and the payment failures.

## Limits

- The built-in balance and history cover NIM on mainnet, read from a public node. Pass your own readers for testnet, and `assets` for other coin balances.
- The Hub blocks some actions for outside apps, such as renaming an account or exporting recovery words.
- The package loads no fonts. It asks for Mulish and Fira Mono, then falls back to system fonts.

## Develop

```bash
bun test
bun run check          # types
```

Options and examples are in the [reference](docs/REFERENCE.md).

## License

MIT
