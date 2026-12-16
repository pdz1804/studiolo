import type { UIMessage } from "ai";
import type { RunDetail } from "../../api/actions";
import { ASK_TOOL } from "./questions";

/** One tool call: what the model asked for and what it got back. */
export type ToolStep = {
  kind: "tool";
  id: string;
  /** The tool's name as the model sees it (`board_tasks_list`). */
  tool: string;
  state: "running" | "done" | "error";
  /** The call's input, as text. */
  input: string;
  /** The result as the model saw it (or the error), as text. Empty until it arrives. */
  output: string;
  /** Set for a stored result that was clipped in the normal run response. */
  hasFull?: boolean;
  /** The saved run and result step, used to fetch the full text only when opened. */
  runId?: string;
  resultStep?: number;
};

/** A change the agent proposed that waits for the owner's decision. */
export type ApprovalItem = { kind: "approval"; id: string; approvalId: string; action: string };

/** A skill the run followed. */
export type SkillItem = { kind: "skill"; id: string; name: string };

export type Step = ToolStep | ApprovalItem | SkillItem;

type ToolLikePart = {
  type: string;
  toolCallId?: string;
  toolName?: string;
  state?: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
};

function asText(value: unknown): string {
  if (value === undefined || value === null) return "";
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** The line a tool puts before a result that came from the web (`UNTRUSTED_NOTICE` in the backend). */
const UNTRUSTED_LINE = /^UNTRUSTED CONTENT\.[^\n]*\n/;

/** Split a result into the taint line the backend may put in front, and the result itself. */
function splitNotice(output: string): { notice: string; body: string } {
  const match = UNTRUSTED_LINE.exec(output);
  return match
    ? { notice: match[0], body: output.slice(match[0].length) }
    : { notice: "", body: output };
}

/** Pretty-print JSON text for reading; anything else is shown as it is. */
export function prettyJson(text: string): string {
  const { notice, body } = splitNotice(text);
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === "object" && value !== null
      ? notice + JSON.stringify(value, null, 2)
      : text;
  } catch {
    return text;
  }
}

/** The text of a result's `"error"` key, read even from a result that was cut short. */
const CUT_ERROR = /^\s*\{\s*"error"\s*:\s*("(?:[^"\\]|\\.)*")/;

/** The error a tool result carries, if it failed (the tools answer `{"error": "..."}`). */
export function errorOf(output: string): string | null {
  const { body } = splitNotice(output);
  try {
    const value: unknown = JSON.parse(body);
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      const error = (value as { error?: unknown }).error;
      if (typeof error === "string") return error;
    }
    return null;
  } catch {
    // Not whole JSON: a result cut short still names its error up front.
    const cut = CUT_ERROR.exec(body);
    if (cut?.[1]) {
      try {
        const error: unknown = JSON.parse(cut[1]);
        if (typeof error === "string") return error;
      } catch {
        // an error text cut in the middle of an escape: no readable error
      }
    }
    return null;
  }
}

/**
 * The key of the next tool row: its place among the tool calls. A streamed message and the stored
 * run list the same calls in the same order, so a row keeps its identity (and an open "View
 * details") when the stored run takes over from the stream.
 */
function toolRowId(steps: Step[]): string {
  return `tool-${steps.filter((s) => s.kind === "tool").length}`;
}

/** The tool calls in a streamed or saved message. */
export function stepsFromParts(message: UIMessage): Step[] {
  const steps: Step[] = [];
  message.parts.forEach((part) => {
    if (!part.type.startsWith("tool-") && part.type !== "dynamic-tool") return;
    const tool = part as unknown as ToolLikePart;
    // A question for the owner is shown as its own card, never as a tool row.
    if ((tool.toolName ?? part.type.replace(/^tool-/, "")) === ASK_TOOL) return;
    const output = tool.errorText ?? asText(tool.output);
    const failed = tool.state === "output-error" || tool.state === "output-denied";
    const finished = tool.state === "output-available";
    steps.push({
      kind: "tool",
      id: toolRowId(steps),
      tool: tool.toolName ?? part.type.replace(/^tool-/, ""),
      state:
        failed || (finished && errorOf(output) !== null) ? "error" : finished ? "done" : "running",
      input: asText(tool.input),
      output,
    });
  });
  return steps;
}

/** The tool calls, approvals and skills a stored run recorded, in order. */
export function stepsFromRun(run: RunDetail): Step[] {
  const steps: Step[] = [];
  const callIds = new Map<ToolStep, string>();
  for (const step of run.step_log) {
    if (step.kind === "tool_call") {
      steps.push({
        kind: "tool",
        id: toolRowId(steps),
        tool: step.name ?? "tool",
        state: "running",
        input: step.detail ?? "",
        output: "",
        runId: run.id,
      });
      if (step.call_id) callIds.set(steps[steps.length - 1] as ToolStep, step.call_id);
    } else if (step.kind === "tool_result") {
      // Calls to one tool can run at once and answer in any order, so a result belongs to the call
      // with its id. Runs saved before the id was kept have none: for those the first call of
      // that tool still waiting is the best guess.
      const call = steps.find(
        (s): s is ToolStep =>
          s.kind === "tool" &&
          s.state === "running" &&
          (step.call_id ? callIds.get(s) === step.call_id : s.tool === step.name),
      );
      const output = step.detail ?? "";
      if (call) {
        call.output = output;
        call.state = errorOf(output) === null ? "done" : "error";
        call.hasFull = step.has_full;
        call.resultStep = step.n;
      }
    } else if (step.kind === "approval" && step.name && step.detail) {
      steps.push({
        kind: "approval",
        id: `step-${step.n}`,
        approvalId: step.detail,
        action: step.name,
      });
    } else if (step.kind === "skill" && step.name) {
      steps.push({ kind: "skill", id: `step-${step.n}`, name: step.name });
    }
  }
  return steps;
}

/** The thinking the model shared, one block per piece (empty summaries are kept as empty). */
export function reasoningOf(message: UIMessage): string[] | null {
  const blocks = message.parts.flatMap((p) => (p.type === "reasoning" ? [p.text] : []));
  return blocks.length > 0 ? blocks : null;
}

/** The short line beside a finished tool: "6 tasks", the error, or "waiting for your approval". */
export function shortResult(output: string): { text: string; failed: boolean } {
  const error = errorOf(output);
  if (error !== null) return { text: error, failed: true };
  const { body } = splitNotice(output);
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    // Never show JSON that was cut short: it reads as noise. Plain text shows its first line.
    const line = body.trim().split("\n")[0] ?? "";
    if (line === "" || /^[{[]/.test(line)) return { text: "done", failed: false };
    return { text: line.length > 60 ? `${line.slice(0, 59)}…` : line, failed: false };
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    if (record.status === "waiting_for_approval") {
      return { text: "waiting for your approval", failed: false };
    }
    for (const [key, entry] of Object.entries(record)) {
      if (Array.isArray(entry)) {
        const noun = key.replaceAll("_", " ");
        return {
          text: `found ${entry.length} ${entry.length === 1 ? noun.replace(/s$/, "") : noun}`,
          failed: false,
        };
      }
    }
    if (typeof record.title === "string") return { text: record.title, failed: false };
  }
  if (Array.isArray(value)) return { text: `found ${value.length}`, failed: false };
  return { text: "done", failed: false };
}
