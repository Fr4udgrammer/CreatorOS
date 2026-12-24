package plugins

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"uuid"

	"go.laravel.com/auth"
	"go.laravel.com/crypt"
	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/inertia"
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/actions"
	"app/ai"
	"app/models"
	pluginrt "app/plugins"
	"app/services"
	"app/support/audit"
	"app/support/security"
	"app/support/ssrf"
)

type StorePlugin struct {
	Slug         string                `json:"slug"`
	Name         string                `json:"name"`
	Category     models.PluginCategory `json:"category"`
	Driver       models.PluginDriver   `json:"driver"`
	EndpointURL  string                `json:"endpoint_url"`
	Secret       string                `json:"secret"`
	Capabilities []string              `json:"capabilities"`
	Config       map[string]any        `json:"config"`
	IsDefault    bool                  `json:"is_default"`
	IsEnabled    *bool                 `json:"is_enabled"`
}

func (f *StorePlugin) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Slug, rule.Required, rule.Min(2), rule.Max(80)),
		rule.Field(&f.Name, rule.Required, rule.Min(2), rule.Max(120)),
		rule.Field(&f.Category, rule.Required, rule.In(
			models.PluginCategoryVideoRenderer,
			models.PluginCategoryResearchEnrichment,
			models.PluginCategoryAssetSourcing,
			models.PluginCategoryTTSVoice,
			models.PluginCategoryPostPublish,
		)),
		rule.Field(&f.Driver, rule.Required, rule.In(
			models.DriverHyperFramesBrag,
			models.DriverYtDlp,
			models.DriverFFmpeg,
			models.DriverOpenAssets,
			models.DriverElevenLabs,
			models.DriverColabVideo,
			models.DriverHTTPWebhook,
		)),
		rule.Field(&f.EndpointURL, rule.Max(500), rule.Func(validatePluginEndpointRule)),
		rule.Field(&f.Secret, rule.Max(500)),
	)
}

type UpdatePlugin struct {
	Name        validation.Sometimes[string]         `json:"name"`
	EndpointURL validation.Sometimes[string]         `json:"endpoint_url"`
	Secret      validation.Sometimes[string]         `json:"secret"`
	Config      validation.Sometimes[map[string]any] `json:"config"`
	IsEnabled   validation.Sometimes[bool]           `json:"is_enabled"`
	IsDefault   validation.Sometimes[bool]           `json:"is_default"`
}

func (f *UpdatePlugin) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Min(2), rule.Max(120)),
		rule.Field(&f.EndpointURL, rule.Max(500), rule.Func(validatePluginEndpointRule)),
		rule.Field(&f.Secret, rule.Max(500)),
	)
}

type InstallTemplateInput struct {
	Slug string `json:"slug"`
}

func (f *InstallTemplateInput) Rules() validation.Rules {
	return validation.For(f, rule.Field(&f.Slug, rule.Required, rule.Min(2), rule.Max(80)))
}

type SearchAssetsInput struct {
	Query     string  `json:"query"`
	AssetType string  `json:"asset_type"`
	PluginID  *string `json:"plugin_id"`
}

func (f *SearchAssetsInput) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Query, rule.Required, rule.Min(2), rule.Max(160)),
		rule.Field(&f.AssetType, rule.Max(40)),
	)
}

type RenderProjectInput struct {
	PluginID          *string `json:"plugin_id"`
	TTSPluginID       *string `json:"tts_plugin_id"`
	ProviderConfigID  *string `json:"provider_config_id"`
	Format            string  `json:"format"`
	Tone              string  `json:"tone"`
	RegenerateVisuals bool    `json:"regenerate_visuals"`
}

type GenerateSceneClipInput struct {
	PluginID *string `json:"plugin_id"`
	Format   string  `json:"format"`
	Tone     string  `json:"tone"`
	Prompt   string  `json:"prompt"`
}

func (f *GenerateSceneClipInput) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Format, rule.In("", "landscape", "vertical", "square")),
		rule.Field(&f.Tone, rule.Max(60)),
		rule.Field(&f.Prompt, rule.Max(1500)),
	)
}

func (f *RenderProjectInput) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Format, rule.In("", "landscape", "vertical", "square")),
		rule.Field(&f.Tone, rule.Max(60)),
	)
}

func validatePluginEndpointRule(_ context.Context, field validation.Field) error {
	val := strings.TrimSpace(field.String())
	if val == "" {
		return nil
	}
	if _, err := ssrf.ValidateProviderBaseURL(val); err != nil {
		field.Fail(err.Error())
	}
	return nil
}

func Page(r *web.Request) *web.Response {
	user := models.CurrentUser(r)
	list, err := listPublicPlugins(r, user.TenantID)
	if err != nil {
		return web.Fail(err)
	}
	execs, err := model.Query[models.PluginExecution]().
		WhereEq("tenant_id", user.TenantID).
		Latest("started_at").
		Limit(25).
		Get(r)
	if err != nil {
		return web.Fail(err)
	}
	deliveries, err := model.Query[models.WebhookDelivery]().
		WhereEq("tenant_id", user.TenantID).
		Latest("created_at").
		Limit(25).
		Get(r)
	if err != nil {
		return web.Fail(err)
	}
	return inertia.Render("Plugins/Index", inertia.Props{
		"plugins":    list,
		"catalog":    models.PluginCatalog,
		"executions": execs,
		"deliveries": deliveries,
	})
}

func Index(r *web.Request) *web.Response {
	user := models.CurrentUser(r)
	list, err := listPublicPlugins(r, user.TenantID)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{
		"plugins": list,
		"catalog": models.PluginCatalog,
	})
}

func Store(r *web.Request) *web.Response {
	if _, err := createPlugin(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Open-source plugin registered.")
	return web.Back()
}

func StoreAPI(r *web.Request) *web.Response {
	p, err := createPlugin(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.Created(map[string]any{"plugin": p})
}

func InstallTemplate(r *web.Request) *web.Response {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return web.Fail(err)
	}
	form, err := r.Validate[InstallTemplateInput]()
	if err != nil {
		return web.Fail(err)
	}

	var tpl *models.PluginTemplate
	for i := range models.PluginCatalog {
		if models.PluginCatalog[i].Slug == form.Slug {
			tpl = &models.PluginCatalog[i]
			break
		}
	}
	if tpl == nil {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Plugin template not found"})
	}

	user := models.CurrentUser(r)
	existing, err := model.Query[models.Plugin]().
		WhereEq("tenant_id", user.TenantID).
		WhereEq("slug", tpl.Slug).
		First(r)
	if err == nil {
		_, _ = model.Query[models.Plugin]().WhereEq("id", existing.ID).Update(r, db.Values{
			"is_enabled": true,
			"updated_at": date.Now(r),
		})
		inertia.Flash(r, "status", tpl.Name+" enabled.")
		return web.Back()
	}

	svc := services.From(r)
	endpoint := tpl.DefaultEndpoint
	if (tpl.Driver == models.DriverHyperFramesBrag || tpl.Driver == models.DriverYtDlp || tpl.Driver == models.DriverFFmpeg) && svc.Settings.MediaRunnerURL != "" {
		suffix := "/plugins/hyperframes"
		switch tpl.Driver {
		case models.DriverYtDlp:
			suffix = "/plugins/ytdlp"
		case models.DriverFFmpeg:
			suffix = "/plugins/ffmpeg"
		}
		endpoint = svc.Settings.MediaRunnerURL + suffix
	}

	act := audit.ActorFromContext(r, user)
	var createdBy *uuid.UUID
	if act.Type == "user" {
		uid := user.ID
		createdBy = &uid
	}
	secretHint := "Inherited / optional"
	if tpl.RequiresSecret {
		secretHint = "API key required"
	}
	defaultCfg := map[string]any{}
	if tpl.Driver == models.DriverElevenLabs {
		defaultCfg["voice_id"] = "JBFqnCBsd6RMkjVDRZzb"
		defaultCfg["model_id"] = "eleven_multilingual_v2"
	}
	now := date.Now(r)
	row := models.Plugin{
		ID:               uuid.NewV7(),
		TenantID:         user.TenantID,
		CreatedByUserID:  createdBy,
		Slug:             tpl.Slug,
		Name:             tpl.Name,
		Category:         tpl.Category,
		Driver:           tpl.Driver,
		EndpointURL:      endpoint,
		SecretHint:       secretHint,
		Config:           db.NewJSON(defaultCfg),
		Capabilities:     db.NewJSON(tpl.Capabilities),
		IsEnabled:        true,
		IsDefault:        true,
		LastHealthStatus: "unknown",
		CreatedAt:        now,
		UpdatedAt:        now,
	}
	err = db.Transaction(r, func(txCtx context.Context) error {
		if _, err := model.Query[models.Plugin]().
			WhereEq("tenant_id", user.TenantID).
			WhereEq("category", tpl.Category).
			WhereEq("is_default", true).
			Update(txCtx, db.Values{"is_default": false}); err != nil {
			return err
		}
		return model.Create(txCtx, &row)
	})
	if err != nil {
		return web.Fail(err)
	}

	entType := "plugin"
	entID := row.ID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "plugin.installed",
		EntityType: &entType,
		EntityID:   &entID,
		Metadata:   map[string]any{"slug": row.Slug, "driver": row.Driver},
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})

	if r.ExpectsJSON() && r.Header.Get("X-Inertia") == "" {
		return web.Created(map[string]any{"plugin": row.Public()})
	}
	inertia.Flash(r, "status", tpl.Name+" installed and enabled.")
	return web.Back()
}

func Update(r *web.Request) *web.Response {
	if _, err := updatePlugin(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Plugin updated.")
	return web.Back()
}

func UpdateAPI(r *web.Request) *web.Response {
	p, err := updatePlugin(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"plugin": p})
}

func Destroy(r *web.Request) *web.Response {
	if _, err := deletePlugin(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Plugin removed.")
	return web.Back()
}

func DestroyAPI(r *web.Request) *web.Response {
	id, err := deletePlugin(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"deleted": true, "id": id.String()})
}

func Test(r *web.Request) *web.Response {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return web.Fail(err)
	}
	pid, err := uuid.Parse(r.PathValue("plugin"))
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Plugin not found"})
	}
	user := models.CurrentUser(r)
	row, err := model.Query[models.Plugin]().
		WhereEq("id", pid).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Plugin not found"})
		}
		return web.Fail(err)
	}
	out, hErr := pluginrt.HealthCheck(r, row)
	if hErr != nil {
		return web.Fail(&web.Error{Status: http.StatusBadGateway, Message: hErr.Error()})
	}
	return web.JSON(out)
}

func SearchAssets(r *web.Request) *web.Response {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return web.Fail(err)
	}
	form, err := r.Validate[SearchAssetsInput]()
	if err != nil {
		return web.Fail(err)
	}
	user := models.CurrentUser(r)
	var plugPtr *models.Plugin
	if form.PluginID != nil && strings.TrimSpace(*form.PluginID) != "" {
		if pid, pErr := uuid.Parse(strings.TrimSpace(*form.PluginID)); pErr == nil {
			if p, qErr := model.Query[models.Plugin]().WhereEq("id", pid).WhereEq("tenant_id", user.TenantID).First(r); qErr == nil {
				plugPtr = &p
			}
		}
	} else {
		if p, qErr := pluginrt.ResolveForCategory(r, user.TenantID, nil, models.PluginCategoryAssetSourcing, models.DriverOpenAssets); qErr == nil {
			plugPtr = &p
		}
	}
	assetType := strings.TrimSpace(form.AssetType)
	if assetType == "" {
		assetType = "image"
	}
	candidates, sErr := pluginrt.SearchOpenAssets(r, plugPtr, form.Query, assetType, 8)
	if sErr != nil {
		return web.Fail(&web.Error{Status: http.StatusBadGateway, Message: sErr.Error()})
	}
	return web.JSON(map[string]any{"results": candidates})
}

func RenderProject(r *web.Request) *web.Response {
	job, dedup, err := enqueueRenderProject(r)
	if err != nil {
		return web.Fail(err)
	}
	msg := "Video render queued via open-source plugin."
	if dedup {
		msg = "Attached existing render job."
	}
	inertia.Flash(r, "status", msg)
	inertia.Flash(r, "active_job_id", job.ID.String())
	return web.Back()
}

func RenderProjectAPI(r *web.Request) *web.Response {
	job, dedup, err := enqueueRenderProject(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"job": job, "deduplicated": dedup}).WithStatus(http.StatusAccepted)
}

func ServeMedia(r *web.Request) *web.Response {
	projID, err := uuid.Parse(r.PathValue("project"))
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Video project not found"})
	}
	user := models.CurrentUser(r)
	proj, err := model.Query[models.VideoProject]().
		WhereEq("id", projID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Video project not found"})
		}
		return web.Fail(err)
	}
	if proj.OutputPath == nil || strings.TrimSpace(*proj.OutputPath) == "" {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Rendered video artifact is not ready yet"})
	}

	svc := services.From(r)
	baseDir, err := filepath.Abs(svc.Settings.RenderArtifactsDir)
	if err != nil {
		return web.Fail(err)
	}
	rel := strings.TrimPrefix(strings.TrimSpace(*proj.OutputPath), "/")
	target := filepath.Clean(filepath.Join(baseDir, rel))
	if !strings.HasPrefix(target, baseDir+string(filepath.Separator)) && target != baseDir {
		return web.Fail(&web.Error{Status: http.StatusForbidden, Message: "Invalid media artifact path"})
	}
	if _, statErr := os.Stat(target); statErr != nil {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Rendered media file not found on disk"})
	}

	name := proj.ID.String() + ".mp4"
	if strings.HasSuffix(strings.ToLower(target), ".html") {
		name = proj.ID.String() + ".html"
	}
	return web.Download(target, name)
}

func ServeSceneClip(r *web.Request) *web.Response {
	projID, err := uuid.Parse(r.PathValue("project"))
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Video project not found"})
	}
	sceneNum, err := strconv.Atoi(strings.TrimSpace(r.PathValue("scene")))
	if err != nil || sceneNum < 1 {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Scene not found"})
	}
	user := models.CurrentUser(r)
	proj, err := model.Query[models.VideoProject]().
		WhereEq("id", projID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Video project not found"})
		}
		return web.Fail(err)
	}
	if sceneNum > len(proj.ShotPlan.V) {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Scene not found"})
	}
	clipRel := strings.TrimSpace(proj.ShotPlan.V[sceneNum-1].VisualClipPath)
	if clipRel == "" {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Scene clip not generated yet"})
	}

	svc := services.From(r)
	baseDir, err := filepath.Abs(svc.Settings.RenderArtifactsDir)
	if err != nil {
		return web.Fail(err)
	}
	target := filepath.Clean(filepath.Join(baseDir, strings.TrimPrefix(clipRel, "/")))
	if !strings.HasPrefix(target, baseDir+string(filepath.Separator)) && target != baseDir {
		return web.Fail(&web.Error{Status: http.StatusForbidden, Message: "Invalid scene clip path"})
	}
	if _, statErr := os.Stat(target); statErr != nil {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Scene clip file not found on disk"})
	}
	return web.Download(target, "scene_"+strconv.Itoa(sceneNum)+".mp4")
}

func GenerateSceneClip(r *web.Request) *web.Response {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return web.Fail(err)
	}
	projID, err := uuid.Parse(r.PathValue("project"))
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Video project not found"})
	}
	sceneNum, err := strconv.Atoi(strings.TrimSpace(r.PathValue("scene")))
	if err != nil || sceneNum < 1 {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Scene not found"})
	}
	var form GenerateSceneClipInput
	if r.ContentLength > 0 {
		if f, vErr := r.Validate[GenerateSceneClipInput](); vErr == nil {
			form = f
		} else {
			return web.Fail(vErr)
		}
	}

	user := models.CurrentUser(r)
	proj, err := model.Query[models.VideoProject]().
		WhereEq("id", projID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Video project not found"})
		}
		return web.Fail(err)
	}
	if sceneNum > len(proj.ShotPlan.V) {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Scene not found"})
	}

	var reqPID *uuid.UUID
	if form.PluginID != nil && strings.TrimSpace(*form.PluginID) != "" {
		if parsed, pErr := uuid.Parse(strings.TrimSpace(*form.PluginID)); pErr == nil {
			reqPID = &parsed
		}
	}
	plugin, pErr := pluginrt.ResolveForCategory(r, user.TenantID, reqPID, models.PluginCategoryVideoRenderer, models.DriverColabVideo)
	if pErr != nil || plugin.Driver != models.DriverColabVideo {
		return web.Fail(&web.Error{
			Status:  http.StatusUnprocessableEntity,
			Message: "Configure and enable Google Colab GPU Video Server in Plugins first.",
		})
	}

	format := strings.TrimSpace(form.Format)
	if format == "" {
		format = "landscape"
	}
	tone := strings.TrimSpace(form.Tone)
	if tone == "" {
		tone = "cinematic"
	}
	pName := plugin.Slug
	job, dedup, err := actions.EnqueueJob(r, actions.EnqueueInput{
		TenantID:       user.TenantID,
		CreatedBy:      user.Email,
		JobType:        "colab_scene_clip",
		EntityType:     "video_project",
		EntityID:       proj.ID,
		ProviderName:   &pName,
		IdempotencyKey: r.Header.Get("Idempotency-Key"),
		Payload: map[string]any{
			"project_id":   proj.ID.String(),
			"plugin_id":    plugin.ID.String(),
			"scene_number": sceneNum,
			"format":       format,
			"tone":         tone,
			"prompt":       strings.TrimSpace(form.Prompt),
		},
	})
	if err != nil {
		return web.Fail(err)
	}
	msg := "Generating Scene " + strconv.Itoa(sceneNum) + " clip on Colab GPU…"
	if dedup {
		msg = "Attached existing Colab clip job."
	}
	inertia.Flash(r, "status", msg)
	inertia.Flash(r, "active_job_id", job.ID.String())
	return web.Back()
}

func enqueueRenderProject(r *web.Request) (models.CreatorJob, bool, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.CreatorJob{}, false, err
	}
	projID, err := uuid.Parse(r.PathValue("project"))
	if err != nil {
		return models.CreatorJob{}, false, &web.Error{Status: http.StatusNotFound, Message: "Video project not found"}
	}
	var form RenderProjectInput
	if r.ContentLength > 0 {
		if f, vErr := r.Validate[RenderProjectInput](); vErr == nil {
			form = f
		} else {
			return models.CreatorJob{}, false, vErr
		}
	}

	user := models.CurrentUser(r)
	proj, err := model.Query[models.VideoProject]().
		WhereEq("id", projID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.CreatorJob{}, false, &web.Error{Status: http.StatusNotFound, Message: "Video project not found"}
		}
		return models.CreatorJob{}, false, err
	}
	if len(proj.ShotPlan.V) == 0 {
		return models.CreatorJob{}, false, &web.Error{
			Status:  http.StatusConflict,
			Message: "Generate a shot plan before rendering.",
		}
	}

	var reqPID *uuid.UUID
	if form.PluginID != nil && strings.TrimSpace(*form.PluginID) != "" {
		if parsed, pErr := uuid.Parse(strings.TrimSpace(*form.PluginID)); pErr == nil {
			reqPID = &parsed
		}
	}
	plugin, pErr := pluginrt.ResolveForCategory(r, user.TenantID, reqPID, models.PluginCategoryVideoRenderer, models.DriverHyperFramesBrag)
	if pErr != nil {
		return models.CreatorJob{}, false, &web.Error{
			Status:  http.StatusUnprocessableEntity,
			Message: "Install and enable a video renderer plugin (e.g. HyperFrames / Brag) in Plugins first.",
		}
	}

	format := form.Format
	if format == "" {
		format = "landscape"
	}
	tone := strings.TrimSpace(form.Tone)
	if tone == "" {
		tone = "polished"
	}
	var reqAIProviderID *uuid.UUID
	if form.ProviderConfigID != nil && strings.TrimSpace(*form.ProviderConfigID) != "" {
		if parsed, pErr := uuid.Parse(strings.TrimSpace(*form.ProviderConfigID)); pErr == nil {
			reqAIProviderID = &parsed
		}
	}
	aiPlan, _ := ai.SelectProviderPlan(r, user.TenantID, reqAIProviderID, false)

	pName := plugin.Slug
	return actions.EnqueueJob(r, actions.EnqueueInput{
		TenantID:       user.TenantID,
		CreatedBy:      user.Email,
		JobType:        "plugin_render",
		EntityType:     "video_project",
		EntityID:       proj.ID,
		ProviderName:   &pName,
		ProviderPlan:   aiPlan,
		IdempotencyKey: r.Header.Get("Idempotency-Key"),
		Payload: map[string]any{
			"project_id":         proj.ID.String(),
			"plugin_id":          plugin.ID.String(),
			"tts_plugin_id":      form.TTSPluginID,
			"provider_config_id": form.ProviderConfigID,
			"format":             format,
			"tone":               tone,
			"regenerate_visuals": form.RegenerateVisuals,
		},
	})
}

func listPublicPlugins(r *web.Request, tenantID uuid.UUID) ([]models.PublicPlugin, error) {
	rows, err := model.Query[models.Plugin]().
		WhereEq("tenant_id", tenantID).
		OrderBy("category").
		OrderByDesc("is_default").
		Latest("created_at").
		Get(r)
	if err != nil {
		return nil, err
	}
	out := make([]models.PublicPlugin, 0, len(rows))
	for _, row := range rows {
		out = append(out, row.Public())
	}
	return out, nil
}

func createPlugin(r *web.Request) (models.PublicPlugin, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.PublicPlugin{}, err
	}
	form, err := r.Validate[StorePlugin]()
	if err != nil {
		return models.PublicPlugin{}, err
	}

	rawEndpoint := strings.TrimSpace(form.EndpointURL)
	if form.Driver == models.DriverElevenLabs && rawEndpoint == "" {
		rawEndpoint = "https://api.elevenlabs.io"
	}
	endpoint, err := ssrf.ValidateProviderBaseURL(rawEndpoint)
	if err != nil {
		return models.PublicPlugin{}, &web.Error{Status: http.StatusUnprocessableEntity, Message: err.Error()}
	}
	if form.Driver != models.DriverOpenAssets && endpoint == "" {
		return models.PublicPlugin{}, &web.Error{Status: http.StatusUnprocessableEntity, Message: "Plugin endpoint URL is required"}
	}
	if form.Driver == models.DriverElevenLabs && strings.TrimSpace(form.Secret) == "" {
		return models.PublicPlugin{}, &web.Error{Status: http.StatusUnprocessableEntity, Message: "ElevenLabs API key is required"}
	}

	encrypted := ""
	hint := "No secret"
	if raw := strings.TrimSpace(form.Secret); raw != "" {
		encrypted, err = crypt.EncryptString(r, raw)
		if err != nil {
			return models.PublicPlugin{}, err
		}
		hint = security.MaskAPIKey(raw)
	}

	enabled := true
	if form.IsEnabled != nil {
		enabled = *form.IsEnabled
	}
	cfg := form.Config
	if cfg == nil {
		cfg = map[string]any{}
	}
	if form.Driver == models.DriverElevenLabs {
		if v, _ := cfg["voice_id"].(string); strings.TrimSpace(v) == "" {
			cfg["voice_id"] = "JBFqnCBsd6RMkjVDRZzb"
		}
		if m, _ := cfg["model_id"].(string); strings.TrimSpace(m) == "" {
			cfg["model_id"] = "eleven_multilingual_v2"
		}
	}
	if form.Driver == models.DriverColabVideo {
		norm := pluginrt.NormalizeColabVideoConfig(cfg)
		cfg["model_name"] = norm.ModelName
		cfg["num_frames"] = norm.NumFrames
		cfg["fps"] = norm.FPS
		cfg["num_inference_steps"] = norm.NumInferenceSteps
		cfg["guidance_scale"] = norm.GuidanceScale
		cfg["width"] = norm.Width
		cfg["height"] = norm.Height
		cfg["loop_mode"] = norm.LoopMode
	}
	caps := form.Capabilities
	if len(caps) == 0 && form.Driver == models.DriverElevenLabs {
		caps = []string{"neural_tts", "word_timestamps", "multilingual_v2", "custom_voices"}
	}
	if len(caps) == 0 && form.Driver == models.DriverColabVideo {
		caps = []string{"colab_gpu", "hunyuan_video", "text_to_video", "scene_checkpointing", "captions_and_tts"}
	}
	if caps == nil {
		caps = []string{}
	}

	user := models.CurrentUser(r)
	act := audit.ActorFromContext(r, user)
	var createdBy *uuid.UUID
	if act.Type == "user" {
		uid := user.ID
		createdBy = &uid
	}
	now := date.Now(r)
	row := models.Plugin{
		ID:               uuid.NewV7(),
		TenantID:         user.TenantID,
		CreatedByUserID:  createdBy,
		Slug:             strings.ToLower(strings.TrimSpace(form.Slug)),
		Name:             strings.TrimSpace(form.Name),
		Category:         form.Category,
		Driver:           form.Driver,
		EndpointURL:      endpoint,
		EncryptedSecret:  encrypted,
		SecretHint:       hint,
		Config:           db.NewJSON(cfg),
		Capabilities:     db.NewJSON(caps),
		IsEnabled:        enabled,
		IsDefault:        form.IsDefault,
		LastHealthStatus: "unknown",
		CreatedAt:        now,
		UpdatedAt:        now,
	}

	err = db.Transaction(r, func(txCtx context.Context) error {
		if form.IsDefault {
			if _, err := model.Query[models.Plugin]().
				WhereEq("tenant_id", user.TenantID).
				WhereEq("category", form.Category).
				WhereEq("is_default", true).
				Update(txCtx, db.Values{"is_default": false}); err != nil {
				return err
			}
		}
		return model.Create(txCtx, &row)
	})
	if err != nil {
		return models.PublicPlugin{}, err
	}

	entType := "plugin"
	entID := row.ID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "plugin.created",
		EntityType: &entType,
		EntityID:   &entID,
		Metadata:   map[string]any{"slug": row.Slug, "category": row.Category},
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return row.Public(), nil
}

func updatePlugin(r *web.Request) (models.PublicPlugin, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.PublicPlugin{}, err
	}
	pid, err := uuid.Parse(r.PathValue("plugin"))
	if err != nil {
		return models.PublicPlugin{}, &web.Error{Status: http.StatusNotFound, Message: "Plugin not found"}
	}
	form, err := r.Validate[UpdatePlugin]()
	if err != nil {
		return models.PublicPlugin{}, err
	}

	user := models.CurrentUser(r)
	var updated models.Plugin
	err = db.Transaction(r, func(txCtx context.Context) error {
		curr, qErr := model.Query[models.Plugin]().WhereEq("id", pid).WhereEq("tenant_id", user.TenantID).First(txCtx)
		if qErr != nil {
			if db.IsNotFound(qErr) {
				return &web.Error{Status: http.StatusNotFound, Message: "Plugin not found"}
			}
			return qErr
		}
		nextEnabled := curr.IsEnabled
		if form.IsEnabled.Present {
			nextEnabled = form.IsEnabled.Value
		}
		nextDefault := curr.IsDefault
		if form.IsDefault.Present {
			nextDefault = form.IsDefault.Value
		}
		if !nextEnabled {
			nextDefault = false
		}
		if nextDefault {
			if _, err := model.Query[models.Plugin]().
				WhereEq("tenant_id", user.TenantID).
				WhereEq("category", curr.Category).
				WhereNe("id", pid).
				WhereEq("is_default", true).
				Update(txCtx, db.Values{"is_default": false}); err != nil {
				return err
			}
		}

		vals := db.Values{
			"is_enabled": nextEnabled,
			"is_default": nextDefault,
			"updated_at": date.Now(txCtx),
		}
		if form.Name.Present {
			vals["name"] = strings.TrimSpace(form.Name.Value)
		}
		if form.EndpointURL.Present {
			clean, uErr := ssrf.ValidateProviderBaseURL(form.EndpointURL.Value)
			if uErr != nil {
				return &web.Error{Status: http.StatusUnprocessableEntity, Message: uErr.Error()}
			}
			vals["endpoint_url"] = clean
		}
		if form.Config.Present && form.Config.Value != nil {
			vals["config"] = db.NewJSON(form.Config.Value)
		}
		if form.Secret.Present && strings.TrimSpace(form.Secret.Value) != "" {
			raw := strings.TrimSpace(form.Secret.Value)
			enc, encErr := crypt.EncryptString(txCtx, raw)
			if encErr != nil {
				return encErr
			}
			vals["encrypted_secret"] = enc
			vals["secret_hint"] = security.MaskAPIKey(raw)
		}

		if err := model.Update(txCtx, &curr, vals); err != nil {
			return err
		}
		updated, err = model.Query[models.Plugin]().WhereEq("id", pid).WhereEq("tenant_id", user.TenantID).First(txCtx)
		return err
	})
	if err != nil {
		return models.PublicPlugin{}, err
	}
	return updated.Public(), nil
}

func deletePlugin(r *web.Request) (uuid.UUID, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return uuid.Nil(), err
	}
	pid, err := uuid.Parse(r.PathValue("plugin"))
	if err != nil {
		return uuid.Nil(), &web.Error{Status: http.StatusNotFound, Message: "Plugin not found"}
	}
	user := models.CurrentUser(r)
	row, err := model.Query[models.Plugin]().WhereEq("id", pid).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return uuid.Nil(), &web.Error{Status: http.StatusNotFound, Message: "Plugin not found"}
		}
		return uuid.Nil(), err
	}
	if err := model.Delete(r, &row); err != nil {
		return uuid.Nil(), err
	}
	return pid, nil
}
