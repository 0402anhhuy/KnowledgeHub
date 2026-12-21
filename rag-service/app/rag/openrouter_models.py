"""Discover OpenRouter's zero-cost chat models at runtime.

OpenRouter rotates its ``:free`` model slugs, so we read the public
``/api/v1/models`` catalog and filter entries whose prompt/completion price is
zero instead of hard-coding a slug. Results are cached; any network failure
falls back to the stable ``openrouter/free`` router alias.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from collections.abc import Callable
from typing import Any
from urllib.request import Request, urlopen

logger = logging.getLogger(__name__)

OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"
FREE_ROUTER_MODEL = "openrouter/free"
FREE_MODEL_ALIASES = frozenset({"", "auto", "free", FREE_ROUTER_MODEL})
_PREFERRED_FREE_PREFIXES = ("deepseek/", "z-ai/", "qwen/", "google/gemma", "nvidia/", "openai/")


def is_free_model_alias(model: str | None) -> bool:
    return (model or "").strip().lower() in FREE_MODEL_ALIASES


def _is_free(entry: dict[str, Any]) -> bool:
    pricing = entry.get("pricing")
    if not isinstance(pricing, dict):
        return False
    raw_prompt = pricing.get("prompt")
    raw_completion = pricing.get("completion")
    if raw_prompt is None or raw_completion is None:
        return False
    try:
        prompt = float(raw_prompt)
        completion = float(raw_completion)
    except (TypeError, ValueError):
        return False
    return prompt == 0.0 and completion == 0.0


def _is_text_chat(entry: dict[str, Any]) -> bool:
    architecture = entry.get("architecture")
    if not isinstance(architecture, dict):
        return True
    outputs = architecture.get("output_modalities") or ["text"]
    inputs = architecture.get("input_modalities") or ["text"]
    # Chỉ nhận model trả lời bằng text thuần (loại model audio/image như Lyria).
    return bool(outputs) and all(modality == "text" for modality in outputs) and "text" in inputs


def parse_free_chat_models(payload: object) -> list[str]:
    """Return free text-chat model slugs from an OpenRouter ``/models`` payload."""
    if not isinstance(payload, dict):
        return []
    data = payload.get("data")
    if not isinstance(data, list):
        return []
    slugs: list[str] = []
    for entry in data:
        if not isinstance(entry, dict):
            continue
        model_id = str(entry.get("id") or "").strip()
        if not model_id or not _is_free(entry) or not _is_text_chat(entry):
            continue
        slugs.append(model_id)
    return slugs


class OpenRouterModelCatalog:
    """Cached view of OpenRouter free chat models."""

    def __init__(
        self,
        *,
        base_url: str = OPENROUTER_BASE_URL,
        ttl_seconds: int = 600,
        timeout_seconds: float = 5.0,
        fetcher: Callable[[], object] | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.ttl_seconds = max(0, ttl_seconds)
        self.timeout_seconds = timeout_seconds
        self._fetcher = fetcher
        self._lock = threading.Lock()
        self._cached: tuple[float, list[str]] | None = None

    def free_chat_models(self) -> list[str]:
        now = time.monotonic()
        with self._lock:
            if self._cached is not None and self._cached[0] > now:
                return list(self._cached[1])
        slugs = self._fetch_free_models()
        if slugs:
            with self._lock:
                self._cached = (now + self.ttl_seconds, slugs)
        return list(slugs)

    def resolve_default(self, model: str | None = None) -> str:
        """Pick a concrete free slug; explicit non-alias models pass through."""
        requested = (model or "").strip()
        if not is_free_model_alias(requested):
            return requested
        free_models = self.free_chat_models()
        for prefix in _PREFERRED_FREE_PREFIXES:
            for slug in free_models:
                lowered = slug.lower()
                if lowered.startswith(prefix) and not lowered.startswith("~"):
                    return slug
        concrete = [slug for slug in free_models if slug != FREE_ROUTER_MODEL]
        if concrete:
            return concrete[0]
        return FREE_ROUTER_MODEL

    def _fetch_free_models(self) -> list[str]:
        try:
            payload = self._fetcher() if self._fetcher else self._fetch_payload()
        except Exception as exc:  # noqa: BLE001 - discovery must never break chat
            logger.warning(
                "openrouter_model_discovery_failed",
                extra={"extra_fields": {"error": type(exc).__name__}},
            )
            return []
        return parse_free_chat_models(payload)

    def _fetch_payload(self) -> object:
        request = Request(f"{self.base_url}/models", headers={"Accept": "application/json"})
        with urlopen(request, timeout=self.timeout_seconds) as response:
            return json.loads(response.read().decode("utf-8-sig"))


_default_catalog: OpenRouterModelCatalog | None = None
_default_lock = threading.Lock()


def get_openrouter_catalog() -> OpenRouterModelCatalog:
    global _default_catalog
    if _default_catalog is None:
        with _default_lock:
            if _default_catalog is None:
                _default_catalog = OpenRouterModelCatalog()
    return _default_catalog


def resolve_openrouter_model(model: str | None = None) -> str:
    return get_openrouter_catalog().resolve_default(model)


__all__ = [
    "FREE_MODEL_ALIASES",
    "FREE_ROUTER_MODEL",
    "OPENROUTER_BASE_URL",
    "OpenRouterModelCatalog",
    "get_openrouter_catalog",
    "is_free_model_alias",
    "parse_free_chat_models",
    "resolve_openrouter_model",
]
