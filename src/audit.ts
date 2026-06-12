// NDJSON audit log — kit convention. Append-only, never throws.
import { appendFileSync } from "node:fs";

export type AuditEvent =
  | "startup"
  | "challenge_received"
  | "results_received"
  | "unknown_preimage"
  | "endpoint_error";

export class AuditLog {
  constructor(private readonly path: string) {}

  record(event: AuditEvent, fields: Record<string, unknown> = {}): void {
    const line = JSON.stringify({ ts: new Date().toISOString(), event, ...fields });
    try {
      appendFileSync(this.path, line + "\n");
    } catch (err) {
      console.error(`l402-search-mcp: audit write failed (${String(err)}): ${line}`);
    }
  }
}
