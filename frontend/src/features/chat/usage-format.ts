import type { RunDetail } from "../../api/actions";

const PROVIDER_NAMES: Record<string, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  ollama: "Ollama",
  openai_compatible: "OpenAI-compatible server",
};

/** A finite number, or null for anything malformed or missing. */
export function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** "12,345" — token counts grouped in US English. */
export function formatCount(value: unknown): string {
  const n = finite(value);
  return Math.max(0, Math.round(n ?? 0)).toLocaleString("en-US");
}

/** A US-dollar estimate: whole cents from a dollar up, four places below it. */
export function formatUsd(value: number): string {
  if (value === 0) return "$0.00";
  return value < 1 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`;
}

/** "OpenAI · gpt-4o", falling back to whichever part exists. */
export function modelLabel(
  provider: string | null | undefined,
  model: string | null | undefined,
): string {
  const p = provider ? (PROVIDER_NAMES[provider] ?? provider) : null;
  if (p && model) return `${p} · ${model}`;
  return model ?? p ?? "not set";
}

export type CostView = { kind: "amount"; usd: number } | { kind: "note"; note: string };

/** Mirror `contracts/runs.py::cost_note`: unknown is never $0. */
export function runCost(run: RunDetail): CostView {
  const usd = finite(run.cost_usd);
  if (usd !== null) return { kind: "amount", usd };
  if (run.is_local === true) return { kind: "note", note: "local, no charge" };
  if ((run.price_version ?? null) === null && run.finished_at != null) {
    return { kind: "note", note: "before cost tracking" };
  }
  return { kind: "note", note: "price unknown" };
}
