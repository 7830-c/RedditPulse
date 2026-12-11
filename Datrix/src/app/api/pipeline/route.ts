import { NextResponse } from "next/server";
import {
  buildDatrixCacheKey,
  checkDatrixRateLimit,
  getCachedPipeline,
  setCachedPipeline,
} from "@/lib/cache";
import { findModelOption, MODEL_OPTIONS } from "@/lib/models";
import { ALL_COLLECTOR_SOURCES, runDatrixPipeline } from "@/lib/pipeline";
import type { CollectorSource, DatrixPipelineRequest, DatrixPipelineResponse } from "@/lib/types";

export const maxDuration = 60;

const VALID_SOURCES = new Set<CollectorSource>(ALL_COLLECTOR_SOURCES);

function extractClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim() || "anonymous";
  return request.headers.get("x-real-ip") || "anonymous";
}

/**
 * Exposes safe provider readiness and available model options.
 */
export async function GET() {
  return NextResponse.json({
    ok: true,
    providers: {
      groq: Boolean(process.env.GROQ_API_KEY?.trim()),
      gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
      tavily: Boolean(process.env.TAVILY_API_KEY?.trim()),
      apify: Boolean(process.env.APIFY_API_TOKEN?.trim()),
      github: true,
      hackernews: true,
      wikipedia: true,
      devto: true,
      arxiv: true,
      openlibrary: true,
      npm: true,
      stackexchange: true,
      osm_places: true,
    },
    models: MODEL_OPTIONS,
  });
}

/**
 * Runs the 5-agent Datrix collection, verification, and confidence-scoring pipeline.
 */
export async function POST(request: Request) {
  const startedAt = Date.now();

  let body: DatrixPipelineRequest;
  try {
    body = (await request.json()) as DatrixPipelineRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const query = typeof body.query === "string" ? body.query.trim() : "";
  if (query.length < 4) {
    return NextResponse.json(
      { error: "Please describe the dataset you want (at least 4 characters)." },
      { status: 400 }
    );
  }
  if (query.length > 500) {
    return NextResponse.json(
      { error: "Please keep your prompt under 500 characters." },
      { status: 400 }
    );
  }

  const hasLlm = Boolean(process.env.GROQ_API_KEY?.trim()) || Boolean(process.env.GEMINI_API_KEY?.trim());
  if (!hasLlm) {
    return NextResponse.json(
      {
        error: "No LLM API key configured. Add GROQ_API_KEY and/or GEMINI_API_KEY to Datrix/.env.",
      },
      { status: 503 }
    );
  }

  const columns = Array.isArray(body.columns)
    ? body.columns.map((c) => String(c).trim()).filter(Boolean).slice(0, 6)
    : [];
  const sources = Array.isArray(body.sources)
    ? body.sources.filter((s): s is CollectorSource => VALID_SOURCES.has(s))
    : [];
  const maxRows =
    typeof body.maxRows === "number" && Number.isFinite(body.maxRows)
      ? Math.min(Math.max(Math.round(body.maxRows), 1), 250)
      : 15;
  const preferredModel =
    typeof body.preferredModel === "string" && findModelOption(body.preferredModel)
      ? body.preferredModel
      : "auto";
  const requireCompleteRows = Boolean(body.requireCompleteRows);

  const cacheKey = buildDatrixCacheKey(
    query,
    columns,
    sources,
    maxRows,
    preferredModel,
    requireCompleteRows
  );
  const cached = getCachedPipeline(cacheKey);
  if (cached) {
    return NextResponse.json({
      ...cached,
      meta: {
        ...cached.meta,
        cached: true,
        durationMs: Date.now() - startedAt,
      },
    } satisfies DatrixPipelineResponse);
  }

  const rate = checkDatrixRateLimit(extractClientIp(request));
  if (!rate.allowed) {
    return NextResponse.json(
      { error: `Rate limit reached. Please retry in ${rate.retryAfterSec}s.` },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
    );
  }

  try {
    const result = await runDatrixPipeline({
      query,
      columns,
      sources,
      maxRows,
      requireCompleteRows,
      preferredModel,
    });
    if (result.rows.length > 0) {
      setCachedPipeline(cacheKey, result);
    }
    return NextResponse.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Pipeline execution failed.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
