package models

import (
	"time"
	"uuid"

	"go.laravel.com/db"
)

type YouTubePrivacy string

const (
	PrivacyPrivate  YouTubePrivacy = "private"
	PrivacyUnlisted YouTubePrivacy = "unlisted"
	PrivacyPublic   YouTubePrivacy = "public"
)

type ChannelYouTubeBinding struct {
	ID                     uuid.UUID               `json:"id"`
	TenantID               uuid.UUID               `json:"tenant_id"`
	ChannelID              uuid.UUID               `json:"channel_id"`
	YouTubeChannelID       string                  `json:"youtube_channel_id" db:"youtube_channel_id"`
	YouTubeHandle          string                  `json:"youtube_handle" db:"youtube_handle"`
	DefaultPrivacy         YouTubePrivacy          `json:"default_privacy" db:",default"`
	N8NPublishWebhookURL   string                  `json:"n8n_publish_webhook_url" db:"n8n_publish_webhook_url"`
	N8NSyncWebhookURL      string                  `json:"n8n_sync_webhook_url" db:"n8n_sync_webhook_url"`
	N8NEventWebhookURL     string                  `json:"n8n_event_webhook_url" db:"n8n_event_webhook_url"`
	EncryptedWebhookSecret string                  `json:"-"`
	SecretHint             string                  `json:"secret_hint"`
	SyncEnabled            bool                    `json:"sync_enabled" db:",default"`
	AutoPublishOnQC        bool                    `json:"auto_publish_on_qc" db:"auto_publish_on_qc,default"`
	StatsSnapshot          db.JSON[map[string]any] `json:"stats_snapshot"`
	LastSyncedAt           *time.Time              `json:"last_synced_at"`
	CreatedAt              time.Time               `json:"created_at" db:",default"`
	UpdatedAt              time.Time               `json:"updated_at" db:",default"`
}

func (ChannelYouTubeBinding) TableName() string {
	return "channel_youtube_bindings"
}

type PublicYouTubeBinding struct {
	ID                   uuid.UUID      `json:"id"`
	ChannelID            uuid.UUID      `json:"channel_id"`
	YouTubeChannelID     string         `json:"youtube_channel_id"`
	YouTubeHandle        string         `json:"youtube_handle"`
	DefaultPrivacy       YouTubePrivacy `json:"default_privacy"`
	N8NPublishWebhookURL string         `json:"n8n_publish_webhook_url"`
	N8NSyncWebhookURL    string         `json:"n8n_sync_webhook_url"`
	N8NEventWebhookURL   string         `json:"n8n_event_webhook_url"`
	HasWebhookSecret     bool           `json:"has_webhook_secret"`
	SecretHint           string         `json:"secret_hint"`
	SyncEnabled          bool           `json:"sync_enabled"`
	AutoPublishOnQC      bool           `json:"auto_publish_on_qc"`
	StatsSnapshot        map[string]any `json:"stats_snapshot"`
	LastSyncedAt         *time.Time     `json:"last_synced_at"`
	UpdatedAt            time.Time      `json:"updated_at"`
}

func (b ChannelYouTubeBinding) Public() PublicYouTubeBinding {
	stats := b.StatsSnapshot.V
	if stats == nil {
		stats = map[string]any{}
	}
	return PublicYouTubeBinding{
		ID:                   b.ID,
		ChannelID:            b.ChannelID,
		YouTubeChannelID:     b.YouTubeChannelID,
		YouTubeHandle:        b.YouTubeHandle,
		DefaultPrivacy:       b.DefaultPrivacy,
		N8NPublishWebhookURL: b.N8NPublishWebhookURL,
		N8NSyncWebhookURL:    b.N8NSyncWebhookURL,
		N8NEventWebhookURL:   b.N8NEventWebhookURL,
		HasWebhookSecret:     b.EncryptedWebhookSecret != "",
		SecretHint:           b.SecretHint,
		SyncEnabled:          b.SyncEnabled,
		AutoPublishOnQC:      b.AutoPublishOnQC,
		StatsSnapshot:        stats,
		LastSyncedAt:         b.LastSyncedAt,
		UpdatedAt:            b.UpdatedAt,
	}
}

type YouTubeVideo struct {
	ID              uuid.UUID               `json:"id"`
	TenantID        uuid.UUID               `json:"tenant_id"`
	ChannelID       *uuid.UUID              `json:"channel_id"`
	TopicID         *uuid.UUID              `json:"topic_id"`
	ProjectID       *uuid.UUID              `json:"project_id"`
	SourceKind      string                  `json:"source_kind"`
	YouTubeVideoID  string                  `json:"youtube_video_id" db:"youtube_video_id"`
	Title           string                  `json:"title"`
	URL             string                  `json:"url"`
	PrivacyStatus   YouTubePrivacy          `json:"privacy_status" db:",default"`
	DurationSeconds *int                    `json:"duration_seconds"`
	TranscriptText  string                  `json:"transcript_text"`
	Chapters        db.JSON[[]string]       `json:"chapters"`
	Stats           db.JSON[map[string]any] `json:"stats"`
	PublishStatus   string                  `json:"publish_status" db:",default"`
	PublishedAt     *time.Time              `json:"published_at"`
	SyncedAt        *time.Time              `json:"synced_at"`
	CreatedAt       time.Time               `json:"created_at" db:",default"`
	UpdatedAt       time.Time               `json:"updated_at" db:",default"`
}

func (YouTubeVideo) TableName() string {
	return "youtube_videos"
}

type PluginCategory string

const (
	PluginCategoryVideoRenderer      PluginCategory = "video_renderer"
	PluginCategoryResearchEnrichment PluginCategory = "research_enrichment"
	PluginCategoryAssetSourcing      PluginCategory = "asset_sourcing"
	PluginCategoryTTSVoice           PluginCategory = "tts_voice"
	PluginCategoryPostPublish        PluginCategory = "post_publish"
)

type PluginDriver string

const (
	DriverHyperFramesBrag PluginDriver = "hyperframes_brag"
	DriverYtDlp           PluginDriver = "yt_dlp"
	DriverFFmpeg          PluginDriver = "ffmpeg"
	DriverOpenAssets      PluginDriver = "open_assets"
	DriverElevenLabs      PluginDriver = "elevenlabs"
	DriverColabVideo      PluginDriver = "colab_video"
	DriverHTTPWebhook     PluginDriver = "http_webhook"
)

type PluginTemplate struct {
	Slug            string         `json:"slug"`
	Name            string         `json:"name"`
	Category        PluginCategory `json:"category"`
	Driver          PluginDriver   `json:"driver"`
	Description     string         `json:"description"`
	DefaultEndpoint string         `json:"default_endpoint"`
	Capabilities    []string       `json:"capabilities"`
	OpenSourceRepo  string         `json:"open_source_repo"`
	RequiresSecret  bool           `json:"requires_secret"`
}

var PluginCatalog = []PluginTemplate{
	{
		Slug:            "hyperframes-brag",
		Name:            "HyperFrames / Brag Renderer",
		Category:        PluginCategoryVideoRenderer,
		Driver:          DriverHyperFramesBrag,
		Description:     "Renders HTML/GSAP scenes into MP4 (16:9 or 9:16 Shorts) with Brag tone presets and auto-captions from your shot plan.",
		DefaultEndpoint: "http://media-runner:9100/plugins/hyperframes",
		Capabilities:    []string{"render_mp4", "brag_tones", "landscape_1080p", "vertical_shorts", "srt_captions"},
		OpenSourceRepo:  "https://github.com/hyperframes/hyperframes",
		RequiresSecret:  false,
	},
	{
		Slug:            "yt-dlp-research",
		Name:            "yt-dlp Research Ingest",
		Category:        PluginCategoryResearchEnrichment,
		Driver:          DriverYtDlp,
		Description:     "Extracts YouTube video metadata, chapters, captions, and transcripts into CreatorOS Research Briefs.",
		DefaultEndpoint: "http://media-runner:9100/plugins/ytdlp",
		Capabilities:    []string{"youtube_transcript", "chapter_extract", "video_stats"},
		OpenSourceRepo:  "https://github.com/yt-dlp/yt-dlp",
		RequiresSecret:  false,
	},
	{
		Slug:            "ffmpeg-packager",
		Name:            "FFmpeg Audio & Thumbnail Packager",
		Category:        PluginCategoryVideoRenderer,
		Driver:          DriverFFmpeg,
		Description:     "Stitches verified media clips, normalizes audio to -14 LUFS for YouTube, and extracts cover thumbnails.",
		DefaultEndpoint: "http://media-runner:9100/plugins/ffmpeg",
		Capabilities:    []string{"loudness_14_lufs", "stitch_clips", "extract_thumbnail"},
		OpenSourceRepo:  "https://ffmpeg.org",
		RequiresSecret:  false,
	},
	{
		Slug:            "wikimedia-pexels-assets",
		Name:            "Open License Asset Finder",
		Category:        PluginCategoryAssetSourcing,
		Driver:          DriverOpenAssets,
		Description:     "Searches Wikimedia Commons (CC/Public Domain) and optional Pexels API for license-ready scene B-roll.",
		DefaultEndpoint: "https://commons.wikimedia.org/w/api.php",
		Capabilities:    []string{"wikimedia_commons", "pexels_optional", "attribution_autofill"},
		OpenSourceRepo:  "https://www.mediawiki.org/wiki/API:Main_page",
		RequiresSecret:  false,
	},
	{
		Slug:            "elevenlabs-tts",
		Name:            "ElevenLabs Neural Voice",
		Category:        PluginCategoryTTSVoice,
		Driver:          DriverElevenLabs,
		Description:     "Studio-grade ElevenLabs voiceovers with exact word-level timestamps for karaoke captions. Uses your encrypted API key and Voice ID.",
		DefaultEndpoint: "https://api.elevenlabs.io",
		Capabilities:    []string{"neural_tts", "word_timestamps", "multilingual_v2", "custom_voices"},
		OpenSourceRepo:  "",
		RequiresSecret:  true,
	},
	{
		Slug:            "colab-video-server",
		Name:            "Google Colab GPU Video Server",
		Category:        PluginCategoryVideoRenderer,
		Driver:          DriverColabVideo,
		Description:     "Generates real AI video clips per scene using your Drive-hosted local model (HunyuanVideo, Wan2.1, CogVideoX, LTX-Video) on a Google Colab GPU, then composites voiceover and karaoke captions via Media Runner.",
		DefaultEndpoint: "",
		Capabilities:    []string{"colab_gpu", "hunyuan_video", "text_to_video", "scene_checkpointing", "captions_and_tts"},
		OpenSourceRepo:  "https://huggingface.co/hunyuanvideo-community/HunyuanVideo",
		RequiresSecret:  false,
	},
	{
		Slug:            "custom-http-plugin",
		Name:            "Custom Open-Source HTTP Plugin",
		Category:        PluginCategoryTTSVoice,
		Driver:          DriverHTTPWebhook,
		Description:     "Connect any open-source service (Kokoro TTS, Piper, WhisperX, Remotion, or n8n sub-workflow) via JSON + HMAC contract.",
		DefaultEndpoint: "http://host.docker.internal:9200",
		Capabilities:    []string{"health_check", "async_execute", "hmac_signed"},
		OpenSourceRepo:  "",
		RequiresSecret:  false,
	},
}

type Plugin struct {
	ID               uuid.UUID               `json:"id"`
	TenantID         uuid.UUID               `json:"tenant_id"`
	CreatedByUserID  *uuid.UUID              `json:"created_by_user_id"`
	Slug             string                  `json:"slug"`
	Name             string                  `json:"name"`
	Category         PluginCategory          `json:"category"`
	Driver           PluginDriver            `json:"driver"`
	EndpointURL      string                  `json:"endpoint_url"`
	EncryptedSecret  string                  `json:"-"`
	SecretHint       string                  `json:"secret_hint"`
	Config           db.JSON[map[string]any] `json:"config"`
	Capabilities     db.JSON[[]string]       `json:"capabilities"`
	IsEnabled        bool                    `json:"is_enabled" db:",default"`
	IsDefault        bool                    `json:"is_default" db:",default"`
	LastHealthStatus string                  `json:"last_health_status" db:",default"`
	LastHealthError  *string                 `json:"last_health_error"`
	LastHealthAt     *time.Time              `json:"last_health_at"`
	CreatedAt        time.Time               `json:"created_at" db:",default"`
	UpdatedAt        time.Time               `json:"updated_at" db:",default"`
}

func (Plugin) TableName() string {
	return "plugins"
}

type PublicPlugin struct {
	ID               uuid.UUID      `json:"id"`
	Slug             string         `json:"slug"`
	Name             string         `json:"name"`
	Category         PluginCategory `json:"category"`
	Driver           PluginDriver   `json:"driver"`
	EndpointURL      string         `json:"endpoint_url"`
	HasSecret        bool           `json:"has_secret"`
	SecretHint       string         `json:"secret_hint"`
	Config           map[string]any `json:"config"`
	Capabilities     []string       `json:"capabilities"`
	IsEnabled        bool           `json:"is_enabled"`
	IsDefault        bool           `json:"is_default"`
	LastHealthStatus string         `json:"last_health_status"`
	LastHealthError  *string        `json:"last_health_error"`
	LastHealthAt     *time.Time     `json:"last_health_at"`
	CreatedAt        time.Time      `json:"created_at"`
	UpdatedAt        time.Time      `json:"updated_at"`
}

func (p Plugin) Public() PublicPlugin {
	cfg := p.Config.V
	if cfg == nil {
		cfg = map[string]any{}
	}
	caps := p.Capabilities.V
	if caps == nil {
		caps = []string{}
	}
	return PublicPlugin{
		ID:               p.ID,
		Slug:             p.Slug,
		Name:             p.Name,
		Category:         p.Category,
		Driver:           p.Driver,
		EndpointURL:      p.EndpointURL,
		HasSecret:        p.EncryptedSecret != "",
		SecretHint:       p.SecretHint,
		Config:           cfg,
		Capabilities:     caps,
		IsEnabled:        p.IsEnabled,
		IsDefault:        p.IsDefault,
		LastHealthStatus: p.LastHealthStatus,
		LastHealthError:  p.LastHealthError,
		LastHealthAt:     p.LastHealthAt,
		CreatedAt:        p.CreatedAt,
		UpdatedAt:        p.UpdatedAt,
	}
}

type PluginExecution struct {
	ID             uuid.UUID               `json:"id"`
	TenantID       uuid.UUID               `json:"tenant_id"`
	PluginID       *uuid.UUID              `json:"plugin_id"`
	PluginName     string                  `json:"plugin_name"`
	JobID          *uuid.UUID              `json:"job_id"`
	ProjectID      *uuid.UUID              `json:"project_id"`
	TopicID        *uuid.UUID              `json:"topic_id"`
	Hook           string                  `json:"hook"`
	Status         string                  `json:"status"`
	DurationMS     *int                    `json:"duration_ms"`
	InputSummary   *string                 `json:"input_summary"`
	OutputMetadata db.JSON[map[string]any] `json:"output_metadata"`
	ErrorMessage   *string                 `json:"error_message"`
	StartedAt      time.Time               `json:"started_at" db:",default"`
	FinishedAt     *time.Time              `json:"finished_at"`
}

func (PluginExecution) TableName() string {
	return "plugin_executions"
}

type WebhookDelivery struct {
	ID             uuid.UUID               `json:"id"`
	TenantID       uuid.UUID               `json:"tenant_id"`
	ChannelID      *uuid.UUID              `json:"channel_id"`
	EventName      string                  `json:"event_name"`
	TargetURL      string                  `json:"target_url"`
	Payload        db.JSON[map[string]any] `json:"payload"`
	ResponseStatus *int                    `json:"response_status"`
	ResponseBody   *string                 `json:"response_body"`
	Status         string                  `json:"status" db:",default"`
	Attempts       int                     `json:"attempts" db:",default"`
	ErrorMessage   *string                 `json:"error_message"`
	DeliveredAt    *time.Time              `json:"delivered_at"`
	CreatedAt      time.Time               `json:"created_at" db:",default"`
}

func (WebhookDelivery) TableName() string {
	return "webhook_deliveries"
}
