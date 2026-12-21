package models

import (
	"time"
	"uuid"

	"go.laravel.com/db"
	"go.laravel.com/numeric"
)

type TopicStatus string

const (
	TopicStatusIdea        TopicStatus = "idea"
	TopicStatusResearching TopicStatus = "researching"
	TopicStatusResearched  TopicStatus = "researched"
	TopicStatusScripted    TopicStatus = "scripted"
	TopicStatusArchived    TopicStatus = "archived"
)

type Topic struct {
	ID                  uuid.UUID        `json:"id"`
	TenantID            uuid.UUID        `json:"tenant_id"`
	ChannelID           uuid.UUID        `json:"channel_id"`
	Title               string           `json:"title"`
	Angle               string           `json:"angle"`
	AudiencePromise     *string          `json:"audience_promise"`
	Rationale           *string          `json:"rationale"`
	PriorityScore       *numeric.Decimal `json:"priority_score"`
	Status              TopicStatus      `json:"status" db:",default"`
	StatusBeforeArchive *TopicStatus     `json:"status_before_archive"`
	ArchivedAt          *time.Time       `json:"archived_at"`
	CreatedAt           time.Time        `json:"created_at" db:",default"`
	UpdatedAt           time.Time        `json:"updated_at" db:",default"`
}

type ResearchFact struct {
	Claim                  string `json:"claim"`
	Confidence             string `json:"confidence"`
	VerificationNeeded     bool   `json:"verification_needed"`
	SuggestedPrimarySource string `json:"suggested_primary_source"`
}

type ResearchSourceLead struct {
	PublisherOrInstitution string `json:"publisher_or_institution"`
	SearchQuery            string `json:"search_query"`
	WhyRelevant            string `json:"why_relevant"`
}

type Citation struct {
	Title string `json:"title"`
	URL   string `json:"url"`
}

type FactCheckStatus string

const (
	FactCheckNeedsVerification FactCheckStatus = "needs_human_verification"
	FactCheckVerified          FactCheckStatus = "verified"
	FactCheckFlagged           FactCheckStatus = "flagged"
)

type ResearchBrief struct {
	ID               uuid.UUID                     `json:"id"`
	TenantID         uuid.UUID                     `json:"tenant_id"`
	TopicID          uuid.UUID                     `json:"topic_id"`
	Summary          string                        `json:"summary"`
	KeyFacts         db.JSON[[]ResearchFact]       `json:"key_facts"`
	SourceLeads      db.JSON[[]ResearchSourceLead] `json:"source_leads"`
	Citations        db.JSON[[]Citation]           `json:"citations"`
	UncertaintyNotes db.JSON[[]string]             `json:"uncertainty_notes"`
	FactCheckStatus  FactCheckStatus               `json:"fact_check_status" db:",default"`
	VerifiedBy       *string                       `json:"verified_by"`
	VerifiedAt       *time.Time                    `json:"verified_at"`
	ModelName        *string                       `json:"model_name"`
	CreatedBy        *string                       `json:"created_by"`
	CreatedAt        time.Time                     `json:"created_at" db:",default"`
}
