package migrations

import (
	"context"

	"go.laravel.com/db"
)

func createCreatorOSSchema(ctx context.Context) error {
	_, err := db.Exec(ctx, `
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL DEFAULT '',
  password TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL DEFAULT '',
  remember_token VARCHAR(100),
  role TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'reviewer')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, email)
);

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS password TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS remember_token VARCHAR(100),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'reviewer')),
  last_used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  language VARCHAR(12) NOT NULL DEFAULT 'en',
  niche TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT '',
  style_guide TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS topics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  angle TEXT NOT NULL,
  audience_promise TEXT,
  rationale TEXT,
  priority_score NUMERIC(5,2),
  status TEXT NOT NULL DEFAULT 'idea'
    CHECK (status IN ('idea', 'researching', 'researched', 'scripted', 'archived')),
  status_before_archive TEXT
    CHECK (status_before_archive IS NULL OR status_before_archive IN ('idea', 'researching', 'researched', 'scripted')),
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS research_briefs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  topic_id UUID NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  summary TEXT NOT NULL,
  key_facts JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_leads JSONB NOT NULL DEFAULT '[]'::jsonb,
  citations JSONB NOT NULL DEFAULT '[]'::jsonb,
  uncertainty_notes JSONB NOT NULL DEFAULT '[]'::jsonb,
  fact_check_status TEXT NOT NULL DEFAULT 'needs_human_verification'
    CHECK (fact_check_status IN ('needs_human_verification', 'verified', 'flagged')),
  verified_by TEXT,
  verified_at TIMESTAMPTZ,
  model_name TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS scripts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  topic_id UUID NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  research_brief_id UUID REFERENCES research_briefs(id) ON DELETE SET NULL,
  parent_script_id UUID REFERENCES scripts(id) ON DELETE SET NULL,
  version_number INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  hook TEXT NOT NULL,
  outline JSONB NOT NULL DEFAULT '[]'::jsonb,
  narration TEXT NOT NULL,
  visual_directions JSONB NOT NULL DEFAULT '[]'::jsonb,
  estimated_duration_seconds INTEGER,
  status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('draft', 'pending_review', 'changes_requested', 'approved', 'rejected')),
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS video_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  topic_id UUID NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  script_id UUID NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'planning'
    CHECK (status IN ('planning', 'assets_pending', 'ready_to_render', 'rendering', 'draft_rendered', 'qc_failed', 'qc_passed')),
  shot_plan JSONB NOT NULL DEFAULT '[]'::jsonb,
  output_path TEXT,
  qc_report JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, script_id)
);

CREATE TABLE IF NOT EXISTS assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES video_projects(id) ON DELETE CASCADE,
  scene_number INTEGER NOT NULL CHECK (scene_number > 0),
  asset_type TEXT NOT NULL
    CHECK (asset_type IN ('video', 'image', 'audio', 'music', 'graphic', 'screen_recording', 'animation', 'other')),
  source_url TEXT NOT NULL,
  creator TEXT NOT NULL,
  license_name TEXT NOT NULL,
  attribution TEXT NOT NULL DEFAULT '',
  license_expires_at DATE,
  license_status TEXT NOT NULL DEFAULT 'needs_review'
    CHECK (license_status IN ('needs_review', 'verified', 'rejected')),
  license_checked_by TEXT,
  license_checked_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS approval_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'changes_requested', 'rejected')),
  reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewer TEXT NOT NULL DEFAULT 'system',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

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

CREATE TABLE IF NOT EXISTS jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL,
  job_type TEXT NOT NULL
    CHECK (job_type IN ('topic_generate', 'topic_research', 'script_create', 'script_revise', 'production_plan')),
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  provider_config_id UUID REFERENCES ai_provider_configs(id) ON DELETE SET NULL,
  provider_name TEXT,
  idempotency_key TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  cancel_requested BOOLEAN NOT NULL DEFAULT false,
  result JSONB,
  error_message TEXT,
  run_after TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS agent_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  job_id UUID REFERENCES jobs(id) ON DELETE SET NULL,
  provider_config_id UUID REFERENCES ai_provider_configs(id) ON DELETE SET NULL,
  provider_name TEXT,
  agent_name TEXT NOT NULL,
  entity_type TEXT,
  entity_id UUID,
  status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'cancelled')),
  model_name TEXT,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  total_tokens INTEGER,
  duration_ms INTEGER,
  input_summary TEXT,
  output_summary TEXT,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user', 'api_key', 'worker', 'cli')),
  actor_id TEXT,
  actor_label TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT,
  request_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_jobs_tenant_idempotency
  ON jobs (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_jobs_poll
  ON jobs (status, run_after, created_at)
  WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS idx_jobs_tenant_created ON jobs (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_topics_channel_created ON topics (tenant_id, channel_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scripts_topic_created ON scripts (tenant_id, topic_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scripts_status ON scripts (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_video_projects_topic_created ON video_projects (tenant_id, topic_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_assets_project_scene ON assets (tenant_id, project_id, scene_number, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_runs_tenant_started ON agent_runs (tenant_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant_created ON audit_logs (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_keys_tenant ON api_keys (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_providers_tenant
  ON ai_provider_configs (tenant_id, is_active, is_default DESC, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_providers_tenant_default
  ON ai_provider_configs (tenant_id)
  WHERE is_default = true AND is_active = true;
`)
	return err
}
