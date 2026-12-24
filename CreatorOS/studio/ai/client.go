package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"
	"uuid"

	"go.laravel.com/crypt"
	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/httpclient"
	"go.laravel.com/model"

	"app/models"
	"app/services"
)

type TransientError struct {
	Message string
}

func (e *TransientError) Error() string { return e.Message }

type ModelUnavailableError struct {
	Message string
}

func (e *ModelUnavailableError) Error() string { return e.Message }

type QuotaExceededError struct {
	Message    string
	RetryAfter time.Duration
	ZeroLimit  bool
}

func (e *QuotaExceededError) Error() string { return e.Message }

type PermanentError struct {
	Message string
}

func (e *PermanentError) Error() string { return e.Message }

type CancelledError struct {
	Message string
}

func (e *CancelledError) Error() string { return e.Message }

type ResolvedProvider struct {
	ConfigID    *uuid.UUID
	Provider    models.ProviderKind
	DisplayName string
	ModelName   string
	BaseURL     string
	APIKey      string
}

type TokenUsage struct {
	PromptTokens     *int
	CompletionTokens *int
	TotalTokens      *int
}

type AgentRequest struct {
	TenantID               uuid.UUID
	AgentName              string
	EntityType             string
	EntityID               uuid.UUID
	JobID                  *uuid.UUID
	ProviderConfigID       *uuid.UUID
	ModelName              string
	UseEnvironmentFallback bool
	Instructions           string
	Payload                any
	SchemaName             string
	WebSearch              bool
	Target                 any
}

type AgentOutcome struct {
	Citations []models.Citation
	Usage     TokenUsage
	ModelUsed string
}

type ProviderCandidate struct {
	ConfigID            string              `json:"config_id,omitempty"`
	Provider            models.ProviderKind `json:"provider"`
	ModelName           string              `json:"model_name"`
	EnvironmentFallback bool                `json:"environment_fallback,omitempty"`
}

type ProviderPlan struct {
	Automatic      bool                `json:"automatic"`
	NeedsWebSearch bool                `json:"needs_web_search"`
	Candidates     []ProviderCandidate `json:"candidates"`
}

func SelectProviderPlan(ctx context.Context, tenantID uuid.UUID, requestedID *uuid.UUID, needsWebSearch bool) (*ProviderPlan, error) {
	plan := &ProviderPlan{Automatic: requestedID == nil, NeedsWebSearch: needsWebSearch}
	query := model.Query[models.AIProviderConfig]().
		WhereEq("tenant_id", tenantID).
		WhereEq("is_active", true)
	if requestedID != nil {
		query = query.WhereEq("id", *requestedID)
	}
	configs, err := query.OrderByDesc("is_default").Latest("created_at").Get(ctx)
	if err != nil {
		return nil, err
	}
	if requestedID != nil && len(configs) == 0 {
		return nil, errors.New("Selected AI provider configuration was not found or is disabled")
	}

	hasAnyLimit := false
	for _, cfg := range configs {
		if (cfg.DailyRequestLimit != nil && *cfg.DailyRequestLimit > 0) ||
			(cfg.DailyTokenLimit != nil && *cfg.DailyTokenLimit > 0) {
			hasAnyLimit = true
			break
		}
	}
	var usageByProvider map[uuid.UUID]dailyProviderUsage
	if hasAnyLimit {
		usageByProvider, err = loadTodayProviderUsage(ctx, tenantID)
		if err != nil {
			return nil, err
		}
	}

	eligibleConfigs := make([]models.AIProviderConfig, 0, len(configs))
	skippedByLimit := false
	for _, cfg := range configs {
		u := usageByProvider[cfg.ID]
		if providerDailyLimitReached(cfg, u.RequestsToday, u.TokensToday) {
			if requestedID != nil {
				return nil, fmt.Errorf("AI provider %q has reached its daily usage limit. Raise the limit or switch providers in AI Keys.", cfg.DisplayName)
			}
			skippedByLimit = true
			continue
		}
		eligibleConfigs = append(eligibleConfigs, cfg)
	}
	configs = eligibleConfigs

	var primary []ProviderCandidate
	var alternate []ProviderCandidate
	for _, cfg := range configs {
		candidates, candidateErr := providerCandidates(ctx, cfg, needsWebSearch)
		if candidateErr != nil {
			if requestedID != nil {
				return nil, candidateErr
			}
			continue
		}
		if len(candidates) == 0 {
			continue
		}
		primary = append(primary, candidates[0])
		alternate = append(alternate, candidates[1:]...)
	}

	if requestedID == nil {
		if svc := services.From(ctx); svc != nil && svc.Settings.OpenAIAPIKey != "" &&
			(!needsWebSearch || models.SupportsWebSearch(models.ProviderOpenAI, svc.Settings.OpenAIModel)) {
			primary = append(primary, ProviderCandidate{
				Provider:            models.ProviderOpenAI,
				ModelName:           svc.Settings.OpenAIModel,
				EnvironmentFallback: true,
			})
		}
	}

	// If web research is requested and no native web-search provider (OpenAI/Gemini/Anthropic)
	// is available, allow active OpenAI-compatible (e.g., Groq/OpenRouter) or Ollama providers
	// to run research using CreatorOS server-side web search grounding.
	if needsWebSearch && len(primary) == 0 && len(alternate) == 0 {
		for _, cfg := range configs {
			if cfg.Provider != models.ProviderOpenAICompatible && cfg.Provider != models.ProviderOllama {
				continue
			}
			candidates, candidateErr := providerCandidates(ctx, cfg, false)
			if candidateErr != nil {
				if requestedID != nil {
					return nil, candidateErr
				}
				continue
			}
			if len(candidates) == 0 {
				continue
			}
			primary = append(primary, candidates[0])
			alternate = append(alternate, candidates[1:]...)
		}
	}

	plan.Candidates = append(primary, alternate...)
	if len(plan.Candidates) == 0 {
		if skippedByLimit {
			return nil, errors.New("All active AI providers have reached their daily usage limits. Raise a limit or enable another provider in AI Keys.")
		}
		if needsWebSearch {
			return nil, errors.New("No active AI provider is configured for web research. Add a provider in AI Keys (OpenAI, Gemini, Anthropic, Groq/OpenAI-compatible, or Ollama).")
		}
		return nil, errors.New("No active AI provider is configured. Add an API key or Ollama endpoint in AI Providers.")
	}
	return plan, nil
}

type dailyProviderUsage struct {
	ProviderConfigID uuid.UUID `db:"provider_config_id"`
	RequestsToday    int       `db:"requests_today"`
	TokensToday      int64     `db:"tokens_today"`
}

func loadTodayProviderUsage(ctx context.Context, tenantID uuid.UUID) (map[uuid.UUID]dailyProviderUsage, error) {
	dayStart := date.Now(ctx).UTC().Truncate(24 * time.Hour)
	rows, err := db.Select[dailyProviderUsage](ctx, `
SELECT provider_config_id,
       COUNT(*)::int AS requests_today,
       COALESCE(SUM(COALESCE(total_tokens, 0)), 0)::bigint AS tokens_today
FROM agent_runs
WHERE tenant_id = ?
  AND provider_config_id IS NOT NULL
  AND started_at >= CAST(? AS timestamptz)
GROUP BY provider_config_id
`, tenantID, dayStart)
	if err != nil {
		return nil, err
	}
	out := make(map[uuid.UUID]dailyProviderUsage, len(rows))
	for _, r := range rows {
		out[r.ProviderConfigID] = r
	}
	return out, nil
}

func providerDailyLimitReached(cfg models.AIProviderConfig, requestsToday int, tokensToday int64) bool {
	if cfg.DailyRequestLimit != nil && *cfg.DailyRequestLimit > 0 && requestsToday >= *cfg.DailyRequestLimit {
		return true
	}
	if cfg.DailyTokenLimit != nil && *cfg.DailyTokenLimit > 0 && tokensToday >= int64(*cfg.DailyTokenLimit) {
		return true
	}
	return false
}

func ProviderCandidateForAttempt(job models.CreatorJob) (ProviderCandidate, bool) {
	raw, ok := job.Payload.V["_provider_plan"]
	if !ok {
		return ProviderCandidate{}, false
	}
	encoded, err := json.Marshal(raw)
	if err != nil {
		return ProviderCandidate{}, false
	}
	var plan ProviderPlan
	if err := json.Unmarshal(encoded, &plan); err != nil || len(plan.Candidates) == 0 {
		return ProviderCandidate{}, false
	}
	index := job.Attempts - 1
	if index < 0 {
		index = 0
	}
	if index >= len(plan.Candidates) {
		index = len(plan.Candidates) - 1
	}
	return plan.Candidates[index], true
}

func HasAlternateProviderCandidate(job models.CreatorJob) bool {
	raw, ok := job.Payload.V["_provider_plan"]
	if !ok {
		return false
	}
	encoded, err := json.Marshal(raw)
	if err != nil {
		return false
	}
	var plan ProviderPlan
	if err := json.Unmarshal(encoded, &plan); err != nil {
		return false
	}
	return job.Attempts < len(plan.Candidates)
}

func SelectedModelName(job models.CreatorJob) string {
	if value, ok := job.Payload.V["_selected_model_name"].(string); ok {
		return value
	}
	return ""
}

func UsesEnvironmentFallback(job models.CreatorJob) bool {
	value, _ := job.Payload.V["_selected_environment_fallback"].(bool)
	return value
}

func providerCandidates(ctx context.Context, cfg models.AIProviderConfig, needsWebSearch bool) ([]ProviderCandidate, error) {
	configID := cfg.ID.String()
	makeCandidate := func(modelName string) ProviderCandidate {
		return ProviderCandidate{ConfigID: configID, Provider: cfg.Provider, ModelName: modelName}
	}
	providerMeta, providerKnown := models.ProviderCatalog[cfg.Provider]
	if !providerKnown || (needsWebSearch && !providerMeta.SupportsWebSearch) {
		return nil, nil
	}
	currentModelWorks := models.SupportsStructuredOutput(cfg.Provider, cfg.ModelName) &&
		(!needsWebSearch || models.SupportsWebSearch(cfg.Provider, cfg.ModelName))
	needsDiscovery := cfg.Provider == models.ProviderGemini ||
		(needsWebSearch && (cfg.Provider == models.ProviderOpenAI || cfg.Provider == models.ProviderAnthropic)) ||
		!currentModelWorks
	if !needsDiscovery && currentModelWorks {
		return []ProviderCandidate{makeCandidate(cfg.ModelName)}, nil
	}

	if needsWebSearch && !providerMeta.SupportsWebSearch {
		return nil, nil
	}
	candidates, err := liveModelCandidates(ctx, cfg, needsWebSearch)
	if err != nil {
		var transientErr *TransientError
		if errors.As(err, &transientErr) {
			if currentModelWorks {
				candidates = append(candidates, makeCandidate(cfg.ModelName))
			}
			for _, name := range providerMeta.SuggestedModels {
				if models.SupportsStructuredOutput(cfg.Provider, name) &&
					(!needsWebSearch || models.SupportsWebSearch(cfg.Provider, name)) &&
					!candidateModelExists(candidates, name) {
					candidates = append(candidates, makeCandidate(name))
					if len(candidates) == 5 {
						break
					}
				}
			}
			if len(candidates) > 0 {
				return candidates, nil
			}
		}
		if currentModelWorks {
			var permanentErr *PermanentError
			if !errors.As(err, &permanentErr) {
				return []ProviderCandidate{makeCandidate(cfg.ModelName)}, nil
			}
		}
		return nil, err
	}
	if len(candidates) == 0 && currentModelWorks {
		return []ProviderCandidate{makeCandidate(cfg.ModelName)}, nil
	}
	return candidates, nil
}

func candidateModelExists(candidates []ProviderCandidate, modelName string) bool {
	for _, candidate := range candidates {
		if strings.EqualFold(candidate.ModelName, modelName) {
			return true
		}
	}
	return false
}

func liveModelCandidates(ctx context.Context, cfg models.AIProviderConfig, needsWebSearch bool) ([]ProviderCandidate, error) {
	configID := cfg.ID.String()
	resolved, err := resolveStoredProvider(ctx, cfg)
	if err != nil {
		return nil, err
	}
	available, err := DiscoverModels(ctx, cfg.Provider, cfg.BaseURL, resolved.APIKey)
	if err != nil {
		return nil, err
	}
	availableSet := make(map[string]bool, len(available))
	for _, name := range available {
		availableSet[strings.ToLower(name)] = true
	}

	var modelNames []string
	modelIsEligible := func(name string) bool {
		return models.SupportsStructuredOutput(cfg.Provider, name) &&
			(!needsWebSearch || models.SupportsWebSearch(cfg.Provider, name))
	}
	if modelIsEligible(cfg.ModelName) && availableSet[strings.ToLower(cfg.ModelName)] {
		modelNames = append(modelNames, cfg.ModelName)
	}
	for _, preferred := range models.ProviderCatalog[cfg.Provider].SuggestedModels {
		if availableSet[strings.ToLower(preferred)] && modelIsEligible(preferred) {
			modelNames = appendUniqueModel(modelNames, preferred)
		}
	}

	remaining := make([]string, 0, len(available))
	for _, name := range available {
		if modelIsEligible(name) && !containsModel(modelNames, name) {
			remaining = append(remaining, name)
		}
	}
	sort.Slice(remaining, func(i, j int) bool {
		leftRank := modelRank(cfg.Provider, remaining[i])
		rightRank := modelRank(cfg.Provider, remaining[j])
		if leftRank == rightRank {
			return remaining[i] < remaining[j]
		}
		return leftRank < rightRank
	})
	modelNames = append(modelNames, remaining...)
	if len(modelNames) > 5 {
		modelNames = modelNames[:5]
	}

	candidates := make([]ProviderCandidate, 0, len(modelNames))
	for _, name := range modelNames {
		candidates = append(candidates, ProviderCandidate{ConfigID: configID, Provider: cfg.Provider, ModelName: name})
	}
	return candidates, nil
}

func resolveStoredProvider(ctx context.Context, cfg models.AIProviderConfig) (*ResolvedProvider, error) {
	apiKey := ""
	if cfg.EncryptedAPIKey != "" {
		var err error
		apiKey, err = crypt.DecryptString(ctx, cfg.EncryptedAPIKey)
		if err != nil {
			return nil, &PermanentError{Message: "Stored AI credential could not be decrypted; check APP_KEY configuration"}
		}
	}
	idCopy := cfg.ID
	return &ResolvedProvider{
		ConfigID:    &idCopy,
		Provider:    cfg.Provider,
		DisplayName: cfg.DisplayName,
		ModelName:   cfg.ModelName,
		BaseURL:     cfg.BaseURL,
		APIKey:      apiKey,
	}, nil
}

func appendUniqueModel(modelsList []string, candidate string) []string {
	for _, existing := range modelsList {
		if strings.EqualFold(existing, candidate) {
			return modelsList
		}
	}
	return append(modelsList, candidate)
}

func containsModel(modelsList []string, candidate string) bool {
	for _, existing := range modelsList {
		if strings.EqualFold(existing, candidate) {
			return true
		}
	}
	return false
}

func modelRank(provider models.ProviderKind, modelName string) int {
	name := strings.ToLower(modelName)
	if provider == models.ProviderAnthropic {
		switch {
		case strings.Contains(name, "haiku"):
			return 0
		case strings.Contains(name, "sonnet"):
			return 1
		case strings.Contains(name, "opus"):
			return 2
		default:
			return 3
		}
	}
	if provider == models.ProviderOpenAI {
		switch {
		case strings.Contains(name, "mini"):
			return 0
		case strings.HasPrefix(name, "gpt-"):
			return 1
		default:
			return 2
		}
	}
	switch {
	case strings.Contains(name, "flash"):
		return 0
	case strings.Contains(name, "pro"):
		return 1
	default:
		return 2
	}
}

func ResolveProviderConfig(ctx context.Context, tenantID uuid.UUID, requestedID *uuid.UUID) (*ResolvedProvider, error) {
	var cfg models.AIProviderConfig
	var err error

	if requestedID != nil {
		cfg, err = model.Query[models.AIProviderConfig]().
			WhereEq("id", *requestedID).
			WhereEq("tenant_id", tenantID).
			WhereEq("is_active", true).
			First(ctx)
		if err != nil {
			if db.IsNotFound(err) {
				return nil, nil
			}
			return nil, err
		}
	} else {
		cfg, err = model.Query[models.AIProviderConfig]().
			WhereEq("tenant_id", tenantID).
			WhereEq("is_active", true).
			OrderByDesc("is_default").
			Latest("created_at").
			First(ctx)
		if err != nil && !db.IsNotFound(err) {
			return nil, err
		}
	}

	if cfg.ID != uuid.Nil() {
		return resolveStoredProvider(ctx, cfg)
	}
	return ResolveEnvironmentFallback(ctx), nil
}

func ResolveEnvironmentFallback(ctx context.Context) *ResolvedProvider {
	svc := services.From(ctx)
	if svc != nil && svc.Settings.OpenAIAPIKey != "" {
		return &ResolvedProvider{
			ConfigID:    nil,
			Provider:    models.ProviderOpenAI,
			DisplayName: "OpenAI (.env default)",
			ModelName:   svc.Settings.OpenAIModel,
			BaseURL:     "",
			APIKey:      svc.Settings.OpenAIAPIKey,
		}
	}
	return nil
}

func TestConnection(ctx context.Context, resolved ResolvedProvider) (map[string]any, error) {
	started := time.Now()
	var ping PingResult
	_, usage, err := dispatchProvider(ctx, resolved, `Reply with JSON {"ok": true}.`, "Connectivity check.", "ping", false, &ping)
	if err != nil {
		return nil, err
	}
	latencyMS := int(time.Since(started).Milliseconds())
	return map[string]any{
		"ok":           ping.OK,
		"provider":     resolved.Provider,
		"model_name":   resolved.ModelName,
		"latency_ms":   latencyMS,
		"total_tokens": usage.TotalTokens,
	}, nil
}

func DiscoverModels(ctx context.Context, provider models.ProviderKind, baseURL, apiKey string) ([]string, error) {
	cleanKey := strings.TrimSpace(apiKey)
	cleanBase := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	timeout := 15 * time.Second
	if svc := services.From(ctx); svc != nil && svc.Settings.OpenAITimeout < timeout {
		timeout = svc.Settings.OpenAITimeout
	}

	client := httpclient.Timeout(timeout).AcceptJSON()

	switch provider {
	case models.ProviderOpenAI, models.ProviderOpenAICompatible:
		if provider == models.ProviderOpenAICompatible && cleanBase == "" {
			return nil, &PermanentError{Message: "OpenAI-compatible provider requires a Base URL"}
		}
		effectiveBase := cleanBase
		if effectiveBase == "" {
			effectiveBase = "https://api.openai.com/v1"
		}
		req := applyTunnelHeaders(client, effectiveBase)
		if cleanKey != "" {
			req = req.Token(cleanKey)
		}
		res, err := req.Get(ctx, effectiveBase+"/models")
		if err != nil {
			return nil, &TransientError{Message: fmt.Sprintf("Could not reach provider to list models: %v", err)}
		}
		if provider == models.ProviderOpenAICompatible && res.Status == http.StatusNotFound && !strings.HasSuffix(effectiveBase, "/v1") {
			res, err = req.Get(ctx, effectiveBase+"/v1/models")
			if err != nil {
				return nil, &TransientError{Message: fmt.Sprintf("Could not reach provider to list models: %v", err)}
			}
		}
		if err := checkHTTPStatus(res, "Provider"); err != nil {
			return nil, err
		}
		var payload struct {
			Data []struct {
				ID string `json:"id"`
			} `json:"data"`
		}
		if err := json.Unmarshal(res.Body, &payload); err != nil {
			return nil, &PermanentError{Message: "Provider returned invalid models JSON"}
		}
		names := make([]string, 0, len(payload.Data))
		for _, item := range payload.Data {
			names = append(names, item.ID)
		}
		return dedupeStrings(names), nil

	case models.ProviderOllama:
		effectiveBase := strings.TrimSuffix(cleanBase, "/v1")
		if effectiveBase == "" {
			effectiveBase = "http://host.docker.internal:11434"
		}
		req := applyTunnelHeaders(client, effectiveBase)
		if cleanKey != "" {
			req = req.Token(cleanKey)
		}
		res, err := req.Get(ctx, effectiveBase+"/api/tags")
		if err != nil {
			return nil, &TransientError{Message: fmt.Sprintf("Could not reach Ollama to list models: %v", err)}
		}
		if res.Status == http.StatusNotFound {
			res, err = req.Get(ctx, effectiveBase+"/v1/models")
			if err != nil {
				return nil, &TransientError{Message: fmt.Sprintf("Could not reach Ollama to list models: %v", err)}
			}
			if err := checkHTTPStatus(res, "Ollama"); err != nil {
				return nil, err
			}
			var payload struct {
				Data []struct {
					ID string `json:"id"`
				} `json:"data"`
			}
			if err := json.Unmarshal(res.Body, &payload); err != nil {
				return nil, &PermanentError{Message: "Ollama returned invalid models JSON"}
			}
			names := make([]string, 0, len(payload.Data))
			for _, item := range payload.Data {
				names = append(names, item.ID)
			}
			return dedupeStrings(names), nil
		}
		if err := checkHTTPStatus(res, "Ollama"); err != nil {
			return nil, err
		}
		var payload struct {
			Models []struct {
				Name string `json:"name"`
			} `json:"models"`
		}
		if err := json.Unmarshal(res.Body, &payload); err != nil {
			return nil, &PermanentError{Message: "Ollama returned invalid tags JSON"}
		}
		names := make([]string, 0, len(payload.Models))
		for _, item := range payload.Models {
			names = append(names, item.Name)
		}
		return dedupeStrings(names), nil

	case models.ProviderGemini:
		effectiveBase := cleanBase
		if effectiveBase == "" {
			effectiveBase = "https://generativelanguage.googleapis.com/v1beta"
		}
		res, err := client.Header("x-goog-api-key", cleanKey).Get(ctx, effectiveBase+"/models")
		if err != nil {
			return nil, &TransientError{Message: fmt.Sprintf("Could not reach Gemini to list models: %v", err)}
		}
		if err := checkHTTPStatus(res, "Gemini"); err != nil {
			return nil, err
		}
		var payload struct {
			Models []struct {
				Name                       string   `json:"name"`
				SupportedGenerationMethods []string `json:"supportedGenerationMethods"`
			} `json:"models"`
		}
		if err := json.Unmarshal(res.Body, &payload); err != nil {
			return nil, &PermanentError{Message: "Gemini returned invalid models JSON"}
		}
		var names []string
		for _, item := range payload.Models {
			if len(item.SupportedGenerationMethods) > 0 && !contains(item.SupportedGenerationMethods, "generateContent") {
				continue
			}
			name := strings.TrimPrefix(item.Name, "models/")
			if name != "" {
				names = append(names, name)
			}
		}
		return dedupeStrings(names), nil

	case models.ProviderAnthropic:
		effectiveBase := cleanBase
		if effectiveBase == "" {
			effectiveBase = "https://api.anthropic.com"
		}
		res, err := client.Headers(map[string]string{
			"x-api-key":         cleanKey,
			"anthropic-version": "2023-06-01",
		}).Get(ctx, effectiveBase+"/v1/models")
		if err != nil {
			return nil, &TransientError{Message: fmt.Sprintf("Could not reach Anthropic to list models: %v", err)}
		}
		if err := checkHTTPStatus(res, "Anthropic"); err != nil {
			return nil, err
		}
		var payload struct {
			Data []struct {
				ID string `json:"id"`
			} `json:"data"`
		}
		if err := json.Unmarshal(res.Body, &payload); err != nil {
			return nil, &PermanentError{Message: "Anthropic returned invalid models JSON"}
		}
		names := make([]string, 0, len(payload.Data))
		for _, item := range payload.Data {
			names = append(names, item.ID)
		}
		return dedupeStrings(names), nil

	default:
		return nil, &PermanentError{Message: fmt.Sprintf("Unsupported AI provider: %s", provider)}
	}
}

func RunStructuredAgent(ctx context.Context, req AgentRequest) (*AgentOutcome, error) {
	var resolved *ResolvedProvider
	var err error
	if req.UseEnvironmentFallback {
		resolved = ResolveEnvironmentFallback(ctx)
	} else {
		resolved, err = ResolveProviderConfig(ctx, req.TenantID, req.ProviderConfigID)
		if err != nil {
			return nil, err
		}
	}
	if resolved == nil {
		return nil, &PermanentError{
			Message: "No AI provider configured. Add an API key or Ollama endpoint in AI Providers.",
		}
	}
	if req.ModelName != "" {
		resolved.ModelName = req.ModelName
	}
	useServerWebSearch := false
	if req.WebSearch && !models.SupportsWebSearch(resolved.Provider, resolved.ModelName) {
		if resolved.Provider == models.ProviderOpenAICompatible || resolved.Provider == models.ProviderOllama {
			useServerWebSearch = true
		} else {
			return nil, &PermanentError{Message: "The selected model does not support web search required for research."}
		}
	}

	inputBytes, err := json.Marshal(req.Payload)
	if err != nil {
		return nil, err
	}
	inputStr := string(inputBytes)
	inputSummary := truncate(inputStr, 4000)
	provName := string(resolved.Provider)

	run := models.AgentRun{
		ID:               uuid.NewV7(),
		TenantID:         req.TenantID,
		JobID:            req.JobID,
		ProviderConfigID: resolved.ConfigID,
		ProviderName:     &provName,
		AgentName:        req.AgentName,
		EntityType:       &req.EntityType,
		EntityID:         &req.EntityID,
		Status:           "running",
		ModelName:        &resolved.ModelName,
		InputSummary:     &inputSummary,
		StartedAt:        date.Now(ctx),
	}
	if err := model.Create(ctx, &run); err != nil {
		return nil, err
	}

	started := time.Now()
	finishRun := func(status string, usage TokenUsage, outSummary, errMsg *string) {
		dur := int(time.Since(started).Milliseconds())
		now := date.Now(ctx)
		_ = model.Update(ctx, &run, db.Values{
			"status":            status,
			"prompt_tokens":     usage.PromptTokens,
			"completion_tokens": usage.CompletionTokens,
			"total_tokens":      usage.TotalTokens,
			"duration_ms":       dur,
			"output_summary":    outSummary,
			"error_message":     errMsg,
			"finished_at":       now,
		})
	}

	if isJobCancelRequested(ctx, req.JobID, req.TenantID) {
		msg := "Job cancelled before model call"
		finishRun("cancelled", TokenUsage{}, nil, &msg)
		return nil, &CancelledError{Message: msg}
	}

	instructions := req.Instructions
	dispatchInput := inputStr
	dispatchWebSearch := req.WebSearch
	var groundedCitations []models.Citation

	if useServerWebSearch {
		query := extractResearchSearchQuery(req.Payload, inputStr)
		searchResults, searchErr := SearchWeb(ctx, query, 6)
		if searchErr != nil {
			msg := truncate(searchErr.Error(), 2000)
			finishRun("failed", TokenUsage{}, nil, &msg)
			return nil, searchErr
		}
		if len(searchResults) == 0 {
			msg := "Live web search returned no sources for this topic. Retry or add a native web-search provider in AI Keys."
			finishRun("failed", TokenUsage{}, nil, &msg)
			return nil, &TransientError{Message: msg}
		}
		groundedCitations = citationsFromSearchResults(searchResults)
		enriched := map[string]any{
			"request":               req.Payload,
			"retrieved_web_sources": searchResults,
		}
		if enrichedBytes, mErr := json.Marshal(enriched); mErr == nil {
			dispatchInput = string(enrichedBytes)
		}
		instructions += " Ground your summary and key facts in `retrieved_web_sources` provided in the input JSON. Never invent URLs, quotes, or statistics not supported by those sources; note any remaining gaps in `uncertainty_notes`."
		dispatchWebSearch = false
	}

	citations, usage, callErr := dispatchProvider(ctx, *resolved, instructions, dispatchInput, req.SchemaName, dispatchWebSearch, req.Target)
	if callErr != nil {
		msg := truncate(callErr.Error(), 2000)
		finishRun("failed", usage, nil, &msg)
		return nil, callErr
	}
	if useServerWebSearch && len(citations) == 0 {
		citations = groundedCitations
	}
	if req.WebSearch && len(citations) == 0 {
		msg := "The selected model returned no web citations. Research output was not accepted."
		finishRun("failed", usage, nil, &msg)
		return nil, &TransientError{Message: msg}
	}

	if isJobCancelRequested(ctx, req.JobID, req.TenantID) {
		msg := "Job cancelled while waiting for model response"
		finishRun("cancelled", usage, nil, &msg)
		return nil, &CancelledError{Message: msg}
	}

	outBytes, _ := json.Marshal(req.Target)
	outSummary := truncate(string(outBytes), 4000)
	finishRun("succeeded", usage, &outSummary, nil)

	return &AgentOutcome{
		Citations: citations,
		Usage:     usage,
		ModelUsed: resolved.ModelName,
	}, nil
}

func isJobCancelRequested(ctx context.Context, jobID *uuid.UUID, tenantID uuid.UUID) bool {
	if jobID == nil {
		return false
	}
	job, err := model.Query[models.CreatorJob]().
		WhereEq("id", *jobID).
		WhereEq("tenant_id", tenantID).
		First(ctx)
	if err != nil {
		return false
	}
	return job.CancelRequested
}

func dispatchProvider(
	ctx context.Context,
	resolved ResolvedProvider,
	instructions string,
	inputText string,
	schemaName string,
	webSearch bool,
	target any,
) ([]models.Citation, TokenUsage, error) {
	timeout := 120 * time.Second
	if svc := services.From(ctx); svc != nil && svc.Settings.OpenAITimeout > 0 {
		timeout = svc.Settings.OpenAITimeout
	}
	schema := schemaFor(schemaName)

	switch resolved.Provider {
	case models.ProviderOpenAI:
		return callOpenAI(ctx, resolved, instructions, inputText, schemaName, schema, webSearch, timeout, target)
	case models.ProviderGemini:
		return callGemini(ctx, resolved, instructions, inputText, schema, webSearch, timeout, target)
	case models.ProviderAnthropic:
		return callAnthropic(ctx, resolved, instructions, inputText, schema, webSearch, timeout, target)
	case models.ProviderOllama:
		return callOllama(ctx, resolved, instructions, inputText, schema, timeout, target)
	case models.ProviderOpenAICompatible:
		return callOpenAICompatible(ctx, resolved, instructions, inputText, schema, timeout, target)
	default:
		return nil, TokenUsage{}, &PermanentError{Message: fmt.Sprintf("Unsupported AI provider: %s", resolved.Provider)}
	}
}

func callOpenAI(
	ctx context.Context,
	resolved ResolvedProvider,
	instructions, inputText, schemaName string,
	schema map[string]any,
	webSearch bool,
	timeout time.Duration,
	target any,
) ([]models.Citation, TokenUsage, error) {
	if resolved.APIKey == "" {
		return nil, TokenUsage{}, &PermanentError{Message: "OPENAI_API_KEY is not configured"}
	}
	base := strings.TrimRight(resolved.BaseURL, "/")
	if base == "" {
		base = "https://api.openai.com/v1"
	}

	body := map[string]any{
		"model":        resolved.ModelName,
		"instructions": instructions + "\nDo not invent sources or claim verification.",
		"input":        inputText,
		"text": map[string]any{
			"format": map[string]any{
				"type":   "json_schema",
				"name":   "creatoros_" + schemaName,
				"strict": true,
				"schema": schema,
			},
		},
	}
	if webSearch {
		body["tools"] = []map[string]any{{"type": "web_search"}}
	}

	res, err := httpclient.Timeout(timeout).Token(resolved.APIKey).AcceptJSON().JSON(body).Post(ctx, base+"/responses")
	if err != nil {
		return nil, TokenUsage{}, &TransientError{Message: fmt.Sprintf("OpenAI network/timeout error: %v", err)}
	}
	if err := checkHTTPStatusForModel(res, "OpenAI", resolved.ModelName); err != nil {
		return nil, TokenUsage{}, err
	}

	var resp struct {
		Output []struct {
			Type    string `json:"type"`
			Content []struct {
				Type        string `json:"type"`
				Text        string `json:"text"`
				Annotations []struct {
					Type        string `json:"type"`
					URL         string `json:"url"`
					Title       string `json:"title"`
					URLCitation *struct {
						URL   string `json:"url"`
						Title string `json:"title"`
					} `json:"url_citation"`
				} `json:"annotations"`
			} `json:"content"`
		} `json:"output"`
		Usage *struct {
			InputTokens  *int `json:"input_tokens"`
			OutputTokens *int `json:"output_tokens"`
			TotalTokens  *int `json:"total_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(res.Body, &resp); err != nil {
		return nil, TokenUsage{}, &PermanentError{Message: fmt.Sprintf("OpenAI invalid response JSON: %v", err)}
	}

	var textChunks []string
	var citations []models.Citation
	seen := map[string]bool{}
	for _, item := range resp.Output {
		if item.Type != "message" {
			continue
		}
		for _, content := range item.Content {
			if content.Text != "" {
				textChunks = append(textChunks, content.Text)
			}
			if !webSearch {
				continue
			}
			for _, ann := range content.Annotations {
				if ann.Type != "url_citation" {
					continue
				}
				rawURL := ann.URL
				title := ann.Title
				if ann.URLCitation != nil {
					if ann.URLCitation.URL != "" {
						rawURL = ann.URLCitation.URL
					}
					if ann.URLCitation.Title != "" {
						title = ann.URLCitation.Title
					}
				}
				addCitation(&citations, seen, title, rawURL)
			}
		}
	}

	joined := strings.TrimSpace(strings.Join(textChunks, "\n"))
	if joined == "" {
		return nil, TokenUsage{}, &PermanentError{Message: "OpenAI returned no structured result"}
	}
	if err := parseJSONModel(joined, target); err != nil {
		return nil, TokenUsage{}, &PermanentError{Message: fmt.Sprintf("OpenAI output did not match schema: %v", err)}
	}

	var usage TokenUsage
	if resp.Usage != nil {
		usage = TokenUsage{
			PromptTokens:     resp.Usage.InputTokens,
			CompletionTokens: resp.Usage.OutputTokens,
			TotalTokens:      resp.Usage.TotalTokens,
		}
	}
	return citations, usage, nil
}

func callGemini(
	ctx context.Context,
	resolved ResolvedProvider,
	instructions, inputText string,
	schema map[string]any,
	webSearch bool,
	timeout time.Duration,
	target any,
) ([]models.Citation, TokenUsage, error) {
	base := strings.TrimRight(resolved.BaseURL, "/")
	if base == "" {
		base = "https://generativelanguage.googleapis.com/v1beta"
	}
	endpoint := fmt.Sprintf("%s/models/%s:generateContent", base, resolved.ModelName)

	buildBody := func(useSearch bool) map[string]any {
		if useSearch {
			return map[string]any{
				"systemInstruction": map[string]any{
					"parts": []map[string]any{{"text": schemaInstructions(instructions, schema)}},
				},
				"contents": []map[string]any{
					{"role": "user", "parts": []map[string]any{{"text": inputText}}},
				},
				"tools": []map[string]any{{"google_search": map[string]any{}}},
			}
		}
		return map[string]any{
			"systemInstruction": map[string]any{
				"parts": []map[string]any{{"text": instructions + "\nDo not invent sources or claim verification."}},
			},
			"contents": []map[string]any{
				{"role": "user", "parts": []map[string]any{{"text": inputText}}},
			},
			"generationConfig": map[string]any{
				"responseMimeType":   "application/json",
				"responseJsonSchema": schema,
			},
		}
	}

	effectiveSearch := webSearch && models.SupportsWebSearch(models.ProviderGemini, resolved.ModelName)
	if webSearch && !effectiveSearch {
		return nil, TokenUsage{}, &PermanentError{Message: "This Gemini model does not support Google Search grounding. Select a Gemini model that supports web search."}
	}
	client := httpclient.Timeout(timeout).Header("x-goog-api-key", resolved.APIKey).AcceptJSON()
	res, err := client.JSON(buildBody(effectiveSearch)).Post(ctx, endpoint)
	if err != nil {
		return nil, TokenUsage{}, &TransientError{Message: fmt.Sprintf("Gemini network/timeout error: %v", err)}
	}
	if res.Status == http.StatusNotFound {
		return nil, TokenUsage{}, &ModelUnavailableError{
			Message: fmt.Sprintf("Gemini model %q is unavailable for this API key: %s", resolved.ModelName, truncate(res.Text(), 400)),
		}
	}
	if err := checkHTTPStatusForModel(res, "Gemini", resolved.ModelName); err != nil {
		return nil, TokenUsage{}, err
	}

	var resp struct {
		Candidates []struct {
			Content *struct {
				Parts []struct {
					Text string `json:"text"`
				} `json:"parts"`
			} `json:"content"`
			GroundingMetadata *struct {
				GroundingChunks []struct {
					Web *struct {
						URI   string `json:"uri"`
						Title string `json:"title"`
					} `json:"web"`
				} `json:"groundingChunks"`
			} `json:"groundingMetadata"`
		} `json:"candidates"`
		UsageMetadata *struct {
			PromptTokenCount     *int `json:"promptTokenCount"`
			CandidatesTokenCount *int `json:"candidatesTokenCount"`
			TotalTokenCount      *int `json:"totalTokenCount"`
		} `json:"usageMetadata"`
	}
	if err := json.Unmarshal(res.Body, &resp); err != nil {
		return nil, TokenUsage{}, &PermanentError{Message: fmt.Sprintf("Gemini returned invalid JSON: %v", err)}
	}
	if len(resp.Candidates) == 0 || resp.Candidates[0].Content == nil {
		return nil, TokenUsage{}, &PermanentError{Message: "Gemini returned no candidates"}
	}

	var sb strings.Builder
	for _, part := range resp.Candidates[0].Content.Parts {
		sb.WriteString(part.Text)
	}
	rawText := strings.TrimSpace(sb.String())
	if rawText == "" {
		return nil, TokenUsage{}, &PermanentError{Message: "Gemini returned empty response text"}
	}
	if err := parseJSONModel(rawText, target); err != nil {
		return nil, TokenUsage{}, &PermanentError{Message: fmt.Sprintf("Gemini output did not match schema: %v", err)}
	}

	var citations []models.Citation
	seen := map[string]bool{}
	if gm := resp.Candidates[0].GroundingMetadata; gm != nil {
		for _, chunk := range gm.GroundingChunks {
			if chunk.Web != nil {
				addCitation(&citations, seen, chunk.Web.Title, chunk.Web.URI)
			}
		}
	}

	var usage TokenUsage
	if resp.UsageMetadata != nil {
		usage = TokenUsage{
			PromptTokens:     resp.UsageMetadata.PromptTokenCount,
			CompletionTokens: resp.UsageMetadata.CandidatesTokenCount,
			TotalTokens:      resp.UsageMetadata.TotalTokenCount,
		}
	}
	return citations, usage, nil
}

func callAnthropic(
	ctx context.Context,
	resolved ResolvedProvider,
	instructions, inputText string,
	schema map[string]any,
	webSearch bool,
	timeout time.Duration,
	target any,
) ([]models.Citation, TokenUsage, error) {
	base := strings.TrimRight(resolved.BaseURL, "/")
	if base == "" {
		base = "https://api.anthropic.com"
	}
	endpoint := base + "/v1/messages"

	emitTool := map[string]any{
		"name":         "emit_structured_output",
		"description":  "Emit the final structured JSON response matching the schema.",
		"input_schema": schema,
	}

	buildBody := func(useSearch bool) map[string]any {
		tools := []map[string]any{emitTool}
		toolChoice := map[string]any{"type": "tool", "name": "emit_structured_output"}
		if useSearch {
			tools = append(tools, map[string]any{"type": "web_search_20250305", "name": "web_search", "max_uses": 5})
			toolChoice = map[string]any{"type": "auto"}
		}
		return map[string]any{
			"model":       resolved.ModelName,
			"max_tokens":  8192,
			"system":      schemaInstructions(instructions, schema),
			"messages":    []map[string]any{{"role": "user", "content": inputText}},
			"tools":       tools,
			"tool_choice": toolChoice,
		}
	}

	client := httpclient.Timeout(timeout).Headers(map[string]string{
		"x-api-key":         resolved.APIKey,
		"anthropic-version": "2023-06-01",
	}).AcceptJSON()

	res, err := client.JSON(buildBody(webSearch)).Post(ctx, endpoint)
	if err != nil {
		return nil, TokenUsage{}, &TransientError{Message: fmt.Sprintf("Anthropic network/timeout error: %v", err)}
	}
	if webSearch && res.Status == http.StatusBadRequest {
		res, err = client.JSON(buildBody(false)).Post(ctx, endpoint)
		if err != nil {
			return nil, TokenUsage{}, &TransientError{Message: fmt.Sprintf("Anthropic network/timeout error: %v", err)}
		}
	}
	if err := checkHTTPStatusForModel(res, "Anthropic", resolved.ModelName); err != nil {
		return nil, TokenUsage{}, err
	}

	var resp struct {
		Content []struct {
			Type      string          `json:"type"`
			Name      string          `json:"name"`
			Input     json.RawMessage `json:"input"`
			Text      string          `json:"text"`
			Citations []struct {
				URL   string `json:"url"`
				Title string `json:"title"`
			} `json:"citations"`
			ToolContent []struct {
				Type  string `json:"type"`
				URL   string `json:"url"`
				Title string `json:"title"`
			} `json:"content"`
		} `json:"content"`
		Usage *struct {
			InputTokens  *int `json:"input_tokens"`
			OutputTokens *int `json:"output_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(res.Body, &resp); err != nil {
		return nil, TokenUsage{}, &PermanentError{Message: fmt.Sprintf("Anthropic returned invalid JSON: %v", err)}
	}

	parsed := false
	var textChunks []string
	var citations []models.Citation
	seen := map[string]bool{}

	for _, block := range resp.Content {
		switch block.Type {
		case "tool_use":
			if block.Name == "emit_structured_output" && len(block.Input) > 0 {
				if err := json.Unmarshal(block.Input, target); err != nil {
					return nil, TokenUsage{}, &PermanentError{Message: fmt.Sprintf("Anthropic tool output did not match schema: %v", err)}
				}
				parsed = true
			}
		case "text":
			if block.Text != "" {
				textChunks = append(textChunks, block.Text)
			}
			for _, cite := range block.Citations {
				addCitation(&citations, seen, cite.Title, cite.URL)
			}
		case "web_search_tool_result":
			for _, item := range block.ToolContent {
				if item.Type == "web_search_result" {
					addCitation(&citations, seen, item.Title, item.URL)
				}
			}
		}
	}

	if !parsed {
		joined := strings.TrimSpace(strings.Join(textChunks, "\n"))
		if joined == "" {
			return nil, TokenUsage{}, &PermanentError{Message: "Anthropic returned no structured output"}
		}
		if err := parseJSONModel(joined, target); err != nil {
			return nil, TokenUsage{}, &PermanentError{Message: fmt.Sprintf("Anthropic output did not match schema: %v", err)}
		}
	}

	var usage TokenUsage
	if resp.Usage != nil {
		usage.PromptTokens = resp.Usage.InputTokens
		usage.CompletionTokens = resp.Usage.OutputTokens
		if resp.Usage.InputTokens != nil || resp.Usage.OutputTokens != nil {
			total := derefInt(resp.Usage.InputTokens) + derefInt(resp.Usage.OutputTokens)
			usage.TotalTokens = &total
		}
	}
	return citations, usage, nil
}

func callOllama(
	ctx context.Context,
	resolved ResolvedProvider,
	instructions, inputText string,
	schema map[string]any,
	timeout time.Duration,
	target any,
) ([]models.Citation, TokenUsage, error) {
	base := strings.TrimSuffix(strings.TrimRight(resolved.BaseURL, "/"), "/v1")
	if base == "" {
		base = "http://host.docker.internal:11434"
	}
	endpoint := base + "/api/chat"
	sysPrompt := schemaInstructions(instructions, schema)

	buildBody := func(format any) map[string]any {
		return map[string]any{
			"model":  resolved.ModelName,
			"stream": false,
			"format": format,
			"messages": []map[string]any{
				{"role": "system", "content": sysPrompt},
				{"role": "user", "content": inputText},
			},
		}
	}

	client := applyTunnelHeaders(httpclient.Timeout(timeout).AcceptJSON(), base)
	if resolved.APIKey != "" {
		client = client.Token(resolved.APIKey)
	}

	res, err := client.JSON(buildBody(schema)).Post(ctx, endpoint)
	if err != nil {
		return nil, TokenUsage{}, &TransientError{Message: fmt.Sprintf("Ollama network/timeout error: %v", err)}
	}
	if res.Status == http.StatusBadRequest {
		res, err = client.JSON(buildBody("json")).Post(ctx, endpoint)
		if err != nil {
			return nil, TokenUsage{}, &TransientError{Message: fmt.Sprintf("Ollama network/timeout error: %v", err)}
		}
	}
	if err := checkHTTPStatusForModel(res, "Ollama", resolved.ModelName); err != nil {
		return nil, TokenUsage{}, err
	}

	var resp struct {
		Message *struct {
			Content string `json:"content"`
		} `json:"message"`
		PromptEvalCount *int `json:"prompt_eval_count"`
		EvalCount       *int `json:"eval_count"`
	}
	if err := json.Unmarshal(res.Body, &resp); err != nil {
		return nil, TokenUsage{}, &PermanentError{Message: fmt.Sprintf("Ollama returned invalid JSON: %v", err)}
	}
	if resp.Message == nil || strings.TrimSpace(resp.Message.Content) == "" {
		return nil, TokenUsage{}, &PermanentError{Message: "Ollama returned empty message content"}
	}
	if err := parseJSONModel(resp.Message.Content, target); err != nil {
		return nil, TokenUsage{}, &PermanentError{Message: fmt.Sprintf("Ollama output did not match schema: %v", err)}
	}

	var usage TokenUsage
	usage.PromptTokens = resp.PromptEvalCount
	usage.CompletionTokens = resp.EvalCount
	if resp.PromptEvalCount != nil || resp.EvalCount != nil {
		total := derefInt(resp.PromptEvalCount) + derefInt(resp.EvalCount)
		usage.TotalTokens = &total
	}
	return nil, usage, nil
}

func callOpenAICompatible(
	ctx context.Context,
	resolved ResolvedProvider,
	instructions, inputText string,
	schema map[string]any,
	timeout time.Duration,
	target any,
) ([]models.Citation, TokenUsage, error) {
	if strings.TrimSpace(resolved.BaseURL) == "" {
		return nil, TokenUsage{}, &PermanentError{Message: "OpenAI-compatible provider requires a Base URL"}
	}
	base := strings.TrimRight(resolved.BaseURL, "/")
	endpoint := base + "/chat/completions"
	sysPrompt := schemaInstructions(instructions, schema)

	apiKey := resolved.APIKey
	if apiKey == "" {
		apiKey = "not-needed"
	}

	buildBody := func(withFormat bool) map[string]any {
		body := map[string]any{
			"model": resolved.ModelName,
			"messages": []map[string]any{
				{"role": "system", "content": sysPrompt},
				{"role": "user", "content": inputText},
			},
		}
		if withFormat {
			body["response_format"] = map[string]any{"type": "json_object"}
		}
		return body
	}

	client := applyTunnelHeaders(httpclient.Timeout(timeout).Token(apiKey).AcceptJSON(), base)
	res, err := client.JSON(buildBody(true)).Post(ctx, endpoint)
	if err != nil {
		return nil, TokenUsage{}, &TransientError{Message: fmt.Sprintf("Provider network/timeout error: %v", err)}
	}
	if res.Status == http.StatusNotFound && !strings.HasSuffix(base, "/v1") {
		endpoint = base + "/v1/chat/completions"
		res, err = client.JSON(buildBody(true)).Post(ctx, endpoint)
		if err != nil {
			return nil, TokenUsage{}, &TransientError{Message: fmt.Sprintf("Provider network/timeout error: %v", err)}
		}
	}
	if res.Status == http.StatusBadRequest {
		res, err = client.JSON(buildBody(false)).Post(ctx, endpoint)
		if err != nil {
			return nil, TokenUsage{}, &TransientError{Message: fmt.Sprintf("Provider network/timeout error: %v", err)}
		}
	}
	if err := checkHTTPStatusForModel(res, "Provider", resolved.ModelName); err != nil {
		return nil, TokenUsage{}, err
	}

	var resp struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Usage *struct {
			PromptTokens     *int `json:"prompt_tokens"`
			CompletionTokens *int `json:"completion_tokens"`
			TotalTokens      *int `json:"total_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(res.Body, &resp); err != nil {
		return nil, TokenUsage{}, &PermanentError{Message: fmt.Sprintf("Provider returned invalid JSON: %v", err)}
	}
	if len(resp.Choices) == 0 || strings.TrimSpace(resp.Choices[0].Message.Content) == "" {
		return nil, TokenUsage{}, &PermanentError{Message: "Provider returned empty completion content"}
	}
	if err := parseJSONModel(resp.Choices[0].Message.Content, target); err != nil {
		return nil, TokenUsage{}, &PermanentError{Message: fmt.Sprintf("Provider output did not match schema: %v", err)}
	}

	var usage TokenUsage
	if resp.Usage != nil {
		usage = TokenUsage{
			PromptTokens:     resp.Usage.PromptTokens,
			CompletionTokens: resp.Usage.CompletionTokens,
			TotalTokens:      resp.Usage.TotalTokens,
		}
	}
	return nil, usage, nil
}

func isNgrokURL(raw string) bool {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	return strings.HasSuffix(host, ".ngrok-free.app") ||
		strings.HasSuffix(host, ".ngrok-free.dev") ||
		strings.HasSuffix(host, ".ngrok.io") ||
		strings.HasSuffix(host, ".ngrok.app") ||
		strings.Contains(host, ".ngrok.")
}

func applyTunnelHeaders(client *httpclient.Client, baseURL string) *httpclient.Client {
	if isNgrokURL(baseURL) {
		return client.Header("ngrok-skip-browser-warning", "true")
	}
	return client
}

func checkHTTPStatus(res *httpclient.Response, label string) error {
	return checkHTTPStatusForModel(res, label, "")
}

func checkHTTPStatusForModel(res *httpclient.Response, label, modelName string) error {
	if res.Status < 400 {
		return nil
	}
	parsed := parseProviderError(res.Body, res.Text(), modelName)
	if res.Status == http.StatusTooManyRequests {
		return formatQuotaError(label, parsed)
	}
	snippet := truncate(parsed.Summary, 400)
	if res.Status == http.StatusRequestTimeout || res.Status >= 500 {
		return &TransientError{Message: fmt.Sprintf("%s HTTP %d: %s", label, res.Status, snippet)}
	}
	return &PermanentError{Message: fmt.Sprintf("%s HTTP %d: %s", label, res.Status, snippet)}
}

type parsedProviderError struct {
	Summary    string
	ModelName  string
	RetryAfter time.Duration
	ZeroLimit  bool
}

func parseProviderError(body []byte, rawText, fallbackModel string) parsedProviderError {
	out := parsedProviderError{
		Summary:   strings.TrimSpace(rawText),
		ModelName: strings.TrimSpace(fallbackModel),
	}
	var envelope struct {
		Message string `json:"message"`
		Error   *struct {
			Message string `json:"message"`
			Status  string `json:"status"`
			Details []struct {
				Type       string `json:"@type"`
				RetryDelay string `json:"retryDelay"`
				Violations []struct {
					QuotaValue      string            `json:"quotaValue"`
					QuotaDimensions map[string]string `json:"quotaDimensions"`
				} `json:"violations"`
			} `json:"details"`
		} `json:"error"`
	}
	if err := json.Unmarshal(body, &envelope); err != nil {
		return out
	}

	rawMsg := strings.TrimSpace(envelope.Message)
	if envelope.Error != nil {
		if m := strings.TrimSpace(envelope.Error.Message); m != "" {
			rawMsg = m
		}
		for _, detail := range envelope.Error.Details {
			if detail.RetryDelay != "" {
				if d, err := time.ParseDuration(strings.TrimSpace(detail.RetryDelay)); err == nil && d > 0 {
					out.RetryAfter = d
				}
			}
			for _, v := range detail.Violations {
				if strings.TrimSpace(v.QuotaValue) == "0" {
					out.ZeroLimit = true
				}
				if out.ModelName == "" {
					if m := strings.TrimSpace(v.QuotaDimensions["model"]); m != "" {
						out.ModelName = m
					}
				}
			}
		}
	}

	if rawMsg != "" {
		if strings.Contains(strings.ToLower(rawMsg), "limit: 0") {
			out.ZeroLimit = true
		}
		firstLine, _, _ := strings.Cut(rawMsg, "\n")
		out.Summary = strings.TrimSpace(firstLine)
		if out.Summary == "" {
			out.Summary = rawMsg
		}
	}
	return out
}

func formatQuotaError(label string, parsed parsedProviderError) error {
	modelDesc := "selected model"
	if parsed.ModelName != "" {
		modelDesc = fmt.Sprintf("model %q", parsed.ModelName)
	}
	retryClause := ""
	if parsed.RetryAfter > 0 {
		retryClause = fmt.Sprintf(" (retry in %s)", parsed.RetryAfter.Round(time.Second))
	}

	var msg string
	if label == "Gemini" {
		if parsed.ZeroLimit {
			msg = fmt.Sprintf("Gemini quota unavailable for %s (free-tier limit is 0 on current plan). Enable billing or check limits at https://aistudio.google.com/rate-limit, or switch AI provider in AI Keys.", modelDesc)
		} else {
			msg = fmt.Sprintf("Gemini quota or rate limit exceeded for %s%s. Check usage at https://aistudio.google.com/rate-limit, wait for reset, or switch AI provider in AI Keys.", modelDesc, retryClause)
		}
	} else {
		detail := truncate(parsed.Summary, 240)
		if detail != "" {
			msg = fmt.Sprintf("%s rate limit or quota exceeded for %s%s: %s", label, modelDesc, retryClause, detail)
		} else {
			msg = fmt.Sprintf("%s rate limit or quota exceeded for %s%s.", label, modelDesc, retryClause)
		}
	}
	return &QuotaExceededError{
		Message:    msg,
		RetryAfter: parsed.RetryAfter,
		ZeroLimit:  parsed.ZeroLimit,
	}
}

func schemaInstructions(instructions string, schema map[string]any) string {
	b, _ := json.Marshal(schema)
	return instructions + "\nDo not invent sources or claim verification.\nReturn ONLY valid JSON matching this JSON Schema (no markdown fences or extra prose):\n" + string(b)
}

func parseJSONModel(raw string, target any) error {
	cleaned := stripJSONFences(raw)
	if err := json.Unmarshal([]byte(cleaned), target); err == nil {
		return nil
	}
	start := strings.Index(cleaned, "{")
	end := strings.LastIndex(cleaned, "}")
	if start != -1 && end > start {
		return json.Unmarshal([]byte(cleaned[start:end+1]), target)
	}
	return errors.New("could not locate valid JSON object in response")
}

func stripJSONFences(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if strings.HasPrefix(trimmed, "```") {
		lines := strings.Split(trimmed, "\n")
		if len(lines) >= 3 && strings.HasPrefix(strings.TrimSpace(lines[len(lines)-1]), "```") {
			return strings.TrimSpace(strings.Join(lines[1:len(lines)-1], "\n"))
		}
	}
	return trimmed
}

func addCitation(out *[]models.Citation, seen map[string]bool, title, rawURL string) {
	if len(*out) >= 20 {
		return
	}
	u := strings.TrimSpace(rawURL)
	if (!strings.HasPrefix(u, "https://") && !strings.HasPrefix(u, "http://")) || seen[u] {
		return
	}
	seen[u] = true
	t := strings.TrimSpace(title)
	if t == "" {
		t = "Source page"
	}
	*out = append(*out, models.Citation{
		Title: truncate(t, 300),
		URL:   truncate(u, 2000),
	})
}

func dedupeStrings(items []string) []string {
	seen := make(map[string]bool, len(items))
	out := make([]string, 0, len(items))
	for _, s := range items {
		cleaned := strings.TrimSpace(s)
		if cleaned != "" && !seen[cleaned] {
			seen[cleaned] = true
			out = append(out, cleaned)
		}
	}
	return out
}

func contains(list []string, target string) bool {
	for _, item := range list {
		if item == target {
			return true
		}
	}
	return false
}

func truncate(s string, maxLen int) string {
	if len(s) <= maxLen {
		return s
	}
	return s[:maxLen]
}

func derefInt(p *int) int {
	if p == nil {
		return 0
	}
	return *p
}
