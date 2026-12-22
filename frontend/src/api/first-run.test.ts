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

describe("first-run guide actions", () => {
  it("reads the saved state", async () => {
    const calls = answerWith({ status: "open" });
    await expect(api.firstRun()).resolves.toEqual({ status: "open" });
    expect(calls).toEqual([{ url: "/api/actions/settings.first_run.get", body: {} }]);
  });

  it("saves the finished or dismissed state", async () => {
    const calls = answerWith({ status: "dismissed" });
    await expect(api.setFirstRun("dismissed")).resolves.toEqual({ status: "dismissed" });
    expect(calls).toEqual([
      { url: "/api/actions/settings.first_run.set", body: { status: "dismissed" } },
    ]);
  });
});
