package commands

import (
	"context"
	"errors"
	"flag"
	"strings"
	"uuid"

	"go.laravel.com/console"
	"go.laravel.com/date"
	"go.laravel.com/model"

	"app/models"
	"app/services"
	"app/support/audit"
	"app/support/security"
)

type CreateAPIKey struct {
	name string
	role string
}

func (*CreateAPIKey) Name() string        { return "create-api-key" }
func (*CreateAPIKey) Description() string { return "Create a hashed API key for n8n or automation" }

func (c *CreateAPIKey) Flags(flags *flag.FlagSet) {
	flags.StringVar(&c.name, "name", "", "Key label (e.g. n8n-prod)")
	flags.StringVar(&c.role, "role", "editor", "RBAC role: admin, editor, or reviewer")
}

func (c *CreateAPIKey) Run(ctx context.Context, out *console.Console) error {
	name := strings.TrimSpace(c.name)
	if len(name) < 2 {
		return errors.New("--name must be at least 2 characters")
	}
	role := models.Role(strings.TrimSpace(c.role))
	if role != models.RoleAdmin && role != models.RoleEditor && role != models.RoleReviewer {
		return errors.New("--role must be one of: admin, editor, reviewer")
	}

	svc := services.From(ctx)
	tenantID := svc.Settings.DefaultTenantID
	if err := ensureDefaultWorkspace(ctx, tenantID); err != nil {
		return err
	}

	rawKey, prefix, keyHash, err := security.GenerateAPIKey(svc.Settings.APIKeyPepper)
	if err != nil {
		return err
	}

	keyID := uuid.NewV7()
	apiKey := models.APIKey{
		ID:        keyID,
		TenantID:  tenantID,
		Name:      name,
		KeyPrefix: prefix,
		KeyHash:   keyHash,
		Role:      role,
		CreatedAt: date.Now(ctx),
	}
	if err := model.Create(ctx, &apiKey); err != nil {
		return err
	}

	idStr := keyID.String()
	entType := "api_key"
	_ = audit.Record(ctx, audit.Entry{
		TenantID:   tenantID,
		ActorType:  "cli",
		ActorID:    &idStr,
		ActorLabel: "cli:key:" + name,
		Action:     "api_key.created",
		EntityType: &entType,
		EntityID:   &idStr,
		Metadata:   map[string]any{"role": role, "prefix": prefix},
	})

	out.Line("API Key created (store securely; shown once):")
	out.Line(rawKey)
	return nil
}
