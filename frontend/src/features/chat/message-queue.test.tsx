import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ReactElement, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentRecord, ApprovalRecord, SkillRecord, ThreadDetail } from "../../api/actions";
import { ToastProvider } from "../../ui/toast";
import { agentKeys } from "../agents/queries";
import { UploadsProvider } from "./attachments";
import type { QueueState } from "./chat-logic";
import { ChatPage, validateChatSearch } from "./chat-page";
import { Conversation } from "./conversation";
import { chatKeys } from "./queries";
import { QueueProvider } from "./queue-store";

afterEach(() => vi.unstubAllGlobals());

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

const makeAgent = (id: string): AgentRecord =>
  ({
    id,
    tier: "system",
    enabled: true,
    error: null,
    unavailable_actions: [],
    yaml_text: "",
    spec: {
      id,
      name: id[0]?.toUpperCase() + id.slice(1),
      description: `${id} helps`,
      profile: "fast",
      instructions: "x",
      allowed_actions: [],
      skills: [],
      chat: true,
    },
  }) as AgentRecord;

const makeSkill = (id: string): SkillRecord =>
  ({
    id,
    tier: "system",
    error: null,
    body: "x",
    skill_md: "",
    resources: [],
    used_by: [],
    unavailable_actions: [],
    manifest: { name: id, description: `${id} skill`, allowed_actions: [] },
  }) as SkillRecord;

const AGENTS = [makeAgent("studiolo"), makeAgent("librarian")];
const SKILLS = [makeSkill("weekly-digest")];

/** Hands the queue to `ChatPage`'s parent-owned state the way the page does, so edits stick. */
function QueueHarness({ detail: shown, initial }: { detail: ThreadDetail; initial: QueueState }) {
  const [state, setState] = useState(initial);
  return (
    <Conversation
      detail={shown}
      agents={AGENTS}
      onStarterUsed={() => undefined}
      queue={state}
      onQueueChange={(update) => setState(update)}
    />
  );
}

const detail = (over: Partial<ThreadDetail> & { thread?: unknown } = {}): ThreadDetail =>
  ({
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
    ...over,
  }) as unknown as ThreadDetail;

const encoder = new TextEncoder();

type Turn = {
  url: string;
  text: string;
  aborted: boolean;
  push: (chunk: object) => void;
  end: () => void;
};

type Options = {
  approvals?: () => ApprovalRecord[];
  run?: () => unknown;
};

function stubServer(options: Options = {}) {
  const turns: Turn[] = [];
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  const actions: string[] = [];
  const runCalls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      const path = new URL(url, "http://localhost").pathname;
      if (path.startsWith("/api/actions/")) {
        const action = path.replace("/api/actions/", "");
        actions.push(action);
        if (action === "settings.chat.get") return Response.json({ show_thinking: true });
        if (action === "skills.list") return Response.json({ skills: SKILLS, trashed: [] });
        if (action === "approvals.list") {
          return Response.json({ approvals: options.approvals?.() ?? [] });
        }
        if (action === "runs.get") {
          const bodyText =
            input instanceof Request ? await input.clone().text() : String(init?.body ?? "");
          const body = JSON.parse(bodyText || "{}") as { id?: string };
          if (body.id) runCalls.push(body.id);
          return Response.json(options.run?.() ?? RUN);
        }
        return Response.json({});
      }
      if (path === "/api/chat/stream") {
        // Not a chat stream: let the route handlers own other endpoints.
        return Response.json({}, { status: 404 });
      }
      const bodyText =
        input instanceof Request ? await input.clone().text() : String(init?.body ?? "");
      const body = JSON.parse(bodyText || "{}") as Record<string, unknown>;
      requests.push({ url, body });
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const last = messages[messages.length - 1] as
        | { parts?: { type: string; text?: string }[] }
        | undefined;
      const text = last?.parts?.find((p) => p.type === "text")?.text ?? "";
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const turn: Turn = {
        url,
        text,
        aborted: false,
        push: (chunk) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`)),
        end: () => {
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        },
      };
      turns.push(turn);
      const stream = new ReadableStream<Uint8Array>({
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
      return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
    }),
  );
  return { turns, requests, actions, runCalls };
}

function answer(turn: Turn, text: string, id = "a1") {
  act(() => {
    turn.push({ type: "start", messageId: id });
    turn.push({ type: "text-start", id: `x-${id}` });
    turn.push({ type: "text-delta", id: `x-${id}`, delta: text });
    turn.push({ type: "text-end", id: `x-${id}` });
    turn.push({ type: "finish" });
    turn.end();
  });
}

function fail(turn: Turn) {
  act(() => {
    turn.push({ type: "start", messageId: "a-err" });
    turn.push({ type: "error", errorText: "The provider is down." });
  });
}

function mount(
  ui: ReactElement,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  const root = createRootRoute({ component: () => ui });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { client };
}

function show(detailValue: ThreadDetail = detail()) {
  return mount(
    <Conversation detail={detailValue} agents={AGENTS} onStarterUsed={() => undefined} />,
  );
}

async function ready(detailValue: ThreadDetail = detail()) {
  const mounted = show(detailValue);
  await screen.findByRole("combobox", { name: "Message" });
  return mounted;
}

const box = () => screen.getByRole("combobox", { name: "Message" });
const queue = () => screen.getByRole("region", { name: "Queued messages" });

function type(text: string) {
  fireEvent.change(box(), { target: { value: text, selectionStart: text.length } });
}

function enter() {
  fireEvent.keyDown(box(), { key: "Enter" });
}

async function ask(text: string) {
  type(text);
  enter();
}

function pickAgent(query: string) {
  type(`@${query}`);
  fireEvent.mouseDown(screen.getAllByRole("option")[0] as HTMLElement);
}

function pickSkill(query: string) {
  type(`/${query}`);
  fireEvent.mouseDown(screen.getAllByRole("option")[0] as HTMLElement);
}

/** A router whose root holds the window queue above the routes, like the app shell. */
function routedChat(initial: string) {
  const stream = stubServer();
  const threads = ["a", "b"].map((id) => ({
    id,
    title: `Chat ${id}`,
    agent_id: "studiolo",
    tainted: false,
    created: "x",
    updated: "x",
    deleted_at: null,
  }));
  const baseFetch = globalThis.fetch as typeof fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      const path = new URL(url, "http://localhost").pathname;
      if (path.startsWith("/api/actions/")) {
        const action = path.replace("/api/actions/", "");
        if (action === "chat.threads.list") return Response.json({ threads, trashed: [] });
        if (action === "chat.threads.get") {
          const body = JSON.parse(
            input instanceof Request ? await input.clone().text() : String(init?.body ?? "{}"),
          ) as { id: string };
          return Response.json(detail({ thread: threads.find((t) => t.id === body.id) }));
        }
        if (action === "chat.threads.delete") {
          const body = JSON.parse(
            input instanceof Request ? await input.clone().text() : String(init?.body ?? "{}"),
          ) as { id: string };
          const at = threads.findIndex((t) => t.id === body.id);
          if (at >= 0) threads.splice(at, 1);
          return Response.json({});
        }
        if (action === "chat.files.list") return Response.json({ files: [] });
        if (action === "agents.list") {
          return Response.json({ agents: AGENTS, trashed: [], grantable: [] });
        }
        if (action === "skills.list") {
          return Response.json({ skills: SKILLS, trashed: [], grantable: [] });
        }
      }
      return baseFetch(input, init);
    }),
  );
  const root = createRootRoute({
    component: () => (
      <ToastProvider>
        <UploadsProvider>
          <QueueProvider>
            <Outlet />
          </QueueProvider>
        </UploadsProvider>
      </ToastProvider>
    ),
  });
  const chat = createRoute({
    getParentRoute: () => root,
    path: "/chat",
    validateSearch: validateChatSearch,
    component: ChatPage,
  });
  const library = createRoute({
    getParentRoute: () => root,
    path: "/library",
    component: () => <p>Library view</p>,
  });
  const router = createRouter({
    routeTree: root.addChildren([chat, library]),
    history: createMemoryHistory({ initialEntries: [initial] }),
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { stream, router };
}

function queuedWindowCount() {
  return (window as Window & { __studioloQueuedMessages?: number }).__studioloQueuedMessages;
}

describe("message queue", () => {
  it("queues a message on Enter during an answer, shows it as not sent yet and keeps typing", async () => {
    const { turns } = stubServer();
    await ready();
    await ask("first question");
    await waitFor(() => expect(turns).toHaveLength(1));

    await ask("follow up while writing");
    expect(queue()).toBeInTheDocument();
    const item = within(queue()).getByRole("listitem");
    expect(item).toHaveTextContent("follow up while writing");
    expect(item).toHaveTextContent("Not sent yet");
    expect(box()).toHaveValue("");

    // The box is free for the next thought while the answer is still streaming.
    type("still typing");
    expect(box()).toHaveValue("still typing");
    expect(turns).toHaveLength(1);
  });

  it("sends queued messages one at a time, in order, each with its own agent and skill", async () => {
    const { turns, requests } = stubServer();
    await ready();
    await ask("first question");
    await waitFor(() => expect(turns).toHaveLength(1));

    pickSkill("week");
    type("with the skill");
    enter();
    pickAgent("lib");
    await ask("with the librarian");
    expect(within(queue()).getAllByRole("listitem")).toHaveLength(2);

    answer(turns[0] as Turn, "First answer.");
    await waitFor(() => expect(turns).toHaveLength(2));
    const second = turns[1] as Turn;
    expect(second.text).toBe("with the skill");
    expect(new URL(second.url, "http://localhost").searchParams.get("skill")).toBe("weekly-digest");
    expect(new URL(second.url, "http://localhost").searchParams.get("agent")).toBe("studiolo");
    // The next waits until this answer is done.
    expect(turns).toHaveLength(2);

    answer(second, "Second answer.");
    await waitFor(() => expect(turns).toHaveLength(3));
    const third = turns[2] as Turn;
    expect(third.text).toBe("with the librarian");
    expect(new URL(third.url, "http://localhost").searchParams.get("agent")).toBe("librarian");
    expect(new URL(third.url, "http://localhost").searchParams.get("skill")).toBeNull();
    expect(requests).toHaveLength(3);
    answer(third, "Third answer.");
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Queued messages" })).toBeNull(),
    );
  });

  it("holds at most five queued messages in a chat", async () => {
    const { turns } = stubServer();
    await ready();
    await ask("first question");
    await waitFor(() => expect(turns).toHaveLength(1));
    for (let i = 1; i <= 5; i += 1) await ask(`queued ${i}`);
    expect(within(queue()).getAllByRole("listitem")).toHaveLength(5);
    expect(within(queue()).getByText(/At most 5 messages can wait/)).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("status")
          .some((el) => el.textContent?.includes("At most 5 messages can wait")),
      ).toBe(true),
    );

    type("one too many");
    enter();
    expect(box()).toHaveValue("one too many");
    expect(within(queue()).getAllByRole("listitem")).toHaveLength(5);
  });

  it("edits a queued message back into the box and removes another", async () => {
    const { turns } = stubServer();
    await ready();
    await ask("first question");
    await waitFor(() => expect(turns).toHaveLength(1));

    pickSkill("week");
    pickAgent("lib");
    type("fix me");
    enter();
    await ask("drop me");
    const items = within(queue()).getAllByRole("listitem");
    expect(items).toHaveLength(2);

    const dropRow = items.find((li) => li.textContent?.includes("drop me")) as HTMLElement;
    fireEvent.click(
      within(dropRow).getByRole("button", { name: "Remove queued message: drop me" }),
    );
    expect(within(queue()).getAllByRole("listitem")).toHaveLength(1);

    const fixRow = within(queue()).getByRole("listitem");
    fireEvent.click(within(fixRow).getByRole("button", { name: "Edit queued message: fix me" }));
    expect(screen.queryByRole("region", { name: "Queued messages" })).toBeNull();
    await waitFor(() => expect(box()).toHaveValue("fix me"));
    expect(screen.getByText("Using")).toBeInTheDocument();
    expect(screen.getByText("/weekly-digest", { selector: ".tok" })).toBeInTheDocument();
    expect(screen.getByText("Answers from").textContent).toContain("@Librarian");
  });

  it("sends a message now: stops the current answer and sends it first", async () => {
    const { turns } = stubServer();
    await ready();
    await ask("first question");
    await waitFor(() => expect(turns).toHaveLength(1));
    act(() => {
      (turns[0] as Turn).push({ type: "start", messageId: "a1" });
      (turns[0] as Turn).push({ type: "text-start", id: "x1" });
      (turns[0] as Turn).push({ type: "text-delta", id: "x1", delta: "Half written." });
    });
    await screen.findByText("Half written.");

    await ask("urgent");
    await ask("later");
    const urgentRow = within(queue())
      .getAllByRole("listitem")
      .find((li) => li.textContent?.includes("urgent")) as HTMLElement;
    fireEvent.click(within(urgentRow).getByRole("button", { name: "Send now: urgent" }));

    await waitFor(() => expect((turns[0] as Turn).aborted).toBe(true));
    await waitFor(() => expect(turns).toHaveLength(2));
    expect((turns[1] as Turn).text).toBe("urgent");
    expect(within(queue()).getAllByRole("listitem")).toHaveLength(1);
    expect(within(queue()).getByRole("listitem")).toHaveTextContent("later");

    answer(turns[1] as Turn, "Urgent answer.", "a2");
    await waitFor(() => expect(turns).toHaveLength(3));
    expect((turns[2] as Turn).text).toBe("later");
  });

  it("pauses after Stop and sends nothing until Resume", async () => {
    const { turns } = stubServer();
    await ready();
    await ask("first question");
    await waitFor(() => expect(turns).toHaveLength(1));
    await ask("after stop");

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    const pause = within(queue()).getByRole("status");
    await waitFor(() =>
      expect(pause).toHaveTextContent("Stopped. Resume to send the queued messages."),
    );
    expect(pause).toBeVisible();
    expect(turns).toHaveLength(1);

    // Typing while paused joins the queue; nothing is sent.
    await ask("typed later");
    expect(within(queue()).getAllByRole("listitem")).toHaveLength(2);
    expect(turns).toHaveLength(1);

    expect(pause).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(turns).toHaveLength(2));
    expect((turns[1] as Turn).text).toBe("after stop");
  });

  it("pauses after a failed answer until Resume", async () => {
    const { turns } = stubServer();
    await ready();
    await ask("first question");
    await waitFor(() => expect(turns).toHaveLength(1));
    await ask("after failure");

    fail(turns[0] as Turn);
    await waitFor(() =>
      expect(within(queue()).getByRole("status")).toHaveTextContent(
        "The last answer failed. Resume to send the queued messages.",
      ),
    );
    expect(turns).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(turns).toHaveLength(2));
    expect((turns[1] as Turn).text).toBe("after failure");
  });

  it("pauses while a question waits (the box stays held) and resumes when answered", async () => {
    const { turns, requests } = stubServer();
    const asking = detail({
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
    });
    const queued: QueueState = {
      items: [{ id: "q1", text: "send after the answer", agentId: "studiolo" }],
      pause: null,
    };
    mount(<QueueHarness detail={asking} initial={queued} />);

    expect(await screen.findByText("Which colour?")).toBeInTheDocument();
    expect(box()).toBeDisabled();
    expect(within(queue()).getByRole("listitem")).toHaveTextContent("send after the answer");
    expect(within(queue()).getByRole("status")).toHaveTextContent(
      "Answer the question above to carry on.",
    );
    expect(turns).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Blue" }));
    await waitFor(() => expect(turns).toHaveLength(1));
    const answered = requests[0]?.body as { answer?: { choices?: string[] } } | undefined;
    expect(answered?.answer?.choices).toEqual(["Blue"]);
    // Still waiting for the answer run to finish before the queue sends.
    expect(turns).toHaveLength(1);
    answer(turns[0] as Turn, "Blue it is.");
    await waitFor(() => expect(turns).toHaveLength(2));
    expect((turns[1] as Turn).text).toBe("send after the answer");
  });

  it("waits when the reloaded thread cache holds a question before the page renders it", async () => {
    const { turns } = stubServer();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // A finished turn's reload fills the query cache before the page passes the new thread to
    // the conversation; the queue must still see the question the turn left waiting.
    client.setQueryData(
      chatKeys.thread("t1"),
      detail({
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
      }),
    );
    const queued: QueueState = {
      items: [{ id: "q2", text: "after the answer", agentId: "studiolo" }],
      pause: null,
    };
    mount(<QueueHarness detail={detail()} initial={queued} />, client);

    await waitFor(() =>
      expect(within(queue()).getByRole("status")).toHaveTextContent(
        "Answer the question above to carry on.",
      ),
    );
    expect(within(queue()).getByRole("listitem")).toHaveTextContent("after the answer");
    expect(box()).toBeDisabled();
    expect(turns).toHaveLength(0);
  });

  it("pauses while an approval waits and resumes when the approval is decided", async () => {
    let pending: ApprovalRecord[] = [
      {
        id: "ap1",
        status: "pending",
        action: "board.tasks.update",
        input: {},
        tainted: false,
      } as ApprovalRecord,
    ];
    const withAnswer = detail({
      messages: [
        {
          id: "m1",
          seq: 1,
          role: "assistant",
          text: "",
          agent_id: "studiolo",
          run_id: "r1",
          sources: [],
          created: "x",
        },
      ],
    });
    const { turns } = stubServer({
      approvals: () => pending,
      run: () => ({
        ...RUN,
        step_log: [{ n: 1, kind: "approval", name: "board.tasks.update", detail: "ap1" }],
      }),
    });
    const mounted = mount(
      <Conversation detail={withAnswer} agents={AGENTS} onStarterUsed={() => undefined} />,
    );
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Message" })).toBeEnabled());
    await waitFor(() => expect(turns).toHaveLength(0));

    // The box still types, but nothing is sent while an approval waits: it joins the queue.
    await ask("after approval");
    expect(within(queue()).getByRole("listitem")).toHaveTextContent("after approval");
    await waitFor(() =>
      expect(within(queue()).getByRole("status")).toHaveTextContent(
        "An approval is waiting for your decision.",
      ),
    );
    expect(turns).toHaveLength(0);

    pending = [];
    await act(async () => {
      await mounted.client.invalidateQueries({ queryKey: agentKeys.approvals });
    });
    await waitFor(() => expect(turns).toHaveLength(1));
    expect((turns[0] as Turn).text).toBe("after approval");
  });

  it("ignores an approval waiting in another chat", async () => {
    const { turns } = stubServer({
      approvals: () => [
        {
          id: "ap-other",
          status: "pending",
          action: "board.tasks.update",
          input: {},
          tainted: false,
        } as ApprovalRecord,
      ],
      run: () => ({
        ...RUN,
        step_log: [{ n: 1, kind: "approval", name: "board.tasks.update", detail: "ap-mine" }],
      }),
    });
    mount(
      <Conversation
        detail={detail({
          messages: [
            {
              id: "m1",
              seq: 1,
              role: "assistant",
              text: "An earlier answer.",
              agent_id: "studiolo",
              run_id: "r1",
              sources: [],
              created: "x",
            },
          ],
        })}
        agents={AGENTS}
        onStarterUsed={() => undefined}
      />,
    );
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Message" })).toBeEnabled());
    await waitFor(() => expect(screen.getByText("An earlier answer.")).toBeVisible());
    await ask("goes through here");
    await waitFor(() => expect(turns).toHaveLength(1));
    expect((turns[0] as Turn).text).toBe("goes through here");
  });

  it("pauses while the budget question waits and carries on once the owner answers it", async () => {
    const { turns, requests } = stubServer();
    const budgetQuestion = {
      id: "bq1",
      run_id: "rb1",
      call_id: "",
      question: "You reached this month's budget.",
      style: "buttons" as const,
      options: ["Send this one", "Allow until the end of the month"],
      answer: null,
      created: "x",
      answered_at: null,
      kind: "budget" as const,
      pending_text: "second message",
    };
    const holding = detail({
      messages: [
        {
          id: "m1",
          seq: 1,
          role: "user",
          text: "first question",
          agent_id: null,
          run_id: null,
          sources: [],
          created: "x",
        },
      ],
      questions: [budgetQuestion],
    });
    const queued: QueueState = {
      items: [{ id: "q2", text: "third message", agentId: "studiolo" }],
      pause: null,
    };
    mount(<QueueHarness detail={holding} initial={queued} />);

    // The budget question holds the message that hit the limit, and the queue waits without a
    // Resume button: only the question's two choices can move it on.
    const card = await screen.findByRole("region", { name: "You reached this month's budget." });
    expect(card).toBeInTheDocument();
    expect(within(card).getByText("second message")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Allow until the end of the month" })).toBeVisible();
    expect(within(queue()).getByRole("listitem")).toHaveTextContent("third message");
    expect(within(queue()).getByRole("status")).toHaveTextContent(
      "You reached this month's budget.",
    );
    expect(within(queue()).queryByRole("button", { name: "Resume" })).toBeNull();
    expect(box()).toBeDisabled();
    expect(turns).toHaveLength(0);

    // Allowing the rest of the month replays the held message, then the queue goes on.
    fireEvent.click(screen.getByRole("button", { name: "Allow until the end of the month" }));
    await waitFor(() => expect(turns).toHaveLength(1));
    const answered = requests[0]?.body as { answer?: { choices?: string[] } } | undefined;
    expect(answered?.answer?.choices).toEqual(["Allow until the end of the month"]);
    expect(turns).toHaveLength(1);
    answer(turns[0] as Turn, "Second answer.");
    await waitFor(() => expect(turns).toHaveLength(2));
    expect((turns[1] as Turn).text).toBe("third message");
    answer(turns[1] as Turn, "Third answer.");
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Queued messages" })).toBeNull(),
    );
  });

  it("keeps each chat's queue across a switch, paused, and asks before closing the window", async () => {
    const stream = stubServer();
    const threads = ["a", "b"].map((id) => ({
      id,
      title: `Chat ${id}`,
      agent_id: "studiolo",
      tainted: false,
      created: "x",
      updated: "x",
      deleted_at: null,
    }));
    const baseFetch = globalThis.fetch as typeof fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        const path = new URL(url, "http://localhost").pathname;
        if (path.startsWith("/api/actions/")) {
          const action = path.replace("/api/actions/", "");
          if (action === "chat.threads.list") return Response.json({ threads, trashed: [] });
          if (action === "chat.threads.get") {
            const body = JSON.parse(
              input instanceof Request ? await input.clone().text() : String(init?.body ?? "{}"),
            ) as { id: string };
            return Response.json(detail({ thread: threads.find((t) => t.id === body.id) }));
          }
          if (action === "chat.files.list") return Response.json({ files: [] });
          if (action === "agents.list") {
            return Response.json({ agents: AGENTS, trashed: [], grantable: [] });
          }
          if (action === "skills.list") {
            return Response.json({ skills: SKILLS, trashed: [], grantable: [] });
          }
        }
        return baseFetch(input, init);
      }),
    );

    const root = createRootRoute({
      component: () => (
        <ToastProvider>
          <UploadsProvider>
            <QueueProvider>
              <Outlet />
            </QueueProvider>
          </UploadsProvider>
        </ToastProvider>
      ),
    });
    const chat = createRoute({
      getParentRoute: () => root,
      path: "/chat",
      validateSearch: validateChatSearch,
      component: ChatPage,
    });
    const router = createRouter({
      routeTree: root.addChildren([chat]),
      history: createMemoryHistory({ initialEntries: ["/chat?thread=a"] }),
    });
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );

    await screen.findByRole("heading", { name: "Chat a" });
    await ask("first question");
    await waitFor(() => expect(stream.turns).toHaveLength(1));
    await ask("waiting in a");

    // Closing the window asks while a message waits.
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /^Chat b/ }));
    await screen.findByRole("heading", { name: "Chat b" });
    expect(screen.queryByRole("region", { name: "Queued messages" })).toBeNull();
    expect(stream.requests.filter((r) => r.url.includes("/chat/b/"))).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /^Chat a/ }));
    await screen.findByRole("heading", { name: "Chat a" });
    expect(within(queue()).getByRole("listitem")).toHaveTextContent("waiting in a");
    await waitFor(() =>
      expect(within(queue()).getByRole("status")).toHaveTextContent(
        "You switched chats. Resume to send the queued messages.",
      ),
    );
    expect(stream.requests.filter((r) => r.url.includes("/chat/a/"))).toHaveLength(1);

    fireEvent.click(within(queue()).getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(stream.turns).toHaveLength(2));
    expect(stream.turns[1]?.text).toBe("waiting in a");
    expect(stream.turns[1]?.url).toContain("/chat/a/");

    answer(stream.turns[1] as Turn, "Done.");
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Queued messages" })).toBeNull(),
    );
    const closed = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closed);
    expect(closed.defaultPrevented).toBe(false);
  });

  it("keeps every queue while the owner visits another screen", async () => {
    const { stream, router } = routedChat("/chat?thread=a");
    await screen.findByRole("heading", { name: "Chat a" });
    await ask("first question");
    await waitFor(() => expect(stream.turns).toHaveLength(1));
    await ask("stays while away");
    await ask("second waiting");
    expect(within(queue()).getAllByRole("listitem")).toHaveLength(2);

    router.history.push("/library");
    await screen.findByText("Library view");
    await waitFor(() => expect(queuedWindowCount()).toBe(2));
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    expect(stream.requests.filter((r) => r.url.includes("/chat/a/"))).toHaveLength(1);

    router.history.push("/chat?thread=a");
    await screen.findByRole("heading", { name: "Chat a" });
    expect(within(queue()).getAllByRole("listitem")).toHaveLength(2);
    expect(within(queue()).getByRole("status")).toHaveTextContent(
      "You switched chats. Resume to send the queued messages.",
    );
    expect(within(queue()).getByRole("button", { name: "Resume" })).toBeVisible();
    expect(stream.requests.filter((r) => r.url.includes("/chat/a/"))).toHaveLength(1);

    fireEvent.click(within(queue()).getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(stream.turns).toHaveLength(2));
    expect(stream.turns[1]?.text).toBe("stays while away");
    answer(stream.turns[1] as Turn, "First done.");
    await waitFor(() => expect(stream.turns).toHaveLength(3));
    expect(stream.turns[2]?.text).toBe("second waiting");
    answer(stream.turns[2] as Turn, "Second done.");
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Queued messages" })).toBeNull(),
    );
  });

  it("clears a deleted chat's queue and stops warning before closing", async () => {
    const { stream } = routedChat("/chat?thread=a");
    await screen.findByRole("heading", { name: "Chat a" });
    await ask("first question");
    await waitFor(() => expect(stream.turns).toHaveLength(1));
    await ask("waiting in deleted chat");
    await waitFor(() => expect(queuedWindowCount()).toBe(1));

    fireEvent.click(screen.getByRole("button", { name: "Delete Chat a" }));
    await screen.findByText("No chat open.");
    await waitFor(() => expect(queuedWindowCount()).toBe(0));
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /^Chat b/ }));
    await screen.findByRole("heading", { name: "Chat b" });
    expect(screen.queryByRole("region", { name: "Queued messages" })).toBeNull();
    expect(stream.requests.filter((r) => r.url.includes("/chat/b/"))).toHaveLength(0);
  });

  it("keeps queue item ids unique after leaving Chat and returning", async () => {
    const { stream, router } = routedChat("/chat?thread=a");
    await screen.findByRole("heading", { name: "Chat a" });
    await ask("first question");
    await waitFor(() => expect(stream.turns).toHaveLength(1));
    await ask("stays while away");
    await ask("second waiting");

    router.history.push("/library");
    await screen.findByText("Library view");
    router.history.push("/chat?thread=a");
    await screen.findByRole("heading", { name: "Chat a" });
    await waitFor(() =>
      expect(within(queue()).getByRole("status")).toHaveTextContent(
        "You switched chats. Resume to send the queued messages.",
      ),
    );

    await ask("third while paused");
    expect(within(queue()).getAllByRole("listitem")).toHaveLength(3);

    fireEvent.click(within(queue()).getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(stream.turns).toHaveLength(2));
    expect(stream.turns[1]?.text).toBe("stays while away");
    answer(stream.turns[1] as Turn, "First done.");
    await waitFor(() => expect(stream.turns).toHaveLength(3));
    expect(stream.turns[2]?.text).toBe("second waiting");
    answer(stream.turns[2] as Turn, "Second done.");
    await waitFor(() => expect(stream.turns).toHaveLength(4));
    expect(stream.turns[3]?.text).toBe("third while paused");
    answer(stream.turns[3] as Turn, "Third done.");
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Queued messages" })).toBeNull(),
    );
  });

  it("removes only one row when queue ids repeat after a remount", async () => {
    const { stream, router } = routedChat("/chat?thread=a");
    await screen.findByRole("heading", { name: "Chat a" });
    await ask("first question");
    await waitFor(() => expect(stream.turns).toHaveLength(1));
    await ask("stays while away");
    await ask("second waiting");

    router.history.push("/library");
    await screen.findByText("Library view");
    router.history.push("/chat?thread=a");
    await screen.findByRole("heading", { name: "Chat a" });
    await waitFor(() =>
      expect(within(queue()).getByRole("status")).toHaveTextContent(
        "You switched chats. Resume to send the queued messages.",
      ),
    );

    await ask("third while paused");
    fireEvent.click(
      within(queue()).getByRole("button", { name: "Remove queued message: stays while away" }),
    );
    const remaining = within(queue()).getAllByRole("listitem");
    expect(remaining).toHaveLength(2);
    expect(remaining[0]).toHaveTextContent("second waiting");
    expect(remaining[1]).toHaveTextContent("third while paused");
  });

  it("names each row's buttons after the message they act on", async () => {
    const { turns } = stubServer();
    await ready();
    await ask("first question");
    await waitFor(() => expect(turns).toHaveLength(1));
    await ask("first queued");
    await ask("second queued");
    const [firstRow, secondRow] = within(queue()).getAllByRole("listitem") as [
      HTMLElement,
      HTMLElement,
    ];
    expect(
      within(firstRow).getByRole("button", { name: "Edit queued message: first queued" }),
    ).toBeInTheDocument();
    expect(
      within(firstRow).getByRole("button", { name: "Remove queued message: first queued" }),
    ).toBeInTheDocument();
    expect(
      within(firstRow).getByRole("button", { name: "Send now: first queued" }),
    ).toBeInTheDocument();
    expect(
      within(secondRow).getByRole("button", { name: "Edit queued message: second queued" }),
    ).toBeInTheDocument();
    expect(
      within(secondRow).getByRole("button", { name: "Remove queued message: second queued" }),
    ).toBeInTheDocument();
    expect(
      within(secondRow).getByRole("button", { name: "Send now: second queued" }),
    ).toBeInTheDocument();
  });

  it("keeps the pause and full-queue announcements in live regions", async () => {
    const { turns } = stubServer();
    await ready();
    await ask("first question");
    await waitFor(() => expect(turns).toHaveLength(1));
    await ask("waiting");
    const status = within(queue()).getByRole("status");
    expect(status).toHaveTextContent("");

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() =>
      expect(status).toHaveTextContent("Stopped. Resume to send the queued messages."),
    );
    expect(within(queue()).getByRole("status")).toBe(status);
  });

  it("does not send a message removed after Send now", async () => {
    const { turns } = stubServer();
    await ready();
    await ask("first question");
    await waitFor(() => expect(turns).toHaveLength(1));
    await ask("send x");
    await ask("keep y");
    fireEvent.click(within(queue()).getByRole("button", { name: "Send now: send x" }));
    fireEvent.click(within(queue()).getByRole("button", { name: "Remove queued message: send x" }));
    await waitFor(() => expect((turns[0] as Turn).aborted).toBe(true));
    await waitFor(() =>
      expect(within(queue()).getByRole("status")).toHaveTextContent(
        "Stopped. Resume to send the queued messages.",
      ),
    );
    expect(turns).toHaveLength(1);
    expect(within(queue()).getByRole("listitem")).toHaveTextContent("keep y");
  });

  it("does not send a message edited after Send now", async () => {
    const { turns } = stubServer();
    await ready();
    await ask("first question");
    await waitFor(() => expect(turns).toHaveLength(1));
    await ask("send x");
    await ask("keep y");
    fireEvent.click(within(queue()).getByRole("button", { name: "Send now: send x" }));
    fireEvent.click(within(queue()).getByRole("button", { name: "Edit queued message: send x" }));
    await waitFor(() => expect((turns[0] as Turn).aborted).toBe(true));
    await waitFor(() =>
      expect(within(queue()).getByRole("status")).toHaveTextContent(
        "Stopped. Resume to send the queued messages.",
      ),
    );
    expect(turns).toHaveLength(1);
    await waitFor(() => expect(box()).toHaveValue("send x"));
    expect(within(queue()).getByRole("listitem")).toHaveTextContent("keep y");
  });

  it("keeps keyboard focus after Remove and Resume", async () => {
    const { turns } = stubServer();
    await ready();
    await ask("first question");
    await waitFor(() => expect(turns).toHaveLength(1));
    await ask("one");
    await ask("two");

    const removeOne = within(queue()).getByRole("button", {
      name: "Remove queued message: one",
    });
    removeOne.focus();
    fireEvent.click(removeOne);
    expect(
      within(queue()).getByRole("button", { name: "Remove queued message: two" }),
    ).toHaveFocus();
    fireEvent.click(within(queue()).getByRole("button", { name: "Remove queued message: two" }));
    expect(screen.queryByRole("region", { name: "Queued messages" })).toBeNull();
    expect(box()).toHaveFocus();

    await ask("three");
    await ask("four");
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    const resume = await within(queue()).findByRole("button", { name: "Resume" });
    resume.focus();
    fireEvent.click(resume);
    expect(box()).toHaveFocus();
  });

  it("moves focus to the next row after Send now", async () => {
    const { turns } = stubServer();
    await ready();
    await ask("first question");
    await waitFor(() => expect(turns).toHaveLength(1));
    await ask("one");
    await ask("two");
    const sendNow = within(queue()).getByRole("button", { name: "Send now: one" });
    sendNow.focus();
    fireEvent.click(sendNow);
    expect(within(queue()).getByRole("button", { name: "Send now: two" })).toHaveFocus();
  });

  it("keeps the composer draft when editing a queued message", async () => {
    const { turns } = stubServer();
    await ready();
    await ask("first question");
    await waitFor(() => expect(turns).toHaveLength(1));
    await ask("queued a");
    type("my draft");
    fireEvent.click(within(queue()).getByRole("button", { name: "Edit queued message: queued a" }));
    await waitFor(() => expect(box()).toHaveValue("queued a"));
    expect(within(queue()).getByRole("listitem")).toHaveTextContent("my draft");
    expect(turns).toHaveLength(1);
  });

  it("disables Send now while a question holds the queue and keeps the original order", async () => {
    const { turns, requests } = stubServer();
    const asking = detail({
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
    });
    const queued: QueueState = {
      items: [
        { id: "q-first", text: "first waiting", agentId: "studiolo" },
        { id: "q-second", text: "second waiting", agentId: "studiolo" },
      ],
      pause: null,
    };
    mount(<QueueHarness detail={asking} initial={queued} />);
    expect(await screen.findByText("Which colour?")).toBeInTheDocument();
    const sendSecond = within(queue()).getByRole("button", { name: "Send now: second waiting" });
    expect(sendSecond).toBeDisabled();
    fireEvent.click(sendSecond);
    expect(turns).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Blue" }));
    await waitFor(() => expect(turns).toHaveLength(1));
    const answered = requests[0]?.body as { answer?: { choices?: string[] } } | undefined;
    expect(answered?.answer?.choices).toEqual(["Blue"]);
    answer(turns[0] as Turn, "Blue it is.");
    await waitFor(() => expect(turns).toHaveLength(2));
    expect(turns[1]?.text).toBe("first waiting");
    answer(turns[1] as Turn, "First done.");
    await waitFor(() => expect(turns).toHaveLength(3));
    expect(turns[2]?.text).toBe("second waiting");
  });

  it("does not fetch saved runs for pending approvals while the queue is empty", async () => {
    const { runCalls, actions } = stubServer({
      approvals: () => [
        {
          id: "ap-elsewhere",
          status: "pending",
          action: "board.tasks.update",
          input: {},
          tainted: false,
        } as ApprovalRecord,
      ],
    });
    const messages = Array.from({ length: 12 }, (_, index) => ({
      id: `m${index + 1}`,
      seq: index + 1,
      role: "user" as const,
      text: "An earlier message.",
      agent_id: null,
      run_id: `r${index + 1}`,
      sources: [],
      created: "x",
    }));
    const { client } = mount(
      <Conversation
        detail={detail({ messages })}
        agents={AGENTS}
        onStarterUsed={() => undefined}
      />,
    );
    await waitFor(() => expect(actions).toContain("approvals.list"));
    await waitFor(() => expect(client.getQueryData(agentKeys.approvals)).toBeDefined());
    expect(runCalls).toEqual([]);
  });

  it("fetches only the newest runs when a queued message needs the approval check", async () => {
    const { runCalls } = stubServer({
      approvals: () => [
        {
          id: "ap-elsewhere",
          status: "pending",
          action: "board.tasks.update",
          input: {},
          tainted: false,
        } as ApprovalRecord,
      ],
    });
    const messages = Array.from({ length: 12 }, (_, index) => ({
      id: `m${index + 1}`,
      seq: index + 1,
      role: "user" as const,
      text: "An earlier message.",
      agent_id: null,
      run_id: `r${index + 1}`,
      sources: [],
      created: "x",
    }));
    const { client } = await ready(detail({ messages }));
    await waitFor(() => expect(client.getQueryData(agentKeys.approvals)).toBeDefined());
    await ask("goes through here");
    await waitFor(() => expect(runCalls).toHaveLength(10));
    expect(runCalls).not.toContain("r1");
    expect(runCalls).not.toContain("r2");
    expect(runCalls).toContain("r3");
    expect(runCalls).toContain("r12");
  });
});
