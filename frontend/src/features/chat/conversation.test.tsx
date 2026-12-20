import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentRecord, ThreadDetail } from "../../api/actions";
import { renderWithProviders } from "../../test/api-stub";
import { Conversation } from "./conversation";

afterEach(() => vi.unstubAllGlobals());

const detail = {
  thread: {
    id: "t1",
    title: "A chat",
    agent_id: "studiolo",
    tainted: false,
    created: "x",
    updated: "x",
    deleted_at: null,
  },
  messages: [],
  questions: [],
} as unknown as ThreadDetail;

const encoder = new TextEncoder();

const RUN = {
  id: "r1",
  trigger: "chat",
  status: "succeeded",
  agent_id: "studiolo",
  subject: "t1",
  model_profile: "fast",
  steps: 0,
  input_tokens: 0,
  output_tokens: 0,
  started_at: "x",
  finished_at: "x",
  error: null,
  step_log: [],
};

/** A chat endpoint the test drives by hand: it sends what the test pushes and ends when aborted. */
function stubStream(actions: Record<string, unknown> = {}) {
  const turns: { push: (chunk: object) => void; end: () => void; aborted: boolean }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      const path = new URL(url, "http://localhost").pathname;
      if (path.endsWith("/runs.get")) return Response.json(RUN);
      if (path.startsWith("/api/actions/")) {
        const action = path.replace("/api/actions/", "");
        if (action in actions) return Response.json(actions[action]);
        return Response.json(
          action === "settings.chat.get" ? { show_thinking: true } : { skills: [] },
        );
      }
      if (!path.startsWith("/api/chat/")) return Response.json({ skills: [] });
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const turn = {
        aborted: false,
        push: (chunk: object) =>
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`)),
        end: () => {
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        },
      };
      turns.push(turn);
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          controller = c;
        },
      });
      signal?.addEventListener("abort", () => {
        turn.aborted = true;
        try {
          controller.error(new DOMException("aborted", "AbortError"));
        } catch {
          // already closed
        }
      });
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    }),
  );
  return turns;
}

const agents = [] as AgentRecord[];

function show(shown: ThreadDetail = detail) {
  return renderWithProviders(
    <Conversation detail={shown} agents={agents} onStarterUsed={() => undefined} />,
  );
}

async function ask(text: string) {
  const box = await screen.findByRole("combobox", { name: "Message" });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
}

describe("Conversation: a turn with thinking", () => {
  it("shows the temporary compaction status until the assistant starts answering", async () => {
    const turns = stubStream();
    show();
    await ask("Keep going");
    await waitFor(() => expect(turns).toHaveLength(1));
    const first = turns[0];
    first?.push({ type: "start", messageId: "a1" });
    first?.push({ type: "data-chat-status", data: { phase: "compacting" }, transient: true });
    expect(await screen.findByText("Tidying up this chat…")).toBeInTheDocument();
    expect(screen.getByText("Keep going")).toBeInTheDocument();

    first?.push({ type: "data-chat-status", data: { phase: "answering" }, transient: true });
    first?.push({ type: "text-start", id: "x1" });
    first?.push({ type: "text-delta", id: "x1", delta: "Here is the answer." });
    first?.push({ type: "text-end", id: "x1" });
    first?.push({ type: "finish" });
    first?.end();
    expect(await screen.findByText("Here is the answer.")).toBeInTheDocument();
    expect(screen.queryByText("Tidying up this chat…")).toBeNull();
  });

  it("shows Stop only while working, folds when the answer starts, and the next turn works", async () => {
    const turns = stubStream();
    show();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();

    await ask("what is due?");
    // At once, before anything has come back: Thinking with a clock, and a Stop button.
    expect(await screen.findByText("Thinking")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();

    await waitFor(() => expect(turns).toHaveLength(1));
    const first = turns[0];
    first?.push({ type: "start", messageId: "a1" });
    first?.push({ type: "reasoning-start", id: "r1" });
    first?.push({ type: "reasoning-delta", id: "r1", delta: "Looking at the Board first." });
    expect(await screen.findByText(/Looking at the Board first/)).toBeInTheDocument();
    first?.push({
      type: "tool-input-available",
      toolCallId: "c1",
      toolName: "board_tasks_list",
      input: {},
    });
    first?.push({
      type: "tool-output-available",
      toolCallId: "c1",
      output: '{"tasks":[{"title":"A"},{"title":"B"}]}',
    });
    expect(await screen.findByText("Looked at your Board")).toBeInTheDocument();
    expect(screen.getByText(/found 2 tasks/)).toBeInTheDocument();

    first?.push({ type: "text-start", id: "x1" });
    first?.push({ type: "text-delta", id: "x1", delta: "Two things are due." });
    // The answer started: the box folds.
    expect(await screen.findByText(/Thought for \d+ seconds?, used 1 tool/)).toBeInTheDocument();
    expect(screen.queryByText("Looked at your Board")).toBeNull();
    expect(screen.getByText("Two things are due.")).toBeInTheDocument();

    // Stop ends the turn: the partial answer is marked, the input works and the next turn runs.
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(first?.aborted).toBe(true));
    expect(await screen.findByText(/Stopped before the end/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();

    await ask("and then?");
    await waitFor(() => expect(turns).toHaveLength(2));
    const second = turns[1];
    second?.push({ type: "start", messageId: "a2" });
    second?.push({ type: "text-start", id: "x2" });
    second?.push({ type: "text-delta", id: "x2", delta: "Second answer." });
    second?.push({ type: "text-end", id: "x2" });
    second?.push({ type: "finish" });
    second?.end();
    expect(await screen.findByText("Second answer.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });

  it("marks a turn stopped while it was still thinking", async () => {
    const turns = stubStream();
    show();
    await ask("anything?");
    await waitFor(() => expect(turns).toHaveLength(1));
    turns[0]?.push({ type: "start", messageId: "a1" });
    turns[0]?.push({ type: "reasoning-start", id: "r1" });
    await waitFor(() => expect(screen.getByText("Thinking")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByText(/Stopped after \d+ seconds?/)).toBeInTheDocument();
    expect(screen.queryByText("Thinking")).toBeNull();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });

  it("announces the work and moves focus back to the message box after Stop", async () => {
    const turns = stubStream();
    show();
    await ask("anything?");
    await waitFor(() => expect(turns).toHaveLength(1));
    await waitFor(() => expect(document.querySelector(".sr")).toHaveTextContent("Working."));
    turns[0]?.push({ type: "start", messageId: "a1" });
    turns[0]?.push({ type: "text-start", id: "x1" });
    turns[0]?.push({ type: "text-delta", id: "x1", delta: "Partial." });
    await screen.findByText("Partial.");
    // Streamed words are not announced.
    expect(document.querySelector(".sr")).toHaveTextContent("Working.");

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(screen.getByRole("combobox", { name: "Message" })).toHaveFocus();
    await waitFor(() => expect(document.querySelector(".sr")).toHaveTextContent("Stopped."));
  });

  it("says it was stopped when Stop is pressed before the reply has begun", async () => {
    const turns = stubStream();
    show();
    await ask("anything?");
    await waitFor(() => expect(turns).toHaveLength(1)); // sent, nothing back yet
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    expect(await screen.findByText(/Stopped after \d+ seconds?/)).toBeInTheDocument();
    expect(screen.getByText(/Stopped before the end/)).toBeInTheDocument();
    expect(screen.queryByText("Thinking")).toBeNull();
    // A stopped turn with nothing inside has no toggle that opens an empty body.
    expect(screen.queryByRole("button", { name: /Stopped after/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });

  it("hides the thinking box and its words when show thinking is off", async () => {
    const turns = stubStream({ "settings.chat.get": { show_thinking: false } });
    show();
    await ask("anything?");
    await waitFor(() => expect(turns).toHaveLength(1));
    // The settings load before anything streams; once loaded the box is gone even while working.
    await waitFor(() => expect(screen.queryByText("Thinking")).toBeNull());
    const first = turns[0];
    first?.push({ type: "start", messageId: "a1" });
    first?.push({ type: "reasoning-start", id: "r1" });
    first?.push({ type: "reasoning-delta", id: "r1", delta: "Hidden working." });
    first?.push({ type: "text-start", id: "x1" });
    first?.push({ type: "text-delta", id: "x1", delta: "Visible answer." });
    first?.push({ type: "text-end", id: "x1" });
    first?.push({ type: "finish" });
    first?.end();
    expect(await screen.findByText("Visible answer.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "What the agent did" })).toBeNull();
    expect(screen.queryByText("Hidden working.")).toBeNull();
    expect(screen.queryByText(/Thought/)).toBeNull();
  });

  it("keeps the thinking box hidden until the show-thinking setting is known", async () => {
    let release: ((value: { show_thinking: boolean }) => void) | undefined;
    const settings = new Promise<{ show_thinking: boolean }>((resolve) => {
      release = resolve;
    });
    const turns = stubStream();
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: Request | string | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (new URL(url, "http://localhost").pathname.endsWith("/settings.chat.get")) {
        return Response.json(await settings);
      }
      return real(input, init);
    });
    show();
    await ask("anything?");
    await waitFor(() => expect(turns).toHaveLength(1));
    const first = turns[0];
    first?.push({ type: "start", messageId: "a1" });
    first?.push({ type: "reasoning-start", id: "r1" });
    first?.push({ type: "reasoning-delta", id: "r1", delta: "Hidden working." });
    first?.push({ type: "text-start", id: "x1" });
    first?.push({ type: "text-delta", id: "x1", delta: "Visible answer." });
    expect(await screen.findByText("Visible answer.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "What the agent did" })).toBeNull();
    expect(screen.queryByText("Hidden working.")).toBeNull();

    release?.({ show_thinking: false });
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "What the agent did" })).toBeNull(),
    );
  });

  it("announces that the turn failed instead of staying on Working", async () => {
    const turns = stubStream();
    show();
    await ask("anything?");
    await waitFor(() => expect(turns).toHaveLength(1));
    await waitFor(() => expect(document.querySelector(".sr")).toHaveTextContent("Working."));
    turns[0]?.push({ type: "start", messageId: "a1" });
    turns[0]?.push({ type: "error", errorText: "The provider is down." });
    await waitFor(() => expect(document.querySelector(".sr")).toHaveTextContent("Failed."));
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });
});

describe("Conversation: a question waits for its answer", () => {
  const asking = {
    ...detail,
    messages: [
      {
        id: "m1",
        seq: 1,
        role: "user",
        text: "Paint something",
        agent_id: null,
        run_id: null,
        sources: [],
        created: "x",
      },
      {
        id: "m2",
        seq: 2,
        role: "assistant",
        text: "",
        agent_id: "studiolo",
        run_id: "r1",
        sources: [],
        created: "x",
      },
    ],
    questions: [
      {
        id: "q1",
        run_id: "r1",
        call_id: "call_1",
        question: "Which colour?",
        style: "buttons",
        options: ["Red", "Blue"],
        answer: null,
        created: "x",
        answered_at: null,
      },
    ],
  } as unknown as ThreadDetail;

  it("shows the card after a reload, holds the message box, and resumes with the answer", async () => {
    const turns = stubStream();
    const sent: { body: string }[] = [];
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: Request | string | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/api/chat/")) {
        const body = input instanceof Request ? await input.clone().text() : String(init?.body);
        sent.push({ body });
      }
      return real(input, init);
    });
    show(asking);

    expect(await screen.findByText("Which colour?")).toBeInTheDocument();
    const box = screen.getByRole("combobox", { name: "Message" });
    expect(box).toBeDisabled();
    const note = screen.getByText("Answer the question above to carry on.");
    expect(note).toBeVisible();
    expect(box).toHaveAttribute("aria-describedby", note.id);

    fireEvent.click(screen.getByRole("button", { name: "Blue" }));
    // The card folds at once; the owner's answer is not shown as a message of their own.
    expect(await screen.findByText("You answered: Blue")).toBeInTheDocument();
    expect(screen.queryByText("answer")).toBeNull();
    await waitFor(() => expect(turns).toHaveLength(1));
    const request = JSON.parse(sent[0]?.body ?? "{}");
    expect(request.answer).toEqual({
      question_id: "q1",
      choices: ["Blue"],
      text: "",
      you_decide: false,
    });
    expect(request.messages).toEqual([]);

    turns[0]?.push({ type: "start", messageId: "a9" });
    turns[0]?.push({ type: "text-start", id: "x1" });
    turns[0]?.push({ type: "text-delta", id: "x1", delta: "Blue it is." });
    expect(await screen.findByText("Blue it is.")).toBeInTheDocument();
  });

  it("shows the card again when the answer did not get through", async () => {
    const turns = stubStream();
    show(asking);
    fireEvent.click(await screen.findByRole("button", { name: "Red" }));
    await waitFor(() => expect(turns).toHaveLength(1));
    turns[0]?.push({ type: "start", messageId: "a1" });
    turns[0]?.push({ type: "error", errorText: "The provider is down." });
    expect(await screen.findByRole("button", { name: "Red" })).toBeInTheDocument();
    expect(screen.queryByText(/You answered/)).toBeNull();
  });
});
