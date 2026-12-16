import type { ChatQuestion, QuestionAnswer } from "../../api/actions";

/** The tool name the assistant uses to ask the owner something (`ASK_TOOL` in the backend). */
export const ASK_TOOL = "ask_user";

/** The answer in the owner's words, for the one-line record: "Blue", "Red, Blue", "you decide". */
export function describeAnswer(answer: QuestionAnswer): string {
  if (answer.you_decide) return "you decide";
  const typed = answer.text?.trim();
  const parts = [...(answer.choices ?? []), ...(typed ? [`“${typed}”`] : [])];
  return parts.join(", ");
}

/** The question still waiting for the owner, if there is one (a thread has at most one). */
export function waitingQuestion(questions: ChatQuestion[]): ChatQuestion | undefined {
  return questions.find((q) => q.answer === null);
}
