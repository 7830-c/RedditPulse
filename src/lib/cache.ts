import type { RedditPulseResponse } from "./types";

interface CacheEntry {
  value: RedditPulseResponse;
  expiresAt: number;
}

const CACHE_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours
const MAX_CACHE_ENTRIES = 200;
const RATE_WINDOW_MS = 1000 * 60 * 10; // 10 minutes
const MAX_REQUESTS_PER_WINDOW = 15;

const responseCache = new Map<string, CacheEntry>();
const rateLimitBuckets = new Map<string, number[]>();

/**
 * Normalizes a search request into a deterministic cache key.
 */
export function buildCacheKey(
  query: string,
  subreddit?: string,
  timeRange?: string,
  preferredLlm?: string
): string {
  return [
    query.trim().toLowerCase().replace(/\s+/g, " "),
    (subreddit || "").trim().toLowerCase().replace(/^r\//, ""),
    timeRange || "auto",
    preferredLlm || "auto",
  ].join("::");
}

/**
 * Returns a cached RedditPulseResponse if present and not expired.
 */
export function getCachedResult(key: string): RedditPulseResponse | null {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return entry.value;
}

/**
 * Stores a RedditPulseResponse in the bounded in-memory TTL cache.
 */
export function setCachedResult(key: string, value: RedditPulseResponse): void {
  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey) responseCache.delete(oldestKey);
  }
  responseCache.set(key, {
    value,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

/**
 * Sliding-window per-IP rate limiter to protect free-tier API quotas in production.
 */
export function checkRateLimit(clientIp: string): {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
} {
  const now = Date.now();
  const windowStart = now - RATE_WINDOW_MS;
  const timestamps = (rateLimitBuckets.get(clientIp) ?? []).filter((t) => t > windowStart);

  if (timestamps.length >= MAX_REQUESTS_PER_WINDOW) {
    const oldestInWindow = timestamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldestInWindow + RATE_WINDOW_MS - now) / 1000));
    rateLimitBuckets.set(clientIp, timestamps);
    return { allowed: false, remaining: 0, retryAfterSec };
  }

  timestamps.push(now);
  rateLimitBuckets.set(clientIp, timestamps);
  return {
    allowed: true,
    remaining: MAX_REQUESTS_PER_WINDOW - timestamps.length,
    retryAfterSec: 0,
  };
}
