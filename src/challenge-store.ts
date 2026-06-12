// Pending L402 challenges, keyed by payment_hash. The agent only has to hand
// back the preimage from its wallet's pay result — we derive the payment_hash
// (sha256(preimage)) and recover the matching macaroon + query ourselves.
import { createHash } from "node:crypto";

export type PendingChallenge = {
  macaroon: string;
  invoice: string;
  query: string;
  amount_sats: number;
  issued_at: number; // unix seconds
};

export class ChallengeStore {
  private pending = new Map<string, PendingChallenge>(); // payment_hash -> challenge

  constructor(private readonly ttlSeconds: number) {}

  put(paymentHash: string, challenge: PendingChallenge): void {
    this.prune();
    this.pending.set(paymentHash.toLowerCase(), challenge);
  }

  /**
   * Resolve a preimage to its pending challenge. Returns null when the
   * preimage is malformed, unknown, or the challenge expired.
   */
  takeByPreimage(preimage: string): { paymentHash: string; challenge: PendingChallenge } | null {
    if (!/^[0-9a-f]{64}$/i.test(preimage)) return null;
    const paymentHash = createHash("sha256")
      .update(Buffer.from(preimage, "hex"))
      .digest("hex");
    const challenge = this.pending.get(paymentHash);
    if (!challenge) return null;
    if (this.expired(challenge)) {
      this.pending.delete(paymentHash);
      return null;
    }
    // Leave it in the map until the endpoint accepts — a transient network
    // failure on redeem must not strand a paid challenge. Call drop() on success.
    return { paymentHash, challenge };
  }

  drop(paymentHash: string): void {
    this.pending.delete(paymentHash.toLowerCase());
  }

  size(): number {
    this.prune();
    return this.pending.size;
  }

  private expired(c: PendingChallenge): boolean {
    return Date.now() / 1000 - c.issued_at > this.ttlSeconds;
  }

  private prune(): void {
    for (const [k, c] of this.pending) {
      if (this.expired(c)) this.pending.delete(k);
    }
  }
}
