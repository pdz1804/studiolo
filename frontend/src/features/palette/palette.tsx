import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { HELP_URL } from "../../app/nav-items";
import { shortId } from "../../ui/format";
import { useToast } from "../../ui/toast";
import { DEFAULT_AGENT } from "../chat/chat-logic";
import { refreshThreads } from "../chat/queries";
import { useCollections } from "../library/queries";

type Entry = { key: string; label: string; sub: string; run: () => void };

type Props = { open: boolean; onClose: () => void };

/** Ctrl K: jump to a note or collection, or run an action. */
export function Palette({ open, onClose }: Props) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  const [debounced, setDebounced] = useState("");
  const [active, setActive] = useState(0);
  const collections = useCollections();

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) {
      setText("");
      setDebounced("");
      setActive(0);
      if (typeof el.showModal === "function") el.showModal();
      else el.setAttribute("open", "");
    } else if (!open && el.open) {
      if (typeof el.close === "function") el.close();
      else el.removeAttribute("open");
    }
  }, [open]);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(text.trim()), 200);
    return () => clearTimeout(timer);
  }, [text]);

  const hits = useQuery({
    queryKey: ["palette-search", debounced],
    queryFn: () => api.search(debounced, 8),
    enabled: open && debounced.length > 0,
  });

  const taskHits = useQuery({
    queryKey: ["board", "palette-tasks", debounced],
    queryFn: () => api.tasks({ q: debounced, limit: 6 }),
    enabled: open && debounced.length > 0,
  });

  const go = (fn: () => void) => () => {
    onClose();
    fn();
  };
  const q = text.trim().toLowerCase();
  const actions: Entry[] = [
    {
      key: "a-new-note",
      label: "New note",
      sub: "Action",
      run: go(() => void navigate({ to: "/library", search: { note: "new", edit: true } })),
    },
    {
      key: "a-new-task",
      label: "New task",
      sub: "Action",
      run: go(() => void navigate({ to: "/board", search: { add: true } })),
    },
    {
      key: "a-board",
      label: "Open Board",
      sub: "Action",
      run: go(() => void navigate({ to: "/board" })),
    },
    {
      key: "a-new-chat",
      label: "New chat",
      sub: "Action",
      run: go(() => {
        api.createThread(DEFAULT_AGENT).then(
          async (thread) => {
            await refreshThreads(client);
            await navigate({ to: "/chat", search: { thread: thread.id } });
          },
          (e: unknown) => toast(toApiError(e).message),
        );
      }),
    },
    {
      key: "a-chat",
      label: "Open Chat",
      sub: "Action",
      run: go(() => void navigate({ to: "/chat", search: {} })),
    },
    {
      key: "a-agents",
      label: "Open Agents",
      sub: "Action",
      run: go(() => void navigate({ to: "/agents", search: {} })),
    },
    {
      key: "a-review",
      label: "Open Inbox",
      sub: "Action",
      run: go(() => void navigate({ to: "/inbox" })),
    },
    {
      key: "a-trash",
      label: "Open Trash",
      sub: "Action",
      run: go(() => void navigate({ to: "/trash" })),
    },
    {
      key: "a-settings",
      label: "Open Settings",
      sub: "Action",
      run: go(() => void navigate({ to: "/settings" })),
    },
    {
      key: "a-help",
      label: "Open Help",
      sub: "Opens in your browser",
      run: go(() => void window.open(HELP_URL, "_blank", "noopener,noreferrer")),
    },
  ].filter((a) => !q || a.label.toLowerCase().includes(q));

  const colls: Entry[] = (collections.data?.collections ?? [])
    .filter((c) => q && c.name.toLowerCase().includes(q))
    .map((c) => ({
      key: `c-${c.id}`,
      label: c.name,
      sub: "Collection",
      run: go(() => void navigate({ to: "/library", search: { c: c.id } })),
    }));

  const notes: Entry[] = (debounced ? (hits.data?.hits ?? []) : []).map((h) => ({
    key: `n-${h.note_id}`,
    label: h.title,
    sub: `Note ${shortId(h.note_id)}`,
    run: go(() => void navigate({ to: "/library", search: { note: h.note_id } })),
  }));

  const tasks: Entry[] = (debounced ? (taskHits.data?.tasks ?? []) : []).map((t) => ({
    key: `t-${t.id}`,
    label: t.title,
    sub: `Task ${t.ref}`,
    run: go(() => void navigate({ to: "/board", search: { task: t.id } })),
  }));

  const entries = [...notes, ...tasks, ...colls, ...actions].slice(0, 12);

  const activeKey = entries[active]?.key;
  useEffect(() => {
    if (open && activeKey) {
      document.getElementById(`pal-${activeKey}`)?.scrollIntoView?.({ block: "nearest" });
    }
  }, [open, activeKey]);

  function onKey(event: KeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((i) => Math.min(i + 1, entries.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      entries[active]?.run();
    } else if (event.key === "Escape") {
      // A search box clears itself on Esc and swallows the key, so the dialog would stay open
      // until a second Esc. One Esc closes, as the hint says.
      event.preventDefault();
      onClose();
    }
  }

  return (
    // Esc already closes a modal dialog; a click on the backdrop (the dialog itself) closes it too.
    // biome-ignore lint/a11y/useKeyWithClickEvents: pointer-only shortcut, the keyboard has Esc
    <dialog
      ref={dialog}
      className="palette"
      aria-label="Search and actions"
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && onClose()}
    >
      <label className="sr" htmlFor="pq">
        Search notes and collections
      </label>
      <input
        id="pq"
        className="input"
        type="search"
        role="combobox"
        aria-expanded={entries.length > 0}
        aria-autocomplete="list"
        aria-controls="pal-list"
        aria-activedescendant={entries[active] ? `pal-${entries[active].key}` : undefined}
        placeholder="Search notes, tasks and collections, or type an action"
        autoComplete="off"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKey}
      />
      <div id="pal-list" className="pal-list" role="listbox" aria-label="Results">
        {entries.map((entry, index) => (
          <div
            key={entry.key}
            id={`pal-${entry.key}`}
            className="pal-opt"
            role="option"
            aria-selected={index === active}
            tabIndex={-1}
          >
            <button type="button" className="pal-btn" tabIndex={-1} onClick={entry.run}>
              <span>{entry.label}</span>
              <span className="muted sm">{entry.sub}</span>
            </button>
          </div>
        ))}
        {entries.length === 0 && (
          <div className="muted pk-none">
            {hits.isFetching ? "Searching" : `Nothing matches "${text}".`}
          </div>
        )}
      </div>
      <p className="muted sm pal-foot">Enter opens the highlighted result. Esc closes.</p>
    </dialog>
  );
}
