import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import type { ChatQuestion, QuestionAnswer } from "../../api/actions";
import { describeAnswer } from "./questions";

type Props = {
  question: ChatQuestion;
  /** What the owner just answered here, before the server has saved the run that used it. */
  answered?: QuestionAnswer;
  /** True while the answer is being sent: nothing can be answered twice. */
  disabled?: boolean;
  onAnswer: (question: ChatQuestion, answer: QuestionAnswer) => void;
};

/**
 * A question the assistant asked, waiting for the owner; once answered it folds to one line.
 * Whatever the style, the owner can type their own answer or leave the choice to the assistant.
 */
export function QuestionCard({ question, answered, disabled, onAnswer }: Props) {
  const titleId = useId();
  const inputId = useId();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [typed, setTyped] = useState("");
  const done = question.answer ?? answered;
  const record = useRef<HTMLParagraphElement>(null);
  const wasWaiting = useRef(false);
  // The pressed button disappears with the card: keep the keyboard on the line that replaces it.
  useEffect(() => {
    if (!done) wasWaiting.current = true;
    else if (wasWaiting.current) {
      wasWaiting.current = false;
      record.current?.focus();
    }
  }, [done]);

  if (done) {
    return (
      <p className="q-record" ref={record} tabIndex={-1}>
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
          focusable="false"
        >
          <path d="M4 12.5l5 5L20 6.5" />
        </svg>
        <span>You answered: {describeAnswer(done)}</span>
      </p>
    );
  }

  const choices = question.options.filter((o) => picked.has(o));
  const text = typed.trim();
  const boxes = question.style === "checkboxes";
  const canSend = (boxes && choices.length > 0) || text !== "";
  const send = (answer: QuestionAnswer) => {
    if (!disabled) onAnswer(question, answer);
  };

  if (question.kind === "budget") {
    return (
      <section className="q-card" aria-labelledby={titleId}>
        <div className="q-head">
          <b id={titleId}>{question.question}</b>
          <span className="q-tag">Needs your answer</span>
        </div>
        {question.pending_text && <p className="q-pending muted sm">{question.pending_text}</p>}
        <fieldset className="q-options" disabled={disabled}>
          <legend className="sr">Choose one</legend>
          {question.options.map((option) => (
            <button
              key={option}
              type="button"
              className="btn"
              disabled={disabled}
              onClick={() => send({ choices: [option], text: "", you_decide: false })}
            >
              {option}
            </button>
          ))}
        </fieldset>
      </section>
    );
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (canSend) send({ choices: boxes ? choices : [], text, you_decide: false });
  }

  const sendLabel = boxes && choices.length > 0 ? `Use these ${choices.length}` : "Send";
  return (
    <section className="q-card" aria-labelledby={titleId}>
      <div className="q-head">
        <b id={titleId}>{question.question}</b>
        <span className="q-tag">Needs your answer</span>
      </div>
      {question.style === "buttons" && (
        <fieldset className="q-options" disabled={disabled}>
          <legend className="sr">Choose one</legend>
          {question.options.map((option) => (
            <button
              key={option}
              type="button"
              className="btn"
              disabled={disabled}
              onClick={() => send({ choices: [option], text: "", you_decide: false })}
            >
              {option}
            </button>
          ))}
        </fieldset>
      )}
      <form className="q-form" onSubmit={submit}>
        {boxes && (
          <fieldset className="q-boxes" disabled={disabled}>
            <legend className="sr">Choose any that fit</legend>
            {question.options.map((option) => (
              <label key={option}>
                <input
                  type="checkbox"
                  checked={picked.has(option)}
                  onChange={(event) =>
                    setPicked((now) => {
                      const next = new Set(now);
                      if (event.target.checked) next.add(option);
                      else next.delete(option);
                      return next;
                    })
                  }
                />
                {option}
              </label>
            ))}
          </fieldset>
        )}
        <label className="q-label" htmlFor={inputId}>
          {question.style === "text" ? "Your answer" : "Or write your own answer"}
        </label>
        <div className="q-row">
          <input
            id={inputId}
            className="q-input"
            type="text"
            maxLength={2000}
            autoComplete="off"
            value={typed}
            disabled={disabled}
            onChange={(event) => setTyped(event.target.value)}
          />
          <button
            type="submit"
            className={boxes || question.style === "text" ? "btn primary" : "btn"}
            disabled={disabled || !canSend}
          >
            {sendLabel}
          </button>
          <button
            type="button"
            className="btn"
            disabled={disabled}
            onClick={() => send({ choices: [], text: "", you_decide: true })}
          >
            You decide
          </button>
        </div>
      </form>
    </section>
  );
}
