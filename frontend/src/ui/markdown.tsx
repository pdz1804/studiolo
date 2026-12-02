import type { ReactNode } from "react";

// A small, safe Markdown renderer. Note bodies can come from the web, so nothing is ever injected
// as HTML: everything becomes React elements, and links are limited to http(s).

const INLINE = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|(\[[^\]]+\]\([^)\s]+\))/g;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const match of text.matchAll(INLINE)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const token = match[0];
    key += 1;
    if (match[1]) {
      out.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (match[2]) {
      out.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (match[3]) {
      out.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else {
      const close = token.indexOf("](");
      const label = token.slice(1, close);
      const href = token.slice(close + 2, -1);
      out.push(
        /^https?:\/\//i.test(href) ? (
          <a key={key} className="md-link" href={href} target="_blank" rel="noreferrer noopener">
            {label}
          </a>
        ) : (
          token
        ),
      );
    }
    last = at + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type Block =
  | { type: "h"; level: number; text: string }
  | { type: "p"; text: string }
  | { type: "ul" | "ol"; items: string[] }
  | { type: "quote"; text: string }
  | { type: "code"; text: string };

function parse(source: string): Block[] {
  const blocks: Block[] = [];
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "") {
      i += 1;
    } else if (line.startsWith("```")) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").startsWith("```")) {
        body.push(lines[i] ?? "");
        i += 1;
      }
      i += 1;
      blocks.push({ type: "code", text: body.join("\n") });
    } else if (/^#{1,4}\s/.test(line)) {
      const level = line.indexOf(" ");
      blocks.push({ type: "h", level, text: line.slice(level + 1).trim() });
      i += 1;
    } else if (/^\s*[-*]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length) {
        const current = lines[i] ?? "";
        const m = ordered ? /^\s*\d+[.)]\s+(.*)$/.exec(current) : /^\s*[-*]\s+(.*)$/.exec(current);
        if (!m) break;
        items.push(m[1] ?? "");
        i += 1;
      }
      blocks.push({ type: ordered ? "ol" : "ul", items });
    } else if (line.startsWith(">")) {
      const body: string[] = [];
      while (i < lines.length && (lines[i] ?? "").startsWith(">")) {
        body.push((lines[i] ?? "").replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "quote", text: body.join(" ") });
    } else {
      const body: string[] = [];
      while (
        i < lines.length &&
        (lines[i] ?? "").trim() !== "" &&
        !/^(#{1,4}\s|```|>|\s*[-*]\s+|\s*\d+[.)]\s+)/.test(lines[i] ?? "")
      ) {
        body.push((lines[i] ?? "").trim());
        i += 1;
      }
      blocks.push({ type: "p", text: body.join(" ") });
    }
  }
  return blocks;
}

/** Render Markdown source as read-only content. */
export function Markdown({ source }: { source: string }) {
  const blocks = parse(source);
  return (
    <div className="md">
      {blocks.map((block, index) => {
        const key = `${block.type}-${index}`;
        switch (block.type) {
          case "h":
            return block.level === 1 ? (
              <h3 key={key}>{inline(block.text)}</h3>
            ) : (
              <h4 key={key}>{inline(block.text)}</h4>
            );
          case "ul":
            return (
              <ul key={key}>
                {block.items.map((item, n) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static list rendered from text
                  <li key={n}>{inline(item)}</li>
                ))}
              </ul>
            );
          case "ol":
            return (
              <ol key={key}>
                {block.items.map((item, n) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static list rendered from text
                  <li key={n}>{inline(item)}</li>
                ))}
              </ol>
            );
          case "quote":
            return <blockquote key={key}>{inline(block.text)}</blockquote>;
          case "code":
            return (
              <pre key={key} className="code">
                {block.text}
              </pre>
            );
          default:
            return <p key={key}>{inline(block.text)}</p>;
        }
      })}
    </div>
  );
}
