"""Add AI provider configurations with encrypted credentials.

Revision ID: 0002_ai_providers
Revises: 0001_initial_schema
Create Date: 2026-12-15 10:45:00.000000
"""
from __future__ import annotations

from alembic import op

revision = "0002_ai_providers"
down_revision = "0001_initial_schema"
branch_labels = None
depends_on = None

UPGRADE_SQL = """
CREATE TABLE IF NOT EXISTS ai_provider_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  provider TEXT NOT NULL
    CHECK (provider IN ('openai', 'gemini', 'anthropic', 'ollama', 'openai_compatible')),
  display_name TEXT NOT NULL,
  model_name TEXT NOT NULL,
  base_url TEXT NOT NULL DEFAULT '',
  encrypted_api_key TEXT NOT NULL DEFAULT '',
  key_hint TEXT NOT NULL DEFAULT '',
  is_default BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_providers_tenant
  ON ai_provider_configs (tenant_id, is_active, is_default DESC, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_providers_tenant_default
  ON ai_provider_configs (tenant_id)
  WHERE is_default = true AND is_active = true;

ALTER TABLE jobs
  ADD COLUMN IF NOT EXISTS provider_config_id UUID REFERENCES ai_provider_configs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS provider_name TEXT;

ALTER TABLE agent_runs
  ADD COLUMN IF NOT EXISTS provider_config_id UUID REFERENCES ai_provider_configs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS provider_name TEXT;
"""

DOWNGRADE_SQL = """
ALTER TABLE agent_runs
  DROP COLUMN IF EXISTS provider_name,
  DROP COLUMN IF EXISTS provider_config_id;

ALTER TABLE jobs
  DROP COLUMN IF EXISTS provider_name,
  DROP COLUMN IF EXISTS provider_config_id;

DROP TABLE IF EXISTS ai_provider_configs CASCADE;
"""


def upgrade() -> None:
    op.execute(UPGRADE_SQL)


def downgrade() -> None:
    op.execute(DOWNGRADE_SQL)
