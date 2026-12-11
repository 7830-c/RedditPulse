import { NextResponse } from "next/server";
import { buildCacheKey, checkRateLimit, getCachedResult, setCachedResult } from "@/lib/cache";
import { planRedditSearch, summarizeRedditThreads } from "@/lib/llm";
import { findModelOption, MODEL_OPTIONS } from "@/lib/models";
import { fetchRedditDiscussions } from "@/lib/reddit";
import type { RedditPulseResponse, SearchRequestPayload, TimeRange } from "@/lib/types";

export const maxDuration = 60;

const VALID_RANGES = new Set<string>(["auto", "day", "week", "month", "year", "all"]);

function extractClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0].trim() || "anonymous";
  }
  return request.headers.get("x-real-ip") || "anonymous";
}

/**
 * Exposes safe runtime configuration status (without leaking any API keys).
 */
export async function GET() {
  return NextResponse.json({
    ok: true,
    providers: {
      groq: Boolean(process.env.GROQ_API_KEY?.trim()),
      gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
      tavily: Boolean(process.env.TAVILY_API_KEY?.trim()),
      arcticShift: true,
      pullpush: true,
    },
    models: MODEL_OPTIONS,
  });
}

/**
 * Main natural-language Reddit search & synthesis endpoint.
 */
export async function POST(request: Request) {
  const startedAt = Date.now();

  let body: SearchRequestPayload;
  try {
    body = (await request.json()) as SearchRequestPayload;
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const query = typeof body.query === "string" ? body.query.trim() : "";
  if (query.length < 3) {
    return NextResponse.json(
      { error: "Please enter a question of at least 3 characters." },
      { status: 400 }
    );
  }
  if (query.length > 400) {
    return NextResponse.json(
      { error: "Please keep your question under 400 characters." },
      { status: 400 }
    );
  }

  const hasAnyLlm =
    Boolean(process.env.GROQ_API_KEY?.trim()) || Boolean(process.env.GEMINI_API_KEY?.trim());
  if (!hasAnyLlm) {
    return NextResponse.json(
      {
        error:
          "No LLM API key is configured. Add GROQ_API_KEY and/or GEMINI_API_KEY in .env.local (or Vercel environment variables) and restart the server.",
      },
      { status: 503 }
    );
  }

  const subreddit =
    typeof body.subreddit === "string"
      ? body.subreddit.replace(/^r\//i, "").replace(/[^a-zA-Z0-9_]/g, "").trim()
      : undefined;
  const timeRange =
    typeof body.timeRange === "string" && VALID_RANGES.has(body.timeRange)
      ? (body.timeRange as TimeRange | "auto")
      : "auto";
  const preferredModel =
    typeof body.preferredModel === "string" && findModelOption(body.preferredModel)
      ? body.preferredModel
      : "auto";

  const cacheKey = buildCacheKey(query, subreddit, timeRange, preferredModel);
  const cached = getCachedResult(cacheKey);
  if (cached) {
    return NextResponse.json({
      ...cached,
      meta: {
        ...cached.meta,
        cached: true,
        durationMs: Date.now() - startedAt,
      },
    } satisfies RedditPulseResponse);
  }

  const rate = checkRateLimit(extractClientIp(request));
  if (!rate.allowed) {
    return NextResponse.json(
      {
        error: `Rate limit reached to protect free API quotas. Please try again in ${rate.retryAfterSec}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSec) },
      }
    );
  }

  try {
    // 1. Convert natural language question into structured Reddit search plan
    const planned = await planRedditSearch(query, { subreddit, timeRange, preferredModel });

    // 2. Fetch Reddit threads & comments via Tavily + Arctic Shift / PullPush
    const fetched = await fetchRedditDiscussions(planned.plan, subreddit);

    // 3. Summarize discussions in plain English with citations
    const summarized = await summarizeRedditThreads(
      query,
      planned.plan,
      fetched.threads,
      preferredModel
    );

    const response: RedditPulseResponse = {
      query,
      answer: summarized.answer,
      plan: planned.plan,
      threads: fetched.threads,
      meta: {
        cached: false,
        llmPlanner: planned.providerLabel,
        llmSummarizer: summarized.providerLabel,
        dataSources: fetched.dataSources,
        durationMs: Date.now() - startedAt,
        warnings: [...planned.warnings, ...fetched.warnings, ...summarized.warnings],
      },
    };

    if (fetched.threads.length > 0) {
      setCachedResult(cacheKey, response);
    }

    return NextResponse.json(response);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unexpected server error.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
