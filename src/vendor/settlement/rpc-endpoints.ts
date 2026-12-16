// VENDORED from Andjroo111/nimiq-settlement@c2cfb5f (v0.10.0) src/transport.ts lines 17-21 (RPC_ENDPOINTS only). Do not edit here; change it upstream and re-copy.
/** Ordered fallback chains. First entry is tried first. */
export const RPC_ENDPOINTS = {
  main: ["https://rpc.nimiqwatch.com"],
  test: ["https://rpc.testnet.nimiqwatch.com"],
} as const;
