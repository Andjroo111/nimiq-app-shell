// Hub backend — standalone web wallet via @nimiq/hub-api, the same pattern
// Hashmark ships (app/src/client/hub.ts).
//
//   - chooseAddress: a popup everywhere, phones included (@nimiq/hub-api's
//     default behavior; on iOS the popup opens as a tab). It resolves
//     {address,label}. A full-page redirect would resolve null and return via
//     hub.on(), which nothing here wires, so never pass RedirectRequestBehavior.
//   - signTransaction: a basic NIM transfer (recipientType=0, flags=0). HTLC /
//     contract-creation is intentionally NOT exposed here — apps that need it
//     drop to @nimiq/hub-api directly (see Hashmark signHtlcCreation).
//
// Hub auto-detect only recognises *.nimiq.com hosts; on any other origin it
// falls back to a dead localhost endpoint. So we pin hub.nimiq.com explicitly.

import type { Account, SendArgs, SendResult, SignMessageResult } from './types';
import { type WalletBackend, dataToBytes, bytesToHex, resolveSignerAddress } from './backend';

const DEFAULT_HUB_ENDPOINT = 'https://hub.nimiq.com';

/** The slice of @nimiq/hub-api this backend uses. The real HubApi instance
 *  satisfies it; tests inject a fake of the same shape. */
export interface HubClient {
  chooseAddress(
    req: { appName: string },
    behavior?: unknown,
  ): Promise<{ address: string; label: string }>;
  signTransaction(
    req: {
      appName: string;
      sender: string;
      recipient: string;
      recipientType: number;
      value: number;
      fee: number;
      flags: number;
      extraData?: Uint8Array;
      validityStartHeight: number;
    },
    behavior?: unknown,
  ): Promise<{ serializedTx: string; hash: string }>;
  checkout(
    req: {
      appName: string;
      sender?: string;
      forceSender?: boolean;
      recipient: string;
      value: number;
      fee?: number;
      extraData?: Uint8Array;
    },
    behavior?: unknown,
  ): Promise<{ serializedTx: string; hash: string }>;
  signMessage(
    req: { appName: string; signer?: string; message: string | Uint8Array },
    behavior?: unknown,
  ): Promise<{ signer: string; signerPublicKey: Uint8Array; signature: Uint8Array }>;
  /** Optional in the slice so test fakes need not grow it; the real HubApi
   *  always has it. */
  createCashlink?(req: { appName: string }, behavior?: unknown): Promise<unknown>;
  on?(...args: unknown[]): void;
  checkRedirectResponse?(): Promise<void>;
}

// A local isMobileUA() lived here to seed the unread `mobile` field; it went
// with it. hub-api owns the popup-vs-redirect decision (see `isMobile` below).

export interface HubBackendOptions {
  appName?: string;
  hubEndpoint?: string;
  /** Pre-built client (a HubApi, or a test fake). */
  client?: HubClient;
  /** Lazy client builder; defaults to constructing @nimiq/hub-api. */
  getClient?: () => Promise<HubClient>;
  /** Override mobile detection (mainly for tests).
   *
   *  CURRENTLY INERT, and deliberately kept in the signature. The backend used
   *  to store this and never read it, which read like the popup-vs-redirect
   *  choice described at the top of this file was ours to make. It is not:
   *  @nimiq/hub-api's default RequestBehavior already picks the popup on
   *  desktop and the full-page redirect on mobile, so a second detector here
   *  only had the power to disagree with the one actually in charge.
   *
   *  It stays accepted because callers and tests pass it, and dropping it would
   *  break them for no gain. Wire it only if the shell ever needs to FORCE a
   *  behavior (passing an explicit RequestBehavior to the hub calls) rather
   *  than detect one. */
  isMobile?: boolean;
  /** A current block height supplier for validityStartHeight when the caller
   *  doesn't pass one. Optional — when absent we pass 0 and let Keyguard fill. */
  getBlockHeight?: () => Promise<number>;
}

export class HubBackend implements WalletBackend {
  readonly mode = 'hub' as const;
  private appName: string;
  private endpoint: string;
  private client: HubClient | null;
  private loading: Promise<HubClient> | null = null;
  private getClientFn: () => Promise<HubClient>;
  private getBlockHeight?: () => Promise<number>;
  private onChange: ((account: Account | null) => void) | null = null;
  private current: Account | null = null;

  constructor(opts: HubBackendOptions = {}) {
    this.appName = opts.appName ?? 'Nimiq App';
    this.endpoint = opts.hubEndpoint ?? DEFAULT_HUB_ENDPOINT;
    this.client = opts.client ?? null;
    this.getBlockHeight = opts.getBlockHeight;
    this.getClientFn =
      opts.getClient ??
      (async () => {
        const mod = await import('@nimiq/hub-api');
        const HubApi = (mod as { default: new (endpoint: string) => HubClient }).default;
        return new HubApi(this.endpoint);
      });
  }

  /** One load for everybody who asks while it runs. A failed one is forgotten,
   *  so the next call tries again. */
  private resolveClient(): Promise<HubClient> {
    if (this.client) return Promise.resolve(this.client);
    this.loading ??= this.load().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async load(): Promise<HubClient> {
    try {
      this.client = await this.getClientFn();
      return this.client;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Hub: failed to load wallet module: ${msg}`, { cause: err });
    }
  }

  /** Run `call` with the Hub client, in the caller's own tick once it is loaded:
   *  nothing waits between the tap and the Hub's window. Safari blocks a window
   *  that opens too late after the tap; on an iPhone a lock request in between
   *  was enough (2026-12-19). Before the client is loaded it loads first, so
   *  load it ahead of the tap with prepareSigning. */
  private withClient<T>(call: (client: HubClient) => Promise<T>): Promise<T> {
    return this.client ? call(this.client) : this.resolveClient().then(call);
  }

  /** The account a payment was asked for. Call the returned check after every
   *  wait and before the Hub opens: a disconnect or a switch meanwhile refuses.
   *  Never after the Hub has answered, when the money may have moved. */
  private payer(verb: 'paying' | 'sending'): () => string {
    const asked = this.current?.address;
    return () => {
      if (!asked || this.current?.address !== asked) {
        throw new Error(`Hub: connect a wallet before ${verb}`);
      }
      return asked;
    };
  }

  setAccountChange(cb: (account: Account | null) => void): void {
    this.onChange = cb;
  }

  /** #115: adopt an account createWallet restored from storage, so a reload does
   *  not leave `current` null under a facade that says connected. Address and
   *  label are all the checkout path uses (forceSender pins the address, the Hub
   *  popup itself authenticates the user), so nothing is trusted that the popup
   *  would not re-check. Silent on purpose: the wrapper already holds the value
   *  and firing onChange here would echo it back. */
  restore(account: Account): void {
    this.current = { address: account.address, label: account.label ?? '' };
  }

  connect(): Promise<Account | null> {
    return this.withClient(async (client) => {
      // Desktop popup resolves directly; the mobile redirect path resolves null
      // and the consumer wires hub.on(CHOOSE_ADDRESS) for the return trip.
      const result = await client.chooseAddress({ appName: this.appName });
      if (!result) {
        return null;
      }
      this.current = { address: result.address, label: result.label ?? '' };
      this.onChange?.(this.current);
      return this.current;
    });
  }

  /** Opens in the caller's tick only when the caller passes
   *  `validityStartHeight` (or the wallet has no `getBlockHeight`). Otherwise
   *  the height is read first, and Safari may block the popup. */
  signAndSend(args: SendArgs): Promise<SendResult> {
    const payer = this.payer('sending');
    return this.withClient(async (client) => {
      payer();
      let height = args.validityStartHeight ?? 0;
      if (args.validityStartHeight == null && this.getBlockHeight) {
        height = await this.getBlockHeight();
      }
      const result = await client.signTransaction({
        appName: this.appName,
        sender: payer(),
        recipient: args.recipient,
        recipientType: 0, // AccountType.Basic
        value: args.valueLuna,
        fee: args.feeLuna ?? 0,
        flags: 0, // TransactionFlag.None
        extraData: dataToBytes(args.data),
        validityStartHeight: height,
      });
      return { txHash: result?.hash ?? '', serializedTx: result?.serializedTx };
    });
  }

  /** The full wallet-UI payment flow: the Hub CHECKOUT popup signs AND
   *  broadcasts (its transmission step calls the network itself — verified in
   *  hub src CheckoutTransmission.vue), so callers need no chain access. The
   *  connected account is pinned as the forced sender. Mobile uses the Hub's
   *  redirect flow: this resolves with the result on the return trip. */
  pay(args: SendArgs): Promise<SendResult> {
    const payer = this.payer('paying');
    return this.withClient(async (client) => {
      const result = await client.checkout({
        appName: this.appName,
        sender: payer(),
        forceSender: true,
        recipient: args.recipient,
        value: args.valueLuna,
        fee: args.feeLuna ?? 0,
        extraData: dataToBytes(args.data),
      });
      return { txHash: result?.hash ?? '', serializedTx: result?.serializedTx };
    });
  }

  /** Load the Hub client now (a dynamic import), so connect, pay, signMessage
   *  and createCashlink can open their popup without awaiting anything first. */
  async prepareSigning(): Promise<void> {
    await this.resolveClient();
  }

  /** Not `async`, on purpose: with the client already loaded, the Hub popup
   *  opens synchronously inside this call (PopupRequestBehavior.request
   *  creates it before its first await), so a tap that calls this keeps its
   *  user gesture and Safari does not block the popup. Before the client is
   *  loaded it falls back to loading first. */
  signMessage(message: string): Promise<SignMessageResult> {
    if (!this.client) return this.resolveClient().then(() => this.signMessage(message));
    if (!this.current) {
      return Promise.reject(new Error('Hub: connect a wallet before signing'));
    }
    const signer = this.current.address;
    // Hub/Keyguard applies the Nimiq signed-message prefix to the STRING
    // message before hashing+signing, and returns the pubkey/signature as raw
    // bytes, so hex-encode them into the proof shape a verifier deserialises.
    return this.client.signMessage({
      appName: this.appName,
      signer,
      message,
    }).then((result) => ({
      address: resolveSignerAddress(result.signerPublicKey, signer, result.signer),
      message,
      publicKeyHex: bytesToHex(result.signerPublicKey),
      signatureHex: bytesToHex(result.signature),
      // Hub's signMessage takes no prefix argument, so this is the Keyguard's
      // SIGNED_MESSAGE path, not CONNECT_CHALLENGE.
      prefix: 'signed-message' as const,
    }));
  }

  /** The Hub's "Create a Cashlink" popup. Needs only appName: the Hub asks the
   *  user which account funds it. Not `async`, for the same reason as
   *  signMessage: with the client loaded the popup opens synchronously inside
   *  this call, so a tap keeps its user gesture. Rejects on a closed popup;
   *  callers treat that as a cancel. */
  createCashlink(): Promise<void> {
    if (!this.client) return this.resolveClient().then(() => this.createCashlink());
    const client = this.client;
    if (!client.createCashlink) return Promise.reject(new Error('Hub: this client cannot create cashlinks'));
    return client.createCashlink({ appName: this.appName }).then(() => undefined);
  }

  disconnect(): void {
    this.current = null;
    this.onChange?.(null);
  }
}
