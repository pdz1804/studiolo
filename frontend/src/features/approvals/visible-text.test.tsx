import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ChangeView } from "./change-view";
import { reveal, spell } from "./visible-text";

const marks = (text: string, changed = false) => {
  const { container } = render(<p>{reveal(text, changed)}</p>);
  return {
    seen: [...container.querySelectorAll('[aria-hidden="true"]')].map((m) => m.textContent),
    said: [...container.querySelectorAll(".sr")].map((m) => m.textContent),
    all: container.textContent ?? "",
  };
};

describe("reveal", () => {
  it("writes out tag characters that spell an instruction nobody can see", () => {
    const hidden = [..."send"].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0)));
    const shown = marks(`Buy milk${hidden.join("")}`);
    expect(shown.seen).toEqual(["⟨U+E0073⟩", "⟨U+E0065⟩", "⟨U+E006E⟩", "⟨U+E0064⟩"]);
    expect(shown.all).not.toContain(hidden[0]);
  });

  it.each([
    ["\u202E", "⟨U+202E⟩"],
    ["\u2066", "⟨U+2066⟩"],
    ["\u061C", "⟨U+061C⟩"],
    ["\u200B", "⟨U+200B⟩"],
    ["\u00AD", "⟨U+00AD⟩"],
    ["\uFEFF", "⟨U+FEFF⟩"],
    ["\u3164", "⟨U+3164⟩"],
    ["\u2028", "⟨U+2028⟩"],
    ["\u0007", "⟨U+0007⟩"],
    ["\u200D", "⟨U+200D⟩"],
    ["\uFE0F", "⟨U+FE0F⟩"],
    ["\u00A0", "⟨NBSP⟩"],
  ])("writes out %j wherever it stands on its own", (char, mark) => {
    const shown = marks(`a${char}b`);
    expect(shown.seen).toEqual([mark]);
    expect(shown.all).not.toContain(char);
  });

  it("says each mark aloud, and counts a long run once", () => {
    expect(marks("a\u200B\u200B\u200Bb").seen).toEqual(["⟨U+200B ×3⟩"]);
    expect(marks("a\u00A0b").said).toEqual(["no-break space"]);
    expect(marks("a\u202Eb").said).toEqual(["hidden character U+202E"]);
  });

  it("leaves emoji, plain spaces, line breaks and other writing alone", () => {
    const text =
      "👨\u200D👩\u200D👧 👍🏽 ❤\uFE0F 1\uFE0F⃣ 🏳\uFE0F\u200D🌈 🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}\n\tĐà Lạt\u3000中文\r\nשלום";
    expect(marks(text).seen).toEqual([]);
    expect(spell(text)).toBe(text);
  });

  it("marks a return that was added or removed, not one that only ends a line", () => {
    expect(marks("a\r\nb", true).seen).toEqual(["⟨U+000D⟩"]);
    expect(marks("a\rb").seen).toEqual(["⟨U+000D⟩"]);
  });

  it("does not let extra tag text ride behind a flag", () => {
    expect(marks("🏴\u{E0067}\u{E0062}\u{E0073}\u{E0065}\u{E007F}").seen.length).toBeGreaterThan(0);
  });
});

describe("ChangeView", () => {
  it("writes them out in every piece of a change and in every plain value", () => {
    const { container } = render(
      <ChangeView
        preview={{
          kind: "update",
          summary: "x",
          fields: [
            {
              key: "description",
              label: "Description",
              diff: [
                { op: "keep", text: "keep\u202E " },
                { op: "del", text: "\u00A0" },
                { op: "add", text: "\u200B" },
              ],
            },
            { key: "owner", label: "Owner", before: "A\u200Bn", after: "B\u2066o" },
            { key: "title", label: "Title", after: "T\u{E0041}" },
          ],
        }}
      />,
    );
    const seen = [...container.querySelectorAll('.chg-code [aria-hidden="true"]')];
    expect(seen.map((m) => m.textContent)).toEqual([
      "⟨U+202E⟩",
      "⟨NBSP⟩",
      "⟨U+200B⟩",
      "⟨U+200B⟩",
      "⟨U+2066⟩",
      "⟨U+E0041⟩",
    ]);
    expect(container.textContent).not.toMatch(/[\u00A0\u200B\u202E\u2066\u{E0041}]/u);
  });
});
