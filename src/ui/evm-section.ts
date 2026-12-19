// Non-Nimiq wallets in the mini wallet menu: EVM browser wallets (`evm`) and
// any host-supplied `MenuWallet`s (for example Bitcoin wallets).
//
// Main view: one row per connected wallet (logo, name, short address, coin
// marks, chevron), then ONE row to add another ("Add a wallet", or "Other
// wallets" while no wallet of any kind is connected) with up to four logos of
// the wallets left to connect.
//
// Sub-views (hosted by corner-control when walletsHost / walletHost are
// passed):
//   - "Add a wallet": one row per way to connect, coin marks under the name,
//     Connect pill. One connect at a time across all wallets. Planned EVM rows
//     stay plain text marked Soon at the end.
//   - One wallet's view: wallet name as plain text, centred short address,
//     assets through mountAssetList (or coin marks with names and no numbers
//     for a MenuWallet without assets()), divider, centred Disconnect.
//
// Names, addresses and icons come from outside: names go through textContent,
// icons go only through img.src, never innerHTML. A broken image falls back to
// the neutral glyph.

import type { I18n } from '../i18n';
import {
  evmFailure,
  isMobileBrowser,
  metaMaskAppLink,
  shortEvmAddress,
  type EvmConnector,
  type EvmWallet,
} from '../evm';
import type { MenuWallet, MenuWalletCoin } from '../wallet/menu-wallet';
import { mountAssetList, type AssetListHandle, type ShellAsset } from './asset-list';
import { COIN_NAME, COIN_SVG, COIN_TICKER, coinIcon } from './coin-icons';
import { METAMASK_ICON } from './metamask-icon';

export interface EvmSectionOptions {
  evm?: EvmWallet | null;
  wallets?: readonly MenuWallet[];
  i18n: I18n;
  /** Neutral glyph (an internal SVG string) for a wallet with no icon. */
  glyph: string;
  /** Open the receive view for one of this section's assets. */
  onReceive?: (asset: ShellAsset) => void;
  /** Called after a wallet account changed and the section repainted. */
  onAccountChange?: (key?: string) => void;
  /** Leave the page for a URL (MetaMask app link or https MenuWallet appLink). */
  navigate?: (url: string) => void;
  /** The page the MetaMask app link reopens. Default: window.location. */
  location?: Pick<Location, 'host' | 'pathname' | 'search'>;
  /** Default: a user-agent test. */
  isMobile?: () => boolean;
  /** Forwarded to the token stack's <style>: `false` creates none. */
  injectStyles?: boolean;
  /** Nonce for the token stack's <style>, for a nonce-based style-src. */
  styleNonce?: string;
  /** Container for the "Add a wallet" rows (sub-view). Defaults inside root. */
  walletsHost?: HTMLElement;
  /** Container for the single wallet view. Defaults inside root. */
  walletHost?: HTMLElement;
  /** Plain-text title node for the single wallet view header. */
  walletTitle?: HTMLElement;
  /** Whether the Nimiq wallet currently has a connected account. */
  hasNimiqAccount?: () => boolean;
  /** Whether the menu is currently open. Balances are only read while open. */
  isMenuOpen?: () => boolean;
  /** Called when the user taps the Add row on the main view. */
  onOpenAdd?: () => void;
  /** Called when the user taps a connected wallet row on the main view. */
  onOpenWallet?: () => void;
  /** Called when the open wallet view must close ('disconnect' returns focus to Add). */
  onCloseWallet?: (reason: 'disconnect' | 'gone') => void;
  /** Called after a connect succeeds with a connected account. */
  onConnected?: (key: string) => void;
  /** Called whenever whether the main section has any rows changes. */
  onVisibilityChange?: (visible: boolean) => void;
}

export interface EvmSectionHandle {
  el: HTMLDivElement;
  /** Re-read balances for the open wallet view (if any). */
  refresh(force?: boolean): Promise<void>;
  /** Restate every string after a language change or Nimiq account change. */
  applyLang(): void;
  /** Was this asset minted by this section (optionally for a specific wallet key)? */
  owns(asset: ShellAsset, key?: string): boolean;
  /** Whether the main section currently renders any rows. */
  hasContent(): boolean;
  /** Currently open wallet view key, if any. */
  openWalletKey(): string | null;
  /** Open one connected wallet's view by key. */
  openWallet(key: string): boolean;
  /** Clear and close any open wallet view state without moving focus. */
  closeViews(): void;
  /** Stop waiting for a connect that has not answered, so every wallet can be
   *  tapped again. An account that still arrives shows as usual. */
  cancelConnect(): void;
  /** Put focus on the Add row, or on the first wallet row when none is left to add. */
  focusAdd(): void;
  /** Put focus on a connected wallet's main-view row if present. */
  focusWallet(key: string): void;
  destroy(): void;
}

export const EVM_SECTION_CSS = `
/* Non-Nimiq wallet rows (main view, Add a wallet, and single wallet view) */
.nq-cc-evm[hidden] { display:none; }
.nq-cc-evm-row { display:flex; align-items:center; gap:12px; width:100%; padding:7px 10px;
  border:none; border-radius:6px; background:none; font-family:inherit; text-align:left;
  box-sizing:border-box; color:var(--nq-cc-menu-fg, var(--nimiq-blue, #1f2348)); }
button.nq-cc-evm-row { cursor:pointer;
  transition:background .15s var(--nimiq-ease, cubic-bezier(.25,0,0,1)); }
button.nq-cc-evm-row:hover { background:var(--nq-cc-menu-hover, rgba(31,35,72,.06)); }
button.nq-cc-evm-row:focus-visible { outline:2px solid var(--nq-cc-accent, var(--nimiq-light-blue, #0582ca)); outline-offset:-2px; }
button.nq-cc-evm-row:disabled { cursor:default; }
.nq-cc-evm-row[data-soon] .nq-cc-evm-mark,
.nq-cc-evm-row[data-soon] .nq-cc-evm-id { opacity:.55; }
.nq-cc-evm-mark { display:flex; align-items:center; justify-content:center; flex:none; width:28px; height:28px; }
.nq-cc-evm-mark img { display:block; width:100%; height:100%; border-radius:6px; object-fit:contain; }
.nq-cc-evm-mark svg { display:block; width:20px; height:20px; }
.nq-cc-wl-plus svg { width:16px; height:16px; }
.nq-cc-evm-id { display:flex; flex-direction:column; gap:3px; min-width:0; flex:1 1 auto; }
.nq-cc-evm-name { font-size:14px; font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.nq-cc-evm-sub { font-size:12px; font-weight:600; color:var(--nq-cc-menu-muted, rgba(31,35,72,.6));
  overflow-wrap:anywhere; }
.nq-cc-evm-sub:empty { display:none; }
.nq-cc-evm-sub[data-error] { color:var(--nq-cc-danger, #d94432); }
.nq-cc-evm-sub.nq-cc-evm-addr { font-family:'Fira Mono',ui-monospace,monospace; letter-spacing:.02em;
  white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.nq-cc-wl-coins { display:flex; align-items:center; gap:4px; }
.nq-cc-wl-coin { display:block; width:16px; height:16px; flex:none; }
.nq-cc-wl-coin svg { display:block; width:16px; height:16px; }
.nq-cc-wl-e { margin-left:auto; display:flex; align-items:center; gap:9px; flex:none; }
.nq-cc-wl-chev { width:7px; height:11px; flex:none; color:var(--nq-cc-menu-muted, rgba(31,35,72,.45)); }
.nq-cc-wl-add .nq-cc-wl-add-label { flex:none; max-width:calc(100% - 71px); white-space:nowrap; overflow:hidden;
  text-overflow:ellipsis; font-size:14px; font-weight:700; }
/* A long label keeps its width: logos that no longer fit wrap out of sight whole. */
.nq-cc-wl-add .nq-cc-wl-e { flex:1 1 0; min-width:0; justify-content:flex-end; }
.nq-cc-wl-stack { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:0 3px; height:16px;
  flex:0 1 auto; min-width:0; overflow:hidden; }
.nq-cc-wl-stack img { display:block; width:16px; height:16px; flex:none; object-fit:contain; border-radius:3px; }
.nq-cc-evm-pill { margin-left:auto; flex:none; padding:4px 10px; border:none; border-radius:999px;
  font-family:inherit; font-size:12px; font-weight:700; white-space:nowrap;
  background:var(--nq-cc-menu-line, rgba(31,35,72,.08));
  color:var(--nq-cc-menu-muted, rgba(31,35,72,.6)); }
button.nq-cc-evm-row:disabled .nq-cc-evm-pill { opacity:.6; }
.nq-cc-evm-assets { padding:0 2px; }
.nq-cc-evm-assets:empty { display:none; }
.nq-cc-evm-assets .nq-cc-wl-coin,
.nq-cc-evm-assets .nq-cc-wl-coin svg { width:26px; height:26px; }
.nq-cc-wl-big { font-family:'Fira Mono',ui-monospace,monospace; font-size:13px; text-align:center;
  padding:2px 0 8px; color:var(--nq-cc-menu-muted, rgba(31,35,72,.6));
  white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.nq-cc-wl-big:empty { display:none; }
.nq-cc-wl-footer { padding-top:2px; padding-bottom:6px; }
.nq-cc-view-wallets, .nq-cc-view-wallet { display:none; }
.nq-cc.nq-cc-show-wallets .nq-cc-view-main,
.nq-cc.nq-cc-show-wallet .nq-cc-view-main { display:none; }
.nq-cc.nq-cc-show-wallets .nq-cc-view-wallets { display:block; }
.nq-cc.nq-cc-show-wallet .nq-cc-view-wallet { display:block; }
`;

const EVM_COINS: readonly MenuWalletCoin[] = ['usdc', 'usdt'];

/** The line under a planned connector's name, for the two the shell knows. */
const PLANNED_NOTE: Record<string, string> = {
  walletconnect: 'shell.evmAnyMobile',
  ledger: 'shell.evmLedgerSub',
};

const PLUS_ICON =
  '<svg viewBox="0 0 13 13" aria-hidden="true">' +
  '<path fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2.1" d="M6.5 1.143v10.714M1.143 6.5h10.714"/></svg>';

const CHEV_ICON =
  '<svg class="nq-cc-wl-chev" viewBox="0 0 10 12" aria-hidden="true">' +
  '<path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="m3.5 1 5 5-5 5"/></svg>';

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

/** Validate an external appLink: only https URLs with a host are allowed. */
function safeHttpsLink(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname !== '' ? parsed.href : null;
  } catch {
    return null;
  }
}

/** A connector's own icon, or MetaMask's for the install row, which is the
 *  shell's own pointer to MetaMask. A bare window.ethereum only claims to be
 *  MetaMask, so it keeps the neutral glyph. */
function evmIconOf(connector: EvmConnector | undefined): string | null {
  if (!connector) return null;
  return connector.icon ?? (connector.kind === 'install' ? METAMASK_ICON : null);
}

function coinForTicker(ticker: string): MenuWalletCoin | null {
  const lower = ticker.toLowerCase();
  return lower === 'btc' || lower === 'usdc' || lower === 'usdt' ? lower : null;
}

function renderCoinMarks(parent: HTMLElement, coins: readonly MenuWalletCoin[]): void {
  const row = el('span', 'nq-cc-wl-coins', parent);
  for (const coin of coins) {
    if (!COIN_SVG[coin]) continue;
    row.appendChild(coinIcon(coin));
  }
}

interface ConnectTargetEvm {
  kind: 'evm';
  key: string;
  connector: EvmConnector;
}
interface ConnectTargetMenu {
  kind: 'menu';
  key: string;
  wallet: MenuWallet;
}
type ConnectTarget = ConnectTargetEvm | ConnectTargetMenu;

interface ConnectedEntry {
  key: string;
  name: string;
  icon: string | null;
  address: string;
  coins: readonly MenuWalletCoin[];
  disconnect: () => void;
  getAssets: (() => ShellAsset[]) | null;
}

/** Mount the non-Nimiq wallets section into `parent`. */
export function mountEvmSection(parent: HTMLElement, options: EvmSectionOptions): EvmSectionHandle {
  const { evm = null, i18n } = options;
  const extraWallets: readonly MenuWallet[] = options.wallets ?? [];
  const isMobile = options.isMobile ?? (() => isMobileBrowser());
  const navigate = options.navigate ?? ((url: string) => { window.location.href = url; });
  const hasNimiqAccount = options.hasNimiqAccount ?? (() => false);
  const isMenuOpen = options.isMenuOpen ?? (() => true);

  const root = el('div', 'nq-cc-section nq-cc-evm', parent);
  const mainRows = el('div', 'nq-cc-evm-main', root);

  const walletsContainer = options.walletsHost ?? el('div', 'nq-cc-evm-list', root);
  const walletRows = el('div', 'nq-cc-evm-wallets', walletsContainer);
  const plannedRows = el('div', 'nq-cc-evm-planned', walletsContainer);

  const walletContainer = options.walletHost ?? el('div', 'nq-cc-evm-detail', root);
  const walletAddrEl = el('div', 'nq-cc-wl-big', walletContainer);
  const assetsHost = el('div', 'nq-cc-evm-assets', walletContainer);
  el('div', 'nq-cc-divider', walletContainer);
  const walletFooter = el('div', 'nq-cc-footer nq-cc-wl-footer', walletContainer);
  const disconnectBtn = el('button', 'nq-cc-disconnect nq-cc-evm-disconnect', walletFooter);
  disconnectBtn.type = 'button';

  /** Key of the row mid-connect, and the notice left by the last attempt. */
  let busy: string | null = null;
  /** Bumped per attempt and on cancelConnect: an answer from an older one is ignored. */
  let attempt = 0;
  let notice: { key: string; textKey: string; name?: string; error: boolean } | null = null;
  let destroyed = false;
  let contentVisible = false;

  const mintedOwner = new WeakMap<ShellAsset, string>();
  let openKey: string | null = null;
  let openAddr: string | null = null;
  /** Asset addresses the open view was drawn with. */
  let openAssets = '';
  let assetList: AssetListHandle | null = null;

  const connectedButtons = new Map<string, HTMLButtonElement>();
  let addBtn: HTMLButtonElement | null = null;

  function mountLogo(slot: HTMLElement, src: string | null | undefined): void {
    const fallback = (): void => {
      slot.textContent = '';
      slot.insertAdjacentHTML('beforeend', options.glyph);
    };
    if (!src) { fallback(); return; }
    const img = el('img', undefined, slot);
    img.alt = '';
    img.addEventListener('error', fallback);
    img.src = src;
  }

  const evmNameOf = (connector: EvmConnector | undefined): string =>
    connector?.name ?? i18n.t('shell.evmBrowserWallet');

  const menuKeyOf = (wallet: MenuWallet): string => `w:${wallet.id}`;

  function connectedEntries(): ConnectedEntry[] {
    const out: ConnectedEntry[] = [];
    if (evm?.account) {
      const account = evm.account;
      const connector = evm.connectors.find((c) => c.id === account.connector);
      out.push({
        key: 'evm',
        name: evmNameOf(connector),
        icon: evmIconOf(connector),
        address: account.address,
        coins: EVM_COINS,
        disconnect: () => evm.disconnect(),
        getAssets: () => evm.tokens.map((token) => {
          const tickerCoin = coinForTicker(token.ticker);
          const captured = account.address;
          const asset: ShellAsset = {
            ticker: token.ticker,
            name: token.name,
            network: evm.chain.name,
            decimals: token.decimals,
            address: captured,
            ...(tickerCoin ? { icon: () => coinIcon(tickerCoin) } : {}),
            balance: () => {
              if (destroyed || evm.account?.address !== captured) return Promise.resolve(null);
              return evm.balanceOf(token.address, captured);
            },
          };
          mintedOwner.set(asset, 'evm');
          return asset;
        }),
      });
    }
    for (const wallet of extraWallets) {
      if (!wallet.account) continue;
      const key = menuKeyOf(wallet);
      const captured = wallet.account.address;
      out.push({
        key,
        name: wallet.name,
        icon: wallet.icon || null,
        address: captured,
        coins: wallet.coins,
        disconnect: () => wallet.disconnect(),
        getAssets: wallet.assets
          ? () => {
            if (destroyed || !wallet.account) return [];
            let raw: readonly ShellAsset[];
            try { raw = wallet.assets!(); } catch { return []; }
            return raw.map((item) => {
              const wrapped: ShellAsset = {
                ...item,
                // Never absent: receive falls back to the Nimiq address, and
                // another coin sent there is lost.
                address: item.address ?? captured,
                balance: () => {
                  if (destroyed || wallet.account?.address !== captured) return Promise.resolve(null);
                  return item.balance();
                },
              };
              mintedOwner.set(wrapped, key);
              return wrapped;
            });
          }
          : null,
      });
    }
    return out;
  }

  function connectableTargets(): ConnectTarget[] {
    const out: ConnectTarget[] = [];
    if (evm && !evm.account) {
      for (const connector of evm.connectors) {
        if (connector.kind === 'planned') continue;
        out.push({ kind: 'evm', key: `evm:${connector.id}`, connector });
      }
    }
    for (const wallet of extraWallets) {
      if (wallet.account) continue;
      out.push({ kind: 'menu', key: menuKeyOf(wallet), wallet });
    }
    return out;
  }

  function plannedConnectors(): EvmConnector[] {
    if (!evm) return [];
    return evm.connectors.filter((c) => c.kind === 'planned');
  }

  async function finishConnect(item: ConnectTarget, promise: Promise<unknown>, mine: number): Promise<void> {
    try {
      await promise;
      if (destroyed || mine !== attempt) return;
      busy = null;
      const connected = item.kind === 'evm' ? !!evm?.account : !!item.wallet.account;
      const connectedKey = item.kind === 'evm' ? 'evm' : item.key;
      render();
      if (connected) options.onConnected?.(connectedKey);
    } catch (err) {
      if (destroyed || mine !== attempt) return;
      busy = null;
      const cancelled = evmFailure(err) === 'cancelled';
      notice = {
        key: item.key,
        textKey: cancelled ? 'shell.evmCancelled' : 'shell.evmFailed',
        error: !cancelled,
      };
      render();
    }
  }

  function onConnect(item: ConnectTarget): void {
    if (busy || destroyed) return;
    notice = null;
    if (item.kind === 'evm') {
      const connector = item.connector;
      if (connector.kind === 'install') {
        if (isMobile()) { navigate(metaMaskAppLink(options.location ?? window.location)); return; }
        notice = { key: item.key, textKey: 'shell.evmInstall', error: false };
        render();
        return;
      }
      busy = item.key;
      const mine = ++attempt;
      // Call synchronously inside the tap before any await or DOM work so
      // browsers keep the user activation for the wallet popup.
      let p: Promise<unknown>;
      try {
        p = evm!.connect(connector.id);
      } catch (err) {
        p = Promise.reject(err);
      }
      render();
      void finishConnect(item, p, mine);
      return;
    }

    const wallet = item.wallet;
    if (!wallet.ready) {
      if (isMobile()) {
        const link = safeHttpsLink(wallet.appLink);
        if (link) { navigate(link); return; }
        notice = { key: item.key, textKey: 'shell.walletOpenInApp', name: wallet.name, error: false };
      } else {
        notice = { key: item.key, textKey: 'shell.walletInstall', name: wallet.name, error: false };
      }
      render();
      return;
    }
    busy = item.key;
    const mine = ++attempt;
    // Call synchronously inside the tap before any await or DOM work.
    let p: Promise<unknown>;
    try {
      p = wallet.connect();
    } catch (err) {
      p = Promise.reject(err);
    }
    render();
    void finishConnect(item, p, mine);
  }

  /** Mounted on its own (no walletHost), the detail shows only while one is open. */
  function syncDetail(): void {
    if (!options.walletHost) walletContainer.hidden = openKey === null;
  }

  function clearAssetView(): void {
    assetList?.destroy();
    assetList = null;
    assetsHost.textContent = '';
    walletAddrEl.textContent = '';
    walletAddrEl.removeAttribute('title');
  }

  const assetKey = (entry: ConnectedEntry): string =>
    (entry.getAssets?.() ?? []).map((a) => `${a.ticker} ${a.network} ${a.address}`).join('\n');

  function renderWalletDetail(entry: ConnectedEntry): void {
    openAssets = assetKey(entry);
    if (options.walletTitle) options.walletTitle.textContent = entry.name;
    walletAddrEl.textContent = shortEvmAddress(entry.address);
    walletAddrEl.title = entry.address;
    disconnectBtn.textContent = i18n.t('shell.disconnect');

    if (entry.getAssets) {
      const getAssets = entry.getAssets;
      assetList?.destroy();
      assetsHost.textContent = '';
      assetList = mountAssetList(assetsHost, {
        assets: getAssets,
        // Read only when the view opens or the menu opens, never at mount.
        autoRefresh: false,
        onSelect: options.onReceive,
        injectStyles: options.injectStyles,
        ...(options.styleNonce ? { styleNonce: options.styleNonce } : {}),
      });
    } else {
      assetList?.destroy();
      assetList = null;
      assetsHost.textContent = '';
      for (const coin of entry.coins) {
        if (!COIN_SVG[coin]) continue;
        const row = el('div', 'nq-cc-evm-row nq-cc-wl-coinrow', assetsHost);
        el('span', 'nq-cc-evm-mark', row).appendChild(coinIcon(coin));
        const id = el('span', 'nq-cc-evm-id', row);
        el('span', 'nq-cc-evm-name', id).textContent = COIN_TICKER[coin];
        el('span', 'nq-cc-evm-sub', id).textContent = COIN_NAME[coin];
      }
    }
  }

  function syncOpenWallet(refreshNow: boolean): void {
    if (!openKey) return;
    const entry = connectedEntries().find((e) => e.key === openKey);
    if (!entry) {
      openKey = null;
      openAddr = null;
      clearAssetView();
      syncDetail();
      options.onCloseWallet?.('gone');
      return;
    }
    if (entry.address !== openAddr) {
      openAddr = entry.address;
      clearAssetView();
      renderWalletDetail(entry);
      if (refreshNow && isMenuOpen()) void assetList?.refresh(true);
    } else {
      if (options.walletTitle) options.walletTitle.textContent = entry.name;
      // The account can stay while an asset's own address moved. A new list, so
      // a balance still on its way for the old address cannot land on the new
      // one. Otherwise a cached read: a host that reports a change from inside
      // a balance read must not start the next read.
      const moved = assetKey(entry) !== openAssets;
      if (moved) { clearAssetView(); renderWalletDetail(entry); }
      if (refreshNow && isMenuOpen()) void assetList?.refresh(moved);
    }
  }

  disconnectBtn.addEventListener('click', () => {
    if (!openKey) return;
    const entry = connectedEntries().find((e) => e.key === openKey);
    openKey = null;
    openAddr = null;
    clearAssetView();
    // A disconnect that throws leaves the account, so its row simply stays.
    try { entry?.disconnect(); } catch { /* row stays */ }
    render();
    options.onCloseWallet?.('disconnect');
  });

  function render(): void {
    const connected = connectedEntries();
    const connectable = connectableTargets();
    const planned = plannedConnectors();
    const showAdd = connectable.length > 0;
    const hasRows = connected.length > 0 || showAdd;

    contentVisible = hasRows;
    root.hidden = !hasRows;

    mainRows.textContent = '';
    connectedButtons.clear();
    addBtn = null;

    for (const entry of connected) {
      const row = el('button', 'nq-cc-evm-row nq-cc-wl-on', mainRows);
      row.type = 'button';
      row.dataset.walletKey = entry.key;
      const mark = el('span', 'nq-cc-evm-mark', row);
      mountLogo(mark, entry.icon);
      const id = el('span', 'nq-cc-evm-id', row);
      el('span', 'nq-cc-evm-name', id).textContent = entry.name;
      const addr = el('span', 'nq-cc-evm-sub nq-cc-evm-addr', id);
      addr.textContent = shortEvmAddress(entry.address);
      addr.title = entry.address;
      const end = el('span', 'nq-cc-wl-e', row);
      renderCoinMarks(end, entry.coins);
      end.insertAdjacentHTML('beforeend', CHEV_ICON);
      row.addEventListener('click', () => {
        if (openWallet(entry.key)) options.onOpenWallet?.();
      });
      connectedButtons.set(entry.key, row);
    }

    if (showAdd) {
      const row = el('button', 'nq-cc-evm-row nq-cc-wl-add', mainRows);
      row.type = 'button';
      const plus = el('span', 'nq-cc-evm-mark nq-cc-wl-plus', row);
      plus.insertAdjacentHTML('beforeend', PLUS_ICON);
      const label = el('span', 'nq-cc-wl-add-label', row);
      const anyConnected = hasNimiqAccount() || connected.length > 0;
      label.textContent = i18n.t(anyConnected ? 'shell.addWallet' : 'shell.otherWallets');
      const end = el('span', 'nq-cc-wl-e', row);
      const stackIcons: string[] = [];
      for (const item of connectable) {
        if (stackIcons.length >= 4) break;
        const icon = item.kind === 'evm' ? evmIconOf(item.connector) : item.wallet.icon;
        if (icon) stackIcons.push(icon);
      }
      if (stackIcons.length > 0) {
        const stack = el('span', 'nq-cc-wl-stack', end);
        for (const src of stackIcons) {
          const img = el('img', undefined, stack);
          img.alt = '';
          img.addEventListener('error', () => { img.remove(); });
          img.src = src;
        }
      }
      end.insertAdjacentHTML('beforeend', CHEV_ICON);
      row.addEventListener('click', () => options.onOpenAdd?.());
      addBtn = row;
    }

    walletRows.textContent = '';
    for (const item of connectable) {
      const row = el('button', 'nq-cc-evm-row', walletRows);
      row.type = 'button';
      if (item.kind === 'evm') row.dataset.connector = item.connector.id;
      else row.dataset.walletId = item.wallet.id;
      row.disabled = busy !== null;
      row.addEventListener('click', () => onConnect(item));

      const mark = el('span', 'nq-cc-evm-mark', row);
      mountLogo(mark, item.kind === 'evm' ? evmIconOf(item.connector) : item.wallet.icon);

      const id = el('span', 'nq-cc-evm-id', row);
      el('span', 'nq-cc-evm-name', id).textContent =
        item.kind === 'evm' ? evmNameOf(item.connector) : item.wallet.name;
      renderCoinMarks(id, item.kind === 'evm' ? EVM_COINS : item.wallet.coins);

      const sub = el('span', 'nq-cc-evm-sub', id);
      if (busy === item.key) {
        sub.textContent = i18n.t('shell.connecting');
      } else if (notice?.key === item.key) {
        sub.textContent = notice.name !== undefined
          ? i18n.t(notice.textKey, { name: notice.name })
          : i18n.t(notice.textKey);
        if (notice.error) sub.dataset.error = '';
      }

      el('span', 'nq-cc-evm-pill', row).textContent = i18n.t('shell.evmConnect');
    }

    plannedRows.textContent = '';
    for (const connector of planned) {
      const row = el('div', 'nq-cc-evm-row', plannedRows);
      row.dataset.soon = '';
      const mark = el('span', 'nq-cc-evm-mark', row);
      mountLogo(mark, connector.icon);
      const id = el('span', 'nq-cc-evm-id', row);
      el('span', 'nq-cc-evm-name', id).textContent = evmNameOf(connector);
      const noteKey = PLANNED_NOTE[connector.id];
      el('span', 'nq-cc-evm-sub', id).textContent = noteKey ? i18n.t(noteKey) : '';
      el('span', 'nq-cc-evm-pill', row).textContent = i18n.t('shell.evmSoon');
    }

    disconnectBtn.textContent = i18n.t('shell.disconnect');
    syncDetail();
    options.onVisibilityChange?.(hasRows);
  }

  function openWallet(key: string): boolean {
    const entry = connectedEntries().find((e) => e.key === key);
    if (!entry) return false;
    openKey = entry.key;
    openAddr = entry.address;
    clearAssetView();
    renderWalletDetail(entry);
    syncDetail();
    if (isMenuOpen()) void assetList?.refresh();
    return true;
  }

  function closeViews(): void {
    openKey = null;
    openAddr = null;
    clearAssetView();
    syncDetail();
  }

  function cancelConnect(): void {
    attempt += 1; // also when the account came first: its late answer moves nothing
    if (!busy) return;
    busy = null;
    render();
  }

  async function refresh(force = false): Promise<void> {
    if (destroyed || !assetList) return;
    await assetList.refresh(force);
  }

  const unsubs: Array<() => void> = [];
  if (evm) {
    unsubs.push(evm.onAccountChange(() => {
      if (destroyed) return;
      if (notice?.key.startsWith('evm:')) notice = null;
      // Connected, even if connect() itself never answers.
      if (evm.account && busy?.startsWith('evm:')) busy = null;
      render();
      syncOpenWallet(true);
      options.onAccountChange?.('evm');
    }));
    unsubs.push(evm.onConnectorsChange(() => {
      if (destroyed) return;
      render();
    }));
  }
  for (const wallet of extraWallets) {
    const key = menuKeyOf(wallet);
    unsubs.push(wallet.onChange(() => {
      if (destroyed) return;
      if (notice?.key === key) notice = null;
      if (wallet.account && busy === key) busy = null;
      render();
      syncOpenWallet(true);
      options.onAccountChange?.(key);
    }));
  }

  render();

  return {
    el: root,
    refresh,
    applyLang: render,
    owns: (asset, key) => (key ? mintedOwner.get(asset) === key : mintedOwner.has(asset)),
    hasContent: () => contentVisible,
    openWalletKey: () => openKey,
    openWallet,
    closeViews,
    cancelConnect,
    focusAdd: () => { (addBtn ?? connectedButtons.values().next().value)?.focus(); },
    focusWallet: (key) => { connectedButtons.get(key)?.focus(); },
    destroy() {
      destroyed = true;
      for (const unsub of unsubs) unsub();
      unsubs.length = 0;
      closeViews();
      root.remove();
      if (options.walletsHost) walletsContainer.textContent = '';
      if (options.walletHost) walletContainer.textContent = '';
    },
  };
}
