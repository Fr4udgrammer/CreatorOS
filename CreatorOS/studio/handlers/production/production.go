package production

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"uuid"

	"go.laravel.com/auth"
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
	"app/support/audit"
	"app/support/ssrf"
	"app/support/webflash"
)

type AssetInput struct {
	SceneNumber      int        `json:"scene_number"`
	AssetType        string     `json:"asset_type"`
	SourceURL        string     `json:"source_url"`
	Creator          string     `json:"creator"`
	LicenseName      string     `json:"license_name"`
	Attribution      string     `json:"attribution"`
	LicenseExpiresAt *date.Date `json:"license_expires_at"`
	Notes            string     `json:"notes"`
}

func (f *AssetInput) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.SceneNumber, rule.Required, rule.Min(1)),
		rule.Field(&f.AssetType, rule.Required, rule.In(
			"video", "image", "audio", "music", "graphic", "screen_recording", "animation", "other",
		)),
		rule.Field(&f.SourceURL, rule.Required, rule.Min(8), rule.Max(2000), rule.Func(func(_ context.Context, field validation.Field) error {
			if _, err := ssrf.ValidatePublicHTTPURL(field.String()); err != nil {
				return field.Fail(err.Error())
			}
			return nil
		})),
		rule.Field(&f.Creator, rule.Required, rule.Min(1), rule.Max(500)),
		rule.Field(&f.LicenseName, rule.Required, rule.Min(1), rule.Max(500)),
		rule.Field(&f.Attribution, rule.Max(2000)),
		rule.Field(&f.Notes, rule.Max(2000)),
	)
}

type JobTriggerInput struct {
	ProviderConfigID *string `json:"provider_config_id"`
}

type ManifestQuery struct {
	Format string `json:"format"`
}

func CreateProject(r *web.Request) *web.Response {
	if _, err := createOrGetProject(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Production project ready.")
	return web.Back()
}

func CreateProjectAPI(r *web.Request) *web.Response {
	proj, err := createOrGetProject(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"production_project": proj})
}

func GeneratePlan(r *web.Request) *web.Response {
	_, job, _, err := generateShotPlan(r)
	if err != nil {
		return webflash.FailAction(r, err)
	}
	if job != nil {
		inertia.Flash(r, "active_job_id", job.ID.String())
		inertia.Flash(r, "status", "Generating scene-by-scene shot plan…")
	} else {
		inertia.Flash(r, "status", "Shot plan already exists.")
	}
	return web.Back()
}

func GeneratePlanAPI(r *web.Request) *web.Response {
	proj, job, dedup, err := generateShotPlan(r)
	if err != nil {
		return web.Fail(err)
	}
	if job == nil {
		return web.JSON(map[string]any{
			"production_project": proj,
			"job":                nil,
			"deduplicated":       false,
		})
	}
	return web.JSON(map[string]any{
		"job":          job,
		"deduplicated": dedup,
	}).WithStatus(http.StatusAccepted)
}

func AddAsset(r *web.Request) *web.Response {
	if _, _, err := createAsset(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Asset source recorded. Verify license terms before marking ready.")
	return web.Back()
}

func UpdateAsset(r *web.Request) *web.Response {
	if _, _, err := updateAsset(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Asset source updated.")
	return web.Back()
}

func VerifyAllAssets(r *web.Request) *web.Response {
	count, _, err := verifyAllProjectAssets(r)
	if err != nil {
		return web.Fail(err)
	}
	if count == 0 {
		inertia.Flash(r, "status", "No pending assets needed verification.")
	} else {
		inertia.Flash(r, "status", "Verified all pending scene assets.")
	}
	return web.Back()
}

func AddAssetAPI(r *web.Request) *web.Response {
	asset, status, err := createAsset(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{
		"asset":          asset,
		"project_status": status,
		"message":        "Source recorded. Review the source terms and attribution before marking the license checked.",
	})
}

func VerifyAsset(r *web.Request) *web.Response {
	if _, _, err := verifyAssetLicense(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Asset license verified.")
	return web.Back()
}

func VerifyAssetAPI(r *web.Request) *web.Response {
	asset, status, err := verifyAssetLicense(r)
	if err != nil {
		return web.Fail(err)
	}
	user := models.CurrentUser(r)
	act := audit.ActorFromContext(r, user)
	return web.JSON(map[string]any{
		"asset":          asset,
		"project_status": status,
		"message":        "License check recorded by " + act.Label + ".",
	})
}

func RejectAsset(r *web.Request) *web.Response {
	if _, _, err := rejectAssetLicense(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Asset license rejected.")
	return web.Back()
}

func RejectAssetAPI(r *web.Request) *web.Response {
	asset, status, err := rejectAssetLicense(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{
		"asset":          asset,
		"project_status": status,
		"message":        "Asset license marked as rejected.",
	})
}

func ReopenAsset(r *web.Request) *web.Response {
	if _, _, err := reopenAssetLicense(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Asset returned to needs review.")
	return web.Back()
}

func ReopenAssetAPI(r *web.Request) *web.Response {
	asset, status, err := reopenAssetLicense(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{
		"asset":          asset,
		"project_status": status,
		"message":        "Asset returned to needs review.",
	})
}

func DestroyAsset(r *web.Request) *web.Response {
	if _, _, err := deleteAsset(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Asset deleted.")
	return web.Back()
}

func DestroyAssetAPI(r *web.Request) *web.Response {
	assetID, status, err := deleteAsset(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{
		"deleted":        true,
		"asset_id":       assetID.String(),
		"project_status": status,
	})
}

func RunQC(r *web.Request) *web.Response {
	_, report, err := runProjectQC(r)
	if err != nil {
		return web.Fail(err)
	}
	if report.Passed {
		inertia.Flash(r, "status", "Preflight QC passed. Ready for render/publishing.")
	} else {
		inertia.Flash(r, "status", "Preflight QC flagged blocking issues.")
	}
	return web.Back()
}

func RunQCAPI(r *web.Request) *web.Response {
	project, report, err := runProjectQC(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{
		"production_project": project,
		"qc_report":          report,
	})
}

func ExportManifest(r *web.Request) *web.Response {
	projectID, err := uuid.Parse(r.PathValue("project"))
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Production project not found"})
	}
	q, err := r.Query[ManifestQuery]()
	if err != nil {
		return web.Fail(err)
	}
	format := q.Format
	if format != "csv" {
		format = "json"
	}

	user := models.CurrentUser(r)
	project, err := model.Query[models.VideoProject]().
		WhereEq("id", projectID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Production project not found"})
		}
		return web.Fail(err)
	}
	assets, err := model.Query[models.Asset]().
		WhereEq("project_id", projectID).
		WhereEq("tenant_id", user.TenantID).
		OrderBy("scene_number").
		Oldest("created_at").
		Get(r)
	if err != nil {
		return web.Fail(err)
	}

	if format == "csv" {
		csvBody, err := actions.BuildProductionManifestCSV(assets)
		if err != nil {
			return web.Fail(err)
		}
		return web.Attachment("manifest-"+projectID.String()+".csv", strings.NewReader(csvBody)).
			WithHeader("Content-Type", "text/csv; charset=utf-8")
	}

	payload, err := json.MarshalIndent(map[string]any{
		"production_project": project,
		"assets":             assets,
	}, "", "  ")
	if err != nil {
		return web.Fail(err)
	}
	return web.Attachment("manifest-"+projectID.String()+".json", strings.NewReader(string(payload))).
		WithHeader("Content-Type", "application/json; charset=utf-8")
}

func createOrGetProject(r *web.Request) (models.VideoProject, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.VideoProject{}, err
	}
	scriptID, err := uuid.Parse(r.PathValue("script"))
	if err != nil {
		return models.VideoProject{}, &web.Error{Status: http.StatusNotFound, Message: "Script not found"}
	}
	user := models.CurrentUser(r)
	script, err := model.Query[models.Script]().
		WhereEq("id", scriptID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.VideoProject{}, &web.Error{Status: http.StatusNotFound, Message: "Script not found"}
		}
		return models.VideoProject{}, err
	}
	if script.Status != models.ScriptApproved {
		return models.VideoProject{}, &web.Error{Status: http.StatusConflict, Message: "Approve the script before starting production"}
	}

	project, err := model.Query[models.VideoProject]().
		WhereEq("script_id", scriptID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if !db.IsNotFound(err) {
			return models.VideoProject{}, err
		}
		now := date.Now(r)
		project = models.VideoProject{
			ID:        uuid.NewV7(),
			TenantID:  user.TenantID,
			TopicID:   script.TopicID,
			ScriptID:  scriptID,
			Status:    models.ProjectPlanning,
			ShotPlan:  db.NewJSON([]models.ProductionShot{}),
			QCReport:  db.NewJSON(models.QCReport{}),
			CreatedAt: now,
			UpdatedAt: now,
		}
		if err := model.Create(r, &project); err != nil {
			return models.VideoProject{}, err
		}

		act := audit.ActorFromContext(r, user)
		entType := "video_project"
		entID := project.ID.String()
		_ = audit.Record(r, audit.Entry{
			TenantID:   user.TenantID,
			ActorType:  act.Type,
			ActorID:    &act.ID,
			ActorLabel: act.Label,
			Action:     "production.project_created",
			EntityType: &entType,
			EntityID:   &entID,
			IPAddress:  audit.PtrString(r.IP()),
			RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
		})
	}

	assets, err := model.Query[models.Asset]().
		WhereEq("project_id", project.ID).
		WhereEq("tenant_id", user.TenantID).
		OrderBy("scene_number").
		Oldest("created_at").
		Get(r)
	if err != nil {
		return models.VideoProject{}, err
	}
	project.Assets = assets
	return project, nil
}

func generateShotPlan(r *web.Request) (models.VideoProject, *models.CreatorJob, bool, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.VideoProject{}, nil, false, err
	}
	projectID, err := uuid.Parse(r.PathValue("project"))
	if err != nil {
		return models.VideoProject{}, nil, false, &web.Error{Status: http.StatusNotFound, Message: "Production project not found"}
	}
	user := models.CurrentUser(r)
	project, err := model.Query[models.VideoProject]().
		WhereEq("id", projectID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.VideoProject{}, nil, false, &web.Error{Status: http.StatusNotFound, Message: "Production project not found"}
		}
		return models.VideoProject{}, nil, false, err
	}
	script, err := model.Query[models.Script]().
		WhereEq("id", project.ScriptID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil || script.Status != models.ScriptApproved {
		return models.VideoProject{}, nil, false, &web.Error{Status: http.StatusConflict, Message: "Production planning requires an approved script"}
	}
	if len(project.ShotPlan.V) > 0 {
		assets, _ := model.Query[models.Asset]().
			WhereEq("project_id", projectID).
			WhereEq("tenant_id", user.TenantID).
			OrderBy("scene_number").
			Oldest("created_at").
			Get(r)
		project.Assets = assets
		return project, nil, false, nil
	}

	var reqProviderID *uuid.UUID
	if r.ContentLength > 0 {
		if trigger, bErr := r.Bind[JobTriggerInput](); bErr == nil && trigger.ProviderConfigID != nil && strings.TrimSpace(*trigger.ProviderConfigID) != "" {
			parsed, pErr := uuid.Parse(strings.TrimSpace(*trigger.ProviderConfigID))
			if pErr != nil {
				return models.VideoProject{}, nil, false, &web.Error{Status: http.StatusNotFound, Message: "Selected AI provider configuration not found"}
			}
			reqProviderID = &parsed
		}
	}

	plan, err := ai.SelectProviderPlan(r, user.TenantID, reqProviderID, false)
	if err != nil {
		status := http.StatusServiceUnavailable
		if reqProviderID != nil {
			status = http.StatusUnprocessableEntity
			if strings.Contains(err.Error(), "not found or is disabled") {
				status = http.StatusNotFound
			}
		}
		return models.VideoProject{}, nil, false, &web.Error{Status: status, Message: err.Error()}
	}

	act := audit.ActorFromContext(r, user)
	job, dedup, err := actions.EnqueueJob(r, actions.EnqueueInput{
		TenantID:       user.TenantID,
		CreatedBy:      act.Label,
		JobType:        "production_plan",
		EntityType:     "video_project",
		EntityID:       projectID,
		IdempotencyKey: r.Header.Get("Idempotency-Key"),
		ProviderPlan:   plan,
		Payload: map[string]any{
			"project_id": projectID.String(),
			"script_id":  script.ID.String(),
		},
	})
	if err != nil {
		return models.VideoProject{}, nil, false, err
	}

	entType := "job"
	entID := job.ID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "job.enqueued.production_plan",
		EntityType: &entType,
		EntityID:   &entID,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return project, &job, dedup, nil
}

func createAsset(r *web.Request) (models.Asset, models.ProjectStatus, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.Asset{}, "", err
	}
	projectID, err := uuid.Parse(r.PathValue("project"))
	if err != nil {
		return models.Asset{}, "", &web.Error{Status: http.StatusNotFound, Message: "Production project not found"}
	}
	form, err := r.Validate[AssetInput]()
	if err != nil {
		return models.Asset{}, "", err
	}

	user := models.CurrentUser(r)
	project, err := model.Query[models.VideoProject]().
		WhereEq("id", projectID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.Asset{}, "", &web.Error{Status: http.StatusNotFound, Message: "Production project not found"}
		}
		return models.Asset{}, "", err
	}
	if project.Status != models.ProjectPlanning &&
		project.Status != models.ProjectAssetsPending &&
		project.Status != models.ProjectReadyToRender {
		return models.Asset{}, "", &web.Error{Status: http.StatusConflict, Message: "Assets cannot be changed after rendering starts"}
	}
	if len(project.ShotPlan.V) == 0 {
		return models.Asset{}, "", &web.Error{Status: http.StatusConflict, Message: "Generate the shot plan before adding assets"}
	}
	if form.SceneNumber > len(project.ShotPlan.V) {
		return models.Asset{}, "", &web.Error{Status: http.StatusUnprocessableEntity, Message: "Scene number is outside this shot plan"}
	}

	cleanedURL, _ := ssrf.ValidatePublicHTTPURL(form.SourceURL)
	asset := models.Asset{
		ID:               uuid.NewV7(),
		TenantID:         user.TenantID,
		ProjectID:        projectID,
		SceneNumber:      form.SceneNumber,
		AssetType:        form.AssetType,
		SourceURL:        cleanedURL,
		Creator:          strings.TrimSpace(form.Creator),
		LicenseName:      strings.TrimSpace(form.LicenseName),
		Attribution:      strings.TrimSpace(form.Attribution),
		LicenseExpiresAt: form.LicenseExpiresAt,
		LicenseStatus:    models.LicenseNeedsReview,
		Notes:            strings.TrimSpace(form.Notes),
		CreatedAt:        date.Now(r),
	}
	if err := model.Create(r, &asset); err != nil {
		return models.Asset{}, "", err
	}

	projectStatus, err := actions.SyncProjectReadiness(r, user.TenantID, projectID)
	if err != nil {
		return models.Asset{}, "", err
	}

	act := audit.ActorFromContext(r, user)
	entType := "asset"
	entID := asset.ID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "asset.added",
		EntityType: &entType,
		EntityID:   &entID,
		Metadata:   map[string]any{"project_id": projectID.String(), "scene_number": form.SceneNumber},
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return asset, projectStatus, nil
}

func updateAsset(r *web.Request) (models.Asset, models.ProjectStatus, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.Asset{}, "", err
	}
	assetID, err := uuid.Parse(r.PathValue("asset"))
	if err != nil {
		return models.Asset{}, "", &web.Error{Status: http.StatusNotFound, Message: "Asset not found"}
	}
	form, err := r.Validate[AssetInput]()
	if err != nil {
		return models.Asset{}, "", err
	}
	user := models.CurrentUser(r)
	asset, err := model.Query[models.Asset]().WhereEq("id", assetID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.Asset{}, "", &web.Error{Status: http.StatusNotFound, Message: "Asset not found"}
		}
		return models.Asset{}, "", err
	}
	project, err := model.Query[models.VideoProject]().WhereEq("id", asset.ProjectID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		return models.Asset{}, "", err
	}
	if project.Status != models.ProjectPlanning &&
		project.Status != models.ProjectAssetsPending &&
		project.Status != models.ProjectReadyToRender {
		return models.Asset{}, "", &web.Error{Status: http.StatusConflict, Message: "Assets cannot be edited after rendering starts"}
	}
	if len(project.ShotPlan.V) > 0 && form.SceneNumber > len(project.ShotPlan.V) {
		return models.Asset{}, "", &web.Error{Status: http.StatusUnprocessableEntity, Message: "Scene number is outside this shot plan"}
	}

	cleanedURL, _ := ssrf.ValidatePublicHTTPURL(form.SourceURL)
	trimmedLicense := strings.TrimSpace(form.LicenseName)
	vals := db.Values{
		"scene_number":       form.SceneNumber,
		"asset_type":         form.AssetType,
		"source_url":         cleanedURL,
		"creator":            strings.TrimSpace(form.Creator),
		"license_name":       trimmedLicense,
		"attribution":        strings.TrimSpace(form.Attribution),
		"license_expires_at": form.LicenseExpiresAt,
		"notes":              strings.TrimSpace(form.Notes),
	}
	if cleanedURL != asset.SourceURL || trimmedLicense != asset.LicenseName {
		vals["license_status"] = models.LicenseNeedsReview
		vals["license_checked_by"] = nil
		vals["license_checked_at"] = nil
	}
	if err := model.Update(r, &asset, vals); err != nil {
		return models.Asset{}, "", err
	}
	updated, err := model.Query[models.Asset]().WhereEq("id", assetID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		return models.Asset{}, "", err
	}
	projectStatus, err := actions.SyncProjectReadiness(r, user.TenantID, asset.ProjectID)
	if err != nil {
		return models.Asset{}, "", err
	}

	act := audit.ActorFromContext(r, user)
	entType := "asset"
	entID := assetID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "asset.updated",
		EntityType: &entType,
		EntityID:   &entID,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return updated, projectStatus, nil
}

func verifyAllProjectAssets(r *web.Request) (int64, models.ProjectStatus, error) {
	if err := auth.Authorize(r, models.RequireReviewer()); err != nil {
		return 0, "", err
	}
	projectID, err := uuid.Parse(r.PathValue("project"))
	if err != nil {
		return 0, "", &web.Error{Status: http.StatusNotFound, Message: "Production project not found"}
	}
	user := models.CurrentUser(r)
	if _, err := model.Query[models.VideoProject]().WhereEq("id", projectID).WhereEq("tenant_id", user.TenantID).First(r); err != nil {
		if db.IsNotFound(err) {
			return 0, "", &web.Error{Status: http.StatusNotFound, Message: "Production project not found"}
		}
		return 0, "", err
	}

	act := audit.ActorFromContext(r, user)
	now := date.Now(r)
	res, err := db.Exec(r, `
UPDATE assets
SET license_status = 'verified',
    license_checked_by = ?,
    license_checked_at = ?
WHERE project_id = ? AND tenant_id = ? AND license_status = 'needs_review'
`, act.Label, now, projectID, user.TenantID)
	if err != nil {
		return 0, "", err
	}
	affected, _ := res.RowsAffected()

	projectStatus, err := actions.SyncProjectReadiness(r, user.TenantID, projectID)
	if err != nil {
		return 0, "", err
	}
	if affected > 0 {
		entType := "video_project"
		entID := projectID.String()
		_ = audit.Record(r, audit.Entry{
			TenantID:   user.TenantID,
			ActorType:  act.Type,
			ActorID:    &act.ID,
			ActorLabel: act.Label,
			Action:     "asset.license_verified_bulk",
			EntityType: &entType,
			EntityID:   &entID,
			Metadata:   map[string]any{"count": affected},
			IPAddress:  audit.PtrString(r.IP()),
			RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
		})
	}
	return affected, projectStatus, nil
}

func verifyAssetLicense(r *web.Request) (models.Asset, models.ProjectStatus, error) {
	if err := auth.Authorize(r, models.RequireReviewer()); err != nil {
		return models.Asset{}, "", err
	}
	assetID, err := uuid.Parse(r.PathValue("asset"))
	if err != nil {
		return models.Asset{}, "", &web.Error{Status: http.StatusNotFound, Message: "Asset not found"}
	}
	user := models.CurrentUser(r)
	act := audit.ActorFromContext(r, user)
	now := date.Now(r)

	res, err := db.Exec(r, `
UPDATE assets
SET license_status = 'verified',
    license_checked_by = ?,
    license_checked_at = ?
WHERE id = ? AND tenant_id = ? AND license_status IN ('needs_review', 'rejected')
`, act.Label, now, assetID, user.TenantID)
	if err != nil {
		return models.Asset{}, "", err
	}
	affected, _ := res.RowsAffected()

	asset, err := model.Query[models.Asset]().WhereEq("id", assetID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.Asset{}, "", &web.Error{Status: http.StatusNotFound, Message: "Asset not found"}
		}
		return models.Asset{}, "", err
	}
	if affected == 0 && asset.LicenseStatus != models.LicenseVerified {
		return models.Asset{}, "", &web.Error{
			Status:  http.StatusConflict,
			Message: "Cannot verify an asset in status " + string(asset.LicenseStatus),
		}
	}

	projectStatus, err := actions.SyncProjectReadiness(r, user.TenantID, asset.ProjectID)
	if err != nil {
		return models.Asset{}, "", err
	}

	entType := "asset"
	entID := assetID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "asset.license_verified",
		EntityType: &entType,
		EntityID:   &entID,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return asset, projectStatus, nil
}

func rejectAssetLicense(r *web.Request) (models.Asset, models.ProjectStatus, error) {
	if err := auth.Authorize(r, models.RequireReviewer()); err != nil {
		return models.Asset{}, "", err
	}
	assetID, err := uuid.Parse(r.PathValue("asset"))
	if err != nil {
		return models.Asset{}, "", &web.Error{Status: http.StatusNotFound, Message: "Asset not found"}
	}
	user := models.CurrentUser(r)
	act := audit.ActorFromContext(r, user)
	now := date.Now(r)

	_, err = db.Exec(r, `
UPDATE assets
SET license_status = 'rejected',
    license_checked_by = ?,
    license_checked_at = ?
WHERE id = ? AND tenant_id = ? AND license_status IN ('needs_review', 'verified')
`, act.Label, now, assetID, user.TenantID)
	if err != nil {
		return models.Asset{}, "", err
	}

	asset, err := model.Query[models.Asset]().WhereEq("id", assetID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.Asset{}, "", &web.Error{Status: http.StatusNotFound, Message: "Asset not found"}
		}
		return models.Asset{}, "", err
	}

	projectStatus, err := actions.SyncProjectReadiness(r, user.TenantID, asset.ProjectID)
	if err != nil {
		return models.Asset{}, "", err
	}

	entType := "asset"
	entID := assetID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "asset.license_rejected",
		EntityType: &entType,
		EntityID:   &entID,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return asset, projectStatus, nil
}

func reopenAssetLicense(r *web.Request) (models.Asset, models.ProjectStatus, error) {
	if err := auth.Authorize(r, models.RequireReviewer()); err != nil {
		return models.Asset{}, "", err
	}
	assetID, err := uuid.Parse(r.PathValue("asset"))
	if err != nil {
		return models.Asset{}, "", &web.Error{Status: http.StatusNotFound, Message: "Asset not found"}
	}
	user := models.CurrentUser(r)
	asset, err := model.Query[models.Asset]().WhereEq("id", assetID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.Asset{}, "", &web.Error{Status: http.StatusNotFound, Message: "Asset not found"}
		}
		return models.Asset{}, "", err
	}

	if err := model.Update(r, &asset, db.Values{
		"license_status":     models.LicenseNeedsReview,
		"license_checked_by": nil,
		"license_checked_at": nil,
	}); err != nil {
		return models.Asset{}, "", err
	}
	asset.LicenseStatus = models.LicenseNeedsReview
	asset.LicenseCheckedBy = nil
	asset.LicenseCheckedAt = nil

	projectStatus, err := actions.SyncProjectReadiness(r, user.TenantID, asset.ProjectID)
	if err != nil {
		return models.Asset{}, "", err
	}

	act := audit.ActorFromContext(r, user)
	entType := "asset"
	entID := assetID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "asset.license_reopened",
		EntityType: &entType,
		EntityID:   &entID,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return asset, projectStatus, nil
}

func deleteAsset(r *web.Request) (uuid.UUID, models.ProjectStatus, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return uuid.Nil(), "", err
	}
	assetID, err := uuid.Parse(r.PathValue("asset"))
	if err != nil {
		return uuid.Nil(), "", &web.Error{Status: http.StatusNotFound, Message: "Asset not found"}
	}
	user := models.CurrentUser(r)
	asset, err := model.Query[models.Asset]().WhereEq("id", assetID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return uuid.Nil(), "", &web.Error{Status: http.StatusNotFound, Message: "Asset not found"}
		}
		return uuid.Nil(), "", err
	}
	project, err := model.Query[models.VideoProject]().WhereEq("id", asset.ProjectID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		return uuid.Nil(), "", err
	}
	if project.Status != models.ProjectPlanning &&
		project.Status != models.ProjectAssetsPending &&
		project.Status != models.ProjectReadyToRender {
		return uuid.Nil(), "", &web.Error{Status: http.StatusConflict, Message: "Assets cannot be removed after rendering starts"}
	}

	if err := model.Delete(r, &asset); err != nil {
		return uuid.Nil(), "", err
	}
	projectStatus, err := actions.SyncProjectReadiness(r, user.TenantID, asset.ProjectID)
	if err != nil {
		return uuid.Nil(), "", err
	}

	act := audit.ActorFromContext(r, user)
	entType := "asset"
	entID := assetID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "asset.deleted",
		EntityType: &entType,
		EntityID:   &entID,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return assetID, projectStatus, nil
}

func runProjectQC(r *web.Request) (models.VideoProject, models.QCReport, error) {
	if err := auth.Authorize(r, models.RequireReviewer()); err != nil {
		return models.VideoProject{}, models.QCReport{}, err
	}
	projectID, err := uuid.Parse(r.PathValue("project"))
	if err != nil {
		return models.VideoProject{}, models.QCReport{}, &web.Error{Status: http.StatusNotFound, Message: "Production project not found"}
	}
	user := models.CurrentUser(r)
	project, report, err := actions.EvaluateProjectQC(r, user.TenantID, projectID)
	if err != nil {
		if db.IsNotFound(err) {
			return models.VideoProject{}, models.QCReport{}, &web.Error{Status: http.StatusNotFound, Message: "Production project not found"}
		}
		return models.VideoProject{}, models.QCReport{}, err
	}

	act := audit.ActorFromContext(r, user)
	entType := "video_project"
	entID := projectID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "production.qc_evaluated",
		EntityType: &entType,
		EntityID:   &entID,
		Metadata:   map[string]any{"passed": report.Passed, "blocking_count": len(report.BlockingReasons)},
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return project, report, nil
}
