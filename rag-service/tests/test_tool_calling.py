from __future__ import annotations

import json

from app.rag.factories.llm_factory import MockLLM, OpenAICompatibleChatModel


class _FakeHeaders:
    def get_content_type(self) -> str:
        return "text/event-stream"


class _FakeResponse:
    def __init__(self, lines: list[bytes]) -> None:
        self._lines = lines
        self.headers = _FakeHeaders()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def __iter__(self):
        return iter(self._lines)


def _sse(payload: dict) -> bytes:
    return f"data: {json.dumps(payload)}\n".encode()


def test_openai_stream_turn_aggregates_tool_call_deltas(monkeypatch) -> None:
    lines = [
        _sse({"choices": [{"delta": {"content": "Let me look. "}}]}),
        _sse(
            {
                "choices": [
                    {
                        "delta": {
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "id": "call_abc",
                                    "type": "function",
                                    "function": {"name": "read", "arguments": '{"path":'},
                                }
                            ]
                        }
                    }
                ]
            }
        ),
        _sse(
            {
                "choices": [
                    {
                        "delta": {
                            "tool_calls": [
                                {"index": 0, "function": {"arguments": ' "a.txt"}'}}
                            ]
                        }
                    }
                ]
            }
        ),
        _sse(
            {
                "choices": [{"delta": {}, "finish_reason": "tool_calls"}],
                "usage": {"prompt_tokens": 12, "completion_tokens": 4},
            }
        ),
        b"data: [DONE]\n",
    ]
    captured: dict = {}

    def fake_urlopen(request, timeout=60):
        captured["body"] = json.loads(request.data.decode("utf-8"))
        return _FakeResponse(lines)

    monkeypatch.setattr("app.rag.factories.llm_factory.urlopen", fake_urlopen)
    model = OpenAICompatibleChatModel(
        provider="groq",
        model_name="llama-3.3-70b-versatile",
        api_key="gsk-test",
        base_url="https://api.groq.com/openai/v1",
        temperature=0.2,
        max_tokens=1024,
        timeout=10,
        max_retries=0,
    )
    tools = [{"type": "function", "function": {"name": "read", "parameters": {}}}]
    events = list(
        model.stream_turn(
            [{"role": "user", "content": "read a.txt"}],
            tools=tools,
        )
    )

    assert captured["body"]["tools"] == tools
    assert captured["body"]["tool_choice"] == "auto"
    assert [event["text"] for event in events if event["type"] == "text"] == [
        "Let me look. "
    ]
    turn = events[-1]["turn"]
    assert turn.content == "Let me look. "
    assert turn.finish_reason == "tool_calls"
    assert len(turn.tool_calls) == 1
    call = turn.tool_calls[0]
    assert call.id == "call_abc"
    assert call.name == "read"
    assert json.loads(call.arguments) == {"path": "a.txt"}
    assert model.last_usage is not None
    assert model.last_usage.prompt_tokens == 12


def test_mock_llm_stream_turn_yields_text_and_turn() -> None:
    events = list(MockLLM().stream_turn([{"role": "user", "content": "hello"}]))

    assert any(event["type"] == "text" for event in events)
    assert events[-1]["type"] == "turn"
    assert events[-1]["turn"].content
