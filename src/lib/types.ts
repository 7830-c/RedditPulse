export type TimeRange = "day" | "week" | "month" | "year" | "all";

export type QueryIntent =
  | "current_events"
  | "recommendations"
  | "opinions"
  | "historical"
  | "troubleshooting";

export interface QueryPlan {
  searchQueries: string[];
  subreddits: string[];
  timeRange: TimeRange;
  intent: QueryIntent;
  reasoning: string;
}

export interface RedditComment {
  id: string;
  author: string;
  body: string;
  score: number;
  createdUtc: number;
}

export type ThreadSource =
  | "tavily+arctic-shift"
  | "tavily"
  | "arctic-shift"
  | "pullpush";

export interface RedditThread {
  id: string;
  title: string;
  subreddit: string;
  url: string;
  author: string;
  score: number;
  numComments: number;
  createdUtc: number;
  selftext: string;
  snippet: string;
  source: ThreadSource;
  topComments: RedditComment[];
}

export interface SearchMeta {
  cached: boolean;
  llmPlanner: string;
  llmSummarizer: string;
  dataSources: string[];
  durationMs: number;
  warnings: string[];
}

export interface RedditPulseResponse {
  query: string;
  answer: string;
  plan: QueryPlan;
  threads: RedditThread[];
  meta: SearchMeta;
}

export interface SearchRequestPayload {
  query: string;
  subreddit?: string;
  timeRange?: TimeRange | "auto";
  preferredModel?: string;
}
