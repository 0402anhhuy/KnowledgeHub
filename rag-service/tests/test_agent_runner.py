from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from typing import Any

from app.agent.runner import run_agent_loop
from app.agent.tools import ToolContext
from app.rag.tool_types import ModelTurn, ToolCall


class _ScriptedModel:
    provider = "test"
    model_name = "scripted"
    last_usage = None

    def __init__(self, turns: list[ModelTurn]) -> None:
        self.turns = list(turns)
        self.calls: list[dict[str, Any]] = []

    def stream_turn(
        self,
        messages: list[dict[str, Any]],
        *,
        tools: list[dict[str, Any]] | None = None,
    ) -> Iterator[dict[str, Any]]:
        self.calls.append({"messages": [*messages], "tools": tools})
        turn = self.turns.pop(0)
        if turn.content:
            yield {"type": "text", "text": turn.content}
        yield {"type": "turn", "turn": turn}


class _PlainModel:
    provider = "test"
    model_name = "plain"
    last_usage = None

    def stream(self, prompt: str, *, system_prompt: str | None = None, **kwargs: Any) -> Iterator[str]:
        assert prompt == "hello"
        assert system_prompt == "system"
        yield "plain "
        yield "answer"


def _context(tmp_path: Path) -> ToolContext:
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "hello.txt").write_text("hello world\n", encoding="utf-8")
    return ToolContext(workspace_root=workspace)


def test_agent_loop_executes_tool_calls_and_feeds_results_back(tmp_path: Path) -> None:
    model = _ScriptedModel(
        [
            ModelTurn(
                content="Checking the file. ",
                tool_calls=[ToolCall(id="call-1", name="read", arguments='{"path":"hello.txt"}')],
                finish_reason="tool_calls",
            ),
            ModelTurn(content="It contains hello world.", finish_reason="stop"),
        ]
    )

    events = list(
        run_agent_loop(
            model=model,
            messages=[{"role": "user", "content": "read hello.txt"}],
            tool_context=_context(tmp_path),
            max_steps=4,
        )
    )

    tool_start = next(event for event in events if event["type"] == "tool_start")
    tool_result = next(event for event in events if event["type"] == "tool_result")
    done = events[-1]

    assert tool_start["name"] == "read"
    assert tool_start["input"] == {"path": "hello.txt"}
    assert tool_result["status"] == "success"
    assert "hello world" in tool_result["output"]
    assert done["type"] == "done"
    assert done["steps"] == 2
    assert done["tool_calls"] == 1
    assert done["paused"] is False
    assert "It contains hello world." in done["answer"]

    second_call_messages = model.calls[1]["messages"]
    assistant = next(message for message in second_call_messages if message["role"] == "assistant")
    assert assistant["tool_calls"][0]["function"]["name"] == "read"
    tool_message = next(message for message in second_call_messages if message["role"] == "tool")
    assert tool_message["tool_call_id"] == "call-1"
    assert "hello world" in tool_message["content"]
    assert model.calls[0]["tools"] is not None


def test_agent_loop_falls_back_for_model_without_tool_support(tmp_path: Path) -> None:
    events = list(
        run_agent_loop(
            model=_PlainModel(),
            messages=[
                {"role": "system", "content": "system"},
                {"role": "user", "content": "hello"},
            ],
            tool_context=_context(tmp_path),
        )
    )

    assert [event.get("text") for event in events if event["type"] == "text"] == ["plain ", "answer"]
    assert events[-1]["answer"] == "plain answer"
    assert events[-1]["steps"] == 1


def test_agent_loop_pauses_at_max_steps(tmp_path: Path) -> None:
    looping_call = ToolCall(id="call-x", name="glob", arguments='{"pattern":"*"}')
    model = _ScriptedModel(
        [
            ModelTurn(tool_calls=[looping_call], finish_reason="tool_calls"),
            ModelTurn(tool_calls=[looping_call], finish_reason="tool_calls"),
        ]
    )

    events = list(
        run_agent_loop(
            model=model,
            messages=[{"role": "user", "content": "loop"}],
            tool_context=_context(tmp_path),
            max_steps=2,
        )
    )

    done = events[-1]
    assert done["paused"] is True
    assert done["steps"] == 2
    assert "Paused after 2" in done["answer"]
