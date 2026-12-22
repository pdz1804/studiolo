import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { UIMessage } from "ai";
import {
  type FocusEvent,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  api,
  type ChatMessage,
  type ChatQuestion,
  type ChatSource,
  type QuestionAnswer,
  type RunDetail,
} from "../../api/actions";
import { Markdown } from "../../ui/markdown";
import { agentKeys } from "../agents/queries";
import { ApprovalCard } from "./approval-card";
import { QuestionCard } from "./question-card";
import { reasoningOf, stepsFromParts, stepsFromRun } from "./steps";
import { ThinkingBox } from "./thinking-box";
import { formatCount, formatUsd, modelLabel, runCost } from "./usage-format";
import { useAnchoredCard } from "./use-anchored-card";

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

/** One answer's model, tokens and cost, shown on hover or keyboard focus only. */
function AnswerUsage({
  run,
  id,
  anchor,
  card,
  onMouseEnter,
  onMouseLeave,
}: {
  run: RunDetail;
  id: string;
  anchor: RefObject<HTMLElement | null>;
  card: RefObject<HTMLElement | null>;
  onMouseEnter: () => void;
  onMouseLeave: (event: ReactMouseEvent<HTMLElement>) => void;
}) {
  const { style, placement } = useAnchoredCard(anchor, card, true, "start");
  const cost = runCost(run);
  const cached =
    typeof run.cache_read_tokens === "number" ? formatCount(run.cache_read_tokens) : "—";
  return createPortal(
    <section
      ref={card}
      id={id}
      className={`usage-card answer-usage${placement === "below" ? " below" : ""}`}
      aria-label="Answer usage"
      style={style}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <dl className="usage-grid">
        <dt>Model</dt>
        <dd>{modelLabel(run.provider, run.model_id ?? run.model_profile)}</dd>
        <dt>Tokens in</dt>
        <dd>{formatCount(run.input_tokens)}</dd>
        <dt>Cached</dt>
        <dd>{cached}</dd>
        <dt>Tokens out</dt>
        <dd>{formatCount(run.output_tokens)}</dd>
        <dt>Cost</dt>
        <dd>
          {cost.kind === "amount" ? (
            <>
              <b>{formatUsd(cost.usd)}</b> <span className="usage-estimate">estimate</span>
            </>
          ) : (
            cost.note
          )}
        </dd>
      </dl>
    </section>,
    document.body,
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
  const [answerHovered, setAnswerHovered] = useState(false);
  const [answerFocused, setAnswerFocused] = useState(false);
  const [answerPinned, setAnswerPinned] = useState(false);
  const answerWrap = useRef<HTMLDivElement>(null);
  const answerCard = useRef<HTMLElement>(null);
  const usageCardId = useId();
  const showUsage =
    !streaming && run.data !== undefined && (answerHovered || answerFocused || answerPinned);

  function closeAnswerUsage() {
    setAnswerPinned(false);
    setAnswerHovered(false);
    setAnswerFocused(false);
  }

  useEffect(() => {
    if (!answerPinned) return;
    const onDown = (event: PointerEvent) => {
      if (!answerWrap.current?.contains(event.target as Node)) {
        setAnswerPinned(false);
        setAnswerHovered(false);
        setAnswerFocused(false);
      }
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [answerPinned]);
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
        // biome-ignore lint/a11y/noStaticElementInteractions: hover, focus and tap reveal the answer's usage
        <div
          className="answer-wrap"
          ref={answerWrap}
          tabIndex={!streaming && run.data !== undefined ? 0 : undefined}
          aria-describedby={showUsage ? usageCardId : undefined}
          aria-controls={showUsage ? usageCardId : undefined}
          onMouseEnter={() => setAnswerHovered(true)}
          onMouseLeave={(event) => {
            const next = event.relatedTarget;
            if (next instanceof Node && answerCard.current?.contains(next)) return;
            setAnswerHovered(false);
          }}
          onFocus={() => setAnswerFocused(true)}
          onBlur={(event: FocusEvent<HTMLDivElement>) => {
            const next = event.relatedTarget;
            if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
              setAnswerFocused(false);
            }
          }}
          onClick={(event) => {
            const target = event.target as HTMLElement;
            if (target.closest("a, button, input, summary, [role='button']")) return;
            if (answerPinned) closeAnswerUsage();
            else setAnswerPinned(true);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !showUsage) return;
            closeAnswerUsage();
          }}
        >
          <div className={streaming ? "answer typing" : "answer"}>
            <Markdown source={text} sources={saved?.sources ?? NO_SOURCES} className="" />
          </div>
          {showUsage && run.data && (
            <AnswerUsage
              run={run.data}
              id={usageCardId}
              anchor={answerWrap}
              card={answerCard}
              onMouseEnter={() => setAnswerHovered(true)}
              onMouseLeave={(event) => {
                const next = event.relatedTarget;
                if (next instanceof Node && answerWrap.current?.contains(next)) return;
                setAnswerHovered(false);
              }}
            />
          )}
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
