package youtube

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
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
	"app/models"
	"app/services"
	"app/support/audit"
	"app/support/security"
	"app/support/ssrf"
	"app/support/webflash"
	"app/support/webhooks"
)

type UpsertBindingInput struct {
	YouTubeChannelID     string                `json:"youtube_channel_id"`
	YouTubeHandle        string                `json:"youtube_handle"`
	DefaultPrivacy       models.YouTubePrivacy `json:"default_privacy"`
	N8NPublishWebhookURL string                `json:"n8n_publish_webhook_url"`
	N8NSyncWebhookURL    string                `json:"n8n_sync_webhook_url"`
	N8NEventWebhookURL   string                `json:"n8n_event_webhook_url"`
	WebhookSecret        string                `json:"webhook_secret"`
	SyncEnabled          bool                  `json:"sync_enabled"`
	AutoPublishOnQC      bool                  `json:"auto_publish_on_qc"`
}

func (f *UpsertBindingInput) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.YouTubeChannelID, rule.Max(120)),
		rule.Field(&f.YouTubeHandle, rule.Max(120)),
		rule.Field(&f.DefaultPrivacy, rule.In("", models.PrivacyPrivate, models.PrivacyUnlisted, models.PrivacyPublic)),
		rule.Field(&f.N8NPublishWebhookURL, rule.Max(500), rule.Func(validateWebhookURLRule)),
		rule.Field(&f.N8NSyncWebhookURL, rule.Max(500), rule.Func(validateWebhookURLRule)),
		rule.Field(&f.N8NEventWebhookURL, rule.Max(500), rule.Func(validateWebhookURLRule)),
		rule.Field(&f.WebhookSecret, rule.Max(500)),
	)
}

type IngestURLInput struct {
	URL string `json:"url"`
}

func (f *IngestURLInput) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.URL, rule.Required, rule.Min(10), rule.Max(500), rule.Func(validatePublicYouTubeURLRule)),
	)
}

type PublishProjectInput struct {
	Privacy string `json:"privacy"`
	Force   bool   `json:"force"`
}

func (f *PublishProjectInput) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Privacy, rule.In("", "private", "unlisted", "public")),
	)
}

func validateWebhookURLRule(_ context.Context, field validation.Field) error {
	val := strings.TrimSpace(field.String())
	if val == "" {
		return nil
	}
	if _, err := ssrf.ValidateProviderBaseURL(val); err != nil {
		field.Fail(err.Error())
	}
	return nil
}

func validatePublicYouTubeURLRule(_ context.Context, field validation.Field) error {
	val := strings.TrimSpace(field.String())
	if _, err := ssrf.ValidatePublicHTTPURL(val); err != nil {
		field.Fail(err.Error())
	}
	return nil
}

func UpsertBinding(r *web.Request) *web.Response {
	if _, err := upsertBinding(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "YouTube & n8n integration saved.")
	return web.Back()
}

func UpsertBindingAPI(r *web.Request) *web.Response {
	b, err := upsertBinding(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"binding": b})
}

func TriggerSync(r *web.Request) *web.Response {
	job, dedup, err := enqueueSync(r)
	if err != nil {
		return webflash.FailAction(r, err)
	}
	msg := "YouTube channel analytics sync queued via n8n."
	if dedup {
		msg = "Attached existing YouTube sync job."
	}
	inertia.Flash(r, "status", msg)
	inertia.Flash(r, "active_job_id", job.ID.String())
	return web.Back()
}

func TriggerSyncAPI(r *web.Request) *web.Response {
	job, dedup, err := enqueueSync(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"job": job, "deduplicated": dedup}).WithStatus(http.StatusAccepted)
}

func IngestTopicURL(r *web.Request) *web.Response {
	job, dedup, err := enqueueIngest(r)
	if err != nil {
		return webflash.FailAction(r, err)
	}
	msg := "YouTube transcript & stats import queued (yt-dlp)."
	if dedup {
		msg = "Attached existing YouTube import job."
	}
	inertia.Flash(r, "status", msg)
	inertia.Flash(r, "active_job_id", job.ID.String())
	return web.Back()
}

func IngestTopicURLAPI(r *web.Request) *web.Response {
	job, dedup, err := enqueueIngest(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"job": job, "deduplicated": dedup}).WithStatus(http.StatusAccepted)
}

func PublishProject(r *web.Request) *web.Response {
	job, dedup, err := enqueuePublish(r)
	if err != nil {
		return webflash.FailAction(r, err)
	}
	msg := "YouTube upload dispatched to n8n."
	if dedup {
		msg = "Attached existing YouTube publish job."
	}
	inertia.Flash(r, "status", msg)
	inertia.Flash(r, "active_job_id", job.ID.String())
	return web.Back()
}

func PublishProjectAPI(r *web.Request) *web.Response {
	job, dedup, err := enqueuePublish(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"job": job, "deduplicated": dedup}).WithStatus(http.StatusAccepted)
}

// N8NWebhookAPI handles callbacks authenticated via X-API-Key on /api/v1/webhooks/n8n.
func N8NWebhookAPI(r *web.Request) *web.Response {
	user := models.CurrentUser(r)
	raw, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusBadRequest, Message: "Unable to read webhook request body"})
	}
	return handleN8NWebhook(r, user.TenantID, raw, "api_key", user.Email)
}

// N8NWebhookSigned handles unauthenticated bare callbacks on /webhooks/n8n strictly via HMAC-SHA256 signature.
func N8NWebhookSigned(r *web.Request) *web.Response {
	raw, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusBadRequest, Message: "Unable to read webhook request body"})
	}
	var meta struct {
		TenantID  string `json:"tenant_id"`
		ChannelID string `json:"channel_id"`
	}
	_ = json.Unmarshal(raw, &meta)

	svc := services.From(r)
	tenantID := svc.Settings.DefaultTenantID
	if parsed, err := uuid.Parse(meta.TenantID); err == nil {
		tenantID = parsed
	}
	sig := r.Header.Get("X-CreatorOS-Signature")
	verified := webhooks.VerifySignature(svc.Settings.N8NWebhookSecret, raw, sig)
	if !verified && meta.ChannelID != "" {
		if chID, err := uuid.Parse(meta.ChannelID); err == nil {
			if binding, bErr := model.Query[models.ChannelYouTubeBinding]().
				WhereEq("tenant_id", tenantID).
				WhereEq("channel_id", chID).
				First(r); bErr == nil {
				secret := webhooks.ResolveChannelSecret(r, binding)
				verified = webhooks.VerifySignature(secret, raw, sig)
			}
		}
	}
	if !verified {
		return web.Fail(&web.Error{Status: http.StatusUnauthorized, Message: "Invalid or missing webhook signature"})
	}
	return handleN8NWebhook(r, tenantID, raw, "api_key", "n8n-hmac")
}

func handleN8NWebhook(r *web.Request, tenantID uuid.UUID, raw []byte, actorType, actorLabel string) *web.Response {
	var env struct {
		Event           string         `json:"event"`
		ChannelID       string         `json:"channel_id"`
		YouTubeRecordID string         `json:"youtube_record_id"`
		ProjectID       string         `json:"project_id"`
		YouTubeVideoID  string         `json:"youtube_video_id"`
		URL             string         `json:"url"`
		Title           string         `json:"title"`
		PrivacyStatus   string         `json:"privacy_status"`
		Status          string         `json:"status"`
		ErrorMessage    string         `json:"error_message"`
		ChannelStats    map[string]any `json:"channel_stats"`
		Videos          []struct {
			YouTubeVideoID string         `json:"youtube_video_id"`
			Title          string         `json:"title"`
			URL            string         `json:"url"`
			Stats          map[string]any `json:"stats"`
		} `json:"videos"`
	}
	if err := json.Unmarshal(raw, &env); err != nil {
		return web.Fail(&web.Error{Status: http.StatusUnprocessableEntity, Message: "Invalid JSON webhook payload"})
	}

	now := date.Now(r)
	switch env.Event {
	case "youtube.published":
		pubStatus := "uploaded"
		if env.Status == "failed" {
			pubStatus = "failed"
		}
		priv := models.PrivacyPrivate
		if env.PrivacyStatus == "unlisted" || env.PrivacyStatus == "public" || env.PrivacyStatus == "private" {
			priv = models.YouTubePrivacy(env.PrivacyStatus)
		}

		updated := false
		if env.YouTubeRecordID != "" {
			if rid, err := uuid.Parse(env.YouTubeRecordID); err == nil {
				affected, _ := model.Query[models.YouTubeVideo]().
					WhereEq("id", rid).
					WhereEq("tenant_id", tenantID).
					Update(r, db.Values{
						"youtube_video_id": env.YouTubeVideoID,
						"url":              env.URL,
						"privacy_status":   priv,
						"publish_status":   pubStatus,
						"published_at":     now,
						"updated_at":       now,
					})
				if affected > 0 {
					updated = true
				}
			}
		}
		if !updated && env.ProjectID != "" {
			if pid, err := uuid.Parse(env.ProjectID); err == nil {
				if proj, pErr := model.Query[models.VideoProject]().WhereEq("id", pid).WhereEq("tenant_id", tenantID).First(r); pErr == nil {
					title := env.Title
					if title == "" {
						title = "YouTube Draft"
					}
					row := models.YouTubeVideo{
						ID:             uuid.NewV7(),
						TenantID:       tenantID,
						TopicID:        &proj.TopicID,
						ProjectID:      &proj.ID,
						SourceKind:     "published",
						YouTubeVideoID: env.YouTubeVideoID,
						Title:          title,
						URL:            env.URL,
						PrivacyStatus:  priv,
						Stats:          db.NewJSON(map[string]any{}),
						PublishStatus:  pubStatus,
						PublishedAt:    &now,
						CreatedAt:      now,
						UpdatedAt:      now,
					}
					_ = model.Create(r, &row)
				}
			}
		}

	case "youtube.analytics_synced":
		if env.ChannelID != "" {
			if chID, err := uuid.Parse(env.ChannelID); err == nil {
				_, _ = model.Query[models.ChannelYouTubeBinding]().
					WhereEq("tenant_id", tenantID).
					WhereEq("channel_id", chID).
					Update(r, db.Values{
						"stats_snapshot": db.NewJSON(env.ChannelStats),
						"last_synced_at": now,
						"updated_at":     now,
					})
				for _, v := range env.Videos {
					if v.YouTubeVideoID == "" {
						continue
					}
					existing, fErr := model.Query[models.YouTubeVideo]().
						WhereEq("tenant_id", tenantID).
						WhereEq("youtube_video_id", v.YouTubeVideoID).
						First(r)
					if fErr == nil {
						_, _ = model.Query[models.YouTubeVideo]().WhereEq("id", existing.ID).Update(r, db.Values{
							"stats":      db.NewJSON(v.Stats),
							"synced_at":  now,
							"updated_at": now,
						})
					} else {
						row := models.YouTubeVideo{
							ID:             uuid.NewV7(),
							TenantID:       tenantID,
							ChannelID:      &chID,
							SourceKind:     "reference",
							YouTubeVideoID: v.YouTubeVideoID,
							Title:          v.Title,
							URL:            v.URL,
							PrivacyStatus:  models.PrivacyPublic,
							Stats:          db.NewJSON(v.Stats),
							PublishStatus:  "synced",
							SyncedAt:       &now,
							CreatedAt:      now,
							UpdatedAt:      now,
						}
						_ = model.Create(r, &row)
					}
				}
			}
		}
	}

	entType := "n8n_webhook"
	_ = audit.Record(r, audit.Entry{
		TenantID:   tenantID,
		ActorType:  actorType,
		ActorLabel: actorLabel,
		Action:     "n8n.callback." + env.Event,
		EntityType: &entType,
		EntityID:   audit.PtrString(env.YouTubeVideoID),
		Metadata: map[string]any{
			"event":      env.Event,
			"project_id": env.ProjectID,
			"channel_id": env.ChannelID,
		},
		IPAddress: audit.PtrString(r.IP()),
	})

	return web.JSON(map[string]any{"received": true, "event": env.Event})
}

func upsertBinding(r *web.Request) (models.PublicYouTubeBinding, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.PublicYouTubeBinding{}, err
	}
	chID, err := uuid.Parse(r.PathValue("channel"))
	if err != nil {
		return models.PublicYouTubeBinding{}, &web.Error{Status: http.StatusNotFound, Message: "Channel not found"}
	}
	form, err := r.Validate[UpsertBindingInput]()
	if err != nil {
		return models.PublicYouTubeBinding{}, err
	}
	user := models.CurrentUser(r)
	if _, err := model.Query[models.Channel]().WhereEq("id", chID).WhereEq("tenant_id", user.TenantID).First(r); err != nil {
		if db.IsNotFound(err) {
			return models.PublicYouTubeBinding{}, &web.Error{Status: http.StatusNotFound, Message: "Channel not found"}
		}
		return models.PublicYouTubeBinding{}, err
	}

	pubHook, err := ssrf.ValidateProviderBaseURL(form.N8NPublishWebhookURL)
	if err != nil {
		return models.PublicYouTubeBinding{}, &web.Error{Status: http.StatusUnprocessableEntity, Message: err.Error()}
	}
	syncHook, err := ssrf.ValidateProviderBaseURL(form.N8NSyncWebhookURL)
	if err != nil {
		return models.PublicYouTubeBinding{}, &web.Error{Status: http.StatusUnprocessableEntity, Message: err.Error()}
	}
	eventHook, err := ssrf.ValidateProviderBaseURL(form.N8NEventWebhookURL)
	if err != nil {
		return models.PublicYouTubeBinding{}, &web.Error{Status: http.StatusUnprocessableEntity, Message: err.Error()}
	}

	priv := form.DefaultPrivacy
	if priv == "" {
		priv = models.PrivacyPrivate
	}

	now := date.Now(r)
	existing, err := model.Query[models.ChannelYouTubeBinding]().
		WhereEq("tenant_id", user.TenantID).
		WhereEq("channel_id", chID).
		First(r)

	var saved models.ChannelYouTubeBinding
	if err == nil {
		vals := db.Values{
			"youtube_channel_id":      strings.TrimSpace(form.YouTubeChannelID),
			"youtube_handle":          strings.TrimSpace(form.YouTubeHandle),
			"default_privacy":         priv,
			"n8n_publish_webhook_url": pubHook,
			"n8n_sync_webhook_url":    syncHook,
			"n8n_event_webhook_url":   eventHook,
			"sync_enabled":            form.SyncEnabled,
			"auto_publish_on_qc":      form.AutoPublishOnQC,
			"updated_at":              now,
		}
		if raw := strings.TrimSpace(form.WebhookSecret); raw != "" {
			enc, encErr := crypt.EncryptString(r, raw)
			if encErr != nil {
				return models.PublicYouTubeBinding{}, encErr
			}
			vals["encrypted_webhook_secret"] = enc
			vals["secret_hint"] = security.MaskAPIKey(raw)
		}
		if err := model.Update(r, &existing, vals); err != nil {
			return models.PublicYouTubeBinding{}, err
		}
		saved, err = model.Query[models.ChannelYouTubeBinding]().WhereEq("id", existing.ID).First(r)
		if err != nil {
			return models.PublicYouTubeBinding{}, err
		}
	} else {
		enc := ""
		hint := "Shared env / none"
		if raw := strings.TrimSpace(form.WebhookSecret); raw != "" {
			enc, err = crypt.EncryptString(r, raw)
			if err != nil {
				return models.PublicYouTubeBinding{}, err
			}
			hint = security.MaskAPIKey(raw)
		}
		saved = models.ChannelYouTubeBinding{
			ID:                     uuid.NewV7(),
			TenantID:               user.TenantID,
			ChannelID:              chID,
			YouTubeChannelID:       strings.TrimSpace(form.YouTubeChannelID),
			YouTubeHandle:          strings.TrimSpace(form.YouTubeHandle),
			DefaultPrivacy:         priv,
			N8NPublishWebhookURL:   pubHook,
			N8NSyncWebhookURL:      syncHook,
			N8NEventWebhookURL:     eventHook,
			EncryptedWebhookSecret: enc,
			SecretHint:             hint,
			SyncEnabled:            form.SyncEnabled,
			AutoPublishOnQC:        form.AutoPublishOnQC,
			StatsSnapshot:          db.NewJSON(map[string]any{}),
			CreatedAt:              now,
			UpdatedAt:              now,
		}
		if err := model.Create(r, &saved); err != nil {
			return models.PublicYouTubeBinding{}, err
		}
	}

	act := audit.ActorFromContext(r, user)
	entType := "channel"
	entID := chID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "channel.youtube_binding_updated",
		EntityType: &entType,
		EntityID:   &entID,
		Metadata:   map[string]any{"youtube_handle": saved.YouTubeHandle, "default_privacy": saved.DefaultPrivacy},
		IPAddress:  audit.PtrString(r.IP()),
	})
	return saved.Public(), nil
}

func enqueueSync(r *web.Request) (models.CreatorJob, bool, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.CreatorJob{}, false, err
	}
	chID, err := uuid.Parse(r.PathValue("channel"))
	if err != nil {
		return models.CreatorJob{}, false, &web.Error{Status: http.StatusNotFound, Message: "Channel not found"}
	}
	user := models.CurrentUser(r)
	binding, err := model.Query[models.ChannelYouTubeBinding]().
		WhereEq("tenant_id", user.TenantID).
		WhereEq("channel_id", chID).
		First(r)
	if err != nil || strings.TrimSpace(binding.N8NSyncWebhookURL) == "" {
		return models.CreatorJob{}, false, &web.Error{
			Status:  http.StatusUnprocessableEntity,
			Message: "Configure the n8n Sync Webhook URL on this channel first.",
		}
	}
	src := "n8n"
	return actions.EnqueueJob(r, actions.EnqueueInput{
		TenantID:       user.TenantID,
		CreatedBy:      user.Email,
		JobType:        "youtube_sync",
		EntityType:     "channel",
		EntityID:       chID,
		ProviderName:   &src,
		IdempotencyKey: r.Header.Get("Idempotency-Key"),
		Payload:        map[string]any{"channel_id": chID.String()},
	})
}

func enqueueIngest(r *web.Request) (models.CreatorJob, bool, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.CreatorJob{}, false, err
	}
	topicID, err := uuid.Parse(r.PathValue("topic"))
	if err != nil {
		return models.CreatorJob{}, false, &web.Error{Status: http.StatusNotFound, Message: "Topic not found"}
	}
	form, err := r.Validate[IngestURLInput]()
	if err != nil {
		return models.CreatorJob{}, false, err
	}
	user := models.CurrentUser(r)
	if _, err := model.Query[models.Topic]().WhereEq("id", topicID).WhereEq("tenant_id", user.TenantID).First(r); err != nil {
		if db.IsNotFound(err) {
			return models.CreatorJob{}, false, &web.Error{Status: http.StatusNotFound, Message: "Topic not found"}
		}
		return models.CreatorJob{}, false, err
	}
	src := "yt-dlp"
	return actions.EnqueueJob(r, actions.EnqueueInput{
		TenantID:       user.TenantID,
		CreatedBy:      user.Email,
		JobType:        "youtube_research_ingest",
		EntityType:     "topic",
		EntityID:       topicID,
		ProviderName:   &src,
		IdempotencyKey: r.Header.Get("Idempotency-Key"),
		Payload: map[string]any{
			"topic_id": topicID.String(),
			"url":      strings.TrimSpace(form.URL),
		},
	})
}

func enqueuePublish(r *web.Request) (models.CreatorJob, bool, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.CreatorJob{}, false, err
	}
	projID, err := uuid.Parse(r.PathValue("project"))
	if err != nil {
		return models.CreatorJob{}, false, &web.Error{Status: http.StatusNotFound, Message: "Video project not found"}
	}
	var form PublishProjectInput
	if r.ContentLength > 0 {
		if f, vErr := r.Validate[PublishProjectInput](); vErr == nil {
			form = f
		} else {
			return models.CreatorJob{}, false, vErr
		}
	}
	user := models.CurrentUser(r)
	proj, err := model.Query[models.VideoProject]().WhereEq("id", projID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.CreatorJob{}, false, &web.Error{Status: http.StatusNotFound, Message: "Video project not found"}
		}
		return models.CreatorJob{}, false, err
	}
	if !form.Force && proj.Status != models.ProjectQCPassed && proj.Status != models.ProjectDraftRendered {
		return models.CreatorJob{}, false, &web.Error{
			Status:  http.StatusConflict,
			Message: "Render the draft video and pass QC (or set force=true) before publishing to YouTube.",
		}
	}
	topic, err := model.Query[models.Topic]().WhereEq("id", proj.TopicID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		return models.CreatorJob{}, false, err
	}
	binding, err := model.Query[models.ChannelYouTubeBinding]().WhereEq("tenant_id", user.TenantID).WhereEq("channel_id", topic.ChannelID).First(r)
	if err != nil || strings.TrimSpace(binding.N8NPublishWebhookURL) == "" {
		return models.CreatorJob{}, false, &web.Error{
			Status:  http.StatusUnprocessableEntity,
			Message: "Configure the n8n YouTube Publish Webhook URL in Channels first.",
		}
	}
	src := "n8n-youtube"
	return actions.EnqueueJob(r, actions.EnqueueInput{
		TenantID:       user.TenantID,
		CreatedBy:      user.Email,
		JobType:        "youtube_publish",
		EntityType:     "video_project",
		EntityID:       proj.ID,
		ProviderName:   &src,
		IdempotencyKey: r.Header.Get("Idempotency-Key"),
		Payload: map[string]any{
			"project_id": proj.ID.String(),
			"privacy":    form.Privacy,
		},
	})
}
