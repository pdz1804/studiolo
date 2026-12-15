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

  it("opens web and mail links outside the app", async () => {
    show("[ok](https://example.org) and [mail](mailto:a@example.org)");
    for (const name of ["ok", "mail"]) {
      const link = await screen.findByRole("link", { name });
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
  });

  it("never nests a link inside an in-page link, even around a picture", async () => {
    const { container } = show("[![inside](https://t.example/i.png)](#fn)");
    await screen.findByText("inside");
    expect(container.querySelector("a a")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector('a[href="#fn"]')?.textContent).toBe("inside");
  });

  it("shows a link with an unsafe or relative address as plain text, not an anchor", async () => {
    const { container } = show(
      "[bad](javascript:alert(1)) [file](file:///x) [rel](/somewhere) <javascript:alert(1)>",
    );
    await screen.findByText("bad");
    expect(container.querySelector("a")).toBeNull();
  });

  it("keeps an in-page footnote link in the chat", async () => {
    const { container } = show("claim[^1]\n\n[^1]: the note");
    await screen.findByText(/the note/);
    const anchors = [...container.querySelectorAll("a")].filter((a) =>
      a.getAttribute("href")?.startsWith("#"),
    );
    expect(anchors.length).toBeGreaterThan(0);
    for (const a of anchors) expect(a).not.toHaveAttribute("target");
  });

  it("never loads an image: inline, reference and linked images become links", async () => {
    const { container } = show(
      [
        "![pixel](https://t.example/p.png)",
        "![ref pic][r]",
        "[![inside](https://t.example/in.png)](https://e.org/page)",
        "![](http://t.example/blank.png)",
        "",
        "[r]: https://t.example/ref.png",
      ].join("\n\n"),
    );
    await screen.findByRole("link", { name: "pixel" });
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("link, picture, source")).toBeNull();
    const pixel = screen.getByRole("link", { name: "pixel" });
    expect(pixel).toHaveAttribute("href", "https://t.example/p.png");
    expect(pixel).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("link", { name: "ref pic" })).toHaveAttribute(
      "href",
      "https://t.example/ref.png",
    );
    // An image inside a link does not nest a second link: one link, labelled with the alt text.
    const linked = screen.getByRole("link", { name: "inside" });
    expect(linked).toHaveAttribute("href", "https://e.org/page");
    expect(linked.querySelector("a")).toBeNull();
    // No alt text: the address is shown.
    expect(screen.getByRole("link", { name: "http://t.example/blank.png" })).toBeInTheDocument();
  });

  it("handles adjacent, two-digit and in-label citations", async () => {
    const many: ChatSource[] = [...sources, { n: 10, note_id: "n-10", title: "Tenth" }];
    const { container } = renderWithProviders(
      <AnswerMarkdown text={"[1][2] [10] [see [1]](https://e.org) x[^1]"} sources={many} />,
    );
    await screen.findByRole("link", { name: "Source 10: Tenth" });
    expect(container.querySelectorAll("a.cite")).toHaveLength(3);
    const label = screen.getByRole("link", { name: /see/ });
    expect(label).toHaveTextContent("see [1]");
    expect(label.querySelector(".cite")).toBeNull();
  });

  it("leaves a streaming partial [1 as text", async () => {
    show("Half a cite [1");
    await screen.findByText("Half a cite [1");
    expect(screen.queryAllByRole("link")).toHaveLength(0);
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
