package models

import (
	"time"
	"uuid"

	"go.laravel.com/db"
)

type ScriptStatus string

const (
	ScriptDraft            ScriptStatus = "draft"
	ScriptPendingReview    ScriptStatus = "pending_review"
	ScriptChangesRequested ScriptStatus = "changes_requested"
	ScriptApproved         ScriptStatus = "approved"
	ScriptRejected         ScriptStatus = "rejected"
)

type ScriptOutlineSection struct {
	Heading string `json:"heading"`
	Purpose string `json:"purpose"`
}

type VisualDirection struct {
	Section string `json:"section"`
	Visual  string `json:"visual"`
}

type Script struct {
	ID                       uuid.UUID                       `json:"id"`
	TenantID                 uuid.UUID                       `json:"tenant_id"`
	TopicID                  uuid.UUID                       `json:"topic_id"`
	ResearchBriefID          *uuid.UUID                      `json:"research_brief_id"`
	ParentScriptID           *uuid.UUID                      `json:"parent_script_id"`
	VersionNumber            int                             `json:"version_number" db:",default"`
	Title                    string                          `json:"title"`
	Hook                     string                          `json:"hook"`
	Outline                  db.JSON[[]ScriptOutlineSection] `json:"outline"`
	Narration                string                          `json:"narration"`
	VisualDirections         db.JSON[[]VisualDirection]      `json:"visual_directions"`
	EstimatedDurationSeconds *int                            `json:"estimated_duration_seconds"`
	Status                   ScriptStatus                    `json:"status" db:",default"`
	ApprovedBy               *string                         `json:"approved_by"`
	ApprovedAt               *time.Time                      `json:"approved_at"`
	CreatedAt                time.Time                       `json:"created_at" db:",default"`
	UpdatedAt                time.Time                       `json:"updated_at" db:",default"`
	RevisionNotes            *string                         `json:"revision_notes,omitempty" db:"-"`
}

type ApprovalDecision string

const (
	DecisionApproved         ApprovalDecision = "approved"
	DecisionChangesRequested ApprovalDecision = "changes_requested"
	DecisionRejected         ApprovalDecision = "rejected"
)

type ApprovalEvent struct {
	ID         uuid.UUID        `json:"id"`
	TenantID   uuid.UUID        `json:"tenant_id"`
	EntityType string           `json:"entity_type"`
	EntityID   uuid.UUID        `json:"entity_id"`
	Decision   ApprovalDecision `json:"decision"`
	ReviewerID *uuid.UUID       `json:"reviewer_id"`
	Reviewer   string           `json:"reviewer"`
	Notes      *string          `json:"notes"`
	CreatedAt  time.Time        `json:"created_at" db:",default"`
}
