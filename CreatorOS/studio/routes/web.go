package routes

import (
	"net/http"

	"go.laravel.com/auth"
	"go.laravel.com/config"
	"go.laravel.com/middleware"
	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/handlers/admin"
	"app/handlers/channels"
	"app/handlers/jobs"
	"app/handlers/ops"
	"app/handlers/plugins"
	"app/handlers/production"
	"app/handlers/providers"
	"app/handlers/researchbriefs"
	"app/handlers/scripts"
	"app/handlers/sessions"
	"app/handlers/studio"
	"app/handlers/topics"
	"app/handlers/youtube"
)

func Web(route *routing.Router, cfg *config.Config) {
	guest := route.Middleware(auth.RedirectIfAuthenticated{})
	guest.Get("/login", sessions.Create).Name("login")
	guest.Post("/login", sessions.Store).
		Middleware(middleware.ThrottlePerMinute(15).WithBucket("login"))

	authed := route.Middleware(auth.Authenticate{})
	authed.Post("/logout", sessions.Destroy).Name("logout")

	authed.Get("/", studio.Index).Name("dashboard")
	authed.Get("/channels", channels.Page).Name("channels.index")
	authed.Get("/providers", providers.Page).Name("providers.index")
	authed.Get("/plugins", plugins.Page).Name("plugins.index")
	authed.Get("/ops", ops.Page).Name("ops.index")
	authed.Get("/account", admin.AccountEdit).Name("account.edit")
	authed.Post("/account/password", admin.UpdatePassword).Name("account.password")

	// Studio workspace mutations
	authed.Post("/channels", channels.Store)
	authed.Patch("/channels/{channel}", channels.Update)
	authed.Patch("/channels/{channel}/youtube", youtube.UpsertBinding)
	authed.Post("/channels/{channel}/youtube/sync", youtube.TriggerSync)

	authed.Post("/plugins", plugins.Store)
	authed.Post("/plugins/install-template", plugins.InstallTemplate)
	authed.Post("/plugins/assets/search", plugins.SearchAssets)
	authed.Patch("/plugins/{plugin}", plugins.Update)
	authed.Delete("/plugins/{plugin}", plugins.Destroy)
	authed.Post("/plugins/{plugin}/test", plugins.Test)

	authed.Post("/providers", providers.Store)
	authed.Patch("/providers/{provider}", providers.Update)
	authed.Delete("/providers/{provider}", providers.Destroy)
	authed.Post("/providers/models", providers.DiscoverModels)
	authed.Post("/providers/test", providers.TestDraft)
	authed.Post("/providers/{provider}/test", providers.Test)

	authed.Get("/topics/trending", topics.Trending)
	authed.Post("/topics", topics.Store)
	authed.Patch("/topics/{topic}", topics.Update)
	authed.Post("/topics/generate", topics.Generate).
		Middleware(middleware.ThrottlePerMinute(30).WithBucket("ai-web"))
	authed.Post("/topics/batch", topics.Batch)
	authed.Post("/topics/{topic}/research", topics.Research).
		Middleware(middleware.ThrottlePerMinute(30).WithBucket("ai-web"))
	authed.Post("/topics/{topic}/ingest-youtube", youtube.IngestTopicURL)
	authed.Post("/topics/{topic}/script", topics.Script).
		Middleware(middleware.ThrottlePerMinute(30).WithBucket("ai-web"))
	authed.Post("/topics/{topic}/archive", topics.Archive)
	authed.Post("/topics/{topic}/restore", topics.Restore)

	authed.Patch("/research-briefs/{brief}/verify", researchbriefs.Update)

	authed.Patch("/scripts/{script}", scripts.Update)
	authed.Post("/scripts/{script}/revise", scripts.Revise).
		Middleware(middleware.ThrottlePerMinute(30).WithBucket("ai-web"))
	authed.Post("/scripts/{script}/approve", scripts.Approve)
	authed.Post("/scripts/{script}/request-changes", scripts.RequestChanges)
	authed.Get("/scripts/{script}/export", scripts.Export)
	authed.Get("/scripts/{script}/diff", scripts.Diff)

	authed.Post("/scripts/{script}/production-project", production.CreateProject)
	authed.Post("/video-projects/{project}/plan", production.GeneratePlan).
		Middleware(middleware.ThrottlePerMinute(30).WithBucket("ai-web"))
	authed.Post("/video-projects/{project}/assets", production.AddAsset)
	authed.Post("/video-projects/{project}/assets/verify-all", production.VerifyAllAssets)
	authed.Post("/video-projects/{project}/qc", production.RunQC)
	authed.Get("/video-projects/{project}/manifest", production.ExportManifest)
	authed.Post("/video-projects/{project}/render", plugins.RenderProject)
	authed.Get("/video-projects/{project}/media", plugins.ServeMedia)
	authed.Get("/video-projects/{project}/scenes/{scene}/clip", plugins.ServeSceneClip)
	authed.Post("/video-projects/{project}/scenes/{scene}/generate-clip", plugins.GenerateSceneClip)
	authed.Post("/video-projects/{project}/publish-youtube", youtube.PublishProject)

	authed.Patch("/assets/{asset}", production.UpdateAsset)
	authed.Post("/assets/{asset}/verify-license", production.VerifyAsset)
	authed.Post("/assets/{asset}/reject-license", production.RejectAsset)
	authed.Post("/assets/{asset}/reopen-license", production.ReopenAsset)
	authed.Delete("/assets/{asset}", production.DestroyAsset)

	authed.Post("/jobs/{job}/cancel", jobs.Cancel)
	authed.Get("/jobs/{job}/stream", jobs.Stream)

	authed.Post("/admin/users", admin.StoreUserWeb)
	authed.Patch("/admin/users/{user}", admin.UpdateUserWeb)
	authed.Post("/admin/api-keys", admin.StoreAPIKeyWeb)
	authed.Delete("/admin/api-keys/{key}", admin.RevokeAPIKeyWeb)

	route.Fallback(func(*web.Request) *web.Response {
		return web.Abort(http.StatusNotFound)
	})
}
