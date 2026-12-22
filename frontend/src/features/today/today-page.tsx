import { Link } from "@tanstack/react-router";
import type { ApprovalRecord } from "../../api/actions";
import { toApiError } from "../../api/client";
import { formatDate, formatDateTime, shortId } from "../../ui/format";
import { Markdown } from "../../ui/markdown";
import { Tag } from "../../ui/tag";
import { dueState, localDay } from "../board/board-logic";
import { proposerName } from "../board/proposal-strip";
import { ApprovalCard } from "../chat/approval-card";
import { useReviewItems } from "../library/queries";
import { DigestTurnOn } from "./digest-turn-on";
import { useDueReviews, useDueTasks, usePendingApprovals, useWeekCounts } from "./queries";
import {
  approvalTarget,
  dueTasks,
  recallDueLabel,
  recallRepsLabel,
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

function ApprovalRow({ approval }: { approval: ApprovalRecord }) {
  const target = approvalTarget(approval);
  const summary = approval.summary ?? approval.action;
  const text = (
    <div className="today-approval-text">
      <b>{summary}</b>
      <span className="muted sm">
        {" "}
        Asked by {proposerName(approval.actor)}. Nothing changes until you decide.
      </span>
    </div>
  );
  if (target.where === "inline") {
    return (
      <li className="today-approval today-approval-inline">
        {text}
        <ApprovalCard approvalId={approval.id} action={approval.action} listedApproval={approval} />
      </li>
    );
  }
  return (
    <li className="today-approval">
      {text}
      {target.where === "board" ? (
        <Link className="btn sm" to="/board" search={target.taskId ? { task: target.taskId } : {}}>
          Open on Board
        </Link>
      ) : (
        <Link className="btn sm" to="/settings/memory">
          Open Memory
        </Link>
      )}
    </li>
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

  return (
    <div className="today">
      <div className="view-h">
        <h1 className="view-title" tabIndex={-1}>
          Today
        </h1>
        <span className="muted">{formatDate(now.toISOString())}</span>
      </div>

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
        {stats && (
          <dl className="today-week">
            {stats.map((stat) => (
              <div key={stat.label} className="today-stat">
                <dt>{stat.label}</dt>
                <dd>{stat.value}</dd>
              </div>
            ))}
          </dl>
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
          title="Approvals waiting"
          count={approvals.data ? approvals.data.total : undefined}
        />
        {approvals.isError && (
          <LoadError
            message={toApiError(approvals.error).message}
            onRetry={() => void approvals.refetch()}
          />
        )}
        {approvals.isPending && <p className="muted sm">Loading</p>}
        {approvals.data && pending.length === 0 && (
          <p className="muted sm">Nothing is waiting for your approval.</p>
        )}
        {approvals.data && pending.length > 0 && (
          <>
            <TruncLine shown={pending.length} total={approvals.data.total} />
            <ul className="today-approval-list">
              {pending.map((approval) => (
                <ApprovalRow key={approval.id} approval={approval} />
              ))}
            </ul>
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
                    {item.tainted && <Tag kind="web">From the web</Tag>}
                    <span className={item.due_on < due.data.today ? "late sm" : "muted sm"}>
                      {recallDueLabel(item, due.data.today)}
                    </span>
                  </div>
                  <Link
                    className="lnk strong today-title"
                    to="/library"
                    search={{ note: item.note_id }}
                  >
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
                    {item.tainted && <Tag kind="web">From the web</Tag>}
                    <span className="muted sm">{formatDateTime(item.created)}</span>
                  </div>
                  <Link
                    className="lnk strong today-title"
                    to="/library"
                    search={{ c: "review", note: item.id }}
                  >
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
