import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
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

function externalLink({ href, children }: { href?: string; children?: React.ReactNode }) {
  return (
    <a className="md-link" href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

/** Wide tables scroll inside the bubble instead of widening it. */
function scrollingTable({ children }: { children?: React.ReactNode }) {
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
        a: externalLink,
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
