import { useChat } from "@ai-sdk/react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { DefaultChatTransport } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentRecord, ThreadDetail } from "../../api/actions";
import { refreshAgents } from "../agents/queries";
import { describeChatError, toUiMessages } from "./chat-logic";
import { Composer } from "./composer";
import { MessageView } from "./message-view";
import { refreshThreads } from "./queries";

/** The opening question for a "Test run" from the Agents screen. */
export const TEST_RUN_PROMPT = "Introduce yourself in two sentences and say what you can do.";

type Props = {
  detail: ThreadDetail;
  agents: AgentRecord[];
  /** Sent once when the thread is empty (a test run), then cleared by the caller. */
  starter?: string;
  onStarterUsed: () => void;
};

/**
 * One thread. The AI SDK's `useChat` reads the live Server-Sent Events from
 * `/api/chat/{thread}/stream`; only the newest message is sent, because the thread's history lives
 * on the server. When an answer ends the stored thread is reloaded, which brings the sources and
 * the run trace.
 */
export function Conversation({ detail, agents, starter, onStarterUsed }: Props) {
  const client = useQueryClient();
  const threadId = detail.thread.id;
  const [agentId, setAgentId] = useState(detail.thread.agent_id);
  const agentRef = useRef(agentId);
  agentRef.current = agentId;
  const log = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: `/api/chat/${threadId}/stream`,
        prepareSendMessagesRequest: ({ id, messages, trigger, messageId }) => ({
          api: `/api/chat/${threadId}/stream?agent=${encodeURIComponent(agentRef.current)}`,
          body: { id, messages: messages.slice(-1), trigger, messageId },
        }),
      }),
    [threadId],
  );

  const chat = useChat({
    id: threadId,
    messages: toUiMessages(detail.messages),
    transport,
    onFinish: () => {
      void refreshThreads(client);
      void refreshAgents(client);
      void client.invalidateQueries({ queryKey: ["notes"] });
    },
    onError: () => {
      void refreshThreads(client);
    },
  });
  const busy = chat.status === "submitted" || chat.status === "streaming";

  // A test run asks its first question by itself, exactly once.
  const started = useRef(false);
  const { sendMessage } = chat;
  useEffect(() => {
    if (!starter || started.current || detail.messages.length > 0) return;
    started.current = true;
    onStarterUsed();
    void sendMessage({ text: starter });
  }, [starter, detail.messages.length, onStarterUsed, sendMessage]);

  // Keep the newest words in view, unless the owner scrolled up to read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the list length and status are the triggers
  useEffect(() => {
    const el = log.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [chat.messages, chat.status]);

  const savedAnswers = detail.messages.filter((m) => m.role === "assistant");
  let answerIndex = 0;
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
        onScroll={(event) => {
          const el = event.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {chat.messages.length === 0 && (
          <div className="chat-hint">
            <b>Ask your library.</b>
            <p>
              The answer streams in as it is written, with the notes it used. Type @ to pick another
              agent.
            </p>
          </div>
        )}
        {chat.messages.map((message, index) => {
          // The n-th answer on screen is the n-th stored answer (same order, same thread).
          const saved = message.role === "assistant" ? savedAnswers[answerIndex++] : undefined;
          const last = index === chat.messages.length - 1;
          return (
            <MessageView
              key={message.id}
              message={message}
              saved={saved}
              fallbackAgent={agentId}
              streaming={busy && last && message.role === "assistant"}
            />
          );
        })}
        {chat.status === "submitted" && (
          <p className="muted sm" role="status">
            @{agentId} is thinking
          </p>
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
        {chat.status === "ready" && chat.messages.length > 0 ? "Answer finished." : ""}
      </p>
      <Composer
        agents={agents}
        agentId={agentId}
        onAgentChange={setAgentId}
        onSend={(text) => {
          stick.current = true;
          void chat.sendMessage({ text });
        }}
        onStop={() => void chat.stop()}
        busy={busy}
      />
    </>
  );
}
