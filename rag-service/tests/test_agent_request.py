from app.api.v1.agent import AgentRunRequest, _build_system_prompt


def test_history_with_empty_content_is_accepted() -> None:
    payload = AgentRunRequest.model_validate(
        {
            "query": "fix the build",
            "history": [
                {"role": "user", "content": "hello"},
                {"role": "assistant", "content": ""},
                {"role": "assistant", "content": "   "},
            ],
        }
    )

    assert [message.content for message in payload.history] == ["hello", "", "   "]


def test_blank_history_messages_are_skipped_in_prompt() -> None:
    payload = AgentRunRequest.model_validate(
        {
            "query": "fix the build",
            "history": [
                {"role": "user", "content": "hello"},
                {"role": "assistant", "content": ""},
            ],
        }
    )

    prompt = _build_system_prompt(
        skills=[],
        project_context=None,
        history=payload.history,
        max_file_chars=100,
        max_history=16,
    )

    assert "user: hello" in prompt
    assert "assistant: " not in prompt


def test_prompt_omits_history_section_when_all_messages_are_blank() -> None:
    payload = AgentRunRequest.model_validate(
        {
            "query": "fix the build",
            "history": [{"role": "assistant", "content": "  "}],
        }
    )

    prompt = _build_system_prompt(
        skills=[],
        project_context=None,
        history=payload.history,
        max_file_chars=100,
        max_history=16,
    )

    assert "<conversation_history>" not in prompt
