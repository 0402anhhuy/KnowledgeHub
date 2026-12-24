"""Lightweight synchronous MCP client for the project agent.

Supports stdio and streamable-HTTP MCP servers. Tools are exposed to the model
as OpenAI-compatible function specs prefixed with ``mcp__<server>__<tool>``;
the agent tool loop routes those names to :class:`McpManager`.
"""

from __future__ import annotations

import json
import logging
import os
import queue
import re
import subprocess
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any

PROTOCOL_VERSION = "2025-06-18"
TOOL_PREFIX = "mcp__"
_UNSAFE_NAME = re.compile(r"[^A-Za-z0-9_-]+")

logger = logging.getLogger(__name__)


def _safe_name(value: str) -> str:
    cleaned = _UNSAFE_NAME.sub("_", str(value or "").strip()).strip("_")
    return cleaned or "tool"


class McpClientError(RuntimeError):
    """MCP transport/protocol error."""


class _Session:
    def request(self, method: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        raise NotImplementedError

    def notify(self, method: str, params: dict[str, Any] | None = None) -> None:
        return None

    def close(self) -> None:
        return None


class _StdioSession(_Session):
    def __init__(self, config: Any) -> None:
        env = os.environ.copy()
        env.update({str(k): str(v) for k, v in (getattr(config, "env", None) or {}).items()})
        command = [str(getattr(config, "command", "")), *[str(arg) for arg in (getattr(config, "args", None) or [])]]
        if not command[0].strip():
            raise McpClientError(f"MCP server '{getattr(config, 'name', '')}' thiếu command")
        try:
            self._proc = subprocess.Popen(
                command,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                env=env,
                text=True,
                encoding="utf-8",
                bufsize=1,
            )
        except OSError as exc:
            raise McpClientError(f"Không chạy được MCP server '{getattr(config, 'name', '')}': {exc}") from exc
        self._queue: queue.Queue[str | None] = queue.Queue()
        self._reader = threading.Thread(target=self._read_loop, daemon=True)
        self._reader.start()
        self._id = 0
        self._lock = threading.Lock()
        self._timeout = float(getattr(config, "timeout_seconds", 20.0) or 20.0)

    def _read_loop(self) -> None:
        try:
            stdout = self._proc.stdout
            if stdout is None:
                return
            for line in stdout:
                self._queue.put(line)
        except (OSError, ValueError):
            pass
        finally:
            self._queue.put(None)

    def _write(self, payload: dict[str, Any]) -> None:
        stdin = self._proc.stdin
        if stdin is None:
            raise McpClientError("MCP server không có stdin")
        try:
            stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
            stdin.flush()
        except (OSError, ValueError) as exc:
            raise McpClientError(f"Mất kết nối MCP server: {exc}") from exc

    def request(self, method: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        with self._lock:
            self._id += 1
            request_id = self._id
            self._write({"jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {}})
            deadline = time.monotonic() + self._timeout
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise McpClientError(f"MCP server timeout khi gọi {method}")
                try:
                    line = self._queue.get(timeout=remaining)
                except queue.Empty as exc:
                    raise McpClientError(f"MCP server timeout khi gọi {method}") from exc
                if line is None:
                    raise McpClientError("MCP server đã đóng kết nối")
                line = line.strip()
                if not line:
                    continue
                try:
                    message = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if not isinstance(message, dict) or message.get("id") != request_id:
                    continue
                if "error" in message:
                    error = message.get("error") or {}
                    raise McpClientError(str(error.get("message") or f"MCP error {method}"))
                result = message.get("result")
                return result if isinstance(result, dict) else {}

    def notify(self, method: str, params: dict[str, Any] | None = None) -> None:
        with self._lock:
            self._write({"jsonrpc": "2.0", "method": method, "params": params or {}})

    def close(self) -> None:
        try:
            if self._proc.poll() is None:
                self._proc.terminate()
                try:
                    self._proc.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    self._proc.kill()
        except OSError:
            pass


class _HttpSession(_Session):
    def __init__(self, config: Any) -> None:
        self._url = str(getattr(config, "url", "") or "").strip()
        if not self._url:
            raise McpClientError(f"MCP server '{getattr(config, 'name', '')}' thiếu url")
        self._headers = {str(k): str(v) for k, v in (getattr(config, "headers", None) or {}).items()}
        self._headers.setdefault("Content-Type", "application/json")
        self._headers.setdefault("Accept", "application/json, text/event-stream")
        self._timeout = float(getattr(config, "timeout_seconds", 20.0) or 20.0)
        self._id = 0
        self._lock = threading.Lock()

    def _post(self, payload: dict[str, Any]) -> list[dict[str, Any]]:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        request = urllib.request.Request(self._url, data=data, headers=self._headers, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=self._timeout) as response:
                content_type = response.headers.get("Content-Type", "")
                body = response.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as exc:
            detail = ""
            try:
                detail = exc.read().decode("utf-8", errors="replace")[:300]
            except (OSError, ValueError):
                detail = ""
            raise McpClientError(f"MCP HTTP {exc.code}: {detail or exc.reason}") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise McpClientError(f"Không kết nối được MCP server: {exc}") from exc
        if "text/event-stream" in content_type.lower():
            messages: list[dict[str, Any]] = []
            for line in body.splitlines():
                if not line.startswith("data:"):
                    continue
                chunk = line[5:].strip()
                if not chunk:
                    continue
                try:
                    parsed = json.loads(chunk)
                except json.JSONDecodeError:
                    continue
                if isinstance(parsed, dict):
                    messages.append(parsed)
            return messages
        if not body.strip():
            return []
        try:
            parsed = json.loads(body)
        except json.JSONDecodeError as exc:
            raise McpClientError("MCP HTTP trả về dữ liệu không hợp lệ") from exc
        return [parsed] if isinstance(parsed, dict) else []

    def request(self, method: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        with self._lock:
            self._id += 1
            request_id = self._id
            messages = self._post(
                {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {}}
            )
            for message in messages:
                if message.get("id") != request_id:
                    continue
                if "error" in message:
                    error = message.get("error") or {}
                    raise McpClientError(str(error.get("message") or f"MCP error {method}"))
                result = message.get("result")
                return result if isinstance(result, dict) else {}
            raise McpClientError(f"MCP HTTP không trả về kết quả cho {method}")

    def notify(self, method: str, params: dict[str, Any] | None = None) -> None:
        with self._lock:
            try:
                self._post({"jsonrpc": "2.0", "method": method, "params": params or {}})
            except McpClientError:
                pass


@dataclass(slots=True)
class McpTool:
    server: str
    tool: str
    name: str
    description: str
    parameters: dict[str, Any]


class McpManager:
    """Owns MCP sessions configured in settings and bridges their tools."""

    def __init__(self, servers: list[Any] | None = None, *, max_tools: int = 24) -> None:
        self._configs = [config for config in (servers or []) if getattr(config, "enabled", True)]
        self._max_tools = max(1, int(max_tools or 24))
        self._lock = threading.Lock()
        self._sessions: dict[str, _Session] = {}
        self._tools: dict[str, McpTool] = {}
        self._errors: dict[str, str] = {}
        self._discovered = False

    @classmethod
    def from_settings(cls, settings: Any) -> McpManager:
        if settings is None or not getattr(settings, "enabled", False):
            return cls([])
        return cls(
            list(getattr(settings, "servers", None) or []),
            max_tools=int(getattr(settings, "max_tools", 24) or 24),
        )

    @property
    def enabled(self) -> bool:
        return bool(self._configs)

    @property
    def errors(self) -> dict[str, str]:
        return dict(self._errors)

    def _session_for(self, config: Any) -> _Session:
        name = str(getattr(config, "name", "") or "").strip()
        session = self._sessions.get(name)
        if session is not None:
            return session
        transport = str(getattr(config, "transport", "stdio") or "stdio").lower()
        if transport == "http":
            session = _HttpSession(config)
        else:
            session = _StdioSession(config)
        session.request(
            "initialize",
            {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {"name": "rag-hub-rag-service", "version": "0.1.0"},
            },
        )
        session.notify("notifications/initialized")
        self._sessions[name] = session
        return session

    def ensure_discovered(self, *, force: bool = False) -> None:
        with self._lock:
            if self._discovered and not force:
                return
            self._discovered = True
            self._tools.clear()
            self._errors.clear()
            for config in self._configs:
                name = str(getattr(config, "name", "") or "").strip()
                if not name:
                    continue
                try:
                    session = self._session_for(config)
                    result = session.request("tools/list", {})
                    allowed = {str(item) for item in (getattr(config, "allowed_tools", None) or [])}
                    items = result.get("tools") if isinstance(result, dict) else []
                    for item in items or []:
                        if not isinstance(item, dict):
                            continue
                        tool_name = str(item.get("name") or "").strip()
                        if not tool_name:
                            continue
                        if allowed and tool_name not in allowed:
                            continue
                        if len(self._tools) >= self._max_tools:
                            break
                        prefixed = f"{TOOL_PREFIX}{_safe_name(name)}__{_safe_name(tool_name)}"
                        schema = item.get("inputSchema")
                        if not isinstance(schema, dict):
                            schema = {"type": "object", "properties": {}}
                        self._tools[prefixed] = McpTool(
                            server=name,
                            tool=tool_name,
                            name=prefixed,
                            description=str(item.get("description") or f"MCP tool {tool_name} ({name})"),
                            parameters=schema,
                        )
                except McpClientError as exc:
                    self._errors[name] = str(exc)
                    logger.warning(
                        "mcp_server_unavailable",
                        extra={"extra_fields": {"server": name, "error": str(exc)}},
                    )

    def tool_schemas(self) -> list[dict[str, Any]]:
        with self._lock:
            return [
                {
                    "type": "function",
                    "function": {
                        "name": tool.name,
                        "description": tool.description,
                        "parameters": tool.parameters,
                    },
                }
                for tool in self._tools.values()
            ]

    def tool_names(self) -> list[str]:
        with self._lock:
            return list(self._tools.keys())

    def call_tool(self, name: str, arguments: dict[str, Any] | None) -> tuple[bool, str, dict[str, Any]]:
        with self._lock:
            tool = self._tools.get(name)
            if tool is None:
                return False, f"Tool execution failed: unknown MCP tool '{name}'", {}
            config = next(
                (item for item in self._configs if str(getattr(item, "name", "")).strip() == tool.server),
                None,
            )
            if config is None:
                return False, f"Tool execution failed: MCP server '{tool.server}' is not configured", {}
            try:
                session = self._session_for(config)
                result = session.request(
                    "tools/call",
                    {"name": tool.tool, "arguments": arguments or {}},
                )
            except McpClientError as exc:
                return (
                    False,
                    f"Tool execution failed: {exc}",
                    {"mcpServer": tool.server, "mcpTool": tool.tool},
                )
        is_error = bool(isinstance(result, dict) and result.get("isError"))
        texts: list[str] = []
        content = result.get("content") if isinstance(result, dict) else None
        for item in content or []:
            if not isinstance(item, dict):
                continue
            item_type = item.get("type")
            if item_type == "text":
                texts.append(str(item.get("text") or ""))
            elif item_type == "resource":
                resource = item.get("resource") or {}
                texts.append(str(resource.get("text") or resource.get("uri") or ""))
        output = "\n".join(part for part in texts if part).strip() or "(empty MCP tool result)"
        return (not is_error), output, {"mcpServer": tool.server, "mcpTool": tool.tool}

    def close(self) -> None:
        with self._lock:
            for session in self._sessions.values():
                try:
                    session.close()
                except Exception:  # noqa: BLE001 - best-effort cleanup
                    pass
            self._sessions.clear()
            self._tools.clear()
            self._discovered = False
