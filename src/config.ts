// Env-driven config. Loads .env from the package root only (never cwd) —
// same convention as the rest of the kit. No secrets live here: this server
// holds no keys at all.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const ConfigZ = z.object({
  SEARCH_SERVICE_URL: z.string().url().default("https://llmops-search.fly.dev"),
  CHALLENGE_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  AUDIT_LOG_PATH: z.string().default("./l402-search-mcp-audit.log"),
  HTTP_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
});

export type Config = z.infer<typeof ConfigZ>;

function loadDotenv(): void {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  let raw: string;
  try {
    raw = readFileSync(join(root, ".env"), "utf8");
  } catch {
    return;
  }
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

export function loadConfig(): Config {
  loadDotenv();
  const parsed = ConfigZ.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid l402-search-mcp config:\n${issues}`);
  }
  return parsed.data;
}
