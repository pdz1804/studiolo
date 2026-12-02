// One typed function per backend action the UI uses. Types are re-exported from the generated client.
import { act, actOk } from "./client";
import type {
  CaptureSubmitInput,
  CollectionCreateInput,
  CollectionUpdateInput,
  NoteCreateInput,
  NotesListInput,
  NoteUpdateInput,
  ReviewAcceptInput,
  TrashTargetInput,
} from "./generated";
import {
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
  CollectionRecord,
  CollectionsListOutput,
  NoteDetail,
  NoteSummary,
  NotesListInput,
  ReviewItem,
  RunDetail,
  SearchHit,
  SystemInfoOutput,
  TagCount,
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

  captureSubmit: (body: CaptureSubmitInput) => actOk(() => captureSubmit({ ...opts, body })),
  captureGet: (snapshotId: string) =>
    actOk(() => captureGet({ ...opts, body: { snapshot_id: snapshotId } })),
};
