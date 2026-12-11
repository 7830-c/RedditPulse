export type LlmProvider = "groq" | "gemini";

export interface ModelOption {
  id: string;
  label: string;
  provider: LlmProvider;
}

export const MODEL_OPTIONS: ModelOption[] = [
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", provider: "gemini" },
  { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", provider: "gemini" },
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", provider: "gemini" },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", provider: "gemini" },
  { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B (Groq)", provider: "groq" },
  { id: "llama-3.1-8b-instant", label: "Llama 3.1 8B Instant (Groq)", provider: "groq" },
  { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B (Groq)", provider: "groq" },
  { id: "openai/gpt-oss-20b", label: "GPT-OSS 20B (Groq)", provider: "groq" },
];

export function findModelOption(id: string | undefined): ModelOption | undefined {
  if (!id || id === "auto") return undefined;
  return MODEL_OPTIONS.find((m) => m.id === id);
}
