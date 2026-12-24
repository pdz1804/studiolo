// One typed function per backend action the UI uses. Types are re-exported from the generated client.
import { act, actOk, toApiError } from "./client";
import type {
  AgentSaveInput,
  Appearance,
  ApprovalDecideInput,
  AutomationSaveInput,
  BudgetSettings,
  CaptureSubmitInput,
  ChatFile,
  CollectionCreateInput,
  CollectionUpdateInput,
  FirstRunSetInput,
  ImportInput,
  ImportOutput,
  NoteCreateInput,
  NotesListInput,
  NoteUpdateInput,
  ProfileModelsInput,
  ProfileSaveInput,
  RecallGradeInput,
  ReviewAcceptInput,
  SkillSaveInput,
  TaskCreateInput,
  TaskMoveInput,
  TasksListInput,
  TaskUpdateInput,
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
  approvalsGet,
  approvalsList,
  automationsDelete,
  automationsList,
  automationsRestore,
  automationsRunNow,
  automationsRuns,
  automationsSave,
  automationsSetEnabled,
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
  captureSource,
  captureSubmit,
  chatFilesList,
  chatFilesRemove,
  chatThreadsCreate,
  chatThreadsDelete,
  chatThreadsGet,
  chatThreadsList,
  chatThreadsPurge,
  chatThreadsRename,
  chatThreadsRestore,
  chatThreadsUsage,
  libraryCollectionsCreate,
  libraryCollectionsDelete,
  libraryCollectionsList,
  libraryCollectionsRestore,
  libraryCollectionsUpdate,
  libraryImport,
  libraryNotesCreate,
  libraryNotesDelete,
  libraryNotesDuplicate,
  libraryNotesGet,
  libraryNotesList,
  libraryNotesRestore,
  libraryNotesRestoreVersion,
  libraryNotesUpdate,
  libraryRecallDue,
  libraryRecallGet,
  libraryRecallGrade,
  libraryReviewAccept,
  libraryReviewList,
  libraryReviewReject,
  libraryTagsList,
  libraryTrashList,
  libraryTrashPurge,
  libraryTrashRestore,
  libraryWeekGet,
  memoryAdd,
  memoryEdit,
  memoryForget,
  memoryForgetAll,
  memoryList,
  memorySearch,
  memorySettingsGet,
  memorySettingsSet,
  profilesDelete,
  profilesKeyClear,
  profilesKeySet,
  profilesList,
  profilesModelsList,
  profilesSave,
  profilesTest,
  runsGet,
  searchQuery,
  settingsAgentsGet,
  settingsAppearanceGet,
  settingsAppearanceSet,
  settingsBudgetAllow,
  settingsBudgetGet,
  settingsBudgetSet,
  settingsChatGet,
  settingsChatSet,
  settingsFirstRunGet,
  settingsFirstRunSet,
  settingsSearchGet,
  settingsSearchSet,
  settingsStorageBackup,
  settingsStorageGet,
  settingsUsageExport,
  settingsUsageGet,
  skillsDelete,
  skillsDuplicate,
  skillsList,
  skillsRestore,
  skillsSave,
  systemConnectInfo,
  systemInfo,
} from "./generated";

export type {
  AgentRecord,
  AgentsListOutput,
  Appearance,
  ApprovalPreview,
  ApprovalRecord,
  AutomationRecord,
  AutomationRun,
  AutomationsListOutput,
  BudgetStatus,
  CaptureSourceOutput,
  CaptureStatus,
  ChatFile,
  ChatMessage,
  ChatQuestion,
  ChatSettings,
  ChatSource,
  ChatUsage,
  ChecklistItem,
  CollectionRecord,
  CollectionsListOutput,
  Column,
  ConnectInfoOutput,
  DiffPiece,
  FieldChange,
  FirstRunSetInput,
  FirstRunState,
  GrantableAction,
  LinkedNote,
  LinkedTask,
  NoteDetail,
  NoteSummary,
  NotesListInput,
  Priority,
  ProfileSaveInput,
  ProfileTestOutput,
  ProfileView,
  QuestionAnswer,
  RecallDueOutput,
  RecallItem,
  RecallPreview,
  RecallState,
  ReviewAcceptInput,
  ReviewClaim,
  ReviewItem,
  RunDetail,
  SearchHit,
  SearchMeaningSettings,
  SkillRecord,
  SkillsListOutput,
  StorageBackupOutput,
  StorageUsageOutput,
  SystemInfoOutput,
  TagCount,
  TaskComment,
  TaskDetail,
  TaskHistoryEntry,
  TaskProposal,
  TaskSummary,
  TasksListOutput,
  ThreadDetail,
  ThreadRecord,
  ThreadsListOutput,
  TrashItem,
  UsageExportOutput,
  UsageModelSplit,
  UsageReport,
  UsageTotals,
  WeekCountGoal,
  WeekCountsOutput,
  WeekGoals,
  WeekRatioGoal,
  WeekStripDay,
} from "./generated";

export type UsagePeriod = "day" | "week" | "month" | "year";

export type UsageQuery =
  UsagePeriod | { period?: UsagePeriod; from?: string | null; to?: string | null };

function usageBody(query: UsageQuery | undefined) {
  return typeof query === "string" ? { period: query } : (query ?? {});
}

const opts = { throwOnError: true } as const;

export const api = {
  memoryFacts: (thread_id?: string) => actOk(() => memoryList({ ...opts, body: { thread_id } })),
  searchMemory: (query: string) => actOk(() => memorySearch({ ...opts, body: { query } })),
  addMemory: (text: string) => actOk(() => memoryAdd({ ...opts, body: { text } })),
  editMemory: (id: string, text: string) =>
    actOk(() => memoryEdit({ ...opts, body: { id, text } })),
  forgetMemory: (id: string) => actOk(() => memoryForget({ ...opts, body: { id } })),
  forgetAllMemory: () => actOk(() => memoryForgetAll({ ...opts, body: {} })),
  memorySetting: () => actOk(() => memorySettingsGet({ ...opts, body: {} })),
  setMemorySetting: (ask_before_remembering: boolean) =>
    actOk(() => memorySettingsSet({ ...opts, body: { ask_before_remembering } })),
  agentsTools: () => actOk(() => settingsAgentsGet({ ...opts, body: {} })),
  appearance: () => actOk(() => settingsAppearanceGet({ ...opts, body: {} })),
  setAppearance: (body: Required<Appearance>) =>
    actOk(() => settingsAppearanceSet({ ...opts, body })),
  chatSettings: () => actOk(() => settingsChatGet({ ...opts, body: {} })),
  setChatSettings: (show_thinking: boolean) =>
    actOk(() => settingsChatSet({ ...opts, body: { show_thinking } })),
  searchMeaning: () => actOk(() => settingsSearchGet({ ...opts, body: {} })),
  setSearchMeaning: (enabled: boolean) =>
    actOk(() => settingsSearchSet({ ...opts, body: { enabled } })),
  firstRun: () => actOk(() => settingsFirstRunGet({ ...opts, body: {} })),
  setFirstRun: (status: FirstRunSetInput["status"]) =>
    actOk(() => settingsFirstRunSet({ ...opts, body: { status } })),
  usageReport: (query: UsageQuery) =>
    actOk(() => settingsUsageGet({ ...opts, body: usageBody(query) })),
  exportUsage: (query?: UsageQuery) =>
    actOk(() => settingsUsageExport({ ...opts, body: usageBody(query) })),
  storageUsage: () => actOk(() => settingsStorageGet({ ...opts, body: {} })),
  backupStorage: () => actOk(() => settingsStorageBackup({ ...opts, body: {} })),
  budget: () => actOk(() => settingsBudgetGet({ ...opts, body: {} })),
  setBudget: (body: BudgetSettings) => actOk(() => settingsBudgetSet({ ...opts, body })),
  allowBudget: (allowed: boolean) =>
    actOk(() => settingsBudgetAllow({ ...opts, body: { allowed } })),
  connectInfo: () => actOk(() => systemConnectInfo({ ...opts, body: {} })),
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
  run: (id: string, fullStep?: number) =>
    actOk(() =>
      runsGet({
        ...opts,
        body: { id, ...(fullStep === undefined ? {} : { full_step: fullStep }) },
      }),
    ),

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
  /** One request with what it would change; lists leave that out. */
  approval: (id: string) => actOk(() => approvalsGet({ ...opts, body: { approval_id: id } })),
  decideApproval: (body: ApprovalDecideInput) => actOk(() => approvalsDecide({ ...opts, body })),

  captureSubmit: (body: CaptureSubmitInput) => actOk(() => captureSubmit({ ...opts, body })),
  captureGet: (snapshotId: string) =>
    actOk(() => captureGet({ ...opts, body: { snapshot_id: snapshotId } })),
  captureSource: (snapshotId: string) =>
    actOk(() => captureSource({ ...opts, body: { snapshot_id: snapshotId } })),

  profiles: () => actOk(() => profilesList({ ...opts, body: {} })),
  saveProfile: (body: ProfileSaveInput) => actOk(() => profilesSave({ ...opts, body })),
  deleteProfile: (name: string) => actOk(() => profilesDelete({ ...opts, body: { name } })),
  setKey: (provider: ProfileSaveInput["provider"], key: string) =>
    actOk(() => profilesKeySet({ ...opts, body: { provider, key } })),
  clearKey: (provider: ProfileSaveInput["provider"]) =>
    actOk(() => profilesKeyClear({ ...opts, body: { provider } })),
  providerModels: (body: ProfileModelsInput) => actOk(() => profilesModelsList({ ...opts, body })),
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
  threadUsage: (id: string) => actOk(() => chatThreadsUsage({ ...opts, body: { id } })),
  createThread: (agent_id: string, title?: string) =>
    actOk(() => chatThreadsCreate({ ...opts, body: { agent_id, ...(title ? { title } : {}) } })),
  renameThread: (id: string, title: string) =>
    actOk(() => chatThreadsRename({ ...opts, body: { id, title } })),
  deleteThread: (id: string) => actOk(() => chatThreadsDelete({ ...opts, body: { id } })),
  restoreThread: (id: string) => actOk(() => chatThreadsRestore({ ...opts, body: { id } })),
  purgeThread: (id: string) => actOk(() => chatThreadsPurge({ ...opts, body: { id } })),
  chatFiles: (thread_id: string) => actOk(() => chatFilesList({ ...opts, body: { thread_id } })),
  removeChatFile: (thread_id: string, id: string) =>
    actOk(() => chatFilesRemove({ ...opts, body: { thread_id, id } })),

  skills: () => actOk(() => skillsList({ ...opts, body: {} })),
  saveSkill: (body: SkillSaveInput) => actOk(() => skillsSave({ ...opts, body })),
  duplicateSkill: (id: string) => actOk(() => skillsDuplicate({ ...opts, body: { id } })),
  deleteSkill: (id: string) => actOk(() => skillsDelete({ ...opts, body: { id } })),
  restoreSkill: (id: string) => actOk(() => skillsRestore({ ...opts, body: { id } })),

  automations: () => actOk(() => automationsList({ ...opts, body: {} })),
  saveAutomation: (body: AutomationSaveInput) => actOk(() => automationsSave({ ...opts, body })),
  setAutomationEnabled: (id: string, enabled: boolean) =>
    actOk(() => automationsSetEnabled({ ...opts, body: { id, enabled } })),
  deleteAutomation: (id: string) => actOk(() => automationsDelete({ ...opts, body: { id } })),
  restoreAutomation: (id: string) => actOk(() => automationsRestore({ ...opts, body: { id } })),
  runAutomationNow: (id: string) => actOk(() => automationsRunNow({ ...opts, body: { id } })),
  automationRuns: (id: string) =>
    actOk(() => automationsRuns({ ...opts, body: { id, limit: 20 } })),

  importNotes: (body: ImportInput) => actOk(() => libraryImport({ ...opts, body })),

  recall: (noteId: string) => actOk(() => libraryRecallGet({ ...opts, body: { note_id: noteId } })),
  dueReviews: () => actOk(() => libraryRecallDue({ ...opts, body: { limit: 50 } })),
  gradeRecall: (body: RecallGradeInput) => actOk(() => libraryRecallGrade({ ...opts, body })),
  weekCounts: () => actOk(() => libraryWeekGet({ ...opts, body: {} })),

  approvals: (status?: "pending" | "approved" | "denied", action_prefix?: string) =>
    actOk(() => approvalsList({ ...opts, body: { status, action_prefix, limit: 100 } })),
};

/** Import one Markdown file with its folder-relative path; the bytes travel raw, not in JSON. */
export async function importMarkdownFile(path: string, file: File): Promise<ImportOutput> {
  const response = await fetch(`/api/library/import?path=${encodeURIComponent(path)}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: file,
  });
  let answer: unknown;
  try {
    answer = await response.json();
  } catch {
    throw toApiError(undefined);
  }
  if (!response.ok) throw toApiError(answer);
  return answer as ImportOutput;
}

// A chat file's bytes travel as they are, not inside an action, so these two are plain requests.
const chatFilesPath = (threadId: string) => `/api/chat/${encodeURIComponent(threadId)}/files`;

/** Where the browser downloads one of a chat's files from. */
export function chatFileUrl(threadId: string, fileId: string): string {
  return `${chatFilesPath(threadId)}/${encodeURIComponent(fileId)}`;
}

/**
 * Attach a file to a chat; throws ApiError with the reason it was not added.
 * XMLHttpRequest rather than `fetch`, which cannot say how much of the file has been sent.
 */
export function uploadChatFile(
  threadId: string,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<ChatFile> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `${chatFilesPath(threadId)}?name=${encodeURIComponent(file.name)}`);
    request.setRequestHeader("Content-Type", "application/octet-stream");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
    };
    request.onload = () => {
      let answer: unknown;
      try {
        answer = JSON.parse(request.responseText);
      } catch {
        reject(toApiError(undefined));
        return;
      }
      if (request.status >= 200 && request.status < 300) resolve(answer as ChatFile);
      else reject(toApiError(answer));
    };
    // A TypeError is how a lost connection is told apart from a refusal.
    request.onerror = () => reject(toApiError(new TypeError("upload failed")));
    request.send(file);
  });
}
