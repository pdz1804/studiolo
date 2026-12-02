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

  it("links only http(s) addresses", () => {
    render(<Markdown source={"[ok](https://example.org) [bad](javascript:alert(1))"} />);
    const link = screen.getByRole("link", { name: "ok" });
    expect(link).toHaveAttribute("href", "https://example.org");
    expect(link).toHaveAttribute("rel", "noreferrer noopener");
    expect(screen.getAllByRole("link")).toHaveLength(1);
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
