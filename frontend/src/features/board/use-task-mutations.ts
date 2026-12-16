import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type TasksListOutput } from "../../api/actions";
import { toApiError } from "../../api/client";
import { useToast } from "../../ui/toast";
import { spell } from "../approvals/visible-text";
import { applyMove, type MovePlan } from "./board-logic";
import { focusAfterRemoval, neighbourTaskId } from "./focus";
import { boardKeys, refreshBoard } from "./queries";

/**
 * Move a card. The board shows the new place at once and the server then confirms it; if the
 * server refuses (the card or its neighbour changed, or was deleted) the old board comes back and
 * the real state is fetched.
 */
export function useMoveTask() {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (plan: MovePlan) =>
      api.moveTask({ id: plan.id, column: plan.column, before_id: plan.beforeId }),
    onMutate: async (plan) => {
      await client.cancelQueries({ queryKey: boardKeys.tasks });
      const previous = client.getQueryData<TasksListOutput>(boardKeys.tasks);
      if (previous) {
        client.setQueryData<TasksListOutput>(boardKeys.tasks, {
          ...previous,
          tasks: applyMove(previous.tasks, plan.id, plan.column, plan.beforeId),
        });
      }
      return { previous };
    },
    onError: (error, _plan, context) => {
      if (context?.previous) client.setQueryData(boardKeys.tasks, context.previous);
      const problem = toApiError(error);
      toast(
        problem.code === "conflict" || problem.code === "not_found"
          ? "That card changed while you moved it. The board is up to date again."
          : problem.message,
      );
    },
    onSettled: () => refreshBoard(client),
  });
}

type TaskRef = { id: string; ref: string };

/** Delete to Trash, with an Undo toast (also Ctrl+Z). Undo restores and never navigates. */
export function useDeleteTask() {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (task: TaskRef) => api.deleteTask(task.id),
    // Remember who sits next to the card before it goes, so focus has somewhere to land.
    onMutate: (task) => ({ neighbour: neighbourTaskId(task.id) }),
    onSuccess: async (_out, task, context) => {
      await refreshBoard(client);
      focusAfterRemoval(context?.neighbour, task.id);
      toast(`${task.ref} moved to Trash. Undo with Ctrl+Z or from Trash.`, {
        undo: () => {
          api
            .restoreTask(task.id)
            .then(() => refreshBoard(client))
            .then(() => toast(`Restored ${task.ref}`))
            .catch((e) => toast(toApiError(e).message));
        },
      });
    },
    onError: (e) => toast(toApiError(e).message),
  });
}

/** Duplicate a task; the copy sits right after the original. */
export function useDuplicateTask(onCopied: (id: string) => void) {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (task: TaskRef) => api.duplicateTask(task.id),
    onSuccess: async (copy, task) => {
      await refreshBoard(client);
      toast(`${task.ref} duplicated as ${copy.ref}`);
      onCopied(copy.id);
    },
    onError: (e) => toast(toApiError(e).message),
  });
}

/** Approve or reject an agent's proposal. Approving runs the held action once. */
export function useDecideProposal() {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (input: { approvalId: string; decision: "approve" | "deny"; summary: string }) =>
      api.decideApproval({ approval_id: input.approvalId, decision: input.decision }),
    onSuccess: async (_out, input) => {
      await refreshBoard(client);
      toast(
        input.decision === "approve"
          ? `Approved: ${spell(input.summary)}`
          : `Rejected: ${spell(input.summary)}`,
      );
    },
    onError: async (e) => {
      await refreshBoard(client);
      const problem = toApiError(e);
      toast(
        problem.code === "not_found"
          ? "That task is gone, so the proposal cannot run. Reject it to clear it."
          : problem.message,
      );
    },
  });
}
