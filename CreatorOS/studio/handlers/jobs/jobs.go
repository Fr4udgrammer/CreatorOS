package jobs

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"
	"uuid"

	"go.laravel.com/auth"
	"go.laravel.com/db"
	"go.laravel.com/inertia"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/actions"
	"app/models"
	"app/support/audit"
)

type ListQuery struct {
	Status string `json:"status"`
	Limit  int    `json:"limit"`
}

func Index(r *web.Request) *web.Response {
	q, err := r.Query[ListQuery]()
	if err != nil {
		return web.Fail(err)
	}
	limit := q.Limit
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	user := models.CurrentUser(r)
	qb := model.Query[models.CreatorJob]().WhereEq("tenant_id", user.TenantID)
	if q.Status != "" && q.Status != "all" {
		qb = qb.WhereEq("status", q.Status)
	}
	rows, err := qb.Latest("created_at").Limit(limit).Get(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"jobs": rows})
}

func Show(r *web.Request) *web.Response {
	jobID, err := uuid.Parse(r.PathValue("job"))
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Job not found"})
	}
	user := models.CurrentUser(r)
	job, err := model.Query[models.CreatorJob]().
		WhereEq("id", jobID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Job not found"})
		}
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"job": job})
}

func Cancel(r *web.Request) *web.Response {
	if _, err := cancelJob(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Cancellation requested for job.")
	return web.Back()
}

func CancelAPI(r *web.Request) *web.Response {
	job, err := cancelJob(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"job": job})
}

// Stream emits Server-Sent Events as a background AI job progresses until it reaches a terminal state.
func Stream(r *web.Request) *web.Response {
	jobID, err := uuid.Parse(r.PathValue("job"))
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Job not found"})
	}
	user := models.CurrentUser(r)
	initial, err := model.Query[models.CreatorJob]().
		WhereEq("id", jobID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Job not found"})
		}
		return web.Fail(err)
	}

	ctx := r.Context()
	tenantID := user.TenantID

	return web.Stream(func(w io.Writer) error {
		sendEvent := func(job models.CreatorJob) error {
			b, mErr := json.Marshal(job)
			if mErr != nil {
				return mErr
			}
			_, wErr := fmt.Fprintf(w, "event: job\ndata: %s\n\n", string(b))
			return wErr
		}

		if err := sendEvent(initial); err != nil {
			return err
		}
		if isTerminal(initial.Status) {
			return nil
		}

		ticker := time.NewTicker(900 * time.Millisecond)
		defer ticker.Stop()

		lastStatus := initial.Status
		lastCancel := initial.CancelRequested
		lastAttempts := initial.Attempts
		lastProgress := jobProgress(initial)
		lastError := ptrStr(initial.ErrorMessage)

		for {
			select {
			case <-ctx.Done():
				return nil
			case <-ticker.C:
				curr, qErr := model.Query[models.CreatorJob]().
					WhereEq("id", jobID).
					WhereEq("tenant_id", tenantID).
					First(ctx)
				if qErr != nil {
					return nil
				}
				currProgress := jobProgress(curr)
				currError := ptrStr(curr.ErrorMessage)
				if curr.Status != lastStatus ||
					curr.CancelRequested != lastCancel ||
					curr.Attempts != lastAttempts ||
					currProgress != lastProgress ||
					currError != lastError ||
					isTerminal(curr.Status) {
					if err := sendEvent(curr); err != nil {
						return err
					}
					lastStatus = curr.Status
					lastCancel = curr.CancelRequested
					lastAttempts = curr.Attempts
					lastProgress = currProgress
					lastError = currError
				} else {
					if _, err := fmt.Fprint(w, ": heartbeat\n\n"); err != nil {
						return err
					}
				}
				if isTerminal(curr.Status) {
					return nil
				}
			}
		}
	}).
		WithHeader("Content-Type", "text/event-stream").
		WithHeader("Cache-Control", "no-cache").
		WithHeader("X-Accel-Buffering", "no")
}

func isTerminal(s models.JobStatus) bool {
	return s == models.JobSucceeded || s == models.JobFailed || s == models.JobCancelled
}

func jobProgress(j models.CreatorJob) string {
	if j.Payload.V == nil {
		return ""
	}
	if s, ok := j.Payload.V["_progress"].(string); ok {
		return s
	}
	return ""
}

func ptrStr(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func cancelJob(r *web.Request) (models.CreatorJob, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.CreatorJob{}, err
	}
	jobID, err := uuid.Parse(r.PathValue("job"))
	if err != nil {
		return models.CreatorJob{}, &web.Error{Status: http.StatusNotFound, Message: "Job not found"}
	}
	user := models.CurrentUser(r)
	job, err := actions.CancelJob(r, user.TenantID, jobID)
	if err != nil {
		return models.CreatorJob{}, err
	}

	act := audit.ActorFromContext(r, user)
	entType := "job"
	entID := jobID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "job.cancel_requested",
		EntityType: &entType,
		EntityID:   &entID,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return job, nil
}
