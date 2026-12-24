"""Project-agent endpoints backed by real ``skills/`` folders and tools.

``GET /skills`` lists the skill packages on disk. ``POST /agent/stream`` builds
a system prompt with the progressive-disclosure skills catalog, runs the
tool-calling agent loop (read/write/edit/glob/grep inside a sandboxed
workspace), and streams the same SSE event shape the Workbench UI already
renders.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from collections.abc import AsyncGenerator
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Body, Depends, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from app.agent.runner import run_agent_loop
from app.agent.tools import TOOL_SPECS, ToolContext
from app.core.context import request_id_context
from app.core.errors import ApiError, ErrorCode
from app.core.provider_errors import ProviderError, provider_api_error
from app.core.security import require_api_key
from app.rag.llm_resolver import create_chat_model, usage_of
from app.skills.catalog import render_skill_catalog
from app.skills.loader import SKILL_FILE, Skill, SkillNotFoundError, SkillRegistry

router = APIRouter(tags=["agent"], dependencies=[Depends(require_api_key)])
logger = logging.getLogger(__name__)

_SKILL_TOKEN = re.compile(r"(?:^|\s)/([A-Za-z0-9][A-Za-z0-9._-]*)(?=\s|$)")


class AgentHistoryMessage(BaseModel):
    role: Literal["user", "assistant", "system"] = "user"
    content: str = Field(default="", max_length=20000)


class AgentRunRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    query: str = Field(..., min_length=1, max_length=20000)
    skill_ids: list[str] = Field(default_factory=list, alias="skillIds", max_length=20)
    skill_mode: str = Field(default="Auto", alias="skillMode", max_length=20)
    project_id: str | None = Field(default=None, alias="projectId", max_length=64)
    user_id: str | None = Field(default=None, alias="userId", max_length=64)
    provider: str | None = Field(default=None, max_length=30)
    model: str | None = Field(default=None, max_length=120)
    max_steps: int | None = Field(default=None, alias="maxSteps", ge=1, le=50)
    include_thinking: bool = Field(default=True, alias="includeThinking")
    project_context: str | None = Field(default=None, alias="projectContext", max_length=200000)
    history: list[AgentHistoryMessage] = Field(default_factory=list, max_length=20)


def _sse(event: str, payload: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


def _now_ms() -> int:
    return int(time.time() * 1000)


def _known_skill_tokens(query: str, known: set[str]) -> list[str]:
    found: list[str] = []
    for match in _SKILL_TOKEN.finditer(query):
        token = match.group(1)
        if token in known and token not in found:
            found.append(token)
    return found


def _strip_skill_tokens(query: str, skill_ids: list[str]) -> str:
    cleaned = query
    for skill_id in skill_ids:
        cleaned = re.sub(
            rf"(?<!\S)/{re.escape(skill_id)}(?=\s|$)",
            "",
            cleaned,
        )
    return re.sub(r"\s{2,}", " ", cleaned).strip() or query.strip()


def _resolve_workspace_root(configured: str) -> Path:
    raw = Path(configured or "./data/agent_workspace").expanduser()
    if raw.is_absolute():
        return raw.resolve()
    return (Path.cwd() / raw).resolve()


class _Trace:
    """Build the same part shape the Workbench Stream/Graph views consume."""

    def __init__(self) -> None:
        self.parts: list[dict[str, Any]] = []

    def thinking(self, part_id: str, text: str) -> None:
        self.parts.append(
            {
                "id": part_id,
                "type": "thinking",
                "status": "running",
                "text": text,
                "startedAt": _now_ms(),
            }
        )

    def delta(self, part_id: str, part_type: str, text: str) -> None:
        for part in self.parts:
            if part["id"] == part_id:
                part["text"] = str(part.get("text") or "") + text
                return
        self.parts.append(
            {
                "id": part_id,
                "type": part_type,
                "status": "running",
                "text": text,
                "startedAt": _now_ms(),
            }
        )

    def tool_start(self, part_id: str, name: str, payload: dict[str, Any]) -> None:
        self.parts.append(
            {
                "id": part_id,
                "type": "tool",
                "status": "running",
                "name": name,
                "input": payload,
                "output": "",
                "meta": None,
                "startedAt": _now_ms(),
            }
        )

    def tool_result(
        self,
        part_id: str,
        *,
        status: str,
        output: str,
        meta: dict[str, Any] | None = None,
    ) -> None:
        for part in self.parts:
            if part["id"] == part_id and part["type"] == "tool":
                part.update(
                    {
                        "status": status,
                        "output": output,
                        "meta": meta,
                        "endedAt": _now_ms(),
                    }
                )
                return

    def finish(self) -> None:
        ended = _now_ms()
        for part in self.parts:
            if part.get("status") == "running":
                part["status"] = "success"
                part["endedAt"] = ended

    def fail(self, message: str) -> None:
        ended = _now_ms()
        for part in self.parts:
            if part.get("status") == "running":
                part["status"] = "error"
                part["error"] = message
                part["endedAt"] = ended


def _skill_payload(skill: Skill) -> dict[str, Any]:
    return {
        "id": skill.id,
        "name": skill.name,
        "description": skill.description,
        "path": skill.path,
        "fileCount": skill.file_count,
    }


def _build_system_prompt(
    *,
    skills: list[Skill],
    project_context: str | None,
    history: list[AgentHistoryMessage],
    max_file_chars: int,
    max_history: int,
    skill_catalog: str | None = None,
) -> str:
    sections: list[str] = [
        "You are the Workbench project agent. Work on the user's real project.",
        "Use the provided tools (read, write, edit, glob, grep) to inspect files and "
        "make changes. Follow every loaded skill below as operating instructions. "
        "Reference real file paths from the project context. Never invent file "
        "contents or claim you changed a file unless the tool output proves it.",
    ]
    for skill in skills:
        body = skill.body[:max_file_chars]
        sections.append(
            f'<skill id="{skill.id}" name="{skill.name}" path="{skill.path}">\n'
            f"{body}\n</skill>"
        )
    if skill_catalog:
        sections.append(skill_catalog)
    if project_context and project_context.strip():
        sections.append(f"<project_context>\n{project_context.strip()}\n</project_context>")
    if history:
        rows = [
            f"{message.role}: {message.content.strip()}"
            for message in history
            if message.content.strip()
        ][-max(1, max_history):]
        if rows:
            sections.append(
                "<conversation_history>\n" + "\n".join(rows) + "\n</conversation_history>"
            )
    return "\n\n".join(sections)


@router.get("/skills")
async def list_skills(request: Request) -> JSONResponse:
    settings = request.app.state.settings
    registry = SkillRegistry.from_setting(settings.skills.root)
    skills = registry.scan()
    return JSONResponse(
        status_code=200,
        content={
            "success": True,
            "data": [_skill_payload(skill) for skill in skills],
            "root": str(registry.root),
            "request_id": request_id_context.get(),
        },
    )


@router.post("/agent/stream")
async def agent_stream(
    request: Request,
    payload: Annotated[AgentRunRequest, Body(...)],
) -> StreamingResponse:
    settings = request.app.state.settings
    registry = SkillRegistry.from_setting(settings.skills.root)
    all_skills = registry.scan()
    known = {skill.id for skill in all_skills}
    explicit = list(payload.skill_ids) + _known_skill_tokens(payload.query, known)

    try:
        resolution = create_chat_model(
            request,
            project_id=payload.project_id,
            user_id=payload.user_id,
            provider=payload.provider,
            model=payload.model,
        )
    except ProviderError as exc:
        raise provider_api_error(exc) from exc
    except RuntimeError as exc:
        raise ApiError(
            ErrorCode.INTERNAL_ERROR,
            "RAG model provider failed",
            status_code=502,
        ) from exc

    tool_capable = callable(getattr(resolution.model, "stream_turn", None))

    try:
        if explicit:
            skills = registry.select(
                query=payload.query,
                explicit=explicit,
                mode=payload.skill_mode,
                limit=settings.skills.auto_max_skills,
            )
        elif tool_capable:
            # CodeGPT-style progressive disclosure: the catalog lists every
            # skill and the model loads the matching SKILL.md with the read tool.
            skills = []
        else:
            skills = registry.select(
                query=payload.query,
                explicit=[],
                mode=payload.skill_mode,
                limit=settings.skills.auto_max_skills,
            )
    except SkillNotFoundError as exc:
        raise ApiError(ErrorCode.NOT_FOUND, str(exc), status_code=404) from exc

    skill_catalog = render_skill_catalog(all_skills) if tool_capable else None
    clean_query = _strip_skill_tokens(payload.query, [skill.id for skill in skills])
    system_prompt = _build_system_prompt(
        skills=skills,
        project_context=payload.project_context,
        history=[] if tool_capable else payload.history,
        max_file_chars=settings.skills.max_file_chars,
        max_history=settings.skills.history_max_messages,
        skill_catalog=skill_catalog,
    )
    agent_messages: list[dict[str, Any]] = [{"role": "system", "content": system_prompt}]
    if tool_capable:
        for message in payload.history:
            if message.role in {"user", "assistant"} and message.content.strip():
                agent_messages.append({"role": message.role, "content": message.content})
    agent_messages.append({"role": "user", "content": clean_query})

    workspace_root = _resolve_workspace_root(settings.agent.workspace_root)
    tool_context = ToolContext(
        workspace_root=workspace_root,
        skills_root=registry.root,
        allow_write=settings.agent.allow_write,
        max_result_chars=settings.agent.max_tool_result_chars,
        max_read_chars=settings.agent.max_read_chars,
    )
    max_steps = payload.max_steps or settings.agent.max_steps

    async def generate() -> AsyncGenerator[str, None]:
        started = time.perf_counter()
        trace = _Trace()
        answer_parts: list[str] = []

        # MCP client (tuỳ chọn): nạp tool từ các MCP server bên ngoài nếu bật.
        mcp_manager = getattr(request.app.state, "mcp_manager", None)
        mcp_specs: list[dict[str, Any]] = []
        if mcp_manager is not None and getattr(mcp_manager, "enabled", False):
            try:
                await asyncio.to_thread(mcp_manager.ensure_discovered)
                mcp_specs = mcp_manager.tool_schemas()
            except Exception:  # noqa: BLE001 - MCP is optional, never block chat
                logger.exception("mcp_discovery_failed")
                mcp_specs = []
            tool_context.mcp_manager = mcp_manager
        agent_tool_specs = [*TOOL_SPECS, *mcp_specs]

        yield _sse(
            "metadata",
            {
                "type": "metadata",
                "provider": resolution.provider,
                "model": resolution.model_name,
                "skills": [skill.id for skill in skills],
                "toolCapable": tool_capable,
                "tools": [spec["function"]["name"] for spec in agent_tool_specs] if tool_capable else [],
                "request_id": request_id_context.get(),
            },
        )

        if payload.include_thinking:
            if tool_capable and not explicit:
                selection = (
                    f"Đã cung cấp catalog {len(all_skills)} skill; model tự đọc skill phù hợp bằng tool read."
                    if all_skills
                    else "Không có skill nào; trả lời bằng ngữ cảnh project và tools."
                )
            else:
                selection = (
                    "Đã chọn skill: " + ", ".join(skill.id for skill in skills)
                    if skills
                    else "Không có skill nào khớp; trả lời bằng ngữ cảnh project."
                )
            trace.thinking("thinking-skill", selection + "\n")
            yield _sse("thinking_delta", {"type": "thinking_delta", "id": "thinking-skill", "text": selection})

        loaded: list[Skill] = []
        for index, skill in enumerate(skills, start=1):
            part_id = f"skill-{index}-{skill.id}"
            input_payload = {"skill": skill.id, "path": skill.path}
            trace.tool_start(part_id, "use_skill", input_payload)
            yield _sse(
                "tool_start",
                {
                    "type": "tool_start",
                    "id": part_id,
                    "name": "use_skill",
                    "input": input_payload,
                },
            )
            try:
                raw = (skill.directory / SKILL_FILE).read_text(encoding="utf-8")
            except (OSError, UnicodeDecodeError) as exc:
                message = f"Không đọc được {skill.path}: {exc}"
                trace.tool_result(part_id, status="error", output=message)
                yield _sse(
                    "tool_result",
                    {
                        "type": "tool_result",
                        "id": part_id,
                        "status": "error",
                        "output": message,
                        "meta": None,
                    },
                )
                continue
            loaded.append(skill)
            body_chars = len(raw)
            output = (
                f"Loaded {skill.path}\n"
                f"Name: {skill.name}\n"
                f"Description: {skill.description or '(no description)'}\n"
                f"Files: {skill.file_count} · {body_chars} chars"
            )
            meta = {
                "skillId": skill.id,
                "path": skill.path,
                "fileCount": skill.file_count,
                "chars": body_chars,
            }
            trace.tool_result(part_id, status="success", output=output, meta=meta)
            logger.info(
                "agent_skill_loaded",
                extra={
                    "extra_fields": {
                        "skill_id": skill.id,
                        "path": skill.path,
                        "chars": body_chars,
                        "project_id": payload.project_id,
                    }
                },
            )
            yield _sse(
                "tool_result",
                {
                    "type": "tool_result",
                    "id": part_id,
                    "status": "success",
                    "output": output,
                    "meta": meta,
                },
            )

        if payload.include_thinking:
            note = (
                f"Đã nạp {len(loaded)} skill từ skills/ · chuẩn bị câu trả lời."
                if loaded
                else "Chuẩn bị câu trả lời từ ngữ cảnh project."
            )
            trace.thinking("thinking-plan", note + "\n")
            yield _sse("thinking_delta", {"type": "thinking_delta", "id": "thinking-plan", "text": note})

        # Không bịa câu trả lời khi chưa có provider thật. Skill vẫn được nạp và
        # hiển thị trong stream/map, nhưng lượt chạy dừng bằng lỗi rõ ràng.
        if resolution.provider == "mock" and settings.app.env != "test":
            message = (
                "Chưa có LLM provider nào được kết nối cho project/user này. "
                "Skill đã được nạp thật từ skills/ nhưng cần cấu hình provider "
                "để sinh câu trả lời."
            )
            trace.fail(message)
            yield _sse(
                "error",
                {
                    "type": "error",
                    "message": message,
                    "parts": trace.parts,
                    "skills": [skill.id for skill in loaded],
                    "provider": resolution.provider,
                    "model": resolution.model_name,
                },
            )
            return

        done_event: dict[str, Any] = {}
        events = run_agent_loop(
            model=resolution.model,
            messages=agent_messages,
            tool_context=tool_context,
            max_steps=max_steps,
            tools=agent_tool_specs,
        )
        try:
            while True:
                if await request.is_disconnected():
                    break
                pending = asyncio.create_task(asyncio.to_thread(next, events, None))
                while True:
                    try:
                        event = await asyncio.wait_for(asyncio.shield(pending), timeout=15)
                        break
                    except TimeoutError:
                        yield ": ping\n\n"
                if event is None:
                    break
                event_type = event.get("type")
                if event_type == "text":
                    piece = str(event.get("text") or "")
                    if not piece:
                        continue
                    answer_parts.append(piece)
                    trace.delta("answer", "text", piece)
                    yield _sse("text_delta", {"type": "text_delta", "id": "answer", "text": piece})
                elif event_type == "reasoning":
                    piece = str(event.get("text") or "")
                    if not piece:
                        continue
                    trace.delta("thinking-model", "thinking", piece)
                    yield _sse(
                        "thinking_delta",
                        {"type": "thinking_delta", "id": "thinking-model", "text": piece},
                    )
                elif event_type == "tool_start":
                    part_id = str(event.get("id") or "")
                    name = str(event.get("name") or "")
                    raw_input = event.get("input")
                    tool_input: dict[str, Any] = raw_input if isinstance(raw_input, dict) else {}
                    trace.tool_start(part_id, name, tool_input)
                    yield _sse(
                        "tool_start",
                        {
                            "type": "tool_start",
                            "id": part_id,
                            "name": name,
                            "input": tool_input,
                        },
                    )
                elif event_type == "tool_result":
                    part_id = str(event.get("id") or "")
                    status = str(event.get("status") or "success")
                    output = str(event.get("output") or "")
                    raw_meta = event.get("meta")
                    tool_meta: dict[str, Any] | None = raw_meta if isinstance(raw_meta, dict) else None
                    trace.tool_result(part_id, status=status, output=output, meta=tool_meta)
                    yield _sse(
                        "tool_result",
                        {
                            "type": "tool_result",
                            "id": part_id,
                            "status": status,
                            "output": output,
                            "meta": tool_meta,
                        },
                    )
                elif event_type == "done":
                    done_event = event
        except ProviderError as exc:
            message = str(exc) or "Chat provider failed"
            trace.fail(message)
            yield _sse(
                "error",
                {
                    "type": "error",
                    "message": message,
                    "parts": trace.parts,
                    "provider": resolution.provider,
                    "model": resolution.model_name,
                },
            )
            return
        except Exception:  # noqa: BLE001 - stream boundary
            message = "Agent stream failed"
            trace.fail(message)
            yield _sse(
                "error",
                {
                    "type": "error",
                    "message": message,
                    "parts": trace.parts,
                    "provider": resolution.provider,
                    "model": resolution.model_name,
                },
            )
            return

        answer = "".join(answer_parts).strip()
        if not answer:
            message = "Chat provider returned an empty answer"
            trace.fail(message)
            yield _sse(
                "error",
                {
                    "type": "error",
                    "message": message,
                    "parts": trace.parts,
                    "provider": resolution.provider,
                    "model": resolution.model_name,
                },
            )
            return

        trace.finish()
        execution_time_ms = max(1, int(round((time.perf_counter() - started) * 1000)))
        yield _sse(
            "done",
            {
                "type": "done",
                "finish_reason": "stop",
                "execution_time_ms": execution_time_ms,
                "provider": resolution.provider,
                "model": resolution.model_name,
                "usage": usage_of(resolution),
                "skills": [skill.id for skill in loaded],
                "steps": done_event.get("steps", 0),
                "tool_calls": done_event.get("tool_calls", 0),
                "paused": bool(done_event.get("paused")),
                "parts": trace.parts,
            },
        )

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


__all__ = ["router"]
