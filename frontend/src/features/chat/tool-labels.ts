/**
 * Plain words for the tools an agent can call: while it runs, and once it is done. Only actions the
 * agent can call belong here; a backend test checks the two lists match.
 */
const LABELS: Record<string, readonly [string, string]> = {
  "search.query": ["Searching your notes", "Searched your notes"],
  "library.notes.list": ["Listing your notes", "Listed your notes"],
  "library.notes.get": ["Opening a note", "Opened a note"],
  "library.draft": ["Drafting a note for review", "Drafted a note for review"],
  "library.collections.list": ["Looking at your collections", "Looked at your collections"],
  "library.tags.list": ["Looking at your tags", "Looked at your tags"],
  "library.recall.due": ["Checking what is due to revise", "Checked what is due to revise"],
  "board.tasks.list": ["Looking at your Board", "Looked at your Board"],
  "board.tasks.get": ["Opening a task", "Opened a task"],
  "board.tasks.for_note": ["Finding tasks linked to a note", "Found tasks linked to a note"],
  "board.tasks.create": ["Proposing a new task", "Proposed a new task"],
  "board.tasks.update": ["Proposing a change to a task", "Proposed a change to a task"],
  "board.tasks.move": ["Proposing to move a task", "Proposed moving a task"],
  "board.comments.add": ["Proposing a comment", "Proposed a comment"],
  "files.read": ["Reading a file", "Read a file"],
  "memory.propose": ["Proposing a fact to remember", "Proposed a fact to remember"],
  "skills.open": ["Opening a skill", "Opened a skill"],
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
