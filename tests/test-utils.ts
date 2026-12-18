export const JXA_PROBE_PREFIX = "JXA_RESULT=";
export const WSH_PROBE_PREFIX = "WSH_RESULT=";
export const PROBE_PREFIX = JXA_PROBE_PREFIX;

export interface CapabilityEntry {
  status: "supported" | "unavailable" | "error" | "not_tested";
  detail: string;
}

export interface CapabilityResult {
  schema: 1;
  globals: Record<string, string>;
  capabilities: Record<string, CapabilityEntry>;
}

export interface BatchResult extends Record<string, unknown> {
  schema: 1;
  runtime: "Node" | "JXA" | "WSH";
  mode: "dry-run" | "live";
  pollIntervalMs: number;
  discoveredCount: number;
  sessionCount: number;
  sessions: Array<{
    videoPath: string | null;
    srtPath: string;
    cueCount: number;
    durationSeconds: number;
    cueDigest: string;
    timelineDigest: string;
    queriedAtSeconds?: number;
    queriedText?: string;
  }>;
  skippedCount: number;
  failureCount: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseObjectAt(input: string): unknown {
  const source = input.trimStart();
  if (!source.startsWith("{")) throw new Error("JSON object missing after marker");
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') quoted = false;
    } else if (c === '"') {
      quoted = true;
    } else if (c === "{") {
      depth++;
    } else if (c === "}" && --depth === 0) {
      return JSON.parse(source.slice(0, i + 1)) as unknown;
    }
  }
  throw new Error("Incomplete JSON object");
}

export function extractPrefixedJson<T>(
  output: string,
  prefixes: string | readonly string[],
  validate: (value: unknown) => value is T
): T {
  const list = typeof prefixes === "string" ? [prefixes] : prefixes;
  for (const line of output.split(/\r?\n/)) {
    for (const prefix of list) {
      const at = line.indexOf(prefix);
      if (at < 0) continue;
      try {
        const value = parseObjectAt(line.slice(at + prefix.length));
        if (validate(value)) return value;
      } catch {
        /* Ignore malformed markers; a later valid result may follow. */
      }
    }
  }
  throw new Error("Structured JSON marker not found or invalid: " + list.join("|"));
}

function isCapabilityResult(value: unknown): value is CapabilityResult {
  return (
    isRecord(value) &&
    value.schema === 1 &&
    isRecord(value.globals) &&
    isRecord(value.capabilities) &&
    Object.values(value.capabilities).every(
      (entry) =>
        isRecord(entry) &&
        ["supported", "unavailable", "error", "not_tested"].includes(String(entry.status))
    )
  );
}

export function extractProbeResult(output: string): CapabilityResult {
  return extractPrefixedJson(
    output,
    [JXA_PROBE_PREFIX, WSH_PROBE_PREFIX],
    isCapabilityResult
  );
}

function isBatchResult(value: unknown): value is BatchResult {
  return (
    isRecord(value) &&
    value.schema === 1 &&
    (value.runtime === "Node" || value.runtime === "JXA" || value.runtime === "WSH") &&
    (value.mode === "dry-run" || value.mode === "live") &&
    typeof value.pollIntervalMs === "number" &&
    typeof value.discoveredCount === "number" &&
    typeof value.sessionCount === "number" &&
    Array.isArray(value.sessions) &&
    typeof value.skippedCount === "number" &&
    typeof value.failureCount === "number"
  );
}

export function extractBatchOutput(output: string): BatchResult {
  const at = output.indexOf("{");
  if (at < 0) throw new Error("Missing structured batch JSON");
  const value = parseObjectAt(output.slice(at));
  if (!isBatchResult(value)) throw new Error("Malformed batch result schema");
  return value;
}

export function mdEscape(value: unknown): string {
  return String(value)
    .replace(/\|/g, "\\|")
    .replace(/\r/g, " ")
    .replace(/\n/g, " ")
    .slice(0, 240);
}

export function safe(value: unknown, limit = 320): string {
  return String(value)
    .replace(/\|/g, "/")
    .replace(/\r/g, " ")
    .replace(/\n/g, " ")
    .slice(0, limit);
}
