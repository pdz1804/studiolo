import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithProviders, stubApi } from "../../test/api-stub";
import { MemoryPage } from "./memory-page";

afterEach(() => vi.unstubAllGlobals());

it("saves a fact and updates the list through the memory actions", async () => {
  const fact = {
    id: "test-fact",
    text: "I prefer short examples",
    origin: "owner",
    thread_id: null,
    created: "2026-12-18T00:00:00Z",
    updated: "2026-12-18T00:00:00Z",
  };
  let facts: (typeof fact)[] = [];
  const calls = stubApi({
    "memory.list": () => ({ facts }),
    "memory.settings.get": () => ({ ask_before_remembering: true }),
    "approvals.list": () => ({ approvals: [] }),
    "memory.add": () => {
      facts = [fact];
      return fact;
    },
    "memory.forget": () => {
      facts = [];
      return { id: fact.id };
    },
  });

  renderWithProviders(<MemoryPage />);
  expect(await screen.findByText("No facts remembered yet.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Add a fact" }));
  fireEvent.change(screen.getByLabelText("Fact"), { target: { value: fact.text } });
  fireEvent.click(screen.getByRole("button", { name: "Save fact" }));
  expect(await screen.findByRole("button", { name: `Forget: ${fact.text}` })).toBeVisible();
  expect(calls).toContainEqual({ action: "memory.add", body: { text: fact.text } });
  fireEvent.click(screen.getByRole("button", { name: `Forget: ${fact.text}` }));
  await waitFor(() => expect(screen.queryByText(fact.text)).toBeNull());
  expect(calls).toContainEqual({ action: "memory.forget", body: { id: fact.id } });
});
