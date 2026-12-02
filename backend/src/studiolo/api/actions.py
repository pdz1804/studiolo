"""Mount every ui-surface action as its own typed route: `POST /api/actions/{name}`."""

import inspect
from typing import Annotated

from fastapi import APIRouter, FastAPI, Header, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from studiolo.api.problems import PROBLEM_MEDIA_TYPE
from studiolo.contracts.approvals import ApprovalRequired
from studiolo.contracts.errors import Problem
from studiolo.contracts.permissions import Surface
from studiolo.kernel import ActionRegistry, ActionSpec, CallerContext, Kernel, invoke

PROBLEM_RESPONSES: dict[int | str, dict[str, object]] = {
    401: {"model": Problem, "content": {PROBLEM_MEDIA_TYPE: {}}},
    403: {"model": Problem, "content": {PROBLEM_MEDIA_TYPE: {}}},
    409: {"model": Problem, "content": {PROBLEM_MEDIA_TYPE: {}}},
}
IDEMPOTENCY_HEADER = "Idempotency-Key"


def operation_id(name: str) -> str:
    """Turn `approvals.decide` into the client method name `approvalsDecide`."""
    head, *rest = name.split(".")
    return head + "".join(part.capitalize() for part in rest)


def _make_endpoint(spec: ActionSpec):
    """Build the route function; its signature carries the action's real input model."""

    def endpoint(
        payload: BaseModel,
        request: Request,
        response: Response,
        idempotency_key: str | None = None,
    ) -> BaseModel | JSONResponse:
        kernel: Kernel = request.app.state.kernel
        caller = CallerContext(surface=Surface.UI, actor="user", idempotency_key=idempotency_key)
        result = invoke(kernel, spec.name, payload, caller)
        if result.approval is not None:
            return JSONResponse(result.approval.model_dump(mode="json"), status_code=202)
        if result.replayed:
            response.headers["Idempotent-Replay"] = "true"
        assert result.output is not None
        return result.output

    params = [
        inspect.Parameter(
            "payload", inspect.Parameter.POSITIONAL_OR_KEYWORD, annotation=spec.input_model
        ),
        inspect.Parameter("request", inspect.Parameter.POSITIONAL_OR_KEYWORD, annotation=Request),
        inspect.Parameter("response", inspect.Parameter.POSITIONAL_OR_KEYWORD, annotation=Response),
    ]
    if spec.idempotent:
        params.append(
            inspect.Parameter(
                "idempotency_key",
                inspect.Parameter.POSITIONAL_OR_KEYWORD,
                default=None,
                annotation=Annotated[
                    str | None, Header(alias=IDEMPOTENCY_HEADER, min_length=1, max_length=200)
                ],
            )
        )
    endpoint.__signature__ = inspect.Signature(params)  # type: ignore[attr-defined]  # dynamic route signature
    endpoint.__doc__ = spec.description
    return endpoint


def mount_actions(app: FastAPI, registry: ActionRegistry) -> None:
    """Add one route per action exposed on the ui surface, so OpenAPI has real schemas."""
    router = APIRouter(prefix="/api/actions")
    for spec in registry.for_surface(Surface.UI):
        router.add_api_route(
            f"/{spec.name}",
            _make_endpoint(spec),
            methods=["POST"],
            operation_id=operation_id(spec.name),
            response_model=spec.output_model,
            tags=[spec.name.split(".")[0]],
            summary=spec.name,
            responses={**PROBLEM_RESPONSES, 202: {"model": ApprovalRequired}},
        )
    app.include_router(router)
