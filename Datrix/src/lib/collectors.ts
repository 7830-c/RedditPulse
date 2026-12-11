import type { CollectorSource, EvidenceItem } from "./types";

const USER_AGENT = "DatrixAgent/1.0 (+https://datrix-ai.github.io/datrix/)";

function combineSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/**
 * Strips markdown boilerplate/nav clutter from Jina Reader output and keeps
 * high-density listing content up to `maxChars`.
 */
export function extractReadableBody(rawMarkdown: string, maxChars = 6800): string {
  const withoutImages = rawMarkdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/\r/g, "");

  if (
    /bad gateway|error code 502|access denied|attention required|just a moment/i.test(
      withoutImages.slice(0, 500)
    )
  ) {
    return "";
  }

  const lines = withoutImages
    .split("\n")
    .map((l) => l.trim())
    .filter(
      (l) =>
        l.length > 2 &&
        !/^(\*|\d+\.)?\s*(login|register|sign up|sign in|home|menu|go back|map view|list view|list your business)$/i.test(
          l
        )
    );

  const firstRichIdx = lines.findIndex(
    (l, i) => i > 3 && (/^#{1,3}\s+/.test(l) || /\d{5,}/.test(l) || l.length > 60)
  );
  const effectiveLines = firstRichIdx > 4 && lines.length > 20 ? lines.slice(firstRichIdx) : lines;

  const joined = effectiveLines.join(" | ").replace(/\s+/g, " ").trim();
  return joined.slice(0, maxChars);
}

/**
 * Fetches rich readable content for a single URL (using raw GitHub README when
 * the URL points to a GitHub repository, otherwise Jina Reader).
 */
async function fetchDeepContentForUrl(rawUrl: string, signal?: AbortSignal): Promise<string> {
  try {
    const ghMatch = rawUrl.match(/^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/?#]+)\/?$/i);
    if (ghMatch) {
      const [, owner, repo] = ghMatch;
      const readmeRes = await fetch(
        `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/HEAD/README.md`,
        {
          headers: { "User-Agent": USER_AGENT },
          signal: combineSignal(signal, 6_000),
        }
      );
      if (readmeRes.ok) {
        const md = await readmeRes.text();
        const cleaned = extractReadableBody(md, 5500);
        if (cleaned.length > 80) return cleaned;
      }
    }

    const res = await fetch(`https://r.jina.ai/${rawUrl}`, {
      headers: { Accept: "text/plain", "User-Agent": USER_AGENT },
      signal: combineSignal(signal, 8_000),
    });
    if (!res.ok) return "";
    const raw = await res.text();
    return extractReadableBody(raw, 6800);
  } catch {
    return "";
  }
}

/**
 * Deep-reads web/GitHub EvidenceItems in parallel to uncover missing fields.
 */
export async function deepReadWebItems(
  items: EvidenceItem[],
  signal?: AbortSignal
): Promise<EvidenceItem[]> {
  await Promise.all(
    items.map(async (target) => {
      if (signal?.aborted) return;
      const cleaned = await fetchDeepContentForUrl(target.url, signal);
      if (cleaned.length > target.snippet.length) {
        target.snippet = cleaned;
      }
    })
  );
  return items;
}

/**
 * Fetches deep content for a list of source URLs (used to complete partial rows).
 */
export async function enrichUrlsAsEvidence(
  urls: string[],
  signal?: AbortSignal
): Promise<EvidenceItem[]> {
  const results = await Promise.all(
    urls.map(async (url, idx): Promise<EvidenceItem | null> => {
      if (signal?.aborted) return null;
      const content = await fetchDeepContentForUrl(url, signal);
      if (!content || content.length < 60) return null;
      return {
        id: `enrich-${Date.now()}-${idx + 1}`,
        sourceType: url.includes("github.com") ? "github" : "web",
        title: `Enriched Source (${url})`,
        url,
        snippet: content,
      };
    })
  );
  return results.filter((item): item is EvidenceItem => item !== null);
}

/**
 * Collects Google Maps places via Apify when APIFY_API_TOKEN is configured.
 */
async function collectGoogleMaps(
  queries: string[],
  maxRows: number,
  signal?: AbortSignal
): Promise<{ items: EvidenceItem[]; warning?: string }> {
  const token = process.env.APIFY_API_TOKEN?.trim();
  if (!token) {
    return { items: [] };
  }

  const searchTerms = queries.slice(0, 2);
  if (searchTerms.length === 0) return { items: [] };

  try {
    const targetCount = Math.min(Math.max(maxRows, 10), 100);
    const url = `https://api.apify.com/v2/acts/compass~crawler-google-places/run-sync-get-dataset-items?token=${encodeURIComponent(token)}&timeout=35`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        searchStringsArray: searchTerms,
        maxCrawledPlacesPerSearch: targetCount,
        language: "en",
      }),
      signal: combineSignal(signal, 38_000),
    });

    if (!res.ok) {
      const errText = await res.text();
      return {
        items: [],
        warning: `Apify Google Maps HTTP ${res.status}: ${errText.slice(0, 120)}`,
      };
    }

    const places = (await res.json()) as Array<{
      title?: string;
      address?: string;
      street?: string;
      city?: string;
      state?: string;
      phone?: string;
      phoneUnformatted?: string;
      website?: string;
      categoryName?: string;
      totalScore?: number;
      reviewsCount?: number;
      url?: string;
    }>;

    const items: EvidenceItem[] = (places ?? []).slice(0, targetCount).map((p, idx) => ({
      id: `gmaps-${idx + 1}`,
      sourceType: "google_maps",
      title: `${p.title || "Place"} (Google Maps)`,
      url:
        p.url ||
        p.website ||
        `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.title || searchTerms[0])}`,
      snippet: [
        `Name: ${p.title || "Unknown"}`,
        p.categoryName ? `Category: ${p.categoryName}` : "",
        p.phone || p.phoneUnformatted ? `Phone: ${p.phone || p.phoneUnformatted}` : "",
        p.address
          ? `Address: ${p.address}`
          : [p.street, p.city, p.state].filter(Boolean).join(", "),
        typeof p.totalScore === "number"
          ? `Rating: ${p.totalScore} (${p.reviewsCount ?? 0} reviews)`
          : "",
        p.website ? `Website: ${p.website}` : "",
      ]
        .filter(Boolean)
        .join(" | "),
    }));

    return { items };
  } catch (err) {
    return {
      items: [],
      warning: `Apify Google Maps failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Web & Directory collector via Tavily + Jina Reader deep extraction.
 */
async function collectWeb(
  queries: string[],
  maxRows: number,
  page = 1,
  signal?: AbortSignal
): Promise<{ items: EvidenceItem[]; warning?: string }> {
  const apiKey = process.env.TAVILY_API_KEY?.trim();
  if (!apiKey) {
    return { items: [], warning: "TAVILY_API_KEY not set — web search skipped." };
  }

  const queryCount = Math.min(queries.length, maxRows > 10 ? 3 : 2);
  const perQueryResults = maxRows > 15 ? 10 : 8;
  const items: EvidenceItem[] = [];
  const seenUrls = new Set<string>();

  const responses = await Promise.all(
    queries.slice(0, queryCount).map(async (q) => {
      if (signal?.aborted) return [];
      try {
        const res = await fetch("https://api.tavily.com/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            api_key: apiKey,
            query: q,
            search_depth: page > 1 ? "advanced" : "basic",
            max_results: perQueryResults,
            include_answer: false,
          }),
          signal: combineSignal(signal, 12_000),
        });
        if (!res.ok) return [];
        const data = (await res.json()) as {
          results?: Array<{ title?: string; url?: string; content?: string }>;
        };
        return data.results ?? [];
      } catch {
        return [];
      }
    })
  );

  for (const list of responses) {
    for (const r of list) {
      if (!r.url || seenUrls.has(r.url)) continue;
      seenUrls.add(r.url);
      items.push({
        id: `web-p${page}-${items.length + 1}`,
        sourceType: "web",
        title: (r.title || r.url).trim(),
        url: r.url,
        snippet: (r.content || "").trim().slice(0, 1800),
      });
    }
  }

  await deepReadWebItems(items.slice(0, 6), signal);
  return { items: items.slice(0, 24) };
}

/**
 * GitHub Repositories collector with page pagination (`page=1, 2, 3...`).
 */
async function collectGitHub(
  queries: string[],
  maxRows: number,
  page = 1,
  signal?: AbortSignal
): Promise<{ items: EvidenceItem[]; warning?: string }> {
  const q = queries[Math.min(page - 1, queries.length - 1)] || queries[0] || "";
  if (!q) return { items: [] };

  try {
    const perPage = Math.min(Math.max(maxRows, 15), 30);
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${perPage}&page=${page}`;
    const res = await fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": USER_AGENT,
      },
      signal: combineSignal(signal, 9_000),
    });

    if (!res.ok) {
      return { items: [], warning: `GitHub collector HTTP ${res.status}` };
    }

    const data = (await res.json()) as {
      items?: Array<{
        full_name: string;
        html_url: string;
        description: string | null;
        stargazers_count: number;
        language: string | null;
        license?: { spdx_id?: string | null; name?: string | null } | null;
        homepage?: string | null;
        topics?: string[];
      }>;
    };

    const items: EvidenceItem[] = (data.items ?? []).map((repo, idx) => ({
      id: `gh-p${page}-${idx + 1}`,
      sourceType: "github",
      title: `${repo.full_name} (GitHub)`,
      url: repo.html_url,
      snippet: [
        `Repository: ${repo.full_name}`,
        `GitHub URL: ${repo.html_url}`,
        `Stars: ${repo.stargazers_count.toLocaleString()}`,
        `Primary Language: ${repo.language ?? "Unknown"}`,
        `License: ${repo.license?.spdx_id || repo.license?.name || "Not specified"}`,
        repo.homepage ? `Website: ${repo.homepage}` : "",
        repo.description ? `Description: ${repo.description}` : "",
        repo.topics?.length ? `Topics: ${repo.topics.slice(0, 6).join(", ")}` : "",
      ]
        .filter(Boolean)
        .join(" | "),
    }));

    return { items };
  } catch (err) {
    return {
      items: [],
      warning: `GitHub collector error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Hacker News collector with page pagination.
 */
async function collectHackerNews(
  queries: string[],
  maxRows: number,
  page = 1,
  signal?: AbortSignal
): Promise<{ items: EvidenceItem[]; warning?: string }> {
  const q = queries[Math.min(page - 1, queries.length - 1)] || queries[0] || "";
  if (!q) return { items: [] };

  try {
    const hitsPerPage = Math.min(Math.max(maxRows, 12), 25);
    const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(q)}&tags=story&hitsPerPage=${hitsPerPage}&page=${page - 1}`;
    const res = await fetch(url, { signal: combineSignal(signal, 7_000) });
    if (!res.ok) return { items: [] };
    const data = (await res.json()) as {
      hits?: Array<{
        objectID: string;
        title?: string;
        url?: string;
        points?: number;
        num_comments?: number;
        story_text?: string | null;
      }>;
    };

    const items: EvidenceItem[] = (data.hits ?? []).map((hit, idx) => {
      const hnUrl = `https://news.ycombinator.com/item?id=${hit.objectID}`;
      return {
        id: `hn-p${page}-${idx + 1}`,
        sourceType: "hackernews",
        title: hit.title || "Hacker News thread",
        url: hit.url || hnUrl,
        snippet: [
          `HN Thread: ${hit.title || ""}`,
          `Points: ${hit.points ?? 0}, Comments: ${hit.num_comments ?? 0}`,
          `Discussion URL: ${hnUrl}`,
          hit.story_text ? hit.story_text.replace(/<[^>]+>/g, " ").slice(0, 500) : "",
        ]
          .filter(Boolean)
          .join(" | "),
      };
    });

    return { items };
  } catch {
    return { items: [] };
  }
}

/**
 * Wikipedia search collector.
 */
async function collectWikipedia(
  queries: string[],
  maxRows: number,
  page = 1,
  signal?: AbortSignal
): Promise<{ items: EvidenceItem[] }> {
  const q = queries[0] || "";
  if (!q) return { items: [] };

  try {
    const srlimit = Math.min(Math.max(maxRows, 10), 20);
    const sroffset = (page - 1) * srlimit;
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=${srlimit}&sroffset=${sroffset}&format=json&origin=*`;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: combineSignal(signal, 7_000),
    });
    if (!res.ok) return { items: [] };
    const data = (await res.json()) as {
      query?: { search?: Array<{ title: string; pageid: number; snippet: string }> };
    };

    return {
      items: (data.query?.search ?? []).map((entry, idx) => ({
        id: `wiki-p${page}-${idx + 1}`,
        sourceType: "wikipedia",
        title: `${entry.title} — Wikipedia`,
        url: `https://en.wikipedia.org/?curid=${entry.pageid}`,
        snippet: entry.snippet.replace(/<[^>]+>/g, "").trim(),
      })),
    };
  } catch {
    return { items: [] };
  }
}

/**
 * Reddit collector via PullPush.
 */
async function collectReddit(
  queries: string[],
  maxRows: number,
  page = 1,
  signal?: AbortSignal
): Promise<{ items: EvidenceItem[] }> {
  const q = queries[Math.min(page - 1, queries.length - 1)] || queries[0] || "";
  if (!q) return { items: [] };

  try {
    const size = Math.min(Math.max(maxRows + 5, 12), 25);
    const params = new URLSearchParams({ q, size: String(size) });
    const res = await fetch(`https://api.pullpush.io/reddit/search/submission/?${params.toString()}`, {
      headers: { "User-Agent": USER_AGENT },
      signal: combineSignal(signal, 8_000),
    });
    if (!res.ok) return { items: [] };
    const json = (await res.json()) as {
      data?: Array<{
        title?: string;
        subreddit?: string;
        permalink?: string;
        selftext?: string;
        score?: number;
        over_18?: boolean;
      }> | null;
    };
    const safePosts = (json.data ?? []).filter((p) => !p.over_18).slice(0, size);
    return {
      items: safePosts.map((p, idx) => ({
        id: `rd-p${page}-${idx + 1}`,
        sourceType: "reddit",
        title: p.title || `r/${p.subreddit || "reddit"}`,
        url: p.permalink ? `https://www.reddit.com${p.permalink}` : "https://www.reddit.com",
        snippet: [
          `Subreddit: r/${p.subreddit || "reddit"}`,
          `Score: ${p.score ?? 1}`,
          (p.selftext || "").replace(/\s+/g, " ").slice(0, 600),
        ]
          .filter(Boolean)
          .join(" | "),
      })),
    };
  } catch {
    return { items: [] };
  }
}

/**
 * Dev.to articles collector (great for developer tools, AI tutorials, Claude skills, workflows).
 */
async function collectDevTo(
  queries: string[],
  maxRows: number,
  page = 1,
  signal?: AbortSignal
): Promise<{ items: EvidenceItem[] }> {
  const q = queries[0] || "";
  if (!q) return { items: [] };

  try {
    const perPage = Math.min(Math.max(maxRows, 10), 25);
    const tag = q
      .toLowerCase()
      .split(/\s+/)
      .find((w) => ["ai", "javascript", "python", "react", "nextjs", "claude", "video"].includes(w));
    const url = tag
      ? `https://dev.to/api/articles?tag=${encodeURIComponent(tag)}&per_page=${perPage}&page=${page}`
      : `https://dev.to/api/articles?per_page=${perPage}&page=${page}`;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: combineSignal(signal, 7_000),
    });
    if (!res.ok) return { items: [] };
    const articles = (await res.json()) as Array<{
      title?: string;
      url?: string;
      description?: string;
      tag_list?: string[];
      user?: { name?: string };
      positive_reactions_count?: number;
    }>;

    const items: EvidenceItem[] = (articles ?? []).map((a, idx) => ({
      id: `devto-p${page}-${idx + 1}`,
      sourceType: "devto",
      title: a.title || "Dev.to Article",
      url: a.url || "https://dev.to",
      snippet: [
        `Title: ${a.title || ""}`,
        a.user?.name ? `Author: ${a.user.name}` : "",
        `Tags: ${(a.tag_list ?? []).join(", ")}`,
        a.description || "",
      ]
        .filter(Boolean)
        .join(" | "),
    }));

    return { items };
  } catch {
    return { items: [] };
  }
}

/**
 * arXiv academic research papers collector (free, no key).
 */
async function collectArxiv(
  queries: string[],
  maxRows: number,
  page = 1,
  signal?: AbortSignal
): Promise<{ items: EvidenceItem[] }> {
  const q = queries[0] || "";
  if (!q) return { items: [] };

  try {
    const maxResults = Math.min(Math.max(maxRows, 10), 25);
    const start = (page - 1) * maxResults;
    const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(q)}&start=${start}&max_results=${maxResults}`;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: combineSignal(signal, 9_000),
    });
    if (!res.ok) return { items: [] };
    const xml = await res.text();
    const entries = xml.split("<entry>").slice(1);

    const items: EvidenceItem[] = entries.map((entry, idx) => {
      const title = (entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "").replace(/\s+/g, " ").trim();
      const idUrl = (entry.match(/<id>([\s\S]*?)<\/id>/)?.[1] ?? "").trim();
      const summary = (entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? "").replace(/\s+/g, " ").trim();
      const published = (entry.match(/<published>([\s\S]*?)<\/published>/)?.[1] ?? "").slice(0, 10);
      return {
        id: `arxiv-p${page}-${idx + 1}`,
        sourceType: "arxiv",
        title: title || "arXiv Paper",
        url: idUrl || "https://arxiv.org",
        snippet: `Paper: ${title} | Published: ${published} | Abstract: ${summary.slice(0, 550)}`,
      };
    });

    return { items };
  } catch {
    return { items: [] };
  }
}

/**
 * Open Library books & publishers collector (free, no key).
 */
async function collectOpenLibrary(
  queries: string[],
  maxRows: number,
  page = 1,
  signal?: AbortSignal
): Promise<{ items: EvidenceItem[] }> {
  const q = queries[0] || "";
  if (!q) return { items: [] };

  try {
    const limit = Math.min(Math.max(maxRows, 10), 25);
    const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=${limit}&page=${page}`;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: combineSignal(signal, 8_000),
    });
    if (!res.ok) return { items: [] };
    const data = (await res.json()) as {
      docs?: Array<{
        key?: string;
        title?: string;
        author_name?: string[];
        first_publish_year?: number;
        publisher?: string[];
        subject?: string[];
      }>;
    };

    return {
      items: (data.docs ?? []).map((doc, idx) => ({
        id: `ol-p${page}-${idx + 1}`,
        sourceType: "openlibrary",
        title: `${doc.title || "Book"} (Open Library)`,
        url: doc.key ? `https://openlibrary.org${doc.key}` : "https://openlibrary.org",
        snippet: [
          `Title: ${doc.title || "Unknown"}`,
          doc.author_name?.length ? `Author(s): ${doc.author_name.slice(0, 3).join(", ")}` : "",
          doc.first_publish_year ? `First Published: ${doc.first_publish_year}` : "",
          doc.publisher?.length ? `Publisher: ${doc.publisher.slice(0, 2).join(", ")}` : "",
          doc.subject?.length ? `Subjects: ${doc.subject.slice(0, 4).join(", ")}` : "",
        ]
          .filter(Boolean)
          .join(" | "),
      })),
    };
  } catch {
    return { items: [] };
  }
}

/**
 * npm Registry packages collector (free, no key).
 */
async function collectNpm(
  queries: string[],
  maxRows: number,
  page = 1,
  signal?: AbortSignal
): Promise<{ items: EvidenceItem[] }> {
  const q = queries[0] || "";
  if (!q) return { items: [] };

  try {
    const size = Math.min(Math.max(maxRows, 10), 25);
    const from = (page - 1) * size;
    const url = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(q)}&size=${size}&from=${from}`;
    const res = await fetch(url, { signal: combineSignal(signal, 7_000) });
    if (!res.ok) return { items: [] };
    const data = (await res.json()) as {
      objects?: Array<{
        package?: {
          name?: string;
          version?: string;
          description?: string;
          links?: { npm?: string; repository?: string; homepage?: string };
        };
      }>;
    };

    return {
      items: (data.objects ?? []).map((obj, idx) => {
        const pkg = obj.package ?? {};
        return {
          id: `npm-p${page}-${idx + 1}`,
          sourceType: "npm",
          title: `${pkg.name || "package"} (npm)`,
          url: pkg.links?.repository || pkg.links?.npm || "https://www.npmjs.com",
          snippet: [
            `Package: ${pkg.name || ""}`,
            `Version: ${pkg.version || ""}`,
            pkg.links?.repository ? `Repo: ${pkg.links.repository}` : "",
            pkg.description || "",
          ]
            .filter(Boolean)
            .join(" | "),
        };
      }),
    };
  } catch {
    return { items: [] };
  }
}

/**
 * StackExchange / StackOverflow Q&A collector (free, no key).
 */
async function collectStackExchange(
  queries: string[],
  maxRows: number,
  page = 1,
  signal?: AbortSignal
): Promise<{ items: EvidenceItem[] }> {
  const q = queries[0] || "";
  if (!q) return { items: [] };

  try {
    const pagesize = Math.min(Math.max(maxRows, 10), 20);
    const url = `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&q=${encodeURIComponent(q)}&site=stackoverflow&pagesize=${pagesize}&page=${page}`;
    const res = await fetch(url, { signal: combineSignal(signal, 7_000) });
    if (!res.ok) return { items: [] };
    const data = (await res.json()) as {
      items?: Array<{
        title?: string;
        link?: string;
        score?: number;
        answer_count?: number;
        tags?: string[];
      }>;
    };

    return {
      items: (data.items ?? []).map((qItem, idx) => ({
        id: `so-p${page}-${idx + 1}`,
        sourceType: "stackexchange",
        title: qItem.title || "Stack Overflow",
        url: qItem.link || "https://stackoverflow.com",
        snippet: [
          `Question: ${qItem.title || ""}`,
          `Score: ${qItem.score ?? 0}, Answers: ${qItem.answer_count ?? 0}`,
          qItem.tags?.length ? `Tags: ${qItem.tags.join(", ")}` : "",
        ]
          .filter(Boolean)
          .join(" | "),
      })),
    };
  } catch {
    return { items: [] };
  }
}

/**
 * OpenStreetMap / Photon free places collector (backup for local places & shops).
 */
async function collectOsmPlaces(
  queries: string[],
  maxRows: number,
  signal?: AbortSignal
): Promise<{ items: EvidenceItem[] }> {
  const q = queries[0] || "";
  if (!q) return { items: [] };

  try {
    const limit = Math.min(Math.max(maxRows, 10), 25);
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=${limit}`;
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: combineSignal(signal, 7_000),
    });
    if (!res.ok) return { items: [] };
    const data = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: {
          name?: string;
          street?: string;
          housenumber?: string;
          city?: string;
          state?: string;
          country?: string;
          osm_id?: number;
          osm_type?: string;
          osm_value?: string;
        };
      }>;
    };

    return {
      items: (data.features ?? [])
        .filter((f) => Boolean(f.properties?.name))
        .map((f, idx) => {
          const p = f.properties ?? {};
          const osmTypeFull =
            p.osm_type === "W" ? "way" : p.osm_type === "R" ? "relation" : "node";
          const address = [p.housenumber, p.street, p.city, p.state, p.country]
            .filter(Boolean)
            .join(", ");
          return {
            id: `osm-${idx + 1}`,
            sourceType: "osm_places",
            title: `${p.name} (OpenStreetMap)`,
            url: p.osm_id
              ? `https://www.openstreetmap.org/${osmTypeFull}/${p.osm_id}`
              : "https://www.openstreetmap.org",
            snippet: [
              `Name: ${p.name}`,
              p.osm_value ? `Category: ${p.osm_value}` : "",
              address ? `Address: ${address}` : "",
            ]
              .filter(Boolean)
              .join(" | "),
          };
        }),
    };
  } catch {
    return { items: [] };
  }
}

/**
 * Executes selected Collector Agents in parallel across all domains with pagination.
 */
export async function runCollectorAgents(
  sources: CollectorSource[],
  queries: string[],
  maxRows = 15,
  page = 1,
  signal?: AbortSignal
): Promise<{ evidence: EvidenceItem[]; warnings: string[]; countsBySource: Record<string, number> }> {
  const uniqueSources = Array.from(new Set<CollectorSource>(sources));
  const countsBySource: Record<string, number> = {};
  const warnings: string[] = [];
  const allEvidence: EvidenceItem[] = [];

  const runners = uniqueSources.map(async (source) => {
    if (signal?.aborted) return { source, items: [] as EvidenceItem[] };
    switch (source) {
      case "google_maps":
        return { source, ...(await collectGoogleMaps(queries, maxRows, signal)) };
      case "web":
        return { source, ...(await collectWeb(queries, maxRows, page, signal)) };
      case "github":
        return { source, ...(await collectGitHub(queries, maxRows, page, signal)) };
      case "hackernews":
        return { source, ...(await collectHackerNews(queries, maxRows, page, signal)) };
      case "wikipedia":
        return { source, ...(await collectWikipedia(queries, maxRows, page, signal)) };
      case "reddit":
        return { source, ...(await collectReddit(queries, maxRows, page, signal)) };
      case "devto":
        return { source, ...(await collectDevTo(queries, maxRows, page, signal)) };
      case "arxiv":
        return { source, ...(await collectArxiv(queries, maxRows, page, signal)) };
      case "openlibrary":
        return { source, ...(await collectOpenLibrary(queries, maxRows, page, signal)) };
      case "npm":
        return { source, ...(await collectNpm(queries, maxRows, page, signal)) };
      case "stackexchange":
        return { source, ...(await collectStackExchange(queries, maxRows, page, signal)) };
      case "osm_places":
        return { source, ...(await collectOsmPlaces(queries, maxRows, signal)) };
    }
  });

  const results = await Promise.all(runners);
  const seenUrls = new Set<string>();

  for (const res of results) {
    if ("warning" in res && res.warning) warnings.push(res.warning);
    countsBySource[res.source] = res.items.length;
    for (const item of res.items) {
      if (seenUrls.has(item.url)) continue;
      seenUrls.add(item.url);
      allEvidence.push(item);
    }
  }

  return { evidence: allEvidence, warnings, countsBySource };
}
