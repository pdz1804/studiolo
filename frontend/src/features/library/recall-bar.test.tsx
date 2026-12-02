import { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { problem, renderWithProviders, stubApi } from "../../test/api-stub";
import { refreshLibrary } from "./queries";
import { RecallBar } from "./recall-bar";

afterEach(() => vi.unstubAllGlobals());

const NOTE = "11111111-aaaa-bbbb-cccc-000000000001";

describe("RecallBar", () => {
  it("says a never-graded note is due, and grading sends the chosen grade", async () => {
    const calls = stubApi({
      "library.recall.get": () => ({
        note_id: NOTE,
        due_on: null,
        interval_days: null,
        reps: 0,
        ease: null,
      }),
      "library.recall.grade": () => ({
        note_id: NOTE,
        due_on: "2026-12-04",
        interval_days: 1,
        reps: 1,
        ease: 2.5,
      }),
    });
    renderWithProviders(<RecallBar noteId={NOTE} />);
    const bar = await screen.findByRole("region", { name: "Spaced review" });
    expect(bar).toHaveTextContent(
      "Not scheduled yet; it is due now. How well did you remember it?",
    );
    fireEvent.click(screen.getByRole("button", { name: "Good" }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === "library.recall.grade")?.body).toEqual({
        note_id: NOTE,
        grade: "good",
      }),
    );
    expect((await screen.findAllByText(/Next review on 4 Dec 2026/)).length).toBeGreaterThan(0);
  });

  it("shows the next due date once scheduled", async () => {
    stubApi({
      "library.recall.get": () => ({
        note_id: NOTE,
        due_on: "2026-12-08",
        interval_days: 6,
        reps: 2,
        ease: 2.5,
      }),
    });
    renderWithProviders(<RecallBar noteId={NOTE} />);
    expect(await screen.findByText(/Next review 8 Dec 2026/)).toBeInTheDocument();
  });

  it("says so and offers Retry when the schedule cannot be read", async () => {
    let fail = true;
    stubApi({
      "library.recall.get": () =>
        fail
          ? problem(500, "internal", "database is locked")
          : { note_id: NOTE, due_on: "2026-12-08", interval_days: 6, reps: 2, ease: 2.5 },
    });
    renderWithProviders(<RecallBar noteId={NOTE} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load the review schedule.");
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/Next review 8 Dec 2026/)).toBeInTheDocument();
  });

  it("is refreshed by the same refresh the live events trigger", async () => {
    const client = new QueryClient();
    client.setQueryData(["recall", NOTE], { due_on: "2026-12-08" });
    await refreshLibrary(client);
    expect(client.getQueryState(["recall", NOTE])?.isInvalidated).toBe(true);
  });
});
