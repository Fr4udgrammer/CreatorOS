package migrations

import (
	"context"

	"go.laravel.com/db"
)

func addProviderUsageLimits(ctx context.Context) error {
	_, err := db.Exec(ctx, `
ALTER TABLE ai_provider_configs
  ADD COLUMN IF NOT EXISTS daily_request_limit INTEGER,
  ADD COLUMN IF NOT EXISTS daily_token_limit INTEGER;

CREATE INDEX IF NOT EXISTS idx_agent_runs_tenant_provider_started
  ON agent_runs (tenant_id, provider_config_id, started_at DESC);
`)
	return err
}
