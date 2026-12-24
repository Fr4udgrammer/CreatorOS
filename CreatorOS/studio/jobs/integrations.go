package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
	"uuid"

	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/model"

	"app/ai"
	"app/models"
	"app/plugins"
	"app/services"
	"app/support/audit"
	"app/support/webhooks"
)

func executePluginRender(ctx context.Context, job models.CreatorJob) error {
	payload := job.Payload.V
	projectIDStr, _ := payload["project_id"].(string)
	projectID, err := uuid.Parse(projectIDStr)
	if err != nil {
		return &ai.PermanentError{Message: "Invalid project_id in plugin_render payload"}
	}

	project, err := model.Query[models.VideoProject]().
		WhereEq("id", projectID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		return &ai.PermanentError{Message: "Video project not found"}
	}

	script, err := model.Query[models.Script]().
		WhereEq("id", project.ScriptID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		return &ai.PermanentError{Message: "Approved script not found"}
	}

	topic, err := model.Query[models.Topic]().
		WhereEq("id", project.TopicID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		return &ai.PermanentError{Message: "Topic not found"}
	}

	channel, err := model.Query[models.Channel]().
		WhereEq("id", topic.ChannelID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		return &ai.PermanentError{Message: "Channel not found"}
	}

	assets, err := model.Query[models.Asset]().
		WhereEq("project_id", project.ID).
		WhereEq("tenant_id", job.TenantID).
		OrderBy("scene_number").
		Oldest("created_at").
		Get(ctx)
	if err != nil {
		return err
	}

	var reqPluginID *uuid.UUID
	if rawPID, _ := payload["plugin_id"].(string); strings.TrimSpace(rawPID) != "" {
		if parsed, pErr := uuid.Parse(rawPID); pErr == nil {
			reqPluginID = &parsed
		}
	}

	plugin, err := plugins.ResolveForCategory(ctx, job.TenantID, reqPluginID, models.PluginCategoryVideoRenderer, models.DriverHyperFramesBrag)
	if err != nil {
		return &ai.PermanentError{Message: fmt.Sprintf("No enabled video renderer plugin available: %v", err)}
	}

	format, _ := payload["format"].(string)
	if format == "" {
		format = "landscape"
	}
	tone, _ := payload["tone"].(string)
	if tone == "" {
		tone = "cartoon"
	}
	regenerateVisuals, _ := payload["regenerate_visuals"].(bool)

	restoreStatus := project.Status
	if restoreStatus == models.ProjectRendering {
		if project.OutputPath != nil && strings.TrimSpace(*project.OutputPath) != "" {
			restoreStatus = models.ProjectDraftRendered
		} else {
			restoreStatus = models.ProjectReadyToRender
		}
	}

	_, _ = model.Query[models.VideoProject]().
		WhereEq("id", project.ID).
		WhereEq("tenant_id", job.TenantID).
		Update(ctx, db.Values{
			"status":     models.ProjectRendering,
			"updated_at": date.Now(ctx),
		})

	setJobProgress := func(pCtx context.Context, msg string) {
		if pCtx.Err() != nil {
			return
		}
		hb := date.Now(pCtx).UTC().Format(time.RFC3339)
		_, _ = db.Exec(pCtx,
			`UPDATE jobs SET payload = jsonb_set(jsonb_set(COALESCE(payload, '{}'::jsonb), '{_progress}', to_jsonb(CAST(? AS text)), true), '{_heartbeat_at}', to_jsonb(CAST(? AS text)), true) WHERE id = ? AND tenant_id = ?`,
			msg, hb, job.ID, job.TenantID,
		)
	}

	restoreProjectStatus := func() {
		rCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer cancel()
		_, _ = model.Query[models.VideoProject]().
			WhereEq("id", project.ID).
			WhereEq("tenant_id", job.TenantID).
			Update(rCtx, db.Values{
				"status":     restoreStatus,
				"updated_at": date.Now(rCtx),
			})
	}

	shotPlan := project.ShotPlan.V
	isColabVideo := plugin.Driver == models.DriverColabVideo

	if isColabVideo && len(shotPlan) > 0 {
		svc := services.From(ctx)
		renderRoot := "/data/renders"
		if svc != nil && strings.TrimSpace(svc.Settings.RenderArtifactsDir) != "" {
			renderRoot = svc.Settings.RenderArtifactsDir
		}
		colabCfg := plugins.NormalizeColabVideoConfig(plugin.Config.V)
		clipW, clipH := plugins.ResolveColabDimensions(colabCfg, format)
		tenantSafe := sanitizePathSegment(channel.TenantID.String())
		forceRegen := regenerateVisuals && job.Attempts <= 1

		for i := range shotPlan {
			sceneNum := i + 1
			relClip := filepath.ToSlash(filepath.Join(tenantSafe, project.ID.String(), "colab_clips", fmt.Sprintf("scene_%d.mp4", sceneNum)))
			absClip := filepath.Join(renderRoot, filepath.FromSlash(relClip))

			if !forceRegen && strings.TrimSpace(shotPlan[i].VisualClipPath) != "" && shotPlan[i].VisualClipFormat == format {
				existingAbs := filepath.Join(renderRoot, filepath.FromSlash(strings.TrimPrefix(shotPlan[i].VisualClipPath, "/")))
				if info, statErr := os.Stat(existingAbs); statErr == nil && info.Size() >= 1024 {
					continue
				}
			}

			prompt := plugins.BuildColabScenePrompt(topic.Title, tone, shotPlan[i])
			setJobProgress(ctx, fmt.Sprintf("Colab GPU (%s): Scene %d/%d — submitting…", colabCfg.ModelName, sceneNum, len(shotPlan)))
			seed := 42 + i
			clipRes, clipErr := plugins.GenerateColabVideoClip(
				ctx,
				plugin,
				plugins.ColabClipRequest{
					Prompt:            prompt,
					Width:             clipW,
					Height:            clipH,
					NumFrames:         colabCfg.NumFrames,
					FPS:               colabCfg.FPS,
					NumInferenceSteps: colabCfg.NumInferenceSteps,
					GuidanceScale:     colabCfg.GuidanceScale,
					Seed:              &seed,
				},
				absClip,
				func(step, totalSteps int, status string) {
					if status == "queued" {
						setJobProgress(ctx, fmt.Sprintf("Colab GPU (%s): Scene %d/%d — queued on GPU…", colabCfg.ModelName, sceneNum, len(shotPlan)))
						return
					}
					pct := 0
					if totalSteps > 0 {
						pct = min(100, (step*100)/totalSteps)
					}
					setJobProgress(ctx, fmt.Sprintf("Colab GPU (%s): Scene %d/%d — step %d/%d (%d%%)", colabCfg.ModelName, sceneNum, len(shotPlan), step, totalSteps, pct))
				},
			)
			if clipErr != nil {
				restoreProjectStatus()
				if ctx.Err() != nil {
					return &ai.CancelledError{Message: "Colab clip generation cancelled"}
				}
				return &ai.TransientError{Message: fmt.Sprintf("Colab GPU failed on Scene %d/%d: %v", sceneNum, len(shotPlan), clipErr)}
			}

			modelUsed := clipRes.Model
			if modelUsed == "" {
				modelUsed = colabCfg.ModelName
			}
			shotPlan[i].VisualClipPath = relClip
			shotPlan[i].VisualClipPrompt = prompt
			shotPlan[i].VisualClipModel = modelUsed
			shotPlan[i].VisualClipFormat = format
			shotPlan[i].VisualClipUpdatedAt = date.Now(ctx).UTC().Format(time.RFC3339)

			_, _ = model.Query[models.VideoProject]().
				WhereEq("id", project.ID).
				WhereEq("tenant_id", job.TenantID).
				Update(ctx, db.Values{
					"shot_plan":  db.NewJSON(shotPlan),
					"updated_at": date.Now(ctx),
				})
		}
	}

	var reqAIProviderID *uuid.UUID
	if rawAIID, _ := payload["provider_config_id"].(string); strings.TrimSpace(rawAIID) != "" {
		if parsed, pErr := uuid.Parse(strings.TrimSpace(rawAIID)); pErr == nil {
			reqAIProviderID = &parsed
		}
	}

	var (
		candCfgID      *uuid.UUID
		candModelName  string
		useEnvFallback bool
		hasAICandidate bool
	)
	if !isColabVideo {
		if _, fromPlan := ai.ProviderCandidateForAttempt(job); fromPlan {
			candCfgID = job.ProviderConfigID
			candModelName = ai.SelectedModelName(job)
			useEnvFallback = ai.UsesEnvironmentFallback(job)
			hasAICandidate = candCfgID != nil || useEnvFallback || candModelName != ""
		} else {
			aiPlan, aiPlanErr := ai.SelectProviderPlan(ctx, job.TenantID, reqAIProviderID, false)
			if aiPlanErr != nil && regenerateVisuals {
				restoreProjectStatus()
				return &ai.PermanentError{Message: fmt.Sprintf("No active AI provider configured to generate scene visuals: %v", aiPlanErr)}
			}
			if aiPlanErr == nil && aiPlan != nil && len(aiPlan.Candidates) > 0 {
				cand := aiPlan.Candidates[0]
				if cand.ConfigID != "" {
					if parsed, pErr := uuid.Parse(cand.ConfigID); pErr == nil {
						candCfgID = &parsed
					}
				}
				candModelName = cand.ModelName
				useEnvFallback = cand.EnvironmentFallback
				hasAICandidate = true
			}
		}
	}

	if !isColabVideo && hasAICandidate && len(shotPlan) > 0 {
		// Avoid re-regenerating completed scenes when a job retries after partial progress was checkpointed.
		forceRegen := regenerateVisuals && job.Attempts <= 1
		visRes, visErr := ai.GenerateSceneVisuals(ctx, ai.SceneVisualRequest{
			TenantID:         job.TenantID,
			ProjectID:        project.ID,
			JobID:            &job.ID,
			ProviderConfigID: candCfgID,
			ModelName:        candModelName,
			UseEnvFallback:   useEnvFallback,
			Channel:          channel,
			Topic:            topic,
			Script:           script,
			Shots:            shotPlan,
			Format:           format,
			Tone:             tone,
			ForceRegenerate:  forceRegen,
			OnBatchSaved: func(bCtx context.Context, updatedShots []models.ProductionShot, _, _ int) error {
				_, uErr := model.Query[models.VideoProject]().
					WhereEq("id", project.ID).
					WhereEq("tenant_id", job.TenantID).
					Update(bCtx, db.Values{
						"shot_plan":  db.NewJSON(updatedShots),
						"updated_at": date.Now(bCtx),
					})
				return uErr
			},
			OnProgress: setJobProgress,
		})
		if visErr != nil {
			if len(visRes.Shots) > 0 {
				ready := ai.CountReadyVisuals(visRes.Shots, format, tone)
				if ready > 0 && ready < len(visRes.Shots) {
					pCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
					setJobProgress(pCtx, fmt.Sprintf("Saved %d/%d AI scenes — resume later when quota resets", ready, len(visRes.Shots)))
					cancel()
				}
			}
			restoreProjectStatus()
			return visErr
		}
		shotPlan = visRes.Shots
		if visRes.Generated > 0 {
			_, _ = model.Query[models.VideoProject]().
				WhereEq("id", project.ID).
				WhereEq("tenant_id", job.TenantID).
				Update(ctx, db.Values{
					"shot_plan":  db.NewJSON(shotPlan),
					"updated_at": date.Now(ctx),
				})
		}
	}

	setJobProgress(ctx, fmt.Sprintf("Rendering video via %s…", plugin.Slug))

	renderInput := map[string]any{
		"project_id": project.ID.String(),
		"format":     format,
		"tone":       tone,
		"channel":    channel,
		"topic":      topic,
		"script": map[string]any{
			"id":        script.ID.String(),
			"title":     script.Title,
			"hook":      script.Hook,
			"outline":   script.Outline.V,
			"narration": script.Narration,
		},
		"shot_plan": shotPlan,
		"assets":    assets,
	}

	rawTTSID, _ := payload["tts_plugin_id"].(string)
	rawTTSID = strings.TrimSpace(rawTTSID)
	if rawTTSID != "builtin" {
		var reqTTSID *uuid.UUID
		if rawTTSID != "" {
			if parsed, pErr := uuid.Parse(rawTTSID); pErr == nil {
				reqTTSID = &parsed
			}
		}
		if ttsPlugin, ttsErr := plugins.ResolveForCategory(ctx, job.TenantID, reqTTSID, models.PluginCategoryTTSVoice, models.DriverElevenLabs); ttsErr == nil && ttsPlugin.Driver == models.DriverElevenLabs {
			if apiKey := plugins.ResolveSecret(ctx, ttsPlugin); apiKey != "" {
				baseURL := strings.TrimSpace(ttsPlugin.EndpointURL)
				if baseURL == "" {
					baseURL = "https://api.elevenlabs.io"
				}
				voiceID, _ := ttsPlugin.Config.V["voice_id"].(string)
				if strings.TrimSpace(voiceID) == "" {
					voiceID = "JBFqnCBsd6RMkjVDRZzb"
				}
				modelID, _ := ttsPlugin.Config.V["model_id"].(string)
				if strings.TrimSpace(modelID) == "" {
					modelID = "eleven_multilingual_v2"
				}
				ttsPayload := map[string]any{
					"provider": "elevenlabs",
					"api_key":  apiKey,
					"base_url": baseURL,
					"voice_id": strings.TrimSpace(voiceID),
					"model_id": strings.TrimSpace(modelID),
				}
				if stab, ok := ttsPlugin.Config.V["stability"].(float64); ok {
					ttsPayload["stability"] = stab
				}
				if sim, ok := ttsPlugin.Config.V["similarity_boost"].(float64); ok {
					ttsPayload["similarity_boost"] = sim
				}
				renderInput["tts"] = ttsPayload
			}
		}
	}

	execPlugin := plugin
	execHook := "video_renderer.render"
	if isColabVideo {
		colabCfg := plugins.NormalizeColabVideoConfig(plugin.Config.V)
		renderInput["colab_video"] = map[string]any{
			"model_name": colabCfg.ModelName,
			"loop_mode":  colabCfg.LoopMode,
			"fps":        colabCfg.FPS,
		}
		mediaRunnerURL := "http://media-runner:9100"
		if svc := services.From(ctx); svc != nil && strings.TrimSpace(svc.Settings.MediaRunnerURL) != "" {
			mediaRunnerURL = strings.TrimRight(svc.Settings.MediaRunnerURL, "/")
		}
		execPlugin = plugin
		execPlugin.Driver = models.DriverFFmpeg
		execPlugin.EndpointURL = mediaRunnerURL + "/plugins/colab-video"
		execPlugin.EncryptedSecret = ""
		execHook = "video_renderer.colab_compose"
		setJobProgress(ctx, "Compositing Colab AI clips with voiceover & captions…")
	} else {
		setJobProgress(ctx, fmt.Sprintf("Rendering video via %s…", plugin.Slug))
	}

	res, err := plugins.Execute(ctx, plugins.ExecuteRequest{
		TenantID:  job.TenantID,
		Plugin:    execPlugin,
		JobID:     &job.ID,
		ProjectID: &project.ID,
		TopicID:   &topic.ID,
		Hook:      execHook,
		Summary:   fmt.Sprintf("Render %s (%s, %s)", script.Title, format, tone),
		Timeout:   10 * time.Minute,
		Input:     renderInput,
	})
	if err != nil {
		restoreProjectStatus()
		return &ai.TransientError{Message: fmt.Sprintf("Plugin render failed: %v", err)}
	}

	outputPath := strings.TrimSpace(res.OutputPath)
	if outputPath == "" && res.Metadata != nil {
		outputPath, _ = res.Metadata["output_path"].(string)
	}
	if outputPath == "" {
		return &ai.PermanentError{Message: "Renderer plugin did not return output_path"}
	}

	return commitUnlessCancelled(ctx, job, func(txCtx context.Context) (map[string]any, error) {
		now := date.Now(txCtx)
		_, err := model.Query[models.VideoProject]().
			WhereEq("id", project.ID).
			WhereEq("tenant_id", job.TenantID).
			Update(txCtx, db.Values{
				"status":      models.ProjectDraftRendered,
				"output_path": outputPath,
				"updated_at":  now,
			})
		if err != nil {
			return nil, err
		}

		entType := "video_project"
		entID := project.ID.String()
		_ = audit.Record(txCtx, audit.Entry{
			TenantID:   job.TenantID,
			ActorType:  "worker",
			ActorLabel: plugin.Name,
			Action:     "production.rendered_by_plugin",
			EntityType: &entType,
			EntityID:   &entID,
			Metadata: map[string]any{
				"plugin":      plugin.Slug,
				"output_path": outputPath,
				"format":      format,
				"tone":        tone,
			},
		})

		webhooks.EmitChannelEvent(txCtx, job.TenantID, channel.ID, "project.draft_rendered", map[string]any{
			"project_id":  project.ID.String(),
			"topic_id":    topic.ID.String(),
			"output_path": outputPath,
			"plugin":      plugin.Slug,
		})

		return map[string]any{
			"project_id":  project.ID.String(),
			"output_path": outputPath,
			"plugin":      plugin.Slug,
			"format":      format,
			"tone":        tone,
		}, nil
	})
}

func sanitizePathSegment(raw string) string {
	var b strings.Builder
	for _, r := range raw {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' || r == '-' {
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "default"
	}
	return b.String()
}

func executeColabSceneClip(ctx context.Context, job models.CreatorJob) error {
	payload := job.Payload.V
	projectIDStr, _ := payload["project_id"].(string)
	projectID, err := uuid.Parse(projectIDStr)
	if err != nil {
		return &ai.PermanentError{Message: "Invalid project_id in colab_scene_clip payload"}
	}
	sceneNum := 0
	switch v := payload["scene_number"].(type) {
	case float64:
		sceneNum = int(v)
	case int:
		sceneNum = v
	}
	if sceneNum < 1 {
		return &ai.PermanentError{Message: "Invalid scene_number in colab_scene_clip payload"}
	}

	project, err := model.Query[models.VideoProject]().
		WhereEq("id", projectID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		return &ai.PermanentError{Message: "Video project not found"}
	}
	if sceneNum > len(project.ShotPlan.V) {
		return &ai.PermanentError{Message: "Scene number out of bounds"}
	}
	topic, err := model.Query[models.Topic]().
		WhereEq("id", project.TopicID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		return &ai.PermanentError{Message: "Topic not found"}
	}
	channel, err := model.Query[models.Channel]().
		WhereEq("id", topic.ChannelID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		return &ai.PermanentError{Message: "Channel not found"}
	}

	var reqPluginID *uuid.UUID
	if rawPID, _ := payload["plugin_id"].(string); strings.TrimSpace(rawPID) != "" {
		if parsed, pErr := uuid.Parse(rawPID); pErr == nil {
			reqPluginID = &parsed
		}
	}
	plugin, err := plugins.ResolveForCategory(ctx, job.TenantID, reqPluginID, models.PluginCategoryVideoRenderer, models.DriverColabVideo)
	if err != nil || plugin.Driver != models.DriverColabVideo {
		return &ai.PermanentError{Message: "No enabled Google Colab GPU Video Server plugin available"}
	}

	format, _ := payload["format"].(string)
	if format == "" {
		format = "landscape"
	}
	tone, _ := payload["tone"].(string)
	if tone == "" {
		tone = "cinematic"
	}
	customPrompt, _ := payload["prompt"].(string)

	setJobProgress := func(pCtx context.Context, msg string) {
		if pCtx.Err() != nil {
			return
		}
		hb := date.Now(pCtx).UTC().Format(time.RFC3339)
		_, _ = db.Exec(pCtx,
			`UPDATE jobs SET payload = jsonb_set(jsonb_set(COALESCE(payload, '{}'::jsonb), '{_progress}', to_jsonb(CAST(? AS text)), true), '{_heartbeat_at}', to_jsonb(CAST(? AS text)), true) WHERE id = ? AND tenant_id = ?`,
			msg, hb, job.ID, job.TenantID,
		)
	}

	svc := services.From(ctx)
	renderRoot := "/data/renders"
	if svc != nil && strings.TrimSpace(svc.Settings.RenderArtifactsDir) != "" {
		renderRoot = svc.Settings.RenderArtifactsDir
	}
	shotPlan := project.ShotPlan.V
	idx := sceneNum - 1
	colabCfg := plugins.NormalizeColabVideoConfig(plugin.Config.V)
	clipW, clipH := plugins.ResolveColabDimensions(colabCfg, format)

	prompt := strings.TrimSpace(customPrompt)
	if prompt == "" {
		prompt = plugins.BuildColabScenePrompt(topic.Title, tone, shotPlan[idx])
	}

	tenantSafe := sanitizePathSegment(channel.TenantID.String())
	relClip := filepath.ToSlash(filepath.Join(tenantSafe, project.ID.String(), "colab_clips", fmt.Sprintf("scene_%d.mp4", sceneNum)))
	absClip := filepath.Join(renderRoot, filepath.FromSlash(relClip))

	setJobProgress(ctx, fmt.Sprintf("Colab GPU (%s): Scene %d — submitting…", colabCfg.ModelName, sceneNum))
	seed := int(time.Now().Unix() % 100000)
	clipRes, clipErr := plugins.GenerateColabVideoClip(
		ctx,
		plugin,
		plugins.ColabClipRequest{
			Prompt:            prompt,
			Width:             clipW,
			Height:            clipH,
			NumFrames:         colabCfg.NumFrames,
			FPS:               colabCfg.FPS,
			NumInferenceSteps: colabCfg.NumInferenceSteps,
			GuidanceScale:     colabCfg.GuidanceScale,
			Seed:              &seed,
		},
		absClip,
		func(step, totalSteps int, status string) {
			if status == "queued" {
				setJobProgress(ctx, fmt.Sprintf("Colab GPU (%s): Scene %d — queued on GPU…", colabCfg.ModelName, sceneNum))
				return
			}
			pct := 0
			if totalSteps > 0 {
				pct = min(100, (step*100)/totalSteps)
			}
			setJobProgress(ctx, fmt.Sprintf("Colab GPU (%s): Scene %d — step %d/%d (%d%%)", colabCfg.ModelName, sceneNum, step, totalSteps, pct))
		},
	)
	if clipErr != nil {
		if ctx.Err() != nil {
			return &ai.CancelledError{Message: "Colab scene clip cancelled"}
		}
		return &ai.TransientError{Message: fmt.Sprintf("Colab GPU failed on Scene %d: %v", sceneNum, clipErr)}
	}

	modelUsed := clipRes.Model
	if modelUsed == "" {
		modelUsed = colabCfg.ModelName
	}
	shotPlan[idx].VisualClipPath = relClip
	shotPlan[idx].VisualClipPrompt = prompt
	shotPlan[idx].VisualClipModel = modelUsed
	shotPlan[idx].VisualClipFormat = format
	shotPlan[idx].VisualClipUpdatedAt = date.Now(ctx).UTC().Format(time.RFC3339)

	return commitUnlessCancelled(ctx, job, func(txCtx context.Context) (map[string]any, error) {
		_, err := model.Query[models.VideoProject]().
			WhereEq("id", project.ID).
			WhereEq("tenant_id", job.TenantID).
			Update(txCtx, db.Values{
				"shot_plan":  db.NewJSON(shotPlan),
				"updated_at": date.Now(txCtx),
			})
		if err != nil {
			return nil, err
		}
		return map[string]any{
			"project_id":   project.ID.String(),
			"scene_number": sceneNum,
			"clip_path":    relClip,
			"model":        modelUsed,
		}, nil
	})
}

func executeYouTubeResearchIngest(ctx context.Context, job models.CreatorJob) error {
	payload := job.Payload.V
	topicIDStr, _ := payload["topic_id"].(string)
	topicID, err := uuid.Parse(topicIDStr)
	if err != nil {
		return &ai.PermanentError{Message: "Invalid topic_id in youtube_research_ingest payload"}
	}
	rawURL, _ := payload["url"].(string)
	if strings.TrimSpace(rawURL) == "" {
		return &ai.PermanentError{Message: "YouTube URL is required"}
	}

	topic, err := model.Query[models.Topic]().
		WhereEq("id", topicID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		return &ai.PermanentError{Message: "Topic not found"}
	}

	plugin, err := plugins.ResolveForCategory(ctx, job.TenantID, nil, models.PluginCategoryResearchEnrichment, models.DriverYtDlp)
	if err != nil {
		return &ai.PermanentError{Message: fmt.Sprintf("No enabled YouTube research plugin (yt-dlp): %v", err)}
	}

	res, err := plugins.Execute(ctx, plugins.ExecuteRequest{
		TenantID: job.TenantID,
		Plugin:   plugin,
		JobID:    &job.ID,
		TopicID:  &topic.ID,
		Hook:     "research.youtube_ingest",
		Summary:  "Ingest " + rawURL,
		Timeout:  2 * time.Minute,
		Input: map[string]any{
			"url":      rawURL,
			"topic_id": topic.ID.String(),
		},
	})
	if err != nil {
		return &ai.TransientError{Message: fmt.Sprintf("YouTube ingest failed: %v", err)}
	}

	meta := res.Metadata
	if meta == nil {
		meta = res.RawResponse
	}
	ytVideoID, _ := meta["youtube_video_id"].(string)
	title, _ := meta["title"].(string)
	if title == "" {
		title = topic.Title + " — YouTube Reference"
	}
	transcript, _ := meta["transcript_text"].(string)
	uploader, _ := meta["uploader"].(string)
	var durationPtr *int
	if durF, ok := meta["duration_seconds"].(float64); ok && durF > 0 {
		d := int(durF)
		durationPtr = &d
	}
	var chapters []string
	if rawCh, ok := meta["chapters"].([]any); ok {
		for _, c := range rawCh {
			if s, ok := c.(string); ok {
				chapters = append(chapters, s)
			}
		}
	}
	stats := map[string]any{}
	if st, ok := meta["stats"].(map[string]any); ok {
		stats = st
	}

	return commitUnlessCancelled(ctx, job, func(txCtx context.Context) (map[string]any, error) {
		now := date.Now(txCtx)
		ytRow := models.YouTubeVideo{
			ID:              uuid.NewV7(),
			TenantID:        job.TenantID,
			ChannelID:       &topic.ChannelID,
			TopicID:         &topic.ID,
			SourceKind:      "reference",
			YouTubeVideoID:  ytVideoID,
			Title:           title,
			URL:             rawURL,
			PrivacyStatus:   models.PrivacyPublic,
			DurationSeconds: durationPtr,
			TranscriptText:  transcript,
			Chapters:        db.NewJSON(chapters),
			Stats:           db.NewJSON(stats),
			PublishStatus:   "synced",
			SyncedAt:        &now,
			CreatedAt:       now,
			UpdatedAt:       now,
		}
		if err := model.Create(txCtx, &ytRow); err != nil {
			return nil, err
		}

		// Attach as a source lead + summary note to an existing or new research brief
		brief, findErr := model.Query[models.ResearchBrief]().
			WhereEq("topic_id", topic.ID).
			WhereEq("tenant_id", job.TenantID).
			Latest("created_at").
			First(txCtx)
		newLead := models.ResearchSourceLead{
			PublisherOrInstitution: "YouTube (" + uploader + ")",
			SearchQuery:            title,
			WhyRelevant:            fmt.Sprintf("Reference video ingested via yt-dlp (%s).", rawURL),
		}
		newCite := models.Citation{
			Title: title,
			URL:   rawURL,
		}
		if findErr == nil {
			leads := append(brief.SourceLeads.V, newLead)
			cites := append(brief.Citations.V, newCite)
			facts := brief.KeyFacts.V
			if transcript != "" {
				excerpt := transcript
				if len(excerpt) > 420 {
					excerpt = excerpt[:420] + "…"
				}
				facts = append(facts, models.ResearchFact{
					Claim:                  fmt.Sprintf("Reference video \"%s\" covers: %s", title, excerpt),
					Confidence:             "medium",
					VerificationNeeded:     true,
					SuggestedPrimarySource: rawURL,
				})
			}
			_, err = model.Query[models.ResearchBrief]().WhereEq("id", brief.ID).Update(txCtx, db.Values{
				"source_leads": db.NewJSON(leads),
				"citations":    db.NewJSON(cites),
				"key_facts":    db.NewJSON(facts),
			})
			if err != nil {
				return nil, err
			}
		} else {
			excerpt := transcript
			if len(excerpt) > 600 {
				excerpt = excerpt[:600] + "…"
			}
			summary := fmt.Sprintf("YouTube reference ingested for \"%s\": %s", title, excerpt)
			if excerpt == "" {
				summary = fmt.Sprintf("YouTube reference video \"%s\" imported (%s). Run AI web research or review metadata before drafting.", title, rawURL)
			}
			newBrief := models.ResearchBrief{
				ID:               uuid.NewV7(),
				TenantID:         job.TenantID,
				TopicID:          topic.ID,
				Summary:          summary,
				KeyFacts:         db.NewJSON([]models.ResearchFact{}),
				SourceLeads:      db.NewJSON([]models.ResearchSourceLead{newLead}),
				Citations:        db.NewJSON([]models.Citation{newCite}),
				UncertaintyNotes: db.NewJSON([]string{"Imported via yt-dlp; verify key statistics before script drafting."}),
				FactCheckStatus:  models.FactCheckNeedsVerification,
				CreatedAt:        now,
			}
			if err := model.Create(txCtx, &newBrief); err != nil {
				return nil, err
			}
			_, _ = model.Query[models.Topic]().WhereEq("id", topic.ID).Update(txCtx, db.Values{
				"status":     models.TopicStatusResearched,
				"updated_at": now,
			})
		}

		return map[string]any{
			"youtube_video_id": ytRow.ID.String(),
			"title":            title,
			"has_transcript":   transcript != "",
		}, nil
	})
}

func executeYouTubePublish(ctx context.Context, job models.CreatorJob) error {
	payload := job.Payload.V
	projectIDStr, _ := payload["project_id"].(string)
	projectID, err := uuid.Parse(projectIDStr)
	if err != nil {
		return &ai.PermanentError{Message: "Invalid project_id in youtube_publish payload"}
	}

	project, err := model.Query[models.VideoProject]().
		WhereEq("id", projectID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		return &ai.PermanentError{Message: "Video project not found"}
	}

	script, err := model.Query[models.Script]().
		WhereEq("id", project.ScriptID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		return &ai.PermanentError{Message: "Script not found"}
	}

	topic, err := model.Query[models.Topic]().
		WhereEq("id", project.TopicID).
		WhereEq("tenant_id", job.TenantID).
		First(ctx)
	if err != nil {
		return &ai.PermanentError{Message: "Topic not found"}
	}

	binding, err := model.Query[models.ChannelYouTubeBinding]().
		WhereEq("tenant_id", job.TenantID).
		WhereEq("channel_id", topic.ChannelID).
		First(ctx)
	if err != nil || strings.TrimSpace(binding.N8NPublishWebhookURL) == "" {
		return &ai.PermanentError{Message: "Configure n8n YouTube Publish Webhook URL on the channel first"}
	}

	assets, _ := model.Query[models.Asset]().
		WhereEq("project_id", project.ID).
		WhereEq("tenant_id", job.TenantID).
		OrderBy("scene_number").
		Get(ctx)

	privacy := binding.DefaultPrivacy
	if reqPriv, _ := payload["privacy"].(string); reqPriv == "private" || reqPriv == "unlisted" || reqPriv == "public" {
		privacy = models.YouTubePrivacy(reqPriv)
	}
	if privacy == "" {
		privacy = models.PrivacyPrivate
	}

	chapters := models.BuildYouTubeChapters(project.ShotPlan.V)
	attributions := models.BuildAttributionBlock(assets)
	description := script.Title + "\n\n" + topic.Angle
	if chapters != "" {
		description += "\n\nChapters:\n" + chapters
	}
	if attributions != "" {
		description += "\n\nCredits & Licenses:\n" + attributions
	}

	ytRecordID := uuid.NewV7()
	now := date.Now(ctx)
	ytRow := models.YouTubeVideo{
		ID:            ytRecordID,
		TenantID:      job.TenantID,
		ChannelID:     &topic.ChannelID,
		TopicID:       &topic.ID,
		ProjectID:     &project.ID,
		SourceKind:    "published",
		Title:         script.Title,
		URL:           "",
		PrivacyStatus: privacy,
		Chapters:      db.NewJSON(strings.Split(strings.TrimSpace(chapters), "\n")),
		Stats:         db.NewJSON(map[string]any{}),
		PublishStatus: "pending",
		CreatedAt:     now,
		UpdatedAt:     now,
	}
	if err := model.Create(ctx, &ytRow); err != nil {
		return err
	}

	secret := webhooks.ResolveChannelSecret(ctx, binding)
	chID := topic.ChannelID
	mediaPath := fmt.Sprintf("/api/v1/video-projects/%s/media", project.ID.String())
	manifestPath := fmt.Sprintf("/api/v1/video-projects/%s/manifest?format=json", project.ID.String())

	delivery, dispErr := webhooks.Dispatch(ctx, job.TenantID, &chID, "youtube.publish_requested", binding.N8NPublishWebhookURL, secret, map[string]any{
		"youtube_record_id":  ytRecordID.String(),
		"project_id":         project.ID.String(),
		"topic_id":           topic.ID.String(),
		"script_id":          script.ID.String(),
		"youtube_channel_id": binding.YouTubeChannelID,
		"title":              script.Title,
		"description":        description,
		"privacy_status":     string(privacy),
		"output_path":        project.OutputPath,
		"media_api_path":     mediaPath,
		"manifest_api_path":  manifestPath,
		"callback_api_path":  "/api/v1/webhooks/n8n",
	})
	if dispErr != nil {
		errMsg := dispErr.Error()
		_, _ = model.Query[models.YouTubeVideo]().WhereEq("id", ytRecordID).Update(ctx, db.Values{
			"publish_status": "failed",
			"updated_at":     date.Now(ctx),
		})
		return &ai.TransientError{Message: fmt.Sprintf("Failed sending publish webhook to n8n: %s", errMsg)}
	}

	// If n8n responded synchronously with {youtube_video_id, url}, record immediately.
	if delivery.ResponseBody != nil && strings.HasPrefix(strings.TrimSpace(*delivery.ResponseBody), "{") {
		var syncResp struct {
			YouTubeVideoID string `json:"youtube_video_id"`
			URL            string `json:"url"`
		}
		if json.Unmarshal([]byte(*delivery.ResponseBody), &syncResp) == nil && syncResp.YouTubeVideoID != "" {
			fin := date.Now(ctx)
			_, _ = model.Query[models.YouTubeVideo]().WhereEq("id", ytRecordID).Update(ctx, db.Values{
				"youtube_video_id": syncResp.YouTubeVideoID,
				"url":              syncResp.URL,
				"publish_status":   "uploaded",
				"published_at":     fin,
				"updated_at":       fin,
			})
		}
	}

	return commitUnlessCancelled(ctx, job, func(txCtx context.Context) (map[string]any, error) {
		return map[string]any{
			"youtube_record_id": ytRecordID.String(),
			"delivery_id":       delivery.ID.String(),
			"privacy_status":    string(privacy),
		}, nil
	})
}

func executeYouTubeSync(ctx context.Context, job models.CreatorJob) error {
	payload := job.Payload.V
	channelIDStr, _ := payload["channel_id"].(string)
	channelID, err := uuid.Parse(channelIDStr)
	if err != nil {
		return &ai.PermanentError{Message: "Invalid channel_id in youtube_sync payload"}
	}

	binding, err := model.Query[models.ChannelYouTubeBinding]().
		WhereEq("tenant_id", job.TenantID).
		WhereEq("channel_id", channelID).
		First(ctx)
	if err != nil || strings.TrimSpace(binding.N8NSyncWebhookURL) == "" {
		return &ai.PermanentError{Message: "Configure n8n YouTube Sync Webhook URL on the channel first"}
	}

	secret := webhooks.ResolveChannelSecret(ctx, binding)
	chID := channelID
	delivery, dispErr := webhooks.Dispatch(ctx, job.TenantID, &chID, "youtube.sync_requested", binding.N8NSyncWebhookURL, secret, map[string]any{
		"channel_id":         channelID.String(),
		"youtube_channel_id": binding.YouTubeChannelID,
		"youtube_handle":     binding.YouTubeHandle,
		"callback_api_path":  "/api/v1/webhooks/n8n",
	})
	if dispErr != nil {
		return &ai.TransientError{Message: fmt.Sprintf("Failed sending sync webhook to n8n: %v", dispErr)}
	}

	return commitUnlessCancelled(ctx, job, func(txCtx context.Context) (map[string]any, error) {
		return map[string]any{
			"channel_id":  channelID.String(),
			"delivery_id": delivery.ID.String(),
		}, nil
	})
}
