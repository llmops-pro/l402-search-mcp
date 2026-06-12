import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ChallengeStore } from "../src/challenge-store.js";

const PREIMAGE = "aa".repeat(32);
const PAYMENT_HASH = createHash("sha256").update(Buffer.from(PREIMAGE, "hex")).digest("hex");

function challenge(overrides: Partial<Parameters<ChallengeStore["put"]>[1]> = {}) {
  return {
    macaroon: "mac.sig",
    invoice: "lnbc1...",
    query: "test query",
    amount_sats: 50,
    issued_at: Math.floor(Date.now() / 1000),
    ...overrides,
  };
}

describe("ChallengeStore", () => {
  it("resolves a preimage to its challenge via sha256", () => {
    const store = new ChallengeStore(900);
    store.put(PAYMENT_HASH, challenge());
    const hit = store.takeByPreimage(PREIMAGE);
    expect(hit).not.toBeNull();
    expect(hit!.paymentHash).toBe(PAYMENT_HASH);
    expect(hit!.challenge.query).toBe("test query");
  });

  it("rejects malformed preimages", () => {
    const store = new ChallengeStore(900);
    store.put(PAYMENT_HASH, challenge());
    expect(store.takeByPreimage("not-hex")).toBeNull();
    expect(store.takeByPreimage("ab".repeat(31))).toBeNull();
  });

  it("returns null for an unknown preimage", () => {
    const store = new ChallengeStore(900);
    expect(store.takeByPreimage(PREIMAGE)).toBeNull();
  });

  it("expires challenges past TTL", () => {
    const store = new ChallengeStore(900);
    store.put(PAYMENT_HASH, challenge({ issued_at: Math.floor(Date.now() / 1000) - 901 }));
    expect(store.takeByPreimage(PREIMAGE)).toBeNull();
    expect(store.size()).toBe(0);
  });

  it("keeps the challenge until drop() so transient redeem failures can retry", () => {
    const store = new ChallengeStore(900);
    store.put(PAYMENT_HASH, challenge());
    expect(store.takeByPreimage(PREIMAGE)).not.toBeNull();
    expect(store.takeByPreimage(PREIMAGE)).not.toBeNull();
    store.drop(PAYMENT_HASH);
    expect(store.takeByPreimage(PREIMAGE)).toBeNull();
  });
});
