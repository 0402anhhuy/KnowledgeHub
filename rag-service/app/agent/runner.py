"""Streaming agent loop: model -> tool calls -> tool results -> model ...

The loop is provider-agnostic: any model exposing ``stream_turn(messages,
tools=...)`` can request tool calls; other models fall back to a single streamed
answer. Events are plain dicts so the API layer can map them to SSE frames.
"""

from __future__ import annotations

import json
from collections.abc import Iterable, Iterator
from typing import Any, cast

from app.agent.tools import (
    TOOL_SPECS,
    ToolContext,
    ToolOutcome,
    canonical_tool_name,
    execute_tool,
)
from app.rag.tool_types import ModelTurn

MAX_IDENTICAL_CALLS = 3


def _flatten_messages(messages: list[dict[str, Any]]) -> tuple[str, str]:
    system_parts: list[str] = []
    transcript: list[str] = []
    for message in messages:
        role = message.get("role")
        content = str(message.get("content") or "")
        if role == "system":
            if content.strip():
                system_parts.append(content)
        elif role == "user":
            if content.strip():
                transcript.append(content)
        elif role == "assistant" and content.strip():
            transcript.append(f"assistant: {content}")
        elif role == "tool" and content.strip():
            transcript.append(f"tool result: {content[:2000]}")
    return "\n\n".join(transcript), "\n\n".join(system_parts)


def _stream_model_turn(
    model: Any,
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]] | None,
) -> Iterator[dict[str, Any]]:
    stream_turn: Any = getattr(model, "stream_turn", None)
    if callable(stream_turn):
        events = cast(Iterable[dict[str, Any]], stream_turn(messages, tools=tools))
        yield from events
        return
    prompt, system_prompt = _flatten_messages(messages)
    answer = ""
    for piece in model.stream(prompt, system_prompt=system_prompt or None):
        if piece:
            answer += piece
            yield {"type": "text", "text": piece}
    yield {
        "type": "turn",
        "turn": ModelTurn(
            content=answer,
            finish_reason="stop",
            usage=getattr(model, "last_usage", None),
        ),
    }


def _parse_tool_input(arguments: str) -> dict[str, Any]:
    try:
        parsed = json.loads(arguments or "{}")
    except (TypeError, ValueError, json.JSONDecodeError):
        return {"raw": arguments}
    return parsed if isinstance(parsed, dict) else {"value": parsed}


def run_agent_loop(
    *,
    model: Any,
    messages: list[dict[str, Any]],
    tool_context: ToolContext,
    max_steps: int = 8,
    tools: list[dict[str, Any]] | None = None,
) -> Iterator[dict[str, Any]]:
    """Run the tool-calling loop and yield stream events.

    Events:
      {"type": "text", "text": ...}
      {"type": "reasoning", "text": ...}
      {"type": "tool_start", "id": ..., "name": ..., "input": {...}}
      {"type": "tool_result", "id": ..., "name": ..., "status": ..., "output": ..., "meta": {...}}
      {"type": "done", "answer": ..., "steps": ..., "tool_calls": ..., "paused": bool}
    """
    tool_specs = TOOL_SPECS if tools is None else tools
    supports_tools: bool = callable(getattr(model, "stream_turn", None))
    conversation: list[dict[str, Any]] = [*messages]
    answer_parts: list[str] = []
    call_counts: dict[str, int] = {}
    total_tool_calls = 0
    steps = 0
    paused = False
    limit = max(1, int(max_steps))

    for step in range(1, limit + 1):
        steps = step
        turn: ModelTurn | None = None
        for event in _stream_model_turn(
            model,
            conversation,
            tool_specs if supports_tools else None,
        ):
            event_type = event.get("type")
            if event_type == "text":
                text = str(event.get("text") or "")
                if text:
                    answer_parts.append(text)
                    yield {"type": "text", "text": text}
            elif event_type == "reasoning":
                text = str(event.get("text") or "")
                if text:
                    yield {"type": "reasoning", "text": text}
            elif event_type == "turn":
                candidate = event.get("turn")
                if isinstance(candidate, ModelTurn):
                    turn = candidate

        if turn is None:
            raise RuntimeError("Chat provider returned no response turn")
        if not turn.tool_calls or not supports_tools:
            break
        if turn.content.strip():
            answer_parts.append("\n")

        conversation.append(
            {
                "role": "assistant",
                "content": turn.content or "",
                "tool_calls": [
                    {
                        "id": call.id,
                        "type": "function",
                        "function": {"name": call.name, "arguments": call.arguments},
                    }
                    for call in turn.tool_calls
                ],
            }
        )
        for call_index, call in enumerate(turn.tool_calls, start=1):
            total_tool_calls += 1
            canonical = canonical_tool_name(call.name)
            signature = f"{canonical}|{call.arguments}"
            call_counts[signature] = call_counts.get(signature, 0) + 1
            part_id = f"tool-{step}-{call_index}-{call.id}"
            yield {
                "type": "tool_start",
                "id": part_id,
                "name": canonical,
                "input": _parse_tool_input(call.arguments),
            }
            if call_counts[signature] > MAX_IDENTICAL_CALLS:
                outcome = ToolOutcome(
                    False,
                    f"Tool execution failed: repeated identical call to {canonical} blocked",
                    {"repeated": True},
                )
            else:
                outcome = execute_tool(call.name, call.arguments, tool_context)
            yield {
                "type": "tool_result",
                "id": part_id,
                "name": canonical,
                "status": "success" if outcome.success else "error",
                "output": outcome.output,
                "meta": outcome.meta,
            }
            conversation.append(
                {
                    "role": "tool",
                    "tool_call_id": call.id,
                    "name": canonical,
                    "content": outcome.output,
                }
            )
    else:
        paused = True

    if paused:
        note = (
            f"\n\n[Paused after {limit} tool step(s) as a safety limit. "
            "Send 'continue' to resume the task.]"
        )
        answer_parts.append(note)
        yield {"type": "text", "text": note}

    yield {
        "type": "done",
        "answer": "".join(answer_parts).strip(),
        "steps": steps,
        "tool_calls": total_tool_calls,
        "paused": paused,
    }


__all__ = ["MAX_IDENTICAL_CALLS", "run_agent_loop"]
