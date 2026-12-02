"""SQLite engine factory: WAL, foreign keys, busy timeout, optional sqlite-vec."""

import importlib
import sqlite3
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from sqlalchemy import Connection, Engine, create_engine, event

# Execution option marking a connection whose transaction must take the write lock up front.
WRITE_OPTION = "studiolo_write"


@dataclass
class VectorStatus:
    """Whether vector search can run on this machine, and why not if it cannot."""

    available: bool
    detail: str


def _load_vec(dbapi_conn: sqlite3.Connection) -> VectorStatus:
    """Try to load the sqlite-vec extension; never raises."""
    try:
        # importlib keeps pyright strict green whether or not the optional extra is installed.
        sqlite_vec: Any = importlib.import_module("sqlite_vec")
    except ImportError:
        return VectorStatus(False, "vector search unavailable: sqlite-vec is not installed")
    try:
        dbapi_conn.enable_load_extension(True)
        sqlite_vec.load(dbapi_conn)
        dbapi_conn.enable_load_extension(False)
    except (AttributeError, sqlite3.Error, OSError) as exc:
        return VectorStatus(False, f"vector search unavailable: cannot load sqlite-vec ({exc})")
    return VectorStatus(True, "sqlite-vec loaded")


class Database:
    """An engine plus the facts learned while opening it."""

    def __init__(self, path: Path) -> None:
        """Open (and create) the SQLite file at `path`."""
        self.path = path
        self.vector = VectorStatus(False, "vector search unavailable: not probed")
        # check_same_thread=False: sync routes run in a threadpool; SSE polls from another thread.
        self.engine: Engine = create_engine(
            f"sqlite:///{path}", connect_args={"check_same_thread": False}
        )
        event.listen(self.engine, "connect", self._on_connect)
        event.listen(self.engine, "begin", self._on_begin)

    def _on_connect(self, dbapi_conn: Any, _record: object) -> None:  # DBAPI type is untyped
        # pysqlite must not open transactions implicitly: `_on_begin` decides how each one starts.
        dbapi_conn.isolation_level = None
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA busy_timeout=5000")
        cursor.execute("PRAGMA synchronous=NORMAL")
        cursor.close()
        self.vector = _load_vec(dbapi_conn)

    @staticmethod
    def _on_begin(conn: Connection) -> None:
        """Start write units of work with BEGIN IMMEDIATE so every check runs under the lock."""
        immediate = conn.get_execution_options().get(WRITE_OPTION, False)
        conn.exec_driver_sql("BEGIN IMMEDIATE" if immediate else "BEGIN")

    def dispose(self) -> None:
        """Close pooled connections (needed on Windows before deleting the file)."""
        self.engine.dispose()
