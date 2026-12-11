"""Checks that the files Studiolo reads at run time, not just its code, are installed.

A frozen desktop build bundles code by following imports, but data files (system agents and
skills, library config files, time-zone data) are only there if the build lists them. A missing
one does not fail at start; it fails later inside a feature, so `studiolo doctor` probes each one.
"""

import importlib
from zoneinfo import ZoneInfo

import tzlocal

from studiolo.agents.skills import system_skills
from studiolo.agents.specs import system_agents
from studiolo.agents.tool_guides import load_guides
from studiolo.agents.tool_index import load_index, stale_entries
from studiolo.agents.tool_picker import pick
from studiolo.contracts.errors import AppError
from studiolo.modules.capture.extract import extract_readable
from studiolo.modules.capture.fetch import FetchedPage
from studiolo.storage.doctor import Check
from studiolo.storage.local_model import LocalEmbedder, model_dir
from studiolo.storage.paths import StudioloHome

# Chat opens with this agent; the capture pipeline distils with the second one.
REQUIRED_AGENTS = ("studiolo", "distiller")
SAMPLE_PAGE = (
    b"<html><head><title>Write-ahead logging</title></head><body><article>"
    b"<h1>Write-ahead logging</h1><p>Readers do not block writers and a writer does not block "
    b"readers, so reading and writing can proceed at the same time.</p></article></body></html>"
)


def run_bundle_checks(home: StudioloHome) -> list[Check]:
    """Probe system agents, skills, the tool finder, the page reader and time-zone data."""
    return [_agents(), _skills(), _tool_finder(home), _page_reader(), _time_zones()]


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


def _tool_finder(home: StudioloHome) -> Check:
    name = "tool finder"
    try:
        for module in ("onnxruntime", "tokenizers"):
            importlib.import_module(module)
        index, guides = load_index(), load_guides()
        local = LocalEmbedder(model_dir(home))
        if stale := stale_entries(index, guides, local.model_id):
            return Check(name, "fail", f"the index does not match: {', '.join(stale)}")
        if not local.ready():
            return Check(name, "warn", "its model is not downloaded yet; chat shows every tool")
        picks = pick(local, index, ["what should I revise today"], index.vectors, {})
        local.unload()
        if "library.recall.due" not in picks.tools:
            return Check(name, "fail", "it did not find the review tool for a sample question")
    except Exception as exc:  # a broken install fails in many ways; report any of them
        return Check(name, "fail", f"{type(exc).__name__}: {exc}")
    return Check(name, "ok", f"{len(index.vectors)} tools and skills, sample question answered")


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
