# Reddit Pulse

Ask questions in plain English and get natural-language summaries of what people on Reddit are saying—covering both **recent discussions** and **older archived threads**—with zero paid Reddit API keys.

## How It Works

1. **Query Planning (`Groq` with `Gemini` fallback):** Converts a natural-language question into clean search queries, relevant subreddits, and a timeframe (`day`, `week`, `month`, `year`, or `all`).
2. **Hybrid Reddit Retrieval (`Tavily` + `Arctic Shift` + `PullPush`):**
   - Uses **Tavily Search** (`site:reddit.com`, 1,000 free searches/month, no credit card required) to discover the most relevant & recent threads across all of Reddit.
   - Enriches thread bodies and top comments via **Arctic Shift** (`arctic-shift.photon-reddit.com`, free, no API key) and **PullPush** (`api.pullpush.io`, free, no API key).
   - If `TAVILY_API_KEY` is omitted or reaches its monthly quota, automatically falls back to direct subreddit search on Arctic Shift & PullPush.
3. **Natural-Language Synthesis (`Gemini` with `Groq` fallback):** Summarizes the retrieved threads and comments into a clear answer with inline links to every source thread.
4. **Quota Protection:** Built-in 6-hour response caching and per-IP rate limiting (15 requests per 10 minutes).

## Setup (Local)

1. Copy `.env.example` to `.env.local`:
   ```bash
   cp .env.example .env.local
   ```
2. Add your API keys in `.env.local`:
   - `GROQ_API_KEY` (from [console.groq.com](https://console.groq.com))
   - `GEMINI_API_KEY` (from [aistudio.google.com](https://aistudio.google.com))
   - `TAVILY_API_KEY` *(recommended free tier, no card)* from [tavily.com](https://tavily.com)
3. Start the dev server:
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000).

## Deploy for Free (Vercel)

1. Push this repo to GitHub.
2. Import the project in [Vercel](https://vercel.com).
3. Add `GROQ_API_KEY`, `GEMINI_API_KEY`, and (optionally) `TAVILY_API_KEY` under **Project Settings → Environment Variables**.
4. Deploy!
