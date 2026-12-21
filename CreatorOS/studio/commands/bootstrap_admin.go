package commands

import (
	"context"
	"errors"
	"flag"
	"strings"
	"uuid"

	"go.laravel.com/console"
	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/hash"
	"go.laravel.com/model"

	"app/models"
	"app/services"
	"app/support/audit"
)

type BootstrapAdmin struct {
	email    string
	password string
	fullName string
}

func (*BootstrapAdmin) Name() string { return "bootstrap-admin" }
func (*BootstrapAdmin) Description() string {
	return "Create or update the initial workspace admin account and default channel"
}

func (c *BootstrapAdmin) Flags(flags *flag.FlagSet) {
	flags.StringVar(&c.email, "email", "", "Admin email address")
	flags.StringVar(&c.password, "password", "", "Admin password (minimum 10 characters)")
	flags.StringVar(&c.fullName, "full-name", "Workspace Owner", "Full display name")
}

func (c *BootstrapAdmin) Run(ctx context.Context, out *console.Console) error {
	email := strings.ToLower(strings.TrimSpace(c.email))
	if email == "" || !strings.Contains(email, "@") {
		return errors.New("valid --email is required")
	}
	if len(c.password) < 10 {
		return errors.New("--password must be at least 10 characters")
	}

	tenantID := services.From(ctx).Settings.DefaultTenantID
	if err := ensureDefaultWorkspace(ctx, tenantID); err != nil {
		return err
	}

	pwHash, err := hash.Make(ctx, c.password)
	if err != nil {
		return err
	}

	now := date.Now(ctx)
	existing, err := model.Query[models.User]().
		WhereEq("tenant_id", tenantID).
		WhereRaw("lower(email) = ?", email).
		First(ctx)
	if err != nil && !db.IsNotFound(err) {
		return err
	}

	var userID uuid.UUID
	if existing.ID != uuid.Nil() {
		userID = existing.ID
		if err := model.Update(ctx, &existing, db.Values{
			"password":      pwHash,
			"password_hash": "",
			"role":          models.RoleAdmin,
			"is_active":     true,
			"full_name":     strings.TrimSpace(c.fullName),
			"updated_at":    now,
		}); err != nil {
			return err
		}
		out.Successf("Updated admin user: %s (%s)", email, userID)
	} else {
		userID = uuid.NewV7()
		user := models.User{
			ID:        userID,
			TenantID:  tenantID,
			Email:     email,
			FullName:  strings.TrimSpace(c.fullName),
			Password:  pwHash,
			Role:      models.RoleAdmin,
			IsActive:  true,
			CreatedAt: now,
			UpdatedAt: now,
		}
		if err := model.Create(ctx, &user); err != nil {
			return err
		}
		out.Successf("Created admin user: %s (%s)", email, userID)
	}

	uidStr := userID.String()
	entType := "user"
	_ = audit.Record(ctx, audit.Entry{
		TenantID:   tenantID,
		ActorType:  "cli",
		ActorID:    &uidStr,
		ActorLabel: "cli:" + email,
		Action:     "admin.bootstrapped",
		EntityType: &entType,
		EntityID:   &uidStr,
	})
	return nil
}

func ensureDefaultWorkspace(ctx context.Context, tenantID uuid.UUID) error {
	if _, err := db.Exec(ctx, `
INSERT INTO tenants (id, name, slug)
VALUES (?, 'CreatorOS Workspace', 'default')
ON CONFLICT (id) DO NOTHING
`, tenantID); err != nil {
		return err
	}

	_, err := db.Exec(ctx, `
INSERT INTO channels (id, tenant_id, name, language, niche, audience)
VALUES (
  ?, ?, 'Future Explained (development channel)', 'en',
  'Technology, science and business explainers',
  'Curious English-speaking adults'
)
ON CONFLICT (id) DO NOTHING
`, tenantID, tenantID)
	return err
}
