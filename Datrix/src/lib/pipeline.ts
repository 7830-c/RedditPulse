import { deepReadWebItems, enrichUrlsAsEvidence, runCollectorAgents } from "./collectors";
import { completeWithRouting, parseJsonObject } from "./llm";
import type {
  AgentLogEntry,
  CollectorSource,
  ColumnSchema,
  DatrixPipelineRequest,
  DatrixPipelineResponse,
  EvidenceItem,
  QueryAgentPlan,
  VerifiedCell,
  VerifiedRow,
} from "./types";

export type PipelineStreamEvent =
  | { type: "step"; agent: "query" | "collect" | "verify" | "done"; message: string; round: number }
  | {
      type: "rows";
      datasetTitle: string;
      columns: ColumnSchema[];
      rows: VerifiedRow[];
      evidence: EvidenceItem[];
      targetRows: number;
      round: number;
      llmPlanner: string;
      llmVerifier: string;
      sourcesUsed: string[];
    }
  | { type: "complete"; result: DatrixPipelineResponse }
  | { type: "error"; error: string };

export const ALL_COLLECTOR_SOURCES: CollectorSource[] = [
  "web",
  "google_maps",
  "github",
  "hackernews",
  "wikipedia",
  "reddit",
  "devto",
  "arxiv",
  "openlibrary",
  "npm",
  "stackexchange",
  "osm_places",
];

const VALID_SOURCES = new Set<CollectorSource>(ALL_COLLECTOR_SOURCES);

function toSnakeKey(label: string): string {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "field"
  );
}

function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, "").toLowerCase();
}

function normalizeEntityKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\b(the|ltd|inc|llc|pvt)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function textTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function isMissingValue(val: unknown): boolean {
  if (val === null || val === undefined) return true;
  const s = String(val).trim().toLowerCase();
  return (
    s === "" ||
    s === "null" ||
    s === "n/a" ||
    s === "na" ||
    s === "unknown" ||
    s === "not specified" ||
    s === "not found" ||
    s === "missing"
  );
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Agent 01 — Query Agent: Converts a plain-English prompt into structured
 * schema columns, concise search queries (for high API recall), and domain collectors.
 */
async function runQueryAgent(
  request: DatrixPipelineRequest
): Promise<{ plan: QueryAgentPlan; providerLabel: string; warnings: string[] }> {
  const customCols = (request.columns ?? []).map((c) => c.trim()).filter(Boolean);
  const customSources = (request.sources ?? []).filter((s) => VALID_SOURCES.has(s));

  const systemPrompt = `You are Datrix Query Agent (Agent 01).
Convert a plain-English data collection request into a structured dataset schema and broad search plan.
Return ONLY valid JSON:
{
  "datasetTitle": "Short clear title for the dataset",
  "columns": [
    { "key": "snake_case_key", "label": "Display Label", "description": "What belongs in this column" }
  ],
  "searchQueries": ["3 short 2-to-4 word keyword queries for high API recall across GitHub/Web/Directories"],
  "sources": ["web" | "google_maps" | "github" | "hackernews" | "wikipedia" | "reddit" | "devto" | "arxiv" | "openlibrary" | "npm" | "stackexchange" | "osm_places"],
  "reasoning": "One short sentence explaining the extraction plan"
}
Rules:
- Keep searchQueries SHORT and punchy (2 to 4 words each, no filler words like "best", "with", "links", "list of") so GitHub Search & directory APIs return many results! Example: for "best claude skills for AI video editing with github repos links" -> ["claude video editing", "claude skills github", "ai video agent mcp"].
- Fix typos and preserve full city/country when location-based (e.g. "book shops in Paris France").
- Include 3 to 5 concise columns (always include the primary name/title as the first column).
- Choose 2 to 4 best sources:
  * AI tools / skills / repos / software -> ["github", "web", "devto", "hackernews"]
  * Local shops / cafes / bookstores / clinics -> ["google_maps", "web", "osm_places"]
  * Books / literature -> ["openlibrary", "web", "wikipedia"]
  * Research / science / papers -> ["arxiv", "wikipedia", "web"]
  * JS/TS libraries -> ["npm", "github", "web"]`;

  const userPrompt = `Request: "${request.query}"${
    customCols.length > 0 ? `\nRequired user columns: ${customCols.join(", ")}` : ""
  }${customSources.length > 0 ? `\nUser selected sources: ${customSources.join(", ")}` : ""}`;

  const res = await completeWithRouting(userPrompt, systemPrompt, {
    role: "planner",
    preferredModel: request.preferredModel,
    jsonMode: true,
    temperature: 0.2,
    maxTokens: 750,
  });

  const parsed = parseJsonObject(res.text);

  let columns: ColumnSchema[] = Array.isArray(parsed?.columns)
    ? parsed.columns
        .map((c) => {
          const obj = c as Record<string, unknown>;
          const label = String(obj.label ?? obj.key ?? "").trim();
          if (!label) return null;
          return {
            key: toSnakeKey(String(obj.key ?? label)),
            label,
            description: String(obj.description ?? label).trim(),
          };
        })
        .filter((c): c is ColumnSchema => Boolean(c))
        .slice(0, 6)
    : [];

  if (customCols.length > 0) {
    columns = customCols.slice(0, 6).map((label) => ({
      key: toSnakeKey(label),
      label,
      description: label,
    }));
  }

  if (columns.length === 0) {
    columns = [
      { key: "name", label: "Name", description: "Entity or item name" },
      { key: "category", label: "Category", description: "Primary category or type" },
      { key: "source_link", label: "Link", description: "Official or repository URL" },
    ];
  }

  const searchQueries = Array.isArray(parsed?.searchQueries)
    ? parsed.searchQueries.map((q) => String(q).trim()).filter(Boolean).slice(0, 4)
    : [request.query];

  const llmSources = Array.isArray(parsed?.sources)
    ? parsed.sources
        .map((s) => String(s).toLowerCase() as CollectorSource)
        .filter((s) => VALID_SOURCES.has(s))
    : [];

  const hasApify = Boolean(process.env.APIFY_API_TOKEN?.trim());
  const autoSelected = llmSources.filter((s) => hasApify || s !== "google_maps");
  if (autoSelected.length === 0) autoSelected.push("web", "github");

  const sources: CollectorSource[] =
    customSources.length > 0 ? customSources : autoSelected.slice(0, 4);

  return {
    plan: {
      datasetTitle:
        typeof parsed?.datasetTitle === "string" && parsed.datasetTitle.trim()
          ? parsed.datasetTitle.trim()
          : "Datrix Extracted Dataset",
      columns,
      searchQueries: searchQueries.length > 0 ? searchQueries : [request.query],
      sources,
      reasoning:
        typeof parsed?.reasoning === "string"
          ? parsed.reasoning
          : "Structured dataset plan generated from request.",
    },
    providerLabel: res.providerLabel,
    warnings: res.warnings,
  };
}

/**
 * Generates fresh 2-4 word search queries for later waves so collectors find brand-new items.
 */
async function generateExpansionQueries(
  userQuery: string,
  priorQueries: string[],
  existingEntities: string[],
  wave: number,
  preferredModel?: string
): Promise<string[]> {
  try {
    const res = await completeWithRouting(
      `Original request: "${userQuery}"
Wave: ${wave}
Queries already used: ${priorQueries.join(" | ")}
Items already found (${existingEntities.length}): ${existingEntities.slice(0, 20).join(", ")}
Generate 3 NEW short 2-to-4 word search queries (different keywords, synonyms, related tools, or sub-categories) to uncover MORE distinct matching items not yet listed above.
Return ONLY JSON: {"queries": ["...", "...", "..."]}`,
      "You generate concise search queries to maximize recall across GitHub, web directories, and APIs. Return ONLY valid JSON.",
      {
        role: "planner",
        preferredModel,
        jsonMode: true,
        temperature: 0.45,
        maxTokens: 300,
      }
    );
    const parsed = parseJsonObject(res.text);
    if (Array.isArray(parsed?.queries)) {
      return parsed.queries.map((q) => String(q).trim()).filter(Boolean).slice(0, 3);
    }
  } catch {
    // Fallback below
  }
  const base = priorQueries[0] || userQuery;
  return [`${base} awesome list`, `${base} tools open source`, `${base} alternatives`];
}

function isRowComplete(row: VerifiedRow, columns: ColumnSchema[]): boolean {
  return columns.every((col) => {
    const c = row.cells[col.key];
    return c && c.status !== "missing" && c.value !== null && c.value.trim() !== "";
  });
}

function selectOutputRows(
  pool: VerifiedRow[],
  columns: ColumnSchema[],
  targetRows: number,
  requireCompleteRows: boolean
): VerifiedRow[] {
  const filtered = requireCompleteRows
    ? pool.filter((r) => isRowComplete(r, columns))
    : pool;
  return filtered
    .sort((a, b) => {
      const aComplete = isRowComplete(a, columns) ? 1 : 0;
      const bComplete = isRowComplete(b, columns) ? 1 : 0;
      if (aComplete !== bComplete) return bComplete - aComplete;
      return b.rowConfidence - a.rowConfidence;
    })
    .slice(0, targetRows)
    .map((r, i) => ({ ...r, id: `row-${i + 1}` }));
}

/**
 * Verifies raw extracted rows against all collected evidence, deduplicates by entity name,
 * and merges duplicate sightings to strengthen confidence and fill missing fields.
 */
function verifyAndMergeRows(
  rawRows: unknown[],
  columns: ColumnSchema[],
  evidence: EvidenceItem[],
  existingRows: VerifiedRow[]
): VerifiedRow[] {
  const evidenceByNormUrl = new Map<string, EvidenceItem>();
  for (const item of evidence) {
    evidenceByNormUrl.set(normalizeUrl(item.url), item);
  }

  const rowMap = new Map<string, VerifiedRow>();
  for (const existing of existingRows) {
    const key = normalizeEntityKey(existing.entityName);
    if (key) rowMap.set(key, existing);
  }

  for (const raw of rawRows) {
    const rowObj = (raw ?? {}) as Record<string, unknown>;
    const rawCells = (rowObj.cells ?? {}) as Record<string, unknown>;
    const entityName = String(
      rowObj.entityName ??
        (rawCells[columns[0]?.key] as Record<string, unknown> | undefined)?.value ??
        ""
    ).trim();

    if (!entityName || isMissingValue(entityName)) continue;
    const entityKey = normalizeEntityKey(entityName);
    if (!entityKey) continue;

    const newCells: Record<string, VerifiedCell> = {};

    for (const col of columns) {
      const cellRaw = (rawCells[col.key] ?? {}) as Record<string, unknown>;
      const rawValue = cellRaw.value;
      const sourceUrl = typeof cellRaw.sourceUrl === "string" ? cellRaw.sourceUrl.trim() : null;
      const evidenceQuote =
        typeof cellRaw.evidenceQuote === "string" ? cellRaw.evidenceQuote.trim() : null;

      if (isMissingValue(rawValue)) {
        newCells[col.key] = {
          value: null,
          confidence: 0,
          status: "missing",
          sourceUrl,
          evidenceQuote: null,
          needsReview: true,
          reason: "Missing from collected sources — never fabricated.",
        };
        continue;
      }

      const valueStr = String(rawValue).trim();
      const matchedSource = sourceUrl ? evidenceByNormUrl.get(normalizeUrl(sourceUrl)) : undefined;

      const valTokens = textTokens(valueStr);
      const entityTokens = textTokens(entityName);
      let corroboratingCount = 0;
      for (const item of evidence) {
        const hay = `${item.title} ${item.snippet}`.toLowerCase();
        const hasEntity = entityTokens.some((t) => hay.includes(t));
        const hasVal = valTokens.length === 0 ? false : valTokens.some((t) => hay.includes(t));
        if (hasEntity && hasVal) corroboratingCount += 1;
      }

      if (matchedSource) {
        const sourceHay = `${matchedSource.title} ${matchedSource.snippet} ${matchedSource.url}`.toLowerCase();
        const quoteMatched =
          Boolean(evidenceQuote) &&
          textTokens(evidenceQuote ?? "").filter((t) => sourceHay.includes(t)).length >= 2;
        const valueMatchedInSource =
          valTokens.length > 0 && valTokens.some((t) => sourceHay.includes(t));

        if (corroboratingCount >= 2 && (quoteMatched || valueMatchedInSource)) {
          newCells[col.key] = {
            value: valueStr,
            confidence: 94,
            status: "verified",
            sourceUrl: matchedSource.url,
            evidenceQuote: evidenceQuote || matchedSource.snippet.slice(0, 180),
            needsReview: false,
            reason: `Corroborated across ${corroboratingCount} collected sources.`,
          };
        } else if (quoteMatched || valueMatchedInSource) {
          newCells[col.key] = {
            value: valueStr,
            confidence: 78,
            status: "partial",
            sourceUrl: matchedSource.url,
            evidenceQuote: evidenceQuote || matchedSource.snippet.slice(0, 180),
            needsReview: false,
            reason: "Grounded in 1 collected source; single-source verification.",
          };
        } else {
          newCells[col.key] = {
            value: valueStr,
            confidence: 38,
            status: "flagged",
            sourceUrl: matchedSource.url,
            evidenceQuote,
            needsReview: true,
            reason: "Value did not closely match cited snippet — flagged for human review.",
          };
        }
      } else {
        newCells[col.key] = {
          value: valueStr,
          confidence: 28,
          status: "flagged",
          sourceUrl: null,
          evidenceQuote,
          needsReview: true,
          reason: "No verified collected source URL attached — flagged for human review.",
        };
      }
    }

    const prevRow = rowMap.get(entityKey);
    if (!prevRow) {
      const list = Object.values(newCells);
      const rowConfidence =
        columns.length > 0
          ? Math.round(list.reduce((acc, c) => acc + c.confidence, 0) / columns.length)
          : 0;
      rowMap.set(entityKey, {
        id: `row-${rowMap.size + 1}`,
        entityName,
        cells: newCells,
        rowConfidence,
        needsReview: list.some((c) => c.needsReview) || rowConfidence < 65,
      });
    } else {
      const mergedCells: Record<string, VerifiedCell> = { ...prevRow.cells };
      for (const col of columns) {
        const cur = mergedCells[col.key];
        const inc = newCells[col.key];
        if (!cur || cur.status === "missing") {
          mergedCells[col.key] = inc;
        } else if (
          inc &&
          inc.status !== "missing" &&
          inc.sourceUrl &&
          cur.sourceUrl &&
          normalizeUrl(inc.sourceUrl) !== normalizeUrl(cur.sourceUrl) &&
          inc.value &&
          cur.value &&
          inc.value.toLowerCase() === cur.value.toLowerCase()
        ) {
          mergedCells[col.key] = {
            ...cur,
            confidence: Math.max(cur.confidence, 95),
            status: "verified",
            needsReview: false,
            reason: "Confirmed independently across multiple collected sources.",
          };
        } else if (inc && inc.confidence > cur.confidence) {
          mergedCells[col.key] = inc;
        }
      }
      const list = Object.values(mergedCells);
      const rowConfidence =
        columns.length > 0
          ? Math.round(list.reduce((acc, c) => acc + c.confidence, 0) / columns.length)
          : 0;
      rowMap.set(entityKey, {
        ...prevRow,
        cells: mergedCells,
        rowConfidence,
        needsReview: list.some((c) => c.needsReview) || rowConfidence < 65,
      });
    }
  }

  return Array.from(rowMap.values())
    .sort((a, b) => b.rowConfidence - a.rowConfidence)
    .map((r, i) => ({ ...r, id: `row-${i + 1}` }));
}

/**
 * Extracts candidate rows from a batch of unprocessed EvidenceItems.
 */
async function extractRowsFromEvidenceBatch(
  request: DatrixPipelineRequest,
  plan: QueryAgentPlan,
  batchEvidence: EvidenceItem[],
  targetRows: number,
  signal?: AbortSignal
): Promise<{ rawRows: unknown[]; providerLabel: string; warnings: string[] }> {
  if (batchEvidence.length === 0 || signal?.aborted) {
    return { rawRows: [], providerLabel: "Skipped", warnings: [] };
  }

  const columnsSpec = plan.columns
    .map((c) => `- "${c.key}" (${c.label}): ${c.description}`)
    .join("\n");

  const systemPrompt = `You are Datrix Verifier & Extractor Agent (Agent 03).
You operate under a STRICT ZERO-HALLUCINATION POLICY:
- Extract EVERY SINGLE distinct matching item/repository/place/entity found in the Evidence Items below (up to ${targetRows} rows). Do NOT skip or summarize away valid entries—if 6 GitHub repos or 10 directory listings appear in the evidence, extract all of them!
- For EVERY cell, copy the exact "sourceUrl" from the Evidence Item where you found that fact, and include a short verbatim "evidenceQuote" from that item's Content or URL.
- If a field is NOT explicitly stated in the Evidence Items, set "value": null, "sourceUrl": null, "evidenceQuote": null. NEVER guess!
Return ONLY valid JSON matching:
{
  "rows": [
    {
      "entityName": "Primary name",
      "cells": {
        "<column_key>": {
          "value": "exact concise value or null",
          "sourceUrl": "exact URL from evidence or null",
          "evidenceQuote": "short verbatim quote or null"
        }
      }
    }
  ]
}`;

  // Chunk into groups of 6 evidence items, running up to 5 concurrent requests per wave
  const batches = chunkArray(batchEvidence, 6);
  const results: Array<{ rawRows: unknown[]; providerLabel: string; warnings: string[] }> = [];

  for (const group of chunkArray(batches, 5)) {
    if (signal?.aborted) break;
    const groupRes = await Promise.all(
      group.map(async (batch) => {
        if (signal?.aborted) {
          return { rawRows: [] as unknown[], providerLabel: "Aborted", warnings: [] as string[] };
        }
        const evidenceBlock = batch
          .map(
            (e) =>
              `[${e.id}] (${e.sourceType}) ${e.title}\nURL: ${e.url}\nContent: ${e.snippet.slice(0, 4000)}`
          )
          .join("\n\n---\n\n");

        const userPrompt = `User Request: "${request.query}"
Columns to extract:
${columnsSpec}

Collected Evidence Batch (${batch.length} sources — extract ALL matching items):
${evidenceBlock}`;

        try {
          const res = await completeWithRouting(userPrompt, systemPrompt, {
            role: "verifier",
            preferredModel: request.preferredModel,
            jsonMode: true,
            temperature: 0.1,
            maxTokens: 6000,
          });
          const parsed = parseJsonObject(res.text);
          const rawRows = Array.isArray(parsed?.rows) ? parsed.rows : [];
          return { rawRows, providerLabel: res.providerLabel, warnings: res.warnings };
        } catch (err) {
          return {
            rawRows: [] as unknown[],
            providerLabel: "Error",
            warnings: [err instanceof Error ? err.message : String(err)],
          };
        }
      })
    );
    results.push(...groupRes);
  }

  return {
    rawRows: results.flatMap((r) => r.rawRows),
    providerLabel: results.find((r) => r.providerLabel !== "Error")?.providerLabel || "Unavailable",
    warnings: results.flatMap((r) => r.warnings),
  };
}

/**
 * Picks complementary collectors that haven't been tried yet for a given domain.
 */
function pickBackupSources(used: Set<CollectorSource>): CollectorSource[] {
  const candidates: CollectorSource[] = [
    "github",
    "web",
    "reddit",
    "hackernews",
    "devto",
    "npm",
    "stackexchange",
    "wikipedia",
    "arxiv",
    "openlibrary",
    "osm_places",
  ];
  return candidates.filter((s) => !used.has(s)).slice(0, 3);
}

/**
 * Executes an iterative multi-wave Datrix pipeline that keeps searching across
 * sources, pages, and expanded queries until `targetRows` is met (up to MAX_WAVES)
 * or the user clicks Stop.
 */
export async function runDatrixPipeline(
  request: DatrixPipelineRequest,
  onEvent?: (event: PipelineStreamEvent) => void,
  signal?: AbortSignal
): Promise<DatrixPipelineResponse> {
  const startedAt = Date.now();
  const agentLogs: AgentLogEntry[] = [];
  const allWarnings: string[] = [];
  const targetRows = Math.max(1, Math.min(Math.round(request.maxRows ?? 15), 250));
  const requireCompleteRows = Boolean(request.requireCompleteRows);
  const MAX_WAVES = 10;
  const softDeadlineMs = process.env.VERCEL ? 48_000 : 180_000;

  // ── QUERY AGENT ──
  onEvent?.({
    type: "step",
    agent: "query",
    round: 1,
    message: "Query Agent: Designing schema columns and multi-domain search queries...",
  });
  const t1 = Date.now();
  const planned = await runQueryAgent(request);
  allWarnings.push(...planned.warnings);
  agentLogs.push({
    agent: "Query Agent",
    status: "done",
    durationMs: Date.now() - t1,
    summary: `Defined ${planned.plan.columns.length} columns across ${planned.plan.sources.join(", ")} (${planned.providerLabel}).`,
  });

  let allEvidence: EvidenceItem[] = [];
  const seenUrls = new Set<string>();
  const processedEvidenceUrls = new Set<string>();
  const enrichedRowUrls = new Set<string>();
  let candidatePool: VerifiedRow[] = [];
  let outputRows: VerifiedRow[] = [];
  let verifierLabel = "Pending";
  const sourcesUsed = new Set<CollectorSource>(planned.plan.sources);
  const allQueriesRun = [...planned.plan.searchQueries];

  const appendEvidence = (items: EvidenceItem[]): EvidenceItem[] => {
    const added: EvidenceItem[] = [];
    for (const item of items) {
      const norm = normalizeUrl(item.url);
      if (seenUrls.has(norm)) continue;
      seenUrls.add(norm);
      allEvidence.push(item);
      added.push(item);
    }
    return added;
  };

  let consecutiveEmptyWaves = 0;

  // ── PROGRESSIVE WAVE LOOP UNTIL targetRows REACHED (OR MAX_WAVES / ABORT) ──
  for (let wave = 1; wave <= MAX_WAVES; wave++) {
    if (signal?.aborted) break;
    if (wave > 1 && outputRows.length >= targetRows) break;
    if (wave > 1 && Date.now() - startedAt > softDeadlineMs) break;

    let waveSources: CollectorSource[];
    let waveQueries: string[];
    const pageNum = wave;

    if (wave === 1) {
      waveSources = planned.plan.sources;
      waveQueries = planned.plan.searchQueries;
    } else if (wave === 2) {
      // Wave 2: deep-read remaining web pages from Wave 1 + run untested domain backup sources
      const unreadWeb = allEvidence
        .filter((e) => e.sourceType === "web" && !processedEvidenceUrls.has(normalizeUrl(e.url)))
        .slice(0, 8);
      if (unreadWeb.length > 0) {
        await deepReadWebItems(unreadWeb, signal);
      }
      const backups = pickBackupSources(sourcesUsed);
      waveSources = backups.length > 0 ? backups : planned.plan.sources;
      waveQueries = planned.plan.searchQueries;
    } else {
      // Waves 3..10: dynamically generate fresh search queries + paginate across active sources
      const expanded = await generateExpansionQueries(
        request.query,
        allQueriesRun,
        candidatePool.map((r) => r.entityName),
        wave,
        request.preferredModel
      );
      waveQueries = expanded;
      allQueriesRun.push(...expanded);

      const customRequested = (request.sources ?? []).filter((s) => VALID_SOURCES.has(s));
      waveSources =
        customRequested.length > 0
          ? customRequested
          : Array.from(
              new Set<CollectorSource>([
                ...planned.plan.sources,
                "web",
                "github",
                ...pickBackupSources(sourcesUsed),
              ])
            ).filter((s) => Boolean(process.env.APIFY_API_TOKEN?.trim()) || s !== "google_maps");
    }

    waveSources.forEach((s) => sourcesUsed.add(s));

    onEvent?.({
      type: "step",
      agent: "collect",
      round: wave,
      message:
        wave === 1
          ? `Collector Agents (Wave 1): Searching ${waveSources.join(", ")}...`
          : `Collector Agents (Wave ${wave}): Found ${outputRows.length}/${targetRows} rows — expanding across ${waveSources.join(", ")}...`,
    });

    // Enrich incomplete rows' source URLs (e.g. GitHub READMEs or business pages) so missing columns get filled
    const partialUrlsToEnrich: string[] = [];
    if (wave >= 2) {
      for (const row of candidatePool) {
        if (partialUrlsToEnrich.length >= 6) break;
        if (isRowComplete(row, planned.plan.columns)) continue;
        const firstUrl = Object.values(row.cells).find((c) => Boolean(c.sourceUrl))?.sourceUrl;
        if (firstUrl && !enrichedRowUrls.has(normalizeUrl(firstUrl))) {
          enrichedRowUrls.add(normalizeUrl(firstUrl));
          partialUrlsToEnrich.push(firstUrl);
        }
      }
    }

    const [collected, enrichedItems] = await Promise.all([
      runCollectorAgents(waveSources, waveQueries, targetRows, pageNum, signal),
      partialUrlsToEnrich.length > 0
        ? enrichUrlsAsEvidence(partialUrlsToEnrich, signal)
        : Promise.resolve([] as EvidenceItem[]),
    ]);
    allWarnings.push(...collected.warnings);
    appendEvidence(collected.evidence);

    if (signal?.aborted) break;

    // Select unprocessed evidence items PLUS newly enriched README/page snapshots
    const unprocessed = [
      ...enrichedItems,
      ...allEvidence.filter((e) => !processedEvidenceUrls.has(normalizeUrl(e.url))),
    ].slice(0, 36);

    if (unprocessed.length === 0) {
      consecutiveEmptyWaves += 1;
      if (consecutiveEmptyWaves >= 3) break;
      continue;
    }

    unprocessed.forEach((e) => processedEvidenceUrls.add(normalizeUrl(e.url)));

    onEvent?.({
      type: "step",
      agent: "verify",
      round: wave,
      message: `Verifier Agent (Wave ${wave}): Extracting & verifying ${unprocessed.length} sources...`,
    });

    const beforeOutputCount = outputRows.length;
    const beforePoolCount = candidatePool.length;
    const extracted = await extractRowsFromEvidenceBatch(
      request,
      planned.plan,
      unprocessed,
      targetRows,
      signal
    );
    allWarnings.push(...extracted.warnings);
    if (extracted.providerLabel !== "Skipped" && extracted.providerLabel !== "Unavailable") {
      verifierLabel = extracted.providerLabel;
    }

    candidatePool = verifyAndMergeRows(
      extracted.rawRows,
      planned.plan.columns,
      [...allEvidence, ...enrichedItems],
      candidatePool
    );
    outputRows = selectOutputRows(candidatePool, planned.plan.columns, targetRows, requireCompleteRows);

    onEvent?.({
      type: "rows",
      datasetTitle: planned.plan.datasetTitle,
      columns: planned.plan.columns,
      rows: outputRows,
      evidence: allEvidence.slice(0, 50),
      targetRows,
      round: wave,
      llmPlanner: planned.providerLabel,
      llmVerifier: verifierLabel,
      sourcesUsed: Array.from(sourcesUsed),
    });

    if (outputRows.length <= beforeOutputCount && candidatePool.length <= beforePoolCount) {
      consecutiveEmptyWaves += 1;
      if (consecutiveEmptyWaves >= 3) break;
    } else {
      consecutiveEmptyWaves = 0;
    }
  }

  let verifiedCells = 0;
  let flaggedCells = 0;
  let missingCells = 0;
  for (const row of outputRows) {
    for (const cell of Object.values(row.cells)) {
      if (cell.status === "verified" || cell.status === "partial") verifiedCells += 1;
      else if (cell.status === "flagged") flaggedCells += 1;
      else if (cell.status === "missing") missingCells += 1;
    }
  }

  agentLogs.push({
    agent: "Collector Agents",
    status: allEvidence.length > 0 ? "done" : "warn",
    durationMs: Date.now() - startedAt,
    summary: `Collected ${allEvidence.length} unique sources across ${sourcesUsed.size} source types.`,
  });

  agentLogs.push({
    agent: "Verifier Agent",
    status: flaggedCells > 0 || missingCells > 0 ? "warn" : "done",
    durationMs: Date.now() - startedAt,
    summary: `Extracted ${outputRows.length} unique rows (target ${targetRows}): ${verifiedCells} grounded, ${flaggedCells} flagged, ${missingCells} missing.`,
  });

  const reviewRows = outputRows.filter((r) => r.needsReview).length;
  agentLogs.push({
    agent: "Human-in-the-Loop",
    status: reviewRows > 0 ? "warn" : "done",
    durationMs: 0,
    summary:
      reviewRows > 0
        ? `${reviewRows} row(s) surfaced for review.`
        : "All rows passed confidence threshold.",
  });

  agentLogs.push({
    agent: "Output Agent",
    status: "done",
    durationMs: 0,
    summary: "Ready for clean CSV, Excel (.xlsx), and JSON export.",
  });

  allEvidence = allEvidence.slice(0, 50);

  const finalResult: DatrixPipelineResponse = {
    query: request.query,
    datasetTitle: planned.plan.datasetTitle,
    plan: { ...planned.plan, sources: Array.from(sourcesUsed) },
    columns: planned.plan.columns,
    rows: outputRows,
    evidence: allEvidence,
    agentLogs,
    meta: {
      cached: false,
      targetRows,
      actualRows: outputRows.length,
      llmPlanner: planned.providerLabel,
      llmVerifier: verifierLabel,
      durationMs: Date.now() - startedAt,
      verifiedCells,
      flaggedCells,
      missingCells,
      warnings: Array.from(new Set(allWarnings)),
    },
  };

  onEvent?.({ type: "complete", result: finalResult });
  return finalResult;
}
