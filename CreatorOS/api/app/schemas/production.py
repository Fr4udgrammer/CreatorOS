from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.security import validate_public_http_url


class ProductionShot(BaseModel):
    section: str = Field(min_length=1, max_length=300)
    narration_cue: str = Field(min_length=1, max_length=2000)
    visual_brief: str = Field(min_length=1, max_length=3000)
    suggested_asset_type: Literal["video", "image", "graphic", "screen_recording", "animation"]
    duration_seconds: int = Field(ge=1, le=3600)
    on_screen_text: list[str] = Field(default_factory=list)


class ProductionPlan(BaseModel):
    shots: list[ProductionShot] = Field(min_length=1, max_length=100)


class AssetRequest(BaseModel):
    scene_number: int = Field(ge=1)
    asset_type: Literal[
        "video",
        "image",
        "audio",
        "music",
        "graphic",
        "screen_recording",
        "animation",
        "other",
    ]
    source_url: str = Field(min_length=8, max_length=2000)
    creator: str = Field(min_length=1, max_length=500)
    license_name: str = Field(min_length=1, max_length=500)
    attribution: str = Field(default="", max_length=2000)
    license_expires_at: date | None = None
    notes: str = Field(default="", max_length=2000)

    @field_validator("source_url")
    @classmethod
    def check_public_url(cls, value: str) -> str:
        return validate_public_http_url(value)
