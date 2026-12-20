import { useEffect, useId, useRef, useState } from "react";
import { prettyJson, type Step, shortResult, type ToolStep } from "./steps";
import { toolId, toolLabel } from "./tool-labels";

/** "1 tool", "2 tools". */
function plural(count: number, one: string): string {
  return `${count} ${count === 1 ? one : `${one}s`}`;
}

/** Whole seconds, never below one: "Thought for 0 seconds" would read as a mistake. */
function seconds(ms: number): number {
  return Math.max(1, Math.round(ms / 1000));
}

/** The time now, refreshed every second while `active`. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function Spinner() {
  return <span className="spin" aria-hidden="true" />;
}

function StatusIcon({ state, working }: { state: ToolStep["state"]; working: boolean }) {
  if (state === "running" && working) return <Spinner />;
  if (state === "running") return <span className="tool-mark idle" aria-hidden="true" />;
  return (
    <svg
      className={state === "error" ? "tool-mark bad" : "tool-mark ok"}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <title>{state === "error" ? "Failed" : "Done"}</title>
      <path d={state === "error" ? "M6 6l12 12M18 6L6 18" : "M5 12.5l4.5 4.5L19 7.5"} />
    </svg>
  );
}

/** One tool call: its plain name, id and short result, with the call and result behind a button. */
function ToolRow({
  step,
  working,
  onOpenFullResult,
}: {
  step: ToolStep;
  working: boolean;
  onOpenFullResult?: (runId: string, step: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const running = step.state === "running";
  const unfinished = running && !working; // the turn ended before this call came back
  const result = running ? null : shortResult(step.output);
  const runId = step.runId;
  const resultStep = step.resultStep;
  return (
    <li className="tool-row" data-state={step.state}>
      <div className="tool-main">
        <StatusIcon state={step.state} working={working} />
        <span className="tool-text">
          <span className="tool-name">{toolLabel(step.tool, running)}</span>
          {unfinished && <span className="tool-result"> did not finish</span>}
          {result && (
            <span className={result.failed ? "tool-result bad" : "tool-result"}>
              {" "}
              {result.text}
            </span>
          )}
          <br />
          <span className="idf">{toolId(step.tool)}</span>
        </span>
        {!running && (
          <button
            type="button"
            className={open ? "btn sm on" : "btn sm"}
            aria-expanded={open}
            aria-controls={detailId}
            aria-label={`${open ? "Hide" : "View"} details of ${toolId(step.tool)}`}
            onClick={() => setOpen(!open)}
          >
            {open ? "Hide details" : "View details"}
          </button>
        )}
      </div>
      {open && (
        <div className="tool-detail" id={detailId}>
          <p className="muted sm">Asked for</p>
          <pre className="step-detail">{prettyJson(step.input) || "nothing"}</pre>
          <p className="muted sm">The model got back</p>
          <pre className="step-detail">{prettyJson(step.output) || "nothing"}</pre>
          {step.hasFull && runId && resultStep && onOpenFullResult && (
            <button
              type="button"
              className="btn sm tool-full-result"
              onClick={() => onOpenFullResult(runId, resultStep)}
            >
              Open full result
            </button>
          )}
        </div>
      )}
    </li>
  );
}

const BULB = (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.1 1 2.1h5c0-1 .4-1.6 1-2.1A6 6 0 0 0 12 3z" />
  </svg>
);

/** The folded line. It only opens when there is something inside to show. */
function Header({
  label,
  open,
  toggle,
  bodyId,
}: {
  label: string;
  open: boolean;
  toggle: (() => void) | null;
  bodyId: string;
}) {
  if (toggle === null) {
    return (
      <div className="think-toggle plain">
        {BULB}
        <span className="think-title">{label}</span>
      </div>
    );
  }
  return (
    <button
      type="button"
      className="think-toggle"
      aria-expanded={open}
      aria-controls={bodyId}
      onClick={toggle}
    >
      {BULB}
      <span className="think-title">{label}</span>
      <span className="muted sm">{open ? "Hide" : "Show"}</span>
    </button>
  );
}

type Props = {
  /** The thinking the model shared, one block per piece; null when it shared none. */
  reasoning: string[] | null;
  steps: Step[];
  /** The agent is working and no answer text has started. */
  live: boolean;
  /** The owner stopped this turn before the answer started. */
  stopped: boolean;
  /** Still working, even if the answer has started: a running tool keeps the box open. */
  working?: boolean;
  /** When the owner stopped it (ms), for a box that was never live. */
  stoppedAt?: number;
  /** When the turn was sent (ms). Without it there is no clock. */
  startedAt?: number;
  /** False when chat is set to hide thinking and its tools. */
  showThinking?: boolean;
  onOpenFullResult?: (runId: string, step: number) => void;
};

/**
 * What the assistant did before it answered. While it works the box is open: "Thinking" with a
 * running clock, the provider's thinking summary as it streams, and one row per tool call. When
 * the answer starts it folds to "Thought for 4 seconds, used 2 tools" and can be opened again. A
 * model that shared no thinking folds to "Used 2 tools", or leaves no box at all without tools.
 */
export function ThinkingBox({
  reasoning,
  steps: allSteps,
  live,
  stopped,
  working = live,
  stoppedAt,
  startedAt,
  showThinking = true,
  onOpenFullResult,
}: Props) {
  const bodyId = useId();
  const now = useNow(live);
  // The box folds by itself when the work ends, unless the owner has opened or closed it already.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [endedAt, setEndedAt] = useState<number | null>(null);
  const wasLive = useRef(false);
  useEffect(() => {
    if (live) wasLive.current = true;
    else if (wasLive.current && endedAt === null) setEndedAt(Date.now());
  }, [live, endedAt]);
  if (!showThinking) return null;

  const shared = reasoning?.filter((block) => block.trim()) ?? [];
  // A held write is a card in the conversation, never a row in here.
  const steps = allSteps.filter((s) => s.kind !== "approval");
  const tools = steps.filter((s) => s.kind === "tool").length;
  const thought = reasoning !== null;
  if (!live && !thought && steps.length === 0 && !stopped) return null;

  // Open while the agent is thinking, and while a tool is still running after the answer began.
  const running = working && steps.some((s) => s.kind === "tool" && s.state === "running");
  const hasBody = shared.length > 0 || steps.length > 0;
  const open = hasBody && (chosen ?? (live || running));
  const finishedAt = endedAt ?? stoppedAt ?? null;
  const took =
    startedAt !== undefined && finishedAt !== null ? seconds(finishedAt - startedAt) : null;
  const used = tools > 0 ? `used ${plural(tools, "tool")}` : null;
  let label: string;
  if (stopped) {
    const after = took !== null ? `Stopped after ${plural(took, "second")}` : "Stopped";
    label = used ? `${after}, ${used}` : after;
  } else if (thought && took !== null) {
    label = `Thought for ${plural(took, "second")}${used ? `, ${used}` : ""}`;
  } else if (thought) {
    label = used ? `Thought, ${used}` : "Thought";
  } else if (tools > 0) {
    label = `Used ${plural(tools, "tool")}`;
  } else {
    label = "What the agent did";
  }

  return (
    <section className="think" aria-label="What the agent did">
      <div className="think-h">
        {live ? (
          <>
            <Spinner />
            <span className="think-title">Thinking</span>
            {startedAt !== undefined && (
              <span className="think-clock">
                {Math.max(0, Math.floor((now - startedAt) / 1000))} s
              </span>
            )}
          </>
        ) : (
          <Header
            label={label}
            open={open}
            toggle={hasBody ? () => setChosen(!open) : null}
            bodyId={bodyId}
          />
        )}
      </div>
      {open && (
        <div id={bodyId}>
          {shared.length > 0 && (
            <div className="think-text">
              {shared.map((block, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: thinking pieces are append-only
                <p key={index}>
                  {block}
                  {live && index === shared.length - 1 && (
                    <span className="think-cursor" aria-hidden="true" />
                  )}
                </p>
              ))}
            </div>
          )}
          {steps.length > 0 && (
            <ul className="tool-list" aria-label="Steps the agent took">
              {steps.map((step) =>
                step.kind === "tool" ? (
                  <ToolRow
                    key={step.id}
                    step={step}
                    working={working}
                    onOpenFullResult={onOpenFullResult}
                  />
                ) : (
                  <li key={step.id} className="tool-row">
                    <div className="tool-main">
                      <span className="tool-text">
                        <span className="tool-name">Followed the skill</span>{" "}
                        <span className="idf">{step.name}</span>
                      </span>
                    </div>
                  </li>
                ),
              )}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
