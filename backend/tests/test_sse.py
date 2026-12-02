"""SSE stream: ids, headers, Last-Event-ID resume, live delivery and heartbeats (real server)."""

import json
import time
from collections.abc import Iterator

import httpx
import pytest
from tests.conftest import LiveServer


def _post(server: LiveServer, name: str, body: dict[str, object] | None = None) -> httpx.Response:
    res = httpx.post(
        f"{server.base}/api/actions/{name}", json=body or {}, headers=server.headers, timeout=10
    )
    assert res.status_code == 200, res.text
    return res


def _frames(
    server: LiveServer, last_event_id: str | None = None, since: str | None = "0"
) -> Iterator[dict[str, str]]:
    """Yield parsed SSE frames (including comment-only frames as {'comment': ...})."""
    headers = dict(server.headers)
    if last_event_id is not None:
        headers["Last-Event-ID"] = last_event_id
    params = {} if since is None else {"since": since}
    with httpx.stream(
        "GET", f"{server.base}/api/events", headers=headers, params=params, timeout=15
    ) as res:
        assert res.status_code == 200
        frame: dict[str, str] = {}
        for line in res.iter_lines():
            if line == "":
                if frame:
                    yield frame
                frame = {}
            elif line.startswith(":"):
                yield {"comment": line[1:].strip()}
            else:
                key, _, value = line.partition(": ")
                frame[key] = value


def _events(
    server: LiveServer, count: int, last_event_id: str | None = None, since: str | None = "0"
) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    for frame in _frames(server, last_event_id, since):
        if "id" in frame:
            out.append(frame)
        if len(out) == count:
            break
    return out


def test_stream_has_ids_headers_and_resumes_after_last_event_id(live_server: LiveServer) -> None:
    for _ in range(3):
        _post(live_server, "vault.reindex")

    with httpx.stream(
        "GET", f"{live_server.base}/api/events", headers=live_server.headers, timeout=15
    ) as res:
        assert res.headers["content-type"].startswith("text/event-stream")
        assert res.headers["cache-control"] == "no-cache"
        assert res.headers["x-accel-buffering"] == "no"
        assert "content-encoding" not in res.headers

    first = _events(live_server, 3)
    ids = [int(f["id"]) for f in first]
    assert ids == sorted(ids) and len(set(ids)) == 3
    assert all(f["event"] == "vault.reindexed" for f in first)
    assert json.loads(first[0]["data"])["id"] == ids[0]

    resumed = _events(live_server, 2, last_event_id=str(ids[0]))
    assert [int(f["id"]) for f in resumed] == ids[1:]


def test_new_events_are_delivered_live_without_reconnecting(live_server: LiveServer) -> None:
    _post(live_server, "vault.reindex")
    seen: list[int] = []
    started = time.monotonic()
    for frame in _frames(live_server):
        if "id" not in frame:
            continue
        seen.append(int(frame["id"]))
        if len(seen) == 1:
            _post(live_server, "test.write_note", {"path": "live.md", "title": "Live"})
        if len(seen) == 2:
            assert json.loads(frame["data"])["topic"] == "note.written"
            break
    assert seen[1] > seen[0] and time.monotonic() - started < 10


def test_heartbeat_comments_while_idle(
    live_server_fast_heartbeat: LiveServer,
) -> None:
    for frame in _frames(live_server_fast_heartbeat):
        if frame.get("comment") == "heartbeat":
            return
    pytest.fail("no heartbeat seen")


def test_invalid_last_event_id_is_a_problem(live_server: LiveServer) -> None:
    res = httpx.get(
        f"{live_server.base}/api/events",
        headers={**live_server.headers, "Last-Event-ID": "abc"},
        timeout=10,
    )
    assert res.status_code == 422 and res.json()["code"] == "invalid_input"


def test_a_fresh_connection_starts_at_the_newest_event(live_server: LiveServer) -> None:
    for _ in range(2):
        _post(live_server, "vault.reindex")  # history a new page must not replay
    newest = max(int(f["id"]) for f in _events(live_server, 2))
    posted = False
    for frame in _frames(live_server, since=None):
        if "retry" in frame and not posted:
            posted = True  # connected: now make exactly one new event
            _post(live_server, "vault.reindex")
        if "id" in frame:
            assert int(frame["id"]) == newest + 1  # nothing older was replayed
            break
    assert posted
