import { Link } from "@tanstack/react-router";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import type { Components } from "react-markdown";
import ReactMarkdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import type { ChatSource } from "../api/actions";

// Markdown content may come from the model or the web. It never becomes HTML: there is no raw-HTML
// plugin, so tags in the text stay text, and only http(s) links are clickable.

/** A piece of an answer: plain text, or a [n] that points at a note the answer was built from. */
export type AnswerPart =
  | { kind: "text"; text: string }
  | { kind: "cite"; n: number; source: ChatSource };

const CITE = /\[(\d{1,3})\]/g;

/**
 * Split an answer into text and citations. Only a [n] that names a real source becomes a link, so
 * a stray "[3]" the model invented stays plain text instead of pointing nowhere.
 */
export function splitCitations(text: string, sources: ChatSource[]): AnswerPart[] {
  const byNumber = new Map(sources.map((s) => [s.n, s]));
  const parts: AnswerPart[] = [];
  let last = 0;
  for (const match of text.matchAll(CITE)) {
    const source = byNumber.get(Number(match[1]));
    if (!source) continue;
    const start = match.index ?? 0;
    if (start > last) parts.push({ kind: "text", text: text.slice(last, start) });
    parts.push({ kind: "cite", n: source.n, source });
    last = start + match[0].length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}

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

/** Only a real http(s) address is a link that leaves the app. */
const WEB = /^https?:\/\//i;

/** True while rendering the label of a link, where a second link would be nested inside it. */
const InsideLink = createContext(false);

function markdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  // An unsafe scheme or a relative address has nowhere to go outside the app.
  if (!href || !WEB.test(href)) return <span>{children}</span>;
  return (
    <a className="md-link" href={href} target="_blank" rel="noopener noreferrer">
      <InsideLink.Provider value={true}>{children}</InsideLink.Provider>
    </a>
  );
}

/**
 * Markdown may quote a web page, so a picture is never fetched: loading it would tell whoever hosts
 * it that this was opened. It shows as a link with its description instead.
 */
function ImageAsLink({ src, alt }: { src?: string | Blob; alt?: string }) {
  const insideLink = useContext(InsideLink);
  if (typeof src !== "string" || !src) return alt ? <span>{alt}</span> : null;
  if (insideLink) return <span>{alt || src}</span>;
  return markdownLink({ href: src, children: alt || src });
}

/** Wide tables scroll inside their container instead of widening it. */
function scrollingTable({ children }: { children?: ReactNode }) {
  return (
    <div className="answer-table">
      <table>{children}</table>
    </div>
  );
}

type Props = {
  source: string;
  /** Notes an answer cites; a "[n]" in the text becomes a link to the note. */
  sources?: ChatSource[];
  /** Wrapper class around the rendered blocks; an empty string renders them unwrapped. */
  className?: string;
};

const NO_SOURCES: ChatSource[] = [];

/** Render Markdown source as read-only content. */
export function Markdown({ source, sources = NO_SOURCES, className = "md" }: Props) {
  const plugins = useMemo(
    () =>
      sources.length > 0
        ? [remarkGfm, remarkBreaks, remarkCitations(sources)]
        : [remarkGfm, remarkBreaks],
    [sources],
  );
  const components = useMemo(
    () =>
      ({
        a: markdownLink,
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
  const content = (
    <ReactMarkdown remarkPlugins={plugins} components={components}>
      {source}
    </ReactMarkdown>
  );
  return className ? <div className={className}>{content}</div> : content;
}
