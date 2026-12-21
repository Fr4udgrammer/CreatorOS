package admin

import (
	"net/http"
	"strings"
	"time"
	"uuid"

	"go.laravel.com/auth"
	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/hash"
	"go.laravel.com/inertia"
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
	"app/services"
	"app/support/audit"
	"app/support/security"
)

type StoreUser struct {
	Email    string      `json:"email" transform:"lowercase"`
	FullName string      `json:"full_name"`
	Password string      `json:"password"`
	Role     models.Role `json:"role"`
}

func (f *StoreUser) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Email, rule.Required, rule.Email, rule.Max(254)),
		rule.Field(&f.FullName, rule.Max(150)),
		rule.Field(&f.Password, rule.Required, rule.Min(10), hash.Password),
		rule.Field(&f.Role, rule.Required, rule.In(models.RoleAdmin, models.RoleEditor, models.RoleReviewer)),
	)
}

type UpdateUser struct {
	FullName validation.Sometimes[string]      `json:"full_name"`
	Role     validation.Sometimes[models.Role] `json:"role"`
	IsActive validation.Sometimes[bool]        `json:"is_active"`
}

func (f *UpdateUser) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.FullName, rule.Max(150)),
		rule.Field(&f.Role, rule.In(models.RoleAdmin, models.RoleEditor, models.RoleReviewer)),
	)
}

type StoreAPIKey struct {
	Name      string      `json:"name"`
	Role      models.Role `json:"role"`
	ExpiresAt *time.Time  `json:"expires_at"`
}

func (f *StoreAPIKey) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Min(2), rule.Max(100)),
		rule.Field(&f.Role, rule.Required, rule.In(models.RoleAdmin, models.RoleEditor, models.RoleReviewer)),
	)
}

type ChangePasswordInput struct {
	CurrentPassword string `json:"current_password"`
	Password        string `json:"password"`
}

func (f *ChangePasswordInput) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.CurrentPassword, rule.Required, auth.CurrentPassword),
		rule.Field(&f.Password, rule.Required, rule.Min(10), hash.Password),
	)
}

func ListUsers(r *web.Request) *web.Response {
	if err := auth.Authorize(r, models.RequireAdmin()); err != nil {
		return web.Fail(err)
	}
	user := models.CurrentUser(r)
	rows, err := model.Query[models.User]().
		WhereEq("tenant_id", user.TenantID).
		Oldest("created_at").
		Get(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"users": rows})
}

func StoreUserWeb(r *web.Request) *web.Response {
	if _, err := createUser(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Team user created.")
	return web.Back()
}

func StoreUserAPI(r *web.Request) *web.Response {
	created, err := createUser(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.Created(map[string]any{"user": created})
}

func UpdateUserWeb(r *web.Request) *web.Response {
	if _, err := updateUser(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "User updated.")
	return web.Back()
}

func UpdateUserAPI(r *web.Request) *web.Response {
	updated, err := updateUser(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"user": updated})
}

func ListAPIKeys(r *web.Request) *web.Response {
	if err := auth.Authorize(r, models.RequireAdmin()); err != nil {
		return web.Fail(err)
	}
	user := models.CurrentUser(r)
	rows, err := model.Query[models.APIKey]().
		WhereEq("tenant_id", user.TenantID).
		Latest("created_at").
		Get(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"api_keys": rows})
}

func StoreAPIKeyWeb(r *web.Request) *web.Response {
	_, rawKey, err := createAPIKey(r)
	if err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "created_api_key", rawKey)
	inertia.Flash(r, "status", "API key created. Copy it now—it will not be shown again.")
	return web.Back()
}

func StoreAPIKeyAPI(r *web.Request) *web.Response {
	row, rawKey, err := createAPIKey(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.Created(map[string]any{"api_key": row, "raw_key": rawKey})
}

func RevokeAPIKeyWeb(r *web.Request) *web.Response {
	if _, err := revokeAPIKey(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "API key revoked.")
	return web.Back()
}

func RevokeAPIKeyAPI(r *web.Request) *web.Response {
	row, err := revokeAPIKey(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"revoked": true, "api_key": row})
}

func AccountEdit(r *web.Request) *web.Response {
	return inertia.Render("Account/Edit", inertia.Props{})
}

func UpdatePassword(r *web.Request) *web.Response {
	form, err := r.Validate[ChangePasswordInput]()
	if err != nil {
		return web.Fail(err)
	}
	if err := auth.UpdatePassword(r, form.Password); err != nil {
		return web.Fail(err)
	}

	user := models.CurrentUser(r)
	uid := user.ID.String()
	entType := "user"
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  "user",
		ActorID:    &uid,
		ActorLabel: user.Email,
		Action:     "auth.password_changed",
		EntityType: &entType,
		EntityID:   &uid,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})

	inertia.Flash(r, "status", "Password updated.")
	return web.Back()
}

func Me(r *web.Request) *web.Response {
	user := models.CurrentUser(r)
	act := audit.ActorFromContext(r, user)
	var email *string
	if act.Type == "user" {
		email = &user.Email
	}
	return web.JSON(map[string]any{
		"principal": map[string]any{
			"actor_type": act.Type,
			"actor_id":   act.ID,
			"tenant_id":  user.TenantID.String(),
			"role":       user.Role,
			"label":      act.Label,
			"email":      email,
		},
	})
}

func createUser(r *web.Request) (models.User, error) {
	if err := auth.Authorize(r, models.RequireAdmin()); err != nil {
		return models.User{}, err
	}
	form, err := r.Validate[StoreUser]()
	if err != nil {
		return models.User{}, err
	}

	user := models.CurrentUser(r)
	existing, err := model.Query[models.User]().
		WhereEq("tenant_id", user.TenantID).
		WhereRaw("lower(email) = ?", form.Email).
		First(r)
	if err != nil && !db.IsNotFound(err) {
		return models.User{}, err
	}
	if existing.ID != uuid.Nil() {
		return models.User{}, &web.Error{Status: http.StatusConflict, Message: "A user with this email already exists"}
	}

	pwHash, err := hash.Make(r, form.Password)
	if err != nil {
		return models.User{}, err
	}

	now := date.Now(r)
	created := models.User{
		ID:        uuid.NewV7(),
		TenantID:  user.TenantID,
		Email:     form.Email,
		FullName:  strings.TrimSpace(form.FullName),
		Password:  pwHash,
		Role:      form.Role,
		IsActive:  true,
		CreatedAt: now,
		UpdatedAt: now,
	}
	if err := model.Create(r, &created); err != nil {
		return models.User{}, err
	}

	act := audit.ActorFromContext(r, user)
	entType := "user"
	entID := created.ID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "user.created",
		EntityType: &entType,
		EntityID:   &entID,
		Metadata:   map[string]any{"email": created.Email, "role": created.Role},
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return created, nil
}

func updateUser(r *web.Request) (models.User, error) {
	if err := auth.Authorize(r, models.RequireAdmin()); err != nil {
		return models.User{}, err
	}
	targetID, err := uuid.Parse(r.PathValue("user"))
	if err != nil {
		return models.User{}, &web.Error{Status: http.StatusNotFound, Message: "User not found"}
	}
	form, err := r.Validate[UpdateUser]()
	if err != nil {
		return models.User{}, err
	}

	user := models.CurrentUser(r)
	if targetID == user.ID && form.IsActive.Present && !form.IsActive.Value {
		return models.User{}, &web.Error{Status: http.StatusBadRequest, Message: "You cannot deactivate your own account"}
	}

	current, err := model.Query[models.User]().
		WhereEq("id", targetID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.User{}, &web.Error{Status: http.StatusNotFound, Message: "User not found"}
		}
		return models.User{}, err
	}

	values := db.Values{"updated_at": date.Now(r)}
	if form.FullName.Present {
		values["full_name"] = strings.TrimSpace(form.FullName.Value)
	}
	if form.Role.Present {
		values["role"] = form.Role.Value
	}
	if form.IsActive.Present {
		values["is_active"] = form.IsActive.Value
	}

	if err := model.Update(r, &current, values); err != nil {
		return models.User{}, err
	}
	if form.IsActive.Present && !form.IsActive.Value {
		_, _ = db.Exec(r, "DELETE FROM sessions WHERE user_id = ?", targetID.String())
	}

	updated, err := model.Query[models.User]().WhereEq("id", targetID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		return models.User{}, err
	}

	act := audit.ActorFromContext(r, user)
	entType := "user"
	entID := targetID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "user.updated",
		EntityType: &entType,
		EntityID:   &entID,
		Metadata:   map[string]any{"role": updated.Role, "is_active": updated.IsActive},
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return updated, nil
}

func createAPIKey(r *web.Request) (models.APIKey, string, error) {
	if err := auth.Authorize(r, models.RequireAdmin()); err != nil {
		return models.APIKey{}, "", err
	}
	form, err := r.Validate[StoreAPIKey]()
	if err != nil {
		return models.APIKey{}, "", err
	}

	svc := services.From(r)
	rawKey, prefix, keyHash, err := security.GenerateAPIKey(svc.Settings.APIKeyPepper)
	if err != nil {
		return models.APIKey{}, "", err
	}

	user := models.CurrentUser(r)
	act := audit.ActorFromContext(r, user)
	var createdBy *uuid.UUID
	if act.Type == "user" {
		uid := user.ID
		createdBy = &uid
	}

	row := models.APIKey{
		ID:              uuid.NewV7(),
		TenantID:        user.TenantID,
		CreatedByUserID: createdBy,
		Name:            strings.TrimSpace(form.Name),
		KeyPrefix:       prefix,
		KeyHash:         keyHash,
		Role:            form.Role,
		ExpiresAt:       form.ExpiresAt,
		CreatedAt:       date.Now(r),
	}
	if err := model.Create(r, &row); err != nil {
		return models.APIKey{}, "", err
	}

	entType := "api_key"
	entID := row.ID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "api_key.created",
		EntityType: &entType,
		EntityID:   &entID,
		Metadata:   map[string]any{"name": row.Name, "role": row.Role, "prefix": prefix},
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return row, rawKey, nil
}

func revokeAPIKey(r *web.Request) (models.APIKey, error) {
	if err := auth.Authorize(r, models.RequireAdmin()); err != nil {
		return models.APIKey{}, err
	}
	keyID, err := uuid.Parse(r.PathValue("key"))
	if err != nil {
		return models.APIKey{}, &web.Error{Status: http.StatusNotFound, Message: "Active API key not found"}
	}
	user := models.CurrentUser(r)
	row, err := model.Query[models.APIKey]().
		WhereEq("id", keyID).
		WhereEq("tenant_id", user.TenantID).
		WhereNull("revoked_at").
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.APIKey{}, &web.Error{Status: http.StatusNotFound, Message: "Active API key not found"}
		}
		return models.APIKey{}, err
	}

	now := date.Now(r)
	if err := model.Update(r, &row, db.Values{"revoked_at": now}); err != nil {
		return models.APIKey{}, err
	}
	row.RevokedAt = &now

	act := audit.ActorFromContext(r, user)
	entType := "api_key"
	entID := keyID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "api_key.revoked",
		EntityType: &entType,
		EntityID:   &entID,
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return row, nil
}
