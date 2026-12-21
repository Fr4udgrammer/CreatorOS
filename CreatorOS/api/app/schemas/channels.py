from __future__ import annotations

from pydantic import BaseModel, Field


class ChannelCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    language: str = Field(default="en", min_length=2, max_length=12)
    niche: str = Field(min_length=3, max_length=300)
    audience: str = Field(default="", max_length=300)
    style_guide: str = Field(default="", max_length=4000)


class ChannelUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    language: str | None = Field(default=None, min_length=2, max_length=12)
    niche: str | None = Field(default=None, min_length=3, max_length=300)
    audience: str | None = Field(default=None, max_length=300)
    style_guide: str | None = Field(default=None, max_length=4000)
