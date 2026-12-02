from fastapi.testclient import TestClient

from studiolo import __version__
from studiolo.api import create_app


def test_health_ok() -> None:
    client = TestClient(create_app(), base_url="http://localhost")
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "version": __version__}


def test_openapi_documents_health() -> None:
    schema = create_app().openapi()
    assert "/api/health" in schema["paths"]


def test_foreign_host_header_is_rejected() -> None:
    client = TestClient(create_app(), base_url="http://evil.example")
    assert client.get("/api/health").status_code == 400


def test_loopback_hosts_are_accepted() -> None:
    for host in ("127.0.0.1", "localhost"):
        client = TestClient(create_app(), base_url=f"http://{host}")
        assert client.get("/api/health").status_code == 200
