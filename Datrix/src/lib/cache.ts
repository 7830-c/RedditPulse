import type { DatrixPipelineResponse } from "./types";

interface CacheEntry {
  value: DatrixPipelineResponse;
  expiresAt: number;
}

const CACHE_TTL_MS = 1000 * 60 * 60 * 4; // 4 hours
const MAX_CACHE_ENTRIES = 120;
const RATE_WINDOW_MS = 1000 * 60 * 10; // 10 minutes
const MAX_REQUESTS_PER_WINDOW = 12;

const cache = new Map<string, CacheEntry>();
const rateBuckets = new Map<string, number[]>();

/**
 * Builds a deterministic cache key for a Datrix extraction request.
 */
export function buildDatrixCacheKey(
  query: string,
  columns: string[] = [],
  sources: string[] = [],
  maxRows = 6,
  preferredModel = "auto",
  requireCompleteRows = false
): string {
  return [
    query.trim().toLowerCase().replace(/\s+/g, " "),
    columns.map((c) => c.trim().toLowerCase()).join(","),
    [...sources].sort().join(","),
    String(maxRows),
    preferredModel,
    requireCompleteRows ? "complete" : "all",
  ].join("::");
}

/**
 * Retrieves an unexpired cached pipeline result.
 */
export function getCachedPipeline(key: string): DatrixPipelineResponse | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

/**
 * Stores a completed pipeline result in the bounded cache.
 */
export function setCachedPipeline(key: string, value: DatrixPipelineResponse): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

/**
 * Enforces a per-IP sliding window rate limit to protect free API quotas.
 */
export function checkDatrixRateLimit(clientIp: string): {
  allowed: boolean;
  retryAfterSec: number;
} {
  const now = Date.now();
  const windowStart = now - RATE_WINDOW_MS;
  const recent = (rateBuckets.get(clientIp) ?? []).filter((t) => t > windowStart);

  if (recent.length >= MAX_REQUESTS_PER_WINDOW) {
    const retryAfterSec = Math.max(1, Math.ceil((recent[0] + RATE_WINDOW_MS - now) / 1000));
    rateBuckets.set(clientIp, recent);
    return { allowed: false, retryAfterSec };
  }

  recent.push(now);
  rateBuckets.set(clientIp, recent);
  return { allowed: true, retryAfterSec: 0 };
}
