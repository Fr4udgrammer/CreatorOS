package seeders

import (
	"context"
	"uuid"

	laravel "go.laravel.com"
	"go.laravel.com/db"
)

var All = []laravel.Seeder{
	{Name: "database", Run: database, WithoutEvents: true},
	{Name: "workspace", Run: workspace, WithoutEvents: true},
}

func workspace(ctx context.Context) error {
	defaultID := uuid.MustParse("00000000-0000-0000-0000-000000000001")
	if _, err := db.Exec(ctx, `
INSERT INTO tenants (id, name, slug)
VALUES (?, 'CreatorOS Workspace', 'default')
ON CONFLICT (id) DO NOTHING
`, defaultID); err != nil {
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
`, defaultID, defaultID)
	return err
}

func database(ctx context.Context) error {
	return workspace(ctx)
}
