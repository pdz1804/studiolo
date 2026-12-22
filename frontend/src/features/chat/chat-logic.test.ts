import { describe, expect, it } from "vitest";
import type { AgentRecord, ChatMessage } from "../../api/actions";
import { splitCitations } from "../../ui/markdown";
import { describeChatError, findTrigger, pairAnswers, pickableAgents } from "./chat-logic";

const sources = [
  { n: 1, note_id: "note-1", title: "Rust ownership" },
  { n: 2, note_id: "note-2", title: "Borrowing" },
];

describe("splitCitations", () => {
  it("turns known [n] into citations and keeps the text around them", () => {
    const parts = splitCitations("Moves [1] and borrows [2].", sources);
    expect(parts.map((p) => p.kind)).toEqual(["text", "cite", "text", "cite", "text"]);
    expect(parts[1]).toMatchObject({ kind: "cite", n: 1 });
  });

  it("leaves a number nobody gave as plain text", () => {
    expect(splitCitations("Made up [7].", sources)).toEqual([
      { kind: "text", text: "Made up [7]." },
    ]);
  });

  it("handles text with no citations and an unfinished one while streaming", () => {
    expect(splitCitations("Plain", sources)).toEqual([{ kind: "text", text: "Plain" }]);
    expect(splitCitations("Half [", sources)).toEqual([{ kind: "text", text: "Half [" }]);
    expect(splitCitations("", sources)).toEqual([]);
  });
});

describe("findTrigger", () => {
  it("finds @ and / words ending at the caret", () => {
    expect(findTrigger("@lib", 4)).toEqual({ char: "@", query: "lib", start: 0, end: 4 });
    expect(findTrigger("ask /sum", 8)).toEqual({ char: "/", query: "sum", start: 4, end: 8 });
    expect(findTrigger("hi @", 4)).toMatchObject({ char: "@", query: "" });
  });

  it("ignores URLs, emails and words that merely contain the characters", () => {
    expect(findTrigger("see https://x.dev/path", 22)).toBeNull();
    expect(findTrigger("me@example.com", 14)).toBeNull();
    expect(findTrigger("and/or", 6)).toBeNull();
    expect(findTrigger("@lib done", 9)).toBeNull();
  });

  it("only looks before the caret", () => {
    expect(findTrigger("@lib rest", 4)).toMatchObject({ query: "lib" });
  });
});

const agent = (id: string, tier: "yours" | "system", extra: Partial<AgentRecord> = {}) =>
  ({
    id,
    tier,
    enabled: true,
    error: null,
    unavailable_actions: [],
    yaml_text: "",
    spec: {
      id,
      name: id.toUpperCase(),
      description: "",
      profile: "fast",
      instructions: "x",
      allowed_actions: [],
      skills: [],
      chat: true,
    },
    ...extra,
  }) as AgentRecord;

describe("pickableAgents", () => {
  it("lists Yours first and hides off, broken and non-chat agents", () => {
    const list = [
      agent("librarian", "system"),
      agent("mine", "yours"),
      agent("off", "yours", { enabled: false }),
      agent("broken", "yours", { spec: null }),
    ];
    const noChat = agent("distiller", "system");
    if (noChat.spec) noChat.spec.chat = false;
    expect(pickableAgents([...list, noChat], "").map((a) => a.id)).toEqual(["mine", "librarian"]);
    expect(pickableAgents(list, "lib").map((a) => a.id)).toEqual(["librarian"]);
  });
});

describe("describeChatError", () => {
  it("reads the server's problem and its code", () => {
    const body = JSON.stringify({
      detail: "the 'fast' model profile is not set up yet",
      code: "model_unavailable",
    });
    expect(describeChatError(new Error(body))).toEqual({
      message: "the 'fast' model profile is not set up yet",
      code: "model_unavailable",
    });
  });

  it("falls back to plain words", () => {
    expect(describeChatError(new TypeError("Failed to fetch")).code).toBe("network");
    expect(describeChatError(new Error("")).message).toMatch(/could not be finished/);
    expect(describeChatError(new Error("boom")).message).toBe("boom");
  });
});

const stored = (id: string, role: "user" | "assistant"): ChatMessage =>
  ({
    id,
    role,
    text: id,
    sources: [],
    agent_id: null,
    run_id: null,
    seq: 1,
    created: "",
  }) as ChatMessage;

describe("pairAnswers", () => {
  it("pairs loaded answers by their stored id", () => {
    const paired = pairAnswers(
      [
        { id: "u1", role: "user" },
        { id: "a1", role: "assistant" },
      ],
      [stored("u1", "user"), stored("a1", "assistant")],
    );
    expect(paired.get("a1")?.id).toBe("a1");
  });

  it("gives streamed answers the stored ones nobody matched, in order", () => {
    const paired = pairAnswers(
      [
        { id: "a1", role: "assistant" },
        { id: "live-1", role: "assistant" },
        { id: "live-2", role: "assistant" },
      ],
      [stored("a1", "assistant"), stored("a2", "assistant"), stored("a3", "assistant")],
    );
    expect([paired.get("live-1")?.id, paired.get("live-2")?.id]).toEqual(["a2", "a3"]);
  });

  it("leaves a streamed answer unpaired until its stored copy arrives", () => {
    const paired = pairAnswers([{ id: "live-1", role: "assistant" }], [stored("u1", "user")]);
    expect(paired.size).toBe(0);
  });

  it("skips a stopped partial answer so later answers keep their own sources", () => {
    const paired = pairAnswers(
      [
        { id: "live-stopped", role: "assistant" },
        { id: "live-2", role: "assistant" },
      ],
      [stored("a2", "assistant")],
      new Set(["live-stopped"]),
    );
    expect(paired.has("live-stopped")).toBe(false);
    expect(paired.get("live-2")?.id).toBe("a2");
  });
});
