package models

import (
	"fmt"
	"strings"
	"time"
	"uuid"

	"go.laravel.com/date"
	"go.laravel.com/db"
)

type ProjectStatus string

const (
	ProjectPlanning      ProjectStatus = "planning"
	ProjectAssetsPending ProjectStatus = "assets_pending"
	ProjectReadyToRender ProjectStatus = "ready_to_render"
	ProjectRendering     ProjectStatus = "rendering"
	ProjectDraftRendered ProjectStatus = "draft_rendered"
	ProjectQCFailed      ProjectStatus = "qc_failed"
	ProjectQCPassed      ProjectStatus = "qc_passed"
)

type ProductionShot struct {
	Section             string   `json:"section"`
	NarrationCue        string   `json:"narration_cue"`
	VisualBrief         string   `json:"visual_brief"`
	SuggestedAssetType  string   `json:"suggested_asset_type"`
	DurationSeconds     int      `json:"duration_seconds"`
	OnScreenText        []string `json:"on_screen_text"`
	VisualSVG           string   `json:"visual_svg,omitempty"`
	VisualSummary       string   `json:"visual_summary,omitempty"`
	VisualBGTop         string   `json:"visual_bg_top,omitempty"`
	VisualBGBottom      string   `json:"visual_bg_bottom,omitempty"`
	VisualCaptionColor  string   `json:"visual_caption_color,omitempty"`
	VisualCaptionStroke string   `json:"visual_caption_stroke,omitempty"`
	VisualMotion        string   `json:"visual_motion,omitempty"`
	VisualFormat        string   `json:"visual_format,omitempty"`
	VisualTone          string   `json:"visual_tone,omitempty"`
	VisualModel         string   `json:"visual_model,omitempty"`
	VisualArtDirection  string   `json:"visual_art_direction,omitempty"`
	VisualClipPath      string   `json:"visual_clip_path,omitempty"`
	VisualClipPrompt    string   `json:"visual_clip_prompt,omitempty"`
	VisualClipModel     string   `json:"visual_clip_model,omitempty"`
	VisualClipFormat    string   `json:"visual_clip_format,omitempty"`
	VisualClipUpdatedAt string   `json:"visual_clip_updated_at,omitempty"`
}

type QCReport struct {
	Passed          bool     `json:"passed"`
	CheckedAt       string   `json:"checked_at,omitempty"`
	TotalScenes     int      `json:"total_scenes"`
	VerifiedScenes  int      `json:"verified_scenes"`
	TotalDurationS  int      `json:"total_duration_seconds"`
	ExpiringSoon    int      `json:"expiring_soon"`
	ExpiredAssets   int      `json:"expired_assets"`
	Warnings        []string `json:"warnings"`
	BlockingReasons []string `json:"blocking_reasons"`
}

type VideoProject struct {
	ID         uuid.UUID                 `json:"id"`
	TenantID   uuid.UUID                 `json:"tenant_id"`
	TopicID    uuid.UUID                 `json:"topic_id"`
	ScriptID   uuid.UUID                 `json:"script_id"`
	Status     ProjectStatus             `json:"status" db:",default"`
	ShotPlan   db.JSON[[]ProductionShot] `json:"shot_plan"`
	OutputPath *string                   `json:"output_path"`
	QCReport   db.JSON[QCReport]         `json:"qc_report"`
	CreatedAt  time.Time                 `json:"created_at" db:",default"`
	UpdatedAt  time.Time                 `json:"updated_at" db:",default"`
	Assets     []Asset                   `json:"assets" db:"-"`
}

type LicenseStatus string

const (
	LicenseNeedsReview LicenseStatus = "needs_review"
	LicenseVerified    LicenseStatus = "verified"
	LicenseRejected    LicenseStatus = "rejected"
)

type Asset struct {
	ID               uuid.UUID     `json:"id"`
	TenantID         uuid.UUID     `json:"tenant_id"`
	ProjectID        uuid.UUID     `json:"project_id"`
	SceneNumber      int           `json:"scene_number"`
	AssetType        string        `json:"asset_type"`
	SourceURL        string        `json:"source_url"`
	Creator          string        `json:"creator"`
	LicenseName      string        `json:"license_name"`
	Attribution      string        `json:"attribution"`
	LicenseExpiresAt *date.Date    `json:"license_expires_at"`
	LicenseStatus    LicenseStatus `json:"license_status" db:",default"`
	LicenseCheckedBy *string       `json:"license_checked_by"`
	LicenseCheckedAt *time.Time    `json:"license_checked_at"`
	Notes            string        `json:"notes"`
	CreatedAt        time.Time     `json:"created_at" db:",default"`
}

func BuildYouTubeChapters(shots []ProductionShot) string {
	if len(shots) == 0 {
		return ""
	}
	var lines []string
	elapsed := 0
	for _, s := range shots {
		mins := elapsed / 60
		secs := elapsed % 60
		title := strings.TrimSpace(s.Section)
		if title == "" {
			title = "Scene"
		}
		lines = append(lines, fmt.Sprintf("%02d:%02d %s", mins, secs, title))
		dur := s.DurationSeconds
		if dur <= 0 {
			dur = 5
		}
		elapsed += dur
	}
	return strings.Join(lines, "\n")
}

func BuildAttributionBlock(assets []Asset) string {
	var lines []string
	seen := map[string]bool{}
	for _, a := range assets {
		if a.LicenseStatus != LicenseVerified {
			continue
		}
		entry := strings.TrimSpace(a.Attribution)
		if entry == "" {
			entry = fmt.Sprintf("%s — %s (%s)", a.Creator, a.LicenseName, a.SourceURL)
		}
		if !seen[entry] {
			seen[entry] = true
			lines = append(lines, "- "+entry)
		}
	}
	return strings.Join(lines, "\n")
}
