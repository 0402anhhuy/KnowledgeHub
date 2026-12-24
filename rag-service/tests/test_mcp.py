"""Tests for the MCP client bridge (stdio transport, tool schemas, agent routing)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

from app.agent.tools import ToolContext, execute_tool
from app.mcp import McpManager
from config.settings import McpServerSettings, McpSettings

FAKE_SERVER = r"""
import json
import sys

def reply(request_id, result):
    print(json.dumps({"jsonrpc": "2.0", "id": request_id, "result": result}), flush=True)

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    message = json.loads(line)
    method = message.get("method")
    request_id = message.get("id")
    if request_id is None:
        continue
    if method == "initialize":
        reply(request_id, {
            "protocolVersion": "2025-06-18",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "fake", "version": "1.0"},
        })
    elif method == "tools/list":
        reply(request_id, {"tools": [{
            "name": "echo",
            "description": "Echo input text",
            "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]},
        }, {
            "name": "fail",
            "description": "Always fails",
            "inputSchema": {"type": "object", "properties": {}},
        }]})
    elif method == "tools/call":
        name = (message.get("params") or {}).get("name")
        arguments = (message.get("params") or {}).get("arguments") or {}
        if name == "echo":
            reply(request_id, {"content": [{"type": "text", "text": f"echo: {arguments.get('text', '')}"}]})
        elif name == "fail":
            reply(request_id, {"isError": True, "content": [{"type": "text", "text": "boom"}]})
        else:
            reply(request_id, {"isError": True, "content": [{"type": "text", "text": "unknown tool"}]})
    else:
        error = {"code": -32601, "message": "Method not found"}
        print(json.dumps({"jsonrpc": "2.0", "id": request_id, "error": error}), flush=True)
"""


@pytest.fixture()
def fake_server_script(tmp_path: Path) -> Path:
    script = tmp_path / "fake_mcp_server.py"
    script.write_text(FAKE_SERVER, encoding="utf-8")
    return script


def _manager(script: Path, *, allowed_tools: list[str] | None = None) -> McpManager:
    settings = McpSettings(
        enabled=True,
        servers=[
            McpServerSettings(
                name="demo",
                transport="stdio",
                command=sys.executable,
                args=[str(script)],
                allowed_tools=allowed_tools or [],
                timeout_seconds=10,
            )
        ],
    )
    return McpManager.from_settings(settings)


def test_discovery_exposes_prefixed_tool_schemas(fake_server_script: Path) -> None:
    manager = _manager(fake_server_script)
    try:
        manager.ensure_discovered()
        schemas = manager.tool_schemas()
        names = [schema["function"]["name"] for schema in schemas]
        assert "mcp__demo__echo" in names
        assert "mcp__demo__fail" in names
        assert manager.errors == {}
        echo = next(schema for schema in schemas if schema["function"]["name"] == "mcp__demo__echo")
        assert echo["type"] == "function"
        assert echo["function"]["parameters"]["properties"]["text"]["type"] == "string"
    finally:
        manager.close()


def test_allowed_tools_filter(fake_server_script: Path) -> None:
    manager = _manager(fake_server_script, allowed_tools=["echo"])
    try:
        manager.ensure_discovered()
        assert manager.tool_names() == ["mcp__demo__echo"]
    finally:
        manager.close()


def test_execute_tool_routes_mcp_calls(fake_server_script: Path) -> None:
    manager = _manager(fake_server_script)
    try:
        manager.ensure_discovered()
        context = ToolContext(workspace_root=Path("."), mcp_manager=manager)
        outcome = execute_tool("mcp__demo__echo", json.dumps({"text": "xin chao"}), context)
        assert outcome.success is True
        assert outcome.output == "echo: xin chao"
        assert outcome.meta == {"mcpServer": "demo", "mcpTool": "echo"}

        failed = execute_tool("mcp__demo__fail", "{}", context)
        assert failed.success is False
        assert "boom" in failed.output

        unknown = execute_tool("mcp__demo__missing", "{}", context)
        assert unknown.success is False
        assert "unknown MCP tool" in unknown.output

        disabled = execute_tool("mcp__demo__echo", '{"text": "x"}', ToolContext(workspace_root=Path(".")))
        assert disabled.success is False
        assert "MCP is not enabled" in disabled.output
    finally:
        manager.close()


def test_unknown_command_reports_error() -> None:
    settings = McpSettings(
        enabled=True,
        servers=[
            McpServerSettings(name="broken", transport="stdio", command="definitely-not-a-real-command-xyz")
        ],
    )
    manager = McpManager.from_settings(settings)
    try:
        manager.ensure_discovered()
        assert manager.tool_schemas() == []
        assert "broken" in manager.errors
    finally:
        manager.close()


def test_manager_disabled_by_default() -> None:
    assert McpManager.from_settings(McpSettings()).enabled is False
