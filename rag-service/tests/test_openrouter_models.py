from __future__ import annotations

from app.rag.openrouter_models import (
    FREE_ROUTER_MODEL,
    OpenRouterModelCatalog,
    is_free_model_alias,
    parse_free_chat_models,
)

PAYLOAD = {
    "data": [
        {
            "id": "deepseek/deepseek-v4-flash-0731",
            "pricing": {"prompt": "0.00000006", "completion": "0.00000018"},
            "architecture": {"input_modalities": ["text"], "output_modalities": ["text"]},
        },
        {
            "id": "deepseek/deepseek-v4-flash-0731:free",
            "pricing": {"prompt": "0", "completion": "0"},
            "architecture": {"input_modalities": ["text"], "output_modalities": ["text"]},
        },
        {
            "id": "google/lyria-4",
            "pricing": {"prompt": "0", "completion": "0"},
            "architecture": {
                "input_modalities": ["text", "audio"],
                "output_modalities": ["text", "audio"],
            },
        },
        {
            "id": "z-ai/glm-5.3:free",
            "pricing": {"prompt": "0.0", "completion": "0.0"},
            "architecture": {"input_modalities": ["text"], "output_modalities": ["text"]},
        },
        {
            "id": "nvidia/nemotron-3.5-super-vl:free",
            "pricing": {"prompt": "0", "completion": "0"},
            "architecture": {
                "input_modalities": ["text", "image", "video"],
                "output_modalities": ["text"],
            },
        },
        {
            "id": FREE_ROUTER_MODEL,
            "pricing": {"prompt": "0", "completion": "0"},
            "architecture": {"input_modalities": ["text", "image"], "output_modalities": ["text"]},
        },
    ]
}


def test_parse_filters_free_text_chat_models() -> None:
    assert parse_free_chat_models(PAYLOAD) == [
        "deepseek/deepseek-v4-flash-0731:free",
        "z-ai/glm-5.3:free",
        "nvidia/nemotron-3.5-super-vl:free",
        FREE_ROUTER_MODEL,
    ]


def test_parse_ignores_invalid_payloads() -> None:
    assert parse_free_chat_models(None) == []
    assert parse_free_chat_models({"data": "nope"}) == []
    assert parse_free_chat_models({"data": [{"id": "x"}, "junk"]}) == []


def test_resolve_default_prefers_concrete_free_slug_and_caches() -> None:
    calls = {"count": 0}

    def fetcher() -> object:
        calls["count"] += 1
        return PAYLOAD

    catalog = OpenRouterModelCatalog(fetcher=fetcher, ttl_seconds=60)

    assert catalog.resolve_default("openrouter/free") == "deepseek/deepseek-v4-flash-0731:free"
    assert catalog.resolve_default("auto") == "deepseek/deepseek-v4-flash-0731:free"
    assert catalog.resolve_default(None) == "deepseek/deepseek-v4-flash-0731:free"
    assert calls["count"] == 1


def test_resolve_default_without_preferred_prefix_uses_first_concrete() -> None:
    payload = {
        "data": [
            {
                "id": FREE_ROUTER_MODEL,
                "pricing": {"prompt": "0", "completion": "0"},
                "architecture": {"input_modalities": ["text"], "output_modalities": ["text"]},
            },
            {
                "id": "acme/small:free",
                "pricing": {"prompt": "0", "completion": "0"},
                "architecture": {"input_modalities": ["text"], "output_modalities": ["text"]},
            },
        ]
    }
    catalog = OpenRouterModelCatalog(fetcher=lambda: payload)

    assert catalog.resolve_default("free") == "acme/small:free"


def test_resolve_default_passes_through_explicit_model() -> None:
    def fail() -> object:
        raise AssertionError("explicit model must not trigger discovery")

    catalog = OpenRouterModelCatalog(fetcher=fail)

    assert catalog.resolve_default("deepseek/deepseek-v4.1-flash") == "deepseek/deepseek-v4.1-flash"


def test_resolve_default_falls_back_to_router_alias_on_failure() -> None:
    def fail() -> object:
        raise OSError("network down")

    catalog = OpenRouterModelCatalog(fetcher=fail)

    assert catalog.resolve_default("openrouter/free") == FREE_ROUTER_MODEL


def test_free_model_alias_matching() -> None:
    assert is_free_model_alias("")
    assert is_free_model_alias("AUTO")
    assert is_free_model_alias("free")
    assert is_free_model_alias("openrouter/free")
    assert not is_free_model_alias("deepseek/deepseek-v4.1-flash")
