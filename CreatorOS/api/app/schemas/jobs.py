from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel

JobStatus = Literal["queued", "running", "succeeded", "failed", "cancelled"]
JobType = Literal[
    "topic_generate",
    "topic_research",
    "script_create",
    "script_revise",
    "production_plan",
]


class JobResponse(BaseModel):
    id: UUID
    job_type: JobType
    entity_type: str
    entity_id: UUID
    provider_config_id: UUID | None = None
    provider_name: str | None = None
    status: JobStatus
    attempts: int
    max_attempts: int
    cancel_requested: bool
    result: dict[str, Any] | None = None
    error_message: str | None = None
    created_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None
