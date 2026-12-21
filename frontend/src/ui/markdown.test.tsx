import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Markdown } from "./markdown";

describe("Markdown", () => {
  it("renders headings, lists, emphasis and code", () => {
    render(<Markdown source={"# Title\n\n- one\n- **two**\n\n1. first\n\nUse `x` and *y*."} />);
    expect(screen.getByRole("heading", { name: "Title" })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("two").tagName).toBe("STRONG");
    expect(screen.getByText("x").tagName).toBe("CODE");
    expect(screen.getByText("y").tagName).toBe("EM");
  });

  it("renders tables and task lists", () => {
    render(<Markdown source={"| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] done\n- [ ] todo"} />);
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader")).toHaveLength(2);
    expect(screen.getByRole("cell", { name: "1" })).toBeInTheDocument();
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toBeChecked();
    expect(boxes[1]).not.toBeChecked();
  });

  it("links only http(s) addresses and opens them outside the app", () => {
    render(<Markdown source={"[ok](https://example.org) [bad](javascript:alert(1))"} />);
    const link = screen.getByRole("link", { name: "ok" });
    expect(link).toHaveAttribute("href", "https://example.org");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("renders unsafe and relative links as plain text", () => {
    const { container } = render(
      <Markdown
        source={
          "[js](javascript:alert(1)) [file](file:///x) [data](data:text/html,hi) [rel](/somewhere) [dot](./sibling) [hash](#part)"
        }
      />,
    );
    for (const name of ["js", "file", "data", "rel", "dot", "hash"]) {
      expect(screen.getByText(name).tagName).not.toBe("A");
    }
    expect(container.querySelector("a")).toBeNull();
  });

  it("never injects HTML from untrusted text", () => {
    const { container } = render(
      <Markdown source={'<img src=x onerror="alert(1)"> <script>alert(2)</script>'} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container).toHaveTextContent("<script>alert(2)</script>");
  });

  it("keeps Vietnamese text intact", () => {
    render(<Markdown source="Đại học Bách Khoa, thành phố Hồ Chí Minh" />);
    expect(screen.getByText("Đại học Bách Khoa, thành phố Hồ Chí Minh")).toBeInTheDocument();
  });
});
