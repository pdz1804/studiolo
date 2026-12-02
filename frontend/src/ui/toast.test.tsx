import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, UNDO_MS, useToast } from "./toast";

afterEach(() => vi.useRealTimers());

function Trigger({ undo }: { undo: () => void }) {
  const toast = useToast();
  return (
    <>
      <button type="button" onClick={() => toast("Moved to Trash", { undo })}>
        delete
      </button>
      <button type="button" onClick={() => toast("Saved")}>
        save
      </button>
      <input aria-label="field" />
    </>
  );
}

function setup(undo = vi.fn()) {
  render(
    <ToastProvider>
      <Trigger undo={undo} />
    </ToastProvider>,
  );
  return undo;
}

describe("toast queue", () => {
  it("never lets a plain toast push out a pending Undo", () => {
    setup();
    fireEvent.click(screen.getByText("delete"));
    fireEvent.click(screen.getByText("save"));
    fireEvent.click(screen.getByText("save"));
    fireEvent.click(screen.getByText("save"));
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
    expect(screen.getAllByText("Saved").length).toBeGreaterThan(0);
  });

  it("announces only the message, outside the buttons", () => {
    setup();
    fireEvent.click(screen.getByText("delete"));
    const live = screen.getByRole("status");
    expect(live).toHaveTextContent("Moved to Trash");
    expect(live.querySelector("button")).toBeNull();
  });

  it("pauses the Undo timer while the pointer is over it", () => {
    vi.useFakeTimers();
    setup();
    fireEvent.click(screen.getByText("delete"));
    const undo = screen.getByRole("button", { name: "Undo" });
    const toast = undo.closest(".toast") as HTMLElement;
    act(() => void vi.advanceTimersByTime(UNDO_MS - 1000));
    fireEvent.mouseEnter(toast);
    act(() => void vi.advanceTimersByTime(UNDO_MS * 3));
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
    fireEvent.mouseLeave(toast);
    act(() => void vi.advanceTimersByTime(1100));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("pauses while focus is inside and expires on schedule otherwise", () => {
    vi.useFakeTimers();
    setup();
    fireEvent.click(screen.getByText("delete"));
    const undo = screen.getByRole("button", { name: "Undo" });
    fireEvent.focus(undo);
    act(() => void vi.advanceTimersByTime(UNDO_MS * 2));
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
    fireEvent.blur(undo);
    act(() => void vi.advanceTimersByTime(UNDO_MS + 10));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("Ctrl+Z runs the latest Undo, but not while typing in a field", () => {
    const undo = setup();
    fireEvent.click(screen.getByText("delete"));
    fireEvent.keyDown(screen.getByLabelText("field"), { key: "z", ctrlKey: true });
    expect(undo).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(undo).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});
