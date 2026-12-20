import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { SettingsLayout } from "./settings-layout";
import "./agents.css";

const INITIAL_TOOLS = 6;

const PERMISSION_LABELS: Record<string, string> = {
  read: "Reads",
  write: "Asks you first",
  dangerous: "Asks you first",
};

function permissionLabel(permission: string | null | undefined): string {
  if (!permission) return "Skill";
  return PERMISSION_LABELS[permission] ?? "Asks you first";
}

export function AgentsPage() {
  const query = useQuery({ queryKey: ["settings", "agents"], queryFn: api.agentsTools });
  const [showAll, setShowAll] = useState(false);
  const data = query.data;
  const score = data?.score;
  const missed = score?.missed ?? [];
  const tools = data?.tools ?? [];
  const visible = showAll ? tools : tools.slice(0, INITIAL_TOOLS);
  const percent = score ? Math.min(100, Math.max(0, score.score * 100)) : 0;

  return (
    <SettingsLayout>
      <div className="agents-settings">
        <header className="agents-intro">
          <h2 className="agents-title">Agents &amp; tools</h2>
          <p className="muted">What your assistant can do, and how well it finds the right tool.</p>
        </header>
        {query.isError && (
          <p className="err" role="alert">
            {toApiError(query.error).message}
          </p>
        )}
        {query.isPending && <p className="muted">Loading tools…</p>}
        {data && (
          <>
            {score ? (
              <section className="agents-score-card" aria-label="Tool check score">
                <p className="agents-score-headline">
                  Finds the right tool for {score.passed} of {score.questions} test questions
                </p>
                <p className="muted">
                  A new version can only ship at 95% or more. Checked when v{score.version} was
                  built.
                </p>
                <div
                  className="agents-meter"
                  role="img"
                  aria-label={`${percent.toFixed(1)}% of test questions found the right tool`}
                >
                  <span className="agents-meter-fill" style={{ width: `${percent}%` }} />
                  <span className="agents-meter-mark" aria-hidden="true" />
                </div>
                <p className="agents-meter-note muted">The line marks 95%</p>
              </section>
            ) : (
              <section className="agents-score-card" aria-label="Tool check score">
                <p className="agents-score-headline">No tool check score saved yet</p>
                <p className="muted">
                  Run <span className="agents-id">pnpm tools:index</span> to check the tool finder
                  and save its score.
                </p>
              </section>
            )}

            {score && missed.length > 0 && (
              <section className="agents-section">
                <h3>Missed questions</h3>
                <ul className="agents-list agents-misses" aria-label="Missed questions">
                  {missed.map((miss) => (
                    <li key={`${miss.want}:${miss.question}`} className="agents-miss">
                      <span className="agents-miss-question">{miss.question}</span>
                      <span className="muted">should use</span>
                      <span className="agents-id">{miss.want}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="agents-section">
              <h3>Tools</h3>
              <ul className="agents-list agents-tools" aria-label="Tools">
                {visible.map((tool) => {
                  const result = tool.score ?? null;
                  const allRight = result !== null && result.passed === result.asked;
                  return (
                    <li key={tool.id} className="agents-tool">
                      <span className="agents-id">{tool.id}</span>
                      <span className="agents-tool-desc">{tool.description}</span>
                      <span className="agents-tool-perm">{permissionLabel(tool.permission)}</span>
                      <span
                        className={`agents-tool-score${allRight ? " agents-score-ok" : ""}`}
                        title={result ? undefined : "Not checked"}
                      >
                        {result ? `${result.passed}/${result.asked}` : "—"}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {tools.length > INITIAL_TOOLS && (
                <button
                  type="button"
                  className="btn sm agents-show-all"
                  onClick={() => setShowAll((open) => !open)}
                >
                  {showAll ? "Show fewer" : `Show all ${tools.length}`}
                </button>
              )}
            </section>
          </>
        )}
      </div>
    </SettingsLayout>
  );
}
