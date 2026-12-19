// Public interface for non-Nimiq wallets shown in the mini wallet menu.
//
// Each wallet lives alongside any EVM browser wallet behind one "Add a wallet"
// (or "Other wallets") row when disconnected, and moves to the main menu once
// connected. The shell owns only the menu rows and the per-wallet view; the
// host owns signing, network calls, and local session state.

import type { ShellAsset } from '../ui/asset-list';

export type MenuWalletCoin = 'btc' | 'usdc' | 'usdt';

export interface MenuWallet {
  readonly id: string;
  readonly name: string;
  /** The wallet's own logo, an image URL or data: URI. */
  readonly icon: string;
  readonly coins: readonly MenuWalletCoin[];
  /** Whether connect() can run in this browser right now. */
  readonly ready: boolean;
  readonly account: { readonly address: string } | null;
  /** https link that opens this page inside the wallet's phone app. */
  readonly appLink?: string;
  /** Prompts the wallet. Reject with code 4001 when the person cancelled. */
  connect(): Promise<unknown>;
  /** Local forget only. */
  disconnect(): void;
  /** Call back when the account, an asset's address or `ready` changed. Not for
   *  balances: the menu reads those itself. */
  onChange(cb: () => void): () => void;
  assets?(): readonly ShellAsset[];
}
