package feature_test

import (
	"net/url"
	"testing"

	"app/database/factories"
	"app/models"
	"app/tests"
)

func TestHealthAndUnauthenticatedRequestsRejected(t *testing.T) {
	client := tests.New(t)

	client.Get("/up").AssertOK()
	client.GetJSON("/health/live").AssertOK()
	client.GetJSON("/health/ready").AssertOK().AssertJSONPath("database", "ok")

	client.Get("/").AssertRedirect("/login")
	client.GetJSON("/api/v1/channels").AssertUnauthorized()
	client.GetJSON("/api/v1/topics?channel_id=" + factories.DefaultTenantID.String()).AssertUnauthorized()
}

func TestSecurityHeadersAndLoginSessionFlow(t *testing.T) {
	client := tests.New(t)
	user := client.Create(factories.User, func(u *models.User) {
		u.Email = "editor@studio.test"
	})

	client.Get("/health/live").
		AssertOK().
		AssertHeader("X-Content-Type-Options", "nosniff").
		AssertHeader("X-Frame-Options", "DENY")

	client.Post("/login", url.Values{
		"email":    {user.Email},
		"password": {"password"},
	}).AssertRedirect("/").AssertAuthenticatedAs(&user)

	client.Get("/").AssertOK().AssertInertia("Studio/Index")
	client.Get("/providers").AssertOK().AssertInertia("Providers/Index")
	client.Get("/channels").AssertOK().AssertInertia("Channels/Index")
	client.Get("/ops").AssertOK().AssertInertia("Ops/Index")

	client.Post("/logout", nil).AssertRedirect("/login").AssertGuest()
}

func TestRBACAndAPIKeyLifecycle(t *testing.T) {
	client := tests.New(t)
	admin := client.Create(factories.User.State(factories.Admin))
	reviewer := client.Create(factories.User.State(factories.Reviewer))

	// Reviewer cannot access admin endpoints or create channels
	client.ActingAs(&reviewer).GetJSON("/api/v1/admin/users").AssertForbidden()
	client.ActingAs(&reviewer).PostJSON("/api/v1/channels", map[string]any{
		"name":     "Blocked",
		"language": "en",
		"niche":    "Tech",
	}).AssertForbidden()

	// Admin creates an API key
	res := client.ActingAs(&admin).PostJSON("/api/v1/admin/api-keys", map[string]any{
		"name": "ci-n8n",
		"role": "editor",
	}).AssertCreated()

	body := res.JSON[struct {
		RawKey string `json:"raw_key"`
		APIKey struct {
			ID string `json:"id"`
		} `json:"api_key"`
	}]()
	if body.RawKey == "" || body.APIKey.ID == "" {
		t.Fatalf("expected raw_key and api_key.id in response: %s", res.Body)
	}

	// Authenticate statelessly with X-API-Key (using base unauthenticated client)
	client.WithHeader("X-API-Key", body.RawKey).GetJSON("/api/v1/auth/me").AssertOK()
	client.WithHeader("X-API-Key", body.RawKey).GetJSON("/api/v1/channels").AssertOK()
	client.WithHeader("X-API-Key", body.RawKey).GetJSON("/api/v1/admin/users").AssertForbidden()

	// Revoke key -> subsequent X-API-Key is rejected with 401
	client.ActingAs(&admin).DeleteJSON("/api/v1/admin/api-keys/" + body.APIKey.ID).AssertOK()
	client.WithHeader("X-API-Key", body.RawKey).GetJSON("/api/v1/channels").AssertUnauthorized()
}
