package migrations

import (
	"context"

	"go.laravel.com/db"
)

func createIntegrationsAndPlugins(ctx context.Context) error {
	_, err := db.Exec(ctx, `
CREATE TABLE IF NOT EXISTS channel_youtube_bindings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  youtube_channel_id TEXT NOT NULL DEFAULT '',
  youtube_handle TEXT NOT NULL DEFAULT '',
  default_privacy TEXT NOT NULL DEFAULT 'private'
    CHECK (default_privacy IN ('private', 'unlisted', 'public')),
  n8n_publish_webhook_url TEXT NOT NULL DEFAULT '',
  n8n_sync_webhook_url TEXT NOT NULL DEFAULT '',
  n8n_event_webhook_url TEXT NOT NULL DEFAULT '',
  encrypted_webhook_secret TEXT NOT NULL DEFAULT '',
  secret_hint TEXT NOT NULL DEFAULT '',
  sync_enabled BOOLEAN NOT NULL DEFAULT false,
  auto_publish_on_qc BOOLEAN NOT NULL DEFAULT false,
  stats_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, channel_id)
);

CREATE TABLE IF NOT EXISTS youtube_videos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
  topic_id UUID REFERENCES topics(id) ON DELETE SET NULL,
  project_id UUID REFERENCES video_projects(id) ON DELETE SET NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('published', 'reference')),
  youtube_video_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  privacy_status TEXT NOT NULL DEFAULT 'private'
    CHECK (privacy_status IN ('private', 'unlisted', 'public')),
  duration_seconds INTEGER,
  transcript_text TEXT NOT NULL DEFAULT '',
  chapters JSONB NOT NULL DEFAULT '[]'::jsonb,
  stats JSONB NOT NULL DEFAULT '{}'::jsonb,
  publish_status TEXT NOT NULL DEFAULT 'synced'
    CHECK (publish_status IN ('pending', 'uploaded', 'failed', 'synced')),
  published_at TIMESTAMPTZ,
  synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS plugins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN (
    'video_renderer', 'research_enrichment', 'asset_sourcing', 'tts_voice', 'post_publish'
  )),
  driver TEXT NOT NULL CHECK (driver IN (
    'hyperframes_brag', 'yt_dlp', 'ffmpeg', 'open_assets', 'http_webhook'
  )),
  endpoint_url TEXT NOT NULL DEFAULT '',
  encrypted_secret TEXT NOT NULL DEFAULT '',
  secret_hint TEXT NOT NULL DEFAULT '',
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  capabilities JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  is_default BOOLEAN NOT NULL DEFAULT false,
  last_health_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (last_health_status IN ('unknown', 'ok', 'error')),
  last_health_error TEXT,
  last_health_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, slug)
);

CREATE TABLE IF NOT EXISTS plugin_executions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plugin_id UUID REFERENCES plugins(id) ON DELETE SET NULL,
  plugin_name TEXT NOT NULL,
  job_id UUID REFERENCES jobs(id) ON DELETE SET NULL,
  project_id UUID REFERENCES video_projects(id) ON DELETE SET NULL,
  topic_id UUID REFERENCES topics(id) ON DELETE SET NULL,
  hook TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
  duration_ms INTEGER,
  input_summary TEXT,
  output_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
  event_name TEXT NOT NULL,
  target_url TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  response_status INTEGER,
  response_body TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_job_type_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_job_type_check CHECK (job_type IN (
  'topic_generate',
  'topic_research',
  'script_create',
  'script_revise',
  'production_plan',
  'plugin_render',
  'youtube_sync',
  'youtube_research_ingest',
  'youtube_publish'
));

CREATE INDEX IF NOT EXISTS idx_yt_bindings_tenant_channel ON channel_youtube_bindings (tenant_id, channel_id);
CREATE INDEX IF NOT EXISTS idx_yt_videos_tenant_created ON youtube_videos (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_yt_videos_project ON youtube_videos (tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_yt_videos_topic ON youtube_videos (tenant_id, topic_id);
CREATE INDEX IF NOT EXISTS idx_plugins_tenant_category ON plugins (tenant_id, category, is_enabled, is_default DESC);
CREATE INDEX IF NOT EXISTS idx_plugin_execs_tenant_started ON plugin_executions (tenant_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_tenant_created ON webhook_deliveries (tenant_id, created_at DESC);
`)
	return err
}
