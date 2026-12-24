package jobs

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"math/rand/v2"
	"strings"
	"time"
	"uuid"

	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/numeric"
	"go.laravel.com/queue"

	"app/ai"
	"app/models"
	"app/support/audit"
)

type RunCreatorJob struct {
	JobID       uuid.UUID `json:"job_id"`
	TenantID    uuid.UUID `json:"tenant_id"`
	MaxAttempts int       `json:"max_attempts,omitempty"`
}

func (j RunCreatorJob) JobOptions() queue.Options {
	tries := max(j.MaxAttempts, 6)
	return queue.Options{
		Tries:   tries,
		Timeout: 45 * time.Minute,
		Backoff: []time.Duration{15 * time.Second, 30 * time.Second},
	}
}

func (j RunCreatorJob) Failed(ctx context.Context, failErr error) error {
	row, err := model.Query[models.CreatorJob]().
		WhereEq("id", j.JobID).
		WhereEq("tenant_id", j.TenantID).
		First(ctx)
	if err != nil {
		if db.IsNotFound(err) {
			return nil
		}
		return err
	}
	if row.Status == models.JobSucceeded || row.Status == models.JobFailed || row.Status == models.JobCancelled {
		return nil
	}
	msg := ""
	if row.ErrorMessage != nil && strings.TrimSpace(*row.ErrorMessage) != "" {
		msg = *row.ErrorMessage
	} else if failErr != nil {
		msg = truncateStr(failErr.Error(), 2000)
	} else {
		msg = "Background job failed permanently."
	}
	now := date.Now(ctx)
	_, err = model.Query[models.CreatorJob]().
		WhereEq("id", j.JobID).
		WhereEq("tenant_id", j.TenantID).
		WhereIn("status", []any{models.JobQueued, models.JobRunning}).
		Update(ctx, db.Values{
			"status":        models.JobFailed,
			"error_message": msg,
			"finished_at":   now,
		})
	return err
}

func (j RunCreatorJob) Handle(ctx context.Context) error {
	var job models.CreatorJob
	err := db.Transaction(ctx, func(txCtx context.Context) error {
		row, err := model.Query[models.CreatorJob]().
			WhereEq("id", j.JobID).
			WhereEq("tenant_id", j.TenantID).
			LockForUpdate().
			First(txCtx)
		if err != nil {
			return err
		}
		if row.Status == models.JobCancelled || row.CancelRequested {
			now := date.Now(txCtx)
			msg := "Cancelled before execution"
			if err := model.Update(txCtx, &row, db.Values{
				"status":        models.JobCancelled,
				"error_message": msg,
				"finished_at":   now,
			}); err != nil {
				return err
			}
			job = row
			job.Status = models.JobCancelled
			return nil
		}
		if row.Status == models.JobSucceeded {
			job = row
			return nil
		}

		now := date.Now(txCtx)
		if err := model.Update(txCtx, &row, db.Values{
			"status":     models.JobRunning,
			"attempts":   row.Attempts + 1,
			"started_at": now,
		}); err != nil {
			return err
		}
		job = row
		return nil
	})
	if err != nil {
		if db.IsNotFound(err) {
			return queue.Delete()
		}
		return err
	}

	if job.Status == models.JobCancelled || job.Status == models.JobSucceeded {
		return nil
	}
	if candidate, ok := ai.ProviderCandidateForAttempt(job); ok {
		var providerConfigID *uuid.UUID
		if candidate.ConfigID != "" {
			parsed, err := uuid.Parse(candidate.ConfigID)
			if err != nil {
				return err
			}
			providerConfigID = &parsed
		}
		providerName := string(candidate.Provider)
		nextPayload := maps.Clone(job.Payload.V)
		if nextPayload == nil {
			nextPayload = make(map[string]any, 2)
		}
		nextPayload["_selected_model_name"] = candidate.ModelName
		nextPayload["_selected_environment_fallback"] = candidate.EnvironmentFallback
		if err := model.Update(ctx, &job, db.Values{
			"provider_config_id": providerConfigID,
			"provider_name":      providerName,
			"payload":            db.NewJSON(nextPayload),
		}); err != nil {
			return err
		}
	}

	runCtx, cancelRun := context.WithCancel(ctx)
	defer cancelRun()

	stopWatch := make(chan struct{})
	defer close(stopWatch)
	go func() {
		ticker := time.NewTicker(750 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-stopWatch:
				return
			case <-runCtx.Done():
				return
			case <-ticker.C:
				curr, qErr := model.Query[models.CreatorJob]().
					WhereEq("id", job.ID).
					WhereEq("tenant_id", job.TenantID).
					First(runCtx)
				if qErr == nil && (curr.CancelRequested || curr.Status == models.JobCancelled) {
					cancelRun()
					return
				}
			}
		}
	}()

	var runErr error
	switch job.JobType {
	case "topic_generate":
		runErr = executeTopicGenerate(runCtx, job)
	case "topic_research":
		runErr = executeTopicResearch(runCtx, job)
	case "script_create":
		runErr = executeScriptCreate(runCtx, job)
	case "script_revise":
		runErr = executeScriptRevise(runCtx, job)
	case "production_plan":
		runErr = executeProductionPlan(runCtx, job)
	case "plugin_render":
		runErr = executePluginRender(runCtx, job)
	case "colab_scene_clip":
		runErr = executeColabSceneClip(runCtx, job)
	case "youtube_research_ingest":
		runErr = executeYouTubeResearchIngest(runCtx, job)
	case "youtube_publish":
		runErr = executeYouTubePublish(runCtx, job)
	case "youtube_sync":
		runErr = executeYouTubeSync(runCtx, job)
	default:
		runErr = &ai.PermanentError{Message: fmt.Sprintf("Unsupported job type: %s", job.JobType)}
	}

	if runErr == nil {
		return nil
	}

	var cancelErr *ai.CancelledError
	if errors.As(runErr, &cancelErr) || (runCtx.Err() != nil && ctx.Err() == nil) {
		now := date.Now(ctx)
		msg := "Cancelled by user"
		_, _ = model.Query[models.CreatorJob]().
			WhereEq("id", job.ID).
			WhereEq("tenant_id", job.TenantID).
			Update(ctx, db.Values{
				"status":        models.JobCancelled,
				"error_message": msg,
				"finished_at":   now,
			})
		return nil
	}

	var modelUnavailableErr *ai.ModelUnavailableError
	if errors.As(runErr, &modelUnavailableErr) {
		msg := truncateStr(modelUnavailableErr.Error(), 2000)
		if job.Attempts < job.MaxAttempts && ai.HasAlternateProviderCandidate(job) {
			delay := time.Second
			runAfter := date.Now(ctx).Add(delay)
			_, _ = model.Query[models.CreatorJob]().
				WhereEq("id", job.ID).
				WhereEq("tenant_id", job.TenantID).
				WhereEq("cancel_requested", false).
				Update(ctx, db.Values{
					"status":        models.JobQueued,
					"run_after":     runAfter,
					"error_message": msg,
				})
			return queue.Release(delay)
		}
		now := date.Now(ctx)
		_, _ = model.Query[models.CreatorJob]().
			WhereEq("id", job.ID).
			WhereEq("tenant_id", job.TenantID).
			WhereEq("cancel_requested", false).
			Update(ctx, db.Values{
				"status":        models.JobFailed,
				"error_message": msg,
				"finished_at":   now,
			})
		return queue.Fail(runErr)
	}

	var quotaErr *ai.QuotaExceededError
	if errors.As(runErr, &quotaErr) {
		msg := truncateStr(quotaErr.Error(), 2000)
		hasAlternate := ai.HasAlternateProviderCandidate(job)
		if job.Attempts < job.MaxAttempts && (hasAlternate || !quotaErr.ZeroLimit) {
			delay := 2 * time.Second
			if !hasAlternate {
				delay = quotaErr.RetryAfter
				if delay < 15*time.Second {
					delay = 15 * time.Second * time.Duration(1<<max(job.Attempts-1, 0))
					delay += time.Duration(rand.Int64N(int64(delay/4) + 1))
				}
				if delay > 90*time.Second {
					delay = 90 * time.Second
				}
			}
			runAfter := date.Now(ctx).Add(delay)
			_, _ = model.Query[models.CreatorJob]().
				WhereEq("id", job.ID).
				WhereEq("tenant_id", job.TenantID).
				WhereEq("cancel_requested", false).
				Update(ctx, db.Values{
					"status":        models.JobQueued,
					"run_after":     runAfter,
					"error_message": msg,
				})
			return queue.Release(delay)
		}
		now := date.Now(ctx)
		_, _ = model.Query[models.CreatorJob]().
			WhereEq("id", job.ID).
			WhereEq("tenant_id", job.TenantID).
			WhereEq("cancel_requested", false).
			Update(ctx, db.Values{
				"status":        models.JobFailed,
				"error_message": msg,
				"finished_at":   now,
			})
		return queue.Fail(runErr)
	}

	var transientErr *ai.TransientError
	if errors.As(runErr, &transientErr) {
		msg := truncateStr(transientErr.Error(), 2000)
		if job.Attempts < job.MaxAttempts {
			backoff := 2 * time.Second
			if !ai.HasAlternateProviderCandidate(job) {
				backoff = 15 * time.Second * time.Duration(1<<max(job.Attempts-1, 0))
				backoff += time.Duration(rand.Int64N(int64(backoff/4) + 1))
			}
			runAfter := date.Now(ctx).Add(backoff)
			_, _ = model.Query[models.CreatorJob]().
				WhereEq("id", job.ID).
				WhereEq("tenant_id", job.TenantID).
				WhereEq("cancel_requested", false).
				Update(ctx, db.Values{
					"status":        models.JobQueued,
					"run_after":     runAfter,
					"error_message": msg,
				})
			return queue.Release(backoff)
		}
		now := date.Now(ctx)
		_, _ = model.Query[models.CreatorJob]().
			WhereEq("id", job.ID).
			WhereEq("tenant_id", job.TenantID).
			WhereEq("cancel_requested", false).
			Update(ctx, db.Values{
				"status":        models.JobFailed,
				"error_message": msg,
				"finished_at":   now,
			})
		return queue.Fail(runErr)
	}

	now := date.Now(ctx)
	msg := truncateStr(runErr.Error(), 2000)
	_, _ = model.Query[models.CreatorJob]().
		WhereEq("id", job.ID).
		WhereEq("tenant_id", job.TenantID).
		WhereEq("cancel_requested", false).
		Update(ctx, db.Values{
			"status":        models.JobFailed,
			"error_message": msg,
			"finished_at":   now,
		})
	return queue.Fail(runErr)
}

func commitUnlessCancelled(ctx context.Context, job models.CreatorJob, fn func(txCtx context.Context) (map[string]any, error)) error {
	return db.Transaction(ctx, func(txCtx context.Context) error {
		state, err := model.Query[models.CreatorJob]().
			WhereEq("id", job.ID).
			WhereEq("tenant_id", job.TenantID).
			LockForUpdate().
			First(txCtx)
		if err != nil {
			return err
		}
		if state.CancelRequested {
			now := date.Now(txCtx)
			_, err := model.Query[models.CreatorJob]().
				WhereEq("id", job.ID).
				WhereEq("tenant_id", job.TenantID).
				Update(txCtx, db.Values{
					"status":        models.JobCancelled,
					"error_message": "Cancelled by user before saving output",
					"finished_at":   now,
				})
			return err
		}

		res, err := fn(txCtx)
		if err != nil {
			return err
		}

		now := date.Now(txCtx)
		_, err = model.Query[models.CreatorJob]().
			WhereEq("id", job.ID).
			WhereEq("tenant_id", job.TenantID).
			Update(txCtx, db.Values{
				"status":        models.JobSucceeded,
				"result":        db.NewJSON(res),
				"error_message": nil,
				"finished_at":   now,
			})
		return err
	})
}

func executeTopicGenerate(ctx context.Context, job models.CreatorJob) error {
	payload := job.Payload.V
	channelIDStr, _ := payload["channel_id"].(string)
	channelID, err := uuid.Parse(channelIDStr)
	if err != nil {
		return &ai.PermanentError{Message: "Invalid channel_id in job payload"}
	}
	niche, _ := payload["niche"].(string)
	audience, _ := payload["audience"].(string)
	count := 5
	if rawCount, ok := payload["count"].(float64); ok && int(rawCount) > 0 {
		count = int(rawCount)
	} else if rawInt, ok := payload["count"].(int); ok && rawInt > 0 {
		count = rawInt
	}

	channel, err := model.Query[models.Channel]().
		WhereEq("id", channelID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		if db.IsNotFound(err) {
			return &ai.PermanentError{Message: "Channel not found"}
		}
		return err
	}

	var target ai.TopicResults
	_, err = ai.RunStructuredAgent(ctx, ai.AgentRequest{
		TenantID:               job.TenantID,
		AgentName:              "Topic Discovery",
		EntityType:             "channel",
		EntityID:               channelID,
		JobID:                  &job.ID,
		ProviderConfigID:       job.ProviderConfigID,
		ModelName:              ai.SelectedModelName(job),
		UseEnvironmentFallback: ai.UsesEnvironmentFallback(job),
		SchemaName:             "topics",
		Instructions: "You are the CreatorOS Topic Discovery Agent. Propose original, engaging YouTube video topics matching the requested niche and format (such as finance, jokes/comedy, history, tech, science, storytelling, or explainers). " +
			"Avoid clickbait, unsupported claims, repetitive templates, and ideas that depend on copying a creator. " +
			"Score each idea 1-10 for audience value, originality, evergreen potential, and production feasibility.",
		Payload: map[string]any{
			"niche":       niche,
			"audience":    audience,
			"count":       count,
			"style_guide": channel.StyleGuide,
			"schema": map[string]any{
				"topics": []map[string]any{
					{
						"title":            "string",
						"angle":            "string",
						"audience_promise": "string",
						"rationale":        "string",
						"priority_score":   "number",
					},
				},
			},
		},
		Target: &target,
	})
	if err != nil {
		return err
	}
	if len(target.Topics) == 0 {
		return &ai.PermanentError{Message: "No topics returned"}
	}

	return commitUnlessCancelled(ctx, job, func(txCtx context.Context) (map[string]any, error) {
		limit := min(count, len(target.Topics))
		savedIDs := make([]string, 0, limit)
		now := date.Now(txCtx)
		for _, item := range target.Topics[:limit] {
			var score *numeric.Decimal
			if item.PriorityScore != nil {
				d := numeric.MustParse(fmt.Sprintf("%.2f", *item.PriorityScore))
				score = &d
			}
			topic := models.Topic{
				ID:              uuid.NewV7(),
				TenantID:        job.TenantID,
				ChannelID:       channelID,
				Title:           item.Title,
				Angle:           item.Angle,
				AudiencePromise: item.AudiencePromise,
				Rationale:       item.Rationale,
				PriorityScore:   score,
				Status:          models.TopicStatusIdea,
				CreatedAt:       now,
				UpdatedAt:       now,
			}
			if err := model.Create(txCtx, &topic); err != nil {
				return nil, err
			}
			savedIDs = append(savedIDs, topic.ID.String())
		}

		actorID := job.ID.String()
		entType := "channel"
		entID := channelID.String()
		_ = audit.Record(txCtx, audit.Entry{
			TenantID:   job.TenantID,
			ActorType:  "worker",
			ActorID:    &actorID,
			ActorLabel: job.CreatedBy,
			Action:     "topics.generated",
			EntityType: &entType,
			EntityID:   &entID,
			Metadata:   map[string]any{"count": len(savedIDs), "topic_ids": savedIDs},
		})
		return map[string]any{"topic_ids": savedIDs, "count": len(savedIDs)}, nil
	})
}

func executeTopicResearch(ctx context.Context, job models.CreatorJob) error {
	topicID := job.EntityID
	topic, err := model.Query[models.Topic]().
		WhereEq("id", topicID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		if db.IsNotFound(err) {
			return &ai.PermanentError{Message: "Topic not found"}
		}
		return err
	}

	var target ai.ResearchResults
	outcome, err := ai.RunStructuredAgent(ctx, ai.AgentRequest{
		TenantID:               job.TenantID,
		AgentName:              "Research and Fact Check",
		EntityType:             "topic",
		EntityID:               topicID,
		JobID:                  &job.ID,
		ProviderConfigID:       job.ProviderConfigID,
		ModelName:              ai.SelectedModelName(job),
		UseEnvironmentFallback: ai.UsesEnvironmentFallback(job),
		SchemaName:             "research",
		WebSearch:              true,
		Instructions: "You are the CreatorOS Research and Fact-Checking Agent. Use web search to research this YouTube explainer. " +
			"Prefer primary sources and recent authoritative evidence. Separate source-supported facts from hypotheses. " +
			"Never fabricate URLs, quotations, statistics, or named sources. When uncertain, mark it explicitly. " +
			"Source leads are follow-up search targets, not claims of completed verification. Cite the pages you actually use.",
		Payload: map[string]any{
			"topic": topic,
			"required_fields": map[string]any{
				"summary": "string",
				"key_facts": []map[string]any{
					{
						"claim":                    "string",
						"confidence":               "high|medium|low",
						"verification_needed":      "boolean",
						"suggested_primary_source": "string",
					},
				},
				"source_leads": []map[string]any{
					{
						"publisher_or_institution": "string",
						"search_query":             "string",
						"why_relevant":             "string",
					},
				},
				"uncertainty_notes": []string{"string"},
			},
		},
		Target: &target,
	})
	if err != nil {
		return err
	}
	modelUsed := outcome.ModelUsed

	citations := outcome.Citations
	if citations == nil {
		citations = []models.Citation{}
	}
	if target.KeyFacts == nil {
		target.KeyFacts = []models.ResearchFact{}
	}
	if target.SourceLeads == nil {
		target.SourceLeads = []models.ResearchSourceLead{}
	}
	if target.UncertaintyNotes == nil {
		target.UncertaintyNotes = []string{}
	}

	return commitUnlessCancelled(ctx, job, func(txCtx context.Context) (map[string]any, error) {
		now := date.Now(txCtx)
		brief := models.ResearchBrief{
			ID:               uuid.NewV7(),
			TenantID:         job.TenantID,
			TopicID:          topicID,
			Summary:          target.Summary,
			KeyFacts:         db.NewJSON(target.KeyFacts),
			SourceLeads:      db.NewJSON(target.SourceLeads),
			Citations:        db.NewJSON(citations),
			UncertaintyNotes: db.NewJSON(target.UncertaintyNotes),
			FactCheckStatus:  models.FactCheckNeedsVerification,
			ModelName:        &modelUsed,
			CreatedBy:        &job.CreatedBy,
			CreatedAt:        now,
		}
		if err := model.Create(txCtx, &brief); err != nil {
			return nil, err
		}

		nextStatus := models.TopicStatusResearched
		if topic.Status == models.TopicStatusScripted {
			nextStatus = models.TopicStatusScripted
		}
		if _, err := model.Query[models.Topic]().
			WhereEq("id", topicID).
			WhereEq("tenant_id", job.TenantID).
			Update(txCtx, db.Values{"status": nextStatus, "updated_at": now}); err != nil {
			return nil, err
		}

		actorID := job.ID.String()
		entType := "topic"
		entID := topicID.String()
		_ = audit.Record(txCtx, audit.Entry{
			TenantID:   job.TenantID,
			ActorType:  "worker",
			ActorID:    &actorID,
			ActorLabel: job.CreatedBy,
			Action:     "research.generated",
			EntityType: &entType,
			EntityID:   &entID,
			Metadata:   map[string]any{"research_brief_id": brief.ID.String(), "citation_count": len(citations)},
		})
		return map[string]any{
			"research_brief_id": brief.ID.String(),
			"topic_id":          topicID.String(),
			"citation_count":    len(citations),
		}, nil
	})
}

func executeScriptCreate(ctx context.Context, job models.CreatorJob) error {
	topicID := job.EntityID
	topic, err := model.Query[models.Topic]().
		WhereEq("id", topicID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		if db.IsNotFound(err) {
			return &ai.PermanentError{Message: "Topic not found"}
		}
		return err
	}
	brief, err := model.Query[models.ResearchBrief]().
		WhereEq("topic_id", topicID).
		WhereEq("tenant_id", job.TenantID).
		Latest("created_at").
		First(ctx)
	if err != nil {
		if db.IsNotFound(err) {
			return &ai.PermanentError{Message: "Research brief not found"}
		}
		return err
	}

	var target ai.ScriptResults
	_, err = ai.RunStructuredAgent(ctx, ai.AgentRequest{
		TenantID:               job.TenantID,
		AgentName:              "Scriptwriter",
		EntityType:             "topic",
		EntityID:               topicID,
		JobID:                  &job.ID,
		ProviderConfigID:       job.ProviderConfigID,
		ModelName:              ai.SelectedModelName(job),
		UseEnvironmentFallback: ai.UsesEnvironmentFallback(job),
		SchemaName:             "script",
		Instructions: "You are the CreatorOS Scriptwriting Agent. Write an original 8-10 minute English YouTube explainer. " +
			"Use a strong but honest opening, clear narrative progression, plain language, and a useful conclusion. " +
			"Do not present uncertain claims as facts. Do not copy existing scripts. Add visual directions per section. " +
			"The result must be review-ready, not automatically publishable.",
		Payload: map[string]any{
			"topic":          topic,
			"research_brief": brief,
			"required_fields": map[string]any{
				"title":                      "string",
				"hook":                       "string",
				"outline":                    []map[string]any{{"heading": "string", "purpose": "string"}},
				"narration":                  "string",
				"visual_directions":          []map[string]any{{"section": "string", "visual": "string"}},
				"estimated_duration_seconds": "integer",
			},
		},
		Target: &target,
	})
	if err != nil {
		return err
	}

	if target.Outline == nil {
		target.Outline = []models.ScriptOutlineSection{}
	}
	if target.VisualDirections == nil {
		target.VisualDirections = []models.VisualDirection{}
	}

	return commitUnlessCancelled(ctx, job, func(txCtx context.Context) (map[string]any, error) {
		maxVer, err := model.Query[models.Script]().
			WhereEq("topic_id", topicID).
			WhereEq("tenant_id", job.TenantID).
			Max[int](txCtx, "version_number")
		if err != nil {
			maxVer = 0
		}
		nextVer := maxVer + 1
		now := date.Now(txCtx)
		briefID := brief.ID
		script := models.Script{
			ID:                       uuid.NewV7(),
			TenantID:                 job.TenantID,
			TopicID:                  topicID,
			ResearchBriefID:          &briefID,
			VersionNumber:            nextVer,
			Title:                    target.Title,
			Hook:                     target.Hook,
			Outline:                  db.NewJSON(target.Outline),
			Narration:                target.Narration,
			VisualDirections:         db.NewJSON(target.VisualDirections),
			EstimatedDurationSeconds: target.EstimatedDurationSeconds,
			Status:                   models.ScriptPendingReview,
			CreatedAt:                now,
			UpdatedAt:                now,
		}
		if err := model.Create(txCtx, &script); err != nil {
			return nil, err
		}

		if _, err := model.Query[models.Topic]().
			WhereEq("id", topicID).
			WhereEq("tenant_id", job.TenantID).
			Update(txCtx, db.Values{"status": models.TopicStatusScripted, "updated_at": now}); err != nil {
			return nil, err
		}

		actorID := job.ID.String()
		entType := "script"
		entID := script.ID.String()
		_ = audit.Record(txCtx, audit.Entry{
			TenantID:   job.TenantID,
			ActorType:  "worker",
			ActorID:    &actorID,
			ActorLabel: job.CreatedBy,
			Action:     "script.generated",
			EntityType: &entType,
			EntityID:   &entID,
			Metadata:   map[string]any{"topic_id": topicID.String(), "version_number": nextVer},
		})
		return map[string]any{
			"script_id":      script.ID.String(),
			"topic_id":       topicID.String(),
			"version_number": nextVer,
		}, nil
	})
}

func executeScriptRevise(ctx context.Context, job models.CreatorJob) error {
	previousID := job.EntityID
	previous, err := model.Query[models.Script]().
		WhereEq("id", previousID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		if db.IsNotFound(err) {
			return &ai.PermanentError{Message: "Previous script not found"}
		}
		return err
	}
	if previous.Status != models.ScriptChangesRequested {
		return &ai.PermanentError{Message: "Script is no longer in changes_requested status"}
	}
	topic, err := model.Query[models.Topic]().
		WhereEq("id", previous.TopicID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		return &ai.PermanentError{Message: "The script's topic is unavailable"}
	}
	if previous.ResearchBriefID == nil {
		return &ai.PermanentError{Message: "The script's research brief is unavailable"}
	}
	brief, err := model.Query[models.ResearchBrief]().
		WhereEq("id", *previous.ResearchBriefID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		return &ai.PermanentError{Message: "The script's research brief is unavailable"}
	}

	notes := "Improve the script while preserving its factual grounding and structure."
	if ev, err := model.Query[models.ApprovalEvent]().
		WhereEq("entity_type", "script").
		WhereEq("entity_id", previousID).
		WhereEq("tenant_id", job.TenantID).
		WhereEq("decision", models.DecisionChangesRequested).
		Latest("created_at").
		First(ctx); err == nil && ev.Notes != nil && *ev.Notes != "" {
		notes = *ev.Notes
	}

	var target ai.ScriptResults
	_, err = ai.RunStructuredAgent(ctx, ai.AgentRequest{
		TenantID:               job.TenantID,
		AgentName:              "Scriptwriter",
		EntityType:             "topic",
		EntityID:               topic.ID,
		JobID:                  &job.ID,
		ProviderConfigID:       job.ProviderConfigID,
		ModelName:              ai.SelectedModelName(job),
		UseEnvironmentFallback: ai.UsesEnvironmentFallback(job),
		SchemaName:             "script",
		Instructions: "You are revising a YouTube explainer script after human feedback. Preserve verified facts and clearly mark uncertainty. " +
			"Address the revision notes directly, keep the script original, and return the full revised script as JSON.",
		Payload: map[string]any{
			"topic":           topic,
			"research_brief":  brief,
			"previous_script": previous,
			"revision_notes":  notes,
			"required_fields": map[string]any{
				"title":                      "string",
				"hook":                       "string",
				"outline":                    []map[string]any{{"heading": "string", "purpose": "string"}},
				"narration":                  "string",
				"visual_directions":          []map[string]any{{"section": "string", "visual": "string"}},
				"estimated_duration_seconds": "integer",
			},
		},
		Target: &target,
	})
	if err != nil {
		return err
	}

	if target.Outline == nil {
		target.Outline = []models.ScriptOutlineSection{}
	}
	if target.VisualDirections == nil {
		target.VisualDirections = []models.VisualDirection{}
	}

	return commitUnlessCancelled(ctx, job, func(txCtx context.Context) (map[string]any, error) {
		maxVer, err := model.Query[models.Script]().
			WhereEq("topic_id", topic.ID).
			WhereEq("tenant_id", job.TenantID).
			Max[int](txCtx, "version_number")
		if err != nil {
			maxVer = 0
		}
		nextVer := maxVer + 1
		now := date.Now(txCtx)
		briefID := brief.ID
		parentID := previousID
		script := models.Script{
			ID:                       uuid.NewV7(),
			TenantID:                 job.TenantID,
			TopicID:                  topic.ID,
			ResearchBriefID:          &briefID,
			ParentScriptID:           &parentID,
			VersionNumber:            nextVer,
			Title:                    target.Title,
			Hook:                     target.Hook,
			Outline:                  db.NewJSON(target.Outline),
			Narration:                target.Narration,
			VisualDirections:         db.NewJSON(target.VisualDirections),
			EstimatedDurationSeconds: target.EstimatedDurationSeconds,
			Status:                   models.ScriptPendingReview,
			CreatedAt:                now,
			UpdatedAt:                now,
		}
		if err := model.Create(txCtx, &script); err != nil {
			return nil, err
		}

		if _, err := model.Query[models.Topic]().
			WhereEq("id", topic.ID).
			WhereEq("tenant_id", job.TenantID).
			Update(txCtx, db.Values{"status": models.TopicStatusScripted, "updated_at": now}); err != nil {
			return nil, err
		}

		actorID := job.ID.String()
		entType := "script"
		entID := script.ID.String()
		_ = audit.Record(txCtx, audit.Entry{
			TenantID:   job.TenantID,
			ActorType:  "worker",
			ActorID:    &actorID,
			ActorLabel: job.CreatedBy,
			Action:     "script.revised",
			EntityType: &entType,
			EntityID:   &entID,
			Metadata:   map[string]any{"revision_of": previousID.String(), "version_number": nextVer},
		})
		return map[string]any{
			"script_id":      script.ID.String(),
			"revision_of":    previousID.String(),
			"version_number": nextVer,
		}, nil
	})
}

func executeProductionPlan(ctx context.Context, job models.CreatorJob) error {
	projectID := job.EntityID
	project, err := model.Query[models.VideoProject]().
		WhereEq("id", projectID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		if db.IsNotFound(err) {
			return &ai.PermanentError{Message: "Production project not found"}
		}
		return err
	}
	if len(project.ShotPlan.V) > 0 {
		return commitUnlessCancelled(ctx, job, func(txCtx context.Context) (map[string]any, error) {
			return map[string]any{"project_id": projectID.String(), "shot_count": len(project.ShotPlan.V)}, nil
		})
	}

	script, err := model.Query[models.Script]().
		WhereEq("id", project.ScriptID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil || script.Status != models.ScriptApproved {
		return &ai.PermanentError{Message: "Production planning requires an approved script"}
	}

	var target ai.ProductionPlan
	_, err = ai.RunStructuredAgent(ctx, ai.AgentRequest{
		TenantID:               job.TenantID,
		AgentName:              "Production Planner",
		EntityType:             "video_project",
		EntityID:               projectID,
		JobID:                  &job.ID,
		ProviderConfigID:       job.ProviderConfigID,
		ModelName:              ai.SelectedModelName(job),
		UseEnvironmentFallback: ai.UsesEnvironmentFallback(job),
		SchemaName:             "production",
		Instructions: "You are the CreatorOS Production Planner. Turn the approved script into a practical shot plan. " +
			"Preserve its claims, intent, and order. Divide it into visual scenes with concise narration cues, specific visual briefs, " +
			"feasible durations, and short optional on-screen text. Suggest asset types only; do not claim to have sourced or licensed media and do not invent new factual claims.",
		Payload: map[string]any{
			"script": script,
			"schema": map[string]any{
				"shots": []map[string]any{
					{
						"section":              "string",
						"narration_cue":        "string",
						"visual_brief":         "string",
						"suggested_asset_type": "video|image|graphic|screen_recording|animation",
						"duration_seconds":     "integer",
						"on_screen_text":       []string{"string"},
					},
				},
			},
		},
		Target: &target,
	})
	if err != nil {
		return err
	}
	if len(target.Shots) == 0 {
		return &ai.PermanentError{Message: "No shots returned"}
	}

	return commitUnlessCancelled(ctx, job, func(txCtx context.Context) (map[string]any, error) {
		now := date.Now(txCtx)
		if _, err := model.Query[models.VideoProject]().
			WhereEq("id", projectID).
			WhereEq("tenant_id", job.TenantID).
			Update(txCtx, db.Values{
				"shot_plan":  db.NewJSON(target.Shots),
				"status":     models.ProjectAssetsPending,
				"updated_at": now,
			}); err != nil {
			return nil, err
		}

		actorID := job.ID.String()
		entType := "video_project"
		entID := projectID.String()
		_ = audit.Record(txCtx, audit.Entry{
			TenantID:   job.TenantID,
			ActorType:  "worker",
			ActorID:    &actorID,
			ActorLabel: job.CreatedBy,
			Action:     "production.plan_generated",
			EntityType: &entType,
			EntityID:   &entID,
			Metadata:   map[string]any{"shot_count": len(target.Shots)},
		})
		return map[string]any{"project_id": projectID.String(), "shot_count": len(target.Shots)}, nil
	})
}

func truncateStr(s string, maxLen int) string {
	if len(s) <= maxLen {
		return s
	}
	return s[:maxLen]
}
