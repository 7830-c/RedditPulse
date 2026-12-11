import type { QueryPlan, RedditComment, RedditThread, TimeRange } from "./types";

const TAVILY_ENDPOINT = "https://api.tavily.com/search";
const ARCTIC_SHIFT_BASE = "https://arctic-shift.photon-reddit.com/api";
const PULLPUSH_BASE = "https://api.pullpush.io/reddit/search";
const USER_AGENT = "RedditPulse/1.0 (+https://github.com/reddit-pulse)";

interface RawRedditPost {
  id?: string;
  title?: string;
  subreddit?: string;
  permalink?: string;
  url?: string;
  author?: string;
  score?: number;
  num_comments?: number;
  created_utc?: number;
  selftext?: string;
}

interface RawRedditComment {
  id?: string;
  author?: string;
  body?: string;
  score?: number;
  created_utc?: number;
}

interface TavilyResultItem {
  title?: string;
  url?: string;
  content?: string;
  score?: number;
}

function timeRangeToUnixAfter(range: TimeRange): number {
  const nowSec = Math.floor(Date.now() / 1000);
  switch (range) {
    case "day":
      return nowSec - 86_400;
    case "week":
      return nowSec - 7 * 86_400;
    case "month":
      return nowSec - 30 * 86_400;
    case "year":
      return nowSec - 365 * 86_400;
    case "all":
      // Bound archival scans to ~5 years by default to avoid Arctic Shift full-table timeouts
      return nowSec - 5 * 365 * 86_400;
  }
}

function extractRedditPostMeta(rawUrl: string): { id: string; subreddit: string } | null {
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.hostname.endsWith("reddit.com")) return null;
    const match = parsed.pathname.match(/\/r\/([^/]+)\/comments\/([a-z0-9]+)/i);
    if (!match) return null;
    return { subreddit: match[1], id: match[2].toLowerCase() };
  } catch {
    return null;
  }
}

function normalizeRedditUrl(post: RawRedditPost, fallbackId?: string, fallbackSub?: string): string {
  if (post.permalink && post.permalink.startsWith("/")) {
    return `https://www.reddit.com${post.permalink}`;
  }
  const id = post.id ?? fallbackId;
  const sub = post.subreddit ?? fallbackSub;
  if (id && sub) {
    return `https://www.reddit.com/r/${sub}/comments/${id}/`;
  }
  return post.url || "https://www.reddit.com";
}

function cleanText(text: string | undefined): string {
  if (!text) return "";
  const trimmed = text.trim();
  if (trimmed === "[deleted]" || trimmed === "[removed]") return "";
  return trimmed;
}

/**
 * Searches Reddit threads via Tavily's web search API using `site:reddit.com`.
 */
async function searchViaTavily(
  plan: QueryPlan,
  explicitSubreddit?: string
): Promise<{
  items: Array<{ id: string; subreddit: string; title: string; url: string; snippet: string }>;
  warning?: string;
}> {
  const apiKey = process.env.TAVILY_API_KEY?.trim();
  if (!apiKey) {
    return { items: [], warning: "TAVILY_API_KEY not set — using Arctic Shift + PullPush directly." };
  }

  const baseQuery = plan.searchQueries[0] || "discussion";
  const subFilter = explicitSubreddit
    ? `site:reddit.com/r/${explicitSubreddit.replace(/^r\//i, "")}`
    : "site:reddit.com";

  const tavilyTimeRange =
    plan.timeRange === "all" ? undefined : plan.timeRange;

  try {
    const res = await fetch(TAVILY_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        query: `${subFilter} ${baseQuery}`,
        search_depth: "basic",
        max_results: 10,
        include_answer: false,
        include_raw_content: false,
        ...(tavilyTimeRange ? { time_range: tavilyTimeRange } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const errText = await res.text();
      return {
        items: [],
        warning: `Tavily returned HTTP ${res.status} (${errText.slice(0, 120)}); falling back to archive search.`,
      };
    }

    const data = (await res.json()) as { results?: TavilyResultItem[] };
    const seen = new Set<string>();
    const items: Array<{ id: string; subreddit: string; title: string; url: string; snippet: string }> = [];

    for (const r of data.results ?? []) {
      if (!r.url) continue;
      const meta = extractRedditPostMeta(r.url);
      if (!meta || seen.has(meta.id)) continue;
      seen.add(meta.id);
      items.push({
        id: meta.id,
        subreddit: meta.subreddit,
        title: (r.title ?? `r/${meta.subreddit} thread`).replace(/\s*:\s*r\/\w+\s*$/i, "").trim(),
        url: r.url,
        snippet: (r.content ?? "").trim(),
      });
    }

    return { items };
  } catch (err) {
    return {
      items: [],
      warning: `Tavily request failed (${err instanceof Error ? err.message : String(err)}); using archive fallback.`,
    };
  }
}

/**
 * Batch-fetches post metadata from Arctic Shift for known Reddit post IDs.
 */
async function fetchArcticPostsByIds(ids: string[]): Promise<Map<string, RawRedditPost>> {
  const map = new Map<string, RawRedditPost>();
  if (ids.length === 0) return map;

  try {
    const url = `${ARCTIC_SHIFT_BASE}/posts/ids?ids=${encodeURIComponent(ids.join(","))}`;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return map;
    const json = (await res.json()) as { data?: RawRedditPost[] | null };
    for (const post of json.data ?? []) {
      if (post.id) {
        map.set(post.id.toLowerCase(), post);
      }
    }
  } catch {
    // Non-fatal: caller falls back to Tavily snippets
  }
  return map;
}

/**
 * Fetches comments for a post from Arctic Shift, falling back to PullPush if empty or timed out.
 */
async function fetchCommentsForPost(postId: string): Promise<RedditComment[]> {
  const cleanId = postId.replace(/^t3_/i, "").toLowerCase();

  // 1. Try Arctic Shift
  try {
    const url = `${ARCTIC_SHIFT_BASE}/comments/search?link_id=t3_${encodeURIComponent(cleanId)}&limit=20`;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(5_000),
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: RawRedditComment[] | null };
      const parsed = normalizeComments(json.data ?? []);
      if (parsed.length > 0) return parsed;
    }
  } catch {
    // Fall through to PullPush
  }

  // 2. Fallback to PullPush
  try {
    const url = `${PULLPUSH_BASE}/comment/?link_id=${encodeURIComponent(cleanId)}&size=20`;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(5_000),
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: RawRedditComment[] | null };
      return normalizeComments(json.data ?? []);
    }
  } catch {
    // Non-fatal
  }

  return [];
}

function normalizeComments(rawComments: RawRedditComment[]): RedditComment[] {
  return rawComments
    .map((c) => ({
      id: c.id ?? "",
      author: c.author ?? "redditor",
      body: cleanText(c.body),
      score: typeof c.score === "number" ? c.score : 1,
      createdUtc: typeof c.created_utc === "number" ? c.created_utc : 0,
    }))
    .filter(
      (c) =>
        c.body.length > 15 &&
        c.author.toLowerCase() !== "automoderator" &&
        !c.body.toLowerCase().includes("i am a bot")
    )
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);
}

/**
 * Searches Reddit posts directly via Arctic Shift (scoped by subreddit + keyword),
 * automatically failing over to PullPush if Arctic Shift times out or returns nothing.
 */
async function searchArchiveSubreddit(
  subreddit: string,
  query: string,
  timeRange: TimeRange
): Promise<{ posts: RawRedditPost[]; source: "arctic-shift" | "pullpush"; warning?: string }> {
  const after = timeRangeToUnixAfter(timeRange);

  // 1. Try Arctic Shift
  try {
    const params = new URLSearchParams({
      subreddit,
      query,
      after: String(after),
      limit: "8",
    });
    const res = await fetch(`${ARCTIC_SHIFT_BASE}/posts/search?${params.toString()}`, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(12_000),
    });

    if (res.ok) {
      const json = (await res.json()) as { data?: RawRedditPost[] | null; error?: string | null };
      if (Array.isArray(json.data) && json.data.length > 0) {
        return { posts: json.data, source: "arctic-shift" };
      }
    }
  } catch {
    // Fall through to PullPush
  }

  // 2. Fallback to PullPush
  try {
    const params = new URLSearchParams({
      subreddit,
      q: query,
      after: String(after),
      size: "8",
    });
    const res = await fetch(`${PULLPUSH_BASE}/submission/?${params.toString()}`, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(12_000),
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: RawRedditPost[] | null };
      if (Array.isArray(json.data) && json.data.length > 0) {
        return { posts: json.data, source: "pullpush" };
      }
    }
  } catch (err) {
    return {
      posts: [],
      source: "pullpush",
      warning: `Archive search failed for r/${subreddit}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  return { posts: [], source: "arctic-shift" };
}

/**
 * Hybrid Reddit fetcher combining Tavily discovery (`site:reddit.com`) with
 * Arctic Shift / PullPush post & comment enrichment and fallback search.
 */
export async function fetchRedditDiscussions(
  plan: QueryPlan,
  explicitSubreddit?: string
): Promise<{ threads: RedditThread[]; dataSources: string[]; warnings: string[] }> {
  const warnings: string[] = [];
  const dataSources = new Set<string>();
  const threadMap = new Map<string, RedditThread>();

  // Step 1: Try Tavily discovery first
  const tavilyResult = await searchViaTavily(plan, explicitSubreddit);
  if (tavilyResult.warning) warnings.push(tavilyResult.warning);

  if (tavilyResult.items.length > 0) {
    dataSources.add("Tavily Search");
    const ids = tavilyResult.items.map((item) => item.id);
    const arcticById = await fetchArcticPostsByIds(ids);
    if (arcticById.size > 0) {
      dataSources.add("Arctic Shift");
    }

    for (const item of tavilyResult.items) {
      const archived = arcticById.get(item.id);
      threadMap.set(item.id, {
        id: item.id,
        title: archived?.title || item.title,
        subreddit: archived?.subreddit || item.subreddit,
        url: archived ? normalizeRedditUrl(archived, item.id, item.subreddit) : item.url,
        author: archived?.author || "redditor",
        score: typeof archived?.score === "number" ? archived.score : 0,
        numComments: typeof archived?.num_comments === "number" ? archived.num_comments : 0,
        createdUtc: typeof archived?.created_utc === "number" ? archived.created_utc : 0,
        selftext: cleanText(archived?.selftext),
        snippet: item.snippet,
        source: archived ? "tavily+arctic-shift" : "tavily",
        topComments: [],
      });
    }
  }

  // Step 2: Run archive search if Tavily returned fewer than 4 threads (or is unconfigured)
  if (threadMap.size < 4) {
    const targetSubreddits = explicitSubreddit
      ? [explicitSubreddit.replace(/^r\//i, "").trim()]
      : plan.subreddits.slice(0, 3);
    const queryTerm = plan.searchQueries[0] || "";

    const archiveResults = await Promise.all(
      targetSubreddits.map((sub) => searchArchiveSubreddit(sub, queryTerm, plan.timeRange))
    );

    for (const result of archiveResults) {
      if (result.warning) warnings.push(result.warning);
      if (result.posts.length > 0) {
        dataSources.add(result.source === "arctic-shift" ? "Arctic Shift" : "PullPush");
      }
      for (const post of result.posts) {
        const id = post.id?.toLowerCase();
        if (!id || threadMap.has(id)) continue;
        const body = cleanText(post.selftext);
        threadMap.set(id, {
          id,
          title: post.title || `r/${post.subreddit || "reddit"} post`,
          subreddit: post.subreddit || "reddit",
          url: normalizeRedditUrl(post),
          author: post.author || "redditor",
          score: typeof post.score === "number" ? post.score : 1,
          numComments: typeof post.num_comments === "number" ? post.num_comments : 0,
          createdUtc: typeof post.created_utc === "number" ? post.created_utc : 0,
          selftext: body,
          snippet: body.slice(0, 280),
          source: result.source,
          topComments: [],
        });
      }
    }
  }

  // Rank threads: prefer ones with content/comments/higher score
  const rankedThreads = Array.from(threadMap.values())
    .sort((a, b) => {
      const aScore = a.score + a.numComments * 2 + (a.source === "tavily+arctic-shift" ? 50 : 0);
      const bScore = b.score + b.numComments * 2 + (b.source === "tavily+arctic-shift" ? 50 : 0);
      return bScore - aScore;
    })
    .slice(0, 8);

  // Step 3: Enrich top 5 threads with top comments concurrently
  const commentTargets = rankedThreads.slice(0, 5);
  const fetchedComments = await Promise.all(commentTargets.map((t) => fetchCommentsForPost(t.id)));

  let anyComments = false;
  fetchedComments.forEach((comments, idx) => {
    if (comments.length > 0) {
      commentTargets[idx].topComments = comments;
      anyComments = true;
    }
  });
  if (anyComments) {
    dataSources.add("Archive Comments");
  }

  return {
    threads: rankedThreads,
    dataSources: Array.from(dataSources),
    warnings,
  };
}
