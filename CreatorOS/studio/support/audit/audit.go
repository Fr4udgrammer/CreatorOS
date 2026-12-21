package audit

import (
	"context"
	"strings"
	"uuid"

	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/model"

	"app/models"
	"app/support/actor"
)

type Entry struct {
	TenantID   uuid.UUID
	ActorType  string
	ActorID    *string
	ActorLabel string
	Action     string
	EntityType *string
	EntityID   *string
	Metadata   map[string]any
	IPAddress  *string
	RequestID  *string
}

func Record(ctx context.Context, e Entry) error {
	meta := e.Metadata
	if meta == nil {
		meta = map[string]any{}
	}
	entry := models.AuditLog{
		ID:         uuid.NewV7(),
		TenantID:   e.TenantID,
		ActorType:  e.ActorType,
		ActorID:    e.ActorID,
		ActorLabel: e.ActorLabel,
		Action:     e.Action,
		EntityType: e.EntityType,
		EntityID:   e.EntityID,
		Metadata:   db.NewJSON(meta),
		IPAddress:  e.IPAddress,
		RequestID:  e.RequestID,
		CreatedAt:  date.Now(ctx),
	}
	return model.Create(ctx, &entry)
}

func ActorFromContext(ctx context.Context, user *models.User) actor.Actor {
	if a, ok := actor.From(ctx); ok {
		return a
	}
	if user != nil {
		if strings.HasPrefix(user.Email, "key:") {
			return actor.Actor{
				Type:  "api_key",
				ID:    user.ID.String(),
				Label: user.Email,
			}
		}
		return actor.Actor{
			Type:  "user",
			ID:    user.ID.String(),
			Label: user.Email,
		}
	}
	return actor.Actor{Type: "worker", Label: "system"}
}

func PtrString(s string) *string {
	cleaned := strings.TrimSpace(s)
	if cleaned == "" {
		return nil
	}
	return &cleaned
}
