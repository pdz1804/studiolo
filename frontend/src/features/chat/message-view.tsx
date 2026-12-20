import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { UIMessage } from "ai";
import {
  api,
  type ChatMessage,
  type ChatQuestion,
  type ChatSource,
  type QuestionAnswer,
} from "../../api/actions";
import { agentKeys } from "../agents/queries";
import { AnswerMarkdown } from "./answer-markdown";
import { ApprovalCard } from "./approval-card";
import { QuestionCard } from "./question-card";
import { reasoningOf, stepsFromParts, stepsFromRun } from "./steps";
import { ThinkingBox } from "./thinking-box";

function textOf(message: UIMessage): string {
  return message.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
}

const NO_SOURCES: ChatSource[] = [];
const NO_QUESTIONS: ChatQuestion[] = [];
const NO_ANSWERS: ReadonlyMap<string, QuestionAnswer> = new Map();

type Props = {
  message: UIMessage;
  /** The stored version of this message: it knows the run, the sources and the agent. */
  saved: ChatMessage | undefined;
  /** Who is answering until the stored message exists. */
  fallbackAgent: string;
  streaming: boolean;
  /** The owner stopped this answer: what shows is partial and was not saved. */
  stopped?: boolean;
  /** When the owner sent the question this answers (ms); the thinking clock counts from it. */
  startedAt?: number;
  /** False when chat is set to hide thinking and its tools. */
  showThinking?: boolean;
  onOpenFullResult?: (runId: string, step: number) => void;
  /** Every question the thread's assistants asked; the ones this answer's run asked show here. */
  questions?: ChatQuestion[];
  /** What the owner just answered, by question id, before the server has saved it. */
  answers?: ReadonlyMap<string, QuestionAnswer>;
  /** True while an answer is on its way. */
  answering?: boolean;
  onAnswer?: (question: ChatQuestion, answer: QuestionAnswer) => void;
};

/** One message: the owner's words, or an agent's answer with its sources and run trace. */
export function MessageView({
  message,
  saved,
  fallbackAgent,
  streaming,
  stopped,
  startedAt,
  showThinking,
  onOpenFullResult,
  questions,
  answers,
  answering,
  onAnswer,
}: Props) {
  const text = textOf(message);
  if (message.role === "user") {
    return (
      <div className="msg you" id={`chat-message-${message.id}`}>
        {text}
      </div>
    );
  }
  return (
    <AgentMessage
      {...{
        message,
        text,
        saved,
        fallbackAgent,
        streaming,
        stopped,
        startedAt,
        showThinking,
        onOpenFullResult,
        questions,
        answers,
        answering,
        onAnswer,
      }}
    />
  );
}

function AgentMessage({
  message,
  text,
  saved,
  fallbackAgent,
  streaming,
  stopped,
  startedAt,
  showThinking = true,
  onOpenFullResult,
  questions = NO_QUESTIONS,
  answers = NO_ANSWERS,
  answering,
  onAnswer,
}: Props & { text: string }) {
  // Once the answer is saved, its run is the record of the tool calls (and of anything held for
  // approval); while it streams, the tool calls come in with the message itself.
  const runId = saved?.run_id ?? null;
  const run = useQuery({
    queryKey: agentKeys.run(runId ?? ""),
    queryFn: () => api.run(runId ?? ""),
    enabled: runId !== null && !streaming,
    // A finished run never changes (a decision on a held write refreshes it by key).
    staleTime: Number.POSITIVE_INFINITY,
  });
  const asked = runId === null ? NO_QUESTIONS : questions.filter((q) => q.run_id === runId);
  const steps = !streaming && run.data ? stepsFromRun(run.data) : stepsFromParts(message);
  return (
    <div className="msg agent">
      <div className="who">
        <b>@{saved?.agent_id ?? fallbackAgent}</b>
        {streaming ? (text ? " · writing" : " · working") : ""}
      </div>
      <ThinkingBox
        reasoning={reasoningOf(message)}
        steps={steps}
        live={streaming && !text}
        working={streaming}
        stopped={Boolean(stopped) && !text}
        startedAt={startedAt}
        showThinking={showThinking}
        onOpenFullResult={onOpenFullResult}
      />
      {steps.map((step) =>
        step.kind === "approval" ? (
          <ApprovalCard key={step.id} approvalId={step.approvalId} action={step.action} />
        ) : null,
      )}
      {!streaming &&
        onAnswer &&
        asked.map((q) => (
          <QuestionCard
            key={q.id}
            question={q}
            answered={answers.get(q.id)}
            disabled={answering}
            onAnswer={onAnswer}
          />
        ))}
      {text && (
        <div className={streaming ? "answer typing" : "answer"}>
          <AnswerMarkdown text={text} sources={saved?.sources ?? NO_SOURCES} />
        </div>
      )}
      {saved && saved.sources.length > 0 && (
        <ul className="sources" aria-label="Notes this answer used">
          {saved.sources.map((s) => (
            <li key={s.note_id}>
              <span className="idf">[{s.n}]</span>
              <Link to="/library" search={{ note: s.note_id }} className="lnk">
                {s.title}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {stopped && (
        <p className="muted sm">Stopped before the end. This partial answer was not saved.</p>
      )}
    </div>
  );
}
