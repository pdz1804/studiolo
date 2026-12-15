import { screen } from "@testing-library/react";
import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "../../test/api-stub";
import { MessageView } from "./message-view";

const message = (role: "user" | "assistant", text: string): UIMessage => ({
  id: "m1",
  role,
  parts: [{ type: "text", text }],
});

describe("MessageView", () => {
  it("keeps the owner's own message as plain text", async () => {
    const { container } = renderWithProviders(
      <MessageView
        message={message("user", "Why is **this** a `list`?\n- one")}
        saved={undefined}
        fallbackAgent="studiolo"
        streaming={false}
      />,
    );
    await screen.findByText(/Why is \*\*this\*\*/);
    expect(container.querySelector("strong, code, li")).toBeNull();
  });

  it("formats an agent's answer", async () => {
    const { container } = renderWithProviders(
      <MessageView
        message={message("assistant", "Revise **Spaced repetition** today")}
        saved={undefined}
        fallbackAgent="studiolo"
        streaming={false}
      />,
    );
    await screen.findByText("Spaced repetition");
    expect(container.querySelector(".answer strong")).not.toBeNull();
  });
});
