import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ApprovalPreview } from "../../api/actions";
import { ChangeView } from "./change-view";

const preview = (
  diff: NonNullable<ApprovalPreview["fields"]>[number]["diff"],
): ApprovalPreview => ({
  kind: "update",
  summary: "change T-0001: edit its description",
  fields: [{ key: "description", label: "Description", before: "a b", after: "a  b", diff }],
});

describe("ChangeView", () => {
  it("draws a space that was added or removed, and says so to a screen reader", () => {
    const { container } = render(
      <ChangeView
        preview={preview([
          { op: "keep", text: "a" },
          { op: "add", text: " " },
          { op: "keep", text: " b" },
          { op: "del", text: "\n" },
          { op: "del", text: "  " },
        ])}
      />,
    );
    expect(container.querySelector("ins")).toHaveTextContent("added: a space");
    expect(container.querySelector("ins")).toHaveTextContent("·");
    const removed = [...container.querySelectorAll("del")].map((d) => d.textContent);
    expect(removed).toEqual(["removed: a line break⏎", "removed: spaces··"]);
    // The marks are for the eye only; the words for them are for the ear.
    expect(container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(3);
  });

  it("leaves real words as they are", () => {
    render(<ChangeView preview={preview([{ op: "del", text: "chapter" }])} />);
    expect(screen.getByText("chapter")).toBeInTheDocument();
  });

  it("says when approving changes nothing", () => {
    render(<ChangeView preview={{ ...preview(null), fields: [] }} />);
    expect(screen.getByText("Approving this makes no visible change.")).toBeInTheDocument();
  });
});
