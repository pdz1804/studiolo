"""The background worker over HTTP, startup sweep, the new CLI commands, and tag reindexing."""

import json
import time
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from tests.lib_helpers import ARTICLE_HTML, call, draft_then_done
from typer.testing import CliRunner

from studiolo.agents import profiles
from studiolo.api import create_app
from studiolo.cli.main import app as cli_app
from studiolo.kernel import ActionRegistry, Kernel
from studiolo.modules.capture import snapshots
from studiolo.modules.capture.fetch import FetchedPage
from studiolo.modules.capture.pipeline import CapturePipeline, CaptureWorker
from studiolo.storage.reindex import reindex


class FixtureFetcher:
    """Serves the article for any URL; stands in for the network."""

    def fetch(self, url: str) -> FetchedPage:
        return FetchedPage(url, url, "text/html", ARTICLE_HTML.encode())


def _wait(predicate, timeout: float = 15.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(0.05)
    raise AssertionError("condition not met in time")


def test_submit_over_http_is_processed_by_the_background_worker(registry: ActionRegistry) -> None:
    app = create_app(registry=registry, fetcher=FixtureFetcher(), model_factory=draft_then_done)
    with TestClient(app, base_url="http://localhost") as client:
        client.headers["Authorization"] = f"Bearer {app.state.token}"
        queued = client.post("/api/actions/capture.submit", json={"url": "http://site.test/a"})
        assert queued.status_code == 200 and queued.json()["status"] == "queued"
        sid = queued.json()["snapshot_id"]

        def finished() -> dict[str, object] | None:
            body = client.post("/api/actions/capture.get", json={"snapshot_id": sid}).json()
            return body if body["draft_ids"] else None

        status = _wait(finished)
        assert status["status"] == "fetched" and status["untrusted"] is True
        assert status["run_id"] is not None  # linked as soon as the run started
        inbox = client.post("/api/actions/library.review.list", json={}).json()["items"]
        assert [i["id"] for i in inbox] == status["draft_ids"] and inbox[0]["tainted"] is True

        def run_done() -> dict[str, object] | None:
            body = client.post("/api/actions/runs.get", json={"id": status["run_id"]}).json()
            return body if body["status"] != "running" else None

        run = _wait(run_done)
        assert run["status"] == "succeeded" and run["steps"] == 4
        topics = {e.topic for e in app.state.kernel.bus.fetch_after(0)}
        assert {"capture.queued", "capture.fetched", "run.started", "run.step", "run.finished",
                "review.drafted"} <= topics  # fmt: skip


def test_startup_sweep_picks_up_captures_queued_while_the_server_was_down(
    kernel: Kernel,
) -> None:
    with kernel.uow() as uow:
        waiting = snapshots.create_queued(uow.session, "http://site.test/late")
    worker = CaptureWorker(kernel, CapturePipeline(kernel, FixtureFetcher(), draft_then_done))
    worker.start()
    try:
        status = _wait(
            lambda: (
                (s := call(kernel, "capture.get", {"snapshot_id": str(waiting)})).draft_ids and s
            )
        )
        assert status.status == "fetched"
    finally:
        worker.stop()


def test_cli_action_runs_any_cli_action_and_reports_errors(
    isolated_home: Path, kernel: Kernel
) -> None:
    kernel.close()
    runner = CliRunner()
    made = runner.invoke(cli_app, ["action", "library.collections.create", '{"name": "CLI"}'])
    assert made.exit_code == 0 and json.loads(made.output)["name"] == "CLI"
    listed = runner.invoke(cli_app, ["action", "library.collections.list"])
    assert [c["name"] for c in json.loads(listed.output)["collections"]] == ["CLI"]
    assert runner.invoke(cli_app, ["action", "library.draft", "{}"]).exit_code == 1  # agent-only
    assert runner.invoke(cli_app, ["action", "library.notes.list", "{oops"]).exit_code == 2


def test_cli_capture_rejects_a_bad_url_and_set_key_stores_in_the_keychain(
    isolated_home: Path, kernel: Kernel, monkeypatch: pytest.MonkeyPatch
) -> None:
    kernel.close()
    runner = CliRunner()
    bad = runner.invoke(cli_app, ["capture", "file:///etc/passwd"])
    assert bad.exit_code == 1 and "http and https" in bad.output
    saved: list[tuple[str, str]] = []
    monkeypatch.setattr(profiles.keyring, "set_password", lambda s, u, k: saved.append((u, k)))
    stored = runner.invoke(cli_app, ["set-key", "openai"], input="sk-secret\n")
    assert stored.exit_code == 0 and saved == [("openai-api-key", "sk-secret")]
    assert "sk-secret" not in stored.output
    assert runner.invoke(cli_app, ["set-key", "bogus"]).exit_code == 2


def test_reindex_restores_tags_and_source_props_from_frontmatter(kernel: Kernel) -> None:
    (kernel.vault.root / "ext.md").write_text(
        "---\ntags: [Alpha, '#beta']\nsource_url: http://x.test/p\nauthor: me\n---\n# Ext\n\nbody",
        encoding="utf-8",
    )
    with kernel.uow() as uow:
        reindex(kernel.vault, uow)
    tags = {t.tag: t.count for t in call(kernel, "library.tags.list").tags}
    assert tags == {"alpha": 1, "beta": 1}
    listed = call(kernel, "library.notes.list", {"tag": "alpha"}).notes
    assert listed[0].title == "Ext" and listed[0].source_url == "http://x.test/p"


def _poster(client: TestClient):
    def post(name: str, body: dict[str, object]) -> dict[str, Any]:
        return client.post(f"/api/actions/{name}", json=body).json()

    return post


def test_capture_without_a_profile_says_to_set_one_up_in_settings(
    registry: ActionRegistry, monkeypatch: pytest.MonkeyPatch
) -> None:
    for var in ("STUDIOLO_FAST_PROVIDER", "STUDIOLO_FAST_MODEL"):
        monkeypatch.delenv(var, raising=False)
    app = create_app(registry=registry, fetcher=FixtureFetcher())  # the real default factory
    with TestClient(app, base_url="http://localhost") as client:
        client.headers["Authorization"] = f"Bearer {app.state.token}"
        post = _poster(client)
        first = post("capture.submit", {"url": "http://site.test/a"})
        status = _wait(
            lambda: (
                (s := post("capture.get", {"snapshot_id": first["snapshot_id"]}))["run_id"] and s
            )
        )
        run = _wait(
            lambda: (r := post("runs.get", {"id": status["run_id"]}))["status"] != "running" and r
        )
        assert run["status"] == "failed" and "Settings" in str(run["error"])
        assert status["draft_ids"] == []


def test_the_distiller_asks_for_the_fast_profile(
    registry: ActionRegistry, monkeypatch: pytest.MonkeyPatch
) -> None:
    for var in ("STUDIOLO_FAST_PROVIDER", "STUDIOLO_FAST_MODEL"):
        monkeypatch.delenv(var, raising=False)
    asked: list[str] = []

    def resolver(name: str):
        asked.append(name)
        return draft_then_done()

    app = create_app(registry=registry, fetcher=FixtureFetcher(), model_resolver=resolver)
    with TestClient(app, base_url="http://localhost") as client:
        client.headers["Authorization"] = f"Bearer {app.state.token}"
        post = _poster(client)
        saved = post("profiles.save", {"name": "fast", "provider": "ollama", "model": "m"})
        assert saved.get("name") == "fast"
        queued = post("capture.submit", {"url": "http://site.test/b"})
        done = _wait(
            lambda: (
                (s := post("capture.get", {"snapshot_id": queued["snapshot_id"]}))["draft_ids"]
                and s
            )
        )
        assert len(done["draft_ids"]) == 1 and asked == ["fast"]
