package routes

import (
	"go.laravel.com/config"
	"go.laravel.com/routing"

	"app/handlers/health"
	"app/handlers/youtube"
)

func Bare(route *routing.Router, cfg *config.Config) {
	route.Get("/health/live", health.Live)
	route.Get("/health/ready", health.Ready)
	route.Get("/health", health.Ready)
	route.Post("/webhooks/n8n", youtube.N8NWebhookSigned)
}
