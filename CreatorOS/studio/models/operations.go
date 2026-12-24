package models

import (
	"strings"
	"time"
	"uuid"

	"go.laravel.com/db"
)

type ProviderKind string

const (
	ProviderOpenAI           ProviderKind = "openai"
	ProviderGemini           ProviderKind = "gemini"
	ProviderAnthropic        ProviderKind = "anthropic"
	ProviderOllama           ProviderKind = "ollama"
	ProviderOpenAICompatible ProviderKind = "openai_compatible"
)

type ProviderCatalogMeta struct {
	Label             string   `json:"label"`
	RequiresAPIKey    bool     `json:"requires_api_key"`
	DefaultBaseURL    string   `json:"default_base_url"`
	SuggestedModels   []string `json:"suggested_models"`
	SupportsWebSearch bool     `json:"supports_web_search"`
}

var ProviderCatalog = map[ProviderKind]ProviderCatalogMeta{
	ProviderOpenAI: {
		Label:             "OpenAI",
		RequiresAPIKey:    true,
		DefaultBaseURL:    "",
		SuggestedModels:   []string{"gpt-4.1-mini", "gpt-4.1", "gpt-4o", "o4-mini"},
		SupportsWebSearch: true,
	},
	ProviderGemini: {
		Label:             "Google Gemini",
		RequiresAPIKey:    true,
		DefaultBaseURL:    "https://generativelanguage.googleapis.com/v1beta",
		SuggestedModels:   []string{"gemini-4-hydrogen", "gemini-4-neon", "gemini-3.8-flash", "gemini-3.5-flash-lite"},
		SupportsWebSearch: true,
	},
	ProviderAnthropic: {
		Label:             "Anthropic Claude",
		RequiresAPIKey:    true,
		DefaultBaseURL:    "https://api.anthropic.com",
		SuggestedModels:   []string{"claude-sonnet-4-20250514", "claude-3-7-sonnet-20250219", "claude-3-5-haiku-20241022"},
		SupportsWebSearch: true,
	},
	ProviderOllama: {
		Label:             "Ollama (Local)",
		RequiresAPIKey:    false,
		DefaultBaseURL:    "http://host.docker.internal:11434",
		SuggestedModels:   []string{"llama3.1:8b", "qwen2.5:14b", "mistral:7b", "gemma3:12b"},
		SupportsWebSearch: false,
	},
	ProviderOpenAICompatible: {
		Label:             "OpenAI-Compatible (OpenRouter / Groq / LM Studio / Colab)",
		RequiresAPIKey:    false,
		DefaultBaseURL:    "https://openrouter.ai/api/v1",
		SuggestedModels:   []string{"openai/gpt-4.1-mini", "anthropic/claude-sonnet-4", "llama-3.3-70b-versatile"},
		SupportsWebSearch: false,
	},
}

func SupportsWebSearch(provider ProviderKind, modelName string) bool {
	meta, ok := ProviderCatalog[provider]
	if !ok || !meta.SupportsWebSearch || !SupportsStructuredOutput(provider, modelName) {
		return false
	}
	name := strings.ToLower(strings.TrimSpace(modelName))
	switch provider {
	case ProviderGemini:
		return strings.HasPrefix(name, "gemini-")
	case ProviderAnthropic:
		return strings.HasPrefix(name, "claude-")
	case ProviderOpenAI:
		return true
	}
	return false
}

func SupportsStructuredOutput(provider ProviderKind, modelName string) bool {
	name := strings.ToLower(strings.TrimSpace(modelName))
	if name == "" {
		return false
	}
	switch provider {
	case ProviderOpenAI:
		for _, unsupported := range []string{"embedding", "moderation", "whisper", "tts", "dall-e", "gpt-image", "realtime"} {
			if strings.Contains(name, unsupported) {
				return false
			}
		}
		return strings.HasPrefix(name, "gpt-") || strings.HasPrefix(name, "o1") || strings.HasPrefix(name, "o3") || strings.HasPrefix(name, "o4")
	case ProviderGemini:
		for _, unsupported := range []string{"embedding", "imagen", "veo", "tts", "audio", "robotics", "computer-use", "deep-research", "-image"} {
			if strings.Contains(name, unsupported) {
				return false
			}
		}
		if strings.HasPrefix(name, "gemini-2.0-") ||
			name == "gemini-2.5-pro" || strings.HasPrefix(name, "gemini-2.5-pro-") ||
			name == "gemini-2.5-flash" || strings.HasPrefix(name, "gemini-2.5-flash-preview-") ||
			name == "gemini-2.5-flash-lite-preview-09-2025" {
			return false
		}
		return strings.HasPrefix(name, "gemini-") || strings.HasPrefix(name, "gemma-")
	case ProviderAnthropic:
		return strings.HasPrefix(name, "claude-")
	case ProviderOllama, ProviderOpenAICompatible:
		return true
	default:
		return false
	}
}

type AIProviderConfig struct {
	ID                uuid.UUID    `json:"id"`
	TenantID          uuid.UUID    `json:"tenant_id"`
	CreatedByUserID   *uuid.UUID   `json:"created_by_user_id"`
	Provider          ProviderKind `json:"provider"`
	DisplayName       string       `json:"display_name"`
	ModelName         string       `json:"model_name"`
	BaseURL           string       `json:"base_url"`
	EncryptedAPIKey   string       `json:"-"`
	KeyHint           string       `json:"key_hint"`
	IsDefault         bool         `json:"is_default"`
	IsActive          bool         `json:"is_active"`
	DailyRequestLimit *int         `json:"daily_request_limit"`
	DailyTokenLimit   *int         `json:"daily_token_limit"`
	CreatedAt         time.Time    `json:"created_at" db:",default"`
	UpdatedAt         time.Time    `json:"updated_at" db:",default"`
}

func (AIProviderConfig) TableName() string {
	return "ai_provider_configs"
}

type ProviderUsageStats struct {
	RequestsToday       int        `json:"requests_today"`
	TokensToday         int64      `json:"tokens_today"`
	FailedToday         int        `json:"failed_today"`
	QuotaErrorsToday    int        `json:"quota_errors_today"`
	Requests30d         int        `json:"requests_30d"`
	Tokens30d           int64      `json:"tokens_30d"`
	PromptTokens30d     int64      `json:"prompt_tokens_30d"`
	CompletionTokens30d int64      `json:"completion_tokens_30d"`
	AvgLatencyMS        int        `json:"avg_latency_ms"`
	LastUsedAt          *time.Time `json:"last_used_at"`
	LastStatus          *string    `json:"last_status"`
	LastError           *string    `json:"last_error"`
	LimitReached        bool       `json:"limit_reached"`
}

type PublicAIProvider struct {
	ID                uuid.UUID           `json:"id"`
	Provider          ProviderKind        `json:"provider"`
	DisplayName       string              `json:"display_name"`
	ModelName         string              `json:"model_name"`
	BaseURL           string              `json:"base_url"`
	KeyHint           string              `json:"key_hint"`
	HasAPIKey         bool                `json:"has_api_key"`
	SupportsWebSearch bool                `json:"supports_web_search"`
	IsDefault         bool                `json:"is_default"`
	IsActive          bool                `json:"is_active"`
	DailyRequestLimit *int                `json:"daily_request_limit"`
	DailyTokenLimit   *int                `json:"daily_token_limit"`
	Usage             *ProviderUsageStats `json:"usage,omitempty"`
	CreatedAt         time.Time           `json:"created_at"`
	UpdatedAt         time.Time           `json:"updated_at"`
}

func (p AIProviderConfig) Public() PublicAIProvider {
	return PublicAIProvider{
		ID:                p.ID,
		Provider:          p.Provider,
		DisplayName:       p.DisplayName,
		ModelName:         p.ModelName,
		BaseURL:           p.BaseURL,
		KeyHint:           p.KeyHint,
		HasAPIKey:         p.EncryptedAPIKey != "",
		SupportsWebSearch: SupportsWebSearch(p.Provider, p.ModelName),
		IsDefault:         p.IsDefault,
		IsActive:          p.IsActive,
		DailyRequestLimit: p.DailyRequestLimit,
		DailyTokenLimit:   p.DailyTokenLimit,
		CreatedAt:         p.CreatedAt,
		UpdatedAt:         p.UpdatedAt,
	}
}

type JobStatus string

const (
	JobQueued    JobStatus = "queued"
	JobRunning   JobStatus = "running"
	JobSucceeded JobStatus = "succeeded"
	JobFailed    JobStatus = "failed"
	JobCancelled JobStatus = "cancelled"
)

type CreatorJob struct {
	ID               uuid.UUID                `json:"id"`
	TenantID         uuid.UUID                `json:"tenant_id"`
	CreatedBy        string                   `json:"created_by"`
	JobType          string                   `json:"job_type"`
	EntityType       string                   `json:"entity_type"`
	EntityID         uuid.UUID                `json:"entity_id"`
	ProviderConfigID *uuid.UUID               `json:"provider_config_id"`
	ProviderName     *string                  `json:"provider_name"`
	IdempotencyKey   *string                  `json:"idempotency_key"`
	Payload          db.JSON[map[string]any]  `json:"payload"`
	Status           JobStatus                `json:"status" db:",default"`
	Attempts         int                      `json:"attempts" db:",default"`
	MaxAttempts      int                      `json:"max_attempts" db:",default"`
	CancelRequested  bool                     `json:"cancel_requested" db:",default"`
	Result           *db.JSON[map[string]any] `json:"result"`
	ErrorMessage     *string                  `json:"error_message"`
	RunAfter         time.Time                `json:"run_after" db:",default"`
	StartedAt        *time.Time               `json:"started_at"`
	FinishedAt       *time.Time               `json:"finished_at"`
	CreatedAt        time.Time                `json:"created_at" db:",default"`
}

func (CreatorJob) TableName() string {
	return "jobs"
}

type AgentRun struct {
	ID               uuid.UUID  `json:"id"`
	TenantID         uuid.UUID  `json:"tenant_id"`
	JobID            *uuid.UUID `json:"job_id"`
	ProviderConfigID *uuid.UUID `json:"provider_config_id"`
	ProviderName     *string    `json:"provider_name"`
	AgentName        string     `json:"agent_name"`
	EntityType       *string    `json:"entity_type"`
	EntityID         *uuid.UUID `json:"entity_id"`
	Status           string     `json:"status"`
	ModelName        *string    `json:"model_name"`
	PromptTokens     *int       `json:"prompt_tokens"`
	CompletionTokens *int       `json:"completion_tokens"`
	TotalTokens      *int       `json:"total_tokens"`
	DurationMS       *int       `json:"duration_ms"`
	InputSummary     *string    `json:"input_summary"`
	OutputSummary    *string    `json:"output_summary"`
	ErrorMessage     *string    `json:"error_message"`
	StartedAt        time.Time  `json:"started_at" db:",default"`
	FinishedAt       *time.Time `json:"finished_at"`
}

type AuditLog struct {
	ID         uuid.UUID               `json:"id"`
	TenantID   uuid.UUID               `json:"tenant_id"`
	ActorType  string                  `json:"actor_type"`
	ActorID    *string                 `json:"actor_id"`
	ActorLabel string                  `json:"actor_label"`
	Action     string                  `json:"action"`
	EntityType *string                 `json:"entity_type"`
	EntityID   *string                 `json:"entity_id"`
	Metadata   db.JSON[map[string]any] `json:"metadata"`
	IPAddress  *string                 `json:"ip_address"`
	RequestID  *string                 `json:"request_id"`
	CreatedAt  time.Time               `json:"created_at" db:",default"`
}
