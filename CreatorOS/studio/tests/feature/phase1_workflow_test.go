package feature_test

import (
	"encoding/json"
	"strings"
	"testing"

	"go.laravel.com/httpclienttest"
	"go.laravel.com/queuetest"

	"app/database/factories"
	"app/jobs"
	"app/models"
	"app/tests"
)

func TestEndToEndPhase1Workflow(t *testing.T) {
	client := tests.New(t)
	editor := client.Create(factories.User)
	reviewer := client.Create(factories.User.State(factories.Reviewer), func(u *models.User) {
		u.Email = "reviewer@test.local"
	})

	httpclienttest.New(client).Respond("api.openai.com/v1/responses", httpclienttest.AnswerFunc(func(req *httpclienttest.Request) httpclienttest.Answer {
		payload := req.Data()
		textCfg, _ := payload["text"].(map[string]any)
		formatCfg, _ := textCfg["format"].(map[string]any)
		schemaName, _ := formatCfg["name"].(string)

		var outJSON string
		var annotations []map[string]any

		switch schemaName {
		case "creatoros_topics":
			b, _ := json.Marshal(map[string]any{
				"topics": []map[string]any{
					{
						"title":            "How Solid-State Batteries Actually Work",
						"angle":            "Physics vs manufacturing reality",
						"audience_promise": "Understand electrolyte breakthroughs without hype.",
						"rationale":        "High evergreen interest.",
						"priority_score":   8.7,
					},
				},
			})
			outJSON = string(b)
		case "creatoros_research":
			b, _ := json.Marshal(map[string]any{
				"summary": "Solid-state electrolytes replace liquid organic solvents.",
				"key_facts": []map[string]any{
					{
						"claim":                    "Dendrite suppression remains a key manufacturing challenge.",
						"confidence":               "high",
						"verification_needed":      true,
						"suggested_primary_source": "Peer-reviewed battery engineering journals",
					},
				},
				"source_leads": []map[string]any{
					{
						"publisher_or_institution": "NREL",
						"search_query":             "NREL solid state electrolyte manufacturing",
						"why_relevant":             "Primary lab benchmark data",
					},
				},
				"uncertainty_notes": []string{"Commercial timelines vary by OEM."},
			})
			outJSON = string(b)
			annotations = []map[string]any{
				{
					"type": "url_citation",
					"url_citation": map[string]any{
						"title": "Nature Energy Review",
						"url":   "https://nature.com/articles/example",
					},
				},
			}
		case "creatoros_script":
			var inputData map[string]any
			if rawInput, ok := payload["input"].(string); ok {
				_ = json.Unmarshal([]byte(rawInput), &inputData)
			}
			hook := "Why your phone still uses a 1991 battery chemistry."
			narration := "Lithium-ion batteries have dominated for decades."
			if _, isRevision := inputData["revision_notes"]; isRevision {
				hook = "Why 1991 battery chemistry is finally meeting its match."
				narration = "Lithium-ion batteries have dominated for decades.\nSolid-state manufacturing costs are now falling."
			}
			b, _ := json.Marshal(map[string]any{
				"title": "Solid-State Batteries Explained",
				"hook":  hook,
				"outline": []map[string]any{
					{"heading": "Intro", "purpose": "Frame the bottleneck"},
				},
				"narration": narration,
				"visual_directions": []map[string]any{
					{"section": "Intro", "visual": "Animated cell cross-section"},
				},
				"estimated_duration_seconds": 540,
			})
			outJSON = string(b)
		default:
			t.Fatalf("unexpected schema name: %s", schemaName)
		}

		return httpclienttest.JSON(map[string]any{
			"output": []map[string]any{
				{
					"type": "message",
					"content": []map[string]any{
						{
							"type":        "output_text",
							"text":        outJSON,
							"annotations": annotations,
						},
					},
				},
			},
			"usage": map[string]any{
				"input_tokens":  120,
				"output_tokens": 240,
				"total_tokens":  360,
			},
		})
	}))

	// 1. Enqueue topic generation with Idempotency-Key deduplication
	genRes := client.ActingAs(&editor).
		WithHeader("Idempotency-Key", "idem-gen-1").
		PostJSON("/api/v1/topics/generate", map[string]any{
			"channel_id": factories.DefaultTenantID.String(),
			"niche":      "Tech",
			"audience":   "Adults",
			"count":      1,
		}).AssertStatus(202)
	genBody := genRes.JSON[struct {
		Job struct {
			ID     string `json:"id"`
			Result struct {
				TopicIDs []string `json:"topic_ids"`
			} `json:"result"`
		} `json:"job"`
	}]()
	jobID := genBody.Job.ID
	topicID := genBody.Job.Result.TopicIDs[0]

	client.ActingAs(&editor).
		WithHeader("Idempotency-Key", "idem-gen-1").
		PostJSON("/api/v1/topics/generate", map[string]any{
			"channel_id": factories.DefaultTenantID.String(),
			"niche":      "Tech",
			"audience":   "Adults",
			"count":      1,
		}).
		AssertStatus(202).
		AssertJSONPath("deduplicated", true).
		AssertJSONPath("job.id", jobID)

	// 2. Research topic & verify citations
	client.ActingAs(&editor).PostJSON("/api/v1/topics/"+topicID+"/research", nil).AssertStatus(202)
	detailRes := client.ActingAs(&editor).GetJSON("/api/v1/topics/"+topicID).
		AssertOK().
		AssertJSONPath("topic.status", "researched").
		AssertJSONPath("research_brief.citations.0.url", "https://nature.com/articles/example")
	briefID := detailRes.JSON[struct {
		Brief struct {
			ID string `json:"id"`
		} `json:"research_brief"`
	}]().Brief.ID

	client.ActingAs(&reviewer).PatchJSON("/api/v1/research-briefs/"+briefID+"/verify", map[string]any{
		"fact_check_status": "verified",
	}).AssertOK().AssertJSONPath("research_brief.verified_by", "reviewer@test.local")

	// 3. Draft v1 script & confirm refreshing research does not regress 'scripted'
	client.ActingAs(&editor).PostJSON("/api/v1/topics/"+topicID+"/script", nil).AssertStatus(202)
	scriptDetail := client.ActingAs(&editor).GetJSON("/api/v1/topics/"+topicID).
		AssertOK().
		AssertJSONPath("topic.status", "scripted")
	script1ID := scriptDetail.JSON[struct {
		Scripts []models.Script `json:"scripts"`
	}]().Scripts[0].ID.String()

	client.ActingAs(&editor).PostJSON("/api/v1/topics/"+topicID+"/research", nil).AssertStatus(202)
	client.ActingAs(&editor).GetJSON("/api/v1/topics/"+topicID).
		AssertOK().
		AssertJSONPath("topic.status", "scripted")

	// 4. Edit v1, request changes, revise to v2, diff v2 vs v1, approve v2, export MD
	client.ActingAs(&editor).PatchJSON("/api/v1/scripts/"+script1ID, map[string]any{
		"hook": "Edited sharper hook.",
	}).AssertOK().AssertJSONPath("script.hook", "Edited sharper hook.")

	client.ActingAs(&reviewer).PostJSON("/api/v1/scripts/"+script1ID+"/request-changes", map[string]any{
		"notes": "Add manufacturing cost context.",
	}).AssertOK()

	client.ActingAs(&editor).PostJSON("/api/v1/scripts/"+script1ID+"/revise", nil).AssertStatus(202)
	revDetail := client.ActingAs(&editor).GetJSON("/api/v1/topics/"+topicID).
		AssertOK().
		AssertJSONCount("scripts", 2).
		AssertJSONPath("scripts.0.version_number", 2)
	script2ID := revDetail.JSON[struct {
		Scripts []models.Script `json:"scripts"`
	}]().Scripts[0].ID.String()

	client.ActingAs(&editor).GetJSON("/api/v1/scripts/"+script2ID+"/diff").
		AssertOK().
		AssertJSONPath("diff.target_version", 2)

	client.ActingAs(&reviewer).PostJSON("/api/v1/scripts/"+script2ID+"/approve", nil).
		AssertOK().
		AssertJSONPath("script.approved_by", "reviewer@test.local")

	mdRes := client.ActingAs(&editor).Get("/api/v1/scripts/" + script2ID + "/export?format=md").AssertOK()
	if !strings.Contains(mdRes.Body, "# Solid-State Batteries Explained") {
		t.Fatal("expected markdown heading in export")
	}

	// 5. Archive & restore preserving status_before_archive='scripted'
	client.ActingAs(&editor).PostJSON("/api/v1/topics/"+topicID+"/archive", nil).
		AssertOK().
		AssertJSONPath("topic.status", "archived").
		AssertJSONPath("topic.status_before_archive", "scripted")

	client.ActingAs(&editor).PostJSON("/api/v1/topics/"+topicID+"/restore", nil).
		AssertOK().
		AssertJSONPath("topic.status", "scripted")

	// 6. Agent runs telemetry recorded
	runsRes := client.ActingAs(&editor).GetJSON("/api/v1/agent-runs").AssertOK()
	runsBody := runsRes.JSON[struct {
		AgentRuns []models.AgentRun `json:"agent_runs"`
	}]()
	if len(runsBody.AgentRuns) < 4 {
		t.Fatalf("expected >=4 agent runs, got %d", len(runsBody.AgentRuns))
	}
}

func TestTransientFailureRequeuesAndCancelledJobSkipsCommit(t *testing.T) {
	client := tests.New(t)
	editor := client.Create(factories.User)
	queued := queuetest.New(client)

	// 1. Transient 429 error releases job with backoff and keeps status='queued'
	httpclienttest.New(client).Respond("api.openai.com/v1/responses", httpclienttest.Status(429))

	genRes := client.ActingAs(&editor).PostJSON("/api/v1/topics/generate", map[string]any{
		"channel_id": factories.DefaultTenantID.String(),
		"niche":      "Physics",
		"audience":   "Adults",
		"count":      1,
	}).AssertStatus(202)
	jobID := genRes.JSON[struct {
		Job struct {
			ID string `json:"id"`
		} `json:"job"`
	}]().Job.ID

	pushed := queued.Pushed[jobs.RunCreatorJob]()
	if len(pushed) != 1 {
		t.Fatalf("expected 1 pushed queue job, got %d", len(pushed))
	}

	client.Attempt(pushed[0].Job).AssertReleased()

	client.ActingAs(&editor).GetJSON("/api/v1/jobs/"+jobID).
		AssertOK().
		AssertJSONPath("job.status", "queued").
		AssertJSONPath("job.attempts", 1)

	// 2. Cancelling queued job prevents execution and records cancelled status
	client.ActingAs(&editor).PostJSON("/api/v1/jobs/"+jobID+"/cancel", nil).
		AssertOK().
		AssertJSONPath("job.status", "cancelled")

	client.Attempt(pushed[0].Job).AssertSucceeded()
	client.AssertDatabaseEmpty("topics")
}
