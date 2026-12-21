package actions

import (
	"context"
	"encoding/csv"
	"fmt"
	"strings"
	"time"
	"uuid"

	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/model"

	"app/models"
	"app/support/webhooks"
)

func SyncProjectReadiness(ctx context.Context, tenantID, projectID uuid.UUID) (models.ProjectStatus, error) {
	project, err := model.Query[models.VideoProject]().
		WhereEq("id", projectID).
		WhereEq("tenant_id", tenantID).
		First(ctx)
	if err != nil {
		return models.ProjectPlanning, err
	}

	if project.Status != models.ProjectPlanning &&
		project.Status != models.ProjectAssetsPending &&
		project.Status != models.ProjectReadyToRender {
		return project.Status, nil
	}

	shotPlan := project.ShotPlan.V
	if len(shotPlan) == 0 {
		return project.Status, nil
	}

	assets, err := model.Query[models.Asset]().
		WhereEq("project_id", projectID).
		WhereEq("tenant_id", tenantID).
		Get(ctx)
	if err != nil {
		return project.Status, err
	}

	hasUnverified := false
	verifiedScenes := make(map[int]bool, len(assets))
	for _, a := range assets {
		if a.LicenseStatus == models.LicenseNeedsReview || a.LicenseStatus == models.LicenseRejected {
			hasUnverified = true
		}
		if a.LicenseStatus == models.LicenseVerified {
			verifiedScenes[a.SceneNumber] = true
		}
	}

	allCovered := len(assets) > 0 && !hasUnverified
	if allCovered {
		for scene := 1; scene <= len(shotPlan); scene++ {
			if !verifiedScenes[scene] {
				allCovered = false
				break
			}
		}
	}

	nextStatus := models.ProjectAssetsPending
	if allCovered {
		nextStatus = models.ProjectReadyToRender
	}

	if nextStatus != project.Status {
		now := date.Now(ctx)
		if err := model.Update(ctx, &project, db.Values{
			"status":     nextStatus,
			"updated_at": now,
		}); err != nil {
			return project.Status, err
		}
	}

	return nextStatus, nil
}

func EvaluateProjectQC(ctx context.Context, tenantID, projectID uuid.UUID) (models.VideoProject, models.QCReport, error) {
	project, err := model.Query[models.VideoProject]().
		WhereEq("id", projectID).
		WhereEq("tenant_id", tenantID).
		First(ctx)
	if err != nil {
		return models.VideoProject{}, models.QCReport{}, err
	}

	assets, err := model.Query[models.Asset]().
		WhereEq("project_id", projectID).
		WhereEq("tenant_id", tenantID).
		OrderBy("scene_number").
		Oldest("created_at").
		Get(ctx)
	if err != nil {
		return models.VideoProject{}, models.QCReport{}, err
	}

	now := date.Now(ctx)
	today := date.Today(ctx)
	soon := today.AddDays(14)

	totalScenes := len(project.ShotPlan.V)
	totalDuration := 0
	for _, shot := range project.ShotPlan.V {
		totalDuration += shot.DurationSeconds
	}

	verifiedScenes := map[int]bool{}
	var blocking []string
	var warnings []string
	expiringSoon := 0
	expired := 0

	if totalScenes == 0 {
		blocking = append(blocking, "Generate a scene shot plan before running preflight QC.")
	}

	for _, a := range assets {
		switch a.LicenseStatus {
		case models.LicenseVerified:
			verifiedScenes[a.SceneNumber] = true
		case models.LicenseNeedsReview:
			blocking = append(blocking, fmt.Sprintf("Scene %d asset (%s) still needs license verification.", a.SceneNumber, a.Creator))
		case models.LicenseRejected:
			blocking = append(blocking, fmt.Sprintf("Scene %d asset (%s) has a rejected license.", a.SceneNumber, a.Creator))
		}

		if strings.Contains(strings.ToUpper(a.LicenseName), "CC BY") && strings.TrimSpace(a.Attribution) == "" {
			warnings = append(warnings, fmt.Sprintf("Scene %d (%s) uses %s without attribution text.", a.SceneNumber, a.Creator, a.LicenseName))
		}

		if a.LicenseExpiresAt != nil {
			if a.LicenseExpiresAt.Before(today) {
				expired++
				blocking = append(blocking, fmt.Sprintf("Scene %d license expired on %s.", a.SceneNumber, a.LicenseExpiresAt.String()))
			} else if !a.LicenseExpiresAt.After(soon) {
				expiringSoon++
				warnings = append(warnings, fmt.Sprintf("Scene %d license expires soon (%s).", a.SceneNumber, a.LicenseExpiresAt.String()))
			}
		}
	}

	for scene := 1; scene <= totalScenes; scene++ {
		if !verifiedScenes[scene] {
			blocking = append(blocking, fmt.Sprintf("Scene %d has no verified asset.", scene))
		}
	}

	if warnings == nil {
		warnings = []string{}
	}
	if blocking == nil {
		blocking = []string{}
	}

	passed := len(blocking) == 0 && totalScenes > 0
	report := models.QCReport{
		Passed:          passed,
		CheckedAt:       now.UTC().Format(time.RFC3339),
		TotalScenes:     totalScenes,
		VerifiedScenes:  len(verifiedScenes),
		TotalDurationS:  totalDuration,
		ExpiringSoon:    expiringSoon,
		ExpiredAssets:   expired,
		Warnings:        warnings,
		BlockingReasons: blocking,
	}

	nextStatus := models.ProjectQCFailed
	if passed {
		nextStatus = models.ProjectQCPassed
	}

	if err := model.Update(ctx, &project, db.Values{
		"qc_report":  db.NewJSON(report),
		"status":     nextStatus,
		"updated_at": now,
	}); err != nil {
		return models.VideoProject{}, models.QCReport{}, err
	}

	project.QCReport = db.NewJSON(report)
	project.Status = nextStatus
	project.Assets = assets

	if nextStatus == models.ProjectQCPassed {
		if topic, tErr := model.Query[models.Topic]().WhereEq("id", project.TopicID).WhereEq("tenant_id", tenantID).First(ctx); tErr == nil {
			webhooks.EmitChannelEvent(ctx, tenantID, topic.ChannelID, "project.qc_passed", map[string]any{
				"project_id":   project.ID.String(),
				"topic_id":     topic.ID.String(),
				"script_id":    project.ScriptID.String(),
				"output_path":  project.OutputPath,
				"total_scenes": report.TotalScenes,
			})
		}
	}
	return project, report, nil
}

func BuildProductionManifestCSV(assets []models.Asset) (string, error) {
	var sb strings.Builder
	w := csv.NewWriter(&sb)
	if err := w.Write([]string{
		"scene_number",
		"asset_type",
		"source_url",
		"creator",
		"license_name",
		"attribution",
		"license_status",
		"license_checked_by",
		"license_checked_at",
		"license_expires_at",
	}); err != nil {
		return "", err
	}

	for _, a := range assets {
		checkedBy := ""
		if a.LicenseCheckedBy != nil {
			checkedBy = *a.LicenseCheckedBy
		}
		checkedAt := ""
		if a.LicenseCheckedAt != nil {
			checkedAt = a.LicenseCheckedAt.UTC().Format(time.RFC3339)
		}
		expiresAt := ""
		if a.LicenseExpiresAt != nil {
			expiresAt = a.LicenseExpiresAt.String()
		}
		if err := w.Write([]string{
			fmt.Sprintf("%d", a.SceneNumber),
			a.AssetType,
			a.SourceURL,
			a.Creator,
			a.LicenseName,
			a.Attribution,
			string(a.LicenseStatus),
			checkedBy,
			checkedAt,
			expiresAt,
		}); err != nil {
			return "", err
		}
	}
	w.Flush()
	return sb.String(), w.Error()
}
