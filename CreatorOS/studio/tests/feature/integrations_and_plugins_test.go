package feature

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"uuid"

	"go.laravel.com/httpclienttest"
	"go.laravel.com/laraveltest"
	"go.laravel.com/model"

	"app/database/factories"
	"app/models"
	"app/plugins"
	"app/support/webhooks"
	"app/tests"
)

func TestOpenSourcePluginsRenderYouTubeAndSignedN8NWebhooks(t *testing.T) {
	renderRoot := t.TempDir()
	client := tests.New(t, laraveltest.Env(map[string]string{
		"RENDER_ARTIFACTS_DIR": renderRoot,
		"N8N_WEBHOOK_SECRET":   "test-n8n-shared-hmac-secret",
	}))
	editor := client.Create(factories.User)

	// 1. Plugin SSRF protection + CRUD + secret masking + Inertia page
	client.ActingAs(&editor).Get("/plugins").AssertOK()

	client.ActingAs(&editor).PostJSON("/api/v1/plugins", map[string]any{
		"slug":         "bad-ssrf",
		"name":         "SSRF Plugin",
		"category":     "video_renderer",
		"driver":       "http_webhook",
		"endpoint_url": "http://169.254.169.254/latest",
	}).AssertUnprocessable()

	rawSecret := "plg_secret_9876543210"
	createRes := client.ActingAs(&editor).PostJSON("/api/v1/plugins", map[string]any{
		"slug":         "hyperframes-brag",
		"name":         "HyperFrames Test Runner",
		"category":     "video_renderer",
		"driver":       "hyperframes_brag",
		"endpoint_url": "https://runner.example.com/plugins/hyperframes",
		"secret":       rawSecret,
		"is_default":   true,
	}).AssertCreated()

	if strings.Contains(createRes.Body, rawSecret) {
		t.Fatal("plugin API leaked raw secret")
	}
	renderPluginID := createRes.JSON[struct {
		Plugin models.PublicPlugin `json:"plugin"`
	}]().Plugin.ID.String()

	ytPluginRes := client.ActingAs(&editor).PostJSON("/api/v1/plugins", map[string]any{
		"slug":         "yt-dlp-research",
		"name":         "yt-dlp Test Runner",
		"category":     "research_enrichment",
		"driver":       "yt_dlp",
		"endpoint_url": "https://runner.example.com/plugins/ytdlp",
		"is_default":   true,
	}).AssertCreated()
	_ = ytPluginRes

	// ElevenLabs requires an API key
	client.ActingAs(&editor).PostJSON("/api/v1/plugins", map[string]any{
		"slug":     "elevenlabs-missing-key",
		"name":     "ElevenLabs Missing Key",
		"category": "tts_voice",
		"driver":   "elevenlabs",
	}).AssertUnprocessable()

	elSecret := "sk_elevenlabs_test_secret_12345"
	elPluginRes := client.ActingAs(&editor).PostJSON("/api/v1/plugins", map[string]any{
		"slug":         "elevenlabs-tts",
		"name":         "ElevenLabs Neural Voice",
		"category":     "tts_voice",
		"driver":       "elevenlabs",
		"endpoint_url": "https://api.elevenlabs.io",
		"secret":       elSecret,
		"config": map[string]any{
			"voice_id": "JBFqnCBsd6RMkjVDRZzb",
			"model_id": "eleven_multilingual_v2",
		},
		"is_default": true,
	}).AssertCreated()
	if strings.Contains(elPluginRes.Body, elSecret) {
		t.Fatal("ElevenLabs plugin API leaked raw API key")
	}
	elPluginID := elPluginRes.JSON[struct {
		Plugin models.PublicPlugin `json:"plugin"`
	}]().Plugin.ID.String()

	// Seed topic -> approved script -> project with shot plan
	topic := models.Topic{
		ID:        uuid.NewV7(),
		TenantID:  editor.TenantID,
		ChannelID: factories.DefaultTenantID,
		Title:     "Why Databases Beat Redis For Small Queues",
		Angle:     "Durable PostgreSQL SKIP LOCKED queues in Go",
		Status:    models.TopicStatusScripted,
	}
	if err := model.Create(client.Context(), &topic); err != nil {
		t.Fatal(err)
	}
	script := models.Script{
		ID:            uuid.NewV7(),
		TenantID:      editor.TenantID,
		TopicID:       topic.ID,
		VersionNumber: 1,
		Title:         topic.Title,
		Hook:          "Stop paying for Redis when Postgres is idle.",
		Narration:     "Here is how CreatorOS runs durable jobs directly on PostgreSQL 16.",
		Status:        models.ScriptApproved,
	}
	if err := model.Create(client.Context(), &script); err != nil {
		t.Fatal(err)
	}

	projRes := client.ActingAs(&editor).
		PostJSON("/api/v1/scripts/"+script.ID.String()+"/production-project", nil).
		AssertOK()
	projectID := projRes.JSON[struct {
		ProductionProject models.VideoProject `json:"production_project"`
	}]().ProductionProject.ID

	shotPlan := []models.ProductionShot{
		{
			Section:            "Hook",
			NarrationCue:       "Stop spinning up extra Redis nodes.",
			VisualBrief:        "Diagram of Postgres SKIP LOCKED",
			SuggestedAssetType: "graphic",
			DurationSeconds:    12,
			OnScreenText:       []string{"PostgreSQL 16 Queues"},
		},
	}
	if _, err := model.Query[models.VideoProject]().WhereEq("id", projectID).Update(client.Context(), map[string]any{
		"shot_plan": shotPlan,
	}); err != nil {
		t.Fatal(err)
	}

	// Stub runner health/execute, yt-dlp execute, and n8n webhooks
	relArtifact := editor.TenantID.String() + "/" + projectID.String() + "/" + projectID.String() + ".mp4"
	absArtifact := filepath.Join(renderRoot, relArtifact)
	var seenN8NSig string
	var publishedRecordID string
	var seenElevenLabsKeyHeader string
	var seenRenderTTSProvider string
	var seenRenderTTSVoice string

	httpclienttest.New(client).
		Respond("api.elevenlabs.io/v1/voices", httpclienttest.AnswerFunc(func(req *httpclienttest.Request) httpclienttest.Answer {
			seenElevenLabsKeyHeader = req.Header.Get("xi-api-key")
			return httpclienttest.JSON(map[string]any{
				"voices": []map[string]any{
					{"voice_id": "JBFqnCBsd6RMkjVDRZzb", "name": "George", "category": "premade"},
					{"voice_id": "21m00Tcm4TlvDq8ikWAM", "name": "Rachel", "category": "premade"},
				},
			})
		})).
		Respond("runner.example.com/plugins/hyperframes/health", httpclienttest.JSON(map[string]any{"ok": true})).
		Respond("runner.example.com/plugins/hyperframes/execute", httpclienttest.AnswerFunc(func(req *httpclienttest.Request) httpclienttest.Answer {
			if inp, ok := req.Data()["input"].(map[string]any); ok {
				if ttsMap, ok := inp["tts"].(map[string]any); ok {
					seenRenderTTSProvider, _ = ttsMap["provider"].(string)
					seenRenderTTSVoice, _ = ttsMap["voice_id"].(string)
				}
			}
			_ = os.MkdirAll(filepath.Dir(absArtifact), 0o755)
			_ = os.WriteFile(absArtifact, []byte("FAKE-MP4-BYTES"), 0o644)
			return httpclienttest.JSON(map[string]any{
				"ok":          true,
				"output_path": relArtifact,
				"metadata":    map[string]any{"output_path": relArtifact, "engine": "hyperframes-brag-ffmpeg"},
			})
		})).
		Respond("runner.example.com/plugins/ytdlp/execute", httpclienttest.JSON(map[string]any{
			"ok": true,
			"metadata": map[string]any{
				"youtube_video_id": "dQw4w9WgXcQ",
				"title":            "Postgres Queues Explained",
				"uploader":         "Engineering Channel",
				"duration_seconds": 320,
				"transcript_text":  "FOR UPDATE SKIP LOCKED lets multiple workers dequeue safely.",
				"chapters":         []string{"0s Intro", "60s Benchmark"},
				"stats":            map[string]any{"view_count": 42000},
			},
		})).
		Respond("n8n.example.com/webhook/publish", httpclienttest.AnswerFunc(func(req *httpclienttest.Request) httpclienttest.Answer {
			seenN8NSig = req.Header.Get("X-CreatorOS-Signature")
			dataMap, _ := req.Data()["data"].(map[string]any)
			publishedRecordID, _ = dataMap["youtube_record_id"].(string)
			return httpclienttest.JSON(map[string]any{"accepted": true})
		})).
		Respond("commons.wikimedia.org/*", httpclienttest.JSON(map[string]any{
			"query": map[string]any{
				"pages": map[string]any{
					"6339153": map[string]any{
						"title": "File:Solar panel array.jpg",
						"imageinfo": []map[string]any{{
							"url":            "https://upload.wikimedia.org/solar.jpg",
							"descriptionurl": "https://commons.wikimedia.org/wiki/File:Solar_panel_array.jpg",
							"mime":           "image/jpeg",
							"extmetadata": map[string]any{
								"Artist":                   map[string]any{"value": "Jane Doe"},
								"LicenseShortName":         map[string]any{"value": "CC BY-SA 4.0"},
								"CommonsMetadataExtension": map[string]any{"value": 1.4},
							},
						}},
					},
				},
			},
		}))

	// Open-assets search handles numeric Wikimedia extmetadata fields cleanly
	client.ActingAs(&editor).PostJSON("/api/v1/plugins/assets/search", map[string]any{
		"query":      "solar energy",
		"asset_type": "image",
	}).AssertOK().AssertJSONPath("results.0.license_name", "CC BY-SA 4.0")

	// Test plugin health endpoint (renderer + ElevenLabs)
	client.ActingAs(&editor).PostJSON("/api/v1/plugins/"+renderPluginID+"/test", nil).
		AssertOK().
		AssertJSONPath("ok", true)

	client.ActingAs(&editor).PostJSON("/api/v1/plugins/"+elPluginID+"/test", nil).
		AssertOK().
		AssertJSONPath("ok", true).
		AssertJSONPath("details.voices_count", 2)
	if seenElevenLabsKeyHeader != elSecret {
		t.Fatalf("expected xi-api-key header %q, got %q", elSecret, seenElevenLabsKeyHeader)
	}

	// 2. Render video via plugin_render & download artifact from /media
	client.ActingAs(&editor).PostJSON("/api/v1/video-projects/"+projectID.String()+"/render", map[string]any{
		"format": "vertical",
		"tone":   "cinematic",
	}).AssertStatus(http.StatusAccepted)

	if seenRenderTTSProvider != "elevenlabs" || seenRenderTTSVoice != "JBFqnCBsd6RMkjVDRZzb" {
		t.Fatalf("expected ElevenLabs TTS config forwarded to renderer, got provider=%q voice=%q", seenRenderTTSProvider, seenRenderTTSVoice)
	}

	updatedProj, err := model.Find[models.VideoProject](client.Context(), projectID.String())
	if err != nil {
		t.Fatal(err)
	}
	if updatedProj.Status != models.ProjectDraftRendered || updatedProj.OutputPath == nil || *updatedProj.OutputPath != relArtifact {
		t.Fatalf("expected project draft_rendered with output_path=%q, got status=%s path=%v", relArtifact, updatedProj.Status, updatedProj.OutputPath)
	}

	dlRes := client.ActingAs(&editor).Get("/api/v1/video-projects/" + projectID.String() + "/media").AssertOK()
	if dlRes.Body != "FAKE-MP4-BYTES" {
		t.Fatalf("expected downloaded bytes, got %q", dlRes.Body)
	}

	// 3. YouTube transcript & research ingest via yt-dlp plugin
	client.ActingAs(&editor).PostJSON("/api/v1/topics/"+topic.ID.String()+"/ingest-youtube", map[string]any{
		"url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
	}).AssertStatus(http.StatusAccepted)

	brief, err := model.Query[models.ResearchBrief]().WhereEq("topic_id", topic.ID).First(client.Context())
	if err != nil {
		t.Fatalf("expected research brief created from yt-dlp ingest: %v", err)
	}
	if !strings.Contains(brief.Summary, "Postgres Queues Explained") {
		t.Fatalf("unexpected research brief summary: %s", brief.Summary)
	}

	// 4. Configure YouTube + n8n binding & publish draft -> signed callback updates YouTubeVideo
	client.ActingAs(&editor).PatchJSON("/api/v1/channels/"+factories.DefaultTenantID.String()+"/youtube", map[string]any{
		"youtube_channel_id":      "UC_TEST_123",
		"youtube_handle":          "@CreatorOSTest",
		"default_privacy":         "private",
		"n8n_publish_webhook_url": "https://n8n.example.com/webhook/publish",
		"sync_enabled":            true,
	}).AssertOK()

	client.ActingAs(&editor).PostJSON("/api/v1/video-projects/"+projectID.String()+"/publish-youtube", map[string]any{
		"privacy": "unlisted",
	}).AssertStatus(http.StatusAccepted)

	if seenN8NSig == "" || publishedRecordID == "" {
		t.Fatalf("expected signed webhook dispatch to n8n, got sig=%q recordID=%q", seenN8NSig, publishedRecordID)
	}

	// Unsigned callback to bare /webhooks/n8n must be rejected with 401
	type n8nCallback struct {
		Event           string `json:"event"`
		ChannelID       string `json:"channel_id"`
		YouTubeRecordID string `json:"youtube_record_id"`
		ProjectID       string `json:"project_id"`
		YouTubeVideoID  string `json:"youtube_video_id"`
		URL             string `json:"url"`
		PrivacyStatus   string `json:"privacy_status"`
		Status          string `json:"status"`
	}
	cbMap := n8nCallback{
		Event:           "youtube.published",
		ChannelID:       factories.DefaultTenantID.String(),
		YouTubeRecordID: publishedRecordID,
		ProjectID:       projectID.String(),
		YouTubeVideoID:  "YT_OUT_999",
		URL:             "https://www.youtube.com/watch?v=YT_OUT_999",
		PrivacyStatus:   "unlisted",
		Status:          "uploaded",
	}
	cbPayload, _ := json.Marshal(cbMap)
	client.PostJSON("/webhooks/n8n", cbMap).AssertUnauthorized()

	// Valid HMAC-signed callback succeeds and updates YouTubeVideo
	mac := hmac.New(sha256.New, []byte("test-n8n-shared-hmac-secret"))
	_, _ = mac.Write(cbPayload)
	sigHeader := webhooks.SignPayload("test-n8n-shared-hmac-secret", cbPayload)
	if sigHeader != "sha256="+hex.EncodeToString(mac.Sum(nil)) {
		t.Fatal("unexpected signature format")
	}

	client.WithHeader("X-CreatorOS-Signature", sigHeader).
		PostJSON("/webhooks/n8n", cbMap).
		AssertOK()

	ytRec, err := model.Find[models.YouTubeVideo](client.Context(), publishedRecordID)
	if err != nil {
		t.Fatal(err)
	}
	if ytRec.PublishStatus != "uploaded" || ytRec.YouTubeVideoID != "YT_OUT_999" {
		t.Fatalf("expected uploaded YouTubeVideo YT_OUT_999, got status=%s id=%s", ytRec.PublishStatus, ytRec.YouTubeVideoID)
	}
}

func TestColabVideoPluginRegistrationHealthAndRender(t *testing.T) {
	prevInterval := plugins.ColabPollInterval
	plugins.ColabPollInterval = 10 * time.Millisecond
	t.Cleanup(func() { plugins.ColabPollInterval = prevInterval })

	renderRoot := t.TempDir()
	client := tests.New(t, laraveltest.Env(map[string]string{
		"RENDER_ARTIFACTS_DIR": renderRoot,
		"MEDIA_RUNNER_URL":     "http://media-runner.local:9100",
	}))
	editor := client.Create(factories.User)

	// Register Colab GPU Video Server plugin with Bearer secret
	colabToken := "colab_secret_token_abc123"
	regRes := client.ActingAs(&editor).PostJSON("/api/v1/plugins", map[string]any{
		"slug":         "colab-video-server",
		"name":         "Google Colab GPU Video Server",
		"category":     "video_renderer",
		"driver":       "colab_video",
		"endpoint_url": "https://demo-gpu.trycloudflare.com",
		"secret":       colabToken,
		"config": map[string]any{
			"model_name":          "HunyuanVideo",
			"num_frames":          25,
			"fps":                 8,
			"num_inference_steps": 20,
			"width":               720,
			"height":              480,
			"loop_mode":           "pingpong",
		},
		"is_default": true,
	}).AssertCreated()
	colabPluginID := regRes.JSON[struct {
		Plugin models.PublicPlugin `json:"plugin"`
	}]().Plugin.ID.String()

	// Seed topic -> approved script -> project with 1 scene
	topic := models.Topic{
		ID:        uuid.NewV7(),
		TenantID:  editor.TenantID,
		ChannelID: factories.DefaultTenantID,
		Title:     "Coastal Highway EV Documentary",
		Angle:     "Cinematic sunset drive powered by Colab GPU video",
		Status:    models.TopicStatusScripted,
	}
	if err := model.Create(client.Context(), &topic); err != nil {
		t.Fatal(err)
	}
	script := models.Script{
		ID:            uuid.NewV7(),
		TenantID:      editor.TenantID,
		TopicID:       topic.ID,
		VersionNumber: 1,
		Title:         topic.Title,
		Hook:          "A red sports car speeds down the coastal highway at sunset.",
		Narration:     "A red sports car speeds down the coastal highway at sunset.",
		Status:        models.ScriptApproved,
	}
	if err := model.Create(client.Context(), &script); err != nil {
		t.Fatal(err)
	}
	projRes := client.ActingAs(&editor).PostJSON("/api/v1/scripts/"+script.ID.String()+"/production-project", nil).AssertOK()
	projectID := projRes.JSON[struct {
		Project models.VideoProject `json:"production_project"`
	}]().Project.ID

	projModel, err := model.Find[models.VideoProject](client.Context(), projectID.String())
	if err != nil {
		t.Fatal(err)
	}
	if err := model.Update(client.Context(), &projModel, map[string]any{
		"shot_plan": []models.ProductionShot{{
			Section:         "Opening Hook",
			NarrationCue:    "A red sports car speeds down the coastal highway at sunset.",
			VisualBrief:     "Red sports car driving on a coastal road at sunset, golden hour",
			DurationSeconds: 5,
			OnScreenText:    []string{"Coastal Sunset"},
		}},
	}); err != nil {
		t.Fatal(err)
	}

	fakeClipBytes := append([]byte("\x00\x00\x00\x18ftypmp42"), bytes.Repeat([]byte("V"), 2048)...)
	relComposed := factories.DefaultTenantID.String() + "/" + projectID.String() + "/" + projectID.String() + ".mp4"
	absComposed := filepath.Join(renderRoot, filepath.FromSlash(relComposed))
	if err := os.MkdirAll(filepath.Dir(absComposed), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(absComposed, []byte("COMPOSED-COLAB-MP4"), 0o644); err != nil {
		t.Fatal(err)
	}

	var sawAuthHeader string
	var sawComposeClipPath string
	httpclienttest.New(client).
		Respond("demo-gpu.trycloudflare.com/health", httpclienttest.AnswerFunc(func(req *httpclienttest.Request) httpclienttest.Answer {
			sawAuthHeader = req.Header.Get("Authorization")
			return httpclienttest.JSON(map[string]any{
				"ok":      true,
				"status":  "ready",
				"model":   "HunyuanVideo",
				"gpu":     "NVIDIA L4",
				"vram_gb": 22.5,
			})
		})).
		Respond("demo-gpu.trycloudflare.com/v1/videos/generations", httpclienttest.JSON(map[string]any{
			"job_id": "hv-job-99",
			"status": "queued",
			"model":  "HunyuanVideo",
		})).
		Respond("demo-gpu.trycloudflare.com/v1/videos/generations/hv-job-99", httpclienttest.JSON(map[string]any{
			"job_id":      "hv-job-99",
			"status":      "succeeded",
			"step":        20,
			"total_steps": 20,
			"progress":    1.0,
			"model":       "HunyuanVideo",
		})).
		Respond("demo-gpu.trycloudflare.com/v1/videos/generations/hv-job-99/download", httpclienttest.Text(string(fakeClipBytes))).
		Respond("media-runner.local:9100/plugins/colab-video/execute", httpclienttest.AnswerFunc(func(req *httpclienttest.Request) httpclienttest.Answer {
			var body struct {
				Input struct {
					ShotPlan []struct {
						VisualClipPath string `json:"visual_clip_path"`
					} `json:"shot_plan"`
				} `json:"input"`
			}
			_ = json.Unmarshal(req.Body, &body)
			if len(body.Input.ShotPlan) > 0 {
				sawComposeClipPath = body.Input.ShotPlan[0].VisualClipPath
			}
			return httpclienttest.JSON(map[string]any{
				"ok":          true,
				"output_path": relComposed,
			})
		}))

	// 1. Health check reports GPU + model
	client.ActingAs(&editor).PostJSON("/api/v1/plugins/"+colabPluginID+"/test", nil).
		AssertOK().
		AssertJSONPath("ok", true).
		AssertJSONPath("details.gpu", "NVIDIA L4").
		AssertJSONPath("details.model", "HunyuanVideo")
	if sawAuthHeader != "Bearer "+colabToken {
		t.Fatalf("expected Bearer token header, got %q", sawAuthHeader)
	}

	// 2. Render generates Colab scene clip, checkpoints it, and hands off to media-runner
	client.ActingAs(&editor).PostJSON("/api/v1/video-projects/"+projectID.String()+"/render", map[string]any{
		"plugin_id": colabPluginID,
		"format":    "landscape",
		"tone":      "cinematic",
	}).AssertStatus(http.StatusAccepted)

	if !strings.HasSuffix(sawComposeClipPath, "/colab_clips/scene_1.mp4") {
		t.Fatalf("expected checkpointed scene clip passed to media-runner, got %q", sawComposeClipPath)
	}

	// 3. Scene clip endpoint serves the downloaded MP4 bytes
	clipRes := client.ActingAs(&editor).Get("/api/v1/video-projects/" + projectID.String() + "/scenes/1/clip").AssertOK()
	if clipRes.Body != string(fakeClipBytes) {
		t.Fatalf("expected served scene clip to match Colab MP4 bytes (len %d vs %d)", len(clipRes.Body), len(fakeClipBytes))
	}
}
