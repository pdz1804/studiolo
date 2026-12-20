import { useChat } from "@ai-sdk/react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { DefaultChatTransport } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentRecord, ChatQuestion, QuestionAnswer, ThreadDetail } from "../../api/actions";
import { refreshAgents } from "../agents/queries";
import { useChatSettings } from "../settings/queries";
import { useSkills } from "../skills/queries";
import { chatStreamPhase, describeChatError, pairAnswers, toUiMessages } from "./chat-logic";
import { Composer } from "./composer";
import { MessageView } from "./message-view";
import { refreshThreads } from "./queries";
import { QuestionCard } from "./question-card";
import { ASK_TOOL, waitingQuestion } from "./questions";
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
};

/**
 * One thread. The AI SDK's `useChat` reads the live Server-Sent Events from
 * `/api/chat/{thread}/stream`; only the newest message is sent, because the thread's history lives
 * on the server. When an answer ends the stored thread is reloaded, which brings the sources and
 * the run trace.
 */
export function Conversation({ detail, agents, starter, onStarterUsed, onOpenFullResult }: Props) {
  const client = useQueryClient();
  const threadId = detail.thread.id;
  const [agentId, setAgentId] = useState(detail.thread.agent_id);
  const agentRef = useRef(agentId);
  agentRef.current = agentId;
  const skills = useSkills();
  const chatSettings = useChatSettings();
  const showThinking = chatSettings.data?.show_thinking === true;
  // The /skill picked for the message being sent (read by the transport at send time).
  const skillRef = useRef<string | undefined>(undefined);
  // The answer to a waiting question, sent by the next request instead of a message.
  const answerRef = useRef<(QuestionAnswer & { question_id: string }) | undefined>(undefined);
  // When the question in flight was sent: the thinking clock counts from it.
  const sentAt = useRef<number | undefined>(undefined);
  // Set when Stop was pressed before the first word of the reply existed: nothing else shows it.
  const [stoppedEarly, setStoppedEarly] = useState<number | null>(null);
  const messageBox = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: `/api/chat/${threadId}/stream`,
        prepareSendMessagesRequest: ({ id, messages, trigger, messageId }) => {
          const answer = answerRef.current;
          answerRef.current = undefined;
          return {
            api:
              `/api/chat/${threadId}/stream?agent=${encodeURIComponent(agentRef.current)}` +
              (skillRef.current ? `&skill=${encodeURIComponent(skillRef.current)}` : ""),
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
      if (isAbort) setStopped((prev) => new Set(prev).add(message.id));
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
      void refreshThreads(client);
      void refreshAgents(client);
      void client.invalidateQueries({ queryKey: ["memory"] });
      void client.invalidateQueries({ queryKey: ["notes"] });
    },
    onError: () => {
      setTidying(false);
      dropPartial.current(); // a failed turn leaves no half answer behind; the alert says why
      setGiven(new Map());
      setAnnounce("Failed.");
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

  // A test run asks its first question by itself, exactly once.
  const started = useRef(false);
  const { sendMessage } = chat;
  useEffect(() => {
    if (!starter || started.current || detail.messages.length > 0) return;
    started.current = true;
    sentAt.current = Date.now();
    onStarterUsed();
    void sendMessage({ text: starter });
  }, [starter, detail.messages.length, onStarterUsed, sendMessage]);

  // Keep the newest words in view, unless the owner scrolled up to read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the list length and status are the triggers
  useEffect(() => {
    const el = log.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [chat.messages, chat.status]);

  const waiting = waitingQuestion(detail.questions);
  const waitingId = waiting?.id;
  // The assistant has just asked: say so, since the card appears where nobody is looking.
  useEffect(() => {
    if (waitingId) setAnnounce("The assistant has a question for you.");
  }, [waitingId]);

  function answerQuestion(question: ChatQuestion, answer: QuestionAnswer) {
    stick.current = true;
    sentAt.current = Date.now();
    setAnnounce("Working.");
    setStoppedEarly(null);
    setGiven((now) => new Map(now).set(question.id, answer));
    answerRef.current = { question_id: question.id, ...answer };
    // The message only starts the request; the answer travels in its body and is not shown.
    void chat.sendMessage({ text: "answer", metadata: { kind: "answer" } });
  }

  const savedByMessage = pairAnswers(chat.messages, detail.messages, stopped);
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
              questions={detail.questions}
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
      <Composer
        agents={agents}
        skills={skills.data?.skills ?? []}
        agentId={agentId}
        onAgentChange={setAgentId}
        onSend={(text, skill) => {
          stick.current = true;
          sentAt.current = Date.now();
          setAnnounce("Working.");
          setStoppedEarly(null);
          skillRef.current = skill;
          void chat.sendMessage({ text });
        }}
        inputRef={messageBox}
        threadId={threadId}
        onStop={() => {
          if (chat.status === "submitted") setStoppedEarly(Date.now());
          setAnnounce("Stopped.");
          void chat.stop();
          // The Stop button is replaced by Send, so keep the keyboard where the owner can type.
          messageBox.current?.focus();
        }}
        busy={busy}
        blocked={
          waiting && !given.has(waiting.id) ? "Answer the question above to carry on." : undefined
        }
      />
    </>
  );
}
