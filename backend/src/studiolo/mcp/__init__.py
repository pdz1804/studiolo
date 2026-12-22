"""MCP surface over the Action Registry: tools and note resources, stdio or loopback HTTP."""

from studiolo.mcp.http import build_http_app, run_http
from studiolo.mcp.server import MCP_ACTOR, build_server, mcp_specs, mcp_tools, run_stdio

__all__ = [
    "MCP_ACTOR",
    "build_http_app",
    "build_server",
    "mcp_specs",
    "mcp_tools",
    "run_http",
    "run_stdio",
]
