"""Build the chat model for a request: project/user provider first, env fallback."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, cast

from fastapi import Request

from app.core.provider_errors import ProviderError
from app.rag.factories.llm_factory import ChatModel, LLMFactory
from app.rag.openrouter_models import resolve_openrouter_model
from app.rag.provider_config import ProviderConfigClient


def _resolve_model_name(provider: str, model: str | None) -> str | None:
    """Turn OpenRouter free aliases into a live ``:free`` slug from its catalog."""
    if (provider or "").lower() == "openrouter":
        return resolve_openrouter_model(model)
    return model


@dataclass(frozen=True, slots=True)
class ChatModelResolution:
    model: ChatModel
    provider: str
    model_name: str
    resolved: bool


def create_chat_model(
    request: Request,
    *,
    project_id: str | None,
    user_id: str | None,
    provider: str | None = None,
    model: str | None = None,
) -> ChatModelResolution:
    settings = request.app.state.settings
    client: ProviderConfigClient | None = getattr(request.app.state, "provider_config", None)
    if client is not None and (project_id or user_id):
        resolved = client.resolve(
            project_id,
            user_id,
            "chat",
            provider=provider,
            model=model,
        )
        if resolved is not None:
            model_name = _resolve_model_name(resolved.provider, resolved.model)
            chat_model = LLMFactory.create(
                resolved.provider,
                model_name=model_name,
                temperature=settings.llm.temperature,
                max_tokens=settings.llm.max_tokens,
                timeout=settings.llm.request_timeout,
                max_retries=settings.llm.max_retries,
                retry_backoff_ms=settings.llm.retry_backoff_ms,
                api_key=resolved.api_key,
                base_url=resolved.base_url,
            )
            return ChatModelResolution(
                model=chat_model,
                provider=resolved.provider,
                model_name=chat_model.model_name,
                resolved=True,
            )

    if settings.app.env == "production" and settings.llm.provider == "mock":
        raise ProviderError(
            "auth",
            "No project or user provider is configured for this request",
        )

    env_provider = settings.llm.provider
    env_model = settings.llm.model
    if env_model == "mock-model":
        env_model = None
    env_api_key = settings.llm.api_key.get_secret_value()
    env_base_url = settings.llm.base_url

    requested_provider = (provider or "").strip().lower()
    if requested_provider and requested_provider != env_provider:
        provider_key = {
            "openrouter": settings.openrouter_api_key,
            "groq": settings.groq_api_key,
            "huggingface": settings.hf_token,
        }.get(requested_provider)
        provider_key_value = provider_key.get_secret_value().strip() if provider_key else ""
        if provider_key_value:
            env_provider = requested_provider
            env_api_key = provider_key_value
            env_base_url = None
            env_model = model
    elif requested_provider and model:
        env_model = model

    env_model = _resolve_model_name(env_provider, env_model)
    chat_model = LLMFactory.create(
        env_provider,
        model_name=env_model,
        temperature=settings.llm.temperature,
        max_tokens=settings.llm.max_tokens,
        timeout=settings.llm.request_timeout,
        max_retries=settings.llm.max_retries,
        retry_backoff_ms=settings.llm.retry_backoff_ms,
        api_key=env_api_key,
        base_url=env_base_url,
    )
    return ChatModelResolution(
        model=chat_model,
        provider=env_provider,
        model_name=chat_model.model_name,
        resolved=False,
    )


def usage_of(resolution: ChatModelResolution) -> dict[str, Any] | None:
    usage = getattr(resolution.model, "last_usage", None)
    if usage is None:
        return None
    return cast(dict[str, Any], usage.to_dict())


__all__ = ["ChatModelResolution", "create_chat_model", "usage_of"]
