import { afterEach, describe, expect, it } from "vitest";
import { neighbourTaskId } from "./focus";

afterEach(() => {
  document.body.innerHTML = "";
});

const rows = (ids: string[]) => {
  document.body.innerHTML = `<ul>${ids.map((id) => `<li data-task-id="${id}"></li>`).join("")}</ul>`;
};

describe("neighbourTaskId", () => {
  it("prefers the next card, then the previous one", () => {
    rows(["a", "b", "c"]);
    expect(neighbourTaskId("b")).toBe("c");
    expect(neighbourTaskId("c")).toBe("b");
  });

  it("has none for a lone or unknown card", () => {
    rows(["a"]);
    expect(neighbourTaskId("a")).toBeUndefined();
    expect(neighbourTaskId("missing")).toBeUndefined();
  });
});
