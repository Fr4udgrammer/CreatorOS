package actions

import (
	"context"
	"net/http"
	"strings"
	"time"
	"uuid"

	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/queue"
	"go.laravel.com/web"

	"app/ai"
	"app/jobs"
	"app/models"
	"app/services"
)

type EnqueueInput struct {
	TenantID         uuid.UUID
	CreatedBy        string
	JobType          string
	EntityType       string
	EntityID         uuid.UUID
	Payload          map[string]any
	IdempotencyKey   string
	ProviderConfigID *uuid.UUID
	ProviderName     *string
	ProviderPlan     *ai.ProviderPlan
}

func EnqueueJob(ctx context.Context, in EnqueueInput) (models.CreatorJob, bool, error) {
	cleanedKey := strings.TrimSpace(in.IdempotencyKey)
	if len(cleanedKey) > 128 {
		cleanedKey = cleanedKey[:128]
	}

	if cleanedKey != "" {
		existing, err := model.Query[models.CreatorJob]().
			WhereEq("tenant_id", in.TenantID).
			WhereEq("idempotency_key", cleanedKey).
			First(ctx)
		if err == nil {
			return existing, true, nil
		}
		if !db.IsNotFound(err) {
			return models.CreatorJob{}, false, err
		}
	}

	var keyPtr *string
	if cleanedKey != "" {
		keyPtr = &cleanedKey
	}
	payload := make(map[string]any, len(in.Payload)+2)
	for key, value := range in.Payload {
		payload[key] = value
	}
	providerConfigID := in.ProviderConfigID
	providerName := in.ProviderName
	if in.ProviderPlan != nil && len(in.ProviderPlan.Candidates) > 0 {
		payload["_provider_plan"] = in.ProviderPlan
		candidate := in.ProviderPlan.Candidates[0]
		if candidate.ConfigID != "" {
			if parsed, err := uuid.Parse(candidate.ConfigID); err == nil {
				providerConfigID = &parsed
			}
		}
		name := string(candidate.Provider)
		providerName = &name
	}

	maxAttempts := 3
	if in.ProviderPlan != nil && len(in.ProviderPlan.Candidates) > maxAttempts {
		maxAttempts = min(len(in.ProviderPlan.Candidates), 6)
	}

	now := date.Now(ctx)
	job := models.CreatorJob{
		ID:               uuid.NewV7(),
		TenantID:         in.TenantID,
		CreatedBy:        in.CreatedBy,
		JobType:          in.JobType,
		EntityType:       in.EntityType,
		EntityID:         in.EntityID,
		ProviderConfigID: providerConfigID,
		ProviderName:     providerName,
		IdempotencyKey:   keyPtr,
		Payload:          db.NewJSON(payload),
		Status:           models.JobQueued,
		Attempts:         0,
		MaxAttempts:      maxAttempts,
		CancelRequested:  false,
		RunAfter:         now,
		CreatedAt:        now,
	}

	if err := model.Create(ctx, &job); err != nil {
		if cleanedKey != "" && db.IsUniqueViolation(err) {
			existing, findErr := model.Query[models.CreatorJob]().
				WhereEq("tenant_id", in.TenantID).
				WhereEq("idempotency_key", cleanedKey).
				First(ctx)
			if findErr == nil {
				return existing, true, nil
			}
		}
		return models.CreatorJob{}, false, err
	}

	if _, err := queue.Dispatch(ctx, jobs.RunCreatorJob{
		JobID:       job.ID,
		TenantID:    job.TenantID,
		MaxAttempts: job.MaxAttempts,
	}); err != nil {
		return models.CreatorJob{}, false, err
	}

	// Reload in case QUEUE_CONNECTION=sync already completed it during Dispatch.
	reloaded, err := model.Query[models.CreatorJob]().
		WhereEq("id", job.ID).
		WhereEq("tenant_id", in.TenantID).
		First(ctx)
	if err == nil {
		return reloaded, false, nil
	}
	return job, false, nil
}

func CancelJob(ctx context.Context, tenantID, jobID uuid.UUID) (models.CreatorJob, error) {
	var result models.CreatorJob
	err := db.Transaction(ctx, func(txCtx context.Context) error {
		job, err := model.Query[models.CreatorJob]().
			WhereEq("id", jobID).
			WhereEq("tenant_id", tenantID).
			LockForUpdate().
			First(txCtx)
		if err != nil {
			if db.IsNotFound(err) {
				return &web.Error{Status: http.StatusNotFound, Message: "Job not found"}
			}
			return err
		}

		now := date.Now(txCtx)
		switch job.Status {
		case models.JobQueued, models.JobRunning:
			msg := "Cancelled before execution"
			if job.Status == models.JobRunning {
				msg = "Cancelled by user"
			}
			if err := model.Update(txCtx, &job, db.Values{
				"status":           models.JobCancelled,
				"cancel_requested": true,
				"error_message":    msg,
				"finished_at":      now,
			}); err != nil {
				return err
			}
			if job.JobType == "plugin_render" && job.EntityType == "video_project" {
				if proj, pErr := model.Query[models.VideoProject]().
					WhereEq("id", job.EntityID).
					WhereEq("tenant_id", tenantID).
					First(txCtx); pErr == nil && proj.Status == models.ProjectRendering {
					nextStatus := models.ProjectReadyToRender
					if proj.OutputPath != nil && strings.TrimSpace(*proj.OutputPath) != "" {
						nextStatus = models.ProjectDraftRendered
					}
					_, _ = model.Query[models.VideoProject]().
						WhereEq("id", proj.ID).
						WhereEq("tenant_id", tenantID).
						Update(txCtx, db.Values{
							"status":     nextStatus,
							"updated_at": now,
						})
				}
			}
			job.Status = models.JobCancelled
			job.CancelRequested = true
			job.ErrorMessage = &msg
			job.FinishedAt = &now
		}

		result = job
		return nil
	})
	return result, err
}

func ReapStaleJobs(ctx context.Context) (int64, error) {
	staleAfter := 180 * time.Second
	if svc := services.From(ctx); svc != nil && svc.Settings.OpenAITimeout > 0 {
		staleAfter = svc.Settings.OpenAITimeout + 60*time.Second
	}
	cutoff := date.Now(ctx).Add(-staleAfter)
	requeueAt := date.Now(ctx).Add(5 * time.Second)

	res, err := db.Exec(ctx, `
UPDATE jobs
SET status = CASE
        WHEN cancel_requested = TRUE THEN 'cancelled'
        WHEN attempts < max_attempts THEN 'queued'
        ELSE 'failed'
    END,
    run_after = CASE WHEN cancel_requested = FALSE AND attempts < max_attempts THEN CAST(? AS timestamptz) ELSE run_after END,
    finished_at = CASE WHEN cancel_requested = TRUE OR attempts >= max_attempts THEN CAST(? AS timestamptz) ELSE CAST(NULL AS timestamptz) END,
    error_message = CASE
        WHEN cancel_requested = TRUE THEN 'Cancelled by user'
        ELSE 'Worker restarted before job completed'
    END
WHERE status = 'running'
  AND (cancel_requested = TRUE OR COALESCE(NULLIF(payload->>'_heartbeat_at', '')::timestamptz, started_at) < CAST(? AS timestamptz))
`, requeueAt, date.Now(ctx), cutoff)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}
