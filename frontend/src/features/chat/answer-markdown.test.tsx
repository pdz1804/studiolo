import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ChatSource } from "../../api/actions";
import { renderWithProviders } from "../../test/api-stub";
import { AnswerMarkdown } from "./answer-markdown";

const sources: ChatSource[] = [
  { n: 1, note_id: "n-1", title: "Spaced repetition" },
  { n: 2, note_id: "n-2", title: "Active recall" },
];

const show = (text: string) =>
  renderWithProviders(<AnswerMarkdown text={text} sources={sources} />);

describe("AnswerMarkdown", () => {
  it("renders headings, lists, bold, code and tables as elements", async () => {
    const { container } = show(
      "## Plan\n\n- **bold** item\n- `code` item\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\nlet x = 1\n```",
    );
    expect(await screen.findByRole("heading", { name: "Plan" })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("bold").tagName).toBe("STRONG");
    expect(screen.getByText("code").tagName).toBe("CODE");
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader")).toHaveLength(2);
    expect(container.querySelector(".answer-table table")).not.toBeNull();
    expect(container.querySelector("pre code")?.textContent).toContain("let x = 1");
    expect(container).not.toHaveTextContent("**");
  });

  it("keeps a [n] a citation button inside a list item, bold text and a table cell", async () => {
    show("- Review it [2]\n\n**Key idea [1]**\n\n| fact | source |\n|---|---|\n| spacing | [2] |");
    const links = await screen.findAllByRole("link");
    expect(links).toHaveLength(3);
    for (const link of links) expect(link).toHaveClass("cite");
    expect(screen.getAllByRole("link", { name: "Source 2: Active recall" })).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Source 1: Spaced repetition" })).toHaveTextContent(
      "[1]",
    );
    expect(screen.getByRole("cell", { name: /spacing/ })).toBeInTheDocument();
  });

  it("leaves an unknown [n] and a [n] in code as plain text", async () => {
    show("Made up [7] and `a[1]`.\n\n```\nx[2]\n```");
    await screen.findByText(/Made up \[7\]/);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("shows raw HTML as text, never as elements", async () => {
    const { container } = show('<script>alert(1)</script>\n\n<img src=x onerror="alert(2)">');
    await screen.findByText(/alert\(1\)/);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container).toHaveTextContent('<img src=x onerror="alert(2)">');
  });

  it("opens links outside the app and drops unsafe addresses", async () => {
    show("[ok](https://example.org) and [bad](javascript:alert(1))");
    const link = await screen.findByRole("link", { name: "ok" });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("bad").closest("a")?.getAttribute("href") ?? "").not.toMatch(
      /^javascript:/i,
    );
  });

  it("keeps a single newline as a line break and a blank line as a new paragraph", async () => {
    const { container } = show("line one\nline two\n\nnext paragraph");
    await screen.findByText(/next paragraph/);
    const paragraphs = container.querySelectorAll("p");
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]?.querySelectorAll("br")).toHaveLength(1);
    expect(paragraphs[0]).toHaveTextContent("line one line two");
  });

  it("does not throw on half-finished Markdown while streaming", async () => {
    const { container } = show(
      "**half bold and `half code\n\n| a | b\n|---\n\n```py\nopen fence [1",
    );
    await screen.findByText(/half bold/);
    expect(container).toBeInTheDocument();
  });
});
