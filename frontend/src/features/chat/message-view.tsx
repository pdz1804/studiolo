import { Link } from "@tanstack/react-router";
import type { UIMessage } from "ai";
import type { ChatMessage } from "../../api/actions";
import { splitCitations } from "./chat-logic";
import { RunTrace } from "./run-trace";

function textOf(message: UIMessage): string {
  return message.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
}

type ToolPart = { type: string; state?: string; toolName?: string };

/** The tool calls the model is making right now (the persisted trace takes over afterwards). */
function liveTools(message: UIMessage): ToolPart[] {
  return message.parts.filter(
    (p): p is UIMessage["parts"][number] & ToolPart =>
      p.type.startsWith("tool-") || p.type === "dynamic-tool",
  );
}

function toolName(part: ToolPart): string {
  return part.toolName ?? part.type.replace(/^tool-/, "");
}

function Answer({ text, saved }: { text: string; saved: ChatMessage | undefined }) {
  const parts = splitCitations(text, saved?.sources ?? []);
  return (
    <>
      {parts.map((part, index) =>
        part.kind === "text" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts have no identity and never reorder
          <span key={index}>{part.text}</span>
        ) : (
          <Link
            // biome-ignore lint/suspicious/noArrayIndexKey: same text can cite the same note twice
            key={index}
            to="/library"
            search={{ note: part.source.note_id }}
            className="cite"
            aria-label={`Source ${part.n}: ${part.source.title}`}
          >
            [{part.n}]
          </Link>
        ),
      )}
    </>
  );
}

type Props = {
  message: UIMessage;
  /** The stored version of this message: it knows the run, the sources and the agent. */
  saved: ChatMessage | undefined;
  /** Who is answering until the stored message exists. */
  fallbackAgent: string;
  streaming: boolean;
  /** The owner stopped this answer: what shows is partial and was not saved. */
  stopped?: boolean;
};

/** One message: the owner's words, or an agent's answer with its sources and run trace. */
export function MessageView({ message, saved, fallbackAgent, streaming, stopped }: Props) {
  const text = textOf(message);
  if (message.role === "user") {
    return <div className="msg you">{text}</div>;
  }
  const tools = liveTools(message);
  return (
    <div className="msg agent">
      <div className="who">
        <b>@{saved?.agent_id ?? fallbackAgent}</b>
        {streaming ? " · writing" : ""}
      </div>
      {tools.length > 0 && streaming && (
        <ul className="live-steps" aria-label="What the agent is doing">
          {tools.map((tool, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: tool calls are append-only
            <li key={index}>
              {tool.state === "output-available" ? "Used" : "Using"} {toolName(tool)}
            </li>
          ))}
        </ul>
      )}
      {(text || streaming) && (
        <div className={streaming ? "answer typing" : "answer"}>
          <Answer text={text} saved={saved} />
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
      {saved?.run_id && !streaming && <RunTrace runId={saved.run_id} />}
    </div>
  );
}
