import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { ApprovalCard } from "../chat/approval-card";
import { SettingsLayout } from "./settings-layout";
import "./memory.css";

type Edit = { id?: string; text: string };
type OriginFilter = "all" | "owner" | "chat";
const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

export function MemoryPage() {
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [origin, setOrigin] = useState<OriginFilter>("all");
  const [edit, setEdit] = useState<Edit | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const query = search.trim();
  const allFacts = useQuery({
    queryKey: ["memory", "facts"],
    queryFn: () => api.memoryFacts(),
  });
  const searchFacts = useQuery({
    queryKey: ["memory", "search", query],
    queryFn: () => api.searchMemory(query),
    enabled: query.length > 0,
  });
  const facts = query ? searchFacts : allFacts;
  const everything = allFacts.data?.facts ?? [];
  const matched = facts.data?.facts ?? [];
  const shown = origin === "all" ? matched : matched.filter((fact) => fact.origin === origin);
  const settings = useQuery({ queryKey: ["memory", "setting"], queryFn: api.memorySetting });
  const approvals = useQuery({
    queryKey: ["approvals", "pending-memory"],
    queryFn: () => api.approvals("pending", "memory.propose"),
  });
  const [receipt, setReceipt] = useState<{ id: string; text: string } | null>(null);
  const receiptRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (receipt) receiptRef.current?.focus();
  }, [receipt]);
  const pending = approvals.data?.approvals.filter(({ id }) => id !== receipt?.id) ?? [];
  const refresh = () => client.invalidateQueries({ queryKey: ["memory"] });
  const saveSetting = useMutation({ mutationFn: api.setMemorySetting, onSuccess: refresh });
  const save = useMutation({
    mutationFn: ({ id, text }: Edit) => (id ? api.editMemory(id, text) : api.addMemory(text)),
    onSuccess: async () => {
      setEdit(null);
      setSearch("");
      setOrigin("all");
      await refresh();
    },
  });
  const forget = useMutation({
    mutationFn: (id: string | null) =>
      id === null
        ? api.forgetAllMemory().then(() => undefined)
        : api.forgetMemory(id).then(() => undefined),
    onSuccess: async (_, id) => {
      if (id === null) setConfirmAll(false);
      await Promise.all([refresh(), client.invalidateQueries({ queryKey: ["approvals"] })]);
    },
  });
  const busy = save.isPending || forget.isPending;
  const error =
    facts.error ??
    allFacts.error ??
    settings.error ??
    saveSetting.error ??
    approvals.error ??
    save.error ??
    forget.error;

  return (
    <SettingsLayout>
      <div className="memory-page">
        <header className="memory-intro">
          <h2 className="memory-title">Memory</h2>
          <p className="muted">Manage what Studiolo remembers about you across chats.</p>
        </header>

        {error && (
          <p className="err" role="alert">
            {toApiError(error).message}
          </p>
        )}

        <div className="memory-preference">
          <label>
            <input
              type="checkbox"
              role="switch"
              aria-checked={settings.data?.ask_before_remembering ?? true}
              checked={settings.data?.ask_before_remembering ?? true}
              disabled={!settings.data || saveSetting.isPending}
              aria-describedby="memory-approval-help"
              onChange={(event) => saveSetting.mutate(event.target.checked)}
            />
            Ask before remembering
          </label>
          <p className="muted sm" id="memory-approval-help">
            Chats that have had attachments and runs using untrusted content always ask first.
          </p>
        </div>

        {receipt && (
          <p ref={receiptRef} tabIndex={-1} role="status">
            {receipt.text}
          </p>
        )}

        {pending.length > 0 && (
          <section aria-labelledby="memory-pending">
            <h3 id="memory-pending">Wants to remember</h3>
            {pending.map(({ id, action, ...fields }) => (
              <ApprovalCard
                key={id}
                approvalId={id}
                action={action}
                listedApproval={{ id, action, ...fields }}
                onDecision={(decision) =>
                  setReceipt({
                    id,
                    text: decision === "approve" ? "Fact remembered." : "Memory request denied.",
                  })
                }
              />
            ))}
          </section>
        )}

        <section aria-labelledby="memory-facts">
          <h3 id="memory-facts">Remembered</h3>
          <div className="memory-toolbar">
            <input
              className="input"
              type="search"
              maxLength={500}
              aria-label="Search remembered facts"
              placeholder="Search remembered facts"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <fieldset className="memory-filters" aria-label="Filter remembered facts">
              <button
                type="button"
                className="btn sm memory-chip"
                aria-pressed={origin === "all"}
                onClick={() => setOrigin("all")}
              >
                All <span className="memory-count">{everything.length}</span>
              </button>
              <button
                type="button"
                className="btn sm memory-chip"
                aria-pressed={origin === "owner"}
                onClick={() => setOrigin("owner")}
              >
                Added by you
              </button>
              <button
                type="button"
                className="btn sm memory-chip"
                aria-pressed={origin === "chat"}
                onClick={() => setOrigin("chat")}
              >
                From chats
              </button>
            </fieldset>
            <button
              className="btn primary"
              type="button"
              disabled={busy || edit !== null || confirmAll}
              onClick={() => {
                save.reset();
                setEdit({ text: "" });
              }}
            >
              Add a fact
            </button>
          </div>

          {edit && (
            <form
              aria-label={edit.id ? "Edit fact" : "Add fact"}
              className="memory-editor"
              onSubmit={(event) => {
                event.preventDefault();
                if (edit.text.trim()) save.mutate({ ...edit, text: edit.text.trim() });
              }}
            >
              <label htmlFor="memory-fact-text">Fact</label>
              <textarea
                className="input"
                id="memory-fact-text"
                rows={3}
                required
                maxLength={500}
                value={edit.text}
                disabled={busy}
                onChange={(event) => setEdit({ ...edit, text: event.target.value })}
              />
              <div className="memory-actions">
                <button type="submit" className="btn primary" disabled={busy || !edit.text.trim()}>
                  Save fact
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    save.reset();
                    setEdit(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {facts.isPending && (
            <p className="muted" role="status">
              Loading remembered facts…
            </p>
          )}
          {facts.data && shown.length === 0 && (
            <p className="muted">
              {matched.length === 0
                ? query
                  ? "No facts match your search."
                  : "No facts remembered yet."
                : "No facts in this filter."}
            </p>
          )}
          {shown.length > 0 && (
            <div className="memory-table">
              <div className="memory-head" aria-hidden="true">
                <span>Fact</span>
                <span>Source</span>
                <span>Added</span>
                <span />
              </div>
              <ul className="memory-list" aria-label="Remembered facts">
                {shown.map((fact) => (
                  <li key={fact.id}>
                    <div className="memory-copy">
                      <div dir="auto">{fact.text}</div>
                    </div>
                    <span className="memory-source">
                      {fact.origin === "owner" ? "Added by you" : "From a chat"}
                    </span>
                    <span className="memory-date">
                      <small className="muted">{DATE.format(new Date(fact.created))}</small>
                    </span>
                    <div className="memory-actions">
                      <button
                        type="button"
                        className="btn sm"
                        disabled={busy || edit !== null || confirmAll}
                        aria-label={`Edit: ${fact.text}`}
                        onClick={() => {
                          save.reset();
                          setEdit({ id: fact.id, text: fact.text });
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn sm memory-danger"
                        disabled={busy || edit !== null || confirmAll}
                        aria-label={`Forget: ${fact.text}`}
                        onClick={() => forget.mutate(fact.id)}
                      >
                        Forget
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <div className="memory-danger-zone">
          {confirmAll ? (
            <fieldset className="memory-confirm" aria-label="Confirm forgetting all facts">
              <div>
                <p className="memory-danger-title">Forget everything</p>
                <p className="muted sm">Deletes every remembered fact. This cannot be undone.</p>
              </div>
              <p>Remove every remembered fact and discard pending memory requests?</p>
              <div className="memory-actions">
                <button
                  type="button"
                  className="btn memory-danger"
                  disabled={busy}
                  onClick={() => forget.mutate(null)}
                >
                  Forget all facts
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    forget.reset();
                    setConfirmAll(false);
                  }}
                >
                  Cancel
                </button>
              </div>
            </fieldset>
          ) : (
            <>
              <div>
                <p className="memory-danger-title">Forget everything</p>
                <p className="muted sm">Deletes every remembered fact. This cannot be undone.</p>
              </div>
              <button
                type="button"
                className="btn sm memory-danger"
                disabled={busy || edit !== null}
                onClick={() => {
                  forget.reset();
                  setConfirmAll(true);
                }}
              >
                Forget everything
              </button>
            </>
          )}
        </div>
      </div>
    </SettingsLayout>
  );
}
