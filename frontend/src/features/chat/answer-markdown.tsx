import { Link } from "@tanstack/react-router";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import type { Components } from "react-markdown";
import ReactMarkdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import type { ChatSource } from "../../api/actions";
import { splitCitations } from "./chat-logic";

// An answer is the model's Markdown, and it may quote web pages. It never becomes HTML: there is no
// raw-HTML plugin, so tags in the text stay text, and react-markdown drops unsafe link addresses.

/** The few fields of a Markdown syntax tree node this file touches. */
type TreeNode = {
  type: string;
  value?: string;
  children?: TreeNode[];
  data?: { hName?: string; hProperties?: Record<string, unknown> };
};

/** Nodes whose text is literal: a "[1]" in code is not a citation. */
const LITERAL = new Set(["code", "inlineCode", "link", "linkReference", "definition"]);

/** Replace each "[n]" naming a real source with a node that renders as a `<cite-ref n="…">`. */
function citeNodes(text: string, sources: ChatSource[]): TreeNode[] {
  return splitCitations(text, sources).map((part) =>
    part.kind === "text"
      ? { type: "text", value: part.text }
      : {
          type: "citeRef",
          data: { hName: "cite-ref", hProperties: { n: part.n } },
          children: [],
        },
  );
}

function markCitations(node: TreeNode, sources: ChatSource[]): void {
  if (!node.children || LITERAL.has(node.type)) return;
  node.children = node.children.flatMap((child) => {
    if (child.type === "text" && child.value) return citeNodes(child.value, sources);
    markCitations(child, sources);
    return [child];
  });
}

/** A remark plugin that turns "[n]" in text (lists, bold and table cells included) into citations. */
function remarkCitations(sources: ChatSource[]) {
  return () => (tree: TreeNode) => markCitations(tree, sources);
}

/** Only a real web or mail address is a link that leaves the app. */
const OUTSIDE = /^(https?:|mailto:)/i;

/** True while rendering the label of a link, where a second link would be nested inside it. */
const InsideLink = createContext(false);

function answerLink({ href, children }: { href?: string; children?: ReactNode }) {
  // A link react-markdown emptied (javascript:, file:, ...) or a relative one has nowhere to go.
  if (!href || !(OUTSIDE.test(href) || href.startsWith("#"))) return <span>{children}</span>;
  // An in-page anchor, such as a footnote, stays in the chat.
  if (href.startsWith("#")) {
    return (
      <a href={href}>
        <InsideLink.Provider value={true}>{children}</InsideLink.Provider>
      </a>
    );
  }
  return (
    <a className="md-link" href={href} target="_blank" rel="noopener noreferrer">
      <InsideLink.Provider value={true}>{children}</InsideLink.Provider>
    </a>
  );
}

/**
 * An answer may quote a web page, so a picture is never fetched: loading it would tell whoever hosts
 * it that this answer was opened. It shows as a link with its description instead.
 */
function ImageAsLink({ src, alt }: { src?: string | Blob; alt?: string }) {
  const insideLink = useContext(InsideLink);
  if (typeof src !== "string" || !src) return alt ? <span>{alt}</span> : null;
  if (insideLink) return <span>{alt || src}</span>;
  return answerLink({ href: src, children: alt || src });
}
/** Wide tables scroll inside the bubble instead of widening it. */
function scrollingTable({ children }: { children?: ReactNode }) {
  return (
    <div className="answer-table">
      <table>{children}</table>
    </div>
  );
}

/** An agent's answer as formatted text, with each "[n]" kept as a link to the note it came from. */
export function AnswerMarkdown({ text, sources }: { text: string; sources: ChatSource[] }) {
  const plugins = useMemo(() => [remarkGfm, remarkBreaks, remarkCitations(sources)], [sources]);
  const components = useMemo(
    () =>
      ({
        a: answerLink,
        img: ImageAsLink,
        table: scrollingTable,
        "cite-ref": ({ n }: { n?: number | string }) => {
          const source = sources.find((s) => s.n === Number(n));
          if (!source) return null;
          return (
            <Link
              to="/library"
              search={{ note: source.note_id }}
              className="cite"
              aria-label={`Source ${source.n}: ${source.title}`}
            >
              [{source.n}]
            </Link>
          );
        },
      }) as Components,
    [sources],
  );
  return (
    <ReactMarkdown remarkPlugins={plugins} components={components}>
      {text}
    </ReactMarkdown>
  );
}
