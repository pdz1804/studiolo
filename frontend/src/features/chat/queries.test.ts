import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { chatKeys, refreshThreads, refreshUsage } from "./queries";

type Query = { queryKey: readonly unknown[] };
type Filters = { predicate: (q: Query) => boolean };

function firstPredicate(spy: ReturnType<typeof vi.spyOn>): (q: Query) => boolean {
  return (spy.mock.calls[0][0] as Filters).predicate;
}

describe("chat query refreshes", () => {
  it("refreshes threads without touching the usage query", async () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries");
    await refreshThreads(client);
    const predicate = firstPredicate(spy);
    expect(predicate({ queryKey: chatKeys.threads })).toBe(true);
    expect(predicate({ queryKey: chatKeys.thread("t1") })).toBe(true);
    expect(predicate({ queryKey: chatKeys.usage("t1") })).toBe(false);
  });

  it("refreshes only the usage query when usage changes", async () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries");
    await refreshUsage(client);
    const predicate = firstPredicate(spy);
    expect(predicate({ queryKey: chatKeys.threads })).toBe(false);
    expect(predicate({ queryKey: chatKeys.thread("t1") })).toBe(false);
    expect(predicate({ queryKey: chatKeys.usage("t1") })).toBe(true);
  });
});
