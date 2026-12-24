import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useMemo, useState } from "react";
import { api, type ConnectInfoOutput } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import { buildAgentClients, buildCodingSessionLesson, type ConnectInfo } from "./agent-clients";
import { SettingsLayout } from "./settings-layout";
import "./connect.css";

const INITIAL_CLIENTS = 5;

function asConnectInfo(info: ConnectInfoOutput): ConnectInfo {
  const [command = info.command, ...prefixArgs] = info.argv;
  return {
    command,
    ...(prefixArgs.length > 0 ? { prefixArgs } : {}),
    dataFolder: info.data_dir,
  };
}

function inlineCode(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(/`([^`]+)`/g)) {
    const at = match.index;
    if (at > cursor) nodes.push(text.slice(cursor, at));
    nodes.push(
      <code key={at} className="connect-inline">
        {match[1]}
      </code>,
    );
    cursor = at + match[0].length;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

/** Ready-to-copy setup for outside coding agents, built from this installation. */
export function ConnectPage() {
  const query = useQuery({ queryKey: ["system-connect-info"], queryFn: api.connectInfo });
  const clients = useMemo(
    () => (query.data ? buildAgentClients(asConnectInfo(query.data)) : []),
    [query.data],
  );
  const lesson = useMemo(
    () => (query.data ? buildCodingSessionLesson(asConnectInfo(query.data)) : null),
    [query.data],
  );
  const [selectedId, setSelectedId] = useState("claude-code");
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedLesson, setCopiedLesson] = useState<"command" | "block" | null>(null);
  const toast = useToast();
  const client = clients.find((entry) => entry.id === selectedId) ?? clients[0];
  const needle = search.trim().toLowerCase();
  const matches = clients.filter((entry) => entry.name.toLowerCase().includes(needle));
  const visible = showAll ? matches : matches.slice(0, INITIAL_CLIENTS);
  const hiddenCount = matches.length - visible.length;

  async function copyBlock() {
    if (!client) return;
    try {
      await navigator.clipboard.writeText(client.block);
      setCopiedId(client.id);
      toast(`${client.name} setup copied`);
    } catch {
      toast("Could not reach the clipboard. Select the block and copy it by hand.");
    }
  }

  async function copyLesson(kind: "command" | "block") {
    if (!lesson) return;
    try {
      await navigator.clipboard.writeText(kind === "command" ? lesson.command : lesson.block);
      setCopiedLesson(kind);
      toast(kind === "command" ? "Lesson command copied" : "Lesson block copied");
    } catch {
      toast("Could not reach the clipboard. Select the text and copy it by hand.");
    }
  }

  return (
    <SettingsLayout>
      <div className="settings-page connect-page">
        <header className="settings-intro">
          <h2 className="settings-title">Coding agents</h2>
          <p className="muted">
            Give a coding agent on this computer access to Studiolo. Every write an agent makes
            waits for your approval.
          </p>
        </header>
        {query.isError && (
          <p className="err" role="alert">
            {toApiError(query.error).message}
          </p>
        )}
        {query.isPending && <p className="muted">Loading connect info…</p>}
        {client && (
          <div className="connect-grid">
            <section className="settings-card connect-picker" aria-label="Choose a client">
              <label className="sr" htmlFor="connect-search">
                Find a client
              </label>
              <input
                id="connect-search"
                type="search"
                className="connect-search"
                placeholder="Find a client"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <ul className="connect-client-list" aria-label="Clients">
                {visible.map((entry) => (
                  <li key={entry.id}>
                    <button
                      type="button"
                      className={
                        entry.id === client.id ? "connect-client selected" : "connect-client"
                      }
                      aria-pressed={entry.id === client.id}
                      onClick={() => {
                        setSelectedId(entry.id);
                        setCopiedId(null);
                      }}
                    >
                      <span>{entry.name}</span>
                      {entry.tested && <span className="connect-tested">Tested</span>}
                    </button>
                  </li>
                ))}
              </ul>
              {matches.length === 0 && <p className="muted sm">No client matches.</p>}
              {hiddenCount > 0 && (
                <button
                  type="button"
                  className="btn ghost sm connect-more"
                  onClick={() => setShowAll(true)}
                >
                  {hiddenCount} more
                </button>
              )}
              {showAll && matches.length > INITIAL_CLIENTS && (
                <button
                  type="button"
                  className="btn ghost sm connect-more"
                  onClick={() => setShowAll(false)}
                >
                  Show fewer
                </button>
              )}
            </section>

            <section className="settings-card connect-card" aria-labelledby="connect-client-h">
              <div className="connect-head">
                <div className="connect-head-row">
                  <h3 id="connect-client-h">{client.name}</h3>
                  <span
                    className={client.tested ? "connect-tested" : "connect-untested"}
                    title={client.testedNote}
                  >
                    {client.tested ? "Tested" : "Not tested here"}
                  </span>
                </div>
                <p className="connect-note muted sm">{client.testedNote}</p>
              </div>

              <section className="connect-step" aria-labelledby="connect-step-file">
                <h4 id="connect-step-file" className="connect-step-h">
                  <span className="connect-step-num">1.</span> Open the config file
                </h4>
                <p>{inlineCode(client.configFile)}</p>
              </section>

              <section className="connect-step" aria-labelledby="connect-step-block">
                <div className="connect-block-head">
                  <h4 id="connect-step-block" className="connect-step-h">
                    <span className="connect-step-num">2.</span> Paste this block
                  </h4>
                  <button type="button" className="btn sm" onClick={copyBlock}>
                    {copiedId === client.id ? "Copied" : "Copy block"}
                  </button>
                </div>
                <section aria-label={`${client.name} block`}>
                  <pre className="connect-block">
                    <code>{client.block}</code>
                  </pre>
                </section>
              </section>

              <section className="connect-step" aria-labelledby="connect-step-check">
                <h4 id="connect-step-check" className="connect-step-h">
                  <span className="connect-step-num">3.</span> Check that it worked
                </h4>
                <p>{inlineCode(client.check)}</p>
                <p className="connect-docs muted sm">
                  From{" "}
                  <a href={client.docsUrl} target="_blank" rel="noreferrer" className="lnk">
                    {client.name} documentation
                  </a>
                  , read on {client.readOn}.
                </p>
              </section>
            </section>
          </div>
        )}

        {lesson && (
          <section className="settings-card connect-lesson" aria-labelledby="connect-lesson-h">
            <div className="connect-head">
              <h3 id="connect-lesson-h">Coding-session lessons</h3>
              <p className="connect-note muted sm">
                Paste the block into your coding agent at the end of a session; it drafts one lesson
                into Inbox through Studiolo's <code className="connect-inline">library.draft</code>.
                There is no automatic end-of-session capture, and Studiolo only copies this text: it
                never edits your agent's config files.
              </p>
            </div>
            <section className="connect-step" aria-labelledby="connect-lesson-command-h">
              <div className="connect-block-head">
                <h4 id="connect-lesson-command-h" className="connect-step-h">
                  <span className="connect-step-num">1.</span> Run this command
                </h4>
                <button type="button" className="btn sm" onClick={() => copyLesson("command")}>
                  {copiedLesson === "command" ? "Copied" : "Copy command"}
                </button>
              </div>
              <p className="muted sm">
                In a POSIX shell such as bash or Git Bash; it lists the tools your coding agent can
                use, including <code className="connect-inline">library.draft</code>.
              </p>
              <section aria-label="Coding-session lesson command">
                <pre className="connect-block connect-lesson-code">
                  <code>{lesson.command}</code>
                </pre>
              </section>
            </section>
            <section className="connect-step" aria-labelledby="connect-lesson-block-h">
              <div className="connect-block-head">
                <h4 id="connect-lesson-block-h" className="connect-step-h">
                  <span className="connect-step-num">2.</span> Paste this block into your coding
                  agent
                </h4>
                <button type="button" className="btn sm" onClick={() => copyLesson("block")}>
                  {copiedLesson === "block" ? "Copied" : "Copy lesson block"}
                </button>
              </div>
              <section aria-label="Coding-session lesson block">
                <pre className="connect-block connect-lesson-code">
                  <code>{lesson.block}</code>
                </pre>
              </section>
            </section>
          </section>
        )}

        <section
          className="settings-card connect-approvals-card"
          aria-labelledby="connect-approvals-h"
        >
          <div className="connect-approvals-copy">
            <div className="connect-approvals-head">
              <h3 id="connect-approvals-h">Waiting for your approval</h3>
              <span className="connect-new">New on this page</span>
            </div>
            <p className="muted sm">
              Requests from outside agents, listed here as well as on Today.
            </p>
          </div>
          <Link to="/today" className="btn">
            Open approvals
          </Link>
        </section>
      </div>
    </SettingsLayout>
  );
}
