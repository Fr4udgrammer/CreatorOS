package feature_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"uuid"

	"go.laravel.com/httpclienttest"
	"go.laravel.com/laraveltest"
	"go.laravel.com/model"
	"go.laravel.com/queuetest"

	"app/database/factories"
	"app/jobs"
	"app/models"
	"app/tests"
)

func TestProviderEncryptionCRUDAndSSRFGuard(t *testing.T) {
	client := tests.New(t)
	editor := client.Create(factories.User)
	reviewer := client.Create(factories.User.State(factories.Reviewer))

	// Reviewer cannot manage AI providers
	client.ActingAs(&reviewer).PostJSON("/api/v1/ai-providers", map[string]any{
		"provider":     "gemini",
		"display_name": "Blocked",
		"model_name":   "gemini-2.5-flash",
		"api_key":      "AIzaSyTestSecretKey12345",
	}).AssertForbidden()

	// Link-local cloud metadata IP is blocked
	client.ActingAs(&editor).PostJSON("/api/v1/ai-providers", map[string]any{
		"provider":     "ollama",
		"display_name": "Metadata SSRF",
		"model_name":   "llama3.1:8b",
		"base_url":     "http://169.254.169.254/latest",
	}).AssertUnprocessable()

	// Local Ollama without API key succeeds
	ollamaRes := client.ActingAs(&editor).PostJSON("/api/v1/ai-providers", map[string]any{
		"provider":     "ollama",
		"display_name": "Local Ollama",
		"model_name":   "llama3.1:8b",
		"base_url":     "http://host.docker.internal:11434",
		"is_default":   true,
	}).AssertCreated()
	ollamaID := ollamaRes.JSON[struct {
		Provider models.PublicAIProvider `json:"provider"`
	}]().Provider.ID.String()
	ollamaRes.AssertJSONPath("provider.has_api_key", false)

	// Gemini key is encrypted at rest and masked in API responses
	rawKey := "AIzaSyRealSecretKey998877"
	gemRes := client.ActingAs(&editor).PostJSON("/api/v1/ai-providers", map[string]any{
		"provider":     "gemini",
		"display_name": "Gemini Flash",
		"model_name":   "gemini-2.5-flash",
		"api_key":      rawKey,
		"is_default":   true,
	}).AssertCreated()

	if strings.Contains(gemRes.Body, rawKey) {
		t.Fatal("API response leaked raw Gemini API key")
	}
	gemProv := gemRes.JSON[struct {
		Provider models.PublicAIProvider `json:"provider"`
	}]().Provider
	gemID := gemProv.ID.String()
	if !strings.HasPrefix(gemProv.KeyHint, "AIza") {
		t.Fatalf("expected masked key_hint starting with AIza, got %s", gemProv.KeyHint)
	}

	savedGem, err := model.Find[models.AIProviderConfig](client.Context(), gemID)
	if err != nil {
		t.Fatal(err)
	}
	if savedGem.EncryptedAPIKey == rawKey || savedGem.EncryptedAPIKey == "" {
		t.Fatal("expected encrypted_api_key to be encrypted in PostgreSQL")
	}
	if !savedGem.IsDefault {
		t.Fatal("expected new default provider to have is_default=true")
	}

	savedOllama, err := model.Find[models.AIProviderConfig](client.Context(), ollamaID)
	if err != nil {
		t.Fatal(err)
	}
	if savedOllama.IsDefault {
		t.Fatal("expected previous default provider to be demoted")
	}

	// Patching model_name keeps existing encrypted key intact
	client.ActingAs(&editor).PatchJSON("/api/v1/ai-providers/"+gemID, map[string]any{
		"model_name": "gemini-2.5-pro",
	}).AssertOK().AssertJSONPath("provider.has_api_key", true)

	// Edit form submission sends empty api_key="" when keeping current key
	client.ActingAs(&editor).PatchJSON("/api/v1/ai-providers/"+gemID, map[string]any{
		"provider":     "gemini",
		"display_name": "gemini-4-hydrogen",
		"model_name":   "gemini-4-hydrogen",
		"api_key":      "",
		"base_url":     "https://generativelanguage.googleapis.com/v1beta",
		"is_default":   true,
	}).AssertOK().
		AssertJSONPath("provider.display_name", "gemini-4-hydrogen").
		AssertJSONPath("provider.model_name", "gemini-4-hydrogen").
		AssertJSONPath("provider.has_api_key", true)

	reloadedGem, err := model.Find[models.AIProviderConfig](client.Context(), gemID)
	if err != nil {
		t.Fatal(err)
	}
	if reloadedGem.EncryptedAPIKey != savedGem.EncryptedAPIKey {
		t.Fatal("expected blank api_key on update to preserve existing encrypted_api_key")
	}

	listRes := client.ActingAs(&editor).GetJSON("/api/v1/ai-providers").AssertOK()
	if strings.Contains(listRes.Body, rawKey) {
		t.Fatal("list response leaked raw API key")
	}

	client.ActingAs(&editor).DeleteJSON("/api/v1/ai-providers/" + ollamaID).AssertOK()
}

func TestMultiProviderDispatchAndModelDiscovery(t *testing.T) {
	client := tests.New(t, laraveltest.Env(map[string]string{
		"OPENAI_API_KEY": "",
	}))
	editor := client.Create(factories.User)

	httpclienttest.New(client).
		Respond("generativelanguage.googleapis.com/*", httpclienttest.JSON(map[string]any{
			"candidates": []map[string]any{
				{
					"content": map[string]any{
						"parts": []map[string]any{
							{"text": `{"topics":[{"title":"Gemini Topic","angle":"Angle","audience_promise":"Promise","rationale":"Why","priority_score":8.5}]}`},
						},
					},
				},
			},
			"usageMetadata": map[string]any{
				"promptTokenCount":     10,
				"candidatesTokenCount": 20,
				"totalTokenCount":      30,
			},
		})).
		Respond("api.anthropic.com/*", httpclienttest.JSON(map[string]any{
			"content": []map[string]any{
				{
					"type": "tool_use",
					"name": "emit_structured_output",
					"input": map[string]any{
						"summary":           "Claude research summary.",
						"key_facts":         []any{},
						"source_leads":      []any{},
						"uncertainty_notes": []any{},
					},
				},
				{
					"type": "web_search_tool_result",
					"content": []map[string]any{
						{"type": "web_search_result", "title": "MIT Study", "url": "https://mit.edu/study"},
					},
				},
			},
			"usage": map[string]any{"input_tokens": 40, "output_tokens": 60},
		})).
		Respond("openrouter.ai/api/v1/models", httpclienttest.JSON(map[string]any{
			"data": []map[string]any{
				{"id": "openai/gpt-4.1-mini"},
				{"id": "anthropic/claude-sonnet-4"},
			},
		})).
		Respond("host.docker.internal:11434/api/tags", httpclienttest.JSON(map[string]any{
			"models": []map[string]any{
				{"name": "llama3.1:8b"},
				{"name": "qwen2.5:14b"},
			},
		})).
		Respond("host.docker.internal:11434/api/chat", httpclienttest.JSON(map[string]any{
			"message":           map[string]any{"content": `{"ok": true}`},
			"prompt_eval_count": 5,
			"eval_count":        5,
		}))

	// Without .env key or DB provider, returns 503
	client.ActingAs(&editor).PostJSON("/api/v1/topics/generate", map[string]any{
		"channel_id": factories.DefaultTenantID.String(),
		"niche":      "AI & Science",
		"audience":   "Adults",
		"count":      1,
	}).AssertStatus(503)

	gemID := client.ActingAs(&editor).PostJSON("/api/v1/ai-providers", map[string]any{
		"provider":     "gemini",
		"display_name": "My Gemini",
		"model_name":   "gemini-4-hydrogen",
		"api_key":      "AIzaSyMockKey123456",
		"is_default":   true,
	}).AssertCreated().JSON[struct {
		Provider models.PublicAIProvider `json:"provider"`
	}]().Provider.ID.String()

	claudeID := client.ActingAs(&editor).PostJSON("/api/v1/ai-providers", map[string]any{
		"provider":     "anthropic",
		"display_name": "My Claude",
		"model_name":   "claude-sonnet-4-20250514",
		"api_key":      "sk-ant-mock-123456",
		"is_default":   false,
	}).AssertCreated().JSON[struct {
		Provider models.PublicAIProvider `json:"provider"`
	}]().Provider.ID.String()

	ollamaID := client.ActingAs(&editor).PostJSON("/api/v1/ai-providers", map[string]any{
		"provider":     "ollama",
		"display_name": "Local Llama",
		"model_name":   "llama3.1:8b",
		"base_url":     "http://host.docker.internal:11434",
		"is_default":   false,
	}).AssertCreated().JSON[struct {
		Provider models.PublicAIProvider `json:"provider"`
	}]().Provider.ID.String()

	// 1. Generate topic with Gemini
	genRes := client.ActingAs(&editor).PostJSON("/api/v1/topics/generate", map[string]any{
		"channel_id":         factories.DefaultTenantID.String(),
		"niche":              "AI & Science",
		"audience":           "Adults",
		"count":              1,
		"provider_config_id": gemID,
	}).AssertStatus(202)
	genBody := genRes.JSON[struct {
		Job struct {
			Result struct {
				TopicIDs []string `json:"topic_ids"`
			} `json:"result"`
		} `json:"job"`
	}]()
	if len(genBody.Job.Result.TopicIDs) == 0 {
		t.Fatalf("expected topic_id in completed sync job: %s", genRes.Body)
	}
	topicID := genBody.Job.Result.TopicIDs[0]

	// 2. Research topic with Claude
	client.ActingAs(&editor).PostJSON("/api/v1/topics/"+topicID+"/research", map[string]any{
		"provider_config_id": claudeID,
	}).AssertStatus(202)

	client.ActingAs(&editor).GetJSON("/api/v1/topics/"+topicID).
		AssertOK().
		AssertJSONPath("research_brief.summary", "Claude research summary.").
		AssertJSONPath("research_brief.citations.0.url", "https://mit.edu/study")

	// 3. Test Ollama connectivity
	client.ActingAs(&editor).PostJSON("/api/v1/ai-providers/"+ollamaID+"/test", nil).
		AssertOK().
		AssertJSONPath("result.ok", true)

	// 4. Discover OpenRouter & Ollama models
	client.ActingAs(&editor).PostJSON("/api/v1/ai-providers/models", map[string]any{
		"provider": "openai_compatible",
		"base_url": "https://openrouter.ai/api/v1",
		"api_key":  "sk-or-test",
	}).AssertOK().AssertJSONPath("models.0", "openai/gpt-4.1-mini")

	client.ActingAs(&editor).PostJSON("/api/v1/ai-providers/models", map[string]any{
		"provider": "ollama",
		"base_url": "http://host.docker.internal:11434",
	}).AssertOK().AssertJSONPath("models.1", "qwen2.5:14b")

	// SSRF guard on model discovery
	client.ActingAs(&editor).PostJSON("/api/v1/ai-providers/models", map[string]any{
		"provider": "ollama",
		"base_url": "http://169.254.169.254/latest",
	}).AssertUnprocessable()
}

func TestGeminiQuota429FallbackAndCleanError(t *testing.T) {
	client := tests.New(t, laraveltest.Env(map[string]string{
		"OPENAI_API_KEY": "",
	}))
	editor := client.Create(factories.User)
	queued := queuetest.New(client)

	var calledModels []string
	failFourthModelToo := false

	httpclienttest.New(client).Respond("generativelanguage.googleapis.com/*", httpclienttest.AnswerFunc(func(req *httpclienttest.Request) httpclienttest.Answer {
		path, _, _ := strings.Cut(req.URL, "?")
		if strings.HasSuffix(path, "/models") {
			return httpclienttest.JSON(map[string]any{
				"models": []map[string]any{
					{"name": "models/gemma-4-31b-it", "supportedGenerationMethods": []string{"generateContent"}},
					{"name": "models/gemini-2.5-pro", "supportedGenerationMethods": []string{"generateContent"}},
					{"name": "models/gemini-2.5-flash-image", "supportedGenerationMethods": []string{"generateContent"}},
					{"name": "models/gemini-4-hydrogen", "supportedGenerationMethods": []string{"generateContent"}},
					{"name": "models/gemini-4-neon", "supportedGenerationMethods": []string{"generateContent"}},
					{"name": "models/gemini-3.8-flash", "supportedGenerationMethods": []string{"generateContent"}},
					{"name": "models/gemini-3.5-flash-lite", "supportedGenerationMethods": []string{"generateContent"}},
				},
			})
		}

		// Extract "<model>:generateContent"
		parts := strings.Split(path, "/models/")
		modelPart := ""
		if len(parts) == 2 {
			modelPart = strings.TrimSuffix(parts[1], ":generateContent")
		}
		calledModels = append(calledModels, modelPart)

		if modelPart != "gemini-3.5-flash-lite" || failFourthModelToo {
			errBody, _ := json.Marshal(map[string]any{
				"error": map[string]any{
					"code":    429,
					"message": "You exceeded your current quota, please check your plan and billing details.\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_input_token_count, limit: 0, model: " + modelPart,
					"status":  "RESOURCE_EXHAUSTED",
					"details": []map[string]any{
						{
							"@type": "type.googleapis.com/google.rpc.QuotaFailure",
							"violations": []map[string]any{
								{
									"quotaValue":      "0",
									"quotaDimensions": map[string]string{"model": modelPart},
								},
							},
						},
					},
				},
			})
			return httpclienttest.Status(http.StatusTooManyRequests).WithBody(errBody)
		}

		briefJSON, _ := json.Marshal(map[string]any{
			"summary":           "Verified research summary via fallback.",
			"key_facts":         []any{},
			"source_leads":      []any{},
			"uncertainty_notes": []any{},
		})
		return httpclienttest.JSON(map[string]any{
			"candidates": []map[string]any{
				{
					"content": map[string]any{
						"parts": []map[string]any{{"text": string(briefJSON)}},
					},
					"groundingMetadata": map[string]any{
						"groundingChunks": []map[string]any{
							{"web": map[string]any{"title": "Primary Doc", "uri": "https://example.org/doc"}},
						},
					},
				},
			},
		})
	}))

	client.ActingAs(&editor).PostJSON("/api/v1/ai-providers", map[string]any{
		"provider":     "gemini",
		"display_name": "Gemini",
		"model_name":   "gemma-4-31b-it",
		"api_key":      "AIzaSyMockKey123456",
		"is_default":   true,
	}).AssertCreated()

	promise := "Test Promise"
	rationale := "Test Rationale"
	topic := models.Topic{
		ID:              uuid.NewV7(),
		TenantID:        factories.DefaultTenantID,
		ChannelID:       factories.DefaultTenantID,
		Title:           "Test Topic",
		Angle:           "Test Angle",
		AudiencePromise: &promise,
		Rationale:       &rationale,
		Status:          models.TopicStatusIdea,
	}
	if err := model.Create(client.Context(), &topic); err != nil {
		t.Fatal(err)
	}

	res := client.ActingAs(&editor).PostJSON("/api/v1/topics/"+topic.ID.String()+"/research", nil).AssertStatus(202)
	jobID := res.JSON[struct {
		Job struct {
			ID          string `json:"id"`
			MaxAttempts int    `json:"max_attempts"`
		} `json:"job"`
	}]()
	if jobID.Job.MaxAttempts != 4 {
		t.Fatalf("expected max_attempts=4 for 4 discovered Gemini candidates, got %d", jobID.Job.MaxAttempts)
	}

	pushed := queued.Pushed[jobs.RunCreatorJob]()
	if len(pushed) != 1 {
		t.Fatalf("expected 1 pushed queue job, got %d", len(pushed))
	}
	if opts := pushed[0].Job.JobOptions(); opts.Tries < jobID.Job.MaxAttempts {
		t.Fatalf("expected queue JobOptions().Tries (%d) >= job.MaxAttempts (%d)", opts.Tries, jobID.Job.MaxAttempts)
	}

	// Attempt 1 -> gemini-4-hydrogen (429) -> released
	client.Attempt(pushed[0].Job).AssertReleased()
	client.ActingAs(&editor).GetJSON("/api/v1/jobs/"+jobID.Job.ID).
		AssertOK().
		AssertJSONPath("job.attempts", 1).
		AssertJSONPath("job.status", "queued").
		AssertJSONPath("job.payload._selected_model_name", "gemini-4-hydrogen")

	// Attempt 2 -> gemini-4-neon (429) -> released
	client.Attempt(pushed[0].Job).AssertReleased()
	client.ActingAs(&editor).GetJSON("/api/v1/jobs/"+jobID.Job.ID).
		AssertOK().
		AssertJSONPath("job.attempts", 2).
		AssertJSONPath("job.payload._selected_model_name", "gemini-4-neon")

	// Attempt 3 -> gemini-3.8-flash (429) -> released
	client.Attempt(pushed[0].Job).AssertReleased()
	client.ActingAs(&editor).GetJSON("/api/v1/jobs/"+jobID.Job.ID).
		AssertOK().
		AssertJSONPath("job.attempts", 3).
		AssertJSONPath("job.payload._selected_model_name", "gemini-3.8-flash")

	// Attempt 4 -> gemini-3.5-flash-lite (200) -> succeeded
	client.Attempt(pushed[0].Job).AssertSucceeded()
	client.ActingAs(&editor).GetJSON("/api/v1/jobs/"+jobID.Job.ID).
		AssertOK().
		AssertJSONPath("job.attempts", 4).
		AssertJSONPath("job.status", "succeeded").
		AssertJSONPath("job.payload._selected_model_name", "gemini-3.5-flash-lite")

	expectedOrder := []string{"gemini-4-hydrogen", "gemini-4-neon", "gemini-3.8-flash", "gemini-3.5-flash-lite"}
	if strings.Join(calledModels, ",") != strings.Join(expectedOrder, ",") {
		t.Fatalf("expected model order %v, got %v", expectedOrder, calledModels)
	}

	// Verify clean, non-JSON error when all candidates hit 429
	failFourthModelToo = true
	res2 := client.ActingAs(&editor).PostJSON("/api/v1/topics/"+topic.ID.String()+"/research", nil).AssertStatus(202)
	job2ID := res2.JSON[struct {
		Job struct {
			ID string `json:"id"`
		} `json:"job"`
	}]().Job.ID
	pushed2 := queued.Pushed[jobs.RunCreatorJob]()
	client.Attempt(pushed2[1].Job).AssertReleased()
	client.Attempt(pushed2[1].Job).AssertReleased()
	client.Attempt(pushed2[1].Job).AssertReleased()
	client.Attempt(pushed2[1].Job).AssertFailed()

	failedJobRes := client.ActingAs(&editor).GetJSON("/api/v1/jobs/"+job2ID).
		AssertOK().
		AssertJSONPath("job.status", "failed").
		AssertJSONPath("job.attempts", 4)
	if strings.Contains(failedJobRes.Body, "type.googleapis.com") || strings.Contains(failedJobRes.Body, "\"code\": 429") {
		t.Fatalf("expected clean human-readable 429 message without raw JSON, got: %s", failedJobRes.Body)
	}
	if !strings.Contains(failedJobRes.Body, "Gemini quota unavailable") || !strings.Contains(failedJobRes.Body, "AI Keys") {
		t.Fatalf("expected actionable quota guidance in error_message, got: %s", failedJobRes.Body)
	}
}

func TestOpenAICompatibleGroundedWebResearchAndWebFlashError(t *testing.T) {
	client := tests.New(t, laraveltest.Env(map[string]string{
		"OPENAI_API_KEY": "",
	}))
	editor := client.Create(factories.User)

	promise := "Understand lithium-ion physics in cold weather"
	rationale := "High evergreen viewer curiosity"
	topic := models.Topic{
		ID:              uuid.NewV7(),
		TenantID:        factories.DefaultTenantID,
		ChannelID:       factories.DefaultTenantID,
		Title:           "Why Phone Batteries Die in Winter",
		Angle:           "Electrochemistry of cold lithium-ion cells",
		AudiencePromise: &promise,
		Rationale:       &rationale,
		Status:          models.TopicStatusIdea,
	}
	if err := model.Create(client.Context(), &topic); err != nil {
		t.Fatal(err)
	}

	// Without any AI provider, Inertia web POST redirects back cleanly instead of showing a 503 error page.
	client.ActingAs(&editor).
		WithHeader("Referer", "/").
		Post("/topics/"+topic.ID.String()+"/research", nil).
		AssertRedirect("/")

	briefJSON, _ := json.Marshal(map[string]any{
		"summary": "Cold temperatures increase electrolyte viscosity and internal resistance, triggering BMS voltage cutoff.",
		"key_facts": []map[string]any{
			{
				"claim":                    "Electrolyte viscosity increases below 0C, slowing ion transport.",
				"confidence":               "high",
				"verification_needed":      false,
				"suggested_primary_source": "Winter Cell Impedance Study",
			},
		},
		"source_leads":      []any{},
		"uncertainty_notes": []string{},
	})

	httpclienttest.New(client).
		Respond("api.crossref.org/*", httpclienttest.JSON(map[string]any{
			"message": map[string]any{
				"items": []map[string]any{
					{
						"DOI":             "10.1000/battery-cold-physics",
						"title":           []string{"Cold Weather Lithium-Ion Physics"},
						"URL":             "https://doi.org/10.1000/battery-cold-physics",
						"container-title": []string{"Journal of Power Sources"},
					},
					{
						"DOI":             "10.1000/winter-cells",
						"title":           []string{"Winter Cell Impedance Study"},
						"URL":             "https://doi.org/10.1000/winter-cells",
						"container-title": []string{"Electrochimica Acta"},
					},
				},
			},
		})).
		Respond("en.wikipedia.org/w/rest.php/v1/search/page*", httpclienttest.JSON(map[string]any{
			"pages": []map[string]any{
				{
					"key":         "Lithium-ion_battery",
					"title":       "Lithium-ion battery",
					"description": "Type of rechargeable battery",
					"excerpt":     "Low temperatures slow lithium-ion diffusion and raise internal resistance.",
				},
			},
		})).
		Respond("api.groq.com/openai/v1/chat/completions", httpclienttest.JSON(map[string]any{
			"choices": []map[string]any{
				{"message": map[string]any{"content": string(briefJSON)}},
			},
			"usage": map[string]any{
				"prompt_tokens":     120,
				"completion_tokens": 80,
				"total_tokens":      200,
			},
		}))

	// Configure Groq (openai_compatible) as the sole active provider
	client.ActingAs(&editor).PostJSON("/api/v1/ai-providers", map[string]any{
		"provider":     "openai_compatible",
		"display_name": "Groq",
		"model_name":   "qwen/qwen3.8-27b",
		"base_url":     "https://api.groq.com/openai/v1",
		"api_key":      "gsk_test_mock_key_1234",
		"is_default":   true,
	}).AssertCreated()

	// Research succeeds via Auto selection using server-side web search grounding
	client.ActingAs(&editor).PostJSON("/api/v1/topics/"+topic.ID.String()+"/research", nil).AssertStatus(202)

	client.ActingAs(&editor).GetJSON("/api/v1/topics/"+topic.ID.String()).
		AssertOK().
		AssertJSONPath("topic.status", "researched").
		AssertJSONPath("research_brief.citations.0.url", "https://doi.org/10.1000/battery-cold-physics").
		AssertJSONPath("research_brief.citations.2.url", "https://en.wikipedia.org/wiki/Lithium-ion_battery")
}

func TestColabTunnelDiscoveryAndCompletion(t *testing.T) {
	client := tests.New(t)
	editor := client.Create(factories.User)

	// OpenAI-compatible (e.g. Google Colab) requires an explicit Base URL
	client.ActingAs(&editor).PostJSON("/api/v1/ai-providers", map[string]any{
		"provider":     "openai_compatible",
		"display_name": "Google Colab",
		"model_name":   "qwen2.5:7b",
		"base_url":     "",
	}).AssertUnprocessable()

	client.ActingAs(&editor).PostJSON("/api/v1/ai-providers/models", map[string]any{
		"provider": "openai_compatible",
		"base_url": "",
	}).AssertUnprocessable()

	var sawNgrokHeaderOnModels bool
	var sawNgrokHeaderOnChat bool

	httpclienttest.New(client).
		Respond("demo-colab.trycloudflare.com/v1/models", httpclienttest.JSON(map[string]any{
			"data": []map[string]any{
				{"id": "qwen2.5:7b"},
				{"id": "llama3.1:8b"},
			},
		})).
		Respond("demo-colab.trycloudflare.com/v1/chat/completions", httpclienttest.JSON(map[string]any{
			"choices": []map[string]any{
				{"message": map[string]any{"content": `{"ok": true}`}},
			},
			"usage": map[string]any{"total_tokens": 12},
		})).
		Respond("demo-colab.ngrok-free.app/models", httpclienttest.Status(http.StatusNotFound)).
		Respond("demo-colab.ngrok-free.app/v1/models", httpclienttest.AnswerFunc(func(req *httpclienttest.Request) httpclienttest.Answer {
			if req.Header.Get("ngrok-skip-browser-warning") == "true" {
				sawNgrokHeaderOnModels = true
			}
			return httpclienttest.JSON(map[string]any{
				"data": []map[string]any{
					{"id": "gemma3:12b"},
				},
			})
		})).
		Respond("demo-colab.ngrok-free.app/chat/completions", httpclienttest.Status(http.StatusNotFound)).
		Respond("demo-colab.ngrok-free.app/v1/chat/completions", httpclienttest.AnswerFunc(func(req *httpclienttest.Request) httpclienttest.Answer {
			if req.Header.Get("ngrok-skip-browser-warning") == "true" {
				sawNgrokHeaderOnChat = true
			}
			return httpclienttest.JSON(map[string]any{
				"choices": []map[string]any{
					{"message": map[string]any{"content": `{"ok": true}`}},
				},
				"usage": map[string]any{"total_tokens": 15},
			})
		}))

	// 1. Cloudflare quick tunnel with /v1 and no API key
	client.ActingAs(&editor).PostJSON("/api/v1/ai-providers/models", map[string]any{
		"provider": "openai_compatible",
		"base_url": "https://demo-colab.trycloudflare.com/v1",
	}).AssertOK().AssertJSONPath("models.0", "qwen2.5:7b")

	cfProvID := client.ActingAs(&editor).PostJSON("/api/v1/ai-providers", map[string]any{
		"provider":     "openai_compatible",
		"display_name": "Google Colab",
		"model_name":   "qwen2.5:7b",
		"base_url":     "https://demo-colab.trycloudflare.com/v1",
		"is_default":   true,
	}).AssertCreated().JSON[struct {
		Provider models.PublicAIProvider `json:"provider"`
	}]().Provider.ID.String()

	client.ActingAs(&editor).PostJSON("/api/v1/ai-providers/"+cfProvID+"/test", nil).
		AssertOK().
		AssertJSONPath("result.ok", true)

	// 2. Ngrok tunnel without /v1 sends ngrok-skip-browser-warning and falls back to /v1/*
	client.ActingAs(&editor).PostJSON("/api/v1/ai-providers/models", map[string]any{
		"provider": "openai_compatible",
		"base_url": "https://demo-colab.ngrok-free.app",
	}).AssertOK().AssertJSONPath("models.0", "gemma3:12b")

	ngrokProvID := client.ActingAs(&editor).PostJSON("/api/v1/ai-providers", map[string]any{
		"provider":     "openai_compatible",
		"display_name": "Colab Ngrok",
		"model_name":   "gemma3:12b",
		"base_url":     "https://demo-colab.ngrok-free.app",
		"is_default":   false,
	}).AssertCreated().JSON[struct {
		Provider models.PublicAIProvider `json:"provider"`
	}]().Provider.ID.String()

	client.ActingAs(&editor).PostJSON("/api/v1/ai-providers/"+ngrokProvID+"/test", nil).
		AssertOK().
		AssertJSONPath("result.ok", true)

	if !sawNgrokHeaderOnModels || !sawNgrokHeaderOnChat {
		t.Fatalf("expected ngrok-skip-browser-warning header on models (%v) and chat (%v)", sawNgrokHeaderOnModels, sawNgrokHeaderOnChat)
	}
}
