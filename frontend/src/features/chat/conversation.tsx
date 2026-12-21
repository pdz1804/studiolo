import { useChat } from "@ai-sdk/react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { DefaultChatTransport } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type AgentRecord,
  api,
  type ChatQuestion,
  type QuestionAnswer,
  type ThreadDetail,
} from "../../api/actions";
import { agentKeys, refreshAgents, useApprovals } from "../agents/queries";
import { useChatSettings } from "../settings/queries";
import { useSkills } from "../skills/queries";
import {
  chatStreamPhase,
  describeChatError,
  dropQueued,
  EMPTY_QUEUE,
  enqueueMessage,
  MAX_QUEUED,
  pairAnswers,
  type QueuedMessage,
  type QueuePause,
  type QueueState,
  queueFullText,
  queuePauseText,
  toUiMessages,
} from "./chat-logic";
import { Composer } from "./composer";
import { MessageQueue } from "./message-queue";
import { MessageView } from "./message-view";
import { chatKeys, refreshThreads } from "./queries";
import { QuestionCard } from "./question-card";
import { ASK_TOOL, waitingQuestion } from "./questions";
import { newQueuedId } from "./queue-store";
import { ThinkingBox } from "./thinking-box";

/** The opening question for a "Test run" from the Agents screen. */
export const TEST_RUN_PROMPT = "Introduce yourself in two sentences and say what you can do.";

type Props = {
  detail: ThreadDetail;
  agents: AgentRecord[];
  /** Sent once when the thread is empty (a test run), then cleared by the caller. */
  starter?: string;
  onStarterUsed: () => void;
  onOpenFullResult?: (runId: string, step: number) => void;
  /** The chat's waiting queue, kept by the page so it survives switching chats. */
  queue?: QueueState;
  onQueueChange?: (update: (previous: QueueState) => QueueState) => void;
};

/**
 * One thread. The AI SDK's `useChat` reads the live Server-Sent Events from
 * `/api/chat/{thread}/stream`; only the newest message is sent, because the thread's history lives
 * on the server. When an answer ends the stored thread is reloaded, which brings the sources and
 * the run trace.
 */
export function Conversation({
  detail,
  agents,
  starter,
  onStarterUsed,
  onOpenFullResult,
  queue: queueProp,
  onQueueChange,
}: Props) {
  const client = useQueryClient();
  const threadId = detail.thread.id;
  const [agentId, setAgentId] = useState(detail.thread.agent_id);
  const agentRef = useRef(agentId);
  agentRef.current = agentId;
  const skills = useSkills();
  const chatSettings = useChatSettings();
  const approvals = useApprovals();
  const showThinking = chatSettings.data?.show_thinking === true;
  // Who answers and the /skill picked for the next request, read by the transport at send time.
  const pendingSend = useRef<{ agentId: string; skill?: string } | undefined>(undefined);
  const [localQueue, setLocalQueue] = useState<QueueState>(EMPTY_QUEUE);
  const queue = queueProp ?? localQueue;
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const onQueueChangeRef = useRef(onQueueChange);
  onQueueChangeRef.current = onQueueChange;
  const changeQueue = useCallback((update: (previous: QueueState) => QueueState) => {
    if (onQueueChangeRef.current) onQueueChangeRef.current(update);
    else setLocalQueue(update);
  }, []);
  const sendNowRef = useRef<QueuedMessage | null>(null);
  const sendingQueue = useRef(false);
  const alive = useRef(true);
  // A finished turn is reloaded before the queue looks at what comes next: the reload carries any
  // question or approval the turn left waiting, which must pause the queue.
  const checkingDetail = useRef(false);
  const [detailChecks, setDetailChecks] = useState(0);
  const prefillRun = useRef(0);
  const [prefill, setPrefill] = useState<{
    text: string;
    skill?: string;
    agentId?: string;
    nonce: number;
  } | null>(null);
  const draftRef = useRef<{ text: string; skill?: string } | null>(null);
  // The answer to a waiting question, sent by the next request instead of a message.
  const answerRef = useRef<(QuestionAnswer & { question_id: string }) | undefined>(undefined);
  // Set while the run that takes the answer is starting, before `busy` turns true.
  const answerInFlight = useRef(false);
  // When the question in flight was sent: the thinking clock counts from it.
  const sentAt = useRef<number | undefined>(undefined);
  // Set when Stop was pressed before the first word of the reply existed: nothing else shows it.
  const [stoppedEarly, setStoppedEarly] = useState<number | null>(null);
  const messageBox = useRef<HTMLTextAreaElement>(null);
  const focusComposer = useCallback(() => messageBox.current?.focus(), []);
  const log = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: `/api/chat/${threadId}/stream`,
        prepareSendMessagesRequest: ({ id, messages, trigger, messageId }) => {
          const answer = answerRef.current;
          answerRef.current = undefined;
          const chosen = pendingSend.current;
          pendingSend.current = undefined;
          const agent = chosen?.agentId ?? agentRef.current;
          const skill = chosen ? chosen.skill : undefined;
          return {
            api:
              `/api/chat/${threadId}/stream?agent=${encodeURIComponent(agent)}` +
              (skill ? `&skill=${encodeURIComponent(skill)}` : ""),
            // An answer carries no message: the server resumes the run that asked.
            body: answer
              ? { id, messages: [], trigger, messageId, answer }
              : { id, messages: messages.slice(-1), trigger, messageId },
          };
        },
      }),
    [threadId],
  );

  // Answers the owner stopped: partial text that the server never saved.
  const [stopped, setStopped] = useState<ReadonlySet<string>>(new Set());
  const [announce, setAnnounce] = useState("");
  const [tidying, setTidying] = useState(false);
  // Answers just given, by question id, until the server has saved the run that used them.
  const [given, setGiven] = useState<ReadonlyMap<string, QuestionAnswer>>(new Map());
  const storedIds = useRef(new Set<string>());
  storedIds.current = new Set(detail.messages.map((m) => m.id));
  const dropPartial = useRef<() => void>(() => {});

  const chat = useChat({
    id: threadId,
    messages: toUiMessages(detail.messages),
    transport,
    onData: (part) => {
      const phase = chatStreamPhase(part);
      if (phase) setTidying(phase === "compacting");
    },
    onFinish: ({ message, isAbort, isError }) => {
      setTidying(false);
      answerInFlight.current = false;
      sendingQueue.current = false;
      if (isAbort) {
        setStopped((prev) => new Set(prev).add(message.id));
        if (queueRef.current.items.length > 0 && !sendNowRef.current) {
          changeQueue((prev) => (prev.pause ? prev : { ...prev, pause: "stopped" }));
        }
      }
      if (isError && queueRef.current.items.length > 0) {
        changeQueue((prev) => (prev.pause ? prev : { ...prev, pause: "failed" }));
      }
      // A turn that did not finish leaves its question open: show it again.
      if (isAbort || isError) setGiven(new Map());
      // A turn that ended by asking the owner is announced by the question, not as an answer.
      const asked = message.parts.some((part) => part.type === `tool-${ASK_TOOL}`);
      const wrote = message.parts.some((part) => part.type === "text" && part.text.trim() !== "");
      if (!isAbort && !isError && !asked) {
        if (!wrote) {
          // A wordless finish, as at the budget: the question is the answer, not an empty bubble.
          setMessages((all) => all.filter((m) => m.id !== message.id));
          setAnnounce("Waiting for your answer.");
        } else {
          setAnnounce("Answered.");
        }
      }
      const reload = Promise.all([refreshThreads(client), refreshAgents(client)]);
      if (!isAbort && !isError) {
        checkingDetail.current = true;
        void reload.finally(() => {
          checkingDetail.current = false;
          setDetailChecks((n) => n + 1);
        });
      } else {
        void reload;
      }
      void client.invalidateQueries({ queryKey: ["memory"] });
      void client.invalidateQueries({ queryKey: ["notes"] });
    },
    onError: () => {
      setTidying(false);
      answerInFlight.current = false;
      sendingQueue.current = false;
      dropPartial.current(); // a failed turn leaves no half answer behind; the alert says why
      setGiven(new Map());
      setAnnounce("Failed.");
      if (queueRef.current.items.length > 0) {
        changeQueue((prev) => (prev.pause ? prev : { ...prev, pause: "failed" }));
      }
      void refreshThreads(client);
    },
  });
  const { setMessages } = chat;
  dropPartial.current = () =>
    setMessages((all) => {
      const last = all[all.length - 1];
      return last && last.role === "assistant" && !storedIds.current.has(last.id)
        ? all.slice(0, -1)
        : all;
    });
  const busy = chat.status === "submitted" || chat.status === "streaming";
  // A finished turn's reload settles in the query cache before the page renders with the new
  // `detail` prop. Read the settled thread from the cache so the queue never sends the next
  // message before a question or approval the turn left waiting pauses it.
  const settled = client.getQueryData<ThreadDetail>(chatKeys.thread(threadId)) ?? detail;
  const waiting = waitingQuestion(settled.questions);
  const waitingId = waiting?.id;
  const questionWaiting = Boolean(waiting && !given.has(waiting.id));
  // A pending approval holds only this chat's queue: approvals list every chat, so match the
  // approving runs of this chat's saved answers.
  const pendingApprovalIds = useMemo(
    () =>
      new Set(
        (approvals.data?.approvals ?? [])
          .filter((approval) => approval.status === "pending")
          .map((approval) => approval.id),
      ),
    [approvals.data],
  );
  const chatRunIds = useMemo(() => {
    if (pendingApprovalIds.size === 0 || queue.items.length === 0) return [];
    const ids: string[] = [];
    const seen = new Set<string>();
    for (let index = settled.messages.length - 1; index >= 0 && ids.length < 10; index -= 1) {
      const id = settled.messages[index]?.run_id;
      if (id && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    return ids;
  }, [settled.messages, pendingApprovalIds, queue.items.length]);
  const chatRuns = useQueries({
    queries: chatRunIds.map((id) => ({
      queryKey: agentKeys.run(id),
      queryFn: () => api.run(id),
      staleTime: Number.POSITIVE_INFINITY,
    })),
  });
  const approvalWaiting =
    pendingApprovalIds.size > 0 &&
    (chatRuns.some((query) => query.isLoading) ||
      chatRuns.some((query) =>
        query.data?.step_log.some(
          (step) =>
            step.kind === "approval" && step.detail !== null && pendingApprovalIds.has(step.detail),
        ),
      ));
  const derivedPause: QueuePause | undefined = questionWaiting
    ? waiting?.kind === "budget"
      ? "budget"
      : "question"
    : approvalWaiting
      ? "approval"
      : undefined;
  const pause = derivedPause ?? queue.pause;
  const pauseDetail = questionWaiting && waiting?.kind === "budget" ? waiting.question : undefined;
  const resumable = pause === "stopped" || pause === "failed" || pause === "switched";

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Send the next queued message once the chat is idle and nothing holds the queue. A message sent
  // at the monthly budget is held by the server's budget question, which pauses the rest until
  // answered (or lets them through when the rest of the month is allowed).
  const { sendMessage } = chat;
  useEffect(() => {
    void detailChecks;
    if (!alive.current || sendingQueue.current || checkingDetail.current) return;
    if (busy || answerInFlight.current) return;
    const armed = sendNowRef.current;
    const forced = armed && queue.items.some((queued) => queued.id === armed.id) ? armed : null;
    if (armed && !forced) sendNowRef.current = null;
    if (queue.items.length === 0 && !forced) return;
    if (derivedPause) return;
    if (!forced && queue.pause) return;
    const item = forced ?? queue.items[0];
    if (!item) return;
    sendingQueue.current = true;
    sendNowRef.current = null;
    changeQueue((prev) => {
      const next = dropQueued(prev, item.id);
      return forced ? { ...next, pause: null } : next;
    });
    stick.current = true;
    sentAt.current = Date.now();
    setAnnounce("Working.");
    setStoppedEarly(null);
    answerRef.current = undefined;
    pendingSend.current = { agentId: item.agentId, skill: item.skill };
    void sendMessage({ text: item.text });
  }, [busy, queue, derivedPause, sendMessage, changeQueue, detailChecks]);

  // A test run asks its first question by itself, exactly once.
  const started = useRef(false);
  useEffect(() => {
    if (!starter || started.current || detail.messages.length > 0) return;
    started.current = true;
    sentAt.current = Date.now();
    pendingSend.current = { agentId: agentRef.current };
    onStarterUsed();
    void sendMessage({ text: starter });
  }, [starter, detail.messages.length, onStarterUsed, sendMessage]);

  // Keep the newest words in view, unless the owner scrolled up to read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the list length and status are the triggers
  useEffect(() => {
    const el = log.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [chat.messages, chat.status]);

  // The assistant has just asked: say so, since the card appears where nobody is looking.
  useEffect(() => {
    if (waitingId) setAnnounce("The assistant has a question for you.");
  }, [waitingId]);

  useEffect(() => {
    if (queue.items.length >= MAX_QUEUED) setAnnounce(queueFullText());
  }, [queue.items.length]);

  function answerQuestion(question: ChatQuestion, answer: QuestionAnswer) {
    stick.current = true;
    sentAt.current = Date.now();
    setAnnounce("Working.");
    setStoppedEarly(null);
    answerInFlight.current = true;
    setGiven((now) => new Map(now).set(question.id, answer));
    answerRef.current = { question_id: question.id, ...answer };
    // The message only starts the request; the answer travels in its body and is not shown.
    void chat.sendMessage({ text: "answer", metadata: { kind: "answer" } });
  }

  const savedByMessage = pairAnswers(chat.messages, settled.messages, stopped);
  const error = chat.error ? describeChatError(chat.error) : null;

  return (
    <>
      <div
        className="msgs"
        ref={log}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable log must be keyboard reachable
        tabIndex={0}
        role="log"
        aria-label="Messages"
        // Streamed words are not read out one by one; the status line below says when it is done.
        aria-live="off"
        aria-busy={busy}
        onScroll={(event) => {
          const el = event.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {chat.messages.length === 0 && (
          <div className="chat-hint">
            <b>Ask about your notes and tasks.</b>
            <p>
              The answer streams in as it is written, with the notes it used. Type @ to pick another
              agent, or / to use a skill.
            </p>
          </div>
        )}
        {chat.messages.map((message, index) => {
          const last = index === chat.messages.length - 1;
          if ((message.metadata as { kind?: string } | undefined)?.kind === "answer") return null;
          return (
            <MessageView
              key={message.id}
              message={message}
              saved={savedByMessage.get(message.id)}
              stopped={stopped.has(message.id)}
              fallbackAgent={agentId}
              streaming={busy && last && message.role === "assistant"}
              startedAt={last ? sentAt.current : undefined}
              showThinking={showThinking}
              onOpenFullResult={onOpenFullResult}
              questions={settled.questions}
              answers={given}
              answering={busy}
              onAnswer={answerQuestion}
            />
          );
        })}
        {waiting?.kind === "budget" && (
          <div className="msg agent">
            <QuestionCard
              question={waiting}
              answered={given.get(waiting.id)}
              disabled={busy}
              onAnswer={answerQuestion}
            />
          </div>
        )}
        {busy && tidying && (
          <p className="msg agent muted sm" role="status">
            Tidying up this chat…
          </p>
        )}
        {chat.status === "submitted" && !tidying && (
          <div className="msg agent">
            <div className="who">
              <b>@{agentId}</b> · working
            </div>
            <ThinkingBox
              reasoning={null}
              steps={[]}
              live
              stopped={false}
              startedAt={sentAt.current}
              showThinking={showThinking}
            />
          </div>
        )}
        {stoppedEarly !== null && chat.messages[chat.messages.length - 1]?.role === "user" && (
          <div className="msg agent">
            <div className="who">
              <b>@{agentId}</b>
            </div>
            <ThinkingBox
              reasoning={null}
              steps={[]}
              live={false}
              stopped
              startedAt={sentAt.current}
              stoppedAt={stoppedEarly}
              showThinking={showThinking}
            />
            <p className="muted sm">Stopped before the end. No answer was written.</p>
          </div>
        )}
        {error && (
          <div className="chat-err" role="alert">
            <b>No answer.</b>
            <p>{error.message}</p>
            {error.code === "model_unavailable" && (
              <Link to="/settings" className="lnk strong">
                Set up a model in Settings
              </Link>
            )}
          </div>
        )}
      </div>
      <p className="sr" role="status">
        {announce}
      </p>
      <MessageQueue
        queue={queue}
        reason={pause ? queuePauseText(pause, pauseDetail) : undefined}
        sendNowDisabled={Boolean(derivedPause)}
        onEdit={(item) => {
          if (sendNowRef.current?.id === item.id) sendNowRef.current = null;
          const draft = draftRef.current;
          const draftText = draft?.text.trim() ?? "";
          const draftId = draftText ? newQueuedId() : "";
          changeQueue((prev) => {
            const dropped = dropQueued(prev, item.id);
            if (!draftText) return dropped;
            const queued: QueuedMessage = {
              id: draftId,
              text: draftText,
              agentId,
              skill: draft?.skill,
            };
            return enqueueMessage(dropped, queued) ?? dropped;
          });
          setPrefill({
            text: item.text,
            skill: item.skill,
            agentId: item.agentId,
            nonce: ++prefillRun.current,
          });
        }}
        onRemove={(id) => {
          if (sendNowRef.current?.id === id) sendNowRef.current = null;
          changeQueue((prev) => dropQueued(prev, id));
        }}
        onSendNow={(id) => {
          if (derivedPause) return;
          const item = queueRef.current.items.find((queued) => queued.id === id);
          if (!item) return;
          sendNowRef.current = item;
          changeQueue((prev) => ({ ...prev, pause: null }));
          if (busy) {
            setAnnounce("Stopping to send your message.");
            void chat.stop();
          }
        }}
        onResume={resumable ? () => changeQueue((prev) => ({ ...prev, pause: null })) : undefined}
        onFocusComposer={focusComposer}
      />
      <Composer
        agents={agents}
        skills={skills.data?.skills ?? []}
        agentId={agentId}
        onAgentChange={setAgentId}
        prefill={prefill}
        draftRef={draftRef}
        onSend={(text, skill) => {
          const shouldQueue =
            busy ||
            queue.items.length > 0 ||
            queue.pause !== null ||
            Boolean(derivedPause) ||
            pendingApprovalIds.size > 0;
          if (shouldQueue) {
            if (queue.items.length >= MAX_QUEUED) {
              setAnnounce(queueFullText());
              return false;
            }
            const item: QueuedMessage = {
              id: newQueuedId(),
              text,
              agentId,
              skill,
            };
            changeQueue((prev) => enqueueMessage(prev, item) ?? prev);
            return true;
          }
          stick.current = true;
          sentAt.current = Date.now();
          setAnnounce("Working.");
          setStoppedEarly(null);
          answerRef.current = undefined;
          pendingSend.current = { agentId, skill };
          void chat.sendMessage({ text });
          return true;
        }}
        inputRef={messageBox}
        threadId={threadId}
        onStop={() => {
          if (chat.status === "submitted") setStoppedEarly(Date.now());
          setAnnounce("Stopped.");
          if (queueRef.current.items.length > 0) {
            changeQueue((prev) => (prev.pause ? prev : { ...prev, pause: "stopped" }));
          }
          void chat.stop();
          // The Stop button is replaced by Send, so keep the keyboard where the owner can type.
          messageBox.current?.focus();
        }}
        busy={busy}
        blocked={questionWaiting ? "Answer the question above to carry on." : undefined}
      />
    </>
  );
}
