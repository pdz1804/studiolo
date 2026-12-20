import { useNavigate } from "@tanstack/react-router";
import {
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { AgentRecord, SkillRecord } from "../../api/actions";
import { FilePicker, UploadList, useAttachments } from "./attachments";
import { findTrigger, pickableAgents, pickableSkills } from "./chat-logic";
import { ContextRing } from "./context-ring";

const NEW_AGENT = "new-agent";
const NEW_SKILL = "new-skill";

type Option = { id: string; name: string; hint: string; detail: string };

type Props = {
  agents: AgentRecord[];
  skills: SkillRecord[];
  /** The agent that will answer the next message. */
  agentId: string;
  onAgentChange: (id: string) => void;
  /** `skill` is the /skill picked for this one message, if any. False keeps the box as it is. */
  onSend: (text: string, skill?: string) => boolean | undefined;
  onStop: () => void;
  /** A queued message brought back to the box to edit. */
  prefill?: { text: string; skill?: string; agentId?: string; nonce: number } | null;
  /** Reads the unsent draft and picked skill so editing a queued message can keep them. */
  draftRef?: RefObject<{ text: string; skill?: string } | null>;
  /** Lets the page move focus to the message box (after Stop). */
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** True while an answer is being written. */
  busy: boolean;
  /** Why nothing can be sent right now (a question waits for its answer), or undefined. */
  blocked?: string;
  /** The open thread, when there is one: shows the context ring beside Send. */
  threadId?: string;
};

/**
 * The message box. `@` picks who answers and `/` picks a skill; the text itself is never read for
 * intent (the model decides that). The picker is an ARIA combobox: arrows move, Enter or Tab
 * chooses, Escape closes.
 */
export function Composer({
  agents,
  skills,
  agentId,
  onAgentChange,
  onSend,
  onStop,
  prefill,
  draftRef,
  inputRef,
  busy,
  blocked,
  threadId,
}: Props) {
  const navigate = useNavigate();
  const attachments = useAttachments();
  const id = useId();
  const listId = `${id}-list`;
  const ownInput = useRef<HTMLTextAreaElement>(null);
  const input = inputRef ?? ownInput;
  const [value, setValue] = useState("");
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [skill, setSkill] = useState<string | null>(null);
  const onAgentChangeRef = useRef(onAgentChange);
  onAgentChangeRef.current = onAgentChange;
  if (draftRef) draftRef.current = { text: value.trim(), skill: skill ?? undefined };

  // A message edited from the queue comes back to the box with its agent and skill.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the nonce is what marks a new prefill
  useEffect(() => {
    if (!prefill) return;
    setValue(prefill.text);
    setSkill(prefill.skill ?? null);
    if (prefill.agentId) onAgentChangeRef.current(prefill.agentId);
    setCaret(prefill.text.length);
    setDismissed(false);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(prefill.text.length, prefill.text.length);
    });
  }, [prefill?.nonce]);

  const trigger = dismissed ? null : findTrigger(value, caret);
  const options: Option[] =
    trigger?.char === "/"
      ? [
          ...pickableSkills(skills, trigger.query).map((s) => ({
            id: s.id,
            name: `/${s.id}`,
            hint: s.tier === "yours" ? "Yours" : "System",
            detail: s.manifest?.description ?? "",
          })),
          ...(NEW_SKILL.includes(trigger.query.toLowerCase())
            ? [{ id: NEW_SKILL, name: "/new-skill", hint: "Action", detail: "Make a new skill" }]
            : []),
        ]
      : trigger?.char === "@"
        ? [
            ...pickableAgents(agents, trigger.query).map((a) => ({
              id: a.id,
              name: `@${a.spec?.name ?? a.id}`,
              hint: a.tier === "yours" ? "Yours" : "System",
              detail: a.spec?.description ?? "",
            })),
            ...(NEW_AGENT.includes(trigger.query.toLowerCase())
              ? [{ id: NEW_AGENT, name: "@new-agent", hint: "Action", detail: "Make a new agent" }]
              : []),
          ]
        : [];
  const selected = agents.find((a) => a.id === agentId);
  const index = Math.min(active, Math.max(options.length - 1, 0));

  function sync(target: HTMLTextAreaElement) {
    setValue(target.value);
    setCaret(target.selectionStart);
    setDismissed(false);
    setActive(0);
  }

  function choose(option: Option) {
    if (!trigger) return;
    const next = value.slice(0, trigger.start) + value.slice(trigger.end).replace(/^\s/, "");
    setValue(next);
    setCaret(trigger.start);
    if (option.id === NEW_AGENT) {
      void navigate({ to: "/agents", search: { edit: "new" } });
      return;
    }
    if (option.id === NEW_SKILL) {
      void navigate({ to: "/agents", search: { tab: "skills", edit: "new" } });
      return;
    }
    if (trigger.char === "/") setSkill(option.id);
    else onAgentChange(option.id);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(trigger.start, trigger.start);
    });
  }

  function submit() {
    // A skill alone is a request too: the model is told which skill to follow.
    const text = value.trim() || (skill ? `Use the ${skill} skill.` : "");
    if (!text || blocked) return;
    if (onSend(text, skill ?? undefined) === false) return;
    attachments?.sent();
    setSkill(null);
    setValue("");
    setCaret(0);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Vietnamese input methods use Enter to commit a word; that must not send the message.
    if (event.nativeEvent.isComposing) return;
    if (trigger) {
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissed(true);
        return;
      }
      if (options.length > 0) {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const step = event.key === "ArrowDown" ? 1 : -1;
          setActive((index + step + options.length) % options.length);
          return;
        }
        const option = options[index];
        if ((event.key === "Enter" || event.key === "Tab") && option) {
          event.preventDefault();
          choose(option);
          return;
        }
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const { files, types } = event.clipboardData;
    // Copying from an office app puts a picture beside the text; that paste stays a text paste.
    if (!attachments || files.length === 0 || types.includes("text/plain")) return;
    event.preventDefault();
    attachments.add([...files]);
  }

  const open = Boolean(trigger);
  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {open && trigger && (
        <div className="picker">
          <div className="picker-h">
            {trigger.char === "@" ? "Choose an agent" : "Choose a skill"}
          </div>
          {options.length > 0 ? (
            <div id={listId} role="listbox" aria-label={trigger.char === "@" ? "Agents" : "Skills"}>
              {options.map((option, i) => (
                <div
                  key={option.id}
                  id={`${id}-opt-${i}`}
                  role="option"
                  aria-selected={i === index}
                  tabIndex={-1}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    choose(option);
                  }}
                >
                  <span className="pk-n">{option.name}</span>
                  <span className="pk-k">{option.hint}</span>
                  {option.detail && <small>{option.detail}</small>}
                </div>
              ))}
            </div>
          ) : (
            <p className="pk-none">
              {trigger.char === "@"
                ? "No agent matches. Turn one on in Agents."
                : "No skill matches. Make one in Agents & skills."}
            </p>
          )}
        </div>
      )}
      {blocked && (
        <p id={`${id}-blocked`} className="composer-note">
          {blocked}
        </p>
      )}
      {attachments && <UploadList attachments={attachments} />}
      <textarea
        ref={input}
        className="cinput"
        name="message"
        rows={2}
        placeholder="Ask about your notes and tasks. Type @ for an agent, / for a skill"
        disabled={Boolean(blocked)}
        aria-describedby={blocked ? `${id}-blocked` : undefined}
        aria-label="Message"
        role="combobox"
        aria-expanded={open && options.length > 0}
        aria-controls={open && options.length > 0 ? listId : undefined}
        aria-activedescendant={open && options.length > 0 ? `${id}-opt-${index}` : undefined}
        aria-autocomplete="list"
        value={value}
        onChange={(event: ChangeEvent<HTMLTextAreaElement>) => sync(event.target)}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
      />
      <div className="crow">
        {attachments && <FilePicker label="Attach" onFiles={attachments.add} />}
        <span>
          Answers from <span className="tok">@{selected?.spec?.name ?? agentId}</span>
        </span>
        {skill && (
          <span className="skill-chip">
            Using <span className="tok skill">/{skill}</span>
            <button
              type="button"
              className="btn ghost sm"
              aria-label={`Stop using /${skill}`}
              onClick={() => setSkill(null)}
            >
              Remove
            </button>
          </span>
        )}
        <span className="send-group">
          <span className="kbd">Enter</span> {busy ? "queues" : "sends"}
          {threadId && <ContextRing threadId={threadId} />}
          {busy ? (
            <button type="button" className="btn sm" onClick={onStop}>
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
                focusable="false"
              >
                <rect x="6" y="6" width="12" height="12" rx="1.5" />
              </svg>
              Stop
            </button>
          ) : (
            <button
              type="submit"
              className="btn primary sm"
              disabled={Boolean(blocked) || (!value.trim() && !skill)}
            >
              Send
            </button>
          )}
        </span>
      </div>
    </form>
  );
}
