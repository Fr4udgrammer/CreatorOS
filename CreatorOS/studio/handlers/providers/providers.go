package providers

import (
	"context"
	"errors"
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

	"app/ai"
	"app/models"
	"app/services"
	"app/support/audit"
	"app/support/security"
	"app/support/ssrf"
)

type StoreProvider struct {
	Provider    models.ProviderKind `json:"provider"`
	DisplayName string              `json:"display_name"`
	ModelName   string              `json:"model_name"`
	APIKey      string              `json:"api_key"`
	BaseURL     string              `json:"base_url"`
	IsDefault   bool                `json:"is_default"`
}

func (f *StoreProvider) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Provider, rule.Required, rule.In(
			models.ProviderOpenAI,
			models.ProviderGemini,
			models.ProviderAnthropic,
			models.ProviderOllama,
			models.ProviderOpenAICompatible,
		)),
		rule.Field(&f.DisplayName, rule.Required, rule.Min(2), rule.Max(100)),
		rule.Field(&f.ModelName, rule.Required, rule.Min(1), rule.Max(160)),
		rule.Field(&f.APIKey, rule.Max(500)),
		rule.Field(&f.BaseURL, rule.Max(500), rule.Func(validateBaseURLRule)),
	)
}

type UpdateProvider struct {
	Provider    validation.Sometimes[models.ProviderKind] `json:"provider"`
	DisplayName validation.Sometimes[string]              `json:"display_name"`
	ModelName   validation.Sometimes[string]              `json:"model_name"`
	APIKey      validation.Sometimes[*string]             `json:"api_key"`
	BaseURL     validation.Sometimes[*string]             `json:"base_url"`
	IsDefault   validation.Sometimes[bool]                `json:"is_default"`
	IsActive    validation.Sometimes[bool]                `json:"is_active"`
}

func (f *UpdateProvider) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Provider, rule.In(
			models.ProviderOpenAI,
			models.ProviderGemini,
			models.ProviderAnthropic,
			models.ProviderOllama,
			models.ProviderOpenAICompatible,
		)),
		rule.Field(&f.DisplayName, rule.Required, rule.Min(2), rule.Max(100)),
		rule.Field(&f.ModelName, rule.Required, rule.Min(1), rule.Max(160)),
		rule.Field(&f.APIKey, rule.Max(500)),
		rule.Field(&f.BaseURL, rule.Max(500), rule.Func(validateBaseURLRule)),
	)
}

type DiscoverModelsInput struct {
	Provider   models.ProviderKind `json:"provider"`
	BaseURL    string              `json:"base_url"`
	APIKey     string              `json:"api_key"`
	ProviderID *string             `json:"provider_id"`
}

func (f *DiscoverModelsInput) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Provider, rule.Required, rule.In(
			models.ProviderOpenAI,
			models.ProviderGemini,
			models.ProviderAnthropic,
			models.ProviderOllama,
			models.ProviderOpenAICompatible,
		)),
		rule.Field(&f.BaseURL, rule.Max(500), rule.Func(validateBaseURLRule)),
		rule.Field(&f.APIKey, rule.Max(500)),
	)
}

func validateBaseURLRule(_ context.Context, field validation.Field) error {
	val := strings.TrimSpace(field.String())
	if val == "" {
		return nil
	}
	if _, err := ssrf.ValidateProviderBaseURL(val); err != nil {
		return field.Fail(err.Error())
	}
	return nil
}

func Page(r *web.Request) *web.Response {
	user := models.CurrentUser(r)
	data, err := listProvidersPayload(r, user.TenantID)
	if err != nil {
		return web.Fail(err)
	}
	return inertia.Render("Providers/Index", inertia.Props(data))
}

func Index(r *web.Request) *web.Response {
	user := models.CurrentUser(r)
	data, err := listProvidersPayload(r, user.TenantID)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(data)
}

func Store(r *web.Request) *web.Response {
	if _, err := createProvider(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "AI provider saved.")
	return web.Back()
}

func StoreAPI(r *web.Request) *web.Response {
	prov, err := createProvider(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.Created(map[string]any{"provider": prov})
}

func Update(r *web.Request) *web.Response {
	if _, err := updateProvider(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "AI provider updated.")
	return web.Back()
}

func UpdateAPI(r *web.Request) *web.Response {
	prov, err := updateProvider(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"provider": prov})
}

func Destroy(r *web.Request) *web.Response {
	if _, err := deleteProvider(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "AI provider deleted.")
	return web.Back()
}

func DestroyAPI(r *web.Request) *web.Response {
	id, err := deleteProvider(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"deleted": true, "id": id.String()})
}

func DiscoverModels(r *web.Request) *web.Response {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return web.Fail(err)
	}
	form, err := r.Validate[DiscoverModelsInput]()
	if err != nil {
		return web.Fail(err)
	}

	meta := models.ProviderCatalog[form.Provider]
	rawKey := strings.TrimSpace(form.APIKey)
	baseURL, err := ssrf.ValidateProviderBaseURL(form.BaseURL)
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusUnprocessableEntity, Message: err.Error()})
	}
	if baseURL == "" {
		baseURL = meta.DefaultBaseURL
	}

	user := models.CurrentUser(r)
	if form.ProviderID != nil && strings.TrimSpace(*form.ProviderID) != "" && (rawKey == "" || strings.TrimSpace(form.BaseURL) == "") {
		pid, parseErr := uuid.Parse(strings.TrimSpace(*form.ProviderID))
		if parseErr != nil {
			return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "AI provider configuration not found"})
		}
		row, findErr := model.Query[models.AIProviderConfig]().
			WhereEq("id", pid).
			WhereEq("tenant_id", user.TenantID).
			First(r)
		if findErr != nil {
			if db.IsNotFound(findErr) {
				return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "AI provider configuration not found"})
			}
			return web.Fail(findErr)
		}
		if rawKey == "" && row.EncryptedAPIKey != "" {
			rawKey, _ = crypt.DecryptString(r, row.EncryptedAPIKey)
		}
		if strings.TrimSpace(form.BaseURL) == "" {
			if row.BaseURL != "" {
				baseURL = row.BaseURL
			} else {
				baseURL = meta.DefaultBaseURL
			}
		}
	}

	if meta.RequiresAPIKey && rawKey == "" {
		return web.Fail(&web.Error{
			Status:  http.StatusUnprocessableEntity,
			Message: "Enter your " + meta.Label + " API key first to load live models",
		})
	}
	if form.Provider == models.ProviderOpenAICompatible && baseURL == "" {
		return web.Fail(&web.Error{
			Status:  http.StatusUnprocessableEntity,
			Message: "Enter a Base URL first to load models",
		})
	}

	modelsList, err := ai.DiscoverModels(r, form.Provider, baseURL, rawKey)
	if err != nil {
		var perm *ai.PermanentError
		if errors.As(err, &perm) {
			return web.Fail(&web.Error{Status: http.StatusUnprocessableEntity, Message: perm.Error()})
		}
		return web.Fail(&web.Error{Status: http.StatusBadGateway, Message: err.Error()})
	}

	return web.JSON(map[string]any{
		"models":           modelsList,
		"suggested_models": meta.SuggestedModels,
	})
}

func Test(r *web.Request) *web.Response {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return web.Fail(err)
	}
	pid, err := uuid.Parse(r.PathValue("provider"))
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "AI provider configuration not found"})
	}
	user := models.CurrentUser(r)
	row, err := model.Query[models.AIProviderConfig]().
		WhereEq("id", pid).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return web.Fail(&web.Error{Status: http.StatusNotFound, Message: "AI provider configuration not found"})
		}
		return web.Fail(err)
	}

	apiKey := ""
	if row.EncryptedAPIKey != "" {
		apiKey, err = crypt.DecryptString(r, row.EncryptedAPIKey)
		if err != nil {
			return web.Fail(&web.Error{Status: http.StatusInternalServerError, Message: "Could not decrypt stored API key"})
		}
	}

	cfgID := row.ID
	result, err := ai.TestConnection(r, ai.ResolvedProvider{
		ConfigID:    &cfgID,
		Provider:    row.Provider,
		DisplayName: row.DisplayName,
		ModelName:   row.ModelName,
		BaseURL:     row.BaseURL,
		APIKey:      apiKey,
	})
	if err != nil {
		return web.Fail(&web.Error{Status: http.StatusBadGateway, Message: err.Error()})
	}
	return web.JSON(map[string]any{"result": result})
}

func listProvidersPayload(r *web.Request, tenantID uuid.UUID) (map[string]any, error) {
	rows, err := model.Query[models.AIProviderConfig]().
		WhereEq("tenant_id", tenantID).
		OrderByDesc("is_default").
		Latest("created_at").
		Get(r)
	if err != nil {
		return nil, err
	}
	public := make([]models.PublicAIProvider, 0, len(rows))
	for _, row := range rows {
		public = append(public, row.Public())
	}
	svc := services.From(r)
	var envModel *string
	if svc.Settings.OpenAIAPIKey != "" {
		m := svc.Settings.OpenAIModel
		envModel = &m
	}
	return map[string]any{
		"providers":               public,
		"env_fallback_configured": svc.Settings.OpenAIAPIKey != "",
		"env_fallback_model":      envModel,
		"catalog":                 models.ProviderCatalog,
	}, nil
}

func createProvider(r *web.Request) (models.PublicAIProvider, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.PublicAIProvider{}, err
	}
	form, err := r.Validate[StoreProvider]()
	if err != nil {
		return models.PublicAIProvider{}, err
	}

	meta := models.ProviderCatalog[form.Provider]
	rawKey := strings.TrimSpace(form.APIKey)
	if meta.RequiresAPIKey && rawKey == "" {
		return models.PublicAIProvider{}, &web.Error{
			Status:  http.StatusUnprocessableEntity,
			Message: meta.Label + " requires an API key",
		}
	}

	baseURL, err := ssrf.ValidateProviderBaseURL(form.BaseURL)
	if err != nil {
		return models.PublicAIProvider{}, &web.Error{Status: http.StatusUnprocessableEntity, Message: err.Error()}
	}
	if baseURL == "" {
		baseURL = meta.DefaultBaseURL
	}
	if form.Provider == models.ProviderOpenAICompatible && baseURL == "" {
		return models.PublicAIProvider{}, &web.Error{
			Status:  http.StatusUnprocessableEntity,
			Message: "OpenAI-compatible providers require a Base URL",
		}
	}

	encrypted := ""
	hint := "Local / no key"
	if rawKey != "" {
		encrypted, err = crypt.EncryptString(r, rawKey)
		if err != nil {
			return models.PublicAIProvider{}, err
		}
		hint = security.MaskAPIKey(rawKey)
	}

	user := models.CurrentUser(r)
	act := audit.ActorFromContext(r, user)
	var createdBy *uuid.UUID
	if act.Type == "user" {
		uid := user.ID
		createdBy = &uid
	}

	var cfg models.AIProviderConfig
	err = db.Transaction(r, func(txCtx context.Context) error {
		if form.IsDefault {
			if _, err := model.Query[models.AIProviderConfig]().
				WhereEq("tenant_id", user.TenantID).
				WhereEq("is_default", true).
				Update(txCtx, db.Values{"is_default": false}); err != nil {
				return err
			}
		}

		now := date.Now(txCtx)
		cfg = models.AIProviderConfig{
			ID:              uuid.NewV7(),
			TenantID:        user.TenantID,
			CreatedByUserID: createdBy,
			Provider:        form.Provider,
			DisplayName:     strings.TrimSpace(form.DisplayName),
			ModelName:       strings.TrimSpace(form.ModelName),
			BaseURL:         baseURL,
			EncryptedAPIKey: encrypted,
			KeyHint:         hint,
			IsDefault:       form.IsDefault,
			IsActive:        true,
			CreatedAt:       now,
			UpdatedAt:       now,
		}
		if err := model.Create(txCtx, &cfg); err != nil {
			return err
		}

		entType := "ai_provider_config"
		entID := cfg.ID.String()
		_ = audit.Record(txCtx, audit.Entry{
			TenantID:   user.TenantID,
			ActorType:  act.Type,
			ActorID:    &act.ID,
			ActorLabel: act.Label,
			Action:     "ai_provider.created",
			EntityType: &entType,
			EntityID:   &entID,
			Metadata:   map[string]any{"provider": cfg.Provider, "model_name": cfg.ModelName},
			IPAddress:  audit.PtrString(r.IP()),
			RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
		})
		return nil
	})
	if err != nil {
		return models.PublicAIProvider{}, err
	}
	return cfg.Public(), nil
}

func updateProvider(r *web.Request) (models.PublicAIProvider, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.PublicAIProvider{}, err
	}
	pid, err := uuid.Parse(r.PathValue("provider"))
	if err != nil {
		return models.PublicAIProvider{}, &web.Error{Status: http.StatusNotFound, Message: "AI provider configuration not found"}
	}
	form, err := r.Validate[UpdateProvider]()
	if err != nil {
		return models.PublicAIProvider{}, err
	}

	user := models.CurrentUser(r)
	var updated models.AIProviderConfig
	err = db.Transaction(r, func(txCtx context.Context) error {
		current, err := model.Query[models.AIProviderConfig]().
			WhereEq("id", pid).
			WhereEq("tenant_id", user.TenantID).
			First(txCtx)
		if err != nil {
			if db.IsNotFound(err) {
				return &web.Error{Status: http.StatusNotFound, Message: "AI provider configuration not found"}
			}
			return err
		}

		nextActive := current.IsActive
		if form.IsActive.Present {
			nextActive = form.IsActive.Value
		}
		nextDefault := current.IsDefault
		if form.IsDefault.Present {
			nextDefault = form.IsDefault.Value
		}
		if !nextActive {
			nextDefault = false
		}

		if nextDefault {
			if _, err := model.Query[models.AIProviderConfig]().
				WhereEq("tenant_id", user.TenantID).
				WhereNe("id", pid).
				WhereEq("is_default", true).
				Update(txCtx, db.Values{"is_default": false}); err != nil {
				return err
			}
		}

		values := db.Values{
			"is_default": nextDefault,
			"is_active":  nextActive,
			"updated_at": date.Now(txCtx),
		}
		nextProvider := current.Provider
		if form.Provider.Present {
			nextProvider = form.Provider.Value
			values["provider"] = nextProvider
		}
		if form.DisplayName.Present {
			values["display_name"] = strings.TrimSpace(form.DisplayName.Value)
		}
		if form.ModelName.Present {
			values["model_name"] = strings.TrimSpace(form.ModelName.Value)
		}
		nextBaseURL := current.BaseURL
		if form.BaseURL.Present {
			rawBase := ""
			if form.BaseURL.Value != nil {
				rawBase = *form.BaseURL.Value
			}
			cleanBase, bErr := ssrf.ValidateProviderBaseURL(rawBase)
			if bErr != nil {
				return &web.Error{Status: http.StatusUnprocessableEntity, Message: bErr.Error()}
			}
			nextBaseURL = cleanBase
			values["base_url"] = cleanBase
		}
		if nextProvider == models.ProviderOpenAICompatible && strings.TrimSpace(nextBaseURL) == "" {
			return &web.Error{Status: http.StatusUnprocessableEntity, Message: "Base URL is required for OpenAI-compatible providers."}
		}
		if form.APIKey.Present && form.APIKey.Value != nil && strings.TrimSpace(*form.APIKey.Value) != "" {
			rawKey := strings.TrimSpace(*form.APIKey.Value)
			enc, encErr := crypt.EncryptString(txCtx, rawKey)
			if encErr != nil {
				return encErr
			}
			values["encrypted_api_key"] = enc
			values["key_hint"] = security.MaskAPIKey(rawKey)
		}

		if err := model.Update(txCtx, &current, values); err != nil {
			return err
		}
		updated, err = model.Query[models.AIProviderConfig]().WhereEq("id", pid).WhereEq("tenant_id", user.TenantID).First(txCtx)
		if err != nil {
			return err
		}

		act := audit.ActorFromContext(r, user)
		entType := "ai_provider_config"
		entID := pid.String()
		_ = audit.Record(txCtx, audit.Entry{
			TenantID:   user.TenantID,
			ActorType:  act.Type,
			ActorID:    &act.ID,
			ActorLabel: act.Label,
			Action:     "ai_provider.updated",
			EntityType: &entType,
			EntityID:   &entID,
			Metadata:   map[string]any{"provider": updated.Provider, "is_default": updated.IsDefault},
			IPAddress:  audit.PtrString(r.IP()),
			RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
		})
		return nil
	})
	if err != nil {
		return models.PublicAIProvider{}, err
	}
	return updated.Public(), nil
}

func deleteProvider(r *web.Request) (uuid.UUID, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return uuid.Nil(), err
	}
	pid, err := uuid.Parse(r.PathValue("provider"))
	if err != nil {
		return uuid.Nil(), &web.Error{Status: http.StatusNotFound, Message: "AI provider configuration not found"}
	}
	user := models.CurrentUser(r)
	row, err := model.Query[models.AIProviderConfig]().
		WhereEq("id", pid).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return uuid.Nil(), &web.Error{Status: http.StatusNotFound, Message: "AI provider configuration not found"}
		}
		return uuid.Nil(), err
	}
	if err := model.Delete(r, &row); err != nil {
		return uuid.Nil(), err
	}

	act := audit.ActorFromContext(r, user)
	entType := "ai_provider_config"
	entID := pid.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "ai_provider.deleted",
		EntityType: &entType,
		EntityID:   &entID,
		Metadata:   map[string]any{"provider": row.Provider, "display_name": row.DisplayName},
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return pid, nil
}
