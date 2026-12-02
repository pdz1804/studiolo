// One typed function per backend action the UI uses. Types are re-exported from the generated client.
import { act, actOk } from "./client";
import type {
  AgentSaveInput,
  CaptureSubmitInput,
  CollectionCreateInput,
  CollectionUpdateInput,
  NoteCreateInput,
  NotesListInput,
  NoteUpdateInput,
  ProfileSaveInput,
  ReviewAcceptInput,
  TrashTargetInput,
} from "./generated";
import {
  agentsDelete,
  agentsDuplicate,
  agentsList,
  agentsRestore,
  agentsSave,
  agentsSetEnabled,
  approvalsDecide,
  approvalsList,
  captureGet,
  captureSubmit,
  chatThreadsCreate,
  chatThreadsDelete,
  chatThreadsGet,
  chatThreadsList,
  chatThreadsRename,
  chatThreadsRestore,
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
  profilesDelete,
  profilesKeyClear,
  profilesKeySet,
  profilesList,
  profilesSave,
  profilesTest,
  runsGet,
  searchQuery,
  systemInfo,
} from "./generated";

export type {
  AgentRecord,
  AgentsListOutput,
  ApprovalRecord,
  CaptureStatus,
  ChatMessage,
  ChatSource,
  CollectionRecord,
  CollectionsListOutput,
  GrantableAction,
  NoteDetail,
  NoteSummary,
  NotesListInput,
  ProfileTestOutput,
  ProfileView,
  ReviewItem,
  RunDetail,
  SearchHit,
  SystemInfoOutput,
  TagCount,
  ThreadDetail,
  ThreadRecord,
  ThreadsListOutput,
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

  profiles: () => actOk(() => profilesList({ ...opts, body: {} })),
  saveProfile: (body: ProfileSaveInput) => actOk(() => profilesSave({ ...opts, body })),
  deleteProfile: (name: string) => actOk(() => profilesDelete({ ...opts, body: { name } })),
  setKey: (provider: ProfileSaveInput["provider"], key: string) =>
    actOk(() => profilesKeySet({ ...opts, body: { provider, key } })),
  clearKey: (provider: ProfileSaveInput["provider"]) =>
    actOk(() => profilesKeyClear({ ...opts, body: { provider } })),
  testProfile: (name: string) => actOk(() => profilesTest({ ...opts, body: { name } })),

  agents: () => actOk(() => agentsList({ ...opts, body: {} })),
  saveAgent: (body: AgentSaveInput) => actOk(() => agentsSave({ ...opts, body })),
  duplicateAgent: (id: string) => actOk(() => agentsDuplicate({ ...opts, body: { id } })),
  deleteAgent: (id: string) => actOk(() => agentsDelete({ ...opts, body: { id } })),
  restoreAgent: (id: string) => actOk(() => agentsRestore({ ...opts, body: { id } })),
  setAgentEnabled: (id: string, enabled: boolean) =>
    actOk(() => agentsSetEnabled({ ...opts, body: { id, enabled } })),

  threads: () => actOk(() => chatThreadsList({ ...opts, body: {} })),
  thread: (id: string) => actOk(() => chatThreadsGet({ ...opts, body: { id } })),
  createThread: (agent_id: string, title?: string) =>
    actOk(() => chatThreadsCreate({ ...opts, body: { agent_id, ...(title ? { title } : {}) } })),
  renameThread: (id: string, title: string) =>
    actOk(() => chatThreadsRename({ ...opts, body: { id, title } })),
  deleteThread: (id: string) => actOk(() => chatThreadsDelete({ ...opts, body: { id } })),
  restoreThread: (id: string) => actOk(() => chatThreadsRestore({ ...opts, body: { id } })),

  approvals: (status?: "pending" | "approved" | "denied") =>
    actOk(() => approvalsList({ ...opts, body: { ...(status ? { status } : {}), limit: 100 } })),
  decideApproval: (approval_id: string, decision: "approve" | "deny") =>
    actOk(() => approvalsDecide({ ...opts, body: { approval_id, decision } })),
};
