import { describe, expect, it } from "vitest";
import { parseChallengeBody } from "../src/l402-client.js";

const GOOD = {
  error: "payment required",
  l402: {
    macaroon: "payload.sig",
    invoice: "lnbc500n1...",
    payment_hash: "AB".repeat(32),
    amount_sats: 50,
  },
  next: "pay the invoice...",
};

describe("parseChallengeBody", () => {
  it("parses the search-service 402 body shape", () => {
    const c = parseChallengeBody(GOOD);
    expect(c).not.toBeNull();
    expect(c!.amount_sats).toBe(50);
    expect(c!.payment_hash).toBe("ab".repeat(32)); // normalized lowercase
  });

  it("rejects bodies without an l402 block", () => {
    expect(parseChallengeBody({ error: "payment required" })).toBeNull();
    expect(parseChallengeBody(null)).toBeNull();
    expect(parseChallengeBody("string")).toBeNull();
  });

  it("rejects incomplete challenges", () => {
    const { l402 } = structuredClone(GOOD);
    const incomplete = { l402: { ...l402, invoice: undefined } };
    expect(parseChallengeBody(incomplete)).toBeNull();
  });
});
