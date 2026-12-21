package feature

import (
	"strings"
	"testing"

	"go.laravel.com/httpclienttest"
	"go.laravel.com/model"

	"app/database/factories"
	"app/models"
	"app/tests"
)

func TestWebStudioInertiaPagesAndSSEStream(t *testing.T) {
	client := tests.New(t)
	editor := client.Create(factories.User)

	// Guest browsing to / redirects cleanly to /login
	client.Get("/").AssertRedirect("/login")

	// Login page renders Inertia Auth/Login
	loginRes := client.Get("/login").AssertOK()
	if !strings.Contains(loginRes.Body, "Auth/Login") {
		t.Fatalf("expected Auth/Login component, got: %s", loginRes.Body)
	}

	// Authenticated Inertia routes render expected pages
	authed := client.ActingAs(&editor)
	for _, tc := range []struct {
		path      string
		component string
	}{
		{"/", "Studio/Index"},
		{"/channels", "Channels/Index"},
		{"/providers", "Providers/Index"},
		{"/ops", "Ops/Index"},
		{"/account", "Account/Edit"},
	} {
		res := authed.Get(tc.path).AssertOK()
		if !strings.Contains(res.Body, tc.component) {
			t.Fatalf("GET %s expected component %s, got: %s", tc.path, tc.component, res.Body)
		}
	}

	// Create a channel via web POST and generate topics via web POST
	client.ActingAs(&editor).
		WithHeader("X-Inertia", "true").
		WithHeader("Referer", "/channels").
		PostJSON("/channels", map[string]any{
			"name":     "Web Studio Channel",
			"niche":    "Systems",
			"language": "en",
		}).AssertRedirect("/channels")

	ch, err := model.Query[models.Channel]().WhereEq("tenant_id", editor.TenantID).First(client.Context())
	if err != nil {
		t.Fatalf("expected created channel: %v", err)
	}

	httpclienttest.New(client).
		Respond("api.openai.com/v1/responses", httpclienttest.JSON(map[string]any{
			"output": []map[string]any{{
				"type": "message",
				"content": []map[string]any{{
					"type": "output_text",
					"text": `{"topics":[{"title":"Laravel Go Queue Deep Dive","angle":"Postgres queues without Redis","audience_promise":"Ship durable jobs.","rationale":"Timely.","priority_score":8.1}]}`,
				}},
			}},
			"usage": map[string]any{"input_tokens": 10, "output_tokens": 10, "total_tokens": 20},
		}))
	client.ActingAs(&editor).
		WithHeader("X-Inertia", "true").
		WithHeader("Referer", "/").
		PostJSON("/topics/generate", map[string]any{
			"channel_id": ch.ID.String(),
			"niche":      "Backend engineering",
			"count":      1,
		}).AssertRedirect("/")

	job, err := model.Query[models.CreatorJob]().
		WhereEq("tenant_id", editor.TenantID).
		Latest("created_at").
		First(client.Context())
	if err != nil {
		t.Fatalf("expected creator job: %v", err)
	}
	if job.Status != models.JobSucceeded {
		t.Fatalf("expected job succeeded, got %s (%v)", job.Status, job.ErrorMessage)
	}

	// Verify SSE job stream endpoint returns event: job payload and terminates cleanly for succeeded job
	sse := client.ActingAs(&editor).Get("/jobs/" + job.ID.String() + "/stream").AssertOK()
	if !strings.Contains(sse.Body, "event: job") || !strings.Contains(sse.Body, `"status":"succeeded"`) {
		t.Fatalf("unexpected SSE body: %s", sse.Body)
	}
}
