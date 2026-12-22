"""Safe page fetching: http(s) only, no private addresses (SSRF), bounded size and time.

Every hop (the first request and each redirect) is validated, its host is resolved once, and the
connection goes to that exact address, so a DNS answer cannot change between check and connect.
The only way to allow loopback is to construct `HttpFetcher(allow_private=True)` in code (tests);
there is no setting or environment switch for it.
"""

import ipaddress
import socket
import ssl
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Protocol
from urllib.parse import urljoin, urlsplit, urlunsplit

import httpx

from studiolo.contracts.capture import MAX_URL
from studiolo.contracts.errors import AppError, ErrorCode
from studiolo.modules.capture.failures import CaptureFailureError
from studiolo.storage.document_text import MAX_BYTES as MAX_PDF_BYTES

MAX_BYTES = 5 * 1024 * 1024
MAX_REDIRECTS = 5
# One socket operation may wait this long; the whole fetch (all hops, the body) gets the deadline.
OPERATION_TIMEOUT_SECONDS = 10.0
TOTAL_DEADLINE_SECONDS = 30.0
PDF_TYPE = "application/pdf"
ALLOWED_TYPES = ("text/html", "application/xhtml+xml", "text/plain", PDF_TYPE)
REDIRECT_STATUSES = frozenset({301, 302, 303, 307, 308})
USER_AGENT = "Studiolo/0.1 (local reader; +https://github.com/pdz1804/studiolo)"

Resolver = Callable[[str, int], list[str]]


@dataclass(frozen=True)
class FetchedPage:
    """A downloaded page: raw bytes plus where it really came from."""

    url: str
    final_url: str
    content_type: str
    body: bytes


class Fetcher(Protocol):
    """Anything that can download a page; the pipeline takes one so tests can inject a fixture."""

    def fetch(self, url: str) -> FetchedPage:
        """Download `url` or raise an AppError."""
        ...


def check_url_syntax(url: str) -> tuple[str, int, str]:
    """Validate scheme, host and port; returns (host, port, normalized scheme)."""

    def reject(why: str) -> AppError:
        return CaptureFailureError(ErrorCode.CAPTURE_REJECTED, why, "bad_url")

    if len(url) > MAX_URL:
        raise reject("the URL is too long")
    try:
        parts = urlsplit(url.strip())
        port = parts.port
    except ValueError as exc:
        raise reject("the URL is not valid") from exc
    if parts.scheme not in ("http", "https"):
        raise reject("only http and https links can be captured")
    if not parts.hostname:
        raise reject("the URL has no host")
    if parts.username or parts.password:
        raise reject("URLs with a user name or password are not accepted")
    return parts.hostname, port or (443 if parts.scheme == "https" else 80), parts.scheme


def is_blocked_address(address: str) -> bool:
    """Return True for any address that is not a public internet address.

    Covers loopback, private, link-local, cloud metadata, carrier-grade NAT, multicast,
    unspecified and the IPv4-mapped IPv6 forms of those.
    """
    ip = ipaddress.ip_address(address)
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return not ip.is_global or ip.is_multicast


def system_resolver(host: str, port: int) -> list[str]:
    """Resolve a host to its addresses with the operating system's resolver."""
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise CaptureFailureError(
            ErrorCode.FETCH_FAILED, f"cannot resolve {host}", "dns_failed"
        ) from exc
    return list(dict.fromkeys(str(info[4][0]) for info in infos))


def _check_deadline(deadline: float) -> None:
    """Fail the fetch once its total time budget is spent (slow-drip servers)."""
    if time.monotonic() > deadline:
        raise CaptureFailureError(
            ErrorCode.FETCH_FAILED, "the page took too long to download", "timeout"
        )


def _is_tls_error(exc: BaseException) -> bool:
    """Return whether a connect error is a TLS handshake or certificate problem."""
    seen: BaseException | None = exc
    for _ in range(6):
        if seen is None:
            return False
        if isinstance(seen, ssl.SSLError):
            return True
        seen = seen.__cause__ or seen.__context__
    return "SSL" in str(exc).upper() or "CERTIFICATE" in str(exc).upper()


class HttpFetcher:
    """The production fetcher."""

    def __init__(
        self,
        *,
        allow_private: bool = False,
        resolver: Resolver = system_resolver,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        """`allow_private` and `transport` exist for tests; the app builds the default."""
        self._allow_private = allow_private
        self._resolver = resolver
        self._transport = transport

    def _pin(self, url: str) -> tuple[str, str, str]:
        """Validate one hop; returns (URL aimed at the resolved IP, Host header, hostname)."""
        host, port, scheme = check_url_syntax(url)
        addresses = self._resolver(host, port)
        if not addresses:
            raise CaptureFailureError(
                ErrorCode.FETCH_FAILED, f"cannot resolve {host}", "dns_failed"
            )
        if not self._allow_private and any(is_blocked_address(a) for a in addresses):
            raise CaptureFailureError(
                ErrorCode.CAPTURE_REJECTED, "that address is not allowed", "blocked_address"
            )
        address = addresses[0]
        shown = f"[{address}]" if ":" in address else address
        parts = urlsplit(url.strip())
        netloc = f"{shown}:{port}"
        pinned = urlunsplit((scheme, netloc, parts.path or "/", parts.query, ""))
        default = 443 if scheme == "https" else 80
        return pinned, host if port == default else f"{host}:{port}", host

    def fetch(self, url: str) -> FetchedPage:
        """Download `url`, following up to MAX_REDIRECTS validated redirects."""
        current = url.strip()
        timeout = httpx.Timeout(OPERATION_TIMEOUT_SECONDS, connect=5.0)
        deadline = time.monotonic() + TOTAL_DEADLINE_SECONDS
        # trust_env=False: no proxy variable may redirect the (already validated) connection.
        with httpx.Client(
            timeout=timeout, transport=self._transport, follow_redirects=False, trust_env=False
        ) as client:
            for _ in range(MAX_REDIRECTS + 1):
                _check_deadline(deadline)
                pinned, host_header, hostname = self._pin(current)
                headers = {"Host": host_header, "User-Agent": USER_AGENT,
                           "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9,"
                                     "application/pdf;q=0.8",
                           "Accept-Encoding": "identity"}  # fmt: skip
                try:
                    with client.stream(
                        "GET", pinned, headers=headers, extensions={"sni_hostname": hostname}
                    ) as response:
                        if response.status_code in REDIRECT_STATUSES:
                            target = response.headers.get("location")
                            if not target:
                                raise CaptureFailureError(
                                    ErrorCode.FETCH_FAILED,
                                    "redirect without a target",
                                    "bad_redirect",
                                )
                            current = urljoin(current, target)
                            continue
                        return self._read(url, current, response, deadline)
                except httpx.ConnectError as exc:
                    if _is_tls_error(exc):
                        raise CaptureFailureError(
                            ErrorCode.FETCH_FAILED, "the TLS handshake failed", "tls_failed"
                        ) from exc
                    raise CaptureFailureError(
                        ErrorCode.FETCH_FAILED, "the connection was refused", "connection_refused"
                    ) from exc
                except httpx.TimeoutException as exc:
                    raise CaptureFailureError(
                        ErrorCode.FETCH_FAILED, "the site did not answer in time", "timeout"
                    ) from exc
                except httpx.HTTPError as exc:  # raw text can hold the pinned IP
                    raise CaptureFailureError(
                        ErrorCode.FETCH_FAILED, "download failed", "download_failed"
                    ) from exc
        raise CaptureFailureError(
            ErrorCode.FETCH_FAILED, "too many redirects", "too_many_redirects"
        )

    @staticmethod
    def _read(url: str, final_url: str, response: httpx.Response, deadline: float) -> FetchedPage:
        if response.status_code != 200:
            raise CaptureFailureError(
                ErrorCode.FETCH_FAILED,
                f"the server answered {response.status_code}",
                "http_error",
                status=response.status_code,
            )
        content_type = response.headers.get("content-type", "").split(";")[0].strip().lower()
        if content_type not in ALLOWED_TYPES:
            raise CaptureFailureError(
                ErrorCode.CAPTURE_REJECTED,
                f"unsupported content type: {content_type!r}",
                "unsupported_type",
            )
        # We ask for identity. A server that compresses anyway could expand a small download
        # into a huge body, so any other encoding is refused instead of being decoded.
        encoding = response.headers.get("content-encoding", "identity").strip().lower()
        if encoding not in ("", "identity"):
            raise CaptureFailureError(
                ErrorCode.CAPTURE_REJECTED,
                f"unsupported content encoding: {encoding!r}",
                "unsupported_encoding",
            )
        limit = MAX_PDF_BYTES if content_type == PDF_TYPE else MAX_BYTES
        declared = response.headers.get("content-length")
        if declared and declared.isdigit() and int(declared) > limit:
            raise CaptureFailureError(
                ErrorCode.CAPTURE_REJECTED, "the page is too large", "too_large"
            )
        body = bytearray()
        # Count decoded bytes as they arrive: Content-Length can lie and compression can expand.
        for chunk in response.iter_bytes():
            _check_deadline(deadline)
            body.extend(chunk)
            if len(body) > limit:
                raise CaptureFailureError(
                    ErrorCode.CAPTURE_REJECTED, "the page is too large", "too_large"
                )
        return FetchedPage(
            url=url, final_url=final_url, content_type=content_type, body=bytes(body)
        )
