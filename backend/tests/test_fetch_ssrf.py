"""The fetcher must refuse private targets, odd schemes and oversized bodies, hop by hop."""

import httpx
import pytest

from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.modules.capture import fetch
from studiolo.modules.capture.extract import extract_readable
from studiolo.modules.capture.fetch import FetchedPage, HttpFetcher, is_blocked_address

PUBLIC_IP = "93.184.216.34"
HTML = (
    b"<html><body><article><p>"
    + b"A readable sentence about learning. " * 5
    + b"</p></article></body></html>"
)


def _resolver(mapping: dict[str, list[str]]):
    def resolve(host: str, _port: int) -> list[str]:
        if host not in mapping:
            raise AppError(ErrorCode.FETCH_FAILED, f"cannot resolve {host}")
        return mapping[host]

    return resolve


def _fetcher(handler, mapping: dict[str, list[str]] | None = None) -> HttpFetcher:
    return HttpFetcher(
        resolver=_resolver(mapping or {"site.test": [PUBLIC_IP]}),
        transport=httpx.MockTransport(handler),
    )


def _ok(_request: httpx.Request) -> httpx.Response:
    return httpx.Response(200, content=HTML, headers={"content-type": "text/html; charset=utf-8"})


@pytest.mark.parametrize(
    "address",
    ["127.0.0.1", "10.1.2.3", "172.16.0.9", "192.168.1.1", "169.254.169.254", "100.64.0.1",
     "0.0.0.0", "::1", "fe80::1", "fc00::1", "::ffff:127.0.0.1", "224.0.0.1"],
)  # fmt: skip
def test_non_public_addresses_are_blocked(address: str) -> None:
    assert is_blocked_address(address)
    resolver = {"evil.test": [address]}
    with pytest.raises(AppError) as err:
        _fetcher(_ok, resolver).fetch("http://evil.test/")
    assert err.value.code is ErrorCode.CAPTURE_REJECTED


def test_any_private_answer_blocks_the_host() -> None:
    # A name with one public and one private record must not be allowed (rebinding trick).
    with pytest.raises(AppError) as err:
        _fetcher(_ok, {"mixed.test": [PUBLIC_IP, "10.0.0.1"]}).fetch("http://mixed.test/")
    assert err.value.code is ErrorCode.CAPTURE_REJECTED
    assert not is_blocked_address(PUBLIC_IP)


@pytest.mark.parametrize(
    "url",
    ["file:///etc/passwd", "ftp://site.test/x", "gopher://site.test/", "javascript:alert(1)",
     "http://user:pw@site.test/", "http:///nohost", "http://[::1", "x" * 3000],
)  # fmt: skip
def test_bad_schemes_and_urls_are_rejected(url: str) -> None:
    with pytest.raises(AppError) as err:
        _fetcher(_ok).fetch(url)
    assert err.value.code is ErrorCode.CAPTURE_REJECTED


def test_literal_loopback_url_is_refused_without_the_test_switch() -> None:
    with pytest.raises(AppError) as err:
        HttpFetcher(transport=httpx.MockTransport(_ok)).fetch("http://127.0.0.1:8000/x")
    assert err.value.code is ErrorCode.CAPTURE_REJECTED
    page = HttpFetcher(allow_private=True, transport=httpx.MockTransport(_ok)).fetch(
        "http://127.0.0.1:8000/x"
    )
    assert page.final_url == "http://127.0.0.1:8000/x"


def test_connection_goes_to_the_checked_address_with_the_original_host() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return _ok(request)

    _fetcher(handler).fetch("https://site.test:8443/a?b=1")
    (request,) = seen
    assert request.url.host == PUBLIC_IP and request.url.port == 8443
    assert request.headers["host"] == "site.test:8443"
    assert request.extensions["sni_hostname"] == "site.test"
    assert request.url.path == "/a" and request.url.query == b"b=1"


def test_redirect_to_a_private_address_is_blocked_at_the_hop() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.headers["host"] == "site.test":
            return httpx.Response(302, headers={"location": "http://internal.test/admin"})
        return _ok(request)

    mapping = {"site.test": [PUBLIC_IP], "internal.test": ["10.0.0.7"]}
    with pytest.raises(AppError) as err:
        _fetcher(handler, mapping).fetch("http://site.test/")
    assert err.value.code is ErrorCode.CAPTURE_REJECTED


def test_redirect_to_file_scheme_and_redirect_loops_fail() -> None:
    to_file = lambda _r: httpx.Response(302, headers={"location": "file:///etc/passwd"})  # noqa: E731
    with pytest.raises(AppError) as scheme:
        _fetcher(to_file).fetch("http://site.test/")
    assert scheme.value.code is ErrorCode.CAPTURE_REJECTED
    loop = lambda _r: httpx.Response(301, headers={"location": "/again"})  # noqa: E731
    with pytest.raises(AppError) as many:
        _fetcher(loop).fetch("http://site.test/")
    assert many.value.code is ErrorCode.FETCH_FAILED and "redirects" in many.value.message
    nowhere = lambda _r: httpx.Response(302)  # noqa: E731
    with pytest.raises(AppError):
        _fetcher(nowhere).fetch("http://site.test/")


def test_a_followed_redirect_returns_the_final_page() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/start":
            return httpx.Response(301, headers={"location": "/final"})
        return _ok(request)

    page = _fetcher(handler).fetch("http://site.test/start")
    assert page.final_url == "http://site.test/final" and page.url == "http://site.test/start"


def test_oversized_bodies_are_rejected_declared_or_streamed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(fetch, "MAX_BYTES", 1000)
    declared = lambda _r: httpx.Response(  # noqa: E731
        200, content=b"x" * 10, headers={"content-type": "text/html", "content-length": "5000"}
    )
    with pytest.raises(AppError) as err:
        _fetcher(declared).fetch("http://site.test/")
    assert err.value.code is ErrorCode.CAPTURE_REJECTED and "too large" in err.value.message

    def stream(_request: httpx.Request) -> httpx.Response:
        chunks = (b"y" * 400 for _ in range(10))  # no Content-Length: counted as it arrives
        return httpx.Response(200, content=chunks, headers={"content-type": "text/html"})

    with pytest.raises(AppError) as streamed:
        _fetcher(stream).fetch("http://site.test/")
    assert streamed.value.code is ErrorCode.CAPTURE_REJECTED


def test_unsupported_types_and_errors() -> None:
    def image(_r: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"\x89PNG", headers={"content-type": "image/png"})

    with pytest.raises(AppError) as err:
        _fetcher(image).fetch("http://site.test/")
    assert err.value.code is ErrorCode.CAPTURE_REJECTED
    missing = lambda _r: httpx.Response(404, content=b"no")  # noqa: E731
    with pytest.raises(AppError) as notfound:
        _fetcher(missing).fetch("http://site.test/")
    assert notfound.value.code is ErrorCode.FETCH_FAILED and "404" in notfound.value.message

    def boom(_request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused")

    with pytest.raises(AppError) as down:
        _fetcher(boom).fetch("http://site.test/")
    assert down.value.code is ErrorCode.FETCH_FAILED
    with pytest.raises(AppError) as dns:
        _fetcher(_ok).fetch("http://unknown.test/")
    assert dns.value.code is ErrorCode.FETCH_FAILED


def test_extraction_keeps_text_and_rejects_empty_pages() -> None:
    page = FetchedPage("http://a/", "http://a/", "text/html", HTML)
    assert "readable sentence" in extract_readable(page).text
    plain = FetchedPage("http://a/", "http://a/", "text/plain", ("word " * 20).encode())
    assert extract_readable(plain).title is None
    for body in (b"<html><body></body></html>", b"<html><body><p>hi</p></body></html>"):
        with pytest.raises(AppError) as err:
            extract_readable(FetchedPage("http://a/", "http://a/", "text/html", body))
        assert err.value.code is ErrorCode.CAPTURE_REJECTED
