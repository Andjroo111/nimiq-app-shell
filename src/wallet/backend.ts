// The backend seam: both the mini-app and Hub implementations satisfy this,
// and createWallet routes the unified API to whichever one the runtime selected.

import type { Account, SendArgs, SendResult, SignMessageResult } from './types';
import { addressFromPublicKey, normalizeAddress, toBytes } from '../vendor/settlement/sign-message';

export interface WalletBackend {
  readonly mode: 'miniapp' | 'hub';
  /** Open the connect flow. Resolves an account, or null on a mobile Hub
   *  redirect (the account arrives via the change callback on return). */
  connect(): Promise<Account | null>;
  /** Sign + broadcast a basic transaction on the active backend. */
  signAndSend(args: SendArgs): Promise<SendResult>;
  /** The wallet-UI payment flow (broadcast guaranteed): Hub checkout popup /
   *  the mini-app host's native send. */
  pay(args: SendArgs): Promise<SendResult>;
  /** Sign a UTF-8 message on the active backend — a wallet-ownership proof.
   *  Throws when no wallet is connected. */
  signMessage(message: string): Promise<SignMessageResult>;
  /** Optional warm-up for signMessage; see Wallet.prepareSigning. */
  prepareSigning?(): Promise<void>;
  /** Optional: the wallet's own cashlink flow; see Wallet.createCashlink. The
   *  Hub backend has it, the mini-app backend does not. */
  createCashlink?(): Promise<void>;
  /** Register the callback createWallet uses to keep its `account` in sync and
   *  fan out to onAccountChange subscribers. */
  setAccountChange(cb: (account: Account | null) => void): void;
  /** Local disconnect. */
  disconnect(): void;
  /** Rehydrate a session the wrapper persisted (#115). createWallet restores the
   *  saved account into its own getter on load; a backend that keeps its own
   *  notion of the connected account must be told too, or the facade says
   *  connected while pay()/signAndSend() refuse. Optional: the mini-app backend
   *  never persists, so it has nothing to restore. */
  restore?(account: Account): void;
}

/** SendArgs.data as the text Nimiq Pay takes, or undefined when there is none.
 *  Pay utf-8 encodes the string it gets, so text lands as itself and hex would land
 *  as the ASCII of its digits. Bytes that are not utf-8 have no such text: this
 *  throws, and nothing is sent. Never decodes a string: `cafe` is a memo. */
export function dataToPayText(data: string | Uint8Array | undefined): string | undefined {
  if (data == null || data.length === 0) return undefined;
  if (typeof data === 'string') return data;
  try {
    // ignoreBOM keeps a leading BOM in the text, so the bytes survive the round trip.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
  } catch {
    throw new Error('Nimiq Pay: data is not text, nothing was sent');
  }
}

/** Encode SendArgs.data to the Uint8Array the Hub extraData field expects. */
export function dataToBytes(data: string | Uint8Array | undefined): Uint8Array | undefined {
  if (data == null) return undefined;
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return bytes.length === 0 ? undefined : bytes;
}

/** Hex-encode raw bytes (the signature/public-key Uint8Arrays the Hub returns),
 *  so both backends emit the same hex-string shape a signed-message verifier
 *  deserialises. */
export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return hex;
}

/** Derive the signing NQ address from the returned Ed25519 public key (or a
 *  valid claimed signer when the key is not 32 bytes). Falls back to `fallback`
 *  when the signer cannot be worked out. */
export function resolveSignerAddress(
  publicKey: Uint8Array | string | null | undefined,
  fallback: string,
  claimedSigner?: unknown,
): string {
  const bytes = publicKey != null ? toBytes(publicKey) : null;
  if (bytes && bytes.length === 32) return addressFromPublicKey(bytes);
  const claimed = normalizeAddress(claimedSigner);
  if (claimed) return claimed;
  return fallback;
}
