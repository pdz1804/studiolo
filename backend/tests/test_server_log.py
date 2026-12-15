"""The browser-test log keeps real errors and shortens the ones a test caused."""

import io
import logging
from pathlib import Path

from tests.server_log import ServerLog


def log_to(errors: Path, name: str = "server") -> tuple[logging.Logger, io.StringIO]:
    logger, printed = logging.Logger(name), io.StringIO()
    handler = ServerLog(errors, ("scripted provider outage",))
    handler.setStream(printed)
    logger.addHandler(handler)
    return logger, printed


def raise_and_log(logger: logging.Logger, message: str) -> None:
    try:
        raise RuntimeError(message)
    except RuntimeError:
        logger.exception("run 1 failed")


def test_a_real_error_is_kept_with_its_traceback(tmp_path: Path) -> None:
    errors = tmp_path / "errors.log"
    logger, _ = log_to(errors)
    raise_and_log(logger, "the file is busy")
    kept = errors.read_text(encoding="utf-8")
    assert "Traceback" in kept and "the file is busy" in kept


def reset(code: int = 10054) -> ConnectionResetError:
    return ConnectionResetError(
        code, "An existing connection was forcibly closed by the remote host"
    )


def log_failure(logger: logging.Logger, error: Exception) -> None:
    try:
        raise error
    except Exception:
        logger.exception("failed")


def test_an_error_a_test_caused_is_one_line_and_not_kept(tmp_path: Path) -> None:
    errors = tmp_path / "errors.log"
    logger, printed = log_to(errors)
    raise_and_log(logger, "scripted provider outage")
    assert printed.getvalue().startswith("expected") and printed.getvalue().count("\n") == 1
    assert not errors.exists()


def test_a_warning_does_not_fail_the_run(tmp_path: Path) -> None:
    errors = tmp_path / "errors.log"
    log_to(errors)[0].warning("slow")
    assert not errors.exists()


def test_a_browser_leaving_mid_request_is_not_an_error(tmp_path: Path) -> None:
    errors = tmp_path / "errors.log"
    logger, printed = log_to(errors, "asyncio")
    log_failure(logger, reset())
    assert printed.getvalue().startswith("expected")
    assert not errors.exists()


def test_the_same_reset_from_a_provider_connection_is_still_an_error(tmp_path: Path) -> None:
    errors = tmp_path / "errors.log"
    logger, _ = log_to(errors, "httpx")
    log_failure(logger, reset())
    assert errors.exists()


def test_another_asyncio_error_is_still_an_error(tmp_path: Path) -> None:
    errors = tmp_path / "errors.log"
    logger, _ = log_to(errors, "asyncio")
    log_failure(logger, RuntimeError("the database socket was reset [WinError 10054]"))
    assert errors.exists()
