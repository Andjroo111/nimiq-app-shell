// createWallet — the single entry point. Auto-detects the runtime and returns
// one unified Wallet that routes connect/signAndSend/onAccountChange/disconnect
// to the selected backend (mini-app or Hub).

import type {
  Account,
  AccountChangeListener,
  CreateWalletOptions,
  SendArgs,
  SendResult,
  SignMessagePrefix,
  SignMessageResult,
  Wallet,
  WalletMode,
} from './types';
import type { WalletBackend } from './backend';
import { detectModeSync } from './detect';
import { MiniAppBackend, type MiniAppBackendOptions } from './miniapp-backend';
import { HubBackend, type HubBackendOptions } from './hub-backend';

export type {
  Account,
  AccountChangeListener,
  CreateWalletOptions,
  SendArgs,
  SendResult,
  SignMessagePrefix,
  SignMessageResult,
  Wallet,
  WalletMode,
};
export {
  detectModeSync,
  isMiniAppHost,
  hasNimiqProvider,
  detectMode,
  isNimiqPayUserAgent,
  walletDiagnostics,
  type DetectModeOptions,
  type WalletDiagnostics,
  type WalletResolvedVia,
} from './detect';
export { withTimeout } from './timeout';
export { waitForSendReady, type SendReadiness, type ConsensusProvider } from './send-ready';
export { payThenConfirm, type ConfirmAttempt, type PayThenConfirmResult } from './pay-then-confirm';
export { createDemoProvider, DEMO_ADDRESS, type DemoProvider, type DemoProviderOptions } from './demo-provider';
export {
  matchNetworkByHeight,
  walletMatchesNetwork,
  readWalletHeight,
  WALLET_HEAD_TOLERANCE_BLOCKS,
  type NetworkMatch,
  type NetworkName,
} from './network-gate';
export {
  pickValidityStartHeight,
  isValidityWindowError,
  resolveValidityStartHeight,
  createRpcHeadReader,
  MAX_HEIGHT_DISAGREEMENT,
  type ResolveValidityOptions,
  type RpcHeadReaderOptions,
} from './validity';
export { createPendingTxStore, verifyWithRetry, classifyVerifyMessage, type PendingTx, type VerifyAnswer, type VerifyOutcome } from './pending-tx';
export { createSendLock, type SendLock, type SendLockRecord, type SendLockState, type SendLockStatus, type StorageEventSource } from './send-lock';
export { resumablePay, type ResumablePayResult, type ResumablePayStatus } from './resumable-pay';
export { MiniAppBackend, type MiniAppProvider, type MiniAppBackendOptions } from './miniapp-backend';
export { HubBackend, type HubClient } from './hub-backend';
export type { WalletBackend } from './backend';

// Outcomes and send handles (v0.29.0). Types and pure classifiers only — no
// backend touches these yet; they are the contract the settlement and memo
// lanes build against.
export {
  describeWalletError,
  type WalletError,
  type WalletErrorKind,
  type WalletOutcome,
} from './outcome';
export { classifySendResult, type SendHandle } from './send-handle';
export { checkSendSender, DIFFERENT_ACCOUNT_MESSAGE, type SenderCheck, type SenderDecoder } from './send-sender';

/** Extra (test/advanced) knobs forwarded to the chosen backend. Not part of the
 *  public happy path — apps generally only need CreateWalletOptions. */
export interface CreateWalletAdvanced {
  miniApp?: MiniAppBackendOptions;
  hub?: Omit<HubBackendOptions, 'appName' | 'hubEndpoint'>;
}

// Hub-mode session memory: the connected address + label (public data, never
// keys) so a reload doesn't force a reconnect popup.
const PERSIST_KEY = 'nq-shell:hub-account';
function readPersisted(): Account | null {
  try {
    const raw = localStorage.getItem(PERSIST_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { address?: unknown; label?: unknown };
    if (typeof parsed.address !== 'string' || !parsed.address) return null;
    return { address: parsed.address, label: typeof parsed.label === 'string' ? parsed.label : '' };
  } catch {
    return null;
  }
}
function writePersisted(account: Account | null): void {
  try {
    if (account) localStorage.setItem(PERSIST_KEY, JSON.stringify({ address: account.address, label: account.label }));
    else localStorage.removeItem(PERSIST_KEY);
  } catch { /* storage unavailable */ }
}

export function createWallet(
  opts: CreateWalletOptions = {},
  advanced: CreateWalletAdvanced = {},
): Wallet {
  const mode: WalletMode =
    opts.mode && opts.mode !== 'auto' ? opts.mode : detectModeSync();

  const backend: WalletBackend =
    mode === 'miniapp'
      ? new MiniAppBackend({ initTimeout: opts.miniAppInitTimeout, ...advanced.miniApp })
      : new HubBackend({
          appName: opts.appName ?? 'Nimiq App',
          hubEndpoint: opts.hubEndpoint,
          ...advanced.hub,
        });

  const persist = mode === 'hub' && opts.persist !== false;
  const listeners = new Set<AccountChangeListener>();
  let account: Account | null = persist ? readPersisted() : null;
  // #115: the backend keeps its own connected account. Without this a reload
  // showed the pill connected while every pay()/signAndSend() threw "connect a
  // wallet before paying", because only the wrapper had been rehydrated.
  if (account) backend.restore?.(account);

  backend.setAccountChange((next) => {
    account = next;
    if (persist) writePersisted(next);
    for (const cb of listeners) cb(next);
  });

  const wallet: Wallet = {
    mode,
    get account() {
      return account;
    },
    set account(v: Account | null) {
      account = v;
    },
    async connect(): Promise<Account | null> {
      const result = await backend.connect();
      // Backends fire setAccountChange themselves; keep the getter in sync for
      // the desktop path where connect resolves the account directly.
      if (result) {
        account = result;
        if (persist) writePersisted(result);
      }
      return result;
    },
    signAndSend(args: SendArgs): Promise<SendResult> {
      return backend.signAndSend(args);
    },
    pay(args: SendArgs): Promise<SendResult> {
      return backend.pay(args);
    },
    signMessage(message: string): Promise<SignMessageResult> {
      return backend.signMessage(message);
    },
    prepareSigning(): Promise<void> {
      return backend.prepareSigning ? backend.prepareSigning() : Promise.resolve();
    },
    onAccountChange(cb: AccountChangeListener): () => void {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    disconnect(): void {
      backend.disconnect();
      account = null;
      if (persist) writePersisted(null);
    },
  };
  // Only where the backend has one (Hub), so `wallet.createCashlink` being
  // present IS the answer to "can this wallet make a cashlink". A pass-through,
  // not async: the Hub popup must open inside the caller's tap.
  if (backend.createCashlink) {
    wallet.createCashlink = (): Promise<void> => backend.createCashlink!();
  }

  return wallet;
}
export { describeSendFailure, SEND_HINT_KEYS, SEND_DETAIL_MAX, type SendFailure, type SendFailureReason } from './send-hint';
