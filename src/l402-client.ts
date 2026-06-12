// Thin HTTP client for an L402-paywalled search endpoint: parse the 402
// challenge, make the authorized retry. Pure fetch — no wallet, no keys.

export type L402Challenge = {
  macaroon: string;
  invoice: string;
  payment_hash: string;
  amount_sats: number;
};

export type SearchHit = { title: string; url: string; content: string; engine?: string };

export type ChallengeResponse = { kind: "challenge"; challenge: L402Challenge };
export type ResultsResponse = { kind: "results"; query: string; count: number; results: SearchHit[] };
export type ErrorResponse = { kind: "error"; status: number; message: string };

export type EndpointResponse = ChallengeResponse | ResultsResponse | ErrorResponse;

/** Parse the JSON body of a 402 into a challenge; null if the shape is wrong. */
export function parseChallengeBody(body: unknown): L402Challenge | null {
  if (typeof body !== "object" || body === null) return null;
  const l402 = (body as { l402?: unknown }).l402;
  if (typeof l402 !== "object" || l402 === null) return null;
  const c = l402 as Partial<L402Challenge>;
  if (
    typeof c.macaroon !== "string" ||
    typeof c.invoice !== "string" ||
    typeof c.payment_hash !== "string" ||
    typeof c.amount_sats !== "number"
  ) {
    return null;
  }
  return {
    macaroon: c.macaroon,
    invoice: c.invoice,
    payment_hash: c.payment_hash.toLowerCase(),
    amount_sats: c.amount_sats,
  };
}

export async function callEndpoint(
  baseUrl: string,
  query: string,
  auth: { macaroon: string; preimage: string } | null,
  timeoutMs: number,
): Promise<EndpointResponse> {
  const url = new URL("/search", baseUrl);
  url.searchParams.set("q", query);

  const headers: Record<string, string> = { Accept: "application/json" };
  if (auth) headers["Authorization"] = `L402 ${auth.macaroon}:${auth.preimage}`;

  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(url, { headers, signal: ctrl.signal });
  } catch (err) {
    clearTimeout(t);
    return { kind: "error", status: 0, message: `endpoint unreachable: ${err instanceof Error ? err.message : String(err)}` };
  }
  clearTimeout(t);

  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    return { kind: "error", status: res.status, message: `endpoint returned non-JSON (HTTP ${res.status})` };
  }

  if (res.status === 402) {
    const challenge = parseChallengeBody(body);
    if (!challenge) return { kind: "error", status: 402, message: "endpoint sent a 402 without a parseable L402 challenge" };
    return { kind: "challenge", challenge };
  }

  if (res.ok) {
    const b = body as { query?: string; count?: number; results?: SearchHit[] };
    return {
      kind: "results",
      query: b.query ?? query,
      count: b.count ?? (b.results?.length ?? 0),
      results: b.results ?? [],
    };
  }

  const message = (body as { error?: string }).error ?? `HTTP ${res.status}`;
  return { kind: "error", status: res.status, message };
}
