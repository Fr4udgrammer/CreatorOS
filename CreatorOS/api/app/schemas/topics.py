from __future__ import annotations

from uuid import UUID

from pydantic import BaseModel, Field


class TopicRequest(BaseModel):
    channel_id: UUID
    niche: str = Field(min_length=3, max_length=300)
    audience: str = Field(default="Curious English-speaking adults", max_length=300)
    count: int = Field(default=5, ge=1, le=10)
    provider_config_id: UUID | None = None


class GeneratedTopic(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    angle: str = Field(min_length=1, max_length=2000)
    audience_promise: str | None = Field(default=None, max_length=2000)
    rationale: str | None = Field(default=None, max_length=4000)
    priority_score: float = Field(ge=1, le=10)


class TopicResults(BaseModel):
    topics: list[GeneratedTopic] = Field(min_length=1)
