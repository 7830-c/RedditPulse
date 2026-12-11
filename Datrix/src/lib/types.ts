export type CollectorSource =
  | "web"
  | "google_maps"
  | "github"
  | "hackernews"
  | "wikipedia"
  | "reddit"
  | "devto"
  | "arxiv"
  | "openlibrary"
  | "npm"
  | "stackexchange"
  | "osm_places";

export type CellStatus = "verified" | "partial" | "flagged" | "missing" | "human_approved";

export interface ColumnSchema {
  key: string;
  label: string;
  description: string;
}

export interface QueryAgentPlan {
  datasetTitle: string;
  columns: ColumnSchema[];
  searchQueries: string[];
  sources: CollectorSource[];
  reasoning: string;
}

export interface EvidenceItem {
  id: string;
  sourceType: CollectorSource;
  title: string;
  url: string;
  snippet: string;
}

export interface VerifiedCell {
  value: string | null;
  confidence: number; // 0-100
  status: CellStatus;
  sourceUrl: string | null;
  evidenceQuote: string | null;
  needsReview: boolean;
  reason: string;
}

export interface VerifiedRow {
  id: string;
  entityName: string;
  cells: Record<string, VerifiedCell>;
  rowConfidence: number;
  needsReview: boolean;
}

export interface AgentLogEntry {
  agent: "Query Agent" | "Collector Agents" | "Verifier Agent" | "Human-in-the-Loop" | "Output Agent";
  status: "done" | "warn";
  durationMs: number;
  summary: string;
}

export interface DatrixPipelineResponse {
  query: string;
  datasetTitle: string;
  plan: QueryAgentPlan;
  columns: ColumnSchema[];
  rows: VerifiedRow[];
  evidence: EvidenceItem[];
  agentLogs: AgentLogEntry[];
  meta: {
    cached: boolean;
    targetRows: number;
    actualRows: number;
    llmPlanner: string;
    llmVerifier: string;
    durationMs: number;
    verifiedCells: number;
    flaggedCells: number;
    missingCells: number;
    warnings: string[];
  };
}

export interface DatrixPipelineRequest {
  query: string;
  columns?: string[];
  sources?: CollectorSource[];
  maxRows?: number;
  requireCompleteRows?: boolean;
  preferredModel?: string;
}
