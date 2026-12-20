import type { UIMessage } from "ai";
import type { AgentRecord, ChatMessage, ChatSource, SkillRecord } from "../../api/actions";

/** The assistant a new chat starts with: it can use every tool. Others are picked with "@". */
export const DEFAULT_AGENT = "studiolo";

/** Read the transient status event without adding it to the visible transcript. */
export function chatStreamPhase(part: { type: string; data: unknown }) {
  if (part.type !== "data-chat-status" || !part.data || typeof part.data !== "object") return;
  if (!("phase" in part.data)) return;
  const { phase } = part.data;
  if (phase === "compacting" || phase === "answering") return phase;
}

/** A piece of an answer: plain text, or a [n] that points at a note the answer was built from. */
export type AnswerPart =
  | { kind: "text"; text: string }
  | { kind: "cite"; n: number; source: ChatSource };

const CITE = /\[(\d{1,3})\]/g;

/**
 * Split an answer into text and citations. Only a [n] that names a real source becomes a link, so
 * a stray "[3]" the model invented stays plain text instead of pointing nowhere.
 */
export function splitCitations(text: string, sources: ChatSource[]): AnswerPart[] {
  const byNumber = new Map(sources.map((s) => [s.n, s]));
  const parts: AnswerPart[] = [];
  let last = 0;
  for (const match of text.matchAll(CITE)) {
    const source = byNumber.get(Number(match[1]));
    if (!source) continue;
    const start = match.index ?? 0;
    if (start > last) parts.push({ kind: "text", text: text.slice(last, start) });
    parts.push({ kind: "cite", n: source.n, source });
    last = start + match[0].length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}

/** What the owner has typed so far that may be a picker trigger: `@agent` or `/skill`. */
export type Trigger = { char: "@" | "/"; query: string; start: number; end: number };

const TOKEN = /(^|\s)([@/])([\w-]*)$/;

/**
 * Find a trigger word that ends at the caret. It must start the text or follow a space, so a URL
 * or "and/or" never opens a picker. This only decides who or what starts: the model still decides
 * what the message means.
 */
export function findTrigger(value: string, caret: number): Trigger | null {
  const before = value.slice(0, caret);
  const match = TOKEN.exec(before);
  if (!match) return null;
  const char = match[2] as "@" | "/";
  const query = match[3] ?? "";
  const end = caret;
  const start = end - query.length - 1;
  return { char, query, start, end };
}

/** Agents the owner may pick: on, able to chat, valid; Yours before System. */
export function pickableAgents(agents: AgentRecord[], query: string): AgentRecord[] {
  const q = query.toLowerCase();
  return agents
    .filter((a) => a.spec?.chat && a.enabled)
    .filter((a) => !q || a.id.includes(q) || a.spec?.name.toLowerCase().includes(q))
    .sort((a, b) => (a.tier === b.tier ? 0 : a.tier === "yours" ? -1 : 1));
}

/** Skills the owner may pick with /: valid ones, Yours before System. */
export function pickableSkills(skills: SkillRecord[], query: string): SkillRecord[] {
  const q = query.toLowerCase();
  return skills
    .filter((s) => s.manifest !== null)
    .filter((s) => !q || s.id.includes(q) || s.manifest?.description.toLowerCase().includes(q))
    .sort((a, b) => (a.tier === b.tier ? 0 : a.tier === "yours" ? -1 : 1));
}

/** Persisted messages as the AI SDK's UI messages, so `useChat` can continue the thread. */
export function toUiMessages(messages: ChatMessage[]): UIMessage[] {
  return messages.map((m) => ({
    id: m.id,
    role: m.role,
    parts: [{ type: "text" as const, text: m.text }],
  }));
}

/**
 * Pair each on-screen assistant message with its stored version.
 *
 * Messages loaded from the thread carry the stored id, so they match by id. An answer streamed in
 * this session has an id the browser made up; those take the stored answers nobody matched yet,
 * in order. A partial answer that was never stored (stopped) is passed in `unsaved` and skipped,
 * so it cannot push every later answer onto the wrong sources.
 */
export function pairAnswers(
  messages: ReadonlyArray<{ id: string; role: string }>,
  stored: ChatMessage[],
  unsaved: ReadonlySet<string> = new Set(),
): Map<string, ChatMessage> {
  const byId = new Map(stored.filter((m) => m.role === "assistant").map((m) => [m.id, m]));
  const paired = new Map<string, ChatMessage>();
  const live: string[] = [];
  for (const message of messages) {
    if (message.role !== "assistant" || unsaved.has(message.id)) continue;
    const found = byId.get(message.id);
    if (found) paired.set(message.id, found);
    else live.push(message.id);
  }
  const free = [...byId.values()].filter((m) => !paired.has(m.id));
  // The stored copy of the newest answer may not have been reloaded yet, so match from the start.
  live.forEach((id, index) => {
    const match = free[index];
    if (match) paired.set(id, match);
  });
  return paired;
}

/** A message waiting to be sent after the answer being written in its chat. */
export type QueuedMessage = {
  id: string;
  text: string;
  agentId: string;
  skill?: string;
};

/** Why a chat's queue is holding its messages instead of sending the next one. */
export type QueuePause = "stopped" | "failed" | "switched" | "budget" | "question" | "approval";

export type QueueState = {
  items: QueuedMessage[];
  pause: QueuePause | null;
};

export const EMPTY_QUEUE: QueueState = { items: [], pause: null };

/** At most this many messages wait in one chat. */
export const MAX_QUEUED = 5;

/** The notice shown and announced when a chat's queue already holds the most it can. */
export function queueFullText(): string {
  return `At most ${MAX_QUEUED} messages can wait. Send or remove one first.`;
}

/** Add a message at the end of the queue, or null when the queue is full. */
export function enqueueMessage(state: QueueState, item: QueuedMessage): QueueState | null {
  if (state.items.length >= MAX_QUEUED) return null;
  return { ...state, items: [...state.items, item] };
}

/** Drop a message from the queue; an empty queue forgets its pause. */
export function dropQueued(state: QueueState, id: string): QueueState {
  const items = state.items.filter((item) => item.id !== id);
  return { ...state, items, pause: items.length > 0 ? state.pause : null };
}

/** The line that says why the queue is waiting. */
export function queuePauseText(pause: QueuePause, detail?: string): string {
  switch (pause) {
    case "stopped":
      return "Stopped. Resume to send the queued messages.";
    case "failed":
      return "The last answer failed. Resume to send the queued messages.";
    case "switched":
      return "You switched chats. Resume to send the queued messages.";
    case "budget":
      return detail ?? "You reached this month's budget. Answer the budget question to carry on.";
    case "question":
      return "Answer the question above to carry on.";
    case "approval":
      return "An approval is waiting for your decision.";
  }
}

/** Read the problem the server answered with out of an error thrown by the chat transport. */
export function describeChatError(error: Error): { message: string; code?: string } {
  try {
    const body: unknown = JSON.parse(error.message);
    if (typeof body === "object" && body !== null) {
      const { detail, code } = body as { detail?: unknown; code?: unknown };
      if (typeof detail === "string") {
        return { message: detail, code: typeof code === "string" ? code : undefined };
      }
    }
  } catch {
    // Not JSON: a network failure or a stream error with its own text.
  }
  if (error instanceof TypeError) {
    return { message: "Cannot reach the local Studiolo server.", code: "network" };
  }
  return { message: error.message || "The answer could not be finished." };
}
