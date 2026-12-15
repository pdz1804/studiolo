"""The browser-test log keeps real errors and shortens the ones a test caused."""

import io
import logging
from pathlib import Path

from tests.server_log import BROWSER_LEFT, ServerLog


def log_to(errors: Path) -> tuple[logging.Logger, io.StringIO]:
    logger, printed = logging.Logger("server"), io.StringIO()
    handler = ServerLog(errors, ("scripted provider outage", BROWSER_LEFT))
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


def test_a_browser_leaving_mid_request_is_not_an_error_but_other_resets_are_kept(
    tmp_path: Path,
) -> None:
    errors = tmp_path / "errors.log"
    logger, printed = log_to(errors)
    raise_and_log(logger, f"ConnectionResetError: {BROWSER_LEFT} the remote host closed it")
    assert printed.getvalue().startswith("expected")
    assert not errors.exists()
    raise_and_log(logger, "ConnectionResetError: the database socket was reset")
    assert errors.exists()
