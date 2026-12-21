package feature_test

import (
	"encoding/json"
	"strings"
	"testing"
	"uuid"

	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/httpclienttest"
	"go.laravel.com/model"

	"app/database/factories"
	"app/models"
	"app/tests"
)

func TestProductionHandoffSSRFReadyToRenderAndQC(t *testing.T) {
	client := tests.New(t)
	editor := client.Create(factories.User)
	reviewer := client.Create(factories.User.State(factories.Reviewer), func(u *models.User) {
		u.Email = "reviewer@test.local"
	})

	now := date.Now(client.Context())
	topic := models.Topic{
		ID:        uuid.NewV7(),
		TenantID:  factories.DefaultTenantID,
		ChannelID: factories.DefaultTenantID,
		Title:     "Chip Fabrication",
		Angle:     "EUV Lithography",
		Status:    models.TopicStatusScripted,
		CreatedAt: now,
		UpdatedAt: now,
	}
	if err := model.Create(client.Context(), &topic); err != nil {
		t.Fatal(err)
	}

	pendingScript := models.Script{
		ID:        uuid.NewV7(),
		TenantID:  factories.DefaultTenantID,
		TopicID:   topic.ID,
		Title:     "Pending Script",
		Hook:      "Hook",
		Outline:   db.NewJSON([]models.ScriptOutlineSection{}),
		Narration: "Narration",
		Status:    models.ScriptPendingReview,
		CreatedAt: now,
		UpdatedAt: now,
	}
	if err := model.Create(client.Context(), &pendingScript); err != nil {
		t.Fatal(err)
	}

	approvedBy := "reviewer@test.local"
	approvedScript := models.Script{
		ID:         uuid.NewV7(),
		TenantID:   factories.DefaultTenantID,
		TopicID:    topic.ID,
		Title:      "Approved Script",
		Hook:       "Hook",
		Outline:    db.NewJSON([]models.ScriptOutlineSection{}),
		Narration:  "Narration",
		Status:     models.ScriptApproved,
		ApprovedBy: &approvedBy,
		CreatedAt:  now,
		UpdatedAt:  now,
	}
	if err := model.Create(client.Context(), &approvedScript); err != nil {
		t.Fatal(err)
	}

	// Guardrail: cannot start production from unapproved script
	client.ActingAs(&editor).PostJSON("/api/v1/scripts/"+pendingScript.ID.String()+"/production-project", nil).
		AssertStatus(409)

	projRes := client.ActingAs(&editor).PostJSON("/api/v1/scripts/"+approvedScript.ID.String()+"/production-project", nil).
		AssertOK()
	projectID := projRes.JSON[struct {
		Project struct {
			ID string `json:"id"`
		} `json:"production_project"`
	}]().Project.ID

	planJSON, _ := json.Marshal(map[string]any{
		"shots": []map[string]any{
			{
				"section":              "Intro",
				"narration_cue":        "Inside a cleanroom",
				"visual_brief":         "Wide shot of wafer fab",
				"suggested_asset_type": "video",
				"duration_seconds":     12,
				"on_screen_text":       []string{},
			},
			{
				"section":              "Optics",
				"narration_cue":        "Tin droplets hit by laser",
				"visual_brief":         "Diagram of EUV mirror train",
				"suggested_asset_type": "animation",
				"duration_seconds":     20,
				"on_screen_text":       []string{},
			},
		},
	})

	httpclienttest.New(client).Respond("api.openai.com/v1/responses", httpclienttest.JSON(map[string]any{
		"output": []map[string]any{
			{
				"type": "message",
				"content": []map[string]any{
					{"type": "output_text", "text": string(planJSON)},
				},
			},
		},
		"usage": map[string]any{"input_tokens": 50, "output_tokens": 80, "total_tokens": 130},
	}))

	client.ActingAs(&editor).PostJSON("/api/v1/video-projects/"+projectID+"/plan", nil).AssertStatus(202)

	// SSRF validation blocks localhost, metadata, and private IPs
	for _, badURL := range []string{
		"http://127.0.0.1:8000/secret",
		"http://169.254.169.254/latest/meta-data/",
		"https://localhost/internal",
		"http://10.0.0.5/media.mp4",
	} {
		client.ActingAs(&editor).PostJSON("/api/v1/video-projects/"+projectID+"/assets", map[string]any{
			"scene_number": 1,
			"asset_type":   "video",
			"source_url":   badURL,
			"creator":      "Internal",
			"license_name": "CC0",
		}).AssertUnprocessable()
	}

	a1 := client.ActingAs(&editor).PostJSON("/api/v1/video-projects/"+projectID+"/assets", map[string]any{
		"scene_number": 1,
		"asset_type":   "video",
		"source_url":   "https://pexels.com/video/123",
		"creator":      "Studio A",
		"license_name": "Pexels License",
	}).AssertOK().JSON[struct {
		Asset struct {
			ID string `json:"id"`
		} `json:"asset"`
	}]().Asset.ID

	a2 := client.ActingAs(&editor).PostJSON("/api/v1/video-projects/"+projectID+"/assets", map[string]any{
		"scene_number": 2,
		"asset_type":   "animation",
		"source_url":   "https://commons.wikimedia.org/wiki/File:EUV.svg",
		"creator":      "Author B",
		"license_name": "CC BY 4.0",
		"attribution":  "Author B via Wikimedia",
	}).AssertOK().JSON[struct {
		Asset struct {
			ID string `json:"id"`
		} `json:"asset"`
	}]().Asset.ID

	client.ActingAs(&reviewer).PostJSON("/api/v1/assets/"+a1+"/verify-license", nil).
		AssertOK().
		AssertJSONPath("project_status", "assets_pending")

	client.ActingAs(&reviewer).PostJSON("/api/v1/assets/"+a2+"/verify-license", nil).
		AssertOK().
		AssertJSONPath("project_status", "ready_to_render")

	// Preflight QC passes and computes total duration (12 + 20 = 32s)
	client.ActingAs(&reviewer).PostJSON("/api/v1/video-projects/"+projectID+"/qc", nil).
		AssertOK().
		AssertJSONPath("qc_report.passed", true).
		AssertJSONPath("qc_report.total_duration_seconds", 32)

	csvRes := client.ActingAs(&editor).Get("/api/v1/video-projects/" + projectID + "/manifest?format=csv").AssertOK()
	if !strings.Contains(csvRes.Body, "Pexels License") || !strings.Contains(csvRes.Body, "Author B via Wikimedia") {
		t.Fatalf("expected manifest CSV contents, got %s", csvRes.Body)
	}
}
