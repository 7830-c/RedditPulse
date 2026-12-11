"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DatrixLogoMark } from "./DatrixLogoMark";

const PIPELINE_NODES = [
  {
    title: "Query Agent",
    desc: "Parses plain English into columns & multi-domain queries",
    liveNote: "Agent 01 · Expanding prompt into structured schema & 3 short search queries...",
    tone: "crimson",
  },
  {
    title: "Collector Agents",
    desc: "Multi-wave scraping across 12 web, code, book & map sources",
    liveNote: "Agent 02 · Collecting Wave 1–3 across Web, GitHub, Open Library, Dev.to & Reddit...",
    tone: "pink",
  },
  {
    title: "Verifier Agent",
    desc: "Cross-checks quotes, merges duplicates & scores confidence",
    liveNote: "Agent 03 · Verifying source quotes, deduplicating rows & flagging gaps...",
    tone: "crimson",
  },
  {
    title: "Human Review",
    desc: "Filter completeness, edit cells & inspect exact source quotes",
    liveNote: "Agent 04 · Surfacing flagged/missing fields for one-click inline review...",
    tone: "pink",
  },
  {
    title: "Output Agent",
    desc: "Exports clean CSV, real Excel (.xlsx), or JSON datasets",
    liveNote: "Agent 05 · Exporting clean dataset to CSV, Excel (.xlsx) & JSON...",
    tone: "mixed",
  },
] as const;

const AGENT_ROLES = [
  {
    step: "Agent 01",
    title: "Query Agent",
    body: "Translates your plain-English request into a structured collection specification—determining columns, concise API queries, and domain collectors before collection begins.",
  },
  {
    step: "Agent 02",
    title: "Collector Agents",
    body: "Parallel agents search Web directories, Google Maps (Apify), GitHub, npm, arXiv, Open Library, StackOverflow, Dev.to, Hacker News, Reddit, Wikipedia, and OpenStreetMap—repeating in waves until your row target is met.",
  },
  {
    step: "Agent 03",
    title: "Verifier Agent",
    body: "Cross-checks every extracted field against collected snippets, deduplicates entities, boosts multi-source matches, and computes deterministic confidence scores.",
  },
  {
    step: "Agent 04",
    title: "Human-in-the-Loop",
    body: "Low-confidence or missing entries never silently slip through. Filter for complete rows or confidence thresholds, inspect the exact source quote, edit inline, or mark missing.",
  },
  {
    step: "Agent 05",
    title: "Output Agent",
    body: "Delivers clean, spreadsheet-ready datasets in CSV, real Excel (.xlsx), or JSON—filtered to your chosen columns with zero internal clutter.",
  },
];

const FEATURES = [
  {
    title: "Zero hallucination policy",
    body: "Missing data is marked missing—never filled with plausible-looking fiction. What cannot be verified in a source is explicitly flagged.",
  },
  {
    title: "Per-field confidence scoring",
    body: "Every cell receives a transparent confidence score inside the workspace based on source quote verification and multi-source corroboration.",
  },
  {
    title: "Keeps searching until target met",
    body: "Runs up to 6 progressive waves across backup domain sources, pagination, and fresh query angles until your requested row count is reached.",
  },
  {
    title: "Live progress & Stop control",
    body: "Watch each agent work in real time, see the unique row counter climb, and click Stop anytime to keep and export everything collected so far.",
  },
  {
    title: "Smart filters & inline review",
    body: "Filter for complete rows only, hide/show columns, filter by confidence threshold, and verify flagged cells with side-by-side source quotes.",
  },
  {
    title: "12-domain coverage & clean exports",
    body: "Covers code, local places, books, research papers, communities, and general web—exporting clean CSV, real Excel (.xlsx), or JSON.",
  },
];

const DEMO_PREVIEW_ROWS = [
  {
    name: "Qdrant",
    language: "Rust",
    license: "Apache-2.0",
    stars: "23k+",
    score: "95%",
    status: "Verified",
  },
  {
    name: "Milvus",
    language: "Missing",
    license: "Apache-2.0",
    stars: "46k+",
    score: "64%",
    status: "Review",
  },
  {
    name: "Weaviate",
    language: "Go",
    license: "BSD-3-Clause",
    stars: "13k+",
    score: "94%",
    status: "Verified",
  },
];

function PipelineNodeIcon({ idx }: { idx: number }) {
  switch (idx) {
    case 0:
      return (
        <svg className="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" strokeLinecap="round" />
        </svg>
      );
    case 1:
      return (
        <svg className="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
          <path d="M12 3 3 7.5 12 12l9-4.5L12 3z" strokeLinejoin="round" />
          <path d="M3 12l9 4.5 9-4.5M3 16.5l9 4.5 9-4.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 2:
      return (
        <svg className="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
          <path d="M9 12l2 2 4-4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z" />
        </svg>
      );
    case 3:
      return (
        <svg className="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" strokeLinecap="round" />
          <circle cx="9" cy="7" r="4" />
          <path d="m17 11 2 2 4-4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    default:
      return (
        <svg className="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" strokeLinecap="round" />
          <polyline points="7 10 12 15 17 10" strokeLinecap="round" strokeLinejoin="round" />
          <line x1="12" y1="15" x2="12" y2="3" strokeLinecap="round" />
        </svg>
      );
  }
}

/**
 * Datrix Landing & Pitch homepage (/) linking directly into the /workspace app.
 */
export function DatrixLandingPage() {
  const router = useRouter();
  const [heroQuery, setHeroQuery] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activePipelineStep, setActivePipelineStep] = useState(0);
  const [pipelinePaused, setPipelinePaused] = useState(false);
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactMessage, setContactMessage] = useState("");
  const [contactState, setContactState] = useState<"idle" | "submitting" | "success" | "error">(
    "idle"
  );

  useEffect(() => {
    if (pipelinePaused) return;
    const timer = setInterval(() => {
      setActivePipelineStep((prev) => (prev + 1) % PIPELINE_NODES.length);
    }, 2000);
    return () => clearInterval(timer);
  }, [pipelinePaused]);

  function handleHeroSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = heroQuery.trim();
    if (q.length >= 3) {
      router.push(`/workspace?q=${encodeURIComponent(q)}`);
    } else {
      router.push("/workspace");
    }
  }

  async function handleContactSubmit(e: React.FormEvent) {
    e.preventDefault();
    const em = contactEmail.trim();
    const msg = contactMessage.trim();
    if (!em || !em.includes("@") || msg.length < 3) {
      setContactState("error");
      return;
    }

    setContactState("submitting");
    try {
      const formData = new FormData();
      if (contactName.trim()) formData.append("name", contactName.trim());
      formData.append("email", em);
      formData.append("message", msg);
      const res = await fetch("https://formspree.io/f/mqeozgnz", {
        method: "POST",
        body: formData,
        headers: { Accept: "application/json" },
      });
      if (!res.ok) throw new Error("Failed");
      setContactState("success");
      setContactName("");
      setContactEmail("");
      setContactMessage("");
    } catch {
      setContactState("error");
    }
  }

  return (
    <div className="datrix-dot-grid relative min-h-screen">
      {/* Navigation */}
      <nav className="fixed inset-x-0 top-0 z-50 border-b border-[#E5E5E5] bg-white/92 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-8">
          <Link href="/" className="flex items-center gap-3">
            <DatrixLogoMark size={32} />
            <span
              className="text-2xl font-extrabold tracking-tight text-[#1A1A1A]"
              style={{ fontFamily: "var(--font-playfair), serif" }}
            >
              Datrix
            </span>
          </Link>

          <ul className="hidden items-center gap-8 text-sm md:flex">
            <li>
              <a href="#flow" className="text-[#6B6B6B] transition hover:text-[#1A1A1A]">
                Pipeline
              </a>
            </li>
            <li>
              <a href="#agents" className="text-[#6B6B6B] transition hover:text-[#1A1A1A]">
                Agents
              </a>
            </li>
            <li>
              <a href="#features" className="text-[#6B6B6B] transition hover:text-[#1A1A1A]">
                Features
              </a>
            </li>
            <li>
              <a href="#contact" className="text-[#6B6B6B] transition hover:text-[#1A1A1A]">
                Contact Us
              </a>
            </li>
            <li>
              <Link
                href="/workspace"
                className="rounded-md bg-[#C0143C] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#8B0E2B]"
              >
                Try Now →
              </Link>
            </li>
          </ul>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label="Toggle navigation menu"
            className="rounded-md border border-[#D0D0D0] p-2 text-[#1A1A1A] md:hidden cursor-pointer"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              {mobileMenuOpen ? (
                <path d="M18 6 6 18M6 6l12 12" />
              ) : (
                <path d="M3 12h18M3 6h18M3 18h18" />
              )}
            </svg>
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="border-t border-[#E5E5E5] bg-white px-4 py-4 md:hidden">
            <div className="flex flex-col gap-3 text-sm">
              <a href="#flow" onClick={() => setMobileMenuOpen(false)} className="text-[#6B6B6B]">
                Pipeline
              </a>
              <a href="#agents" onClick={() => setMobileMenuOpen(false)} className="text-[#6B6B6B]">
                Agents
              </a>
              <a href="#features" onClick={() => setMobileMenuOpen(false)} className="text-[#6B6B6B]">
                Features
              </a>
              <a href="#contact" onClick={() => setMobileMenuOpen(false)} className="text-[#6B6B6B]">
                Contact Us
              </a>
              <Link
                href="/workspace"
                onClick={() => setMobileMenuOpen(false)}
                className="inline-block w-fit rounded-md bg-[#C0143C] px-4 py-2 font-semibold text-white"
              >
                Try Now →
              </Link>
            </div>
          </div>
        )}
      </nav>

      {/* Hero Section */}
      <section className="relative flex flex-col items-center justify-center bg-gradient-to-br from-white via-[#FEF6F9] to-[#FDF0F5] px-4 pt-28 pb-20 text-center sm:px-8">
        <div className="animate-fade-up inline-flex items-center gap-2 rounded-full border border-[#FBBDD8] bg-white px-4 py-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-[#C0143C] shadow-[0_2px_12px_rgba(192,20,60,0.08)]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#C0143C] animate-pulse" />
          Agentic Data Intelligence
        </div>

        <h1
          className="animate-fade-up mt-6 max-w-4xl text-4xl font-extrabold leading-[1.06] tracking-tight text-[#1A1A1A] sm:text-6xl lg:text-7xl"
          style={{ fontFamily: "var(--font-playfair), serif" }}
        >
          From query to clean data,{" "}
          <span className="relative inline-block text-[#C0143C]">
            fully automated
            <span className="absolute inset-x-0 -bottom-1 h-1 rounded-full bg-gradient-to-r from-[#C0143C] to-[#F472B6]" />
          </span>
        </h1>

        <p className="animate-fade-up mt-6 max-w-xl text-base font-light leading-relaxed text-[#6B6B6B] sm:text-lg">
          Multi-agent pipelines that collect, cross-verify, and score every data point. No hallucinations. No manual cleanup. Just data you can trust.
        </p>

        {/* Interactive Launch Bar -> Navigates to /workspace */}
        <form
          onSubmit={handleHeroSearch}
          className="animate-fade-up mt-8 flex w-full max-w-2xl flex-col gap-2.5 rounded-2xl border border-[#FBBDD8] bg-white p-2.5 shadow-[0_12px_40px_rgba(192,20,60,0.12)] sm:flex-row"
        >
          <input
            type="text"
            value={heroQuery}
            onChange={(e) => setHeroQuery(e.target.value)}
            placeholder="Try: Book shops in Paris with store name & neighborhood, or Claude AI video tools..."
            className="h-11 flex-1 rounded-xl bg-[#FAFAFA] px-4 text-sm text-[#1A1A1A] placeholder:text-[#8A8A8A] outline-none transition focus:bg-white focus:ring-2 focus:ring-[#C0143C]/15"
          />
          <button
            type="submit"
            className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#C0143C] px-6 text-sm font-semibold text-white shadow-[0_4px_18px_rgba(192,20,60,0.28)] transition hover:bg-[#8B0E2B] cursor-pointer"
          >
            <span>Try Now</span>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M3 8h10M9 4l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </form>

        {/* Live Output Sample Preview */}
        <div className="animate-fade-up mt-10 w-full max-w-4xl overflow-hidden rounded-2xl border border-[#E5E5E5] bg-white text-left shadow-[0_18px_50px_rgba(192,20,60,0.09)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EEEEEE] bg-[#FAFAFA] px-5 py-3 text-xs">
            <span className="font-semibold text-[#1A1A1A]">
              Sample Verified Output — “Open-Source AI Vector Databases”
            </span>
            <Link
              href={`/workspace?q=${encodeURIComponent("Top 10 open-source vector databases with primary language, license, and GitHub stars")}`}
              className="font-semibold text-[#C0143C] hover:underline"
            >
              Run this live in Workspace →
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#EEEEEE] text-[11px] uppercase tracking-wider text-[#6B6B6B]">
                  <th className="px-5 py-2.5">Project</th>
                  <th className="px-5 py-2.5">Language</th>
                  <th className="px-5 py-2.5">License</th>
                  <th className="px-5 py-2.5">GitHub Stars</th>
                  <th className="px-5 py-2.5 text-right">Confidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F3F3]">
                {DEMO_PREVIEW_ROWS.map((row) => (
                  <tr key={row.name}>
                    <td className="px-5 py-3 font-medium text-[#1A1A1A]">{row.name}</td>
                    <td className="px-5 py-3">
                      {row.language === "Missing" ? (
                        <span className="rounded bg-[#F5F5F5] px-2 py-0.5 italic text-[#737373]">
                          Missing (not guessed)
                        </span>
                      ) : (
                        <span className="text-[#1A1A1A]">{row.language}</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-[#6B6B6B]">{row.license}</td>
                    <td className="px-5 py-3 text-[#6B6B6B]">{row.stars}</td>
                    <td className="px-5 py-3 text-right">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          row.status === "Verified"
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-[#FDF0F5] text-[#C0143C]"
                        }`}
                      >
                        {row.score} · {row.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Contained, Balanced Stats Strip (fixes full-bleed stretch) */}
      <div className="relative z-10 bg-[#FAFAFA] px-4 pt-8 pb-4 sm:px-8">
        <div className="mx-auto grid max-w-5xl grid-cols-2 overflow-hidden rounded-2xl border border-[#E5E5E5] bg-white shadow-[0_6px_28px_rgba(192,20,60,0.06)] sm:grid-cols-4">
          {[
            { num: "0", label: "Hallucinated entries" },
            { num: "12", label: "Domain collectors" },
            { num: "5", label: "Specialized agents" },
            { num: "100%", label: "Source-linked output" },
          ].map((s, idx) => (
            <div
              key={s.label}
              className={`flex flex-col items-center px-4 py-6 ${
                idx < 3 ? "sm:border-r sm:border-[#EEEEEE]" : ""
              } ${idx < 2 ? "border-b border-[#EEEEEE] sm:border-b-0" : ""} ${
                idx % 2 === 0 ? "border-r border-[#EEEEEE] sm:border-r" : ""
              }`}
            >
              <span
                className="text-3xl font-extrabold text-[#C0143C]"
                style={{ fontFamily: "var(--font-playfair), serif" }}
              >
                {s.num}
              </span>
              <span className="mt-1 text-[11px] font-medium uppercase tracking-[0.08em] text-[#6B6B6B]">
                {s.label}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Animated Interactive 5-Agent Pipeline Section */}
      <section id="flow" className="border-b border-[#E5E5E5] bg-[#FAFAFA] px-4 py-16 sm:px-8 sm:py-20">
        <div className="mx-auto max-w-6xl">
          <div className="mb-12 text-center">
            <span className="text-xs font-semibold uppercase tracking-[0.14em] text-[#C0143C]">
              The Pipeline
            </span>
            <h2
              className="mt-2 text-3xl font-extrabold text-[#1A1A1A] sm:text-5xl"
              style={{ fontFamily: "var(--font-playfair), serif" }}
            >
              Query in. Verified data out.
            </h2>
            <p className="mx-auto mt-3 max-w-lg text-base font-light text-[#6B6B6B]">
              Watch the five specialized agents pass data step-by-step—from plain English to verified rows.
            </p>
          </div>

          {/* Animated 5-Node Stepper with Moving Data Beam (no red dot) */}
          <div className="relative grid gap-6 sm:grid-cols-5">
            {PIPELINE_NODES.map((node, idx) => {
              const isActive = idx === activePipelineStep;
              const isCompleted = idx < activePipelineStep;
              return (
                <button
                  key={node.title}
                  type="button"
                  onClick={() => {
                    setPipelinePaused(true);
                    setActivePipelineStep(idx);
                  }}
                  className="group relative flex flex-col items-center text-center cursor-pointer focus:outline-none"
                >
                  {/* Animated Moving Packet Track (Desktop) */}
                  {idx < PIPELINE_NODES.length - 1 && (
                    <div
                      aria-hidden="true"
                      className="hidden sm:block absolute top-9 left-[calc(50%+40px)] right-[calc(-50%+40px)] h-1 rounded-full bg-[#EAEAEA] overflow-hidden"
                    >
                      {isCompleted && (
                        <div className="h-full w-full bg-gradient-to-r from-[#C0143C] to-[#F472B6] transition-all duration-500" />
                      )}
                      {isActive && (
                        <div className="animate-flow-packet absolute top-0 h-full w-1/2 rounded-full bg-gradient-to-r from-transparent via-[#C0143C] to-[#F472B6]" />
                      )}
                    </div>
                  )}

                  <div
                    className={`relative flex h-18 w-18 items-center justify-center rounded-2xl text-white overflow-hidden transition-all duration-500 ${
                      node.tone === "crimson"
                        ? "bg-gradient-to-br from-[#C0143C] to-[#E8174A]"
                        : node.tone === "pink"
                          ? "bg-gradient-to-br from-[#F472B6] to-[#E8174A]"
                          : "bg-gradient-to-br from-[#C0143C] to-[#F472B6]"
                    } ${
                      isActive
                        ? "-translate-y-1.5 scale-110 ring-4 ring-[#FBBDD8] shadow-[0_14px_34px_rgba(192,20,60,0.34)]"
                        : isCompleted
                          ? "opacity-95 shadow-md"
                          : "opacity-65 hover:opacity-90"
                    }`}
                  >
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="animate-shimmer absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/30 to-transparent"
                      />
                    )}
                    <PipelineNodeIcon idx={idx} />
                  </div>

                  <span className="mt-3 text-[10px] font-semibold uppercase tracking-widest text-[#8A8A8A]">
                    Step 0{idx + 1}
                  </span>
                  <h3
                    className={`mt-0.5 text-base font-bold transition-colors ${
                      isActive ? "text-[#C0143C]" : "text-[#1A1A1A]"
                    }`}
                    style={{ fontFamily: "var(--font-playfair), serif" }}
                  >
                    {node.title}
                  </h3>
                  <p className="mt-1.5 text-xs font-light leading-relaxed text-[#6B6B6B]">
                    {node.desc}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Live Animated Step Caption Bar */}
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FBBDD8] bg-white px-5 py-3.5 shadow-[0_4px_20px_rgba(192,20,60,0.06)]">
            <div className="flex items-center gap-3 text-xs sm:text-sm">
              <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-[#FBBDD8] border-t-[#C0143C]" />
              <span className="font-medium text-[#1A1A1A]">
                {PIPELINE_NODES[activePipelineStep].liveNote}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPipelinePaused((p) => !p)}
              className="text-xs font-semibold text-[#C0143C] hover:underline cursor-pointer"
            >
              {pipelinePaused ? "Resume animation ▶" : "Auto-playing"}
            </button>
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-between gap-6 rounded-2xl border border-[#E5E5E5] bg-white p-7 shadow-[0_2px_12px_rgba(192,20,60,0.06)]">
            <div>
              <h3
                className="text-xl font-extrabold text-[#1A1A1A]"
                style={{ fontFamily: "var(--font-playfair), serif" }}
              >
                Every output is honest by design
              </h3>
              <p className="mt-1 max-w-md text-sm font-light text-[#6B6B6B]">
                Missing data is marked missing—never filled with plausible-looking fiction. What we cannot verify, we flag.
              </p>
            </div>
            <Link
              href="/workspace"
              className="rounded-lg bg-[#C0143C] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#8B0E2B]"
            >
              Launch Workspace →
            </Link>
          </div>
        </div>
      </section>

      {/* Agent Roles */}
      <section id="agents" className="mx-auto max-w-6xl px-4 py-16 sm:px-8 sm:py-20">
        <div className="mb-12 text-center">
          <span className="text-xs font-semibold uppercase tracking-[0.14em] text-[#C0143C]">
            Agent Roles
          </span>
          <h2
            className="mt-2 text-3xl font-extrabold text-[#1A1A1A] sm:text-5xl"
            style={{ fontFamily: "var(--font-playfair), serif" }}
          >
            Each agent masters one thing
          </h2>
          <p className="mx-auto mt-3 max-w-md text-base font-light text-[#6B6B6B]">
            Specialization beats generalization. Every agent in Datrix has one clear responsibility.
          </p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {AGENT_ROLES.map((agent) => (
            <div
              key={agent.step}
              className="rounded-2xl border border-[#E5E5E5] bg-white p-7 transition duration-300 hover:-translate-y-1 hover:border-[#FBBDD8] hover:shadow-[0_8px_36px_rgba(192,20,60,0.1)]"
            >
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#C0143C]">
                {agent.step}
              </span>
              <h3
                className="mt-3 text-lg font-bold text-[#1A1A1A]"
                style={{ fontFamily: "var(--font-playfair), serif" }}
              >
                {agent.title}
              </h3>
              <p className="mt-2 text-sm font-light leading-relaxed text-[#6B6B6B]">
                {agent.body}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Features (Charcoal Contrast) */}
      <section id="features" className="bg-[#1A1A1A] px-4 py-16 text-white sm:px-8 sm:py-20">
        <div className="mx-auto max-w-6xl">
          <div className="mb-12 grid gap-6 md:grid-cols-2 md:items-end">
            <div>
              <span className="text-xs font-semibold uppercase tracking-[0.14em] text-[#F472B6]">
                Capabilities
              </span>
              <h2
                className="mt-2 text-3xl font-extrabold leading-tight sm:text-5xl"
                style={{ fontFamily: "var(--font-playfair), serif" }}
              >
                Built around one rule: never lie
              </h2>
            </div>
            <p className="text-sm font-light leading-relaxed text-white/55 sm:text-base">
              Every feature exists to deliver data you can audit and export directly—without guessing what is real.
            </p>
          </div>

          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feat) => (
              <div
                key={feat.title}
                className="rounded-2xl border border-white/10 bg-white/[0.04] p-7 transition hover:border-[#F472B6]/40 hover:bg-white/[0.07]"
              >
                <h3
                  className="text-base font-bold text-white"
                  style={{ fontFamily: "var(--font-playfair), serif" }}
                >
                  {feat.title}
                </h3>
                <p className="mt-2.5 text-sm font-light leading-relaxed text-white/55">
                  {feat.body}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Contact Us */}
      <section
        id="contact"
        className="border-t border-[#E5E5E5] bg-gradient-to-br from-[#FDF0F5] via-white to-[#FEF6F9] px-4 py-20 text-center sm:px-8"
      >
        <div className="mx-auto max-w-xl">
          <span className="text-xs font-semibold uppercase tracking-[0.14em] text-[#C0143C]">
            Contact Us
          </span>
          <h2
            className="mt-2 text-3xl font-extrabold text-[#1A1A1A] sm:text-5xl"
            style={{ fontFamily: "var(--font-playfair), serif" }}
          >
            Tell us what data you need
          </h2>
          <p className="mt-3 text-sm font-light text-[#6B6B6B] sm:text-base">
            Have feedback, custom dataset requests, or questions about Datrix? Send us a message directly.
          </p>

          {contactState === "success" ? (
            <div className="mt-8 inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-5 py-3.5 text-sm font-medium text-emerald-800">
              Message received — thank you for reaching out! We&apos;ll reply soon.
            </div>
          ) : (
            <form
              onSubmit={handleContactSubmit}
              className="mt-8 space-y-4 rounded-2xl border border-[#E5E5E5] bg-white p-7 text-left shadow-[0_10px_35px_rgba(192,20,60,0.08)]"
            >
              <div>
                <label
                  htmlFor="contact-name"
                  className="block text-xs font-semibold uppercase tracking-wider text-[#404040]"
                >
                  Name
                </label>
                <input
                  id="contact-name"
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Enter your name"
                  className="mt-1.5 h-11 w-full rounded-lg border border-[#D0D0D0] bg-[#FAFAFA] px-3.5 text-sm text-[#1A1A1A] placeholder:text-[#8A8A8A] outline-none transition focus:border-[#C0143C] focus:bg-white focus:ring-3 focus:ring-[#C0143C]/10"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-email"
                  className="block text-xs font-semibold uppercase tracking-wider text-[#404040]"
                >
                  Email Address
                </label>
                <input
                  id="contact-email"
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="you@company.com"
                  required
                  className={`mt-1.5 h-11 w-full rounded-lg border bg-[#FAFAFA] px-3.5 text-sm text-[#1A1A1A] placeholder:text-[#8A8A8A] outline-none transition focus:bg-white focus:ring-3 focus:ring-[#C0143C]/10 ${
                    contactState === "error"
                      ? "border-[#C0143C]"
                      : "border-[#D0D0D0] focus:border-[#C0143C]"
                  }`}
                />
              </div>

              <div>
                <label
                  htmlFor="contact-message"
                  className="block text-xs font-semibold uppercase tracking-wider text-[#404040]"
                >
                  Message
                </label>
                <textarea
                  id="contact-message"
                  value={contactMessage}
                  onChange={(e) => setContactMessage(e.target.value)}
                  placeholder="Tell us what data sources, columns, or custom features you need..."
                  rows={4}
                  required
                  className={`mt-1.5 w-full rounded-lg border bg-[#FAFAFA] p-3.5 text-sm text-[#1A1A1A] placeholder:text-[#8A8A8A] outline-none transition focus:bg-white focus:ring-3 focus:ring-[#C0143C]/10 ${
                    contactState === "error"
                      ? "border-[#C0143C]"
                      : "border-[#D0D0D0] focus:border-[#C0143C]"
                  }`}
                />
              </div>

              <button
                type="submit"
                disabled={contactState === "submitting"}
                className="h-12 w-full rounded-lg bg-[#C0143C] px-6 text-sm font-semibold text-white shadow-[0_4px_16px_rgba(192,20,60,0.25)] transition hover:bg-[#8B0E2B] disabled:opacity-50 cursor-pointer"
              >
                {contactState === "submitting" ? "Sending Message..." : "Send Message →"}
              </button>

              <p className="text-center text-xs text-[#8A8A8A]">
                Submissions go directly to our inbox — we typically reply within 24 hours.
              </p>
            </form>
          )}
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-[#E5E5E5] bg-white px-4 py-8 sm:px-8">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2.5">
            <DatrixLogoMark size={26} />
            <span
              className="text-lg font-extrabold text-[#1A1A1A]"
              style={{ fontFamily: "var(--font-playfair), serif" }}
            >
              Datrix
            </span>
          </Link>
          <span className="text-xs text-[#8A8A8A]">© 2026 Datrix. All rights reserved.</span>
          <ul className="flex gap-6 text-xs text-[#6B6B6B]">
            <li>
              <Link href="/workspace" className="hover:text-[#C0143C]">
                Workspace
              </Link>
            </li>
            <li>
              <a href="#flow" className="hover:text-[#C0143C]">
                Pipeline
              </a>
            </li>
            <li>
              <a href="#agents" className="hover:text-[#C0143C]">
                Agents
              </a>
            </li>
            <li>
              <a href="#contact" className="hover:text-[#C0143C]">
                Contact Us
              </a>
            </li>
          </ul>
        </div>
      </footer>
    </div>
  );
}
