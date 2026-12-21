from __future__ import annotations

from pydantic import BaseModel, Field


class ScriptOutlineSection(BaseModel):
    heading: str = Field(min_length=1)
    purpose: str = Field(min_length=1)


class VisualDirection(BaseModel):
    section: str = Field(min_length=1)
    visual: str = Field(min_length=1)


class ScriptResults(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    hook: str = Field(min_length=1, max_length=4000)
    outline: list[ScriptOutlineSection] = Field(min_length=1)
    narration: str = Field(min_length=1)
    visual_directions: list[VisualDirection] = Field(default_factory=list)
    estimated_duration_seconds: int = Field(ge=1, le=86400)


class ScriptUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    hook: str | None = Field(default=None, min_length=1, max_length=4000)
    narration: str | None = Field(default=None, min_length=1)
    estimated_duration_seconds: int | None = Field(default=None, ge=1, le=86400)


class ChangeRequest(BaseModel):
    notes: str = Field(min_length=1, max_length=4000)
