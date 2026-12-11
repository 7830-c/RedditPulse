"use client";

import React, { useEffect, useState, useSyncExternalStore } from "react";
import { MarkdownAnswer } from "./MarkdownAnswer";
import { MODEL_OPTIONS } from "@/lib/models";
import type { RedditPulseResponse, RedditThread, TimeRange } from "@/lib/types";

interface ProviderStatus {
  groq: boolean;
  gemini: boolean;
  tavily: boolean;
  arcticShift: boolean;
  pullpush: boolean;
}

const SAMPLE_QUERIES = [
  "Best budget mechanical keyboards recommended on Reddit",
  "Tips for first-time solo travel in Japan",
  "Next.js vs Remix developer sentiment",
  "Most reliable used cars under $15,000",
];

const PIPELINE_STEPS = [
  "Translating question into Reddit queries",
  "Searching recent & archived threads",
  "Pulling top-voted discussion comments",
  "Synthesizing grounded summary",
];

function formatDate(unixSeconds: number): string {
  if (!unixSeconds) return "Recent";
  return new Date(unixSeconds * 1000).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function ThreadRow({ thread, index }: { thread: RedditThread; index: number }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <article
      style={{ animationDelay: `${Math.min(index * 55, 330)}ms` }}
      className="animate-fade-up p-4 transition-colors duration-200 hover:bg-orange-50/40 dark:hover:bg-slate-800/35"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-md bg-orange-500/10 px-2 py-0.5 font-semibold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
            r/{thread.subreddit}
          </span>
          <span className="text-slate-500 dark:text-slate-400">
            {formatDate(thread.createdUtc)}
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
          {thread.score > 0 && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              ▲ {thread.score.toLocaleString()}
            </span>
          )}
          {thread.numComments > 0 && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              💬 {thread.numComments.toLocaleString()}
            </span>
          )}
        </div>
      </div>

      <h3 className="mt-2 text-sm font-semibold leading-snug text-slate-900 dark:text-slate-100">
        <a
          href={thread.url}
          target="_blank"
          rel="noopener noreferrer"
          className="transition-colors hover:text-orange-600 dark:hover:text-orange-400"
        >
          {thread.title}
        </a>
      </h3>

      {(thread.selftext || thread.snippet) && (
        <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
          {thread.selftext || thread.snippet}
        </p>
      )}

      <div className="mt-3 flex items-center justify-between gap-2 text-xs">
        {thread.topComments.length > 0 ? (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2.5 py-1 font-medium text-slate-700 transition hover:bg-orange-100 hover:text-orange-800 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-orange-950/60 dark:hover:text-orange-300 cursor-pointer"
          >
            <span>
              {expanded
                ? "Hide comments"
                : `Read ${thread.topComments.length} comment${thread.topComments.length === 1 ? "" : "s"}`}
            </span>
            <svg
              className={`h-3 w-3 transition-transform duration-200 ${expanded ? "rotate-180" : ""}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
        ) : (
          <span className="text-[11px] text-slate-400 dark:text-slate-500">Web index match</span>
        )}

        <a
          href={thread.url}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-orange-600 transition-colors hover:text-orange-500 dark:text-orange-400 dark:hover:text-orange-300"
        >
          Open thread ↗
        </a>
      </div>

      {expanded && thread.topComments.length > 0 && (
        <div className="animate-fade-up mt-3 space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
          {thread.topComments.map((comment) => (
            <div
              key={comment.id}
              className="rounded-lg border border-slate-200/80 bg-slate-50/90 p-3 text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300"
            >
              <div className="mb-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  u/{comment.author}
                </span>
                <span>{comment.score} pts</span>
              </div>
              <p className="whitespace-pre-line">{comment.body}</p>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}

/**
 * Main interactive workspace for querying Reddit in natural language.
 */
export function RedditPulseClient() {
  const [query, setQuery] = useState("");
  const [subreddit, setSubreddit] = useState("");
  const [timeRange, setTimeRange] = useState<TimeRange | "auto">("auto");
  const [preferredModel, setPreferredModel] = useState<string>("auto");

  const theme = useSyncExternalStore<"light" | "dark">(
    (callback) => {
      const handler = () => callback();
      window.addEventListener("rp-theme-change", handler);
      window.addEventListener("storage", handler);
      return () => {
        window.removeEventListener("rp-theme-change", handler);
        window.removeEventListener("storage", handler);
      };
    },
    () => {
      try {
        return localStorage.getItem("rp_theme") === "dark" ? "dark" : "light";
      } catch {
        return "light";
      }
    },
    () => "light"
  );

  const [loading, setLoading] = useState(false);
  const [activeStep, setActiveStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RedditPulseResponse | null>(null);
  const [providers, setProviders] = useState<ProviderStatus | null>(null);
  const [showStrategy, setShowStrategy] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  useEffect(() => {
    if (!loading) return;
    const timer = setInterval(() => {
      setActiveStep((prev) => Math.min(prev + 1, PIPELINE_STEPS.length - 1));
    }, 1600);
    return () => clearInterval(timer);
  }, [loading]);

  function toggleTheme() {
    const next = theme === "light" ? "dark" : "light";
    try {
      localStorage.setItem("rp_theme", next);
      window.dispatchEvent(new Event("rp-theme-change"));
    } catch {
      document.documentElement.classList.toggle("dark", next === "dark");
    }
  }

  useEffect(() => {
    fetch("/api/search")
      .then((res) => res.json())
      .then((data: { providers?: ProviderStatus }) => {
        if (data.providers) setProviders(data.providers);
      })
      .catch(() => {
        // Non-fatal
      });
  }, []);

  async function runSearch(overrideQuery?: string) {
    const activeQuery = (overrideQuery ?? query).trim();
    if (activeQuery.length < 3 || loading) return;

    if (overrideQuery) setQuery(overrideQuery);
    setActiveStep(0);
    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: activeQuery,
          subreddit: subreddit.trim() || undefined,
          timeRange,
          preferredModel,
        }),
      });

      const data = (await res.json()) as RedditPulseResponse & { error?: string };
      if (!res.ok) {
        setError(data.error || `Search failed with status ${res.status}.`);
        return;
      }
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error while searching Reddit.");
    } finally {
      setLoading(false);
    }
  }

  const missingAllLlms = providers && !providers.groq && !providers.gemini;
  const geminiModels = MODEL_OPTIONS.filter((m) => m.provider === "gemini");
  const groqModels = MODEL_OPTIONS.filter((m) => m.provider === "groq");

  return (
    <div className="relative flex flex-1 flex-col">
      {/* Subtle Ambient Background Gradient */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[440px] bg-[radial-gradient(ellipse_75%_55%_at_50%_-10%,rgba(249,115,22,0.13),transparent_70%)] dark:bg-[radial-gradient(ellipse_75%_55%_at_50%_-10%,rgba(249,115,22,0.16),transparent_70%)]"
      />

      {/* Sticky Top Navigation */}
      <nav className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/85 backdrop-blur-md transition-colors dark:border-slate-800/80 dark:bg-[#090b10]/85">
        <div className="mx-auto flex h-15 max-w-6xl items-center justify-between px-4 sm:px-6">
          <button
            type="button"
            onClick={() => {
              setResult(null);
              setError(null);
            }}
            className="flex items-center gap-2.5 text-left cursor-pointer group"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-orange-500 to-rose-600 text-white shadow-sm shadow-orange-500/25 transition-transform duration-200 group-hover:scale-105">
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3">
                <path d="M3 12h4l3-7 4 14 3-7h4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <div>
              <span className="block text-sm font-bold tracking-tight text-slate-900 dark:text-white">
                Reddit Pulse
              </span>
              <span className="hidden text-[11px] text-slate-500 sm:block dark:text-slate-400">
                Natural-Language Discussion Search
              </span>
            </div>
          </button>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 shadow-2xs transition hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              {theme === "light" ? (
                <>
                  <svg className="h-3.5 w-3.5 text-slate-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                  </svg>
                  <span>Dark</span>
                </>
              ) : (
                <>
                  <svg className="h-3.5 w-3.5 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="5" />
                    <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
                  </svg>
                  <span>Light</span>
                </>
              )}
            </button>
          </div>
        </div>
      </nav>

      {/* Main Content */}
      <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        {missingAllLlms && (
          <div className="animate-fade-up mb-6 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
            <strong>Configuration required:</strong> Add <code className="font-mono">GROQ_API_KEY</code> or{" "}
            <code className="font-mono">GEMINI_API_KEY</code> to <code className="font-mono">.env</code> /{" "}
            <code className="font-mono">.env.local</code> and restart the server.
          </div>
        )}

        {/* Hero & Search Console */}
        <section className={`mx-auto transition-all duration-300 ${result ? "max-w-6xl" : "max-w-4xl pt-4 sm:pt-8"}`}>
          <div className={result ? "max-w-3xl" : "text-center"}>
            <h1
              className={`font-bold tracking-tight text-slate-950 dark:text-white ${
                result ? "text-2xl sm:text-3xl" : "text-3xl sm:text-4xl"
              }`}
            >
              Real answers from Reddit,{" "}
              <span className="bg-gradient-to-r from-orange-600 to-amber-500 bg-clip-text text-transparent">
                without opening 20 tabs.
              </span>
            </h1>
            <p
              className={`mt-2.5 text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-400 ${
                result ? "" : "mx-auto max-w-2xl"
              }`}
            >
              Ask any question in plain English. We fetch relevant recent threads and years-old archives, read top comment debates, and summarize the consensus with verified links.
            </p>
          </div>

          {/* Search Form Card */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch();
            }}
            className="mt-6 rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-[0_8px_30px_rgb(15,23,42,0.06)] transition-shadow duration-300 focus-within:shadow-[0_12px_36px_rgb(234,88,12,0.10)] dark:border-slate-800 dark:bg-[#11141d] dark:shadow-[0_10px_35px_rgb(0,0,0,0.45)]"
          >
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <div className="relative flex flex-1 items-center rounded-xl border border-slate-200 bg-slate-50/70 transition-all duration-200 focus-within:border-orange-500 focus-within:bg-white focus-within:ring-4 focus-within:ring-orange-500/10 dark:border-slate-700/80 dark:bg-slate-950/70 dark:focus-within:border-orange-500 dark:focus-within:bg-slate-950 dark:focus-within:ring-orange-500/15">
                <svg
                  className="ml-3.5 h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <circle cx="11" cy="11" r="8" />
                  <path d="m21 21-4.3-4.3" />
                </svg>
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Ask anything — e.g. what do people think about M4 MacBook battery life?"
                  maxLength={400}
                  aria-label="Search Reddit in plain English"
                  className="h-12 w-full bg-transparent px-3 text-sm font-medium text-slate-950 placeholder:font-normal placeholder:text-slate-400 focus:outline-none dark:text-white dark:placeholder:text-slate-500"
                />
                {query.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label="Clear query"
                    className="mr-2 rounded-md p-1.5 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={loading || query.trim().length < 3}
                className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-orange-600 to-amber-600 px-6 text-sm font-semibold text-white shadow-md shadow-orange-600/20 transition-all duration-200 hover:from-orange-500 hover:to-amber-500 hover:shadow-lg hover:shadow-orange-600/25 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none cursor-pointer"
              >
                <span>{loading ? "Searching..." : "Search Reddit"}</span>
                {!loading && (
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <path d="M5 12h14M13 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            </div>

            {/* Filter Toolbar */}
            <div className="mt-3 flex flex-wrap items-center gap-2.5 border-t border-slate-100 pt-3 text-xs dark:border-slate-800/80">
              <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                <span className="font-medium">Subreddit</span>
                <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 transition focus-within:border-orange-500 dark:border-slate-800 dark:bg-slate-900">
                  <span className="text-slate-400 dark:text-slate-500">r/</span>
                  <input
                    type="text"
                    value={subreddit}
                    onChange={(e) => setSubreddit(e.target.value)}
                    placeholder="all"
                    className="h-7 w-24 bg-transparent pl-0.5 text-xs font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-600"
                  />
                </div>
              </label>

              <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                <span className="font-medium">Timeframe</span>
                <select
                  value={timeRange}
                  onChange={(e) => setTimeRange(e.target.value as TimeRange | "auto")}
                  className="h-7 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-900 transition focus:border-orange-500 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 cursor-pointer"
                >
                  <option value="auto">Auto (Smart)</option>
                  <option value="day">Past 24 hours</option>
                  <option value="week">Past week</option>
                  <option value="month">Past month</option>
                  <option value="year">Past year</option>
                  <option value="all">All time</option>
                </select>
              </label>

              <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                <span className="font-medium">AI Model</span>
                <select
                  value={preferredModel}
                  onChange={(e) => setPreferredModel(e.target.value)}
                  className="h-7 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-900 transition focus:border-orange-500 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 cursor-pointer"
                >
                  <option value="auto">Auto (Default)</option>
                  <optgroup label="Gemini">
                    {geminiModels.map((m) => (
                      <option
                        key={m.id}
                        value={m.id}
                        disabled={providers ? !providers.gemini : false}
                      >
                        {m.label}
                        {providers && !providers.gemini ? " (no key)" : ""}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Groq">
                    {groqModels.map((m) => (
                      <option
                        key={m.id}
                        value={m.id}
                        disabled={providers ? !providers.groq : false}
                      >
                        {m.label}
                        {providers && !providers.groq ? " (no key)" : ""}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </label>
            </div>
          </form>

          {/* Idle State: Sample Queries & Feature Cards */}
          {!result && !loading && (
            <div className="animate-fade-up mt-6">
              <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
                <span className="font-medium text-slate-400 dark:text-slate-500">Try asking:</span>
                {SAMPLE_QUERIES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => void runSearch(example)}
                    className="rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-slate-700 shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:border-orange-300 hover:bg-orange-50/70 hover:text-orange-800 dark:border-slate-800 dark:bg-[#11141d] dark:text-slate-300 dark:hover:border-orange-500/50 dark:hover:bg-orange-950/30 dark:hover:text-orange-300 cursor-pointer"
                  >
                    {example}
                  </button>
                ))}
              </div>

              <div className="mt-10 grid gap-4 sm:grid-cols-3">
                <div className="group rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:border-orange-200 hover:shadow-md dark:border-slate-800 dark:bg-[#11141d] dark:hover:border-orange-900/60">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-500/10 text-orange-600 dark:bg-orange-500/15 dark:text-orange-400">
                    <svg className="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                    </svg>
                  </div>
                  <h2 className="mt-3.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Ask in plain English
                  </h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    Skip Reddit&apos;s strict keyword search. Describe what you want naturally and we find the right subreddits automatically.
                  </p>
                </div>

                <div className="group rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:border-indigo-200 hover:shadow-md dark:border-slate-800 dark:bg-[#11141d] dark:hover:border-indigo-900/60">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
                    <svg className="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="12" cy="12" r="10" />
                      <polyline points="12 6 12 12 16 14" />
                    </svg>
                  </div>
                  <h2 className="mt-3.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Today &amp; years-old archives
                  </h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    Combines fresh discussions from this week with older, high-voted threads and comment trees from past years.
                  </p>
                </div>

                <div className="group rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-200 hover:shadow-md dark:border-slate-800 dark:bg-[#11141d] dark:hover:border-emerald-900/60">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
                    <svg className="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M9 12l2 2 4-4" />
                      <path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z" />
                    </svg>
                  </div>
                  <h2 className="mt-3.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Verified thread citations
                  </h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    Every summary is grounded in retrieved posts and comments shown side-by-side—no made-up answers.
                  </p>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Animated Multi-Step Pipeline Progress */}
        {loading && (
          <div className="animate-fade-up mx-auto mt-8 max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#11141d]">
            <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div className="animate-shimmer absolute inset-y-0 w-1/2 rounded-full bg-gradient-to-r from-orange-500 via-amber-500 to-rose-500" />
            </div>

            <div className="mt-5 space-y-3">
              {PIPELINE_STEPS.map((label, idx) => {
                const isDone = idx < activeStep;
                const isCurrent = idx === activeStep;
                return (
                  <div key={label} className="flex items-center gap-3 text-xs sm:text-sm">
                    {isDone ? (
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                        <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </span>
                    ) : isCurrent ? (
                      <span className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-orange-200 border-t-orange-600 dark:border-slate-700 dark:border-t-orange-400" />
                    ) : (
                      <span className="h-5 w-5 shrink-0 rounded-full border border-slate-200 dark:border-slate-700" />
                    )}
                    <span
                      className={
                        isCurrent
                          ? "font-semibold text-slate-900 dark:text-white"
                          : isDone
                            ? "text-slate-500 dark:text-slate-400"
                            : "text-slate-400 dark:text-slate-600"
                      }
                    >
                      {label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Error Banner */}
        {error && !loading && (
          <div className="animate-fade-up mx-auto mt-8 max-w-4xl rounded-xl border border-rose-200 bg-rose-50 px-4 py-3.5 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
            {error}
          </div>
        )}

        {/* Two-Column Results Workspace */}
        {result && !loading && (
          <div className="animate-fade-up mt-8 grid gap-6 lg:grid-cols-12 lg:items-start">
            {/* Summary Column */}
            <section className="lg:col-span-7 overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm dark:border-slate-800 dark:bg-[#11141d]">
              <div className="h-1 w-full bg-gradient-to-r from-orange-500 via-amber-500 to-rose-500" />
              <div className="p-6">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3.5 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-orange-500" />
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">
                      Community Summary
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {result.meta.cached && (
                      <span className="rounded-full bg-sky-500/10 px-2 py-0.5 font-medium text-sky-700 dark:text-sky-300">
                        Cached
                      </span>
                    )}
                    <span className="rounded-full bg-indigo-500/10 px-2.5 py-0.5 font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                      {result.meta.llmSummarizer}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {(result.meta.durationMs / 1000).toFixed(1)}s
                    </span>
                  </div>
                </div>

                <MarkdownAnswer content={result.answer} />

                <div className="mt-6 border-t border-slate-100 pt-3.5 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      Sources:{" "}
                      <strong className="font-medium text-slate-700 dark:text-slate-300">
                        {result.meta.dataSources.length > 0
                          ? result.meta.dataSources.join(" + ")
                          : "None"}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowStrategy((prev) => !prev)}
                      className="font-medium text-orange-600 hover:text-orange-500 dark:text-orange-400 cursor-pointer"
                    >
                      {showStrategy ? "Hide search plan" : "View search plan"}
                    </button>
                  </div>

                  {showStrategy && (
                    <div className="animate-fade-up mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                      <p>
                        <strong className="text-slate-800 dark:text-slate-200">Planner:</strong>{" "}
                        {result.meta.llmPlanner} ·{" "}
                        <strong className="text-slate-800 dark:text-slate-200">Timeframe:</strong>{" "}
                        {result.plan.timeRange}
                      </p>
                      <p className="mt-1">
                        <strong className="text-slate-800 dark:text-slate-200">Keywords:</strong>{" "}
                        {result.plan.searchQueries.join(" | ")}
                      </p>
                      <p className="mt-1">
                        <strong className="text-slate-800 dark:text-slate-200">Subreddits:</strong>{" "}
                        {result.plan.subreddits.map((s) => `r/${s}`).join(", ")}
                      </p>
                      {result.meta.warnings.length > 0 && (
                        <p className="mt-1.5 text-amber-700 dark:text-amber-400">
                          {result.meta.warnings.join(" · ")}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* Source Threads Column */}
            <aside className="lg:col-span-5 overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm dark:border-slate-800 dark:bg-[#11141d]">
              <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-4 py-3.5 dark:border-slate-800 dark:bg-slate-900/50">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">
                  Source Threads ({result.threads.length})
                </h2>
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Real Reddit posts
                </span>
              </div>

              {result.threads.length === 0 ? (
                <p className="p-4 text-xs text-slate-500 dark:text-slate-400">
                  No matching threads found for this query.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {result.threads.map((thread, idx) => (
                    <ThreadRow key={thread.id} thread={thread} index={idx} />
                  ))}
                </div>
              )}
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
