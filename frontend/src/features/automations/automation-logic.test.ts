import { describe, expect, it } from "vitest";
import { describeCron, describeTrigger } from "./automation-logic";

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
