const DATE_TIME = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
const DATE = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" });

function parse(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "2 Dec 2026, 14:06" or an em dash when the value is missing or not a date. */
export function formatDateTime(iso: string | null | undefined): string {
  const date = parse(iso);
  return date ? DATE_TIME.format(date) : "—";
}

export function formatDate(iso: string | null | undefined): string {
  const date = parse(iso);
  return date ? DATE.format(date) : "—";
}

/** Split "a, b ,c" into trimmed, unique, non-empty tags without a leading #. */
export function parseTags(value: string): string[] {
  const tags = value
    .split(",")
    .map((tag) => tag.trim().replace(/^#/, ""))
    .filter(Boolean);
  return [...new Set(tags)];
}

/** Replace every UUID inside free text (an actor such as "agent:<uuid>") with its short form. */
export function shortenIds(text: string): string {
  return text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (id) =>
    shortId(id),
  );
}

/** The backend snippet is raw Markdown; drop the markers so a list row reads as plain text. */
export function plainSnippet(text: string): string {
  return text
    .replace(/`+/g, "")
    .replace(/\*{1,2}([^*]+)\*{1,2}/g, "$1")
    .replace(/^\s*(#{1,4}|>|[-*]|\d+[.)])\s+/gm, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\s[-*]\s/g, " · ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Ids are UUIDs; the first group is enough to tell items apart on screen. */
export function shortId(id: string): string {
  return id.slice(0, 8);
}
