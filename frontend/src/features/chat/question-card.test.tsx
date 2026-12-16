import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ChatQuestion } from "../../api/actions";
import { QuestionCard } from "./question-card";

const asked = (over: Partial<ChatQuestion> = {}): ChatQuestion => ({
  id: "q1",
  run_id: "r1",
  call_id: "call_1",
  question: "Which colour?",
  style: "buttons",
  options: ["Red", "Blue", "Green"],
  answer: null,
  created: "x",
  answered_at: null,
  ...over,
});

describe("QuestionCard", () => {
  it("answers at once with the button that was pressed", () => {
    const onAnswer = vi.fn();
    render(<QuestionCard question={asked()} onAnswer={onAnswer} />);
    expect(screen.getByText("Needs your answer")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Blue" }));
    expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ id: "q1" }), {
      choices: ["Blue"],
      text: "",
      you_decide: false,
    });
  });

  it("always offers a field to type an answer, and Enter sends it", () => {
    const onAnswer = vi.fn();
    render(<QuestionCard question={asked()} onAnswer={onAnswer} />);
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeDisabled();
    const field = screen.getByLabelText("Or write your own answer");
    fireEvent.change(field, { target: { value: "  Purple  " } });
    fireEvent.submit(field);
    expect(onAnswer).toHaveBeenCalledWith(expect.anything(), {
      choices: [],
      text: "Purple",
      you_decide: false,
    });
  });

  it("lets the assistant decide", () => {
    const onAnswer = vi.fn();
    render(<QuestionCard question={asked()} onAnswer={onAnswer} />);
    fireEvent.click(screen.getByRole("button", { name: "You decide" }));
    expect(onAnswer).toHaveBeenCalledWith(expect.anything(), {
      choices: [],
      text: "",
      you_decide: true,
    });
  });

  it("collects checkboxes, then sends them with the words typed beside them", () => {
    const onAnswer = vi.fn();
    render(
      <QuestionCard
        question={asked({ style: "checkboxes", question: "Which?" })}
        onAnswer={onAnswer}
      />,
    );
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Red" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Green" }));
    fireEvent.change(screen.getByLabelText("Or write your own answer"), {
      target: { value: "and a bit of teal" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Use these 2" }));
    expect(onAnswer).toHaveBeenCalledWith(expect.anything(), {
      choices: ["Red", "Green"],
      text: "and a bit of teal",
      you_decide: false,
    });
  });

  it("takes a written answer when the question is open", () => {
    const onAnswer = vi.fn();
    render(
      <QuestionCard
        question={asked({ style: "text", options: [], question: "What name?" })}
        onAnswer={onAnswer}
      />,
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Your answer"), { target: { value: "Plan B" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onAnswer).toHaveBeenCalledWith(expect.anything(), {
      choices: [],
      text: "Plan B",
      you_decide: false,
    });
  });

  it("folds to one line once answered, whether the server or this page knows it", () => {
    const { rerender } = render(
      <QuestionCard
        question={asked({
          answer: { choices: ["Blue"], text: "", you_decide: false },
          answered_at: "x",
        })}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByText("You answered: Blue")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    rerender(
      <QuestionCard
        question={asked()}
        answered={{ choices: ["Red"], text: "maybe", you_decide: false }}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByText("You answered: Red, “maybe”")).toBeInTheDocument();
    rerender(
      <QuestionCard
        question={asked()}
        answered={{ choices: [], text: "", you_decide: true }}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByText("You answered: you decide")).toBeInTheDocument();
  });

  it("cannot be answered twice while an answer is on its way", () => {
    const onAnswer = vi.fn();
    render(<QuestionCard question={asked()} disabled onAnswer={onAnswer} />);
    for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Blue" }));
    expect(onAnswer).not.toHaveBeenCalled();
  });
});
