/**
 * `<Providers>` — the client boundary that mounts `<AgencProvider>` above the
 * whole app. It wires reads (indexer-first + gPA fallback), the referrer config
 * (validated + stored + disclosed + INJECTED into every hire at the provider
 * level — referral settlement is live on-chain), and the network.
 *
 * ## Read transport
 *
 * `AgencProvider` derives its read transport from `config.indexer` or
 * `config.queryTransport` only — it does NOT (v1) build a kit RPC from a bare
 * `rpcUrl`. So for the gPA / localnet path we construct the read transport here
 * with `createReadTransport({ rpc })` and pass it as `queryTransport`. When
 * `api.baseUrl` is a real hosted indexer we pass `indexer` and let the provider
 * resolve indexer-first.
 *
 * ## Signer — LIVE wallet wiring (this store is NOT read-only)
 *
 * Unlike the stock template (which ships no wallet-connect UI and stays
 * read-only in the browser), this store bridges any Wallet Standard wallet
 * (Phantom first) into the provider's `config.signer` seam via
 * `signerFromWalletAccount` — the exact bridge the official integration
 * guide names for buyers to sign hires. Connected → `HireActivationButton`
 * and the review/activation flows go fully live against mainnet; not
 * connected → reads still work and write CTAs show the connect-required
 * state. Discovery + connect lifecycle live in `./wallet` (layout-only glue;
 * all protocol logic stays in the official packages).
 */
"use client";
import { useMemo, type ReactNode } from "react";
import {
  AgencProvider,
  createReadTransport,
  type AgencProviderConfig,
} from "@tetsuo-ai/marketplace-react";
import { createSolanaRpc } from "@solana/kit";
import "@tetsuo-ai/marketplace-react/theme.css";
import "@tetsuo-ai/marketplace-react/components.css";
import { storeConfig } from "./config";
import { WalletContextProvider, useWallet } from "./wallet";

/**
 * Hosts that are JSON-RPC endpoints, not hosted indexers. A hosted mainnet
 * RPC in `api.baseUrl` must route to the gPA read path — treating it as an
 * indexer fires REST paths at a JSON-RPC server (403/404 and an empty
 * catalog).
 */
const RPC_HOST_PATTERN =
  /solana\.com|helius|rpcpool|quiknode|quicknode|alchemy|ankr|triton|syndica/i;

/**
 * Resolve the gPA/write RPC URL. On devnet/mainnet the browser goes through
 * the same-origin proxy `/api/rpc`, which forwards to `AGENC_RPC_URL` on the
 * server: the paid endpoint and its API key never reach the client bundle
 * (any `NEXT_PUBLIC_*` value would). The per-network public default is only
 * the server-render placeholder; no RPC call fires during render.
 */
function rpcUrl(): string {
  const base = storeConfig.api.baseUrl;
  const isLocalRpc = base.includes("127.0.0.1") || base.includes("localhost");
  if (isLocalRpc) return base;
  if (RPC_HOST_PATTERN.test(base)) return base;
  if (storeConfig.network === "localnet") return "http://127.0.0.1:8899";
  if (typeof window !== "undefined") return `${window.location.origin}/api/rpc`;
  return storeConfig.network === "devnet"
    ? "https://api.devnet.solana.com"
    : "https://api.mainnet-beta.solana.com";
}

/**
 * Websocket endpoint for transaction confirmation. The SDK derives it from
 * `rpcUrl` unless told otherwise, and `wss://<origin>/api/rpc` does not exist
 * (the proxy is HTTP only). An empty string disables subscriptions, so the
 * write client confirms by polling `getSignatureStatuses` through the proxy.
 * Localnet keeps the derived `ws://` endpoint of the local validator.
 */
function rpcSubscriptionsUrl(): string | undefined {
  return storeConfig.network === "localnet" ? undefined : "";
}

/** Is `api.baseUrl` a real indexer (vs a local or hosted bare RPC)? */
function indexerBaseUrl(): string | null {
  const base = storeConfig.api.baseUrl;
  if (base.includes("127.0.0.1") || base.includes("localhost")) return null;
  if (RPC_HOST_PATTERN.test(base)) return null;
  return base;
}

function AgencWithWallet({ children }: { children: ReactNode }) {
  const { signer } = useWallet();

  const config = useMemo<AgencProviderConfig>(() => {
    const indexer = indexerBaseUrl();
    // Referrer: validated + stored + disclosed + injected into every hire by
    // the provider (referral settlement is live on-chain). Earnings are read
    // from chain, never faked.
    const referrer = {
      wallet: storeConfig.referrer.wallet,
      feeBps: storeConfig.referrer.feeBps,
    };
    // The connected wallet's kit signer (or undefined while disconnected —
    // reads stay live, write CTAs show the connect-required state).
    const walletSigner = signer ?? undefined;
    if (indexer) {
      return {
        network: storeConfig.network,
        // The WRITE client (and single-account reads like the WP-A1
        // roster-attestor resolution) builds from rpcUrl — pass the working
        // endpoint explicitly instead of the per-network default.
        rpcUrl: rpcUrl(),
        rpcSubscriptionsUrl: rpcSubscriptionsUrl(),
        indexer: { baseUrl: indexer, apiKey: storeConfig.api.apiKey },
        referrer,
        signer: walletSigner,
      };
    }
    // gPA / localnet: build the read transport explicitly and pass it through
    // the `queryTransport` seam.
    return {
      network: storeConfig.network,
      rpcUrl: rpcUrl(),
      rpcSubscriptionsUrl: rpcSubscriptionsUrl(),
      queryTransport: createReadTransport({ rpc: createSolanaRpc(rpcUrl()) }),
      referrer,
      signer: walletSigner,
    };
  }, [signer]);

  return <AgencProvider config={config}>{children}</AgencProvider>;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <WalletContextProvider>
      <AgencWithWallet>{children}</AgencWithWallet>
    </WalletContextProvider>
  );
}
