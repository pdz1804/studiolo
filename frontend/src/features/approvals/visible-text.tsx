/**
 * Text the owner is asked to approve, with nothing in it that cannot be seen. Characters that draw
 * nothing, reorder their neighbours or pass for an ordinary space are written out as ⟨U+202E⟩ and
 * said aloud; the character itself is left out of the page, so it cannot act on it.
 */
import type { ReactNode } from "react";

// Emoji are built with joiners, selectors and, for three flags, tag characters. These whole
// sequences stay as they are; the same characters anywhere else are written out.
const PICTURE = String.raw`\p{Extended_Pictographic}[\uFE0E\uFE0F]?\p{Emoji_Modifier}?`;
const FLAG_TAGS = [
  String.raw`\u{E0065}\u{E006E}\u{E0067}`, // England
  String.raw`\u{E0073}\u{E0063}\u{E0074}`, // Scotland
  String.raw`\u{E0077}\u{E006C}\u{E0073}`, // Wales
].join("|");
const EMOJI = [
  String.raw`[#*0-9]\uFE0F\u20E3`,
  String.raw`\u{1F3F4}\u{E0067}\u{E0062}(?:${FLAG_TAGS})\u{E007F}`,
  String.raw`${PICTURE}(?:\u200D${PICTURE})*`,
].join("|");
// Controls, format and default-ignorable characters (bidi controls, zero widths, tags), line and
// paragraph separators, the blank braille cell, and every space but the plain and the CJK one.
const UNSEEN = String.raw`(?![\n\t])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}\u2800]|(?![ \u3000])\p{Zs}`;

const pattern = (unseen: string) => new RegExp(String.raw`(${EMOJI})|(${unseen})\2*`, "gu");
const IN_CHANGE = pattern(UNSEEN);
// In text that stays or is only shown, the return of a Windows line ending is not worth marking.
const IN_TEXT = pattern(String.raw`(?!\r\n)(?:${UNSEEN})`);

const NAMES: Record<string, [mark: string, say: string]> = {
  "U+00A0": ["NBSP", "no-break space"],
  "U+202F": ["NNBSP", "narrow no-break space"],
};

type Part = string | { at: number; mark: string; say: string };

function split(text: string, changed: boolean): Part[] {
  const parts: Part[] = [];
  let from = 0;
  for (const match of text.matchAll(changed ? IN_CHANGE : IN_TEXT)) {
    const [run, , unseen] = match;
    if (unseen === undefined) continue;
    const code = `U+${(unseen.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`;
    const [name, say] = NAMES[code] ?? [code, `hidden character ${code}`];
    const count = run.length / unseen.length;
    const times = count > 1 ? ` ×${count}` : "";
    parts.push(text.slice(from, match.index), {
      at: match.index,
      mark: `⟨${name}${times}⟩`,
      say: count > 1 ? `${say}, ${count} times` : say,
    });
    from = match.index + run.length;
  }
  parts.push(text.slice(from));
  return parts;
}

/** The text ready to draw. `changed` marks every unseen character, as in added or removed text. */
export function reveal(text: string, changed = false): ReactNode {
  const parts = split(text, changed);
  if (parts.length === 1) return text;
  return parts.map((part) =>
    typeof part === "string" ? (
      part
    ) : (
      <span className="chg-code" key={part.at}>
        <span aria-hidden="true">{part.mark}</span>
        <span className="sr">{part.say}</span>
      </span>
    ),
  );
}

/** The same for places that take only a string: accessible names and toasts. */
export function spell(text: string): string {
  return split(text, false)
    .map((part) => (typeof part === "string" ? part : part.mark))
    .join("");
}
