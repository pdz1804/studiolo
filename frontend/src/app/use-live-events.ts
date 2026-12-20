import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { refreshAgents } from "../features/agents/queries";
import { refreshAutomations } from "../features/automations/queries";
import { refreshBoard } from "../features/board/queries";
import { refreshThreads, refreshUsage } from "../features/chat/queries";
import { refreshLibrary } from "../features/library/queries";
import { refreshSkills } from "../features/skills/queries";

/** Agents, approvals, runs, profiles and chat threads all follow the same event stream. */
const refreshAgentsAndChat = (client: Parameters<typeof refreshAgents>[0]) =>
  Promise.all([
    refreshAgents(client),
    refreshThreads(client),
    refreshSkills(client),
    refreshAutomations(client),
  ]);

// The backend sends named SSE frames (`event: <topic>`), so `onmessage` never fires: each topic
// needs its own listener.
export const EVENT_TOPICS = [
  "capture.queued",
  "capture.fetched",
  "capture.waiting_for_budget",
  "capture.failed",
  "capture.retried",
  "capture.dismissed",
  "capture.undismissed",
  "review.drafted",
  "review.accepted",
  "review.rejected",
  "collection.created",
  "collection.updated",
  "collection.trashed",
  "collection.restored",
  "collection.purged",
  "task.created",
  "task.updated",
  "task.moved",
  "task.trashed",
  "task.restored",
  "task.purged",
  "approval.requested",
  "approval.decided",
  "run.started",
  "run.step",
  "run.finished",
  "chat.thread_changed",
  "agent.saved",
  "agent.deleted",
  "skill.saved",
  "skill.deleted",
  "automation.saved",
  "automation.run",
  "automation.run_queued",
  "recall.graded",
  "profile.saved",
  "profile.deleted",
  "profile.key_changed",
  "settings.budget_changed",
] as const;

/** Chat usage numbers only change when a run ends or a thread, agent or profile changes. */
const USAGE_TOPICS = new Set([
  "open",
  "poll",
  "run.finished",
  "chat.thread_changed",
  "agent.saved",
  "agent.deleted",
  "profile.saved",
  "profile.deleted",
  "profile.key_changed",
]);

export type LiveStatus = "live" | "reconnecting" | "stopped";

/** While the stream is down the library refreshes on this interval instead. */
export const FALLBACK_POLL_MS = 10_000;

/**
 * Subscribe to /api/events (cookie auth when served by `studiolo serve`, token proxy in dev).
 * Every event refreshes the library queries; `onEvent` lets other features react too.
 *
 * - A (re)connect refetches everything, since events may have been missed while it was down.
 * - EventSource retries network drops by itself and resumes through Last-Event-ID. If the browser
 *   gives up (readyState CLOSED, e.g. the session was refused), the status becomes "stopped" and
 *   the library polls instead, so the screen still catches up.
 */
export function useLiveEvents(onEvent?: (topic: string) => void): LiveStatus {
  const client = useQueryClient();
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const [status, setStatus] = useState<LiveStatus>("live");

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource("/api/events");
    const refresh = (topic: string) => {
      void refreshLibrary(client);
      void refreshBoard(client);
      void refreshAgentsAndChat(client);
      if (USAGE_TOPICS.has(topic)) void refreshUsage(client);
      handler.current?.(topic);
    };
    source.onopen = () => {
      setStatus("live");
      refresh("open");
    };
    source.onerror = () => {
      setStatus(source.readyState === EventSource.CLOSED ? "stopped" : "reconnecting");
    };
    const listener = (event: Event) => refresh(event.type);
    for (const topic of EVENT_TOPICS) source.addEventListener(topic, listener);
    return () => source.close();
  }, [client]);

  useEffect(() => {
    if (status === "live") return;
    const timer = setInterval(() => {
      void refreshLibrary(client);
      void refreshBoard(client);
      void refreshAgentsAndChat(client);
      void refreshUsage(client);
      handler.current?.("poll");
    }, FALLBACK_POLL_MS);
    return () => clearInterval(timer);
  }, [status, client]);

  return status;
}
