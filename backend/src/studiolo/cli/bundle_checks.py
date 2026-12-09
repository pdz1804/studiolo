"""Checks that the files Studiolo reads at run time, not just its code, are installed.

A frozen desktop build bundles code by following imports, but data files (system agents and
skills, library config files, time-zone data) are only there if the build lists them. A missing
one does not fail at start; it fails later inside a feature, so `studiolo doctor` probes each one.
"""

from zoneinfo import ZoneInfo

import tzlocal

from studiolo.agents.skills import system_skills
from studiolo.agents.specs import system_agents
from studiolo.contracts.errors import AppError
from studiolo.modules.capture.extract import extract_readable
from studiolo.modules.capture.fetch import FetchedPage
from studiolo.storage.doctor import Check

# Chat opens with this agent; the capture pipeline distils with the second one.
REQUIRED_AGENTS = ("librarian", "distiller")
SAMPLE_PAGE = (
    b"<html><head><title>Write-ahead logging</title></head><body><article>"
    b"<h1>Write-ahead logging</h1><p>Readers do not block writers and a writer does not block "
    b"readers, so reading and writing can proceed at the same time.</p></article></body></html>"
)


def run_bundle_checks() -> list[Check]:
    """Probe system agents, system skills, the page reader and time-zone data."""
    return [_agents(), _skills(), _page_reader(), _time_zones()]


def _agents() -> Check:
    found = {record.id for record in system_agents()}
    missing = [name for name in REQUIRED_AGENTS if name not in found]
    if missing:
        return Check("system agents", "fail", f"missing {', '.join(missing)}: reinstall Studiolo")
    return Check("system agents", "ok", f"{len(found)} installed")


def _skills() -> Check:
    count = len(system_skills())
    if count == 0:
        return Check("system skills", "fail", "none installed: reinstall Studiolo")
    return Check("system skills", "ok", f"{count} installed")


def _page_reader() -> Check:
    page = FetchedPage("https://example.org/", "https://example.org/", "text/html", SAMPLE_PAGE)
    try:
        extracted = extract_readable(page)
    except AppError as exc:
        return Check("page reader", "fail", exc.message)
    except Exception as exc:  # a broken install fails in many ways; report any of them
        return Check("page reader", "fail", f"{type(exc).__name__}: {exc}")
    return Check("page reader", "ok", f"read a sample page ({len(extracted.text)} characters)")


def _time_zones() -> Check:
    try:
        ZoneInfo("Asia/Ho_Chi_Minh")
        local = tzlocal.get_localzone_name()
    except Exception as exc:  # missing tzdata surfaces as several error types
        return Check("time zones", "fail", f"{type(exc).__name__}: {exc}")
    return Check("time zones", "ok", f"local zone {local}")
