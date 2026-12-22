import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import {
  api,
  type BudgetStatus,
  type UsagePeriod,
  type UsageReport,
  type UsageTotals,
} from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatCount, formatUsd, modelLabel } from "../chat/usage-format";
import { SettingsLayout } from "./settings-layout";
import "./usage.css";

const PERIODS: ReadonlyArray<{ id: UsagePeriod; label: string }> = [
  { id: "day", label: "Day" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
  { id: "year", label: "Year" },
];

const PERIOD_TITLES: Record<UsagePeriod, string> = {
  day: "Today",
  week: "This week",
  month: "This month",
  year: "This year",
};

const KIND_LABELS: Record<string, string> = {
  chat: "Chat",
  automation: "Automations",
  capture: "Captures",
  summary: "Summaries",
  other: "Other",
};

const WRITER_LABELS: Record<string, string> = {
  owner: "You",
  app_agent: "An agent in the app",
  outside_agent: "An outside agent",
  import: "Folder import",
  unknown: "Unknown writer",
};

const budgetKey = ["settings", "budget"] as const;
const searchKey = ["settings", "search"] as const;
const storageKey = ["settings", "storage"] as const;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function downloadCsv(filename: string, content: string, contentType: string) {
  const blob = new Blob([content], { type: contentType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/** Tokens and an estimate when priced, otherwise what the unpriced runs say; never $0 for unknown. */
function CostValue({ totals }: { totals: UsageTotals }) {
  const usd = totals.cost_usd ?? null;
  const notes: ReactNode[] = [];
  if (usd !== null) {
    notes.push(
      <span key="amount" className="usage-amount">
        <b>{formatUsd(usd)}</b> <span className="usage-estimate">estimate</span>
      </span>,
    );
  }
  if (totals.price_unknown_runs > 0) {
    notes.push(
      <Link key="unknown" to="/settings" className="lnk">
        price unknown
      </Link>,
    );
  }
  if (totals.local_runs > 0) notes.push(<span key="local">local, no charge</span>);
  if (totals.before_cost_tracking_runs > 0) {
    notes.push(<span key="before">before cost tracking</span>);
  }
  if (usd === null && notes.length === 0) {
    notes.push(
      <span key="none" className="muted">
        {totals.runs === 0 ? "no runs" : "price unknown"}
      </span>,
    );
  }
  return <span className="usage-cost">{notes}</span>;
}

function Coverage({ totals }: { totals: UsageTotals }) {
  const parts: string[] = [];
  if (totals.price_unknown_runs > 0) parts.push(`${totals.price_unknown_runs} price unknown`);
  if (totals.before_cost_tracking_runs > 0) {
    parts.push(`${totals.before_cost_tracking_runs} before cost tracking`);
  }
  return (
    <div className="usage-coverage">
      {totals.left_out_runs > 0 && (
        <p className="muted sm">
          Leaves out {formatCount(totals.left_out_runs)}{" "}
          {totals.left_out_runs === 1 ? "run" : "runs"} from the estimate
          {parts.length > 0 ? `: ${parts.join(", ")}` : ""}.
        </p>
      )}
      {totals.local_runs > 0 && (
        <p className="muted sm">
          {formatCount(totals.local_runs)} {totals.local_runs === 1 ? "run" : "runs"} local, no
          charge.
        </p>
      )}
    </div>
  );
}

function UsageSplits({ report }: { report: UsageReport }) {
  const total = report.totals.tokens;
  const writers = report.notes_by_writer ?? [];
  return (
    <>
      <section className="usage-section" aria-labelledby="usage-writers-h">
        <h3 id="usage-writers-h">New notes by writer</h3>
        <ul className="usage-list" aria-label="New notes by writer">
          {writers.length === 0 && (
            <li className="usage-empty muted">No new notes in this period.</li>
          )}
          {writers.map((split) => (
            <li key={split.writer} className="usage-row usage-row-writer">
              <span className="usage-name">{WRITER_LABELS[split.writer] ?? split.writer}</span>
              <span className="usage-num">
                <span>{formatCount(split.notes)}</span>
                <span className="sr"> {split.notes === 1 ? "note" : "notes"}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="muted sm">
          Outside agents connect over MCP or the command line; folder imports are counted from their
          import record. Notes with no recorded writer are counted as unknown, not guessed.
        </p>
      </section>

      <section className="usage-section" aria-labelledby="usage-kind-h">
        <h3 id="usage-kind-h">By kind of work</h3>
        <ul className="usage-list" aria-label="Usage by kind of work">
          {report.by_kind.length === 0 && (
            <li className="usage-empty muted">No finished runs in this period.</li>
          )}
          {report.by_kind.map((split) => {
            const width = total > 0 ? Math.round((split.tokens / total) * 100) : 0;
            return (
              <li key={split.kind} className="usage-row">
                <span className="usage-name">{KIND_LABELS[split.kind] ?? split.kind}</span>
                <span className="usage-bar" aria-hidden="true">
                  <span className="usage-bar-fill" style={{ width: `${width}%` }} />
                </span>
                <span className="usage-num">
                  <span>{formatCount(split.tokens)}</span>
                  <span className="sr"> tokens</span>
                </span>
                <CostValue totals={split} />
              </li>
            );
          })}
        </ul>
      </section>

      <section className="usage-section" aria-labelledby="usage-model-h">
        <h3 id="usage-model-h">By model</h3>
        <ul className="usage-list" aria-label="Usage by model">
          {report.by_model.length === 0 && (
            <li className="usage-empty muted">No finished runs in this period.</li>
          )}
          {report.by_model.map((split) => {
            const profiles = split.profiles ?? [];
            return (
              <li
                key={`${split.provider ?? ""}:${split.model ?? ""}`}
                className="usage-row usage-row-model"
              >
                <span className="usage-name">
                  {modelLabel(split.provider, split.model)}
                  {profiles.length > 0 && <span className="muted sm"> {profiles.join(", ")}</span>}
                </span>
                <span className="usage-num">
                  <span>{formatCount(split.tokens)}</span>
                  <span className="sr"> tokens</span>
                </span>
                <CostValue totals={split} />
              </li>
            );
          })}
        </ul>
      </section>

      <section className="usage-section" aria-labelledby="usage-chats-h">
        <h3 id="usage-chats-h">Dearest chats</h3>
        <ul className="usage-list" aria-label="Dearest chats">
          {report.dearest_chats.length === 0 && (
            <li className="usage-empty muted">No chats in this period.</li>
          )}
          {report.dearest_chats.map((chat) => (
            <li key={chat.thread_id} className="usage-row usage-row-chat">
              <span className="usage-name">{chat.title ?? "Untitled chat"}</span>
              <span className="usage-num">
                <span>{formatCount(chat.tokens)}</span>
                <span className="sr"> tokens</span>
              </span>
              <CostValue totals={chat} />
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function BudgetSection() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: budgetKey, queryFn: api.budget });
  const current = query.data;
  const [kind, setKind] = useState<BudgetStatus["kind"]>("money");
  const [limit, setLimit] = useState("0");
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (current && !dirty) {
      setKind(current.kind);
      setLimit(String(current.limit));
    }
  }, [current, dirty]);

  const save = useMutation({
    mutationFn: (body: { kind: BudgetStatus["kind"]; limit: number }) => api.setBudget(body),
    onSuccess: (data) => {
      client.setQueryData(budgetKey, data);
      setDirty(false);
    },
  });
  const allow = useMutation({
    mutationFn: (allowed: boolean) => api.allowBudget(allowed),
    onSuccess: (data) => client.setQueryData(budgetKey, data),
  });
  const error = query.error ?? save.error ?? allow.error;
  const money = (current?.kind ?? kind) === "money";
  const percent = current?.percent ?? null;
  const used =
    money && current?.used_usd != null ? (
      <span className="usage-amount">
        <b>{formatUsd(current.used_usd)}</b> <span className="usage-estimate">estimate</span>
      </span>
    ) : money ? (
      <span className="muted">no priced runs yet</span>
    ) : (
      <span>{formatCount(current?.used_tokens ?? 0)} tokens</span>
    );
  const budgetLimit = current?.limit ?? 0;
  const limitText =
    budgetLimit <= 0
      ? "this month, no limit set"
      : money
        ? `of ${formatUsd(budgetLimit)} limit`
        : `of ${formatCount(budgetLimit)} tokens`;
  const notes =
    current?.note ??
    (money && (current?.left_out_runs ?? 0) > 0
      ? `A money budget cannot count ${current?.left_out_runs} ${
          current?.left_out_runs === 1 ? "run" : "runs"
        } with unknown cost; a token budget counts them.`
      : null);

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate({ kind, limit: Math.max(0, Number(limit) || 0) });
  }

  return (
    <section className="usage-section" aria-labelledby="budget-h">
      <h3 id="budget-h">Monthly budget</h3>
      {error && (
        <p className="err" role="alert">
          {toApiError(error).message}
        </p>
      )}
      <div className="usage-panel usage-budget">
        {current && (
          <>
            <p className="usage-budget-used">
              {used} {limitText}
              {percent != null && ` · ${Math.round(percent)}% used`}
            </p>
            {current.level === "warning" && (
              <p className="usage-budget-warn">
                You have used {Math.round(percent ?? 0)}% of this month's budget.
              </p>
            )}
            {current.level === "reached" && (
              <p className="usage-budget-warn">This month's budget is used up.</p>
            )}
            {notes && <p className="muted sm usage-budget-note">{notes}</p>}
          </>
        )}
        <form className="usage-budget-form" onSubmit={submit}>
          <div className="field">
            <label htmlFor="budget-kind">Budget in</label>
            <select
              id="budget-kind"
              className="input"
              value={kind}
              disabled={!current || save.isPending}
              onChange={(event) => {
                setKind(event.target.value as BudgetStatus["kind"]);
                setDirty(true);
              }}
            >
              <option value="money">Money (US dollars)</option>
              <option value="tokens">Tokens</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="budget-limit">
              {kind === "money" ? "Monthly limit in US dollars" : "Monthly limit in tokens"}
            </label>
            <input
              id="budget-limit"
              className="input"
              type="number"
              min={0}
              step={kind === "money" ? "any" : 1}
              value={limit}
              disabled={!current || save.isPending}
              onChange={(event) => {
                setLimit(event.target.value);
                setDirty(true);
              }}
            />
          </div>
          <button type="submit" className="btn primary" disabled={!current || save.isPending}>
            {save.isPending ? "Saving" : "Save budget"}
          </button>
        </form>
        <p className="muted sm">
          A limit of 0 turns the budget off. Unknown prices will not count toward a money budget.
        </p>
        <div className="usage-preference">
          <label>
            <input
              type="checkbox"
              role="switch"
              aria-checked={current?.allowed ?? false}
              checked={current?.allowed ?? false}
              disabled={!current || allow.isPending}
              aria-describedby="budget-allow-help"
              onChange={(event) => allow.mutate(event.target.checked)}
            />
            Allow until the end of the month
          </label>
          <p className="muted sm" id="budget-allow-help">
            Lets chats send and waiting work run for the rest of this local month. It turns off
            again on the first day of next month.
          </p>
        </div>
      </div>
    </section>
  );
}

function SearchSection() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: searchKey,
    queryFn: api.searchMeaning,
    refetchInterval: (query) => (query.state.data?.downloading ? 1000 : false),
  });
  const change = useMutation({
    mutationFn: (enabled: boolean) => api.setSearchMeaning(enabled),
    onSuccess: (data) => client.setQueryData(searchKey, data),
  });
  const error = query.error ?? change.error;
  const data = query.data;
  const total = data ? formatBytes(data.total_bytes) : "";
  return (
    <section className="usage-section" aria-labelledby="search-h">
      <h3 id="search-h">Search by meaning</h3>
      {error && (
        <p className="err" role="alert">
          {toApiError(error).message}
        </p>
      )}
      <div className="usage-panel usage-search">
        <div className="usage-preference">
          <label>
            <input
              type="checkbox"
              role="switch"
              aria-checked={data?.enabled ?? false}
              checked={data?.enabled ?? false}
              disabled={!data || change.isPending}
              aria-describedby="search-meaning-help"
              onChange={(event) => change.mutate(event.target.checked)}
            />
            Search notes by meaning
          </label>
          <p className="muted sm" id="search-meaning-help">
            Finds notes across languages, even when the words are different. Downloads a local model
            once{total ? ` (${total})` : ""} and keeps it on this computer. Off searches by keyword
            only.
          </p>
        </div>
        {data?.enabled && !data.model_ready && data.downloading && (
          <div className="usage-download" role="status">
            <progress
              max={data.total_bytes || 1}
              value={Math.min(data.downloaded_bytes, data.total_bytes)}
              aria-label="Downloading the search model"
            />
            <p className="muted sm">
              Downloading the search model: {formatBytes(data.downloaded_bytes)} of{" "}
              {formatBytes(data.total_bytes)}.
            </p>
          </div>
        )}
        {data?.enabled && !data.model_ready && !data.downloading && (
          <div className="usage-download">
            <p className="err" role="alert">
              The search model could not be downloaded{data.error ? `: ${data.error}` : ""}.
            </p>
            <button
              type="button"
              className="btn sm"
              disabled={change.isPending}
              onClick={() => change.mutate(true)}
            >
              {change.isPending ? "Retrying" : "Retry"}
            </button>
          </div>
        )}
        {data?.enabled && data.model_ready && (
          <p className="muted sm" role="status">
            Search by meaning is on. Notes are embedded in the background; keyword search works
            meanwhile.
          </p>
        )}
      </div>
    </section>
  );
}

function StorageSection() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: storageKey, queryFn: api.storageUsage });
  const backup = useMutation({
    mutationFn: api.backupStorage,
    onSuccess: () => client.invalidateQueries({ queryKey: storageKey }),
  });
  const error = query.error ?? backup.error;
  const data = query.data;
  return (
    <section className="usage-section" aria-labelledby="storage-h">
      <h3 id="storage-h">Storage</h3>
      {error && (
        <p className="err" role="alert">
          {toApiError(error).message}
        </p>
      )}
      {backup.data && (
        <p role="status" className="status status-ok">
          Saved {backup.data.filename} ({formatBytes(backup.data.size_bytes)}) to{" "}
          <span className="idf">{backup.data.path}</span>
        </p>
      )}
      {query.isPending && <p className="muted">Reading storage.</p>}
      {data && (
        <ul className="usage-list usage-storage" aria-label="Storage">
          <li className="usage-storage-row">
            <span className="usage-storage-main">
              <span className="usage-name">Notes</span>
              <span className="muted sm">
                {formatCount(data.vault_notes)} Markdown {data.vault_notes === 1 ? "file" : "files"}{" "}
                in your vault folder
              </span>
            </span>
            <span className="usage-num">{formatBytes(data.vault_bytes)}</span>
            <Link to="/library" className="btn sm">
              Open
            </Link>
          </li>
          <li className="usage-storage-row">
            <span className="usage-storage-main">
              <span className="usage-name">Attachments</span>
              <span className="muted sm">
                {formatCount(data.attachments_files)}{" "}
                {data.attachments_files === 1 ? "file" : "files"} in{" "}
                {formatCount(data.attachment_chats)}{" "}
                {data.attachment_chats === 1 ? "chat" : "chats"}
              </span>
            </span>
            <span className="usage-num">{formatBytes(data.attachments_bytes)}</span>
            <Link to="/chat" className="btn sm">
              Manage
            </Link>
          </li>
          <li className="usage-storage-row">
            <span className="usage-storage-main">
              <span className="usage-name">Chats, tasks and history</span>
              <span className="muted sm">The Studiolo database</span>
            </span>
            <span className="usage-num">{formatBytes(data.database_bytes)}</span>
            <button
              type="button"
              className="btn sm"
              disabled={backup.isPending}
              onClick={() => backup.mutate()}
            >
              {backup.isPending ? "Backing up" : "Back up"}
            </button>
          </li>
        </ul>
      )}
    </section>
  );
}

export function UsagePage() {
  const [period, setPeriod] = useState<UsagePeriod>("month");
  const usage = useQuery({
    queryKey: ["settings", "usage", period],
    queryFn: () => api.usageReport(period),
  });
  const exportCsv = useMutation({
    mutationFn: () => api.exportUsage(period),
    onSuccess: (data) => downloadCsv(data.filename, data.content, data.content_type ?? "text/csv"),
  });
  const error = usage.error ?? exportCsv.error;

  return (
    <SettingsLayout>
      <div className="usage-page">
        <header className="usage-intro">
          <h2 className="usage-title">Usage &amp; storage</h2>
          <p className="muted">
            What the assistant used, and the space Studiolo takes on this computer. All dollar
            amounts are estimates in US dollars; your provider's bill is the truth.
          </p>
        </header>

        {error && (
          <p className="err" role="alert">
            {toApiError(error).message}
          </p>
        )}

        <section className="usage-section" aria-labelledby="usage-totals-h">
          <div className="usage-head">
            <h3 id="usage-totals-h">{PERIOD_TITLES[period]}</h3>
            <fieldset className="usage-period">
              <legend className="sr">Period</legend>
              {PERIODS.map((choice) => (
                <button
                  key={choice.id}
                  type="button"
                  className="btn sm"
                  aria-pressed={period === choice.id}
                  onClick={() => setPeriod(choice.id)}
                >
                  {choice.label}
                </button>
              ))}
            </fieldset>
          </div>
          {usage.isPending && <p className="muted">Reading usage.</p>}
          {usage.data && (
            <div className="usage-panel usage-totals">
              <p>
                {formatCount(usage.data.totals.input_tokens)} in and{" "}
                {formatCount(usage.data.totals.output_tokens)} out, in{" "}
                {formatCount(usage.data.totals.runs)}{" "}
                {usage.data.totals.runs === 1 ? "run" : "runs"}
              </p>
              <p className="usage-total-cost">
                Estimated cost: <CostValue totals={usage.data.totals} />
              </p>
              <Coverage totals={usage.data.totals} />
              <div className="usage-export">
                <button
                  type="button"
                  className="btn sm"
                  disabled={exportCsv.isPending}
                  onClick={() => exportCsv.mutate()}
                >
                  {exportCsv.isPending ? "Preparing CSV" : "Download CSV"}
                </button>
                <span className="muted sm">
                  Time, kind, model, tokens and cost for this period.
                </span>
              </div>
            </div>
          )}
          {usage.data && <UsageSplits report={usage.data} />}
        </section>

        <BudgetSection />
        <SearchSection />
        <StorageSection />
      </div>
    </SettingsLayout>
  );
}
