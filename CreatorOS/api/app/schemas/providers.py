from __future__ import annotations

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.security import validate_provider_base_url

ProviderType = Literal["openai", "gemini", "anthropic", "ollama", "openai_compatible"]

PROVIDER_CATALOG: dict[str, dict[str, object]] = {
    "openai": {
        "label": "OpenAI",
        "requires_api_key": True,
        "default_base_url": "",
        "suggested_models": ["gpt-4.1-mini", "gpt-4.1", "gpt-4o", "o4-mini"],
        "supports_web_search": True,
    },
    "gemini": {
        "label": "Google Gemini",
        "requires_api_key": True,
        "default_base_url": "https://generativelanguage.googleapis.com/v1beta",
        "suggested_models": ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
        "supports_web_search": True,
    },
    "anthropic": {
        "label": "Anthropic Claude",
        "requires_api_key": True,
        "default_base_url": "https://api.anthropic.com",
        "suggested_models": [
            "claude-sonnet-4-20250514",
            "claude-3-7-sonnet-20250219",
            "claude-3-5-haiku-20241022",
        ],
        "supports_web_search": True,
    },
    "ollama": {
        "label": "Ollama (Local)",
        "requires_api_key": False,
        "default_base_url": "http://host.docker.internal:11434",
        "suggested_models": ["llama3.1:8b", "qwen2.5:14b", "mistral:7b", "gemma3:12b"],
        "supports_web_search": False,
    },
    "openai_compatible": {
        "label": "OpenAI-Compatible (OpenRouter / Groq / LM Studio)",
        "requires_api_key": False,
        "default_base_url": "https://openrouter.ai/api/v1",
        "suggested_models": ["openai/gpt-4.1-mini", "anthropic/claude-sonnet-4", "llama-3.3-70b-versatile"],
        "supports_web_search": False,
    },
}


class ProviderCreateRequest(BaseModel):
    provider: ProviderType
    display_name: str = Field(min_length=2, max_length=100)
    model_name: str = Field(min_length=1, max_length=160)
    api_key: str = Field(default="", max_length=500)
    base_url: str = Field(default="", max_length=500)
    is_default: bool = True

    @field_validator("base_url")
    @classmethod
    def check_base_url(cls, value: str) -> str:
        return validate_provider_base_url(value)


class ProviderUpdateRequest(BaseModel):
    display_name: str | None = Field(default=None, min_length=2, max_length=100)
    model_name: str | None = Field(default=None, min_length=1, max_length=160)
    api_key: str | None = Field(default=None, max_length=500)
    base_url: str | None = Field(default=None, max_length=500)
    is_default: bool | None = None
    is_active: bool | None = None

    @field_validator("base_url")
    @classmethod
    def check_base_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_provider_base_url(value)


class ProviderModelListRequest(BaseModel):
    provider: ProviderType
    base_url: str = Field(default="", max_length=500)
    api_key: str = Field(default="", max_length=500)
    provider_id: UUID | None = None

    @field_validator("base_url")
    @classmethod
    def check_base_url(cls, value: str) -> str:
        return validate_provider_base_url(value)


class JobTriggerRequest(BaseModel):
    provider_config_id: UUID | None = None
