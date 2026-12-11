"use client";

import React, { useState } from "react";
import { DatrixWorkspace } from "./DatrixWorkspace";

function DatrixLogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <circle cx="9" cy="9" r="3.5" fill="#C0143C" />
      <circle cx="18" cy="9" r="2.5" fill="#F472B6" />
      <circle cx="27" cy="9" r="3.5" fill="#C0143C" />
      <circle cx="9" cy="18" r="2.5" fill="#F472B6" />
      <circle cx="18" cy="18" r="3.5" fill="#C0143C" />
      <circle cx="27" cy="18" r="2.5" fill="#F472B6" />
      <circle cx="9" cy="27" r="3.5" fill="#C0143C" />
      <circle cx="18" cy="27" r="2.5" fill="#F472B6" />
      <circle cx="27" cy="27" r="3.5" fill="#C0143C" />
      <line x1="9" y1="9" x2="27" y2="9" stroke="#F472B6" strokeWidth="1.2" />
      <line x1="9" y1="18" x2="27" y2="18" stroke="#F472B6" strokeWidth="1.2" />
      <line x1="9" y1="27" x2="27" y2="27" stroke="#F472B6" strokeWidth="1.2" />
      <line x1="9" y1="9" x2="9" y2="27" stroke="#F472B6" strokeWidth="1.2" />
      <line x1="18" y1="9" x2="18" y2="27" stroke="#F472B6" strokeWidth="1.2" />
      <line x1="27" y1="9" x2="27" y2="27" stroke="#F472B6" strokeWidth="1.2" />
    </svg>
  );
}

const PIPELINE_STEPS = [
  {
    num: "01",
    title: "Query Planning",
    body: "Translates plain-English prompts and typos into structured columns and multi-angle search queries.",
  },
  {
    num: "02",
    title: "Parallel Collection",
    body: "Fetches web directories, Google Maps places (via Apify), GitHub, Hacker News, Wikipedia, and Reddit.",
  },
  {
    num: "03",
    title: "Source Verification",
    body: "Checks extracted cells against real collected snippets, attaches source URLs, and flags missing values.",
  },
  {
    num: "04",
    title: "Human Review & Export",
    body: "Edit or approve flagged cells inline, then export CSV, Excel, or JSON with confidence columns.",
  },
];

/**
 * Clean, cohesive Datrix application preserving the Crimson/Playfair identity without clutter.
 */
export function DatrixLandingAndApp() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [wlState, setWlState] = useState<"idle" | "submitting" | "success" | "error">("idle");

  async function handleWaitlistSubmit(e: React.FormEvent) {
    e.preventDefault();
    const val = email.trim();
    if (!val || !val.includes("@")) {
      setWlState("error");
      return;
    }

    setWlState("submitting");
    try {
      const formData = new FormData();
      formData.append("email", val);
      const res = await fetch("https://formspree.io/f/mqeozgnz", {
        method: "POST",
        body: formData,
        headers: { Accept: "application/json" },
      });
      if (!res.ok) throw new Error("Failed");
      setWlState("success");
    } catch {
      setWlState("error");
    }
  }

  return (
    <div className="datrix-dot-grid relative min-h-screen flex flex-col">
      {/* Navigation */}
      <nav className="sticky top-0 z-50 border-b border-[#E5E5E5] bg-white/92 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-8">
          <a href="#" className="flex items-center gap-2.5">
            <DatrixLogoMark size={30} />
            <span
              className="text-xl font-extrabold tracking-tight text-[#1A1A1A]"
              style={{ fontFamily: "var(--font-playfair), serif" }}
            >
              Datrix
            </span>
          </a>

          <ul className="hidden items-center gap-7 text-sm md:flex">
            <li>
              <a href="#workspace" className="text-[#525252] transition hover:text-[#1A1A1A]">
                Workspace
              </a>
            </li>
            <li>
              <a href="#how-it-works" className="text-[#525252] transition hover:text-[#1A1A1A]">
                How it works
              </a>
            </li>
            <li>
              <a
                href="#waitlist"
                className="rounded-md bg-[#C0143C] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#8B0E2B]"
              >
                Early Access
              </a>
            </li>
          </ul>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label="Toggle menu"
            className="rounded-md border border-[#D4D4D4] p-2 text-[#1A1A1A] md:hidden cursor-pointer"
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
          <div className="border-t border-[#E5E5E5] bg-white px-4 py-3 md:hidden">
            <div className="flex flex-col gap-2.5 text-sm">
              <a href="#workspace" onClick={() => setMobileMenuOpen(false)} className="text-[#1A1A1A]">
                Workspace
              </a>
              <a href="#how-it-works" onClick={() => setMobileMenuOpen(false)} className="text-[#525252]">
                How it works
              </a>
              <a href="#waitlist" onClick={() => setMobileMenuOpen(false)} className="font-medium text-[#C0143C]">
                Early Access
              </a>
            </div>
          </div>
        )}
      </nav>

      {/* Functional Extraction Workspace (Above the Fold) */}
      <DatrixWorkspace />

      {/* Clean How It Works Section */}
      <section id="how-it-works" className="border-t border-[#E5E5E5] bg-[#FAFAFA] px-4 py-16 sm:px-8">
        <div className="mx-auto max-w-6xl">
          <h2
            className="text-2xl font-extrabold text-[#1A1A1A] sm:text-3xl"
            style={{ fontFamily: "var(--font-playfair), serif" }}
          >
            How Datrix verifies data
          </h2>
          <p className="mt-1.5 max-w-xl text-sm text-[#666666]">
            Every run executes a four-stage verification pipeline designed so missing values stay honest.
          </p>

          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {PIPELINE_STEPS.map((step) => (
              <div
                key={step.num}
                className="rounded-xl border border-[#E5E5E5] bg-white p-5"
              >
                <span className="text-xs font-semibold text-[#C0143C]">{step.num}</span>
                <h3
                  className="mt-2 text-base font-bold text-[#1A1A1A]"
                  style={{ fontFamily: "var(--font-playfair), serif" }}
                >
                  {step.title}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#666666]">{step.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Waitlist */}
      <section
        id="waitlist"
        className="border-t border-[#E5E5E5] bg-[#FEF6F9] px-4 py-14 text-center sm:px-8"
      >
        <div className="mx-auto max-w-md">
          <h2
            className="text-2xl font-extrabold text-[#1A1A1A]"
            style={{ fontFamily: "var(--font-playfair), serif" }}
          >
            Get notified on Pro features
          </h2>
          <p className="mt-2 text-xs text-[#666666]">
            Scheduled runs, saved workspaces, and direct Google Sheets sync.
          </p>

          {wlState === "success" ? (
            <p className="mt-5 text-sm font-medium text-[#166534]">
              You&apos;re on the list — we&apos;ll reach out soon.
            </p>
          ) : (
            <form onSubmit={handleWaitlistSubmit} className="mt-5 flex flex-col gap-2.5 sm:flex-row">
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="your@email.com"
                required
                className={`h-10 flex-1 rounded-lg border bg-white px-3.5 text-sm text-[#1A1A1A] outline-none ${
                  wlState === "error" ? "border-[#C0143C]" : "border-[#D4D4D4] focus:border-[#C0143C]"
                }`}
              />
              <button
                type="submit"
                disabled={wlState === "submitting"}
                className="h-10 rounded-lg bg-[#C0143C] px-5 text-xs font-semibold text-white transition hover:bg-[#8B0E2B] disabled:opacity-50 cursor-pointer"
              >
                {wlState === "submitting" ? "Joining..." : "Join Waitlist"}
              </button>
            </form>
          )}
        </div>
      </section>

      {/* Footer */}
      <footer className="mt-auto border-t border-[#E5E5E5] bg-white px-4 py-6 sm:px-8">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 text-xs text-[#666666]">
          <a href="#" className="flex items-center gap-2">
            <DatrixLogoMark size={22} />
            <span
              className="text-sm font-extrabold text-[#1A1A1A]"
              style={{ fontFamily: "var(--font-playfair), serif" }}
            >
              Datrix
            </span>
          </a>
          <span>© 2026 Datrix</span>
        </div>
      </footer>
    </div>
  );
}
