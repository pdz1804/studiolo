import type { ApprovalPreview, ApprovalRecord } from "../../api/actions";
import { isUnpinpointed } from "./change-view";

export type BatchCheck = {
  canSelect: boolean;
  reason: string | null;
};

/** Whether a waiting request may join a batch decision, and why not when it may not. */
export function batchCheck(
  record: ApprovalRecord | undefined,
  failed: boolean,
  preview: ApprovalPreview | null | undefined,
): BatchCheck {
  if (failed) {
    return {
      canSelect: false,
      reason: "Could not check this request, so decide it on its own card.",
    };
  }
  if (!record) {
    return { canSelect: false, reason: "Checking whether this request can join a batch." };
  }
  if (record.status !== "pending") {
    return { canSelect: false, reason: "This request was already decided." };
  }
  if (preview?.stale || preview?.can_apply === false) {
    return { canSelect: false, reason: "Out of date: decide it on its own card." };
  }
  if (isUnpinpointed(preview ?? null)) {
    return {
      canSelect: false,
      reason: "The exact change could not be found: decide it on its own card.",
    };
  }
  return { canSelect: true, reason: null };
}
