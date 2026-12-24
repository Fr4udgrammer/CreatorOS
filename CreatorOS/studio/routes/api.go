package routes

import (
	laravel "go.laravel.com"
	"go.laravel.com/auth"
	"go.laravel.com/config"
	"go.laravel.com/middleware"
	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/handlers/admin"
	"app/handlers/apitokens"
	"app/handlers/channels"
	"app/handlers/jobs"
	"app/handlers/ops"
	"app/handlers/plugins"
	"app/handlers/production"
	"app/handlers/providers"
	"app/handlers/researchbriefs"
	"app/handlers/scripts"
	"app/handlers/topics"
	"app/handlers/youtube"
)

func API(route *routing.Router, cfg *config.Config) {
	route.Get("/version", func(*web.Request) *web.Response {
		return web.JSON(map[string]string{"laravel": laravel.Version, "service": "creatoros-studio"})
	})

	v1 := route.Prefix("/v1").Middleware(auth.Via(apitokens.User), middleware.ThrottlePerMinute(120).WithBucket("api-v1"))

	v1.Get("/auth/me", admin.Me)

	v1.Get("/channels", channels.Index)
	v1.Post("/channels", channels.StoreAPI)
	v1.Patch("/channels/{channel}", channels.UpdateAPI)
	v1.Patch("/channels/{channel}/youtube", youtube.UpsertBindingAPI)
	v1.Post("/channels/{channel}/youtube/sync", youtube.TriggerSyncAPI)

	v1.Get("/plugins", plugins.Index)
	v1.Post("/plugins", plugins.StoreAPI)
	v1.Post("/plugins/install-template", plugins.InstallTemplate)
	v1.Post("/plugins/assets/search", plugins.SearchAssets)
	v1.Patch("/plugins/{plugin}", plugins.UpdateAPI)
	v1.Delete("/plugins/{plugin}", plugins.DestroyAPI)
	v1.Post("/plugins/{plugin}/test", plugins.Test)

	v1.Get("/ai-providers", providers.Index)
	v1.Post("/ai-providers", providers.StoreAPI)
	v1.Post("/ai-providers/models", providers.DiscoverModels)
	v1.Post("/ai-providers/test", providers.TestDraft)
	v1.Patch("/ai-providers/{provider}", providers.UpdateAPI)
	v1.Delete("/ai-providers/{provider}", providers.DestroyAPI)
	v1.Post("/ai-providers/{provider}/test", providers.Test)

	v1.Get("/topics", topics.Index)
	v1.Get("/topics/trending", topics.Trending)
	v1.Get("/topics/{topic}", topics.Show)
	v1.Post("/topics/generate", topics.GenerateAPI).
		Middleware(middleware.ThrottlePerMinute(20).WithBucket("ai-api"))
	v1.Post("/topics/{topic}/research", topics.ResearchAPI).
		Middleware(middleware.ThrottlePerMinute(20).WithBucket("ai-api"))
	v1.Post("/topics/{topic}/ingest-youtube", youtube.IngestTopicURLAPI)
	v1.Post("/topics/{topic}/script", topics.ScriptAPI).
		Middleware(middleware.ThrottlePerMinute(20).WithBucket("ai-api"))
	v1.Post("/topics/{topic}/archive", topics.ArchiveAPI)
	v1.Post("/topics/{topic}/restore", topics.RestoreAPI)

	v1.Patch("/research-briefs/{brief}/verify", researchbriefs.UpdateAPI)

	v1.Patch("/scripts/{script}", scripts.UpdateAPI)
	v1.Post("/scripts/{script}/revise", scripts.ReviseAPI).
		Middleware(middleware.ThrottlePerMinute(20).WithBucket("ai-api"))
	v1.Post("/scripts/{script}/approve", scripts.ApproveAPI)
	v1.Post("/scripts/{script}/request-changes", scripts.RequestChangesAPI)
	v1.Get("/scripts/{script}/export", scripts.Export)
	v1.Get("/scripts/{script}/diff", scripts.Diff)

	v1.Post("/scripts/{script}/production-project", production.CreateProjectAPI)
	v1.Post("/video-projects/{project}/plan", production.GeneratePlanAPI).
		Middleware(middleware.ThrottlePerMinute(20).WithBucket("ai-api"))
	v1.Post("/video-projects/{project}/assets", production.AddAssetAPI)
	v1.Post("/video-projects/{project}/qc", production.RunQCAPI)
	v1.Get("/video-projects/{project}/manifest", production.ExportManifest)
	v1.Post("/video-projects/{project}/render", plugins.RenderProjectAPI)
	v1.Get("/video-projects/{project}/media", plugins.ServeMedia)
	v1.Get("/video-projects/{project}/scenes/{scene}/clip", plugins.ServeSceneClip)
	v1.Post("/video-projects/{project}/publish-youtube", youtube.PublishProjectAPI)
	v1.Post("/webhooks/n8n", youtube.N8NWebhookAPI)

	v1.Post("/assets/{asset}/verify-license", production.VerifyAssetAPI)
	v1.Post("/assets/{asset}/reject-license", production.RejectAssetAPI)
	v1.Post("/assets/{asset}/reopen-license", production.ReopenAssetAPI)
	v1.Delete("/assets/{asset}", production.DestroyAssetAPI)

	v1.Get("/jobs", jobs.Index)
	v1.Get("/jobs/{job}", jobs.Show)
	v1.Post("/jobs/{job}/cancel", jobs.CancelAPI)

	v1.Get("/audit-logs", ops.AuditLogs)
	v1.Get("/agent-runs", ops.AgentRuns)

	v1.Get("/admin/users", admin.ListUsers)
	v1.Post("/admin/users", admin.StoreUserAPI)
	v1.Patch("/admin/users/{user}", admin.UpdateUserAPI)
	v1.Get("/admin/api-keys", admin.ListAPIKeys)
	v1.Post("/admin/api-keys", admin.StoreAPIKeyAPI)
	v1.Delete("/admin/api-keys/{key}", admin.RevokeAPIKeyAPI)
}
