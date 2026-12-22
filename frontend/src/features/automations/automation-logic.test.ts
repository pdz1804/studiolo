import { describe, expect, it } from "vitest";
import type { AutomationRecord } from "../../api/actions";
import {
  DIGEST_AUTOMATION,
  describeCron,
  describeTrigger,
  findWeeklyDigest,
  isWeeklyDigest,
} from "./automation-logic";

const auto = (over: Partial<AutomationRecord>): AutomationRecord => ({
  id: "a-1",
  name: "Weekly digest",
  enabled: true,
  kind: "cron",
  cron: "0 20 * * 0",
  topic: null,
  watch_path: null,
  agent_id: "digest-clerk",
  skill: "weekly-digest",
  prompt: "",
  next_run_at: null,
  last_run_at: null,
  last_status: null,
  last_error: null,
  created: "2026-12-22T08:00:00Z",
  updated: "2026-12-22T08:00:00Z",
  ...over,
});

describe("describeCron", () => {
  it("puts common schedules in words", () => {
    expect(describeCron("0 20 * * 0")).toBe("Every Sunday at 20:00");
    expect(describeCron("15 6 * * *")).toBe("Every day at 06:15");
    expect(describeCron("30 9 * * 3")).toBe("Every Wednesday at 09:30");
    expect(describeCron("*/10 * * * *")).toBe("Every 10 minutes");
  });

  it("leaves a custom expression as it is", () => {
    expect(describeCron("0 9 1,15 * *")).toBe("0 9 1,15 * *");
  });
});

describe("describeTrigger", () => {
  it("describes each kind", () => {
    expect(
      describeTrigger({ kind: "event", cron: null, topic: "capture.failed", watch_path: null }),
    ).toBe("When: A capture fails");
    expect(describeTrigger({ kind: "file", cron: null, topic: null, watch_path: "inbox" })).toBe(
      "When a file changes in inbox",
    );
  });
});

describe("weekly digest", () => {
  it("creates the existing skill on the Digest Clerk every Sunday evening", () => {
    expect(DIGEST_AUTOMATION).toMatchObject({
      id: null,
      kind: "cron",
      cron: "0 20 * * 0",
      agent_id: "digest-clerk",
      skill: "weekly-digest",
    });
    expect(describeCron(DIGEST_AUTOMATION.cron)).toBe("Every Sunday at 20:00");
  });

  it("finds the digest by its skill, even when the owner renamed it", () => {
    const renamed = auto({ id: "a-2", name: "Sunday summary" });
    const other = auto({ id: "a-3", name: "Weekly digest", skill: "other-skill" });
    expect(isWeeklyDigest(renamed)).toBe(true);
    expect(isWeeklyDigest(other)).toBe(false);
    expect(findWeeklyDigest([other, renamed])).toBe(renamed);
    expect(findWeeklyDigest([other])).toBeUndefined();
  });
});
