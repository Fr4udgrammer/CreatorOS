package scripts

import (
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
	"app/support/webflash"
	"app/support/webhooks"
)

type UpdateScript struct {
	Title                    validation.Sometimes[string] `json:"title"`
	Hook                     validation.Sometimes[string] `json:"hook"`
	Narration                validation.Sometimes[string] `json:"narration"`
	EstimatedDurationSeconds validation.Sometimes[*int]   `json:"estimated_duration_seconds"`
}

func (f *UpdateScript) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Title, rule.Required, rule.Min(1), rule.Max(300)),
		rule.Field(&f.Hook, rule.Required, rule.Min(1), rule.Max(4000)),
		rule.Field(&f.Narration, rule.Required, rule.Min(1)),
		rule.Field(&f.EstimatedDurationSeconds, rule.Min(1), rule.Max(86400)),
	)
}

type ChangeRequestInput struct {
	Notes string `json:"notes"`
}

func (f *ChangeRequestInput) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Notes, rule.Required, rule.Min(1), rule.Max(4000)),
	)
}

type JobTriggerInput struct {
	ProviderConfigID *string `json:"provider_config_id"`
}

type ExportQuery struct {
	Format string `json:"format"`
}

type DiffQuery struct {
	Against string `json:"against"`
}

func Update(r *web.Request) *web.Response {
	if _, err := updateScript(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Script draft saved.")
	return web.Back()
}

func UpdateAPI(r *web.Request) *web.Response {
	script, err := updateScript(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"script": script})
}

func Revise(r *web.Request) *web.Response {
	job, _, _, err := enqueueRevision(r)
	if err != nil {
		return webflash.FailAction(r, err)
	}
	inertia.Flash(r, "active_job_id", job.ID.String())
	inertia.Flash(r, "status", "Revising script from reviewer notes…")
	return web.Back()
}

func ReviseAPI(r *web.Request) *web.Response {
	job, dedup, prevID, err := enqueueRevision(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{
		"job":          job,
		"deduplicated": dedup,
		"revision_of":  prevID.String(),
	}).WithStatus(http.StatusAccepted)
}

func Approve(r *web.Request) *web.Response {
	if _, err := approveScript(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Script approved for production handoff.")
	return web.Back()
}

func ApproveAPI(r *web.Request) *web.Response {
	script, err := approveScript(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{
		"script":  script,
		"message": "Script approved for production handoff only; this does not publish anything.",
	})
}

func RequestChanges(r *web.Request) *web.Response {
	if _, err := requestScriptChanges(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Revision feedback recorded.")
	return web.Back()
}

func RequestChangesAPI(r *web.Request) *web.Response {
	script, err := requestScriptChanges(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"script": script})
}

func Export(r *web.Request) *web.Response {
	scriptID, err := uuid.Parse(r.PathValue("script"))
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Script not found"})
	}
	q, err := r.Query[ExportQuery]()
	if err != nil {
		return web.Fail(err)
	}
	format := q.Format
	if format != "json" {
		format = "md"
	}

	user := models.CurrentUser(r)
	script, err := model.Query[models.Script]().
		WhereEq("id", scriptID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Script not found"})
		}
		return web.Fail(err)
	}

	var briefPtr *models.ResearchBrief
	if script.ResearchBriefID != nil {
		brief, bErr := model.Query[models.ResearchBrief]().
			WhereEq("id", *script.ResearchBriefID).
			WhereEq("tenant_id", user.TenantID).
			First(r)
		if bErr == nil {
			briefPtr = &brief
		}
	}

	if format == "json" {
		payload, err := json.MarshalIndent(map[string]any{
			"script":         script,
			"research_brief": briefPtr,
		}, "", "  ")
		if err != nil {
			return web.Fail(err)
		}
		return web.Attachment("script-"+scriptID.String()+".json", strings.NewReader(string(payload))).
			WithHeader("Content-Type", "application/json; charset=utf-8")
	}

	md := actions.BuildScriptMarkdown(script, briefPtr)
	return web.Attachment("script-"+scriptID.String()+".md", strings.NewReader(md)).
		WithHeader("Content-Type", "text/markdown; charset=utf-8")
}

func Diff(r *web.Request) *web.Response {
	scriptID, err := uuid.Parse(r.PathValue("script"))
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Script not found"})
	}
	user := models.CurrentUser(r)
	target, err := model.Query[models.Script]().
		WhereEq("id", scriptID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Script not found"})
		}
		return web.Fail(err)
	}

	q, _ := r.Query[DiffQuery]()
	var baseID uuid.UUID
	if strings.TrimSpace(q.Against) != "" {
		baseID, err = uuid.Parse(strings.TrimSpace(q.Against))
		if err != nil {
			return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Comparison script not found"})
		}
	} else if target.ParentScriptID != nil {
		baseID = *target.ParentScriptID
	} else {
		return web.Fail(&web.Error{Status: http.StatusConflict, Message: "No prior version available to diff"})
	}

	base, err := model.Query[models.Script]().
		WhereEq("id", baseID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Comparison script not found"})
		}
		return web.Fail(err)
	}

	return web.JSON(map[string]any{
		"diff": actions.ComputeScriptDiff(base, target),
	})
}

func updateScript(r *web.Request) (models.Script, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.Script{}, err
	}
	scriptID, err := uuid.Parse(r.PathValue("script"))
	if err != nil {
		return models.Script{}, &web.Error{Status: http.StatusNotFound, Message: "Script not found"}
	}
	form, err := r.Validate[UpdateScript]()
	if err != nil {
		return models.Script{}, err
	}

	user := models.CurrentUser(r)
	current, err := model.Query[models.Script]().
		WhereEq("id", scriptID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.Script{}, &web.Error{Status: http.StatusNotFound, Message: "Script not found"}
		}
		return models.Script{}, err
	}
	if current.Status != models.ScriptDraft &&
		current.Status != models.ScriptPendingReview &&
		current.Status != models.ScriptChangesRequested {
		return models.Script{}, &web.Error{
			Status:  http.StatusConflict,
			Message: "Cannot edit script in status '" + string(current.Status) + "'",
		}
	}

	values := db.Values{"updated_at": date.Now(r)}
	var changed []string
	if form.Title.Present {
		values["title"] = strings.TrimSpace(form.Title.Value)
		changed = append(changed, "title")
	}
	if form.Hook.Present {
		values["hook"] = strings.TrimSpace(form.Hook.Value)
		changed = append(changed, "hook")
	}
	if form.Narration.Present {
		values["narration"] = strings.TrimSpace(form.Narration.Value)
		changed = append(changed, "narration")
	}
	if form.EstimatedDurationSeconds.Present {
		values["estimated_duration_seconds"] = form.EstimatedDurationSeconds.Value
		changed = append(changed, "estimated_duration_seconds")
	}

	if err := model.Update(r, &current, values); err != nil {
		return models.Script{}, err
	}
	updated, err := model.Query[models.Script]().WhereEq("id", scriptID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		return models.Script{}, err
	}

	act := audit.ActorFromContext(r, user)
	entType := "script"
	entID := scriptID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "script.edited",
		EntityType: &entType,
		EntityID:   &entID,
		Metadata:   map[string]any{"fields": changed},
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return updated, nil
}

func enqueueRevision(r *web.Request) (models.CreatorJob, bool, uuid.UUID, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.CreatorJob{}, false, uuid.Nil(), err
	}
	scriptID, err := uuid.Parse(r.PathValue("script"))
	if err != nil {
		return models.CreatorJob{}, false, uuid.Nil(), &web.Error{Status: http.StatusNotFound, Message: "Script not found"}
	}

	var reqProviderID *uuid.UUID
	if r.ContentLength > 0 {
		if trigger, bErr := r.Bind[JobTriggerInput](); bErr == nil && trigger.ProviderConfigID != nil && strings.TrimSpace(*trigger.ProviderConfigID) != "" {
			parsed, pErr := uuid.Parse(strings.TrimSpace(*trigger.ProviderConfigID))
			if pErr != nil {
				return models.CreatorJob{}, false, uuid.Nil(), &web.Error{Status: http.StatusNotFound, Message: "Selected AI provider configuration not found"}
			}
			reqProviderID = &parsed
		}
	}

	user := models.CurrentUser(r)
	plan, err := ai.SelectProviderPlan(r, user.TenantID, reqProviderID, false)
	if err != nil {
		status := http.StatusServiceUnavailable
		if reqProviderID != nil {
			status = http.StatusUnprocessableEntity
			if strings.Contains(err.Error(), "not found or is disabled") {
				status = http.StatusNotFound
			}
		}
		return models.CreatorJob{}, false, uuid.Nil(), &web.Error{Status: status, Message: err.Error()}
	}

	previous, err := model.Query[models.Script]().
		WhereEq("id", scriptID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.CreatorJob{}, false, uuid.Nil(), &web.Error{Status: http.StatusNotFound, Message: "Script not found"}
		}
		return models.CreatorJob{}, false, uuid.Nil(), err
	}
	if previous.Status != models.ScriptChangesRequested {
		return models.CreatorJob{}, false, uuid.Nil(), &web.Error{Status: http.StatusConflict, Message: "Request changes before drafting a revision"}
	}
	if previous.ResearchBriefID == nil {
		return models.CreatorJob{}, false, uuid.Nil(), &web.Error{Status: http.StatusConflict, Message: "The script's research brief is unavailable"}
	}

	act := audit.ActorFromContext(r, user)
	job, dedup, err := actions.EnqueueJob(r, actions.EnqueueInput{
		TenantID:       user.TenantID,
		CreatedBy:      act.Label,
		JobType:        "script_revise",
		EntityType:     "script",
		EntityID:       scriptID,
		IdempotencyKey: r.Header.Get("Idempotency-Key"),
		ProviderPlan:   plan,
		Payload: map[string]any{
			"script_id": scriptID.String(),
			"topic_id":  previous.TopicID.String(),
		},
	})
	if err != nil {
		return models.CreatorJob{}, false, uuid.Nil(), err
	}

	entType := "job"
	entID := job.ID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "job.enqueued.script_revise",
		EntityType: &entType,
		EntityID:   &entID,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return job, dedup, scriptID, nil
}

func approveScript(r *web.Request) (models.Script, error) {
	if err := auth.Authorize(r, models.RequireReviewer()); err != nil {
		return models.Script{}, err
	}
	scriptID, err := uuid.Parse(r.PathValue("script"))
	if err != nil {
		return models.Script{}, &web.Error{Status: http.StatusNotFound, Message: "Script not found"}
	}

	user := models.CurrentUser(r)
	act := audit.ActorFromContext(r, user)
	var reviewerID *uuid.UUID
	if act.Type == "user" {
		uid := user.ID
		reviewerID = &uid
	}

	now := date.Now(r)
	res, err := db.Exec(r, `
UPDATE scripts
SET status = 'approved',
    approved_by = ?,
    approved_at = ?,
    updated_at = ?
WHERE id = ? AND tenant_id = ? AND status = 'pending_review'
`, act.Label, now, now, scriptID, user.TenantID)
	if err != nil {
		return models.Script{}, err
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		current, findErr := model.Query[models.Script]().
			WhereEq("id", scriptID).
			WhereEq("tenant_id", user.TenantID).
			First(r)
		if findErr != nil {
			if db.IsNotFound(findErr) {
				return models.Script{}, &web.Error{Status: http.StatusNotFound, Message: "Script not found"}
			}
			return models.Script{}, findErr
		}
		return models.Script{}, &web.Error{
			Status:  http.StatusConflict,
			Message: "Cannot approve script in status " + string(current.Status),
		}
	}

	ev := models.ApprovalEvent{
		ID:         uuid.NewV7(),
		TenantID:   user.TenantID,
		EntityType: "script",
		EntityID:   scriptID,
		Decision:   models.DecisionApproved,
		ReviewerID: reviewerID,
		Reviewer:   act.Label,
		CreatedAt:  now,
	}
	if err := model.Create(r, &ev); err != nil {
		return models.Script{}, err
	}

	entType := "script"
	entID := scriptID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "script.approved",
		EntityType: &entType,
		EntityID:   &entID,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})

	approved, err := model.Query[models.Script]().WhereEq("id", scriptID).WhereEq("tenant_id", user.TenantID).First(r)
	if err == nil {
		if topic, tErr := model.Query[models.Topic]().WhereEq("id", approved.TopicID).WhereEq("tenant_id", user.TenantID).First(r); tErr == nil {
			webhooks.EmitChannelEvent(r, user.TenantID, topic.ChannelID, "script.approved", map[string]any{
				"script_id": approved.ID.String(),
				"topic_id":  topic.ID.String(),
				"title":     approved.Title,
				"version":   approved.VersionNumber,
			})
		}
	}
	return approved, err
}

func requestScriptChanges(r *web.Request) (models.Script, error) {
	if err := auth.Authorize(r, models.RequireReviewer()); err != nil {
		return models.Script{}, err
	}
	scriptID, err := uuid.Parse(r.PathValue("script"))
	if err != nil {
		return models.Script{}, &web.Error{Status: http.StatusNotFound, Message: "Script not found"}
	}
	form, err := r.Validate[ChangeRequestInput]()
	if err != nil {
		return models.Script{}, err
	}

	user := models.CurrentUser(r)
	act := audit.ActorFromContext(r, user)
	var reviewerID *uuid.UUID
	if act.Type == "user" {
		uid := user.ID
		reviewerID = &uid
	}

	now := date.Now(r)
	res, err := db.Exec(r, `
UPDATE scripts
SET status = 'changes_requested',
    updated_at = ?
WHERE id = ? AND tenant_id = ? AND status = 'pending_review'
`, now, scriptID, user.TenantID)
	if err != nil {
		return models.Script{}, err
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		current, findErr := model.Query[models.Script]().
			WhereEq("id", scriptID).
			WhereEq("tenant_id", user.TenantID).
			First(r)
		if findErr != nil {
			if db.IsNotFound(findErr) {
				return models.Script{}, &web.Error{Status: http.StatusNotFound, Message: "Script not found"}
			}
			return models.Script{}, findErr
		}
		return models.Script{}, &web.Error{
			Status:  http.StatusConflict,
			Message: "Cannot request changes for script in status " + string(current.Status),
		}
	}

	notes := strings.TrimSpace(form.Notes)
	ev := models.ApprovalEvent{
		ID:         uuid.NewV7(),
		TenantID:   user.TenantID,
		EntityType: "script",
		EntityID:   scriptID,
		Decision:   models.DecisionChangesRequested,
		ReviewerID: reviewerID,
		Reviewer:   act.Label,
		Notes:      &notes,
		CreatedAt:  now,
	}
	if err := model.Create(r, &ev); err != nil {
		return models.Script{}, err
	}

	entType := "script"
	entID := scriptID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "script.changes_requested",
		EntityType: &entType,
		EntityID:   &entID,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})

	approved, err := model.Query[models.Script]().WhereEq("id", scriptID).WhereEq("tenant_id", user.TenantID).First(r)
	if err == nil {
		if topic, tErr := model.Query[models.Topic]().WhereEq("id", approved.TopicID).WhereEq("tenant_id", user.TenantID).First(r); tErr == nil {
			webhooks.EmitChannelEvent(r, user.TenantID, topic.ChannelID, "script.approved", map[string]any{
				"script_id": approved.ID.String(),
				"topic_id":  topic.ID.String(),
				"title":     approved.Title,
				"version":   approved.VersionNumber,
			})
		}
	}
	return approved, err
}
