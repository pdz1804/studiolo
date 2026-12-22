import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { vi } from "vitest";
import { ToastProvider } from "../ui/toast";

export type Handler = (body: unknown) => unknown;
export type Calls = Array<{ action: string; body: unknown }>;

/**
 * Stub `fetch` for the action API: `routes` maps an action name (e.g. "library.notes.list") to a
 * function returning the JSON body, or a Response for non-200 cases. Unrouted actions fail the test.
 */
export function stubApi(routes: Record<string, Handler>): Calls {
  const calls: Calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const action = new URL(request.url).pathname.replace("/api/actions/", "");
      const text = await request.text();
      const body = text ? JSON.parse(text) : undefined;
      calls.push({ action, body });
      const handler =
        routes[action] ??
        (action === "settings.chat.get" ? () => ({ show_thinking: true }) : undefined);
      if (!handler) return Response.json({ detail: `unrouted ${action}` }, { status: 500 });
      const result = handler(body);
      return result instanceof Response ? result : Response.json(result);
    }),
  );
  return calls;
}

export function problem(status: number, code: string, detail: string): Response {
  return Response.json(
    { type: `urn:studiolo:error:${code}`, title: code, status, detail, code },
    { status },
  );
}

/**
 * Render with the providers every feature component expects: Query, toasts and a router (the
 * editor's unsaved-changes guard needs one).
 */
export function renderWithProviders(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute({ component: () => ui });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const baseNote = {
  id: "11111111-aaaa-bbbb-cccc-000000000001",
  title: "Plain note",
  path: "notes/plain-note.md",
  status: "accepted" as const,
  tainted: false,
  tags: ["ml"],
  collection_id: null,
  source_url: null,
  snippet: "A short snippet",
  created: "2026-12-01T08:00:00.000Z",
  updated: "2026-12-02T09:30:00.000Z",
};

export const noteSummary = (over: Partial<typeof baseNote> = {}) => ({ ...baseNote, ...over });

export const noteDetail = (over: Record<string, unknown> = {}) => ({
  ...baseNote,
  body: "Hello **world**",
  content_hash: "hash-1",
  author: "user",
  deleted_at: null,
  source: null,
  linked_tasks: [],
  history: [
    {
      version: 1,
      title: "Plain note",
      content_hash: "hash-1",
      author: "user",
      reason: null,
      created: "2026-12-01T08:00:00.000Z",
    },
  ],
  ...over,
});

export const emptyCollections = { collections: [], unfiled_count: 0 };
