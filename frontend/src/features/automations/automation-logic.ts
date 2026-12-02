import type { AutomationRecord } from "../../api/actions";

/** Plain labels for the app events an automation may listen to. */
export const TOPIC_LABEL: Record<string, string> = {
  "capture.fetched": "A page is captured",
  "capture.failed": "A capture fails",
  "review.drafted": "A draft arrives in To review",
  "review.accepted": "You accept a draft",
  "task.created": "A task is created",
  "task.moved": "A task is moved on the Board",
  "recall.graded": "You grade a note in review",
};

export const SCHEDULE_PRESETS = [
  { label: "Every day at 08:00", cron: "0 8 * * *" },
  { label: "Every weekday at 07:30", cron: "30 7 * * 1-5" },
  { label: "Every Sunday at 20:00", cron: "0 20 * * 0" },
  { label: "Every hour", cron: "0 * * * *" },
] as const;

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const two = (n: number) => String(n).padStart(2, "0");

/** A cron expression in words when it is a common shape, otherwise the expression itself. */
export function describeCron(cron: string): string {
  const preset = SCHEDULE_PRESETS.find((p) => p.cron === cron);
  if (preset) return preset.label;
  const parts = cron.trim().split(/\s+/);
  const [minute, hour, dom, month, dow] = parts;
  if (parts.length === 5 && /^\d+$/.test(minute ?? "") && /^\d+$/.test(hour ?? "")) {
    const at = `${two(Number(hour))}:${two(Number(minute))}`;
    if (dom === "*" && month === "*" && dow === "*") return `Every day at ${at}`;
    if (dom === "*" && month === "*" && /^[0-7]$/.test(dow ?? "")) {
      return `Every ${DAYS[Number(dow) % 7]} at ${at}`;
    }
  }
  const step = /^\*\/(\d+)$/.exec(minute ?? "");
  if (step && parts.length === 5 && parts.slice(1).every((p) => p === "*")) {
    return `Every ${step[1]} minutes`;
  }
  return cron;
}

/** What starts the automation, in one phrase. */
export function describeTrigger(
  auto: Pick<AutomationRecord, "kind" | "cron" | "topic" | "watch_path">,
) {
  if (auto.kind === "cron") return describeCron(auto.cron ?? "");
  if (auto.kind === "event") return `When: ${TOPIC_LABEL[auto.topic ?? ""] ?? auto.topic}`;
  return `When a file changes in ${auto.watch_path}`;
}

export const STATUS_LABEL: Record<string, string> = {
  queued: "waiting to start",
  running: "running",
  retrying: "will try again",
  succeeded: "worked",
  failed: "failed",
};
