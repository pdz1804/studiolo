import { Link } from "@tanstack/react-router";
import { toApiError } from "../../api/client";
import { formatDate, formatDateTime, shortId } from "../../ui/format";
import { Markdown } from "../../ui/markdown";
import { Tag, untrustedLabel } from "../../ui/tag";
import { reveal } from "../approvals/visible-text";
import { dueState, localDay } from "../board/board-logic";
import { useReviewItems } from "../library/queries";
import { ApprovalsList } from "./approvals-list";
import { DigestTurnOn } from "./digest-turn-on";
import { useDueReviews, useDueTasks, usePendingApprovals, useWeekCounts } from "./queries";
import {
  dueTasks,
  goalRows,
  nextAction,
  recallDueLabel,
  recallRepsLabel,
  stripDayCells,
  stripDayLabel,
  taskDueLabel,
  weekStats,
} from "./today-logic";
import "./today.css";

function SectionHead({ id, title, count }: { id: string; title: string; count?: number }) {
  return (
    <h2 className="today-sec-h" id={id}>
      {title}
      {count !== undefined && (
        <span className={count > 0 ? "today-count has" : "today-count"}>{count}</span>
      )}
    </h2>
  );
}

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <p className="err" role="alert">
      {message}{" "}
      <button className="btn ghost sm" type="button" onClick={onRetry}>
        Try again
      </button>
    </p>
  );
}

function TruncLine({ shown, total }: { shown: number; total: number }) {
  if (total <= shown) return null;
  return (
    <p className="muted sm">
      Showing the first {shown} of {total}.
    </p>
  );
}

export function TodayPage() {
  const now = new Date();
  const day = localDay(now);
  const due = useDueReviews();
  const tasks = useDueTasks(day);
  const drafts = useReviewItems();
  const approvals = usePendingApprovals();
  const week = useWeekCounts();

  const dueRows = due.data?.items ?? [];
  const taskRows = dueTasks(tasks.data?.tasks ?? [], now);
  const draftRows = drafts.data?.items ?? [];
  const pending = approvals.data?.approvals ?? [];
  const stats = week.data ? weekStats(week.data) : null;

  const nextQueries = [approvals, tasks, drafts, due] as const;
  const nextFailed = nextQueries.some((query) => query.isError);
  const nextLoading = nextQueries.some((query) => query.isPending);
  const action = nextAction({
    approvals: pending,
    approvalsTotal: approvals.data?.total ?? 0,
    tasks: tasks.data?.tasks ?? [],
    tasksTotal: tasks.data?.total ?? 0,
    draftsTotal: drafts.data?.total ?? 0,
    dueTotal: due.data?.total ?? 0,
    now,
  });
  const retryNext = () => {
    for (const query of nextQueries) {
      if (query.isError) void query.refetch();
    }
  };

  return (
    <div className="today">
      <div className="view-h">
        <h1 className="view-title" tabIndex={-1}>
          Today
        </h1>
        <span className="muted">{formatDate(now.toISOString())}</span>
      </div>

      <section className="today-next" aria-labelledby="today-next-h">
        <h2 className="today-next-k" id="today-next-h">
          Next action
        </h2>
        {nextFailed ? (
          <LoadError message="Could not load what is waiting." onRetry={retryNext} />
        ) : nextLoading ? (
          <p className="muted sm" role="status">
            Loading what is waiting…
          </p>
        ) : action.kind === "approval" ? (
          <div className="today-next-body">
            <div className="today-next-text">
              <p className="today-next-title">
                {reveal(action.approval.summary ?? action.approval.action)}
              </p>
              <p className="muted sm">Oldest waiting approval</p>
            </div>
            <a className="btn primary sm" href="#today-approvals-h">
              Review in Waiting for you
            </a>
          </div>
        ) : action.kind === "approvals" ? (
          <div className="today-next-body">
            <p className="today-next-title">
              {action.count === 1
                ? "1 approval is waiting"
                : `${action.count} approvals are waiting`}
            </p>
            <a className="btn primary sm" href="#today-approvals-h">
              Review in Waiting for you
            </a>
          </div>
        ) : action.kind === "overdue" ? (
          <div className="today-next-body">
            <div className="today-next-text">
              <p className="today-next-title">{action.task.title}</p>
              <p className="late sm">
                {taskDueLabel(action.task.due ?? "", action.task.column, now)}
              </p>
            </div>
            <Link className="btn primary sm" to="/board" search={{ task: action.task.id }}>
              Open task
            </Link>
          </div>
        ) : action.kind === "tasks" ? (
          <div className="today-next-body">
            <p className="today-next-title">
              {action.count === 1 ? "1 task is due" : `${action.count} tasks are due`}
            </p>
            <Link className="btn primary sm" to="/board">
              Open board
            </Link>
          </div>
        ) : action.kind === "drafts" ? (
          <div className="today-next-body">
            <p className="today-next-title">
              {action.count === 1
                ? "1 draft is waiting in Inbox"
                : `${action.count} drafts are waiting in Inbox`}
            </p>
            <Link className="btn primary sm" to="/inbox">
              Open Inbox
            </Link>
          </div>
        ) : action.kind === "recall" ? (
          <div className="today-next-body">
            <p className="today-next-title">
              {action.count === 1
                ? "1 note is due for recall"
                : `${action.count} notes are due for recall`}
            </p>
            <Link className="btn primary sm" to="/recall">
              Start recall
            </Link>
          </div>
        ) : (
          <p className="today-next-title">Nothing is waiting</p>
        )}
      </section>

      <section className="today-sec" aria-labelledby="today-week-h">
        <h2 className="today-sec-h" id="today-week-h">
          This week
        </h2>
        {week.isError && (
          <LoadError
            message="Could not load this week's counts."
            onRetry={() => void week.refetch()}
          />
        )}
        {week.isPending && <p className="muted sm">Loading</p>}
        {week.data && (
          <>
            <ul className="today-goals" aria-label="Weekly goals">
              {goalRows(week.data.goals).map((row) => (
                <li key={row.key} className={row.met ? "today-goal met" : "today-goal"}>
                  <div className="today-goal-head">
                    <span className="today-goal-label">{row.label}</span>
                    <span className="today-goal-value">{row.value}</span>
                  </div>
                  {row.detail && <p className="muted sm today-goal-detail">{row.detail}</p>}
                  {row.percent !== null && (
                    <div className="today-goal-bar" aria-hidden="true">
                      <span style={{ width: `${row.percent}%` }} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <dl className="today-week">
              {stats?.map((stat) => (
                <div key={stat.label} className="today-stat">
                  <dt>{stat.label}</dt>
                  <dd>{stat.value}</dd>
                </div>
              ))}
            </dl>
            <ol className="today-strip" aria-label="Week strip">
              {week.data.week_strip.map((stripDay) => {
                const cells = stripDayCells(stripDay, day);
                return (
                  <li key={stripDay.date} className="today-strip-day">
                    <time className="today-strip-date" dateTime={stripDay.date}>
                      {stripDayLabel(stripDay.date)}
                    </time>
                    {cells.length > 0 && (
                      <ul className="today-strip-facts">
                        {cells.map((cell) => (
                          <li key={cell.key} className="today-strip-fact">
                            <span className="today-strip-label">{cell.label}:</span>{" "}
                            <span
                              className={
                                cell.value === "unknown"
                                  ? "today-strip-value unknown"
                                  : "today-strip-value"
                              }
                            >
                              {cell.value}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </section>

      <section className="today-sec" aria-labelledby="today-digest-h">
        <h2 className="today-sec-h" id="today-digest-h">
          Weekly digest
        </h2>
        <div className="today-row today-digest">
          <div className="today-digest-text">
            <b>Every Sunday at 20:00</b>
            <span className="muted sm">
              One draft note from the week's new notes and finished tasks.
            </span>
          </div>
          <DigestTurnOn />
        </div>
      </section>

      <section
        className={pending.length > 0 ? "prop-strip today-approvals" : "today-sec"}
        aria-labelledby="today-approvals-h"
      >
        <SectionHead
          id="today-approvals-h"
          title="Waiting for you"
          count={approvals.data ? approvals.data.total : undefined}
        />
        {approvals.isError && (
          <LoadError
            message={toApiError(approvals.error).message}
            onRetry={() => void approvals.refetch()}
          />
        )}
        {approvals.isPending && <p className="muted sm">Loading</p>}
        {approvals.data && (
          <>
            <TruncLine shown={pending.length} total={approvals.data.total} />
            <ApprovalsList approvals={pending} />
          </>
        )}
      </section>

      <section className="today-sec" aria-labelledby="today-recall-h">
        <SectionHead id="today-recall-h" title="Notes to review" count={due.data?.total} />
        {due.isError && (
          <LoadError message={toApiError(due.error).message} onRetry={() => void due.refetch()} />
        )}
        {due.isPending && <p className="muted sm">Loading</p>}
        {due.data && dueRows.length === 0 && (
          <p className="muted sm">Nothing is due for review today.</p>
        )}
        {due.data && dueRows.length > 0 && (
          <>
            <TruncLine shown={dueRows.length} total={due.data.total} />
            <ul className="today-list">
              {dueRows.map((item) => (
                <li key={item.note_id} className="today-row" data-recall-id={item.note_id}>
                  <div className="today-row-top">
                    <Tag>{recallRepsLabel(item.reps)}</Tag>
                    {item.tainted && <Tag kind="web">{untrustedLabel(item.writer)}</Tag>}
                    <span className={item.due_on < due.data.today ? "late sm" : "muted sm"}>
                      {recallDueLabel(item, due.data.today)}
                    </span>
                  </div>
                  <Link className="lnk strong today-title" to="/recall">
                    {item.title}
                  </Link>
                  {item.snippet && <Markdown source={item.snippet} className="today-snip md" />}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="today-sec" aria-labelledby="today-tasks-h">
        <SectionHead
          id="today-tasks-h"
          title="Tasks due"
          count={tasks.data ? tasks.data.total : undefined}
        />
        {tasks.isError && (
          <LoadError
            message={toApiError(tasks.error).message}
            onRetry={() => void tasks.refetch()}
          />
        )}
        {tasks.isPending && <p className="muted sm">Loading</p>}
        {tasks.data && taskRows.length === 0 && <p className="muted sm">No tasks are due today.</p>}
        {tasks.data && taskRows.length > 0 && (
          <>
            <TruncLine shown={taskRows.length} total={tasks.data.total} />
            <ul className="today-list">
              {taskRows.map((task) => {
                const state = dueState(task.due, task.column, now);
                return (
                  <li key={task.id} className="today-row" data-task-id={task.id}>
                    <div className="today-row-top">
                      <span className="idf">{task.ref}</span>
                      <Tag>{task.priority}</Tag>
                      <span className={state === "overdue" ? "late sm" : "muted sm"}>
                        {task.due ? taskDueLabel(task.due, task.column, now) : ""}
                      </span>
                    </div>
                    <Link className="lnk strong today-title" to="/board" search={{ task: task.id }}>
                      {task.title}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      <section className="today-sec" aria-labelledby="today-drafts-h">
        <SectionHead
          id="today-drafts-h"
          title="Drafts waiting"
          count={drafts.data ? drafts.data.total : undefined}
        />
        {drafts.isError && (
          <LoadError
            message={toApiError(drafts.error).message}
            onRetry={() => void drafts.refetch()}
          />
        )}
        {drafts.isPending && <p className="muted sm">Loading</p>}
        {drafts.data && draftRows.length === 0 && (
          <p className="muted sm">No drafts are waiting.</p>
        )}
        {drafts.data && draftRows.length > 0 && (
          <>
            <TruncLine shown={draftRows.length} total={drafts.data.total} />
            <ul className="today-list">
              {draftRows.map((item) => (
                <li key={item.id} className="today-row" data-draft-id={item.id}>
                  <div className="today-row-top">
                    <span className="idf">{shortId(item.id)}</span>
                    <Tag kind="draft">Draft</Tag>
                    {item.tainted && <Tag kind="web">{untrustedLabel(item.writer)}</Tag>}
                    <span className="muted sm">{formatDateTime(item.created)}</span>
                  </div>
                  <Link className="lnk strong today-title" to="/inbox" search={{ note: item.id }}>
                    {item.title}
                  </Link>
                  {item.source_url && <span className="muted sm today-src">{item.source_url}</span>}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
