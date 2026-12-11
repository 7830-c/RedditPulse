import {
  buildDatrixCacheKey,
  checkDatrixRateLimit,
  getCachedPipeline,
  setCachedPipeline,
} from "@/lib/cache";
import { findModelOption } from "@/lib/models";
import {
  ALL_COLLECTOR_SOURCES,
  runDatrixPipeline,
  type PipelineStreamEvent,
} from "@/lib/pipeline";
import type { CollectorSource, DatrixPipelineRequest } from "@/lib/types";

export const maxDuration = 60;

const VALID_SOURCES = new Set<CollectorSource>(ALL_COLLECTOR_SOURCES);

function extractClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim() || "anonymous";
  return request.headers.get("x-real-ip") || "anonymous";
}

/**
 * Streams live SSE agent updates, progressive unique rows, and completion state,
 * respecting client abort signals immediately when the user clicks Stop.
 */
export async function POST(request: Request) {
  let body: DatrixPipelineRequest;
  try {
    body = (await request.json()) as DatrixPipelineRequest;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body." }), { status: 400 });
  }

  const query = typeof body.query === "string" ? body.query.trim() : "";
  if (query.length < 4 || query.length > 500) {
    return new Response(
      JSON.stringify({ error: "Query must be between 4 and 500 characters." }),
      { status: 400 }
    );
  }

  const hasLlm =
    Boolean(process.env.GROQ_API_KEY?.trim()) || Boolean(process.env.GEMINI_API_KEY?.trim());
  if (!hasLlm) {
    return new Response(
      JSON.stringify({
        error: "No LLM key configured. Add GROQ_API_KEY and/or GEMINI_API_KEY in Datrix/.env.",
      }),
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
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        const payload: PipelineStreamEvent = {
          type: "complete",
          result: { ...cached, meta: { ...cached.meta, cached: true } },
        };
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        controller.close();
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  }

  const rate = checkDatrixRateLimit(extractClientIp(request));
  if (!rate.allowed) {
    return new Response(
      JSON.stringify({ error: `Rate limit reached. Retry in ${rate.retryAfterSec}s.` }),
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
    );
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: PipelineStreamEvent) => {
        if (request.signal.aborted) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          // Stream closed
        }
      };

      try {
        const result = await runDatrixPipeline(
          { query, columns, sources, maxRows, requireCompleteRows, preferredModel },
          send,
          request.signal
        );
        if (!request.signal.aborted && result.rows.length > 0) {
          setCachedPipeline(cacheKey, result);
        }
      } catch (err) {
        if (!request.signal.aborted) {
          send({
            type: "error",
            error: err instanceof Error ? err.message : "Pipeline execution failed.",
          });
        }
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
