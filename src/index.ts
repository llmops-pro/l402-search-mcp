#!/usr/bin/env node
// l402-search-mcp — MCP client for L402-paywalled search endpoints.
//
// Trust model: this server holds NO keys. The first `search` call returns a
// Lightning invoice; the AGENT pays it with its own wallet (e.g. nwc-mcp,
// under its own budget caps) and retries with the preimage. We keep the
// macaroon ↔ payment_hash mapping so the agent never has to handle it.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { AuditLog } from "./audit.js";
import { ChallengeStore } from "./challenge-store.js";
import { loadConfig } from "./config.js";
import { callEndpoint } from "./l402-client.js";

const VERSION = "0.1.0";

const config = loadConfig();
const audit = new AuditLog(config.AUDIT_LOG_PATH);
const store = new ChallengeStore(config.CHALLENGE_TTL_SECONDS);

const server = new McpServer({ name: "l402-search-mcp", version: VERSION });

function asText(payload: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }] };
}

server.registerTool(
  "search",
  {
    description:
      `No-KYC web search, paid per query in Lightning sats (L402). ` +
      `Call with just \`query\` → returns a bolt11 invoice + payment_hash. ` +
      `Pay the invoice with your wallet tool (e.g. nwc_pay_invoice), then call again ` +
      `with the SAME query plus \`payment_preimage\` from the pay result → returns JSON results. ` +
      `Each payment buys exactly one search of exactly that query.`,
    inputSchema: {
      query: z.string().min(1).describe("The search query. Must be identical on the paid retry."),
      payment_preimage: z
        .string()
        .regex(/^[0-9a-fA-F]{64}$/)
        .optional()
        .describe("64-hex preimage returned by your wallet after paying the invoice. Omit on the first call."),
    },
  },
  async ({ query, payment_preimage }) => {
    // ---- paid retry ---------------------------------------------------------
    if (payment_preimage) {
      const hit = store.takeByPreimage(payment_preimage);
      if (!hit) {
        audit.record("unknown_preimage", { q: query.slice(0, 80) });
        return asText({
          error: "unknown_or_expired_preimage",
          detail:
            "No pending challenge matches this preimage. Either the challenge expired " +
            `(TTL ${config.CHALLENGE_TTL_SECONDS}s), it was already redeemed, or the preimage is wrong. ` +
            "Call search again without payment_preimage to get a fresh invoice.",
        });
      }
      if (hit.challenge.query !== query) {
        return asText({
          error: "query_mismatch",
          detail: `This payment was for the query: "${hit.challenge.query}". Retry with exactly that query.`,
        });
      }
      const res = await callEndpoint(
        config.SEARCH_SERVICE_URL,
        query,
        { macaroon: hit.challenge.macaroon, preimage: payment_preimage },
        config.HTTP_TIMEOUT_MS,
      );
      if (res.kind === "results") {
        store.drop(hit.paymentHash);
        audit.record("results_received", {
          payment_hash: hit.paymentHash,
          amount_sats: hit.challenge.amount_sats,
          q: query.slice(0, 80),
          results: res.count,
        });
        return asText({ query: res.query, count: res.count, results: res.results });
      }
      // 409 = already redeemed server-side: drop it locally too.
      if (res.kind === "error" && res.status === 409) store.drop(hit.paymentHash);
      audit.record("endpoint_error", { status: res.kind === "error" ? res.status : 0, q: query.slice(0, 80) });
      return asText({ error: "endpoint_error", detail: res.kind === "error" ? res.message : "unexpected response" });
    }

    // ---- first call: fetch a challenge --------------------------------------
    const res = await callEndpoint(config.SEARCH_SERVICE_URL, query, null, config.HTTP_TIMEOUT_MS);
    if (res.kind === "results") {
      // Endpoint served it free (price 0 or promo) — just pass through.
      return asText({ query: res.query, count: res.count, results: res.results });
    }
    if (res.kind === "error") {
      audit.record("endpoint_error", { status: res.status, q: query.slice(0, 80) });
      return asText({ error: "endpoint_error", detail: res.message });
    }
    const c = res.challenge;
    store.put(c.payment_hash, {
      macaroon: c.macaroon,
      invoice: c.invoice,
      query,
      amount_sats: c.amount_sats,
      issued_at: Math.floor(Date.now() / 1000),
    });
    audit.record("challenge_received", {
      payment_hash: c.payment_hash,
      amount_sats: c.amount_sats,
      q: query.slice(0, 80),
    });
    return asText({
      payment_required: true,
      amount_sats: c.amount_sats,
      invoice: c.invoice,
      payment_hash: c.payment_hash,
      next_step:
        `Pay this invoice with your wallet tool (e.g. nwc_pay_invoice), then call search again ` +
        `with the same query and payment_preimage=<preimage from the pay result>.`,
    });
  },
);

server.registerTool(
  "search_service_info",
  {
    description:
      "Free: status of the configured L402 search endpoint — reachability, price, and how the payment flow works.",
    inputSchema: {},
  },
  async () => {
    let health: unknown = null;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), config.HTTP_TIMEOUT_MS);
      const r = await fetch(new URL("/healthz", config.SEARCH_SERVICE_URL), { signal: ctrl.signal });
      clearTimeout(t);
      health = await r.json();
    } catch (err) {
      health = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    return asText({
      endpoint: config.SEARCH_SERVICE_URL,
      health,
      pending_challenges: store.size(),
      flow:
        "search(query) → invoice; pay it with YOUR wallet; search(query, payment_preimage) → results. " +
        "This server holds no keys and cannot spend anything.",
    });
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
audit.record("startup", { version: VERSION, endpoint: config.SEARCH_SERVICE_URL });
console.error(`l402-search-mcp v${VERSION} | endpoint ${config.SEARCH_SERVICE_URL} | no keys held`);
