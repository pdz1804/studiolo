import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { Tabs } from "./tabs";

const TABS = [
  { key: "a", label: "Alpha" },
  { key: "b", label: "Beta" },
  { key: "c", label: "Gamma" },
] as const;

function Demo() {
  const [value, setValue] = useState<"a" | "b" | "c">("a");
  return <Tabs tabs={TABS} value={value} onChange={setValue} label="Sections" idPrefix="t" />;
}

describe("Tabs", () => {
  it("has one tab stop and selects with the arrow keys, Home and End", () => {
    render(<Demo />);
    const [alpha, beta, gamma] = screen.getAllByRole("tab");
    expect(alpha).toHaveAttribute("tabindex", "0");
    expect(beta).toHaveAttribute("tabindex", "-1");

    fireEvent.keyDown(alpha as HTMLElement, { key: "ArrowRight" });
    expect(beta).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(beta);

    fireEvent.keyDown(beta as HTMLElement, { key: "End" });
    expect(gamma).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(gamma as HTMLElement, { key: "ArrowRight" });
    expect(alpha).toHaveAttribute("aria-selected", "true"); // wraps
    fireEvent.keyDown(alpha as HTMLElement, { key: "ArrowLeft" });
    expect(gamma).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(gamma as HTMLElement, { key: "Home" });
    expect(alpha).toHaveAttribute("aria-selected", "true");
  });

  it("points each tab at the shared panel", () => {
    render(<Demo />);
    for (const tab of screen.getAllByRole("tab")) {
      expect(tab).toHaveAttribute("aria-controls", "t-panel");
    }
  });
});
