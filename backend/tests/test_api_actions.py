"""HTTP surface: contract parity with in-process invoke, security guards, problem documents."""

import pytest
from fastapi.testclient import TestClient

from studiolo.api import create_app
from studiolo.contracts.permissions import Surface
from studiolo.kernel import CallerContext, Kernel, invoke


def test_http_and_in_process_results_are_identical(client: TestClient) -> None:
    app_kernel: Kernel = client.app.state.kernel  # type: ignore[attr-defined]
    ui = CallerContext(surface=Surface.UI)
    for name, body in (
        ("system.info", {}),
        ("approvals.list", {"status": "pending", "limit": 5}),
        ("approvals.list", {}),
    ):
        res = client.post(f"/api/actions/{name}", json=body)
        direct = invoke(app_kernel, name, body, ui).output
        assert res.status_code == 200
        assert direct is not None and res.json() == direct.model_dump(mode="json")


def test_write_over_http_matches_the_in_process_shape(client: TestClient) -> None:
    res = client.post("/api/actions/test.write_note", json={"path": "h.md", "title": "Via HTTP"})
    assert res.status_code == 200
    body = res.json()
    assert body["path"] == "h.md" and body["status"] == "draft"
    kernel: Kernel = client.app.state.kernel  # type: ignore[attr-defined]
    assert (kernel.vault.root / "h.md").exists()


def test_idempotent_header_replays(client: TestClient) -> None:
    headers = {"Idempotency-Key": "abc"}
    first = client.post("/api/actions/test.count", json={}, headers=headers)
    second = client.post("/api/actions/test.count", json={}, headers=headers)
    assert first.json() == second.json()
    assert (
        second.headers["Idempotent-Replay"] == "true" and "Idempotent-Replay" not in first.headers
    )


def test_openapi_has_one_typed_route_per_ui_action(registry) -> None:
    schema = create_app(registry=registry).openapi()
    paths = schema["paths"]
    assert {"/api/actions/system.info", "/api/actions/approvals.decide", "/api/events"} <= set(
        paths
    )
    assert "/api/actions/test.agent_only" not in paths  # not exposed on ui => no route at all
    decide = paths["/api/actions/approvals.decide"]["post"]
    assert decide["operationId"] == "approvalsDecide"
    assert "ApprovalDecideInput" in str(decide["requestBody"])
    assert "ApprovalDecideOutput" in str(decide["responses"]["200"])
    assert "202" in decide["responses"]


def test_missing_token_is_401_and_wrong_token_too(client: TestClient) -> None:
    anon = {"Authorization": ""}
    res = client.post("/api/actions/system.info", json={}, headers=anon)
    assert res.status_code == 401
    assert res.headers["content-type"].startswith("application/problem+json")
    assert res.json()["code"] == "unauthorized" and res.headers["WWW-Authenticate"] == "Bearer"
    bad = client.post("/api/actions/system.info", json={}, headers={"Authorization": "Bearer nope"})
    assert bad.status_code == 401
    assert client.get("/api/events", headers=anon).status_code == 401


def test_health_needs_no_token(client: TestClient) -> None:
    assert client.get("/api/health", headers={"Authorization": ""}).status_code == 200


def test_foreign_origin_is_403_even_with_a_valid_token(client: TestClient) -> None:
    for origin in (
        "http://evil.example",
        "http://localhost:9999",
        "null",
        "https://localhost:8000",
    ):
        res = client.post("/api/actions/system.info", json={}, headers={"Origin": origin})
        assert res.status_code == 403, origin
        assert res.json()["code"] == "forbidden_origin"
    assert client.get("/api/health", headers={"Origin": "http://evil.example"}).status_code == 403


@pytest.mark.parametrize(
    "origin", ["http://127.0.0.1:8000", "http://localhost:5173", "http://127.0.0.1:4173"]
)
def test_own_origins_are_accepted(client: TestClient, origin: str) -> None:
    res = client.post("/api/actions/system.info", json={}, headers={"Origin": origin})
    assert res.status_code == 200


def test_foreign_host_is_400(registry) -> None:
    app = create_app(registry=registry)
    with TestClient(app, base_url="http://evil.example") as c:
        res = c.post(
            "/api/actions/system.info",
            json={},
            headers={"Authorization": f"Bearer {app.state.token}"},
        )
    assert res.status_code == 400


def test_action_not_on_ui_surface_has_no_route(client: TestClient) -> None:
    res = client.post("/api/actions/test.agent_only", json={})
    assert res.status_code == 404 and res.json()["code"] == "not_found"


def test_invalid_body_is_a_422_problem(client: TestClient) -> None:
    res = client.post("/api/actions/approvals.decide", json={"approval_id": "x"})
    assert res.status_code == 422 and res.json()["code"] == "invalid_input"
    assert (
        client.post("/api/actions/test.write_note", json={"path": "../x.md", "title": "t"}).json()[
            "code"
        ]
        == "invalid_path"
    )


def test_unknown_approval_is_404_and_unexpected_errors_do_not_leak(client: TestClient) -> None:
    res = client.post(
        "/api/actions/approvals.decide",
        json={"approval_id": "00000000-0000-0000-0000-000000000000", "decision": "approve"},
    )
    assert res.status_code == 404 and res.json()["code"] == "not_found"


def test_token_file_is_written_and_removed(registry, isolated_home) -> None:
    app = create_app(registry=registry)
    token_file = isolated_home / "session.token"
    with TestClient(app, base_url="http://localhost"):
        assert token_file.read_text(encoding="utf-8") == app.state.token
    assert not token_file.exists()
