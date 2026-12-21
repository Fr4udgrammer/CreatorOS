package services

import (
	"context"
	"strings"
	"time"
	"uuid"

	laravel "go.laravel.com"
	"go.laravel.com/config"
)

type Settings struct {
	AppEnv               string
	DefaultTenantID      uuid.UUID
	APIKeyPepper         string
	OpenAIAPIKey         string
	OpenAIModel          string
	OpenAITimeout        time.Duration
	DocsEnabled          bool
	AllowInsecureCookies bool
	RenderArtifactsDir   string
	MediaRunnerURL       string
	MediaRunnerSecret    string
	N8NWebhookSecret     string
}

type Services struct {
	Settings Settings
}

func New(env *config.Env, app *laravel.App) Services {
	defaultTenant := uuid.MustParse("00000000-0000-0000-0000-000000000001")
	if rawTenant := strings.TrimSpace(env.String("DEFAULT_TENANT_ID", "")); rawTenant != "" {
		if parsed, err := uuid.Parse(rawTenant); err == nil {
			defaultTenant = parsed
		}
	}

	appEnv := env.String("APP_ENV", "local")
	timeoutSec := env.Int("OPENAI_TIMEOUT_SECONDS", 120)
	if timeoutSec < 10 {
		timeoutSec = 10
	}

	docsEnabled := appEnv != "production"
	if rawDocs := strings.TrimSpace(env.String("ENABLE_API_DOCS", "")); rawDocs != "" {
		docsEnabled = strings.EqualFold(rawDocs, "true") || rawDocs == "1"
	}

	return Services{
		Settings: Settings{
			AppEnv:               appEnv,
			DefaultTenantID:      defaultTenant,
			APIKeyPepper:         env.String("API_KEY_PEPPER", "dev-insecure-pepper-change-in-production"),
			OpenAIAPIKey:         strings.TrimSpace(env.String("OPENAI_API_KEY", "")),
			OpenAIModel:          env.String("OPENAI_MODEL", "gpt-4.1-mini"),
			OpenAITimeout:        time.Duration(timeoutSec) * time.Second,
			DocsEnabled:          docsEnabled,
			AllowInsecureCookies: env.Bool("ALLOW_INSECURE_COOKIES", false),
			RenderArtifactsDir:   strings.TrimSpace(env.String("RENDER_ARTIFACTS_DIR", "/data/renders")),
			MediaRunnerURL:       strings.TrimRight(strings.TrimSpace(env.String("MEDIA_RUNNER_URL", "http://media-runner:9100")), "/"),
			MediaRunnerSecret:    strings.TrimSpace(env.String("MEDIA_RUNNER_SECRET", "")),
			N8NWebhookSecret:     strings.TrimSpace(env.String("N8N_WEBHOOK_SECRET", "")),
		},
	}
}

func From(ctx context.Context) *Services {
	return laravel.ServicesOf[*Services](ctx)
}
