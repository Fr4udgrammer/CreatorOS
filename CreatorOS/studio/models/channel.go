package models

import (
	"time"
	"uuid"
)

type Channel struct {
	ID         uuid.UUID `json:"id"`
	TenantID   uuid.UUID `json:"tenant_id"`
	Name       string    `json:"name"`
	Language   string    `json:"language"`
	Niche      string    `json:"niche"`
	Audience   string    `json:"audience"`
	StyleGuide string    `json:"style_guide"`
	CreatedAt  time.Time `json:"created_at" db:",default"`
	UpdatedAt  time.Time `json:"updated_at" db:",default"`
}
