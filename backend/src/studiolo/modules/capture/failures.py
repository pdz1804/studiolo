"""Why a capture failed: the step, a stable machine code and a reason the owner can read.

Raw detail (stack traces, hosts, IP addresses, provider messages) goes to the server log only;
what is stored and shown is one of the reasons below. Fetch and extract code raises
`CaptureFailureError` with a code from this table. Anything else is classified by its error code,
so a plain `AppError` or an unexpected exception still lands in a sensible bucket.
"""

from dataclasses import dataclass

from studiolo.contracts.capture import CaptureStep
from studiolo.contracts.errors import AppError, ErrorCode

# code -> (step, reason). `{status}` is filled for http_error.
_CATALOG: dict[str, tuple[CaptureStep, str]] = {
    "blocked_address": (
        "fetch",
        "That address is on your own network, so Studiolo won't fetch it.",
    ),
    "bad_url": ("fetch", "That link is not a web address Studiolo can fetch."),
    "dns_failed": ("fetch", "The site's address could not be found."),
    "connection_refused": ("fetch", "The site refused the connection."),
    "timeout": ("fetch", "The site took too long to answer."),
    "tls_failed": ("fetch", "The site's secure connection could not be set up."),
    "download_failed": ("fetch", "The download was interrupted before the page arrived."),
    "http_error": ("fetch", "The site answered with an error ({status}) instead of the page."),
    "bad_redirect": ("fetch", "The site sent a redirect Studiolo could not follow."),
    "too_many_redirects": ("fetch", "The site redirected too many times."),
    "too_large": ("fetch", "The page is too large to capture."),
    "unsupported_type": ("fetch", "That link is not a web page or a plain text file."),
    "unsupported_encoding": ("fetch", "The site sent the page in a form Studiolo can't read."),
    "fetch_failed": ("fetch", "Studiolo could not download that page."),
    "fetch_internal": ("fetch", "Something went wrong inside Studiolo while fetching the page."),
    "no_readable_text": ("extract", "The page had no readable text."),
    "document_encrypted": (
        "extract",
        "That PDF is protected by a password. Remove the password, then retry.",
    ),
    "document_unreadable": ("extract", "That file is damaged or could not be read."),
    "document_too_slow": ("extract", "Reading that file took too long."),
    "document_too_large": ("extract", "That file is too large or complex to read."),
    "extract_internal": (
        "extract",
        "Something went wrong inside Studiolo while reading the page.",
    ),
    "model_unavailable": (
        "waiting_for_model",
        "No drafting model is set up. Add one in Settings, then retry.",
    ),
    "distiller_off": (
        "distill",
        "The Distiller is turned off in Agents, so no note was drafted. Turn it on, then retry.",
    ),
    "model_error": ("distill", "The drafting model returned an error."),
    "model_misbehaved": ("distill", "The drafting model gave an answer Studiolo could not use."),
    "budget_exceeded": ("distill", "The model stopped after its step budget."),
    "no_draft": ("distill", "The model finished without proposing a draft."),
    "distill_internal": (
        "distill",
        "Something went wrong inside Studiolo while drafting the note.",
    ),
}


class CaptureFailureError(AppError):
    """A capture error with a stable `failure_code` from the catalog above."""

    def __init__(
        self, code: ErrorCode, message: str, failure_code: str, *, status: int | None = None
    ) -> None:
        """`message` stays technical (logs, tests); the owner sees the catalog reason."""
        if failure_code not in _CATALOG:
            raise ValueError(f"unknown failure code {failure_code!r}")
        super().__init__(code, message)
        self.failure_code = failure_code
        self.http_status = status


@dataclass(frozen=True)
class Failure:
    """What is stored on a failed capture."""

    step: CaptureStep
    code: str
    reason: str


def failure(code: str, *, status: int | None = None) -> Failure:
    """Build a failure from its catalog code."""
    step, template = _CATALOG[code]
    return Failure(step, code, template.format(status=status if status is not None else "error"))


def from_fetch_error(exc: AppError, step: CaptureStep = "fetch") -> Failure:
    """Classify an error raised while fetching or extracting."""
    if isinstance(exc, CaptureFailureError):
        return failure(exc.failure_code, status=exc.http_status)
    if exc.code is ErrorCode.FETCH_FAILED:
        return failure("fetch_failed")
    if exc.code is ErrorCode.CAPTURE_REJECTED and step == "fetch":
        return failure("bad_url")
    return failure("extract_internal" if step == "extract" else "fetch_internal")


def internal(step: CaptureStep) -> Failure:
    """Build the failure for an unexpected exception at `step`."""
    codes = {"fetch": "fetch_internal", "extract": "extract_internal"}
    return failure(codes.get(step, "distill_internal"))


# Prefixes the Distiller puts on `DistillOutcome.error`. A test pins each one to the real
# distiller, so a wording change there fails loudly instead of silently becoming "model_error".
DISTILL_BUDGET_PREFIX = "step budget exceeded"
DISTILL_MISBEHAVED_PREFIX = "the model misbehaved"
DISTILL_NO_DRAFT = "the model finished without saving a draft"


def from_distill_error(error: str | None) -> Failure:
    """Classify the error text of a failed Distill run."""
    text = error or ""
    if text.startswith(DISTILL_BUDGET_PREFIX):
        return failure("budget_exceeded")
    if text.startswith(DISTILL_MISBEHAVED_PREFIX):
        return failure("model_misbehaved")
    if text.startswith(DISTILL_NO_DRAFT):
        return failure("no_draft")
    return failure("model_error")
