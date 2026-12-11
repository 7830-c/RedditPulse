# Datrix — Agentic Data Intelligence

Full-stack **Next.js 16** application for converting plain-English queries into verified, confidence-scored datasets across 12 live web, code, academic, book, community, and map sources—with human-in-the-loop review and clean CSV / Excel (`.xlsx`) / JSON export.

For deep technical documentation intended for developers or AI coding agents continuing this project, see [ARCHITECTURE.md](./ARCHITECTURE.md).

## Tech Stack

- **Framework:** Next.js `16.5.1` (App Router, Turbopack, `cacheComponents: true`)
- **UI & Styling:** React `19.3.1`, TypeScript `^5`, Tailwind CSS `4.3.3`, `Playfair Display` + `Outfit` + `Geist Mono` (`next/font/google`)
- **LLMs:** Groq REST API + Google Gemini REST API (dual-provider routing + automatic fallback)
- **Data Collectors:** Tavily Search, Jina Reader (`r.jina.ai`), GitHub Repositories API + raw `README.md`, Apify Google Maps (`compass/crawler-google-places`), Dev.to, npm Registry, arXiv, Open Library, StackOverflow/StackExchange, Hacker News Algolia, Reddit (PullPush), Wikipedia, and OpenStreetMap (Photon)
- **Exports:** SheetJS (`xlsx` `^0.18.5`) for `.xlsx`, UTF-8 BOM `.csv`, and `.json`
- **Forms:** Formspree (`https://formspree.io/f/mqeozgnz`) for the homepage Contact Us form

## Quick Start (Local)

1. Navigate into `Datrix/`:
   ```bash
   cd Datrix
   npm install
   ```
2. Copy `.env.example` to `.env` (or `.env.local`) and fill in your keys:
   - **Required (at least one, both recommended):** `GROQ_API_KEY`, `GEMINI_API_KEY`
   - **Recommended free tier:** `TAVILY_API_KEY` (1,000 free searches/month, no credit card)
   - **Optional free tier:** `APIFY_API_TOKEN` ($5/month free credits, no credit card) for direct Google Maps scraping
3. Run development or production build:
   ```bash
   npm run dev        # http://localhost:3000
   npm run lint       # ESLint
   npx tsc --noEmit   # TypeScript check
   npm run build      # Production build
   ```

## Routes

- `/` — Landing, sample verified table preview, animated 5-agent pipeline diagram, agent roles, capabilities, and **Contact Us** form.
- `/workspace` — Interactive extraction console with arbitrary target row count, `Only full rows` completeness checkbox, 12 domain collectors, model selector (`Auto` default), live SSE agent progress + **Stop Agent** button, completeness/confidence/column filters, cell verification inspector, and clean exports.
- `/api/pipeline` — `GET` (provider readiness & models) and `POST` (non-streaming extraction).
- `/api/pipeline/stream` — `POST` Server-Sent Events (SSE) endpoint streaming live steps, wave-by-wave unique rows, and completion state with abort support.

## Deployment (Vercel)

- **Vercel (Recommended — Free Hobby Tier):** Push `Datrix/` to GitHub (or set Root Directory to `Datrix` in Vercel), add your environment variables in Vercel Project Settings, and deploy. A `48_000ms` soft deadline is automatically enabled when `process.env.VERCEL` is set so multi-wave runs complete gracefully before serverless timeouts.
- **GitHub Pages:** Not supported for the dynamic Next.js app (GitHub Pages only hosts static HTML/CSS/JS and cannot run `/api/pipeline*` routes or keep API keys secret).
