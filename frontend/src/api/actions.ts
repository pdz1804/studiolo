// One typed function per backend action the UI uses. Types are re-exported from the generated client.
import { act, actOk } from "./client";
import type {
  ApprovalDecideInput,
  CaptureSubmitInput,
  CollectionCreateInput,
  CollectionUpdateInput,
  NoteCreateInput,
  NotesListInput,
  NoteUpdateInput,
  ReviewAcceptInput,
  TaskCreateInput,
  TaskMoveInput,
  TasksListInput,
  TaskUpdateInput,
  TrashTargetInput,
} from "./generated";
import {
  approvalsDecide,
  boardChecklistAdd,
  boardChecklistEdit,
  boardChecklistRemove,
  boardChecklistToggle,
  boardCommentsAdd,
  boardNotesLink,
  boardNotesUnlink,
  boardProposalsList,
  boardTasksCreate,
  boardTasksDelete,
  boardTasksDuplicate,
  boardTasksForNote,
  boardTasksGet,
  boardTasksList,
  boardTasksMove,
  boardTasksPurge,
  boardTasksRestore,
  boardTasksUpdate,
  captureGet,
  captureSubmit,
  libraryCollectionsCreate,
  libraryCollectionsDelete,
  libraryCollectionsList,
  libraryCollectionsRestore,
  libraryCollectionsUpdate,
  libraryNotesCreate,
  libraryNotesDelete,
  libraryNotesDuplicate,
  libraryNotesGet,
  libraryNotesList,
  libraryNotesRestore,
  libraryNotesRestoreVersion,
  libraryNotesUpdate,
  libraryReviewAccept,
  libraryReviewList,
  libraryReviewReject,
  libraryTagsList,
  libraryTrashList,
  libraryTrashPurge,
  libraryTrashRestore,
  runsGet,
  searchQuery,
  systemInfo,
} from "./generated";

export type {
  CaptureStatus,
  ChecklistItem,
  CollectionRecord,
  CollectionsListOutput,
  Column,
  LinkedNote,
  LinkedTask,
  NoteDetail,
  NoteSummary,
  NotesListInput,
  Priority,
  ReviewItem,
  RunDetail,
  SearchHit,
  SystemInfoOutput,
  TagCount,
  TaskComment,
  TaskDetail,
  TaskHistoryEntry,
  TaskProposal,
  TaskSummary,
  TasksListOutput,
  TrashItem,
} from "./generated";

const opts = { throwOnError: true } as const;

export const api = {
  systemInfo: () => actOk(() => systemInfo({ ...opts, body: {} })),

  collections: () => actOk(() => libraryCollectionsList({ ...opts, body: {} })),
  createCollection: (body: CollectionCreateInput) =>
    actOk(() => libraryCollectionsCreate({ ...opts, body })),
  updateCollection: (body: CollectionUpdateInput) =>
    actOk(() => libraryCollectionsUpdate({ ...opts, body })),
  deleteCollection: (id: string) =>
    actOk(() => libraryCollectionsDelete({ ...opts, body: { id } })),
  restoreCollection: (id: string) =>
    actOk(() => libraryCollectionsRestore({ ...opts, body: { id } })),

  tags: () => actOk(() => libraryTagsList({ ...opts, body: {} })),

  notes: (body: NotesListInput) => actOk(() => libraryNotesList({ ...opts, body })),
  note: (id: string) => actOk(() => libraryNotesGet({ ...opts, body: { id } })),
  createNote: (body: NoteCreateInput) => actOk(() => libraryNotesCreate({ ...opts, body })),
  updateNote: (body: NoteUpdateInput) => actOk(() => libraryNotesUpdate({ ...opts, body })),
  duplicateNote: (id: string) => actOk(() => libraryNotesDuplicate({ ...opts, body: { id } })),
  deleteNote: (id: string) => actOk(() => libraryNotesDelete({ ...opts, body: { id } })),
  restoreVersion: (body: { id: string; version: number; expected_hash: string }) =>
    actOk(() => libraryNotesRestoreVersion({ ...opts, body })),
  restoreNote: (id: string) => actOk(() => libraryNotesRestore({ ...opts, body: { id } })),

  trash: () => actOk(() => libraryTrashList({ ...opts, body: {} })),
  restoreFromTrash: (body: TrashTargetInput) => actOk(() => libraryTrashRestore({ ...opts, body })),
  purgeFromTrash: (body: TrashTargetInput) => actOk(() => libraryTrashPurge({ ...opts, body })),

  reviewList: () => actOk(() => libraryReviewList({ ...opts, body: { status: "pending" } })),
  /** Accept can be held by the approval gate, so the caller sees the raw ActionResult. */
  reviewAccept: (body: ReviewAcceptInput) => act(() => libraryReviewAccept({ ...opts, body })),
  reviewReject: (id: string) => actOk(() => libraryReviewReject({ ...opts, body: { id } })),

  search: (q: string, limit = 8) => actOk(() => searchQuery({ ...opts, body: { q, limit } })),
  run: (id: string) => actOk(() => runsGet({ ...opts, body: { id } })),

  tasks: (body: TasksListInput = {}) => actOk(() => boardTasksList({ ...opts, body })),
  task: (id: string) => actOk(() => boardTasksGet({ ...opts, body: { id } })),
  tasksForNote: (noteId: string) =>
    actOk(() => boardTasksForNote({ ...opts, body: { note_id: noteId } })),
  createTask: (body: TaskCreateInput) => actOk(() => boardTasksCreate({ ...opts, body })),
  updateTask: (body: TaskUpdateInput) => actOk(() => boardTasksUpdate({ ...opts, body })),
  moveTask: (body: TaskMoveInput) => actOk(() => boardTasksMove({ ...opts, body })),
  duplicateTask: (id: string) => actOk(() => boardTasksDuplicate({ ...opts, body: { id } })),
  deleteTask: (id: string) => actOk(() => boardTasksDelete({ ...opts, body: { id } })),
  restoreTask: (id: string) => actOk(() => boardTasksRestore({ ...opts, body: { id } })),
  purgeTask: (id: string) => actOk(() => boardTasksPurge({ ...opts, body: { id } })),
  addChecklistItem: (id: string, text: string) =>
    actOk(() => boardChecklistAdd({ ...opts, body: { id, text } })),
  toggleChecklistItem: (id: string, itemId: string, done: boolean) =>
    actOk(() => boardChecklistToggle({ ...opts, body: { id, item_id: itemId, done } })),
  editChecklistItem: (id: string, itemId: string, text: string) =>
    actOk(() => boardChecklistEdit({ ...opts, body: { id, item_id: itemId, text } })),
  removeChecklistItem: (id: string, itemId: string) =>
    actOk(() => boardChecklistRemove({ ...opts, body: { id, item_id: itemId } })),
  addComment: (id: string, body: string) =>
    actOk(() => boardCommentsAdd({ ...opts, body: { id, body } })),
  linkNote: (id: string, noteId: string) =>
    actOk(() => boardNotesLink({ ...opts, body: { id, note_id: noteId } })),
  unlinkNote: (id: string, noteId: string) =>
    actOk(() => boardNotesUnlink({ ...opts, body: { id, note_id: noteId } })),
  proposals: () => actOk(() => boardProposalsList({ ...opts, body: {} })),
  decideApproval: (body: ApprovalDecideInput) => actOk(() => approvalsDecide({ ...opts, body })),

  captureSubmit: (body: CaptureSubmitInput) => actOk(() => captureSubmit({ ...opts, body })),
  captureGet: (snapshotId: string) =>
    actOk(() => captureGet({ ...opts, body: { snapshot_id: snapshotId } })),
};
