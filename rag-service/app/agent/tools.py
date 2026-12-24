"""Sandboxed workspace tools for the project agent.

The tools mirror the useful subset of an IDE coding agent: read, write, edit,
glob and grep. Every path is confined to the configured workspace root; skill
files under ``skills/`` are readable through ``read`` so the model can load a
skill listed in its catalog. There is no shell-execution tool.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

SKIP_DIRS = {".git", ".hg", ".svn", "node_modules", ".venv", "venv", "__pycache__", "dist", "build"}
MAX_GLOB_RESULTS = 200
MAX_GREP_MATCHES = 100


class ToolError(ValueError):
    """A user/model-correctable tool error."""


@dataclass(slots=True)
class ToolContext:
    workspace_root: Path
    skills_root: Path | None = None
    allow_write: bool = True
    max_result_chars: int = 12000
    max_read_chars: int = 64000
    mcp_manager: Any | None = None


@dataclass(slots=True)
class ToolOutcome:
    success: bool
    output: str
    meta: dict[str, Any] = field(default_factory=dict)


def _truncate_middle(text: str, limit: int) -> str:
    if limit <= 0 or len(text) <= limit:
        return text
    half = max(1, limit // 2)
    omitted = len(text) - limit
    return (
        f"{text[:half]}\n\n[... {omitted} chars truncated. Total was {len(text)} chars. "
        "Use offset/limit or grep to narrow the request.]\n\n"
        f"{text[-half:]}"
    )


def _resolve_path(context: ToolContext, raw_path: Any, *, write: bool = False) -> Path:
    raw = str(raw_path or "").strip()
    if not raw:
        raise ToolError("path is required")
    normalized = raw.replace("\\", "/")
    if normalized.startswith("skills/") and context.skills_root is not None:
        if write:
            raise ToolError("skill files are read-only")
        root = context.skills_root.expanduser().resolve()
        candidate = (root / normalized[len("skills/") :]).resolve()
    else:
        root = context.workspace_root.expanduser().resolve()
        requested = Path(raw).expanduser()
        candidate = requested.resolve() if requested.is_absolute() else (root / requested).resolve()
    if not candidate.is_relative_to(root):
        raise ToolError(f"path is outside the allowed root: {raw}")
    return candidate


def _display_path(context: ToolContext, path: Path) -> str:
    workspace = context.workspace_root.expanduser().resolve()
    try:
        return path.resolve().relative_to(workspace).as_posix()
    except ValueError:
        if context.skills_root is not None:
            try:
                relative = path.resolve().relative_to(context.skills_root.expanduser().resolve())
                return f"skills/{relative.as_posix()}"
            except ValueError:
                pass
        return str(path)


def _tool_read(args: dict[str, Any], context: ToolContext) -> ToolOutcome:
    path = _resolve_path(context, args.get("path"))
    if not path.exists():
        raise ToolError(f"file not found: {args.get('path')}")
    if path.is_dir():
        raise ToolError(f"path is a directory: {args.get('path')}")
    raw = path.read_text(encoding="utf-8", errors="replace")
    lines = raw.splitlines()

    def _optional_int(value: Any, default: int | None, field_name: str) -> int | None:
        if value in (None, ""):
            return default
        try:
            return int(value)
        except (TypeError, ValueError) as exc:
            raise ToolError(f"{field_name} must be an integer") from exc

    offset = max(1, _optional_int(args.get("offset"), 1, "offset") or 1)
    limit = _optional_int(args.get("limit"), None, "limit")
    if limit is not None and limit <= 0:
        limit = None
    selected = lines[offset - 1 : offset - 1 + limit] if limit else lines[offset - 1 :]
    numbered = "\n".join(f"{index}: {line}" for index, line in enumerate(selected, start=offset))
    if not numbered:
        numbered = "(no lines in requested range)" if lines else "(file is empty)"
    total = len(lines)
    if selected and (offset > 1 or len(selected) < total):
        numbered += f"\n\n[showing lines {offset}-{offset + len(selected) - 1} of {total}]"
    output = _truncate_middle(numbered, context.max_read_chars)
    return ToolOutcome(True, output, {"path": _display_path(context, path), "lines": total})


def _tool_write(args: dict[str, Any], context: ToolContext) -> ToolOutcome:
    if not context.allow_write:
        raise ToolError("write access is disabled for this agent")
    path = _resolve_path(context, args.get("path"), write=True)
    content = args.get("content")
    if not isinstance(content, str):
        raise ToolError("content must be a string")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")
    return ToolOutcome(
        True,
        f"Wrote {len(content)} characters to {_display_path(context, path)}",
        {"path": _display_path(context, path), "chars": len(content)},
    )


def _tool_edit(args: dict[str, Any], context: ToolContext) -> ToolOutcome:
    if not context.allow_write:
        raise ToolError("write access is disabled for this agent")
    path = _resolve_path(context, args.get("path"), write=True)
    if not path.is_file():
        raise ToolError(f"file not found: {args.get('path')}")
    edits = args.get("edits")
    if not isinstance(edits, list) or not edits:
        raise ToolError("edits must be a non-empty array")
    text = path.read_text(encoding="utf-8")
    applied = 0
    for edit in edits:
        if not isinstance(edit, dict):
            raise ToolError("each edit must be an object")
        old = edit.get("old_string")
        new = edit.get("new_string")
        if not isinstance(old, str) or not old:
            raise ToolError("old_string must be a non-empty string")
        if not isinstance(new, str):
            raise ToolError("new_string must be a string")
        replace_all = bool(edit.get("replace_all"))
        count = text.count(old)
        if count == 0:
            raise ToolError(
                f"old_string not found in {_display_path(context, path)}; "
                "read the file and copy the exact text"
            )
        if count > 1 and not replace_all:
            raise ToolError(
                f"old_string appears {count} times in {_display_path(context, path)}; "
                "add surrounding context or set replace_all=true"
            )
        text = text.replace(old, new) if replace_all else text.replace(old, new, 1)
        applied += 1
    path.write_text(text, encoding="utf-8")
    return ToolOutcome(
        True,
        f"Applied {applied} edit(s) to {_display_path(context, path)}",
        {"path": _display_path(context, path), "editsCount": applied},
    )


def _tool_glob(args: dict[str, Any], context: ToolContext) -> ToolOutcome:
    pattern = str(args.get("pattern") or "*").strip() or "*"
    base_path = args.get("path")
    base = _resolve_path(context, base_path) if base_path else context.workspace_root.expanduser().resolve()
    if not base.is_dir():
        raise ToolError(f"path is not a directory: {base_path}")
    root = context.workspace_root.expanduser().resolve()
    matches: list[str] = []
    try:
        candidates = base.glob(pattern)
        for path in candidates:
            try:
                resolved = path.resolve()
            except OSError:
                continue
            if not resolved.is_relative_to(root):
                continue
            if path.is_file():
                matches.append(path.relative_to(base).as_posix())
    except (OSError, ValueError) as exc:
        raise ToolError(f"invalid glob pattern: {pattern}") from exc
    matches = sorted(set(matches))[:MAX_GLOB_RESULTS]
    output = "\n".join(matches) if matches else "(no matches)"
    return ToolOutcome(True, output, {"count": len(matches), "truncated": len(matches) >= MAX_GLOB_RESULTS})


def _tool_grep(args: dict[str, Any], context: ToolContext) -> ToolOutcome:
    raw_pattern = args.get("pattern")
    if not isinstance(raw_pattern, str) or not raw_pattern:
        raise ToolError("pattern is required")
    try:
        regex = re.compile(raw_pattern)
    except re.error as exc:
        raise ToolError(f"invalid regex: {exc}") from exc
    target = (
        _resolve_path(context, args.get("path"))
        if args.get("path")
        else context.workspace_root.expanduser().resolve()
    )
    if target.is_file():
        files = [target]
    elif target.is_dir():
        files = []
        for path in target.rglob("*"):
            if not path.is_file():
                continue
            if any(part in SKIP_DIRS for part in path.parts):
                continue
            files.append(path)
    else:
        raise ToolError(f"path not found: {args.get('path')}")

    matches: list[str] = []
    for path in sorted(files):
        try:
            if path.stat().st_size > 2_000_000:
                continue
            content = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        for number, line in enumerate(content.splitlines(), start=1):
            if regex.search(line):
                matches.append(f"{_display_path(context, path)}:{number}: {line.strip()[:240]}")
                if len(matches) >= MAX_GREP_MATCHES:
                    break
        if len(matches) >= MAX_GREP_MATCHES:
            break
    output = "\n".join(matches) if matches else "(no matches)"
    return ToolOutcome(
        True,
        output,
        {"count": len(matches), "truncated": len(matches) >= MAX_GREP_MATCHES},
    )


_HANDLERS: dict[str, Callable[[dict[str, Any], ToolContext], ToolOutcome]] = {
    "read": _tool_read,
    "write": _tool_write,
    "edit": _tool_edit,
    "glob": _tool_glob,
    "grep": _tool_grep,
}

_TOOL_ALIASES = {
    "read_file": "read",
    "readFile": "read",
    "write_file": "write",
    "writeFile": "write",
    "create_file": "write",
    "create_file_or_folder": "write",
    "edit_file": "edit",
    "editFile": "edit",
    "str_replace_editor": "edit",
    "glob_search": "glob",
    "globSearch": "glob",
    "grep_search": "grep",
    "grepSearch": "grep",
}

TOOL_SPECS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "read",
            "description": (
                "Read a text file with 1-based line numbers. Use offset/limit for large files. "
                "Relative paths resolve inside the workspace; 'skills/<id>/...' resolves to the skills folder."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "File path to read."},
                    "offset": {"type": "integer", "description": "Optional 1-based first line."},
                    "limit": {"type": "integer", "description": "Optional maximum number of lines."},
                },
                "required": ["path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "write",
            "description": "Create or overwrite a file with the complete content. Missing parent folders are created.",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "File path to write."},
                    "content": {"type": "string", "description": "Complete file content."},
                },
                "required": ["path", "content"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "edit",
            "description": (
                "Edit an existing file by exact text replacements. Read the file first. "
                "Each old_string should be unique unless replace_all is true."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "File path to edit."},
                    "edits": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "old_string": {"type": "string"},
                                "new_string": {"type": "string"},
                                "replace_all": {"type": "boolean"},
                            },
                            "required": ["old_string", "new_string"],
                        },
                    },
                },
                "required": ["path", "edits"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "glob",
            "description": "Find files by glob pattern inside the workspace (e.g. '**/*.py').",
            "parameters": {
                "type": "object",
                "properties": {
                    "pattern": {"type": "string", "description": "Glob pattern."},
                    "path": {"type": "string", "description": "Optional base folder inside the workspace."},
                },
                "required": ["pattern"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "grep",
            "description": "Search files in the workspace for a regular expression and return matching lines.",
            "parameters": {
                "type": "object",
                "properties": {
                    "pattern": {"type": "string", "description": "Regular expression to search for."},
                    "path": {"type": "string", "description": "Optional file or folder to search."},
                },
                "required": ["pattern"],
            },
        },
    },
]


def canonical_tool_name(name: str) -> str:
    cleaned = str(name or "").strip()
    return _TOOL_ALIASES.get(cleaned, cleaned)


def execute_tool(name: str, arguments: str | dict[str, Any] | None, context: ToolContext) -> ToolOutcome:
    """Validate arguments and run one workspace tool without raising."""
    canonical = canonical_tool_name(name)
    if canonical.startswith("mcp__"):
        manager = context.mcp_manager
        if manager is None:
            return ToolOutcome(False, f"Tool execution failed: MCP is not enabled ('{name}')", {})
        try:
            if isinstance(arguments, str):
                parsed = json.loads(arguments or "{}")
            elif arguments is None:
                parsed = {}
            else:
                parsed = arguments
            if not isinstance(parsed, dict):
                raise ToolError("arguments must be a JSON object")
            success, output, meta = manager.call_tool(canonical, parsed)
        except (ToolError, ValueError, TypeError, json.JSONDecodeError) as exc:
            return ToolOutcome(False, f"Tool execution failed: {exc}", {})
        return ToolOutcome(
            success,
            _truncate_middle(output, context.max_result_chars),
            meta or {},
        )
    handler = _HANDLERS.get(canonical)
    if handler is None:
        return ToolOutcome(False, f"Tool execution failed: unknown tool '{name}'", {})
    try:
        if isinstance(arguments, str):
            parsed = json.loads(arguments or "{}")
        elif arguments is None:
            parsed = {}
        else:
            parsed = arguments
        if not isinstance(parsed, dict):
            raise ToolError("arguments must be a JSON object")
        outcome = handler(parsed, context)
    except (ToolError, ValueError, TypeError, OSError, json.JSONDecodeError) as exc:
        return ToolOutcome(False, f"Tool execution failed: {exc}", {})
    if not outcome.success:
        return outcome
    return ToolOutcome(
        True,
        _truncate_middle(outcome.output, context.max_result_chars),
        outcome.meta,
    )


__all__ = [
    "TOOL_SPECS",
    "ToolContext",
    "ToolError",
    "ToolOutcome",
    "canonical_tool_name",
    "execute_tool",
]
