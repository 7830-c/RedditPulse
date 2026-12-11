# Datrix — Developer & Agent Handoff Architecture

This document explains how **Datrix** works internally so any developer or AI coding agent can understand, maintain, extend, or deploy the project immediately.

---

## 1. Project Isolation & Runtime Rules

- **Independent Subproject:** `Datrix/` is a standalone Next.js application (`datrix-app`) with its own `package.json`, `tsconfig.json`, `next.config.ts`, `eslint.config.mjs`, `node_modules/`, and `.env`.
- **Turbopack Root:** `next.config.ts` sets `turbopack.root = import.meta.dirname` so Next.js does not resolve upward into any parent directory.
- **Next.js 16 `cacheComponents: true` Constraint:**
  - Route segment exports like `export const dynamic = "force-dynamic"` are **not supported** when `cacheComponents` is enabled.
  - Client hooks like `useSearchParams()` (used in `DatrixWorkspace.tsx`) **must** be wrapped in `<Suspense>` inside the page component (`src/app/workspace/page.tsx`).
- **React 19 ESLint Rule (`react-hooks/set-state-in-effect`):**
  - Do not call `setState` synchronously inside `useEffect` bodies. State initialization from URL params is done lazily in `useState(() => ...)` or inside async timer/subscription callbacks.

---

## 2. Directory & File Map

```text
Datrix/
├── .env / .env.example          # API keys (GROQ_API_KEY, GEMINI_API_KEY, TAVILY_API_KEY, APIFY_API_TOKEN)
├── index.html                   # Original static HTML prototype (kept for reference)
├── next.config.ts               # cacheComponents, partialPrefetching, turbopack.root
├── package.json                 # next 16.5.1, react 19.3.1, xlsx ^0.18.5, tailwindcss 4.3.3
└── src/
    ├── app/
    │   ├── globals.css          # Tailwind v4 + custom keyframes (fadeUp, shimmerSlide, flowPacket)
    │   ├── layout.tsx           # Playfair Display, Outfit, Geist Mono fonts + metadata
    │   ├── page.tsx             # Route "/" -> renders <DatrixLandingPage />
    │   ├── workspace/
    │   │   └── page.tsx         # Route "/workspace" -> <Suspense><DatrixWorkspace /></Suspense>
    │   └── api/pipeline/
    │       ├── route.ts         # GET (provider readiness + models) & POST (JSON pipeline run)
    │       └── stream/route.ts  # POST SSE streaming pipeline with AbortSignal support
    ├── components/
    │   ├── DatrixLogoMark.tsx   # Shared 9-node SVG brand mark
    │   ├── DatrixLandingPage.tsx# Landing page UI: hero launcher, preview table, stats, animated 5-agent flow, Contact Us
    │   ├── DatrixWorkspace.tsx  # Full interactive app: form, live stepper, Stop button, filters, table, inspector, exports
    │   └── DatrixLandingAndApp.tsx # Legacy combined component (not mounted; kept from earlier iteration)
    └── lib/
        ├── types.ts             # Shared TypeScript interfaces & CollectorSource union
        ├── models.ts            # Model catalog (MODEL_OPTIONS) & lookup helper
        ├── llm.ts               # Groq + Gemini REST router, JSON fallback, parseJsonObject
        ├── collectors.ts        # 12 domain collectors + Jina Reader + GitHub README enricher
        ├── pipeline.ts          # Multi-wave 5-agent orchestrator, deduplication, deterministic verifier
        ├── cache.ts             # 4-hour bounded in-memory TTL cache + per-IP sliding-window rate limiter
        └── export.ts            # Clean browser-side CSV, XLSX (SheetJS), and JSON exporters
```

---

## 3. How the 5-Agent Pipeline Works

The core pipeline lives in `src/lib/pipeline.ts` (`runDatrixPipeline(request, onEvent?, signal?)`) and runs identically for both `POST /api/pipeline` and `POST /api/pipeline/stream`.

```text
User Prompt + Options (targetRows, columns, sources, requireCompleteRows, preferredModel)
   │
   ▼
[Agent 01: Query Agent] (runQueryAgent -> Groq planner / Gemini fallback)
   • Normalizes typos & preserves geography (city, state, country)
   • Generates 3–5 columns (or honors user-supplied columns)
   • Generates 3–4 short 2–4 word searchQueries for high API recall
   • Picks 2–4 domain sources (unless user overrides sources manually)
   │
   ▼
[Progressive Wave Loop: wave = 1 .. MAX_WAVES (10)]
   ├─ Wave 1: Primary sources (page=1)
   ├─ Wave 2: Deep-reads unread Web URLs + runs untested backup domain collectors
   ├─ Wave 3–10: Generates 3 new expansion queries (avoiding already-found entities)
   │             + paginates GitHub/HN/Dev.to/npm/arXiv/OpenLibrary/StackExchange
   │             + enriches up to 6 incomplete rows via README.md / Jina Reader
   │
   ├─► [Agent 02: Collector Agents] (runCollectorAgents in collectors.ts)
   │      Returns deduplicated EvidenceItem[] with sourceType, title, url, snippet
   │
   ├─► [Agent 03: Verifier & Extractor Agent] (extractRowsFromEvidenceBatch + verifyAndMergeRows)
   │      • Chunks unprocessed evidence into batches of 6 (up to 5 concurrent LLM calls)
   │      • Extracts structured JSON rows with exact sourceUrl + evidenceQuote per cell
   │      • Never invents missing fields -> marks absent values null ("missing")
   │      • Deterministically checks sourceUrl & quote/token overlap against EvidenceItem[]
   │      • Deduplicates by normalized entityName; merges duplicate sightings to boost confidence
   │      • selectOutputRows(): filters complete rows if requireCompleteRows=true, sorts & caps to targetRows
   │
   └─► Emits SSE event { type: "rows", ... } after every wave!
       Loop stops when:
       - outputRows.length >= targetRows, OR
       - 3 consecutive waves add 0 new rows, OR
       - client triggers AbortSignal ("Stop Agent"), OR
       - Vercel soft deadline (48s when process.env.VERCEL is set) is reached
```

### Confidence Scoring Rules (`verifyAndMergeRows`)

Confidence is **never trusted directly from the LLM**; it is computed deterministically in `src/lib/pipeline.ts`:
- `missing` (`0%`, `needsReview: true`): Value is empty, `null`, `"N/A"`, `"unknown"`, etc.
- `verified` (`94%`, `needsReview: false`): Valid collected `sourceUrl`, quote/token overlap verified, **and** entity + value corroborated across **2+ distinct collected sources** (or merged from 2 independent sources at `95%`).
- `partial` (`78%`, `needsReview: false`): Valid collected `sourceUrl` and quote/token overlap matched in **1 collected source**.
- `flagged` (`28%–38%`, `needsReview: true`): `sourceUrl` missing/unmatched in collected evidence, or value/quote does not overlap the cited snippet.
- `human_approved` (`100%`, `needsReview: false`): Confirmed or edited inline by the user in the Cell Verification Inspector (`DatrixWorkspace.tsx`).

---

## 4. Collector Sources (`src/lib/collectors.ts`)

| `CollectorSource` | Backend / API | Key Needed | Pagination / Notes |
| :--- | :--- | :--- | :--- |
| `web` | Tavily Search + Jina Reader (`r.jina.ai`) | `TAVILY_API_KEY` | Deep-reads top 6 pages (up to 6,800 chars after stripping nav/boilerplate) |
| `google_maps` | Apify `compass/crawler-google-places` | `APIFY_API_TOKEN` | Synchronous run-and-get-dataset-items; skipped cleanly if token absent |
| `github` | `api.github.com/search/repositories` | None (free) | Supports `page=1..N`, `per_page<=30`; Wave 2+ enriches `README.md` via `raw.githubusercontent.com` |
| `devto` | `dev.to/api/articles` | None (free) | Supports `page` + tag matching |
| `npm` | `registry.npmjs.org/-/v1/search` | None (free) | Offset pagination (`from`) |
| `arxiv` | `export.arxiv.org/api/query` | None (free) | XML `<entry>` parser with `start` offset |
| `openlibrary` | `openlibrary.org/search.json` | None (free) | Supports `page` pagination |
| `reddit` | `api.pullpush.io/reddit/search/submission/` | None (free) | Filters out `over_18` posts |
| `hackernews` | `hn.algolia.com/api/v1/search` | None (free) | Story search with `page` pagination |
| `stackexchange` | `api.stackexchange.com/2.3/search/advanced` | None (free) | StackOverflow search with `page` pagination |
| `wikipedia` | `en.wikipedia.org/w/api.php` | None (free) | Search with `sroffset` pagination |
| `osm_places` | `photon.komoot.io/api/` | None (free) | OpenStreetMap place lookup backup |

---

## 5. LLM Routing (`src/lib/llm.ts` & `src/lib/models.ts`)

- **No external LLM SDKs:** Uses native `fetch` directly against Groq (`https://api.groq.com/openai/v1/chat/completions`) and Gemini (`https://generativelanguage.googleapis.com/v1beta/models/<model>:generateContent`).
- **Role Defaults (`preferredModel = "auto"`):**
  - `planner`: tries **Groq** first (`llama-3.1-8b-instant` → `llama-3.3-70b-versatile` → `openai/gpt-oss-20b`), then **Gemini** fallback.
  - `verifier`: tries **Gemini** first (`gemini-2.5-flash` → `gemini-3.5-flash-lite` → `gemini-3.8-flash` → `gemini-4-hydrogen`), then **Groq** fallback.
- **Groq JSON Fallback:** If `response_format: { type: "json_object" }` returns HTTP `400`, `callGroq` automatically retries the same model without `response_format` and relies on `parseJsonObject` to extract JSON cleanly.
- **Model Selection:** Choosing a specific model in the UI prioritizes that model and its provider first while keeping automatic fallback if it hits rate limits or returns 404.

---

## 6. API Endpoints

### `GET /api/pipeline`
Returns safe boolean readiness flags (`groq`, `gemini`, `tavily`, `apify`, plus free collectors) and `MODEL_OPTIONS`.

### `POST /api/pipeline` & `POST /api/pipeline/stream`
Request body (`DatrixPipelineRequest`):
```json
{
  "query": "Best Claude skills for AI video editing with GitHub repo links",
  "columns": ["Skill Name", "GitHub Repo", "Description"],
  "sources": ["github", "web"],
  "maxRows": 30,
  "requireCompleteRows": false,
  "preferredModel": "auto"
}
```
- `POST /api/pipeline` returns a single JSON `DatrixPipelineResponse`.
- `POST /api/pipeline/stream` returns `text/event-stream` with `data: <PipelineStreamEvent>\n\n` frames (`step`, `rows`, `complete`, `error`). Aborting the HTTP request cancels pending wave iterations via `request.signal`.

---

## 7. Caching, Rate Limiting & Exports

- **Cache & Rate Limit (`src/lib/cache.ts`):**
  - Bounded in-memory `Map` (max `120` entries, `4`-hour TTL) keyed by normalized `(query, columns, sources, maxRows, preferredModel, requireCompleteRows)`.
  - Sliding-window per-IP rate limiter (`12` requests per `10` minutes).
  - *Note for multi-instance production:* Both maps live in process memory. Replace with Upstash Redis / Vercel KV if horizontal persistence across serverless instances is needed.
- **Exports (`src/lib/export.ts`):**
  - `exportAsCsv`, `exportAsExcel` (`.xlsx` via `xlsx`), and `exportAsJson` export **only the filtered rows and visible data columns**—intentionally excluding internal confidence scores, review status, and source URL columns.
  - `triggerDownload` revokes blob URLs after `1500ms` so browsers finish saving the file cleanly.

---

## 8. Suggested Next Improvements for Future Developers

1. **Persistent Storage & Auth:** Add Supabase or Neon Postgres to save past extraction jobs, user edits, and custom workflows across sessions.
2. **External Queue for Very Large Jobs (`100+` rows):** On Vercel Hobby (`60s` max serverless duration), offload 100+ row multi-wave extractions to a background worker (e.g., Trigger.dev, Inngest, or Render) and stream job updates from DB/Redis.
3. **Optional Cleanup:** Remove unused `src/components/DatrixLandingAndApp.tsx` if not needed.
4. **Tests:** Add unit tests (Vitest) for `verifyAndMergeRows`, `selectOutputRows`, `parseJsonObject`, and `buildCleanRecords`.
