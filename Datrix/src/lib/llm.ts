import { findModelOption } from "./models";

const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

const DEFAULT_GROQ_PLANNER_MODELS = [
  process.env.GROQ_PLANNER_MODEL,
  "llama-3.1-8b-instant",
  "llama-3.3-70b-versatile",
  "openai/gpt-oss-20b",
].filter((m): m is string => Boolean(m));

const DEFAULT_GROQ_EXTRACT_MODELS = [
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

export interface LlmCompletion {
  text: string;
  providerLabel: string;
  warnings: string[];
}

async function callGroq(
  prompt: string,
  systemPrompt: string,
  models: string[],
  options: { jsonMode?: boolean; temperature?: number; maxTokens?: number }
): Promise<{ text: string; providerLabel: string }> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) throw new Error("GROQ_API_KEY not configured.");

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
            temperature: options.temperature ?? 0.2,
            max_tokens: options.maxTokens ?? 2400,
            ...(useJsonFormat ? { response_format: { type: "json_object" } } : {}),
          }),
          signal: AbortSignal.timeout(15_000),
        });

        if (!res.ok) {
          const body = await res.text();
          lastError = `Groq (${model}) HTTP ${res.status}: ${body.slice(0, 180)}`;
          if (useJsonFormat && res.status === 400) continue;
          if (res.status === 404 || res.status === 400 || res.status === 429) break;
          throw new Error(lastError);
        }

        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (!text) {
          lastError = `Groq (${model}) returned empty output.`;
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

async function callGemini(
  prompt: string,
  systemPrompt: string,
  models: string[],
  options: { jsonMode?: boolean; temperature?: number; maxTokens?: number }
): Promise<{ text: string; providerLabel: string }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error("GEMINI_API_KEY not configured.");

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
            temperature: options.temperature ?? 0.2,
            maxOutputTokens: options.maxTokens ?? 3200,
            ...(options.jsonMode ? { responseMimeType: "application/json" } : {}),
          },
        }),
        signal: AbortSignal.timeout(18_000),
      });

      if (!res.ok) {
        const body = await res.text();
        lastError = `Gemini (${model}) HTTP ${res.status}: ${body.slice(0, 180)}`;
        if (res.status === 404 || res.status === 400 || res.status === 429) continue;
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
        lastError = `Gemini (${model}) returned empty output.`;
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
 * Runs an LLM prompt across Groq and Gemini with model selection and automatic fallback.
 */
export async function completeWithRouting(
  prompt: string,
  systemPrompt: string,
  options: {
    role: "planner" | "verifier";
    preferredModel?: string;
    jsonMode?: boolean;
    temperature?: number;
    maxTokens?: number;
  }
): Promise<LlmCompletion> {
  const defaultOrder: Array<"groq" | "gemini"> =
    options.role === "planner" ? ["groq", "gemini"] : ["gemini", "groq"];
  const defaultGroq =
    options.role === "planner" ? DEFAULT_GROQ_PLANNER_MODELS : DEFAULT_GROQ_EXTRACT_MODELS;

  const selected = findModelOption(options.preferredModel);
  const order: Array<"groq" | "gemini"> = selected
    ? [selected.provider, selected.provider === "groq" ? "gemini" : "groq"]
    : defaultOrder;
  const groqModels =
    selected?.provider === "groq"
      ? [selected.id, ...defaultGroq.filter((m) => m !== selected.id)]
      : defaultGroq;
  const geminiModels =
    selected?.provider === "gemini"
      ? [selected.id, ...DEFAULT_GEMINI_MODELS.filter((m) => m !== selected.id)]
      : DEFAULT_GEMINI_MODELS;

  const warnings: string[] = [];
  const errors: string[] = [];

  for (const provider of order) {
    try {
      const res =
        provider === "groq"
          ? await callGroq(prompt, systemPrompt, groqModels, options)
          : await callGemini(prompt, systemPrompt, geminiModels, options);
      return { ...res, warnings };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(msg);
      warnings.push(`${provider} fallback triggered (${msg.slice(0, 90)})`);
    }
  }

  throw new Error(`All configured LLM providers failed: ${errors.join(" | ")}`);
}

/**
 * Extracts and parses a JSON object from an LLM text response safely.
 */
export function parseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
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
