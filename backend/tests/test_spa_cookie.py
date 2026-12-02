"""Single-origin mode: the backend serves the built UI and hands out the token as a cookie."""

from collections.abc import Iterator
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from tests.conftest import LiveServer

from studiolo.api import create_app
from studiolo.api.security import COOKIE_NAME
from studiolo.kernel import ActionRegistry


@pytest.fixture
def dist(tmp_path: Path) -> Path:
    """A tiny stand-in for frontend/dist."""
    root = tmp_path / "dist"
    (root / "assets").mkdir(parents=True)
    (root / "index.html").write_text("<!doctype html><title>Studiolo</title>", encoding="utf-8")
    (root / "assets" / "app.js").write_text("console.log(1)", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("outside", encoding="utf-8")
    return root


@pytest.fixture
def spa(registry: ActionRegistry, dist: Path) -> Iterator[tuple[TestClient, str]]:
    """An unauthenticated client against an app that serves `dist`, plus the launch token."""
    app = create_app(registry=registry, static_dir=dist)
    with TestClient(app, base_url="http://localhost") as client:
        yield client, app.state.token


def _cookie(token: str) -> dict[str, str]:
    return {"Cookie": f"{COOKIE_NAME}={token}"}


def test_index_sets_an_httponly_strict_api_scoped_cookie(spa: tuple[TestClient, str]) -> None:
    client, token = spa
    for path in ("/", "/library/notes/42", "/index.html"):  # SPA routes fall back to the index
        res = client.get(path)
        assert res.status_code == 200 and "<title>Studiolo</title>" in res.text
        header = res.headers["set-cookie"]
        assert f"{COOKIE_NAME}={token}" in header
        assert "HttpOnly" in header and "Path=/api" in header
        assert "samesite=strict" in header.lower() and "Secure" not in header
        assert res.headers["cache-control"] == "no-store"
    asset = client.get("/assets/app.js")
    assert asset.text == "console.log(1)" and "set-cookie" not in asset.headers
    assert "immutable" in asset.headers["cache-control"]


def test_traversal_and_unknown_api_paths_are_not_served(spa: tuple[TestClient, str]) -> None:
    client, token = spa
    for probe in (
        "/%2e%2e/secret.txt",
        "/..%2fsecret.txt",
        "/..%5csecret.txt",
        "/assets/..%5c..%5csecret.txt",
    ):
        assert "outside" not in client.get(probe).text, probe
    unknown = client.get("/api/nope", headers=_cookie(token))
    assert unknown.status_code == 404 and unknown.json()["code"] == "not_found"
    client.cookies.clear()  # the index responses above stored the cookie in the test jar
    assert client.get("/api/nope").status_code == 401  # still behind the token


def test_cookie_authenticates_actions_with_a_proven_origin(spa: tuple[TestClient, str]) -> None:
    client, token = spa
    assert client.post("/api/actions/system.info", json={}).status_code == 401
    ok = client.post(
        "/api/actions/system.info",
        json={},
        headers={**_cookie(token), "Origin": "http://localhost:8000"},
    )
    assert ok.status_code == 200 and ok.json()["search_mode"] == "keyword"
    # A cookie request that changes state must say where it came from.
    no_origin = client.post("/api/actions/system.info", json={}, headers=_cookie(token))
    assert no_origin.status_code == 403 and no_origin.json()["code"] == "forbidden_origin"
    # A same-origin GET carries no Origin and is fine.
    assert client.get("/api/health", headers=_cookie(token)).status_code == 200


def test_cross_origin_requests_stay_forbidden_with_a_valid_cookie(
    spa: tuple[TestClient, str],
) -> None:
    client, token = spa
    for origin in ("http://evil.example", "http://localhost:9999", "null"):
        res = client.post(
            "/api/actions/system.info", json={}, headers={**_cookie(token), "Origin": origin}
        )
        assert res.status_code == 403 and res.json()["code"] == "forbidden_origin", origin
    wrong = client.post(
        "/api/actions/system.info", json={},
        headers={**_cookie("not-the-token"), "Origin": "http://localhost:8000"},
    )  # fmt: skip
    assert wrong.status_code == 401
    garbage = client.post(
        "/api/actions/system.info", json={},
        headers={"Cookie": "\x00;;=", "Origin": "http://localhost:8000"},
    )  # fmt: skip
    assert garbage.status_code == 401


def test_bearer_header_still_works_for_the_dev_proxy_path(spa: tuple[TestClient, str]) -> None:
    client, token = spa
    res = client.post(
        "/api/actions/system.info", json={}, headers={"Authorization": f"Bearer {token}"}
    )
    assert res.status_code == 200  # no Origin needed: a foreign page cannot send this header


def test_event_stream_opens_with_only_the_cookie(registry: ActionRegistry, dist: Path) -> None:
    server = LiveServer(registry, static_dir=dist)
    server.start()
    try:
        index = httpx.get(f"{server.base}/", timeout=10)
        assert index.status_code == 200
        token = index.cookies[COOKIE_NAME]  # what the browser would store
        with httpx.stream(
            "GET", f"{server.base}/api/events", headers=_cookie(token), timeout=10
        ) as res:
            assert res.status_code == 200
            assert res.headers["content-type"].startswith("text/event-stream")
            assert next(res.iter_lines()) == "retry: 2000"
        with httpx.stream(
            "GET", f"{server.base}/api/events",
            headers={**_cookie(token), "Origin": "http://evil.example"}, timeout=10,
        ) as blocked:  # fmt: skip
            assert blocked.status_code == 403
        assert httpx.get(f"{server.base}/api/events", timeout=10).status_code == 401
    finally:
        server.stop()


def test_missing_build_is_a_clear_404(registry: ActionRegistry, tmp_path: Path) -> None:
    app = create_app(registry=registry, static_dir=tmp_path / "nothing")
    with TestClient(app, base_url="http://localhost") as client:
        res = client.get("/")
    assert res.status_code == 404 and "pnpm build" in res.json()["detail"]


def test_csp_header_only_when_configured(registry: ActionRegistry, dist: Path) -> None:
    from studiolo.api.static import DESKTOP_CSP

    plain = create_app(registry=registry, static_dir=dist)
    guarded = create_app(registry=registry, static_dir=dist, content_security_policy=DESKTOP_CSP)
    with TestClient(plain, base_url="http://localhost") as client:
        assert "content-security-policy" not in client.get("/").headers
    with TestClient(guarded, base_url="http://localhost") as client:
        policy = client.get("/").headers["content-security-policy"]
        assert "script-src 'self'" in policy and "connect-src 'self'" in policy
        assert "object-src 'none'" in policy and "frame-ancestors 'none'" in policy
        assert "content-security-policy" not in client.get("/assets/app.js").headers
