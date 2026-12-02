"""Small typed wrapper over DML execution (SQLAlchemy's `Result` hides `rowcount`/`lastrowid`)."""

from typing import Any, cast

from sqlalchemy import CursorResult, text
from sqlalchemy.orm import Session


def execute_dml(session: Session, sql: str, params: dict[str, object]) -> "CursorResult[Any]":
    """Run an INSERT/UPDATE/DELETE and return the cursor result with its counters."""
    return cast("CursorResult[Any]", session.execute(text(sql), params))
