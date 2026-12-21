from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class ResearchFact(BaseModel):
    claim: str = Field(min_length=1)
    confidence: str = Field(pattern="^(high|medium|low)$")
    verification_needed: bool
    suggested_primary_source: str = ""


class ResearchSourceLead(BaseModel):
    publisher_or_institution: str = Field(min_length=1)
    search_query: str = Field(min_length=1)
    why_relevant: str = Field(min_length=1)


class ResearchResults(BaseModel):
    summary: str = Field(min_length=1)
    key_facts: list[ResearchFact] = Field(default_factory=list)
    source_leads: list[ResearchSourceLead] = Field(default_factory=list)
    uncertainty_notes: list[str] = Field(default_factory=list)


class ResearchVerifyRequest(BaseModel):
    fact_check_status: Literal["needs_human_verification", "verified", "flagged"]
