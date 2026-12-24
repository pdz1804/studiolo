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

type PermissionFilter = "all" | "read" | "asks";
type ToolSort = "lowest" | "highest" | "name";
type Tool = Awaited<ReturnType<typeof api.agentsTools>>["tools"][number];

function permissionLabel(permission: string | null | undefined): string {
  if (!permission) return "Skill";
  return PERMISSION_LABELS[permission] ?? "Asks you first";
}

function permissionClass(permission: string | null | undefined): string {
  if (!permission) return "agents-perm-skill";
  return permission === "read" ? "agents-perm-read" : "agents-perm-ask";
}

function matchesPermission(
  permission: string | null | undefined,
  filter: PermissionFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "read") return permission === "read";
  return permission === "write" || permission === "dangerous";
}

function scoreRatio(tool: Tool): number | null {
  const result = tool.score;
  if (!result) return null;
  return result.asked > 0 ? result.passed / result.asked : 0;
}

function sortTools(tools: Tool[], sort: ToolSort): Tool[] {
  if (sort === "name") return [...tools].sort((a, b) => a.id.localeCompare(b.id));
  return [...tools].sort((a, b) => {
    const left = scoreRatio(a);
    const right = scoreRatio(b);
    if (left === null && right === null) return a.id.localeCompare(b.id);
    if (left === null) return 1;
    if (right === null) return -1;
    const byScore = sort === "lowest" ? left - right : right - left;
    return byScore !== 0 ? byScore : a.id.localeCompare(b.id);
  });
}

function toolSummary(tools: Tool[]): string {
  const read = tools.filter((tool) => tool.permission === "read").length;
  const asks = tools.filter(
    (tool) => tool.permission === "write" || tool.permission === "dangerous",
  ).length;
  const skills = tools.filter((tool) => !tool.permission).length;
  const parts: string[] = [];
  if (read > 0) parts.push(`${read} read`);
  if (asks > 0) parts.push(`${asks} ${asks === 1 ? "asks" : "ask"} you first`);
  if (skills > 0) parts.push(`${skills} ${skills === 1 ? "skill" : "skills"}`);
  return parts.length > 0 ? `${parts.join(", ")}.` : "None yet.";
}

export function AgentsPage() {
  const query = useQuery({ queryKey: ["settings", "agents"], queryFn: api.agentsTools });
  const [showAll, setShowAll] = useState(false);
  const [showMissed, setShowMissed] = useState(false);
  const [search, setSearch] = useState("");
  const [permission, setPermission] = useState<PermissionFilter>("all");
  const [sort, setSort] = useState<ToolSort>("lowest");
  const data = query.data;
  const score = data?.score;
  const missed = score?.missed ?? [];
  const tools = data?.tools ?? [];
  const needle = search.trim().toLowerCase();
  const filtered = tools.filter(
    (tool) =>
      matchesPermission(tool.permission, permission) &&
      (!needle ||
        tool.id.toLowerCase().includes(needle) ||
        tool.description.toLowerCase().includes(needle)),
  );
  const sorted = sortTools(filtered, sort);
  const visible = showAll ? sorted : sorted.slice(0, INITIAL_TOOLS);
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
            <div className="agents-stats">
              {score ? (
                <section className="agents-stat agents-score-card" aria-label="Tool check score">
                  <p className="agents-stat-label">Right tool picked</p>
                  <p className="agents-stat-value">{percent.toFixed(1)}%</p>
                  <p className="muted sm agents-stat-note">
                    <span>
                      Finds the right tool for {score.passed} of {score.questions} test questions
                    </span>
                    <span>Needs 95% to ship.</span>
                    <span>Checked when v{score.version} was built.</span>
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
                <section className="agents-stat agents-score-card" aria-label="Tool check score">
                  <p className="agents-stat-label">Right tool picked</p>
                  <p className="agents-stat-value agents-stat-empty">Not checked</p>
                  <p className="agents-stat-note">No tool check score saved yet</p>
                  <p className="muted sm">
                    Run <span className="agents-id">pnpm tools:index</span> to check the tool finder
                    and save its score.
                  </p>
                </section>
              )}
              <section className="agents-stat" aria-label="Tools summary">
                <p className="agents-stat-label">Tools</p>
                <p className="agents-stat-value">{tools.length}</p>
                <p className="muted sm agents-stat-note">{toolSummary(tools)}</p>
              </section>
              <section className="agents-stat" aria-label="Missed questions summary">
                <p className="agents-stat-label">Missed questions</p>
                <p className="agents-stat-value">{missed.length}</p>
                {missed.length > 0 && (
                  <button
                    type="button"
                    className="btn sm agents-missed-toggle"
                    aria-expanded={showMissed}
                    aria-controls="agents-missed"
                    onClick={() => setShowMissed((open) => !open)}
                  >
                    {showMissed ? "Hide them" : "Show them"}
                  </button>
                )}
              </section>
            </div>

            {showMissed && score && missed.length > 0 && (
              <section className="agents-section" id="agents-missed">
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
              <div className="agents-tools-bar">
                <label className="sr" htmlFor="tools-search">
                  Search tools
                </label>
                <input
                  id="tools-search"
                  className="input agents-search"
                  type="search"
                  placeholder="Search tools"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                <fieldset className="agents-filters" aria-label="Filter tools by access">
                  <button
                    type="button"
                    className="btn sm agents-chip"
                    aria-pressed={permission === "all"}
                    onClick={() => setPermission("all")}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    className="btn sm agents-chip"
                    aria-pressed={permission === "read"}
                    onClick={() => setPermission("read")}
                  >
                    Reads
                  </button>
                  <button
                    type="button"
                    className="btn sm agents-chip"
                    aria-pressed={permission === "asks"}
                    onClick={() => setPermission("asks")}
                  >
                    Asks you first
                  </button>
                </fieldset>
                <label className="sr" htmlFor="tools-sort">
                  Sort tools
                </label>
                <select
                  id="tools-sort"
                  className="input agents-sort"
                  value={sort}
                  onChange={(event) => setSort(event.target.value as ToolSort)}
                >
                  <option value="lowest">Sort: lowest score</option>
                  <option value="highest">Sort: highest score</option>
                  <option value="name">Sort: name A to Z</option>
                </select>
              </div>
              <div className="agents-table">
                <div className="agents-row agents-head" aria-hidden="true">
                  <span>Tool</span>
                  <span>What it does</span>
                  <span>Access</span>
                  <span>Score</span>
                </div>
                <ul className="agents-list agents-tools" aria-label="Tools">
                  {visible.map((tool) => {
                    const result = tool.score ?? null;
                    const allRight = result !== null && result.passed === result.asked;
                    const width =
                      result && result.asked > 0
                        ? Math.min(100, (result.passed / result.asked) * 100)
                        : 0;
                    return (
                      <li key={tool.id} className="agents-row agents-tool">
                        <span className="agents-id">{tool.id}</span>
                        <span className="agents-tool-desc">{tool.description}</span>
                        <span className={`agents-tool-perm ${permissionClass(tool.permission)}`}>
                          {permissionLabel(tool.permission)}
                        </span>
                        <span
                          className={`agents-tool-score${allRight ? " agents-score-ok" : ""}`}
                          title={result ? undefined : "Not checked"}
                        >
                          {result ? (
                            <>
                              <span className="agents-bar" aria-hidden="true">
                                <span className="agents-bar-fill" style={{ width: `${width}%` }} />
                              </span>
                              <span className="agents-num">
                                {result.passed}/{result.asked}
                              </span>
                            </>
                          ) : (
                            <span className="agents-num">—</span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                {visible.length === 0 && (
                  <p className="muted agents-empty">
                    {tools.length === 0
                      ? "No tools or skills yet."
                      : needle
                        ? "No tools match your search."
                        : "No tools in this filter."}
                  </p>
                )}
              </div>
              {sorted.length > INITIAL_TOOLS && (
                <button
                  type="button"
                  className="btn sm agents-show-all"
                  onClick={() => setShowAll((open) => !open)}
                >
                  {showAll ? "Show fewer" : `Show all ${sorted.length}`}
                </button>
              )}
            </section>
          </>
        )}
      </div>
    </SettingsLayout>
  );
}
