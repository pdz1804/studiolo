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
import type { UsageDay } from "../../api/generated";
import { finite, formatCount, formatUsd, modelLabel } from "../chat/usage-format";
import { SettingsLayout } from "./settings-layout";
import { CostLineChart, dayLabel, KIND_LABELS, KIND_ORDER, KindBarChart } from "./usage-charts";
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

const ROLLING_PRESETS = [
  { id: "7d", label: "7 days", days: 7 },
  { id: "30d", label: "30 days", days: 30 },
  { id: "90d", label: "90 days", days: 90 },
] as const;

const CALENDAR_PRESETS: ReadonlyArray<{ id: string; period: UsagePeriod; label: string }> = [
  { id: "month", period: "month", label: "This month" },
  { id: "year", period: "year", label: "This year" },
];

const WRITER_LABELS: Record<string, string> = {
  owner: "You",
  app_agent: "An agent in the app",
  outside_agent: "An outside agent",
  import: "Folder import",
  unknown: "Unknown writer",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type UsageMode =
  { kind: "period"; period: UsagePeriod } | { kind: "range"; from: string; to: string };

const WRITER_ORDER = ["owner", "app_agent", "outside_agent", "import", "unknown"] as const;

const ZERO_TOTALS: UsageTotals = {
  runs: 0,
  input_tokens: 0,
  output_tokens: 0,
  tokens: 0,
  cost_usd: null,
  priced_runs: 0,
  left_out_runs: 0,
  price_unknown_runs: 0,
  before_cost_tracking_runs: 0,
  local_runs: 0,
};

const budgetKey = ["settings", "budget"] as const;

function localIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDaysIso(iso: string, delta: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + delta);
  return localIsoDate(date);
}

function datePart(value: string): string {
  return value.slice(0, 10);
}

function endDatePart(endIso: string): string {
  return addDaysIso(datePart(endIso), -1);
}

function formatDayFull(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  return `${day} ${MONTHS[month - 1] ?? ""} ${year}`.trim();
}

function formatDayShort(iso: string): string {
  const [, month, day] = iso.split("-").map(Number);
  if (!month || !day) return iso;
  return `${day} ${MONTHS[month - 1] ?? ""}`.trim();
}

function formatRangeLabel(startIso: string, endIso: string): string {
  const start = datePart(startIso);
  const end = endDatePart(endIso);
  if (start === end) return formatDayFull(start);
  if (start.slice(0, 4) === end.slice(0, 4)) {
    return `${formatDayShort(start)} to ${formatDayShort(end)} ${start.slice(0, 4)}`;
  }
  return `${formatDayFull(start)} to ${formatDayFull(end)}`;
}

function deltaNote(current: number | null, previous: number | null): string | null {
  if (current === null || previous === null || previous <= 0) return null;
  const percent = Math.round(((current - previous) / previous) * 100);
  return `${percent >= 0 ? "+" : ""}${percent}% on the previous period`;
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

function SummaryCards({ report }: { report: UsageReport }) {
  const newNotes = report.notes_by_writer.reduce((sum, split) => sum + split.notes, 0);
  const previousNotes = report.previous_new_notes ?? 0;
  const previous = report.previous_totals;
  const costDelta = deltaNote(report.totals.cost_usd ?? null, previous?.cost_usd ?? null);
  const runsDelta = deltaNote(report.totals.runs, previous?.runs ?? null);
  const tokensDelta = deltaNote(report.totals.tokens, previous?.tokens ?? null);
  const notesDelta = deltaNote(newNotes, previousNotes);
  return (
    <div className="usage-panel usage-totals">
      <div className="usage-stats">
        <section className="usage-stat" aria-label="Estimated cost">
          <p className="usage-stat-label">Estimated cost</p>
          <p className="usage-stat-value">
            <CostValue totals={report.totals} />
          </p>
          {costDelta && <p className="usage-stat-note muted sm">{costDelta}</p>}
        </section>
        <section className="usage-stat" aria-label="Runs">
          <p className="usage-stat-label">Runs</p>
          <p className="usage-stat-value">{formatCount(report.totals.runs)}</p>
          <p className="usage-stat-note muted sm">
            {formatCount(report.totals.input_tokens)} in and{" "}
            {formatCount(report.totals.output_tokens)} out, in {formatCount(report.totals.runs)}{" "}
            {report.totals.runs === 1 ? "run" : "runs"}
          </p>
          {runsDelta && <p className="usage-stat-note muted sm">{runsDelta}</p>}
        </section>
        <section className="usage-stat" aria-label="Tokens">
          <p className="usage-stat-label">Tokens</p>
          <p className="usage-stat-value">{formatCount(report.totals.tokens)}</p>
          {tokensDelta && <p className="usage-stat-note muted sm">{tokensDelta}</p>}
        </section>
        <section className="usage-stat" aria-label="New notes">
          <p className="usage-stat-label">New notes</p>
          <p className="usage-stat-value">{formatCount(newNotes)}</p>
          {notesDelta && <p className="usage-stat-note muted sm">{notesDelta}</p>}
        </section>
      </div>
      <Coverage totals={report.totals} />
    </div>
  );
}

function DailyTable({ daily }: { daily: UsageDay[] }) {
  return (
    <div className="usage-panel usage-table-panel">
      <div className="usage-table-wrap">
        <table className="usage-table" aria-label="Daily usage">
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col" className="usage-num-col">
                Runs
              </th>
              <th scope="col" className="usage-num-col">
                New notes
              </th>
              <th scope="col" className="usage-num-col">
                Tokens
              </th>
              <th scope="col">Estimated cost</th>
            </tr>
          </thead>
          <tbody>
            {daily.map((day) => (
              <tr key={day.date}>
                <th scope="row">{formatDayFull(day.date)}</th>
                <td className="usage-num">{formatCount(day.runs)}</td>
                <td className="usage-num">{formatCount(day.new_notes ?? 0)}</td>
                <td className="usage-num">{formatCount(day.tokens)}</td>
                <td>
                  <CostValue totals={day} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function UsageSplits({ report }: { report: UsageReport }) {
  const total = report.totals.tokens;
  const writers = report.notes_by_writer;
  const writersBy = new Map(writers.map((split) => [split.writer, split.notes]));
  const shownWriters = WRITER_ORDER.map((writer) => ({
    writer,
    notes: writersBy.get(writer) ?? 0,
  }));
  const kindsBy = new Map(report.by_kind.map((split) => [split.kind, split]));
  const shownKinds = KIND_ORDER.map((kind) => kindsBy.get(kind) ?? { ...ZERO_TOTALS, kind });
  const maxNotes = shownWriters.reduce((max, split) => Math.max(max, split.notes), 0);
  const maxTokens = report.by_model.reduce((max, split) => Math.max(max, split.tokens), 0);
  return (
    <>
      <div className="usage-splits">
        <section className="usage-section" aria-labelledby="usage-model-h">
          <h3 id="usage-model-h">Cost by model</h3>
          <ul className="usage-list" aria-label="Usage by model">
            {report.by_model.length === 0 && (
              <li className="usage-empty muted">No finished runs in this period.</li>
            )}
            {report.by_model.map((split) => {
              const profiles = split.profiles ?? [];
              const width = maxTokens > 0 ? Math.round((split.tokens / maxTokens) * 100) : 0;
              return (
                <li
                  key={`${split.provider ?? ""}:${split.model ?? ""}`}
                  className="usage-row usage-row-model"
                >
                  <span className="usage-name">
                    {modelLabel(split.provider, split.model)}
                    {profiles.length > 0 && (
                      <span className="muted sm"> {profiles.join(", ")}</span>
                    )}
                  </span>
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

        <section className="usage-section" aria-labelledby="usage-writers-h">
          <h3 id="usage-writers-h">New notes by writer</h3>
          <ul className="usage-list" aria-label="New notes by writer">
            {writers.length === 0 && (
              <li className="usage-empty muted">No new notes in this period.</li>
            )}
            {writers.length > 0 &&
              shownWriters.map((split) => {
                const width = maxNotes > 0 ? Math.round((split.notes / maxNotes) * 100) : 0;
                return (
                  <li key={split.writer} className="usage-row usage-row-writer">
                    <span className="usage-name">
                      {WRITER_LABELS[split.writer] ?? split.writer}
                    </span>
                    <span className="usage-bar" aria-hidden="true">
                      <span className="usage-bar-fill" style={{ width: `${width}%` }} />
                    </span>
                    <span className="usage-num">
                      <span>{formatCount(split.notes)}</span>
                      <span className="sr"> {split.notes === 1 ? "note" : "notes"}</span>
                    </span>
                  </li>
                );
              })}
          </ul>
          <p className="muted sm">
            Outside agents connect over MCP or the command line; folder imports are counted from
            their import record. Notes with no recorded writer are counted as unknown, not guessed.
          </p>
        </section>
      </div>

      <section className="usage-section" aria-labelledby="usage-kind-h">
        <h3 id="usage-kind-h">By kind of work</h3>
        <ul className="usage-list" aria-label="Usage by kind of work">
          {report.by_kind.length === 0 && (
            <li className="usage-empty muted">No finished runs in this period.</li>
          )}
          {report.by_kind.length > 0 &&
            shownKinds.map((split) => {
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

      <section className="usage-section" aria-labelledby="usage-chats-h">
        <h3 id="usage-chats-h">Most expensive chats</h3>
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
            {percent != null && (
              <div
                className="usage-progress"
                role="progressbar"
                aria-label="Monthly budget used"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(100, Math.max(0, Math.round(percent)))}
              >
                <span style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
              </div>
            )}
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

export function UsagePage() {
  const [mode, setMode] = useState<UsageMode>({ kind: "period", period: "month" });
  const [rollingPreset, setRollingPreset] = useState<string | null>(null);
  const [fromInput, setFromInput] = useState("");
  const [toInput, setToInput] = useState("");
  const [tableView, setTableView] = useState(false);

  const usage = useQuery({
    queryKey:
      mode.kind === "period"
        ? ["settings", "usage", mode.period]
        : ["settings", "usage", mode.from, mode.to],
    queryFn: () =>
      api.usageReport(mode.kind === "period" ? mode.period : { from: mode.from, to: mode.to }),
  });
  const exportCsv = useMutation({
    mutationFn: () =>
      api.exportUsage(mode.kind === "period" ? mode.period : { from: mode.from, to: mode.to }),
    onSuccess: (data) => downloadCsv(data.filename, data.content, data.content_type ?? "text/csv"),
  });
  const error = usage.error ?? exportCsv.error;

  const reportStart = usage.data?.start;
  const reportEnd = usage.data?.end;
  useEffect(() => {
    if (!reportStart || !reportEnd) return;
    setFromInput(datePart(reportStart));
    setToInput(endDatePart(reportEnd));
  }, [reportStart, reportEnd]);

  function choosePeriod(period: UsagePeriod) {
    setMode({ kind: "period", period });
    setRollingPreset(null);
  }

  function chooseRolling(days: number, presetKey: string) {
    const to = localIsoDate(new Date());
    const from = addDaysIso(to, -(days - 1));
    setMode({ kind: "range", from, to });
    setFromInput(from);
    setToInput(to);
    setRollingPreset(presetKey);
  }

  function changeFrom(value: string) {
    if (!value) {
      setFromInput(reportStart ? datePart(reportStart) : fromInput);
      return;
    }
    setFromInput(value);
    setRollingPreset(null);
    if (toInput) setMode({ kind: "range", from: value, to: toInput });
  }

  function changeTo(value: string) {
    if (!value) {
      setToInput(reportEnd ? endDatePart(reportEnd) : toInput);
      return;
    }
    setToInput(value);
    setRollingPreset(null);
    if (fromInput) setMode({ kind: "range", from: fromInput, to: value });
  }

  function isPeriod(period: UsagePeriod): boolean {
    return mode.kind === "period" && mode.period === period;
  }

  const heading = mode.kind === "period" ? PERIOD_TITLES[mode.period] : "Chosen dates";
  const daily = usage.data?.daily ?? [];
  const lastPriced = [...daily].reverse().find((day) => finite(day.cost_usd) !== null);
  const lastPricedCost = lastPriced ? finite(lastPriced.cost_usd) : null;
  const rangeLabel = usage.data ? formatRangeLabel(usage.data.start, usage.data.end) : "";

  return (
    <SettingsLayout>
      <div className="usage-page">
        <header className="usage-intro">
          <h2 className="usage-title">Usage &amp; budget</h2>
          <p className="muted">
            What the assistant used. All dollar amounts are estimates in US dollars; your provider's
            bill is the truth.
          </p>
        </header>

        {error && (
          <p className="err" role="alert">
            {toApiError(error).message}
          </p>
        )}

        <section className="usage-section" aria-labelledby="usage-totals-h">
          <h3 id="usage-totals-h" className="usage-period-heading">
            {heading}
          </h3>
          <div className="usage-toolbar">
            <fieldset className="usage-period usage-presets">
              <legend className="sr">Date presets</legend>
              {ROLLING_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="btn sm"
                  aria-pressed={rollingPreset === preset.id}
                  onClick={() => chooseRolling(preset.days, preset.id)}
                >
                  {preset.label}
                </button>
              ))}
              {CALENDAR_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="btn sm"
                  aria-pressed={isPeriod(preset.period)}
                  onClick={() => choosePeriod(preset.period)}
                >
                  {preset.label}
                </button>
              ))}
            </fieldset>
            <div className="usage-dates">
              <div className="usage-date-field">
                <label htmlFor="usage-from">From</label>
                <input
                  id="usage-from"
                  className="input usage-date-input"
                  type="date"
                  value={fromInput}
                  onChange={(event) => changeFrom(event.target.value)}
                />
              </div>
              <div className="usage-date-field">
                <label htmlFor="usage-to">To</label>
                <input
                  id="usage-to"
                  className="input usage-date-input"
                  type="date"
                  value={toInput}
                  onChange={(event) => changeTo(event.target.value)}
                />
              </div>
            </div>
          </div>
          <div className="usage-toolbar usage-toolbar-sub">
            <fieldset className="usage-period">
              <legend className="sr">Period</legend>
              {PERIODS.map((choice) => (
                <button
                  key={choice.id}
                  type="button"
                  className="btn sm"
                  aria-pressed={isPeriod(choice.id)}
                  onClick={() => choosePeriod(choice.id)}
                >
                  {choice.label}
                </button>
              ))}
            </fieldset>
            <div className="usage-actions">
              <button
                type="button"
                className="btn sm"
                aria-pressed={tableView}
                onClick={() => setTableView((value) => !value)}
              >
                {tableView ? "Show as charts" : "Show as table"}
              </button>
              <button
                type="button"
                className="btn sm"
                disabled={exportCsv.isPending}
                onClick={() => exportCsv.mutate()}
              >
                {exportCsv.isPending ? "Preparing CSV" : "Download CSV"}
              </button>
            </div>
          </div>
          {usage.data && (
            <p className="usage-range-caption muted sm">
              {rangeLabel} · {daily.length} {daily.length === 1 ? "day" : "days"} · Time, kind,
              model, tokens and cost in the CSV.
            </p>
          )}
          {usage.isPending && <p className="muted">Reading usage.</p>}
          {usage.data && (
            <>
              <SummaryCards report={usage.data} />
              {tableView ? (
                <DailyTable daily={daily} />
              ) : (
                <div className="usage-charts">
                  <section className="usage-panel usage-chart-card" aria-labelledby="usage-cost-h">
                    <div className="usage-chart-head">
                      <h4 id="usage-cost-h">Estimated cost per day</h4>
                      {lastPriced && lastPricedCost !== null && (
                        <span className="usage-chart-callout">
                          {dayLabel(lastPriced.date)}: {formatUsd(lastPricedCost)} estimate
                        </span>
                      )}
                    </div>
                    <CostLineChart daily={daily} />
                  </section>
                  <section className="usage-panel usage-chart-card" aria-labelledby="usage-kind-h2">
                    <div className="usage-chart-head">
                      <h4 id="usage-kind-h2">Tokens by kind of work</h4>
                    </div>
                    <KindBarChart daily={daily} />
                  </section>
                </div>
              )}
              <UsageSplits report={usage.data} />
            </>
          )}
        </section>

        <BudgetSection />
      </div>
    </SettingsLayout>
  );
}
