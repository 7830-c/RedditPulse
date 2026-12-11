import { findModelOption } from "./models";
import type { QueryIntent, QueryPlan, RedditThread, TimeRange } from "./types";

const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

const DEFAULT_GROQ_PLANNER_MODELS = [
  process.env.GROQ_PLANNER_MODEL,
  "llama-3.1-8b-instant",
  "llama-3.3-70b-versatile",
  "openai/gpt-oss-20b",
].filter((m): m is string => Boolean(m));

const DEFAULT_GROQ_SUMMARY_MODELS = [
  process.env.GROQ_SUMMARY_MODEL,
  "llama-3.3-70b-versatile",
  "openai/gpt-oss-120b",
  "llama-3.1-8b-instant",
].filter((m): m is string => Boolean(m));

const DEFAULT_GEMINI_MODELS = [
  process.env.GEMINI_MODEL,
  "gemini-2.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-4-hydrogen",
].filter((m): m is string => Boolean(m));

interface CompletionResult {
  text: string;
  providerLabel: string;
}

/**
 * Calls Groq's OpenAI-compatible chat completions endpoint, trying fallback
 * production models if a specific model ID is deprecated or rate-limited.
 */
async function callGroq(
  prompt: string,
  systemPrompt: string,
  models: string[],
  options: { jsonMode?: boolean; temperature?: number; maxTokens?: number } = {}
): Promise<CompletionResult> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GROQ_API_KEY is not configured.");
  }

  let lastError = "Unknown Groq error";
  for (const model of models) {
    for (const useJsonFormat of options.jsonMode ? [true, false] : [false]) {
      try {
        const res = await fetch(GROQ_ENDPOINT, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: prompt },
            ],
            temperature: options.temperature ?? 0.3,
            max_tokens: options.maxTokens ?? 1800,
            ...(useJsonFormat ? { response_format: { type: "json_object" } } : {}),
          }),
          signal: AbortSignal.timeout(15_000),
        });

        if (!res.ok) {
          const body = await res.text();
          lastError = `Groq (${model}) HTTP ${res.status}: ${body.slice(0, 220)}`;
          // If json_object mode fails validation (HTTP 400), retry same model without response_format
          if (useJsonFormat && res.status === 400) {
            continue;
          }
          if (res.status === 404 || res.status === 400 || res.status === 429) {
            break;
          }
          throw new Error(lastError);
        }

        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (!text) {
          lastError = `Groq (${model}) returned an empty response.`;
          break;
        }
        return { text, providerLabel: `Groq · ${model}` };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        break;
      }
    }
  }

  throw new Error(lastError);
}

/**
 * Calls Google Gemini's generateContent REST API, iterating through free-tier
 * candidate models if one is unavailable or hits a quota limit.
 */
async function callGemini(
  prompt: string,
  systemPrompt: string,
  models: string[],
  options: { jsonMode?: boolean; temperature?: number; maxTokens?: number } = {}
): Promise<CompletionResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }

  let lastError = "Unknown Gemini error";
  for (const model of models) {
    try {
      const url = `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: options.temperature ?? 0.3,
            maxOutputTokens: options.maxTokens ?? 2200,
            ...(options.jsonMode ? { responseMimeType: "application/json" } : {}),
          },
        }),
        signal: AbortSignal.timeout(25_000),
      });

      if (!res.ok) {
        const body = await res.text();
        lastError = `Gemini (${model}) HTTP ${res.status}: ${body.slice(0, 220)}`;
        if (res.status === 404 || res.status === 400 || res.status === 429) {
          continue;
        }
        throw new Error(lastError);
      }

      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? "")
        .join("")
        .trim();
      if (!text) {
        lastError = `Gemini (${model}) returned an empty response.`;
        continue;
      }
      return { text, providerLabel: `Gemini · ${model}` };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  throw new Error(lastError);
}

/**
 * Resolves a requested model ID (or "auto") into ordered providers and prioritized model lists.
 */
function resolveModelRouting(
  preferredModel: string | undefined,
  defaultOrder: Array<"groq" | "gemini">,
  defaultGroqModels: string[]
): {
  order: Array<"groq" | "gemini">;
  groqModels: string[];
  geminiModels: string[];
} {
  const match = findModelOption(preferredModel);
  if (!match) {
    return {
      order: defaultOrder,
      groqModels: defaultGroqModels,
      geminiModels: DEFAULT_GEMINI_MODELS,
    };
  }

  if (match.provider === "groq") {
    return {
      order: ["groq", "gemini"],
      groqModels: [match.id, ...defaultGroqModels.filter((m) => m !== match.id)],
      geminiModels: DEFAULT_GEMINI_MODELS,
    };
  }

  return {
    order: ["gemini", "groq"],
    groqModels: defaultGroqModels,
    geminiModels: [match.id, ...DEFAULT_GEMINI_MODELS.filter((m) => m !== match.id)],
  };
}

/**
 * Executes an LLM completion trying providers in priority order and falling back
 * automatically if the primary key is missing or rate-limited.
 */
async function runWithFallback(
  order: Array<"groq" | "gemini">,
  prompt: string,
  systemPrompt: string,
  options: {
    jsonMode?: boolean;
    temperature?: number;
    maxTokens?: number;
    groqModels?: string[];
    geminiModels?: string[];
  } = {}
): Promise<CompletionResult & { warnings: string[] }> {
  const warnings: string[] = [];
  const errors: string[] = [];

  for (const provider of order) {
    try {
      if (provider === "groq") {
        const res = await callGroq(
          prompt,
          systemPrompt,
          options.groqModels ?? DEFAULT_GROQ_SUMMARY_MODELS,
          options
        );
        return { ...res, warnings };
      } else {
        const res = await callGemini(
          prompt,
          systemPrompt,
          options.geminiModels ?? DEFAULT_GEMINI_MODELS,
          options
        );
        return { ...res, warnings };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(msg);
      warnings.push(`${provider} unavailable (${msg.slice(0, 100)}); trying fallback.`);
    }
  }

  throw new Error(`All configured LLM providers failed: ${errors.join(" | ")}`);
}

function sanitizeJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
    return null;
  }
}

const VALID_TIME_RANGES = new Set<TimeRange>(["day", "week", "month", "year", "all"]);
const VALID_INTENTS = new Set<QueryIntent>([
  "current_events",
  "recommendations",
  "opinions",
  "historical",
  "troubleshooting",
]);

/**
 * Converts a natural-language user question into structured Reddit search queries,
 * candidate subreddits, and a time window using Groq first (with Gemini fallback).
 */
export async function planRedditSearch(
  userQuery: string,
  overrides: { subreddit?: string; timeRange?: TimeRange | "auto"; preferredModel?: string } = {}
): Promise<{ plan: QueryPlan; providerLabel: string; warnings: string[] }> {
  const today = new Date().toISOString().slice(0, 10);
  const systemPrompt = `You are a Reddit search strategist. Today's date is ${today}.
Convert the user's plain-English question into a JSON search plan for finding the best Reddit threads and comments.
Return ONLY valid JSON with this exact schema:
{
  "searchQueries": ["2 to 3 concise keyword search phrases suitable for searching Reddit posts"],
  "subreddits": ["2 to 4 relevant subreddit names WITHOUT r/ prefix, e.g. SuggestALaptop, apple"],
  "timeRange": "day" | "week" | "month" | "year" | "all",
  "intent": "current_events" | "recommendations" | "opinions" | "historical" | "troubleshooting",
  "reasoning": "One short sentence explaining why you chose these queries and subreddits"
}
Rules:
- Keep searchQueries free of "site:reddit.com" or boolean syntax; just clean topical keywords.
- For "what is going on right now / latest / currently", prefer "day" or "week".
- For "old discussions / history / classic advice / years ago", prefer "year" or "all".
- Always include at least 2 realistic, active subreddits.`;

  const userPrompt = `User question: "${userQuery}"${
    overrides.subreddit ? `\nUser explicitly requested subreddit: r/${overrides.subreddit.replace(/^r\//i, "")}` : ""
  }${overrides.timeRange && overrides.timeRange !== "auto" ? `\nUser requested timeRange: ${overrides.timeRange}` : ""}`;

  const routing = resolveModelRouting(
    overrides.preferredModel,
    ["groq", "gemini"],
    DEFAULT_GROQ_PLANNER_MODELS
  );

  try {
    const result = await runWithFallback(routing.order, userPrompt, systemPrompt, {
      jsonMode: true,
      temperature: 0.2,
      maxTokens: 500,
      groqModels: routing.groqModels,
      geminiModels: routing.geminiModels,
    });

    const parsed = sanitizeJsonObject(result.text);
    const cleanOverrideSub = overrides.subreddit?.replace(/^r\//i, "").trim();

    const searchQueries = Array.isArray(parsed?.searchQueries)
      ? parsed.searchQueries
          .map((q) => String(q).trim())
          .filter(Boolean)
          .slice(0, 3)
      : [userQuery];

    let subreddits = Array.isArray(parsed?.subreddits)
      ? parsed.subreddits
          .map((s) => String(s).replace(/^r\//i, "").replace(/[^a-zA-Z0-9_]/g, "").trim())
          .filter(Boolean)
          .slice(0, 4)
      : [];

    if (cleanOverrideSub) {
      subreddits = [cleanOverrideSub, ...subreddits.filter((s) => s.toLowerCase() !== cleanOverrideSub.toLowerCase())].slice(
        0,
        4
      );
    }

    const rawRange = String(parsed?.timeRange ?? "month") as TimeRange;
    const timeRange: TimeRange =
      overrides.timeRange && overrides.timeRange !== "auto"
        ? overrides.timeRange
        : VALID_TIME_RANGES.has(rawRange)
          ? rawRange
          : "month";

    const rawIntent = String(parsed?.intent ?? "opinions") as QueryIntent;
    const intent: QueryIntent = VALID_INTENTS.has(rawIntent) ? rawIntent : "opinions";

    return {
      plan: {
        searchQueries: searchQueries.length > 0 ? searchQueries : [userQuery],
        subreddits: subreddits.length > 0 ? subreddits : ["AskReddit"],
        timeRange,
        intent,
        reasoning: typeof parsed?.reasoning === "string" ? parsed.reasoning : "Generated keyword search plan.",
      },
      providerLabel: result.providerLabel,
      warnings: result.warnings,
    };
  } catch (err) {
    // Graceful deterministic fallback if both LLM keys fail during planning
    const cleanSub = overrides.subreddit?.replace(/^r\//i, "").trim();
    const msg = err instanceof Error ? err.message : String(err);
    return {
      plan: {
        searchQueries: [userQuery],
        subreddits: cleanSub ? [cleanSub] : ["AskReddit"],
        timeRange: overrides.timeRange && overrides.timeRange !== "auto" ? overrides.timeRange : "month",
        intent: "opinions",
        reasoning: "Fallback keyword plan used because LLM query planner was unavailable.",
      },
      providerLabel: "Fallback (Keyword)",
      warnings: [`Query planner fallback used: ${msg}`],
    };
  }
}

function formatThreadsForPrompt(threads: RedditThread[]): string {
  return threads
    .slice(0, 10)
    .map((t, index) => {
      const date = t.createdUtc ? new Date(t.createdUtc * 1000).toISOString().slice(0, 10) : "unknown date";
      const bodyText = (t.selftext || t.snippet || "").slice(0, 900);
      const commentsText =
        t.topComments.length > 0
          ? t.topComments
              .slice(0, 6)
              .map((c) => `  - [score: ${c.score}] u/${c.author}: ${c.body.slice(0, 400).replace(/\s+/g, " ")}`)
              .join("\n")
          : "  - (No archived comments fetched; rely on post body/snippet)";

      return `[Thread ${index + 1}] r/${t.subreddit} | ${date} | score: ${t.score} | comments: ${t.numComments}
Title: ${t.title}
URL: ${t.url}
Post Content: ${bodyText || "(link/title post)"}
Top Comments:
${commentsText}`;
    })
    .join("\n\n---\n\n");
}

/**
 * Synthesizes retrieved Reddit posts and comments into a clear natural-language
 * summary with citations, using Gemini first (with Groq fallback).
 */
export async function summarizeRedditThreads(
  userQuery: string,
  plan: QueryPlan,
  threads: RedditThread[],
  preferredModel = "auto"
): Promise<{ answer: string; providerLabel: string; warnings: string[] }> {
  if (threads.length === 0) {
    return {
      answer:
        "I couldn't find enough matching Reddit discussions for that query right now. Try rephrasing with a slightly broader topic, specifying a subreddit (for example `laptops` or `AskReddit`), or switching the time range to **All time**.",
      providerLabel: "None (0 threads)",
      warnings: [],
    };
  }

  const today = new Date().toISOString().slice(0, 10);
  const systemPrompt = `You are Reddit Pulse, an honest research assistant that turns real Reddit discussions into clear, plain-English answers.
Today's date is ${today}.
Strict rules:
- Base every claim ONLY on the provided Reddit threads and comments below. NEVER guess, extrapolate, or invent facts, product specs, usernames, or opinions not explicitly stated in the retrieved threads.
- If the retrieved threads do not contain enough evidence to answer part of the question, explicitly state what is missing rather than guessing.
- Cite specific threads inline using markdown links like [r/subreddit](EXACT_URL_FROM_CONTEXT), copying the URL character-for-character from the thread's URL field.
- Write naturally and concisely using clean markdown sections:
  1. **Bottom Line** (2-3 sentence direct answer grounded in the threads)
  2. **What People Are Saying** (bullet points grouping the main themes, recommendations, or updates)
  3. **Disagreements & Caveats** (where commenters disagree, or important context like post age/sample size)`;

  const contextBlock = formatThreadsForPrompt(threads);
  const userPrompt = `User's Question: "${userQuery}"
Search Intent: ${plan.intent} (Time range: ${plan.timeRange})

Retrieved Reddit Discussions:
${contextBlock}`;

  const routing = resolveModelRouting(
    preferredModel,
    ["gemini", "groq"],
    DEFAULT_GROQ_SUMMARY_MODELS
  );

  const result = await runWithFallback(routing.order, userPrompt, systemPrompt, {
    jsonMode: false,
    temperature: 0.25,
    maxTokens: 2000,
    groqModels: routing.groqModels,
    geminiModels: routing.geminiModels,
  });

  return {
    answer: repairCitedRedditUrls(result.text, threads),
    providerLabel: result.providerLabel,
    warnings: result.warnings,
  };
}

/**
 * Ensures any cited Reddit /comments/<id>/ link resolves to the exact retrieved thread URL.
 */
function repairCitedRedditUrls(answer: string, threads: RedditThread[]): string {
  const byId = new Map<string, string>();
  for (const t of threads) {
    byId.set(t.id.toLowerCase(), t.url);
  }
  return answer.replace(
    /https?:\/\/(?:www\.)?reddit\.com\/r\/[^/\s)]+\/comments\/([a-z0-9]+)(?:\/[^\s)]*)?/gi,
    (fullUrl, postId: string) => byId.get(postId.toLowerCase()) ?? fullUrl
  );
}
