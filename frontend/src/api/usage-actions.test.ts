import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./actions";

afterEach(() => vi.unstubAllGlobals());

function answerWith(body: unknown) {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (input: Request | string | URL) => {
    const request = input instanceof Request ? input : new Request(input);
    calls.push({
      url: new URL(request.url, "http://localhost").pathname,
      body: await request.json(),
    });
    return Response.json(body);
  });
  return calls;
}

describe("usage actions", () => {
  it("sends a preset period for the report and the export", async () => {
    const reportCalls = answerWith({ period: "month" });
    await api.usageReport("month");
    expect(reportCalls).toEqual([
      { url: "/api/actions/settings.usage.get", body: { period: "month" } },
    ]);

    const exportCalls = answerWith({ filename: "a.csv" });
    await api.exportUsage("week");
    expect(exportCalls).toEqual([
      { url: "/api/actions/settings.usage.export", body: { period: "week" } },
    ]);
  });

  it("sends a local date range for the report and the export", async () => {
    const range = { from: "2026-12-10", to: "2026-12-12" };
    const reportCalls = answerWith({ period: null });
    await api.usageReport(range);
    expect(reportCalls).toEqual([{ url: "/api/actions/settings.usage.get", body: range }]);

    const exportCalls = answerWith({ filename: "a.csv" });
    await api.exportUsage(range);
    expect(exportCalls).toEqual([{ url: "/api/actions/settings.usage.export", body: range }]);
  });

  it("exports all runs when no query is given", async () => {
    const calls = answerWith({ filename: "a.csv" });
    await api.exportUsage();
    expect(calls).toEqual([{ url: "/api/actions/settings.usage.export", body: {} }]);
  });
});
