package topics

import (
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
)

type ListQuery struct {
	ChannelID string `json:"channel_id"`
	Limit     int    `json:"limit"`
	Offset    int    `json:"offset"`
	View      string `json:"view"`
	Stage     string `json:"stage"`
	Q         string `json:"q"`
	Sort      string `json:"sort"`
}

type StoreTopicInput struct {
	ChannelID       string `json:"channel_id"`
	Title           string `json:"title"`
	Angle           string `json:"angle"`
	AudiencePromise string `json:"audience_promise"`
	Rationale       string `json:"rationale"`
}

func (f *StoreTopicInput) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.ChannelID, rule.Required, rule.UUID),
		rule.Field(&f.Title, rule.Required, rule.Min(3), rule.Max(220)),
		rule.Field(&f.Angle, rule.Required, rule.Min(3), rule.Max(1000)),
		rule.Field(&f.AudiencePromise, rule.Max(1000)),
		rule.Field(&f.Rationale, rule.Max(1000)),
	)
}

type UpdateTopicInput struct {
	Title           string `json:"title"`
	Angle           string `json:"angle"`
	AudiencePromise string `json:"audience_promise"`
	Rationale       string `json:"rationale"`
}

func (f *UpdateTopicInput) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Title, rule.Required, rule.Min(3), rule.Max(220)),
		rule.Field(&f.Angle, rule.Required, rule.Min(3), rule.Max(1000)),
		rule.Field(&f.AudiencePromise, rule.Max(1000)),
		rule.Field(&f.Rationale, rule.Max(1000)),
	)
}

type GenerateInput struct {
	ChannelID        string  `json:"channel_id"`
	Niche            string  `json:"niche"`
	Audience         string  `json:"audience"`
	Count            int     `json:"count"`
	ProviderConfigID *string `json:"provider_config_id"`
}

func (f *GenerateInput) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.ChannelID, rule.Required, rule.UUID),
		rule.Field(&f.Niche, rule.Required, rule.Min(3), rule.Max(300)),
		rule.Field(&f.Audience, rule.Max(300)),
		rule.Field(&f.Count, rule.Min(1), rule.Max(10)),
	)
}

type JobTriggerInput struct {
	ProviderConfigID *string `json:"provider_config_id"`
}

type BatchInput struct {
	Action   string   `json:"action"`
	TopicIDs []string `json:"topic_ids"`
}

func (f *BatchInput) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Action, rule.Required, rule.In("archive", "restore")),
		rule.Field(&f.TopicIDs, rule.Required, rule.Min(1)),
	)
}

type Detail struct {
	Topic              models.Topic          `json:"topic"`
	ResearchBrief      *models.ResearchBrief `json:"research_brief"`
	Scripts            []models.Script       `json:"scripts"`
	ProductionProjects []models.VideoProject `json:"production_projects"`
	YouTubeVideos      []models.YouTubeVideo `json:"youtube_videos"`
	Jobs               []models.CreatorJob   `json:"jobs"`
}

func LoadList(r *web.Request, tenantID, channelID uuid.UUID, q ListQuery) ([]models.Topic, int, error) {
	view := q.View
	if view != "active" && view != "archived" && view != "all" {
		view = "active"
	}
	stage := q.Stage
	if stage != "idea" && stage != "researching" && stage != "researched" && stage != "scripted" {
		stage = "all"
	}
	sort := q.Sort
	if sort != "score_desc" {
		sort = "newest"
	}
	limit := q.Limit
	if limit <= 0 || limit > 250 {
		limit = 100
	}
	offset := q.Offset
	if offset < 0 {
		offset = 0
	}
	cleanedQ := strings.TrimSpace(q.Q)
	likeQ := "%" + cleanedQ + "%"

	buildFiltered := func() *model.Builder[models.Topic] {
		qb := model.Query[models.Topic]().
			WhereEq("tenant_id", tenantID).
			WhereEq("channel_id", channelID)
		switch view {
		case "active":
			qb = qb.WhereNe("status", models.TopicStatusArchived)
		case "archived":
			qb = qb.WhereEq("status", models.TopicStatusArchived)
		}
		if stage != "all" && view != "archived" {
			qb = qb.WhereEq("status", stage)
		}
		if cleanedQ != "" {
			qb = qb.WhereRaw("(title ILIKE ? OR angle ILIKE ?)", likeQ, likeQ)
		}
		return qb
	}

	total, err := buildFiltered().Count(r)
	if err != nil {
		return nil, 0, err
	}

	qb := buildFiltered()
	if sort == "score_desc" {
		qb = qb.OrderByRaw("COALESCE(priority_score, 0) DESC, created_at DESC")
	} else {
		qb = qb.Latest("created_at")
	}
	rows, err := qb.Limit(limit).Offset(offset).Get(r)
	return rows, total, err
}

func LoadDetail(r *web.Request, tenantID, topicID uuid.UUID) (*Detail, error) {
	topic, err := model.Query[models.Topic]().
		WhereEq("id", topicID).
		WhereEq("tenant_id", tenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return nil, &web.Error{Status: http.StatusNotFound, Message: "Topic not found"}
		}
		return nil, err
	}

	var briefPtr *models.ResearchBrief
	brief, err := model.Query[models.ResearchBrief]().
		WhereEq("topic_id", topicID).
		WhereEq("tenant_id", tenantID).
		Latest("created_at").
		First(r)
	if err == nil {
		briefPtr = &brief
	} else if !db.IsNotFound(err) {
		return nil, err
	}

	scripts, err := model.Query[models.Script]().
		WhereEq("topic_id", topicID).
		WhereEq("tenant_id", tenantID).
		Latest("created_at").
		Get(r)
	if err != nil {
		return nil, err
	}
	for i := range scripts {
		ev, evErr := model.Query[models.ApprovalEvent]().
			WhereEq("entity_type", "script").
			WhereEq("entity_id", scripts[i].ID).
			WhereEq("tenant_id", tenantID).
			WhereEq("decision", models.DecisionChangesRequested).
			Latest("created_at").
			First(r)
		if evErr == nil && ev.Notes != nil {
			scripts[i].RevisionNotes = ev.Notes
		}
	}

	projects, err := model.Query[models.VideoProject]().
		WhereEq("topic_id", topicID).
		WhereEq("tenant_id", tenantID).
		Latest("created_at").
		Get(r)
	if err != nil {
		return nil, err
	}
	for i := range projects {
		assets, aErr := model.Query[models.Asset]().
			WhereEq("project_id", projects[i].ID).
			WhereEq("tenant_id", tenantID).
			OrderBy("scene_number").
			Oldest("created_at").
			Get(r)
		if aErr != nil {
			return nil, aErr
		}
		projects[i].Assets = assets
	}

	jobsList, err := model.Query[models.CreatorJob]().
		WhereEq("tenant_id", tenantID).
		WhereEq("entity_id", topicID).
		Latest("created_at").
		Limit(10).
		Get(r)
	if err != nil {
		return nil, err
	}

	ytVideos, err := model.Query[models.YouTubeVideo]().
		WhereEq("tenant_id", tenantID).
		WhereEq("topic_id", topicID).
		Latest("created_at").
		Limit(15).
		Get(r)
	if err != nil {
		return nil, err
	}

	return &Detail{
		Topic:              topic,
		ResearchBrief:      briefPtr,
		Scripts:            scripts,
		ProductionProjects: projects,
		YouTubeVideos:      ytVideos,
		Jobs:               jobsList,
	}, nil
}

func Index(r *web.Request) *web.Response {
	q, err := r.Query[ListQuery]()
	if err != nil {
		return web.Fail(err)
	}
	channelID, err := uuid.Parse(strings.TrimSpace(q.ChannelID))
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusUnprocessableEntity, Message: "Valid channel_id query parameter is required"})
	}
	user := models.CurrentUser(r)
	rows, total, err := LoadList(r, user.TenantID, channelID, q)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"topics": rows, "total": total})
}

func Show(r *web.Request) *web.Response {
	topicID, err := uuid.Parse(r.PathValue("topic"))
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Topic not found"})
	}
	user := models.CurrentUser(r)
	detail, err := LoadDetail(r, user.TenantID, topicID)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(detail)
}

func Store(r *web.Request) *web.Response {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return web.Fail(err)
	}
	form, err := r.Validate[StoreTopicInput]()
	if err != nil {
		return web.Fail(err)
	}
	user := models.CurrentUser(r)
	channelID, _ := uuid.Parse(form.ChannelID)
	if _, err := model.Query[models.Channel]().WhereEq("id", channelID).WhereEq("tenant_id", user.TenantID).First(r); err != nil {
		if db.IsNotFound(err) {
			return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Channel not found"})
		}
		return web.Fail(err)
	}

	var promisePtr *string
	if trimmed := strings.TrimSpace(form.AudiencePromise); trimmed != "" {
		promisePtr = &trimmed
	}
	var rationalePtr *string
	if trimmed := strings.TrimSpace(form.Rationale); trimmed != "" {
		rationalePtr = &trimmed
	}

	now := date.Now(r)
	topic := models.Topic{
		ID:              uuid.NewV7(),
		TenantID:        user.TenantID,
		ChannelID:       channelID,
		Title:           strings.TrimSpace(form.Title),
		Angle:           strings.TrimSpace(form.Angle),
		AudiencePromise: promisePtr,
		Rationale:       rationalePtr,
		Status:          models.TopicStatusIdea,
		CreatedAt:       now,
		UpdatedAt:       now,
	}
	if err := model.Create(r, &topic); err != nil {
		return web.Fail(err)
	}

	act := audit.ActorFromContext(r, user)
	entType := "topic"
	entID := topic.ID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "topic.created_manual",
		EntityType: &entType,
		EntityID:   &entID,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})

	inertia.Flash(r, "status", "Topic added to your board.")
	return web.Redirect("/?channel=" + channelID.String() + "&topic=" + topic.ID.String())
}

func Update(r *web.Request) *web.Response {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return web.Fail(err)
	}
	topicID, err := uuid.Parse(r.PathValue("topic"))
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Topic not found"})
	}
	form, err := r.Validate[UpdateTopicInput]()
	if err != nil {
		return web.Fail(err)
	}
	user := models.CurrentUser(r)
	topic, err := model.Query[models.Topic]().WhereEq("id", topicID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "Topic not found"})
		}
		return web.Fail(err)
	}

	var promiseVal any
	if trimmed := strings.TrimSpace(form.AudiencePromise); trimmed != "" {
		promiseVal = trimmed
	}
	var rationaleVal any
	if trimmed := strings.TrimSpace(form.Rationale); trimmed != "" {
		rationaleVal = trimmed
	}

	if err := model.Update(r, &topic, db.Values{
		"title":            strings.TrimSpace(form.Title),
		"angle":            strings.TrimSpace(form.Angle),
		"audience_promise": promiseVal,
		"rationale":        rationaleVal,
		"updated_at":       date.Now(r),
	}); err != nil {
		return web.Fail(err)
	}

	act := audit.ActorFromContext(r, user)
	entType := "topic"
	entID := topicID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "topic.updated",
		EntityType: &entType,
		EntityID:   &entID,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})

	inertia.Flash(r, "status", "Topic updated.")
	return web.Back()
}

func Generate(r *web.Request) *web.Response {
	job, _, err := enqueueGenerate(r)
	if err != nil {
		return webflash.FailAction(r, err)
	}
	inertia.Flash(r, "active_job_id", job.ID.String())
	inertia.Flash(r, "status", "Generating topic ideas…")
	return web.Back()
}

func GenerateAPI(r *web.Request) *web.Response {
	job, dedup, err := enqueueGenerate(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"job": job, "deduplicated": dedup}).WithStatus(http.StatusAccepted)
}

func Research(r *web.Request) *web.Response {
	job, _, err := enqueueResearch(r)
	if err != nil {
		return webflash.FailAction(r, err)
	}
	inertia.Flash(r, "active_job_id", job.ID.String())
	inertia.Flash(r, "status", "Researching topic & citations…")
	return web.Back()
}

func ResearchAPI(r *web.Request) *web.Response {
	job, dedup, err := enqueueResearch(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"job": job, "deduplicated": dedup}).WithStatus(http.StatusAccepted)
}

func Script(r *web.Request) *web.Response {
	job, _, err := enqueueScript(r)
	if err != nil {
		return webflash.FailAction(r, err)
	}
	inertia.Flash(r, "active_job_id", job.ID.String())
	inertia.Flash(r, "status", "Drafting script…")
	return web.Back()
}

func ScriptAPI(r *web.Request) *web.Response {
	job, dedup, err := enqueueScript(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{
		"job":               job,
		"deduplicated":      dedup,
		"approval_required": true,
	}).WithStatus(http.StatusAccepted)
}

func Archive(r *web.Request) *web.Response {
	if _, err := archiveTopic(r); err != nil {
		return webflash.FailAction(r, err)
	}
	inertia.Flash(r, "status", "Topic archived.")
	return web.Back()
}

func ArchiveAPI(r *web.Request) *web.Response {
	topic, err := archiveTopic(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"topic": topic})
}

func Restore(r *web.Request) *web.Response {
	if _, err := restoreTopic(r); err != nil {
		return webflash.FailAction(r, err)
	}
	inertia.Flash(r, "status", "Topic restored.")
	return web.Back()
}

func RestoreAPI(r *web.Request) *web.Response {
	topic, err := restoreTopic(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"topic": topic})
}

func Batch(r *web.Request) *web.Response {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return web.Fail(err)
	}
	form, err := r.Validate[BatchInput]()
	if err != nil {
		return web.Fail(err)
	}
	user := models.CurrentUser(r)
	now := date.Now(r)
	count := 0
	for _, rawID := range form.TopicIDs {
		tid, parseErr := uuid.Parse(strings.TrimSpace(rawID))
		if parseErr != nil {
			continue
		}
		if form.Action == "archive" {
			affected, uErr := db.Exec(r, `
UPDATE topics
SET status_before_archive = status,
    status = 'archived',
    archived_at = ?,
    updated_at = ?
WHERE id = ? AND tenant_id = ? AND status <> 'archived'
`, now, now, tid, user.TenantID)
			if uErr == nil {
				if n, _ := affected.RowsAffected(); n > 0 {
					count++
				}
			}
		} else {
			affected, uErr := db.Exec(r, `
UPDATE topics
SET status = COALESCE(status_before_archive, 'idea'),
    status_before_archive = NULL,
    archived_at = NULL,
    updated_at = ?
WHERE id = ? AND tenant_id = ? AND status = 'archived'
`, now, tid, user.TenantID)
			if uErr == nil {
				if n, _ := affected.RowsAffected(); n > 0 {
					count++
				}
			}
		}
	}
	inertia.Flash(r, "status", "Updated selected topics.")
	_ = count
	return web.Back()
}

func requireProvider(r *web.Request, tenantID uuid.UUID, providerConfigID *string, needsWebSearch bool) (*ai.ProviderPlan, error) {
	var reqID *uuid.UUID
	if providerConfigID != nil && strings.TrimSpace(*providerConfigID) != "" {
		parsed, err := uuid.Parse(strings.TrimSpace(*providerConfigID))
		if err != nil {
			return nil, &web.Error{Status: http.StatusNotFound, Message: "Selected AI provider configuration not found"}
		}
		reqID = &parsed
	}
	plan, err := ai.SelectProviderPlan(r, tenantID, reqID, needsWebSearch)
	if err != nil {
		status := http.StatusServiceUnavailable
		if reqID != nil {
			status = http.StatusUnprocessableEntity
			if strings.Contains(err.Error(), "not found or is disabled") {
				status = http.StatusNotFound
			}
		}
		return nil, &web.Error{Status: status, Message: err.Error()}
	}
	return plan, nil
}

func enqueueGenerate(r *web.Request) (models.CreatorJob, bool, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.CreatorJob{}, false, err
	}
	form, err := r.Validate[GenerateInput]()
	if err != nil {
		return models.CreatorJob{}, false, err
	}
	user := models.CurrentUser(r)
	plan, err := requireProvider(r, user.TenantID, form.ProviderConfigID, false)
	if err != nil {
		return models.CreatorJob{}, false, err
	}
	channelID, _ := uuid.Parse(form.ChannelID)
	if _, err := model.Query[models.Channel]().WhereEq("id", channelID).WhereEq("tenant_id", user.TenantID).First(r); err != nil {
		if db.IsNotFound(err) {
			return models.CreatorJob{}, false, &web.Error{Status: http.StatusNotFound, Message: "Channel not found"}
		}
		return models.CreatorJob{}, false, err
	}

	audience := strings.TrimSpace(form.Audience)
	if audience == "" {
		audience = "Curious English-speaking adults"
	}
	count := form.Count
	if count <= 0 {
		count = 5
	}

	act := audit.ActorFromContext(r, user)
	job, dedup, err := actions.EnqueueJob(r, actions.EnqueueInput{
		TenantID:       user.TenantID,
		CreatedBy:      act.Label,
		JobType:        "topic_generate",
		EntityType:     "channel",
		EntityID:       channelID,
		IdempotencyKey: r.Header.Get("Idempotency-Key"),
		ProviderPlan:   plan,
		Payload: map[string]any{
			"channel_id": channelID.String(),
			"niche":      strings.TrimSpace(form.Niche),
			"audience":   audience,
			"count":      count,
		},
	})
	if err != nil {
		return models.CreatorJob{}, false, err
	}

	entType := "job"
	entID := job.ID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "job.enqueued.topic_generate",
		EntityType: &entType,
		EntityID:   &entID,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return job, dedup, nil
}

func parseOptionalTrigger(r *web.Request) *string {
	if r.ContentLength == 0 {
		return nil
	}
	if trigger, err := r.Bind[JobTriggerInput](); err == nil {
		return trigger.ProviderConfigID
	}
	return nil
}

func enqueueResearch(r *web.Request) (models.CreatorJob, bool, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.CreatorJob{}, false, err
	}
	topicID, err := uuid.Parse(r.PathValue("topic"))
	if err != nil {
		return models.CreatorJob{}, false, &web.Error{Status: http.StatusNotFound, Message: "Topic not found"}
	}
	user := models.CurrentUser(r)
	plan, err := requireProvider(r, user.TenantID, parseOptionalTrigger(r), true)
	if err != nil {
		return models.CreatorJob{}, false, err
	}
	topic, err := model.Query[models.Topic]().WhereEq("id", topicID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.CreatorJob{}, false, &web.Error{Status: http.StatusNotFound, Message: "Topic not found"}
		}
		return models.CreatorJob{}, false, err
	}
	if topic.Status == models.TopicStatusArchived {
		return models.CreatorJob{}, false, &web.Error{Status: http.StatusConflict, Message: "Restore archived topic before researching"}
	}

	act := audit.ActorFromContext(r, user)
	job, dedup, err := actions.EnqueueJob(r, actions.EnqueueInput{
		TenantID:       user.TenantID,
		CreatedBy:      act.Label,
		JobType:        "topic_research",
		EntityType:     "topic",
		EntityID:       topicID,
		IdempotencyKey: r.Header.Get("Idempotency-Key"),
		ProviderPlan:   plan,
		Payload:        map[string]any{"topic_id": topicID.String()},
	})
	if err != nil {
		return models.CreatorJob{}, false, err
	}

	entType := "job"
	entID := job.ID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "job.enqueued.topic_research",
		EntityType: &entType,
		EntityID:   &entID,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return job, dedup, nil
}

func enqueueScript(r *web.Request) (models.CreatorJob, bool, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.CreatorJob{}, false, err
	}
	topicID, err := uuid.Parse(r.PathValue("topic"))
	if err != nil {
		return models.CreatorJob{}, false, &web.Error{Status: http.StatusNotFound, Message: "Topic not found"}
	}
	user := models.CurrentUser(r)
	plan, err := requireProvider(r, user.TenantID, parseOptionalTrigger(r), false)
	if err != nil {
		return models.CreatorJob{}, false, err
	}
	topic, err := model.Query[models.Topic]().WhereEq("id", topicID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.CreatorJob{}, false, &web.Error{Status: http.StatusNotFound, Message: "Topic not found"}
		}
		return models.CreatorJob{}, false, err
	}
	if topic.Status == models.TopicStatusArchived {
		return models.CreatorJob{}, false, &web.Error{Status: http.StatusConflict, Message: "Restore archived topic before drafting script"}
	}

	brief, err := model.Query[models.ResearchBrief]().
		WhereEq("topic_id", topicID).
		WhereEq("tenant_id", user.TenantID).
		Latest("created_at").
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.CreatorJob{}, false, &web.Error{Status: http.StatusConflict, Message: "Generate a research brief first"}
		}
		return models.CreatorJob{}, false, err
	}

	act := audit.ActorFromContext(r, user)
	job, dedup, err := actions.EnqueueJob(r, actions.EnqueueInput{
		TenantID:       user.TenantID,
		CreatedBy:      act.Label,
		JobType:        "script_create",
		EntityType:     "topic",
		EntityID:       topicID,
		IdempotencyKey: r.Header.Get("Idempotency-Key"),
		ProviderPlan:   plan,
		Payload:        map[string]any{"topic_id": topicID.String(), "research_brief_id": brief.ID.String()},
	})
	if err != nil {
		return models.CreatorJob{}, false, err
	}

	entType := "job"
	entID := job.ID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "job.enqueued.script_create",
		EntityType: &entType,
		EntityID:   &entID,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return job, dedup, nil
}

func archiveTopic(r *web.Request) (models.Topic, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.Topic{}, err
	}
	topicID, err := uuid.Parse(r.PathValue("topic"))
	if err != nil {
		return models.Topic{}, &web.Error{Status: http.StatusNotFound, Message: "Topic not found"}
	}
	user := models.CurrentUser(r)
	now := date.Now(r)

	res, err := db.Exec(r, `
UPDATE topics
SET status_before_archive = status,
    status = 'archived',
    archived_at = ?,
    updated_at = ?
WHERE id = ? AND tenant_id = ? AND status <> 'archived'
`, now, now, topicID, user.TenantID)
	if err != nil {
		return models.Topic{}, err
	}
	rows, _ := res.RowsAffected()

	topic, err := model.Query[models.Topic]().WhereEq("id", topicID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.Topic{}, &web.Error{Status: http.StatusNotFound, Message: "Topic not found"}
		}
		return models.Topic{}, err
	}
	if rows > 0 {
		act := audit.ActorFromContext(r, user)
		entType := "topic"
		entID := topicID.String()
		_ = audit.Record(r, audit.Entry{
			TenantID:   user.TenantID,
			ActorType:  act.Type,
			ActorID:    &act.ID,
			ActorLabel: act.Label,
			Action:     "topic.archived",
			EntityType: &entType,
			EntityID:   &entID,
			IPAddress:  audit.PtrString(r.IP()),
			RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
		})
	}
	return topic, nil
}

func restoreTopic(r *web.Request) (models.Topic, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.Topic{}, err
	}
	topicID, err := uuid.Parse(r.PathValue("topic"))
	if err != nil {
		return models.Topic{}, &web.Error{Status: http.StatusNotFound, Message: "Topic not found"}
	}
	user := models.CurrentUser(r)
	now := date.Now(r)

	res, err := db.Exec(r, `
UPDATE topics
SET status = COALESCE(status_before_archive, 'idea'),
    status_before_archive = NULL,
    archived_at = NULL,
    updated_at = ?
WHERE id = ? AND tenant_id = ? AND status = 'archived'
`, now, topicID, user.TenantID)
	if err != nil {
		return models.Topic{}, err
	}
	rows, _ := res.RowsAffected()

	topic, err := model.Query[models.Topic]().WhereEq("id", topicID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.Topic{}, &web.Error{Status: http.StatusNotFound, Message: "Topic not found"}
		}
		return models.Topic{}, err
	}
	if rows > 0 {
		act := audit.ActorFromContext(r, user)
		entType := "topic"
		entID := topicID.String()
		_ = audit.Record(r, audit.Entry{
			TenantID:   user.TenantID,
			ActorType:  act.Type,
			ActorID:    &act.ID,
			ActorLabel: act.Label,
			Action:     "topic.restored",
			EntityType: &entType,
			EntityID:   &entID,
			IPAddress:  audit.PtrString(r.IP()),
			RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
		})
	}
	return topic, nil
}
