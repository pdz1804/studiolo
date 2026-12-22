import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useMemo, useState } from "react";
import { api, type ConnectInfoOutput } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import { buildAgentClients, type ConnectInfo } from "./agent-clients";
import { SettingsLayout } from "./settings-layout";
import "./connect.css";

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

/** The browser bookmarklet: opens a capture for the current http or https page. */
export function captureBookmarklet(): string {
  return (
    "javascript:(function(){" +
    "if(location.protocol==='http:'||location.protocol==='https:')" +
    "location.href='studiolo://capture?url='+encodeURIComponent(location.href)" +
    "})()"
  );
}

/** Ready-to-copy setup for outside coding agents, built from this installation. */
export function ConnectPage() {
  const query = useQuery({ queryKey: ["system-connect-info"], queryFn: api.connectInfo });
  const clients = useMemo(
    () => (query.data ? buildAgentClients(asConnectInfo(query.data)) : []),
    [query.data],
  );
  const [selectedId, setSelectedId] = useState("claude-code");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const toast = useToast();
  const client = clients.find((entry) => entry.id === selectedId) ?? clients[0];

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

  return (
    <SettingsLayout>
      <div className="connect-page">
        <header className="connect-intro">
          <h2 className="connect-title">Connect an agent</h2>
          <p className="muted">
            Give a coding agent on this computer access to Studiolo. Every write it makes waits for
            your approval here.
          </p>
        </header>
        {query.isError && (
          <p className="err" role="alert">
            {toApiError(query.error).message}
          </p>
        )}
        {query.isPending && <p className="muted">Loading connect info…</p>}
        {client && (
          <>
            <div className="connect-picker">
              <label htmlFor="connect-client">Client</label>
              <select
                id="connect-client"
                value={client.id}
                onChange={(event) => {
                  setSelectedId(event.target.value);
                  setCopiedId(null);
                }}
              >
                {clients.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </div>

            <section className="connect-card" aria-labelledby="connect-client-h">
              <div className="connect-head">
                <h3 id="connect-client-h">{client.name}</h3>
                <span
                  className={client.tested ? "connect-tested" : "connect-untested"}
                  title={client.testedNote}
                >
                  {client.tested ? "Tested" : "Not tested here"}
                </span>
              </div>
              <p className="connect-note muted sm">{client.testedNote}</p>

              <div className="connect-field">
                <h4>Where it goes</h4>
                <p>{inlineCode(client.configFile)}</p>
              </div>

              <div className="connect-field">
                <div className="connect-block-head">
                  <h4>Block</h4>
                  <button type="button" className="btn sm" onClick={copyBlock}>
                    {copiedId === client.id ? "Copied" : "Copy block"}
                  </button>
                </div>
                <section aria-label={`${client.name} block`}>
                  <pre className="connect-block">
                    <code>{client.block}</code>
                  </pre>
                </section>
              </div>

              <div className="connect-field">
                <h4>Check that it worked</h4>
                <p>{inlineCode(client.check)}</p>
              </div>

              <p className="connect-docs muted sm">
                From{" "}
                <a href={client.docsUrl} target="_blank" rel="noreferrer" className="lnk">
                  {client.name} documentation
                </a>
                , read on {client.readOn}.
              </p>
            </section>
          </>
        )}

        <section className="connect-card" aria-labelledby="connect-bookmarklet-h">
          <div className="connect-head">
            <h3 id="connect-bookmarklet-h">Save from your browser</h3>
          </div>
          <p className="muted sm">
            Drag this link to your bookmarks bar. On a web page, click it to open Studiolo with the
            page address in the capture field. Nothing is captured until you press Capture.
          </p>
          <p>
            <a
              id="save-from-browser"
              href="#save-from-browser"
              ref={(node) => {
                if (node) node.setAttribute("href", captureBookmarklet());
              }}
              className="connect-bookmarklet"
              draggable
            >
              Save to Studiolo
            </a>
          </p>
        </section>
      </div>
    </SettingsLayout>
  );
}
