export type Role = 'admin' | 'editor' | 'reviewer';

export interface User {
    id: string;
    tenant_id: string;
    email: string;
    full_name: string;
    role: Role;
    is_active: boolean;
    last_login_at: string | null;
    created_at: string;
}

export interface Channel {
    id: string;
    tenant_id: string;
    name: string;
    language: string;
    niche: string;
    audience: string;
    style_guide: string;
    created_at: string;
    updated_at: string;
}

export interface Topic {
    id: string;
    tenant_id: string;
    channel_id: string;
    title: string;
    angle: string;
    audience_promise: string | null;
    rationale: string | null;
    priority_score: string | null;
    status: 'idea' | 'researching' | 'researched' | 'scripted' | 'archived';
    status_before_archive: string | null;
    archived_at: string | null;
    created_at: string;
    updated_at: string;
}

export interface ResearchFact {
    claim: string;
    confidence: string;
    verification_needed: boolean;
    suggested_primary_source: string;
}

export interface ResearchSourceLead {
    publisher_or_institution: string;
    search_query: string;
    why_relevant: string;
}

export interface Citation {
    title: string;
    url: string;
}

export interface ResearchBrief {
    id: string;
    topic_id: string;
    summary: string;
    key_facts: ResearchFact[];
    source_leads: ResearchSourceLead[];
    citations: Citation[];
    uncertainty_notes: string[];
    fact_check_status: 'needs_human_verification' | 'verified' | 'flagged';
    verified_by: string | null;
    verified_at: string | null;
    model_name: string | null;
    created_by: string | null;
    created_at: string;
}

export interface ScriptOutlineSection {
    heading: string;
    purpose: string;
}

export interface VisualDirection {
    section: string;
    visual: string;
}

export interface Script {
    id: string;
    topic_id: string;
    research_brief_id: string | null;
    parent_script_id: string | null;
    version_number: number;
    title: string;
    hook: string;
    outline: ScriptOutlineSection[];
    narration: string;
    visual_directions: VisualDirection[];
    estimated_duration_seconds: number | null;
    status: 'draft' | 'pending_review' | 'changes_requested' | 'approved' | 'rejected';
    approved_by: string | null;
    approved_at: string | null;
    created_at: string;
    updated_at: string;
    revision_notes?: string | null;
}

export interface ProductionShot {
    section: string;
    narration_cue: string;
    visual_brief: string;
    suggested_asset_type: string;
    duration_seconds: number;
    on_screen_text: string[];
    visual_svg?: string;
    visual_summary?: string;
    visual_bg_top?: string;
    visual_bg_bottom?: string;
    visual_caption_color?: string;
    visual_caption_stroke?: string;
    visual_motion?: string;
    visual_format?: string;
    visual_tone?: string;
    visual_model?: string;
    visual_art_direction?: string;
    visual_clip_path?: string;
    visual_clip_prompt?: string;
    visual_clip_model?: string;
    visual_clip_format?: string;
    visual_clip_updated_at?: string;
}

export interface QCReport {
    passed: boolean;
    checked_at?: string;
    total_scenes: number;
    verified_scenes: number;
    total_duration_seconds: number;
    expiring_soon: number;
    expired_assets: number;
    warnings: string[];
    blocking_reasons: string[];
}

export interface Asset {
    id: string;
    project_id: string;
    scene_number: number;
    asset_type: string;
    source_url: string;
    creator: string;
    license_name: string;
    attribution: string;
    license_expires_at: string | null;
    license_status: 'needs_review' | 'verified' | 'rejected';
    license_checked_by: string | null;
    license_checked_at: string | null;
    notes: string;
    created_at: string;
}

export interface VideoProject {
    id: string;
    topic_id: string;
    script_id: string;
    status:
        | 'planning'
        | 'assets_pending'
        | 'ready_to_render'
        | 'rendering'
        | 'draft_rendered'
        | 'qc_failed'
        | 'qc_passed';
    shot_plan: ProductionShot[];
    output_path?: string | null;
    qc_report: QCReport;
    assets: Asset[];
    created_at: string;
    updated_at: string;
}

export interface CreatorJob {
    id: string;
    created_by: string;
    job_type: string;
    entity_type: string;
    entity_id: string;
    provider_name: string | null;
    status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
    attempts: number;
    max_attempts: number;
    cancel_requested: boolean;
    payload?: Record<string, unknown>;
    result: Record<string, unknown> | null;
    error_message: string | null;
    started_at: string | null;
    finished_at: string | null;
    created_at: string;
}

export interface TopicDetail {
    topic: Topic;
    research_brief: ResearchBrief | null;
    scripts: Script[];
    production_projects: VideoProject[];
    youtube_videos?: YouTubeVideo[];
    jobs: CreatorJob[];
}

export type YouTubePrivacy = 'private' | 'unlisted' | 'public';

export interface PublicYouTubeBinding {
    id: string;
    channel_id: string;
    youtube_channel_id: string;
    youtube_handle: string;
    default_privacy: YouTubePrivacy;
    n8n_publish_webhook_url: string;
    n8n_sync_webhook_url: string;
    n8n_event_webhook_url: string;
    has_webhook_secret: boolean;
    secret_hint: string;
    sync_enabled: boolean;
    auto_publish_on_qc: boolean;
    stats_snapshot: Record<string, unknown>;
    last_synced_at: string | null;
    updated_at: string;
}

export interface YouTubeVideo {
    id: string;
    channel_id: string | null;
    topic_id: string | null;
    project_id: string | null;
    source_kind: 'published' | 'reference';
    youtube_video_id: string;
    title: string;
    url: string;
    privacy_status: YouTubePrivacy;
    duration_seconds: number | null;
    transcript_text: string;
    chapters: string[];
    stats: Record<string, unknown>;
    publish_status: 'pending' | 'uploaded' | 'failed' | 'synced';
    published_at: string | null;
    synced_at: string | null;
    created_at: string;
}

export type PluginCategory = 'video_renderer' | 'research_enrichment' | 'asset_sourcing' | 'tts_voice' | 'post_publish';

export type PluginDriver =
    | 'hyperframes_brag'
    | 'yt_dlp'
    | 'ffmpeg'
    | 'open_assets'
    | 'elevenlabs'
    | 'colab_video'
    | 'http_webhook';

export interface PluginTemplate {
    slug: string;
    name: string;
    category: PluginCategory;
    driver: PluginDriver;
    description: string;
    default_endpoint: string;
    capabilities: string[];
    open_source_repo: string;
    requires_secret: boolean;
}

export interface PublicPlugin {
    id: string;
    slug: string;
    name: string;
    category: PluginCategory;
    driver: PluginDriver;
    endpoint_url: string;
    has_secret: boolean;
    secret_hint: string;
    config: Record<string, unknown>;
    capabilities: string[];
    is_enabled: boolean;
    is_default: boolean;
    last_health_status: 'unknown' | 'ok' | 'error';
    last_health_error: string | null;
    last_health_at: string | null;
    created_at: string;
    updated_at: string;
}

export interface PluginExecution {
    id: string;
    plugin_id: string | null;
    plugin_name: string;
    job_id: string | null;
    project_id: string | null;
    topic_id: string | null;
    hook: string;
    status: string;
    duration_ms: number | null;
    input_summary: string | null;
    error_message: string | null;
    started_at: string;
    finished_at: string | null;
}

export interface WebhookDelivery {
    id: string;
    channel_id: string | null;
    event_name: string;
    target_url: string;
    response_status: number | null;
    status: string;
    attempts: number;
    error_message: string | null;
    delivered_at: string | null;
    created_at: string;
}

export interface OpenAssetCandidate {
    title: string;
    asset_type: string;
    source_url: string;
    preview_url: string;
    creator: string;
    license_name: string;
    attribution: string;
    source: string;
}

export type ProviderKind = 'openai' | 'gemini' | 'anthropic' | 'ollama' | 'openai_compatible';

export interface ProviderCatalogMeta {
    label: string;
    requires_api_key: boolean;
    default_base_url: string;
    suggested_models: string[];
    supports_web_search: boolean;
}

export interface ProviderUsageStats {
    requests_today: number;
    tokens_today: number;
    failed_today: number;
    quota_errors_today: number;
    requests_30d: number;
    tokens_30d: number;
    prompt_tokens_30d: number;
    completion_tokens_30d: number;
    avg_latency_ms: number;
    last_used_at: string | null;
    last_status: string | null;
    last_error: string | null;
    limit_reached: boolean;
}

export interface ProviderUsageSummary {
    active_providers: number;
    disabled_providers: number;
    requests_today: number;
    tokens_today: number;
    failed_today: number;
    requests_30d: number;
    tokens_30d: number;
}

export interface PublicAIProvider {
    id: string;
    provider: ProviderKind;
    display_name: string;
    model_name: string;
    base_url: string;
    key_hint: string;
    has_api_key: boolean;
    supports_web_search: boolean;
    is_default: boolean;
    is_active: boolean;
    daily_request_limit: number | null;
    daily_token_limit: number | null;
    usage?: ProviderUsageStats | null;
    created_at: string;
    updated_at: string;
}

export interface AgentRun {
    id: string;
    job_id: string | null;
    provider_name: string | null;
    agent_name: string;
    entity_type: string | null;
    entity_id: string | null;
    status: string;
    model_name: string | null;
    prompt_tokens: number | null;
    completion_tokens: number | null;
    total_tokens: number | null;
    duration_ms: number | null;
    error_message: string | null;
    started_at: string;
    finished_at: string | null;
}

export interface AuditLog {
    id: string;
    actor_type: string;
    actor_label: string;
    action: string;
    entity_type: string | null;
    entity_id: string | null;
    metadata: Record<string, unknown>;
    ip_address: string | null;
    request_id: string | null;
    created_at: string;
}

export interface APIKey {
    id: string;
    name: string;
    key_prefix: string;
    role: Role;
    last_used_at: string | null;
    expires_at: string | null;
    revoked_at: string | null;
    created_at: string;
}

export interface TrendingCategory {
    slug: string;
    label: string;
    niche: string;
    audience: string;
    style_guide?: string;
    suggested_name?: string;
}

export interface TrendingSuggestion {
    title: string;
    niche: string;
    audience: string;
    category: string;
    source: string;
    live: boolean;
    traffic?: string;
    url?: string;
}

export interface TrendingFeed {
    category: string;
    categories: TrendingCategory[];
    suggestions: TrendingSuggestion[];
    live_count: number;
    updated_at: string;
}

export type SharedPageProps = {
    [key: string]: unknown;
    name: string;
    auth: {
        user: User | null;
    };
    active_jobs?: CreatorJob[];
};
