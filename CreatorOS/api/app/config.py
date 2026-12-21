from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_DEV_JWT_DEFAULT = "dev-insecure-jwt-secret-change-in-production-32chars"
_DEV_PEPPER_DEFAULT = "dev-insecure-pepper-change-in-production"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: Literal["development", "staging", "production", "test"] = "development"
    database_url: str = "postgresql://creatoros:creatoros_dev@postgres:5432/creatoros"
    db_pool_min_size: int = Field(default=2, ge=1, le=20)
    db_pool_max_size: int = Field(default=20, ge=2, le=100)

    jwt_secret_key: str = _DEV_JWT_DEFAULT
    api_key_pepper: str = _DEV_PEPPER_DEFAULT
    ai_credentials_encryption_key: str = ""
    access_token_ttl_minutes: int = Field(default=15, ge=5, le=120)
    refresh_token_ttl_days: int = Field(default=14, ge=1, le=90)
    cookie_secure: bool = False
    allow_insecure_cookies: bool = False

    cors_origins: list[str] = Field(
        default_factory=lambda: ["http://127.0.0.1:8001", "http://localhost:8001"]
    )
    enable_api_docs: bool | None = None

    openai_api_key: str = ""
    openai_model: str = "gpt-4.1-mini"
    openai_timeout_seconds: int = Field(default=120, ge=10, le=600)
    worker_poll_interval_seconds: float = Field(default=1.5, ge=0.2, le=30.0)

    default_tenant_id: str = "00000000-0000-0000-0000-000000000001"
    rate_limit_default: str = "120/minute"
    rate_limit_auth: str = "10/minute"
    rate_limit_ai: str = "20/minute"
    log_level: str = "INFO"
    static_version: str = "20261215"

    @model_validator(mode="after")
    def validate_production_constraints(self) -> Settings:
        if self.app_env == "production":
            if self.jwt_secret_key == _DEV_JWT_DEFAULT or len(self.jwt_secret_key) < 32:
                raise ValueError(
                    "JWT_SECRET_KEY must be set to a random >=32-character secret in production"
                )
            if self.api_key_pepper == _DEV_PEPPER_DEFAULT or len(self.api_key_pepper) < 16:
                raise ValueError(
                    "API_KEY_PEPPER must be set to a random >=16-character secret in production"
                )
            if "*" in self.cors_origins:
                raise ValueError("CORS_ORIGINS cannot contain wildcard '*' in production")
            if not self.allow_insecure_cookies:
                self.cookie_secure = True
        return self

    @property
    def docs_enabled(self) -> bool:
        if self.enable_api_docs is not None:
            return self.enable_api_docs
        return self.app_env != "production"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
