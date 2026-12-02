"""Exception handlers: every failure leaves the API as an `application/problem+json` document."""

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from studiolo.contracts.errors import AppError, ErrorCode, Problem

PROBLEM_MEDIA_TYPE = "application/problem+json"
log = logging.getLogger(__name__)


def problem_response(problem: Problem) -> JSONResponse:
    """Render a problem document as an HTTP response."""
    return JSONResponse(
        problem.model_dump(mode="json"), status_code=problem.status, media_type=PROBLEM_MEDIA_TYPE
    )


def install_problem_handlers(app: FastAPI) -> None:
    """Route AppError, validation errors, HTTP errors and crashes to problem responses."""

    @app.exception_handler(AppError)
    async def _app_error(_: Request, exc: AppError) -> JSONResponse:
        return problem_response(exc.to_problem())

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError) -> JSONResponse:
        detail = "; ".join(
            f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in exc.errors()
        )
        return problem_response(AppError(ErrorCode.INVALID_INPUT, detail).to_problem())

    @app.exception_handler(StarletteHTTPException)
    async def _http(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = ErrorCode.NOT_FOUND if exc.status_code == 404 else ErrorCode.INVALID_INPUT
        problem = Problem(
            type=f"urn:studiolo:error:{code.value}",
            title=code.value.replace("_", " ").capitalize(),
            status=exc.status_code,
            detail=str(exc.detail),
            code=code,
        )
        return problem_response(problem)

    @app.exception_handler(Exception)
    async def _crash(_: Request, exc: Exception) -> JSONResponse:
        log.exception("unhandled error", exc_info=exc)
        # Never leak tracebacks or internals to the client.
        return problem_response(AppError(ErrorCode.INTERNAL, "internal error").to_problem())
