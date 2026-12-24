"""Dataclasses shared by tool-calling chat models and the agent loop."""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any, Protocol

from app.rag.types import LLMUsage


@dataclass(slots=True)
class ToolCall:
    """One function call requested by the model."""

    id: str
    name: str
    arguments: str = "{}"


@dataclass(slots=True)
class ModelTurn:
    """Final state of one streamed model response."""

    content: str = ""
    reasoning: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    finish_reason: str | None = None
    usage: LLMUsage | None = None


class ToolChatModel(Protocol):
    """A chat model that can stream a turn with optional tool schemas.

    ``stream_turn`` yields event dicts:
      {"type": "text", "text": ...}
      {"type": "reasoning", "text": ...}
      {"type": "turn", "turn": ModelTurn}
    """

    provider: str
    model_name: str
    last_usage: LLMUsage | None

    def stream_turn(
        self,
        messages: list[dict[str, Any]],
        *,
        tools: list[dict[str, Any]] | None = None,
    ) -> Iterator[dict[str, Any]]: ...


__all__ = ["ModelTurn", "ToolCall", "ToolChatModel"]
