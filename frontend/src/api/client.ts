// Thin seam over the generated client. Everything else imports from here, never from generated/.
import { type ApprovalRequired, getHealth, type Problem } from "./generated";

export type { HealthResponse } from "./generated";

/** Fetch /api/health; rejects with the transport or HTTP error so Query can surface it. */
export async function fetchHealth() {
  const { data } = await getHealth({ throwOnError: true });
  return data;
}

/** A failed action. `code` is the backend ErrorCode, or "network" / "unknown" for transport faults. */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

function isProblem(value: unknown): value is Problem {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Problem).code === "string" &&
    typeof (value as Problem).detail === "string"
  );
}

/** Normalise whatever the generated client threw into an ApiError. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (isProblem(error)) return new ApiError(error.code, error.detail, error.status);
  if (error instanceof TypeError) {
    return new ApiError("network", "Cannot reach the local Studiolo server.", 0);
  }
  if (typeof error === "string" && error) return new ApiError("unknown", error, 0);
  return new ApiError("unknown", "Something went wrong.", 0);
}

/** The result of an action: done, or held by the approval gate until the owner decides. */
export type ActionResult<T> =
  | { kind: "ok"; data: T }
  | { kind: "approval"; approvalId: string; action: string };

type Raw<T> = { data: T | ApprovalRequired };

function isApproval(value: unknown): value is ApprovalRequired {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as ApprovalRequired).status === "approval_required"
  );
}

/** Run a generated SDK call; throws ApiError, and surfaces a 202 as `kind: "approval"`. */
export async function act<T>(call: () => Promise<Raw<T>>): Promise<ActionResult<T>> {
  let result: Raw<T>;
  try {
    result = await call();
  } catch (error) {
    throw toApiError(error);
  }
  const { data } = result;
  if (isApproval(data)) {
    return { kind: "approval", approvalId: data.approval_id, action: data.action };
  }
  return { kind: "ok", data };
}

/** Like `act`, for actions the UI never expects to be gated: an approval becomes an error. */
export async function actOk<T>(call: () => Promise<Raw<T>>): Promise<T> {
  const result = await act(call);
  if (result.kind === "approval") {
    throw new ApiError("approval_required", `Waiting for your approval (${result.action}).`, 202);
  }
  return result.data;
}
