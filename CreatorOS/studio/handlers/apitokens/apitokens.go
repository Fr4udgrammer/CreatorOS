package apitokens

import (
	"crypto/hmac"
	"net/http"
	"strings"

	"go.laravel.com/auth"
	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
	"app/services"
	"app/support/security"
)

func User(r *web.Request) (*models.User, error) {
	rawKey := strings.TrimSpace(r.Header.Get("X-API-Key"))
	if rawKey == "" {
		rawKey = strings.TrimSpace(r.BearerToken())
	}
	if rawKey == "" || !strings.Contains(rawKey, ".") {
		return nil, nil
	}

	svc := services.From(r)
	candidateHash := security.HashAPIKey(rawKey, svc.Settings.APIKeyPepper)

	key, err := model.Query[models.APIKey]().
		WhereEq("key_hash", candidateHash).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return nil, nil
		}
		return nil, err
	}

	if !hmac.Equal([]byte(key.KeyHash), []byte(candidateHash)) {
		return nil, nil
	}
	if key.RevokedAt != nil {
		return nil, &web.Error{Status: http.StatusUnauthorized, Message: "API key has been revoked"}
	}
	now := date.Now(r)
	if key.ExpiresAt != nil && !key.ExpiresAt.After(now) {
		return nil, &web.Error{Status: http.StatusUnauthorized, Message: "API key has expired"}
	}

	if key.LastUsedAt == nil || key.LastUsedAt.Before(now.Add(-timeOneMinute)) {
		_, _ = db.Exec(r, "UPDATE api_keys SET last_used_at = ? WHERE id = ?", now, key.ID)
	}

	return &models.User{
		ID:       key.ID,
		TenantID: key.TenantID,
		Email:    "key:" + key.Name,
		FullName: key.Name,
		Role:     key.Role,
		IsActive: true,
	}, nil
}

const timeOneMinute = 60_000_000_000

var _ = auth.Via[models.User]
