"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { DatrixLogoMark } from "./DatrixLogoMark";
import { exportAsCsv, exportAsExcel, exportAsJson } from "@/lib/export";
import { MODEL_OPTIONS } from "@/lib/models";
import type { PipelineStreamEvent } from "@/lib/pipeline";
import type {
  CollectorSource,
  ColumnSchema,
  DatrixPipelineResponse,
  EvidenceItem,
  VerifiedCell,
  VerifiedRow,
} from "@/lib/types";

interface ProviderStatus {
  groq: boolean;
  gemini: boolean;
  tavily: boolean;
  apify?: boolean;
}

const SAMPLE_PROMPTS = [
  "Book shops in Paris with store name, neighborhood, specialty, and address",
  "Best Claude skills and tools for AI video editing with GitHub repo links",
  "Top open-source vector databases with primary language, license, and GitHub stars",
];

const SOURCE_OPTIONS: Array<{ id: CollectorSource; label: string }> = [
  { id: "web", label: "Web & Directories" },
  { id: "google_maps", label: "Google Maps (Apify)" },
  { id: "github", label: "GitHub" },
  { id: "devto", label: "Dev.to" },
  { id: "npm", label: "npm" },
  { id: "arxiv", label: "arXiv" },
  { id: "openlibrary", label: "Open Library" },
  { id: "reddit", label: "Reddit" },
  { id: "hackernews", label: "Hacker News" },
  { id: "stackexchange", label: "StackOverflow" },
  { id: "wikipedia", label: "Wikipedia" },
  { id: "osm_places", label: "OpenStreetMap" },
];

const AGENT_STAGES = [
  { key: "query", label: "01 Query Agent" },
  { key: "collect", label: "02 Collector Agents" },
  { key: "verify", label: "03 Verifier Agent" },
  { key: "review", label: "04 Human Review" },
  { key: "export", label: "05 Output Agent" },
] as const;

function cellToneClasses(cell: VerifiedCell): string {
  switch (cell.status) {
    case "verified":
    case "human_approved":
      return "border-[#C6E6D0] bg-[#F3FAF5] text-[#166534]";
    case "partial":
      return "border-[#E5E5E5] bg-[#FAFAFA] text-[#404040]";
    case "flagged":
      return "border-[#F5B8C8] bg-[#FDF2F5] text-[#9F1239]";
    case "missing":
      return "border-[#E5E5E5] bg-[#F5F5F5] text-[#737373]";
  }
}

function cellLabel(cell: VerifiedCell): string {
  switch (cell.status) {
    case "verified":
      return `${cell.confidence}% Verified`;
    case "human_approved":
      return "Approved";
    case "partial":
      return `${cell.confidence}% Grounded`;
    case "flagged":
      return "Review";
    case "missing":
      return "Missing";
  }
}

/**
 * Renders cell text while turning any http/https URLs into clickable links.
 */
function renderCellValue(value: string | null): React.ReactNode {
  if (value === null || value.trim() === "") {
    return <span className="italic text-[#8A8A8A]">Missing</span>;
  }

  const urlRegex = /(https?:\/\/[^\s<>"')\]]+)/gi;
  const parts = value.split(urlRegex);
  if (parts.length === 1) return value;

  return parts.map((part, idx) => {
    if (/^https?:\/\//i.test(part)) {
      const display = part.replace(/^https?:\/\/(?:www\.)?/i, "");
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          title={part}
          className="inline-flex items-center gap-1 font-medium text-[#C0143C] underline decoration-[#C0143C]/35 underline-offset-2 hover:text-[#8B0E2B] break-all"
        >
          <span>{display.length > 42 ? `${display.slice(0, 42)}…` : display}</span>
          <span aria-hidden="true">↗</span>
        </a>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

/**
 * Dedicated Datrix Workspace (/workspace) with SSE streaming, live agent animation,
 * Stop Agent control, table filters, human review, and verified CSV/XLSX/JSON exports.
 */
export function DatrixWorkspace() {
  const searchParams = useSearchParams();
  const initialRunRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Query Form State
  const [query, setQuery] = useState(() => searchParams.get("q")?.trim() ?? "");
  const [customColumnsText, setCustomColumnsText] = useState("");
  const [autoSources, setAutoSources] = useState(true);
  const [selectedSources, setSelectedSources] = useState<CollectorSource[]>(["web"]);
  const [preferredModel, setPreferredModel] = useState("auto");
  const [rowsInput, setRowsInput] = useState("15");
  const [requireCompleteRows, setRequireCompleteRows] = useState(false);

  // Live Pipeline State
  const [loading, setLoading] = useState(false);
  const [stoppedEarly, setStoppedEarly] = useState(false);
  const [activeAgentKey, setActiveAgentKey] = useState<"query" | "collect" | "verify" | "done">("query");
  const [statusMessage, setStatusMessage] = useState("");
  const [currentWave, setCurrentWave] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [providers, setProviders] = useState<ProviderStatus | null>(null);

  // Dataset State (updates progressively on every wave!)
  const [datasetTitle, setDatasetTitle] = useState("");
  const [columns, setColumns] = useState<ColumnSchema[]>([]);
  const [rows, setRows] = useState<VerifiedRow[]>([]);
  const [evidence, setEvidence] = useState<EvidenceItem[]>([]);
  const [targetRowsCount, setTargetRowsCount] = useState(15);
  const [finalMeta, setFinalMeta] = useState<DatrixPipelineResponse["meta"] | null>(null);
  const [agentLogs, setAgentLogs] = useState<DatrixPipelineResponse["agentLogs"]>([]);
  const [sourcesUsed, setSourcesUsed] = useState<string[]>([]);

  // Filters State
  const [completenessFilter, setCompletenessFilter] = useState<"all" | "complete" | "review">("all");
  const [confidenceFilter, setConfidenceFilter] = useState<"all" | "high" | "medium" | "low">("all");
  const [textFilter, setTextFilter] = useState("");
  const [hiddenColumnKeys, setHiddenColumnKeys] = useState<string[]>([]);

  // Inspector & Audit
  const [selectedTarget, setSelectedTarget] = useState<{ rowId: string; colKey: string } | null>(
    null
  );
  const [editDraft, setEditDraft] = useState("");
  const [showAuditDetails, setShowAuditDetails] = useState(false);

  useEffect(() => {
    fetch("/api/pipeline")
      .then((r) => r.json())
      .then((json: { providers?: ProviderStatus }) => {
        if (json.providers) setProviders(json.providers);
      })
      .catch(() => {
        // Non-fatal
      });
  }, []);

  // Auto-run if navigated from homepage with ?q=...
  useEffect(() => {
    if (initialRunRef.current) return;
    const initialQ = searchParams.get("q")?.trim();
    if (initialQ && initialQ.length >= 4) {
      initialRunRef.current = true;
      const timer = setTimeout(() => {
        void startStreamingPipeline(initialQ);
      }, 0);
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  function toggleSource(source: CollectorSource) {
    if (autoSources) {
      setAutoSources(false);
      setSelectedSources([source]);
      return;
    }
    setSelectedSources((prev) =>
      prev.includes(source)
        ? prev.length > 1
          ? prev.filter((s) => s !== source)
          : prev
        : [...prev, source]
    );
  }

  function handleStopAgent() {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setStoppedEarly(true);
    setLoading(false);
    setStatusMessage("Stopped by user — showing all unique rows extracted so far.");
  }

  async function startStreamingPipeline(overridePrompt?: string) {
    const activePrompt = (overridePrompt ?? query).trim();
    if (activePrompt.length < 4 || loading) return;

    if (overridePrompt) setQuery(overridePrompt);

    // Reset previous state cleanly
    const parsedCols = customColumnsText
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean);
    const parsedRows = parseInt(rowsInput, 10);
    const desiredRows = Number.isFinite(parsedRows) && parsedRows > 0 ? parsedRows : 15;

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setLoading(true);
    setStoppedEarly(false);
    setActiveAgentKey("query");
    setCurrentWave(1);
    setStatusMessage("Query Agent: Designing schema & search plan...");
    setError(null);
    setDatasetTitle("");
    setColumns([]);
    setRows([]);
    setEvidence([]);
    setTargetRowsCount(desiredRows);
    setFinalMeta(null);
    setAgentLogs([]);
    setSourcesUsed([]);
    setSelectedTarget(null);
    setHiddenColumnKeys([]);
    setCompletenessFilter("all");
    setConfidenceFilter("all");
    setTextFilter("");

    try {
      const res = await fetch("/api/pipeline/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: activePrompt,
          columns: parsedCols.length > 0 ? parsedCols : undefined,
          sources: autoSources ? undefined : selectedSources,
          maxRows: desiredRows,
          requireCompleteRows,
          preferredModel,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        setError(errJson.error || `Pipeline failed (HTTP ${res.status}).`);
        setLoading(false);
        return;
      }

      const reader = res.body?.getReader();
      if (!reader) {
        setError("Streaming response unavailable.");
        setLoading(false);
        return;
      }

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() ?? "";

        for (const chunk of chunks) {
          const line = chunk
            .split("\n")
            .find((l) => l.startsWith("data: "));
          if (!line) continue;

          try {
            const event = JSON.parse(line.slice(6)) as PipelineStreamEvent;
            if (event.type === "step") {
              setActiveAgentKey(event.agent);
              setCurrentWave(event.round);
              setStatusMessage(event.message);
            } else if (event.type === "rows") {
              setDatasetTitle(event.datasetTitle);
              setColumns(event.columns);
              setRows(event.rows);
              setEvidence(event.evidence);
              setTargetRowsCount(event.targetRows);
              setCurrentWave(event.round);
              setSourcesUsed(event.sourcesUsed);
            } else if (event.type === "complete") {
              const r = event.result;
              setDatasetTitle(r.datasetTitle);
              setColumns(r.columns);
              setRows(r.rows);
              setEvidence(r.evidence);
              setFinalMeta(r.meta);
              setAgentLogs(r.agentLogs);
              setSourcesUsed(r.plan.sources);
              setActiveAgentKey("done");
              setStatusMessage(
                `Completed — extracted ${r.rows.length} unique rows from ${r.evidence.length} sources.`
              );
            } else if (event.type === "error") {
              setError(event.error);
            }
          } catch {
            // Skip malformed SSE frame
          }
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        // Handled cleanly by handleStopAgent
      } else {
        setError(err instanceof Error ? err.message : "Network error during extraction.");
      }
    } finally {
      abortControllerRef.current = null;
      setLoading(false);
    }
  }

  function updateCellReview(
    rowId: string,
    colKey: string,
    action: "approve" | "save_edit" | "mark_missing"
  ) {
    setRows((prevRows) =>
      prevRows.map((row) => {
        if (row.id !== rowId) return row;
        const current = row.cells[colKey];
        if (!current) return row;

        const nextCell: VerifiedCell =
          action === "mark_missing"
            ? {
                ...current,
                value: null,
                confidence: 0,
                status: "missing",
                needsReview: false,
                reason: "Confirmed missing by reviewer.",
              }
            : action === "save_edit"
              ? {
                  ...current,
                  value: editDraft.trim() || null,
                  confidence: editDraft.trim() ? 100 : 0,
                  status: editDraft.trim() ? "human_approved" : "missing",
                  needsReview: false,
                  reason: editDraft.trim()
                    ? "Edited & verified by reviewer."
                    : "Marked missing by reviewer.",
                }
              : {
                  ...current,
                  confidence: current.value ? 100 : 0,
                  status: current.value ? "human_approved" : "missing",
                  needsReview: false,
                  reason: "Confirmed by reviewer.",
                };

        const updatedCells = { ...row.cells, [colKey]: nextCell };
        const cellList = Object.values(updatedCells);
        const avgConf =
          cellList.length > 0
            ? Math.round(cellList.reduce((acc, c) => acc + c.confidence, 0) / cellList.length)
            : 0;

        return {
          ...row,
          cells: updatedCells,
          rowConfidence: avgConf,
          needsReview: cellList.some((c) => c.needsReview),
        };
      })
    );
  }

  function toggleColumnVisibility(colKey: string) {
    setHiddenColumnKeys((prev) => {
      if (prev.includes(colKey)) {
        return prev.filter((k) => k !== colKey);
      }
      // Always keep at least 1 visible column
      if (columns.length - prev.length <= 1) return prev;
      return [...prev, colKey];
    });
  }

  const visibleColumns = useMemo(
    () => columns.filter((c) => !hiddenColumnKeys.includes(c.key)),
    [columns, hiddenColumnKeys]
  );

  const filteredRows = useMemo(() => {
    const qLower = textFilter.trim().toLowerCase();
    return rows.filter((row) => {
      // Completeness check against visible columns
      if (completenessFilter === "complete") {
        const allPresent = visibleColumns.every((col) => {
          const val = row.cells[col.key]?.value;
          return val !== null && val !== undefined && val.trim() !== "";
        });
        if (!allPresent) return false;
      } else if (completenessFilter === "review") {
        if (!row.needsReview) return false;
      }

      // Confidence filter
      if (confidenceFilter === "high" && row.rowConfidence < 80) return false;
      if (confidenceFilter === "medium" && (row.rowConfidence < 50 || row.rowConfidence >= 80)) {
        return false;
      }
      if (confidenceFilter === "low" && row.rowConfidence >= 50) return false;

      // Keyword search filter
      if (qLower) {
        const matches = visibleColumns.some((col) =>
          (row.cells[col.key]?.value ?? "").toLowerCase().includes(qLower)
        );
        if (!matches && !row.entityName.toLowerCase().includes(qLower)) return false;
      }

      return true;
    });
  }, [rows, visibleColumns, completenessFilter, confidenceFilter, textFilter]);

  const activeRow = rows.find((r) => r.id === selectedTarget?.rowId);
  const activeCol = columns.find((c) => c.key === selectedTarget?.colKey);
  const activeCell =
    activeRow && selectedTarget ? activeRow.cells[selectedTarget.colKey] : undefined;

  const missingLlms = providers && !providers.groq && !providers.gemini;
  const geminiModels = MODEL_OPTIONS.filter((m) => m.provider === "gemini");
  const groqModels = MODEL_OPTIONS.filter((m) => m.provider === "groq");

  const activeStageIndex =
    activeAgentKey === "query"
      ? 0
      : activeAgentKey === "collect"
        ? 1
        : activeAgentKey === "verify"
          ? 2
          : 4;

  const hasDataset = columns.length > 0 && (rows.length > 0 || !loading);

  return (
    <div className="datrix-dot-grid min-h-screen flex flex-col">
      {/* Workspace Header */}
      <nav className="sticky top-0 z-40 border-b border-[#D0D0D0] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-8">
          <div className="flex items-center gap-4">
            <Link href="/" className="flex items-center gap-2.5">
              <DatrixLogoMark size={30} />
              <span
                className="text-xl font-extrabold tracking-tight text-[#1A1A1A]"
                style={{ fontFamily: "var(--font-playfair), serif" }}
              >
                Datrix
              </span>
            </Link>
            <span className="hidden h-4 w-px bg-[#D0D0D0] sm:block" />
            <span className="hidden text-xs font-medium text-[#6B6B6B] sm:block">
              Extraction Workspace
            </span>
          </div>

          <Link
            href="/"
            className="rounded-md border border-[#D0D0D0] bg-white px-3.5 py-1.5 text-xs font-medium text-[#1A1A1A] transition hover:border-[#C0143C] hover:text-[#C0143C]"
          >
            ← Back to Overview
          </Link>
        </div>
      </nav>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-8">
        {missingLlms && (
          <div className="mb-6 rounded-xl border border-[#C0143C]/30 bg-[#FDF0F5] px-4 py-3 text-xs text-[#8B0E2B]">
            <strong>Setup required:</strong> Add <code className="font-mono">GROQ_API_KEY</code> or{" "}
            <code className="font-mono">GEMINI_API_KEY</code> inside{" "}
            <code className="font-mono">Datrix/.env</code> and restart the server.
          </div>
        )}

        {/* Extraction Console */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void startStreamingPipeline();
          }}
          className="rounded-2xl border border-[#D0D0D0] bg-white p-5 shadow-[0_8px_32px_rgba(192,20,60,0.06)]"
        >
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Describe any dataset — e.g. Book shops in Paris with store name & neighborhood, or Claude AI video tools"
              maxLength={500}
              aria-label="Dataset request"
              className="h-12 flex-1 rounded-xl border border-[#D0D0D0] bg-[#FAFAFA] px-4 text-sm text-[#1A1A1A] placeholder:text-[#8A8A8A] outline-none transition focus:border-[#C0143C] focus:bg-white focus:ring-3 focus:ring-[#C0143C]/10"
            />
            {loading ? (
              <button
                type="button"
                onClick={handleStopAgent}
                className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-[#C0143C] bg-[#FDF0F5] px-6 text-sm font-semibold text-[#C0143C] transition hover:bg-[#C0143C] hover:text-white cursor-pointer"
              >
                <span className="h-2.5 w-2.5 rounded-xs bg-current" />
                Stop Agent
              </button>
            ) : (
              <button
                type="submit"
                disabled={query.trim().length < 4}
                className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#C0143C] px-7 text-sm font-semibold text-white shadow-[0_4px_18px_rgba(192,20,60,0.28)] transition hover:bg-[#8B0E2B] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
              >
                Run Agents →
              </button>
            )}
          </div>

          {/* Options Grid */}
          <div className="mt-4 grid gap-4 border-t border-[#EEEEEE] pt-4 sm:grid-cols-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B]">
                Target Rows (Any Number)
              </label>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  value={rowsInput}
                  onChange={(e) => setRowsInput(e.target.value)}
                  className="h-10 w-24 rounded-lg border border-[#D0D0D0] bg-[#FAFAFA] px-3 text-sm font-semibold text-[#1A1A1A] outline-none focus:border-[#C0143C] focus:bg-white"
                />
                <span className="text-xs text-[#6B6B6B]">
                  Multi-wave search tries to reach target
                </span>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B]">
                Columns (Optional)
              </label>
              <input
                type="text"
                value={customColumnsText}
                onChange={(e) => setCustomColumnsText(e.target.value)}
                placeholder="Auto, or Shop Name, Mobile No, Location"
                className="mt-1.5 h-10 w-full rounded-lg border border-[#D0D0D0] bg-[#FAFAFA] px-3 text-sm text-[#1A1A1A] placeholder:text-[#8A8A8A] outline-none focus:border-[#C0143C] focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B]">
                AI Model
              </label>
              <select
                value={preferredModel}
                onChange={(e) => setPreferredModel(e.target.value)}
                className="mt-1.5 h-10 w-full rounded-lg border border-[#D0D0D0] bg-[#FAFAFA] px-3 text-sm text-[#1A1A1A] outline-none focus:border-[#C0143C] focus:bg-white cursor-pointer"
              >
                <option value="auto">Auto (Default)</option>
                <optgroup label="Gemini">
                  {geminiModels.map((m) => (
                    <option key={m.id} value={m.id} disabled={providers ? !providers.gemini : false}>
                      {m.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Groq">
                  {groqModels.map((m) => (
                    <option key={m.id} value={m.id} disabled={providers ? !providers.groq : false}>
                      {m.label}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>
          </div>

          {/* Sources & Row Completeness Bar */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#EEEEEE] pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B]">
                Sources:
              </span>
              <button
                type="button"
                onClick={() => setAutoSources(true)}
                className={`h-8 rounded-full border px-3 text-xs font-medium transition cursor-pointer ${
                  autoSources
                    ? "border-[#C0143C] bg-[#C0143C] text-white"
                    : "border-[#D0D0D0] bg-white text-[#6B6B6B] hover:border-[#C0143C]"
                }`}
              >
                Auto (Smart)
              </button>
              {SOURCE_OPTIONS.map((src) => {
                const active = !autoSources && selectedSources.includes(src.id);
                const disabledWeb = src.id === "web" && providers !== null && !providers.tavily;
                const disabledMaps =
                  src.id === "google_maps" && providers !== null && !providers.apify;
                const isDisabled = disabledWeb || disabledMaps;
                return (
                  <button
                    key={src.id}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => toggleSource(src.id)}
                    title={
                      disabledMaps
                        ? "Add free APIFY_API_TOKEN in Datrix/.env for Google Maps scraping"
                        : disabledWeb
                          ? "Requires TAVILY_API_KEY in Datrix/.env"
                          : undefined
                    }
                    className={`h-8 rounded-full border px-3 text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 ${
                      active
                        ? "border-[#C0143C] bg-[#FDF0F5] text-[#C0143C]"
                        : "border-[#D0D0D0] bg-white text-[#6B6B6B] hover:border-[#F472B6]"
                    }`}
                  >
                    {src.label}
                  </button>
                );
              })}
            </div>

            <label className="inline-flex items-center gap-2 rounded-lg border border-[#E5E5E5] bg-[#FAFAFA] px-3 py-1.5 text-xs text-[#1A1A1A] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={requireCompleteRows}
                onChange={(e) => setRequireCompleteRows(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#C0143C] cursor-pointer"
              />
              <span>
                Only full rows (all columns present)
              </span>
            </label>
          </div>
        </form>

        {/* Quick Examples when idle */}
        {!loading && !hasDataset && !error && (
          <div className="mt-5 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[#6B6B6B]">Try sample:</span>
            {SAMPLE_PROMPTS.map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => void startStreamingPipeline(sample)}
                className="rounded-full border border-[#FBBDD8] bg-[#FEF6F9] px-3.5 py-1.5 font-medium text-[#8B0E2B] transition hover:bg-[#FDF0F5] cursor-pointer"
              >
                {sample}
              </button>
            ))}
          </div>
        )}

        {/* Live Animated Agent Stepper + Live Row Counter */}
        {(loading || stoppedEarly || finalMeta) && (
          <div className="animate-fade-up mt-6 rounded-2xl border border-[#FBBDD8] bg-white p-5 shadow-[0_6px_28px_rgba(192,20,60,0.08)]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {loading && (
                  <span className="h-3 w-3 rounded-full bg-[#C0143C] animate-ping" />
                )}
                <p className="text-sm font-semibold text-[#1A1A1A]">
                  {statusMessage || "Working..."}
                </p>
              </div>

              <div className="flex items-center gap-2.5 text-xs">
                <span className="rounded-full border border-[#FBBDD8] bg-[#FDF0F5] px-3 py-1 font-bold text-[#C0143C]">
                  {rows.length} / {targetRowsCount} unique rows found
                </span>
                {loading && (
                  <span className="rounded-full bg-[#FAFAFA] border border-[#D0D0D0] px-2.5 py-1 text-[#6B6B6B]">
                    Wave {currentWave}
                  </span>
                )}
              </div>
            </div>

            {loading && (
              <div className="relative mt-3.5 h-1.5 w-full overflow-hidden rounded-full bg-[#FDF0F5]">
                <div className="animate-shimmer absolute inset-y-0 w-1/2 rounded-full bg-gradient-to-r from-[#C0143C] to-[#F472B6]" />
              </div>
            )}

            <div className="mt-4 grid gap-2 sm:grid-cols-5">
              {AGENT_STAGES.map((stage, idx) => {
                const isDone =
                  !loading && !stoppedEarly
                    ? true
                    : idx < activeStageIndex;
                const isActive = loading && idx === activeStageIndex;
                return (
                  <div
                    key={stage.key}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                      isActive
                        ? "border-[#C0143C] bg-[#FEF6F9] font-semibold text-[#C0143C]"
                        : isDone
                          ? "border-emerald-200 bg-emerald-50/60 text-emerald-800"
                          : "border-[#E5E5E5] bg-[#FAFAFA] text-[#8A8A8A]"
                    }`}
                  >
                    {isDone ? (
                      <span>✓</span>
                    ) : isActive ? (
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#FBBDD8] border-t-[#C0143C]" />
                    ) : (
                      <span>○</span>
                    )}
                    <span>{stage.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Error */}
        {error && (
          <div className="animate-fade-up mt-6 rounded-xl border border-[#C0143C]/40 bg-[#FDF0F5] px-4 py-3 text-sm text-[#8B0E2B]">
            {error}
          </div>
        )}

        {/* Dataset Table + Filters + Human Review + Exports */}
        {hasDataset && (
          <div className="animate-fade-up mt-6 space-y-5">
            {/* Dataset Summary & Export Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#D0D0D0] bg-white px-5 py-4">
              <div>
                <h1
                  className="text-xl font-bold text-[#1A1A1A]"
                  style={{ fontFamily: "var(--font-playfair), serif" }}
                >
                  {datasetTitle || "Extracted Dataset"}
                </h1>
                <p className="mt-0.5 text-xs text-[#6B6B6B]">
                  Showing <strong>{filteredRows.length}</strong> of {rows.length} unique rows (target{" "}
                  {targetRowsCount}) · {evidence.length} sources
                  {finalMeta?.cached ? " · cached" : ""}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={filteredRows.length === 0}
                  onClick={() =>
                    exportAsCsv(datasetTitle || "datrix-dataset", visibleColumns, filteredRows)
                  }
                  className="h-9 rounded-lg border border-[#D0D0D0] bg-white px-3.5 text-xs font-semibold text-[#1A1A1A] transition hover:border-[#C0143C] hover:text-[#C0143C] disabled:opacity-40 cursor-pointer"
                >
                  Export CSV
                </button>
                <button
                  type="button"
                  disabled={filteredRows.length === 0}
                  onClick={() =>
                    exportAsExcel(datasetTitle || "datrix-dataset", visibleColumns, filteredRows)
                  }
                  className="h-9 rounded-lg border border-[#D0D0D0] bg-white px-3.5 text-xs font-semibold text-[#1A1A1A] transition hover:border-[#C0143C] hover:text-[#C0143C] disabled:opacity-40 cursor-pointer"
                >
                  Export Excel (.xlsx)
                </button>
                <button
                  type="button"
                  disabled={filteredRows.length === 0}
                  onClick={() =>
                    exportAsJson(datasetTitle || "datrix-dataset", visibleColumns, filteredRows)
                  }
                  className="h-9 rounded-lg bg-[#C0143C] px-3.5 text-xs font-semibold text-white transition hover:bg-[#8B0E2B] disabled:opacity-40 cursor-pointer"
                >
                  Export JSON
                </button>
              </div>
            </div>

            {/* Interactive Filters Toolbar */}
            <div className="rounded-2xl border border-[#D0D0D0] bg-white p-4 text-xs">
              <div className="grid gap-3 md:grid-cols-3">
                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-wider text-[#6B6B6B]">
                    Row Completeness
                  </label>
                  <select
                    value={completenessFilter}
                    onChange={(e) =>
                      setCompletenessFilter(e.target.value as "all" | "complete" | "review")
                    }
                    className="mt-1 h-9 w-full rounded-lg border border-[#D0D0D0] bg-[#FAFAFA] px-2.5 text-xs text-[#1A1A1A] outline-none focus:border-[#C0143C]"
                  >
                    <option value="all">All rows ({rows.length})</option>
                    <option value="complete">Complete rows only (all columns present)</option>
                    <option value="review">Rows needing review</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-wider text-[#6B6B6B]">
                    Confidence Filter
                  </label>
                  <select
                    value={confidenceFilter}
                    onChange={(e) =>
                      setConfidenceFilter(
                        e.target.value as "all" | "high" | "medium" | "low"
                      )
                    }
                    className="mt-1 h-9 w-full rounded-lg border border-[#D0D0D0] bg-[#FAFAFA] px-2.5 text-xs text-[#1A1A1A] outline-none focus:border-[#C0143C]"
                  >
                    <option value="all">Any confidence</option>
                    <option value="high">High confidence (≥ 80%)</option>
                    <option value="medium">Medium confidence (50–79%)</option>
                    <option value="low">Low confidence (&lt; 50%)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-wider text-[#6B6B6B]">
                    Search Within Results
                  </label>
                  <input
                    type="text"
                    value={textFilter}
                    onChange={(e) => setTextFilter(e.target.value)}
                    placeholder="Filter by keyword, city, phone..."
                    className="mt-1 h-9 w-full rounded-lg border border-[#D0D0D0] bg-[#FAFAFA] px-3 text-xs text-[#1A1A1A] outline-none focus:border-[#C0143C] focus:bg-white"
                  />
                </div>
              </div>

              {/* Column Toggle Filter */}
              <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[#EEEEEE] pt-3">
                <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-[#6B6B6B]">
                  Columns:
                </span>
                {columns.map((col) => {
                  const visible = !hiddenColumnKeys.includes(col.key);
                  return (
                    <button
                      key={col.key}
                      type="button"
                      onClick={() => toggleColumnVisibility(col.key)}
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition cursor-pointer ${
                        visible
                          ? "border-[#C0143C] bg-[#FDF0F5] text-[#C0143C]"
                          : "border-[#D0D0D0] bg-white text-[#8A8A8A] line-through"
                      }`}
                    >
                      {col.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Data Table + Human Review Inspector */}
            <div className="grid gap-5 lg:grid-cols-12 lg:items-start">
              <div className="lg:col-span-8 overflow-hidden rounded-2xl border border-[#D0D0D0] bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#D0D0D0] bg-[#FAFAFA] text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B]">
                        <th className="px-3 py-3 text-center">#</th>
                        {visibleColumns.map((col) => (
                          <th key={col.key} className="px-4 py-3 whitespace-nowrap">
                            {col.label}
                          </th>
                        ))}
                        <th className="px-4 py-3 whitespace-nowrap text-right">Score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0F0F0]">
                      {filteredRows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={visibleColumns.length + 2}
                            className="px-4 py-10 text-center text-sm text-[#6B6B6B]"
                          >
                            {rows.length === 0
                              ? "No verified rows matched in the collected sources."
                              : "No rows match your current filters — try clearing filters above."}
                          </td>
                        </tr>
                      ) : (
                        filteredRows.map((row, idx) => (
                          <tr key={row.id} className="hover:bg-[#FEF6F9]/50">
                            <td className="px-3 py-3 text-center text-[11px] font-medium text-[#8A8A8A]">
                              {idx + 1}
                            </td>
                            {visibleColumns.map((col) => {
                              const cell = row.cells[col.key];
                              const isSelected =
                                selectedTarget?.rowId === row.id &&
                                selectedTarget?.colKey === col.key;
                              if (!cell) return <td key={col.key} className="px-4 py-3">—</td>;
                              return (
                                <td key={col.key} className="px-3 py-2.5 align-top">
                                  <div
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => {
                                      setSelectedTarget({ rowId: row.id, colKey: col.key });
                                      setEditDraft(cell.value ?? "");
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" || e.key === " ") {
                                        e.preventDefault();
                                        setSelectedTarget({ rowId: row.id, colKey: col.key });
                                        setEditDraft(cell.value ?? "");
                                      }
                                    }}
                                    className={`w-full rounded-lg border p-2 text-left transition cursor-pointer ${
                                      isSelected
                                        ? "border-[#C0143C] bg-[#FDF0F5]"
                                        : "border-transparent hover:border-[#FBBDD8] hover:bg-white"
                                    }`}
                                  >
                                    <div className="font-medium text-[#1A1A1A] line-clamp-2">
                                      {renderCellValue(cell.value)}
                                    </div>
                                    <span
                                      className={`mt-1 inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium ${cellToneClasses(
                                        cell
                                      )}`}
                                    >
                                      {cellLabel(cell)}
                                    </span>
                                  </div>
                                </td>
                              );
                            })}
                            <td className="px-4 py-3 text-right align-top font-bold text-[#1A1A1A]">
                              {row.rowConfidence}%
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Human Review Inspector */}
              <aside className="lg:col-span-4 rounded-2xl border border-[#D0D0D0] bg-white p-5">
                <div className="flex items-center justify-between border-b border-[#EEEEEE] pb-3">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#C0143C]">
                    Cell Verification
                  </span>
                  <span className="text-[11px] text-[#6B6B6B]">Click any cell</span>
                </div>

                {activeRow && activeCol && activeCell ? (
                  <div className="mt-4 space-y-3.5 text-xs">
                    <div>
                      <p className="text-[#6B6B6B]">
                        <strong className="text-[#1A1A1A]">{activeRow.entityName}</strong> ·{" "}
                        {activeCol.label}
                      </p>
                      <span
                        className={`mt-1.5 inline-block rounded border px-2 py-0.5 text-[11px] font-medium ${cellToneClasses(
                          activeCell
                        )}`}
                      >
                        {cellLabel(activeCell)}
                      </span>
                    </div>

                    <div className="rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] p-3">
                      <p className="text-[#525252]">{activeCell.reason}</p>
                      {activeCell.evidenceQuote && (
                        <blockquote className="mt-2 border-l-2 border-[#C0143C] pl-2.5 italic text-[#262626]">
                          “{activeCell.evidenceQuote}”
                        </blockquote>
                      )}
                      {activeCell.sourceUrl && (
                        <a
                          href={activeCell.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-2 inline-block font-medium text-[#C0143C] underline underline-offset-2"
                        >
                          Inspect source ↗
                        </a>
                      )}
                    </div>

                    <div>
                      <label className="block font-semibold text-[#1A1A1A]">
                        Edit or Confirm
                      </label>
                      <input
                        type="text"
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        placeholder="Enter verified value..."
                        className="mt-1.5 h-9 w-full rounded-lg border border-[#D0D0D0] bg-white px-3 text-xs text-[#1A1A1A] outline-none focus:border-[#C0143C]"
                      />
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            updateCellReview(activeRow.id, activeCol.key, "save_edit")
                          }
                          className="rounded-lg bg-[#1A1A1A] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#333333] cursor-pointer"
                        >
                          Save &amp; Approve
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateCellReview(activeRow.id, activeCol.key, "approve")
                          }
                          disabled={!activeCell.value}
                          className="rounded-lg border border-[#D0D0D0] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#1A1A1A] hover:border-[#1A1A1A] disabled:opacity-40 cursor-pointer"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateCellReview(activeRow.id, activeCol.key, "mark_missing")
                          }
                          className="rounded-lg border border-[#F5B8C8] bg-[#FDF2F5] px-3 py-1.5 text-[11px] font-semibold text-[#9F1239] hover:bg-[#FCE7EE] cursor-pointer"
                        >
                          Mark Missing
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="mt-4 text-xs text-[#6B6B6B]">
                    Select a cell in the table to inspect its source quote, URL, or update it.
                  </p>
                )}
              </aside>
            </div>

            {/* Audit & Raw Evidence Toggle */}
            <div className="rounded-2xl border border-[#D0D0D0] bg-white px-5 py-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[#6B6B6B]">
                <span>
                  Sources used: {sourcesUsed.join(", ") || "—"}
                  {finalMeta ? ` · Planner: ${finalMeta.llmPlanner} · Verifier: ${finalMeta.llmVerifier}` : ""}
                </span>
                <button
                  type="button"
                  onClick={() => setShowAuditDetails((prev) => !prev)}
                  className="font-semibold text-[#C0143C] hover:underline cursor-pointer"
                >
                  {showAuditDetails ? "Hide sources & logs" : "View sources & logs"}
                </button>
              </div>

              {showAuditDetails && (
                <div className="mt-3 space-y-3 border-t border-[#EEEEEE] pt-3">
                  {agentLogs.length > 0 && (
                    <div className="grid gap-2 sm:grid-cols-5">
                      {agentLogs.map((log) => (
                        <div key={log.agent} className="rounded-xl bg-[#FAFAFA] p-3">
                          <p className="font-semibold text-[#1A1A1A]">{log.agent}</p>
                          <p className="mt-1 text-[11px] text-[#6B6B6B]">{log.summary}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="grid gap-2 sm:grid-cols-2">
                    {evidence.map((ev) => (
                      <div key={ev.id} className="rounded-xl border border-[#EEEEEE] p-3">
                        <a
                          href={ev.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-[#C0143C] hover:underline"
                        >
                          [{ev.sourceType}] {ev.title}
                        </a>
                        <p className="mt-1 line-clamp-2 text-[11px] text-[#6B6B6B]">{ev.snippet}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
