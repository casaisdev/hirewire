/**
 * `POST /api/rpc` — same-origin JSON-RPC proxy for the browser.
 *
 * The browser's read (gPA) and write (hire) paths talk to this route instead
 * of a provider URL, so the paid RPC endpoint and its API key stay
 * server-side in `AGENC_RPC_URL` and never ship in the client bundle.
 *
 * Guards, since the route is public by construction:
 * - only the JSON-RPC methods the store's client actually uses are forwarded;
 * - cross-origin browser requests are refused (Origin must match Host);
 * - request bodies and batches are size-capped.
 *
 * HTTP only: transaction confirmation runs over `getSignatureStatuses`
 * polling (see `src/lib/providers.tsx`), so no websocket upstream is needed.
 */
import { storeConfig } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NETWORK_DEFAULTS = {
  localnet: "http://127.0.0.1:8899",
  devnet: "https://api.devnet.solana.com",
  mainnet: "https://api.mainnet-beta.solana.com",
} as const;

const ALLOWED_METHODS = new Set([
  // reads: catalog (gPA), listings, accounts, receipts
  "getAccountInfo",
  "getMultipleAccounts",
  "getProgramAccounts",
  "getSignaturesForAddress",
  "getTransaction",
  "getBalance",
  "getMinimumBalanceForRentExemption",
  // writes: build, send, and poll for confirmation
  "getLatestBlockhash",
  "isBlockhashValid",
  "getFeeForMessage",
  "getRecentPrioritizationFees",
  "simulateTransaction",
  "sendTransaction",
  "getSignatureStatuses",
  "getEpochInfo",
  "getBlockHeight",
  "getSlot",
]);

const MAX_BODY_BYTES = 64 * 1024;
const MAX_BATCH = 20;

type JsonRpcRequest = { jsonrpc?: unknown; id?: unknown; method?: unknown };

function rpcError(id: unknown, code: number, message: string, status: number) {
  return Response.json(
    { jsonrpc: "2.0", id: id ?? null, error: { code, message } },
    { status },
  );
}

function upstreamUrl(): string {
  return process.env.AGENC_RPC_URL || NETWORK_DEFAULTS[storeConfig.network];
}

export async function POST(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (origin && host) {
    let originHost: string | null = null;
    try {
      originHost = new URL(origin).host;
    } catch {
      // malformed Origin: refused below
    }
    if (originHost !== host) {
      return rpcError(null, -32600, "Cross-origin requests are not allowed", 403);
    }
  }

  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) {
    return rpcError(null, -32600, "Request too large", 413);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return rpcError(null, -32700, "Parse error", 400);
  }

  const calls = (Array.isArray(parsed) ? parsed : [parsed]) as JsonRpcRequest[];
  if (calls.length === 0 || calls.length > MAX_BATCH) {
    return rpcError(null, -32600, "Invalid batch size", 400);
  }
  for (const call of calls) {
    if (
      typeof call !== "object" ||
      call === null ||
      typeof call.method !== "string" ||
      !ALLOWED_METHODS.has(call.method)
    ) {
      return rpcError(call?.id, -32601, "Method not allowed", 403);
    }
  }

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      cache: "no-store",
    });
  } catch {
    // Never echo the fetch error: it can carry the upstream URL (and its key).
    return rpcError(null, -32603, "Upstream RPC unavailable", 502);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      "content-type": upstream.headers.get("content-type") ?? "application/json",
      "cache-control": "no-store",
    },
  });
}
