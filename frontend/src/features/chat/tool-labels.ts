/** Plain words for the tools an agent can call: while it runs, and once it is done. */
const LABELS: Record<string, readonly [string, string]> = {
  "search.query": ["Searching your notes", "Searched your notes"],
  "library.notes.list": ["Listing your notes", "Listed your notes"],
  "library.notes.get": ["Opening a note", "Opened a note"],
  "library.notes.create": ["Proposing a new note", "Proposed a new note"],
  "library.notes.update": ["Proposing a change to a note", "Proposed a change to a note"],
  "library.notes.duplicate": ["Copying a note", "Copied a note"],
  "library.notes.delete": ["Moving a note to Trash", "Moved a note to Trash"],
  "library.collections.list": ["Looking at your collections", "Looked at your collections"],
  "library.tags.list": ["Looking at your tags", "Looked at your tags"],
  "library.trash.list": ["Looking in Trash", "Looked in Trash"],
  "library.review.list": ["Checking the review inbox", "Checked the review inbox"],
  "library.recall.due": ["Checking what is due to revise", "Checked what is due to revise"],
  "library.recall.get": ["Opening a recall card", "Opened a recall card"],
  "board.tasks.list": ["Looking at your Board", "Looked at your Board"],
  "board.tasks.get": ["Opening a task", "Opened a task"],
  "board.tasks.for_note": ["Finding tasks linked to a note", "Found tasks linked to a note"],
  "board.tasks.create": ["Proposing a new task", "Proposed a new task"],
  "board.tasks.update": ["Proposing a change to a task", "Proposed a change to a task"],
  "board.tasks.move": ["Proposing to move a task", "Proposed moving a task"],
  "board.tasks.delete": ["Moving a task to Trash", "Moved a task to Trash"],
  "board.proposals.list": ["Looking at proposed tasks", "Looked at proposed tasks"],
  "board.comments.add": ["Proposing a comment", "Proposed a comment"],
  "board.checklist.add": ["Proposing a checklist item", "Proposed a checklist item"],
  "capture.list": ["Looking at your captures", "Looked at your captures"],
  "skills.list": ["Looking at your skills", "Looked at your skills"],
  "skills.open": ["Opening a skill", "Opened a skill"],
  "agents.list": ["Looking at your agents", "Looked at your agents"],
  "automations.list": ["Looking at your automations", "Looked at your automations"],
  "system.info": ["Checking the app", "Checked the app"],
};

const BY_TOOL_NAME = new Map(Object.keys(LABELS).map((id) => [id.replaceAll(".", "_"), id]));

/**
 * The action id behind a tool name. Providers reject dots in tool names, so the agent sees
 * `board_tasks_list` for `board.tasks.list`. A tool this table does not know keeps its own name.
 */
export function toolId(name: string): string {
  return BY_TOOL_NAME.get(name) ?? name;
}

/** The plain-words name of a tool call: "Looking at your Board" while it runs, "Looked at" after. */
export function toolLabel(name: string, running: boolean): string {
  const known = LABELS[toolId(name)];
  if (known) return known[running ? 0 : 1];
  const plain = name.replaceAll("_", " ").replaceAll(".", " ");
  return `${running ? "Using" : "Used"} ${plain}`;
}
