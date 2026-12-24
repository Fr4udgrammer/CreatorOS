package plugins

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/url"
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
	"app/support/ssrf"
)

type ExecuteRequest struct {
	TenantID  uuid.UUID
	Plugin    models.Plugin
	JobID     *uuid.UUID
	ProjectID *uuid.UUID
	TopicID   *uuid.UUID
	Hook      string
	Summary   string
	Input     map[string]any
	Timeout   time.Duration
}

type ExecuteResult struct {
	OK           bool           `json:"ok"`
	OutputPath   string         `json:"output_path,omitempty"`
	Message      string         `json:"message,omitempty"`
	Metadata     map[string]any `json:"metadata,omitempty"`
	DurationMS   int            `json:"duration_ms"`
	RawResponse  map[string]any `json:"-"`
	Capabilities []string       `json:"capabilities,omitempty"`
}

type OpenAssetCandidate struct {
	Title       string `json:"title"`
	AssetType   string `json:"asset_type"`
	SourceURL   string `json:"source_url"`
	PreviewURL  string `json:"preview_url"`
	Creator     string `json:"creator"`
	LicenseName string `json:"license_name"`
	Attribution string `json:"attribution"`
	Source      string `json:"source"`
}

func ResolveForCategory(
	ctx context.Context,
	tenantID uuid.UUID,
	pluginID *uuid.UUID,
	category models.PluginCategory,
	preferredDriver models.PluginDriver,
) (models.Plugin, error) {
	if pluginID != nil && *pluginID != uuid.Nil() {
		p, err := model.Query[models.Plugin]().
			WhereEq("id", *pluginID).
			WhereEq("tenant_id", tenantID).
			First(ctx)
		if err != nil {
			return models.Plugin{}, err
		}
		if !p.IsEnabled {
			return models.Plugin{}, fmt.Errorf("plugin %q is disabled", p.Name)
		}
		return p, nil
	}

	qb := model.Query[models.Plugin]().
		WhereEq("tenant_id", tenantID).
		WhereEq("category", category).
		WhereEq("is_enabled", true)
	if preferredDriver != "" {
		if p, err := qb.WhereEq("driver", preferredDriver).OrderByDesc("is_default").First(ctx); err == nil {
			return p, nil
		}
	}

	return model.Query[models.Plugin]().
		WhereEq("tenant_id", tenantID).
		WhereEq("category", category).
		WhereEq("is_enabled", true).
		OrderByDesc("is_default").
		Latest("created_at").
		First(ctx)
}

func ResolveSecret(ctx context.Context, p models.Plugin) string {
	if p.EncryptedSecret != "" {
		if raw, err := crypt.DecryptString(ctx, p.EncryptedSecret); err == nil && strings.TrimSpace(raw) != "" {
			return strings.TrimSpace(raw)
		}
	}
	if p.Driver == models.DriverHyperFramesBrag || p.Driver == models.DriverYtDlp || p.Driver == models.DriverFFmpeg {
		if svc := services.From(ctx); svc != nil {
			return svc.Settings.MediaRunnerSecret
		}
	}
	return ""
}

func HealthCheck(ctx context.Context, p models.Plugin) (map[string]any, error) {
	now := date.Now(ctx)
	started := time.Now()

	if p.Driver == models.DriverOpenAssets {
		res, err := SearchOpenAssets(ctx, &p, "solar energy", "image", 2)
		latency := int(time.Since(started).Milliseconds())
		if err != nil {
			msg := truncate(err.Error(), 500)
			_, _ = model.Query[models.Plugin]().WhereEq("id", p.ID).Update(ctx, db.Values{
				"last_health_status": "error",
				"last_health_error":  msg,
				"last_health_at":     now,
				"updated_at":         now,
			})
			return nil, err
		}
		_, _ = model.Query[models.Plugin]().WhereEq("id", p.ID).Update(ctx, db.Values{
			"last_health_status": "ok",
			"last_health_error":  nil,
			"last_health_at":     now,
			"updated_at":         now,
		})
		return map[string]any{
			"ok":         true,
			"latency_ms": latency,
			"sample":     len(res),
		}, nil
	}

	if p.Driver == models.DriverElevenLabs {
		return healthCheckElevenLabs(ctx, p, now, started)
	}
	if p.Driver == models.DriverColabVideo {
		return healthCheckColabVideo(ctx, p, now, started)
	}

	cleanBase, err := ssrf.ValidateProviderBaseURL(p.EndpointURL)
	if err != nil || cleanBase == "" {
		return nil, fmt.Errorf("invalid plugin endpoint URL")
	}

	healthURL := strings.TrimRight(cleanBase, "/") + "/health"
	req := applyPluginTunnelHeaders(httpclient.Timeout(12*time.Second).AcceptJSON(), cleanBase)
	if sec := ResolveSecret(ctx, p); sec != "" {
		req = req.Token(sec)
	}
	res, reqErr := req.Get(ctx, healthURL)
	latency := int(time.Since(started).Milliseconds())
	if reqErr != nil {
		msg := truncate(reqErr.Error(), 500)
		_, _ = model.Query[models.Plugin]().WhereEq("id", p.ID).Update(ctx, db.Values{
			"last_health_status": "error",
			"last_health_error":  msg,
			"last_health_at":     now,
			"updated_at":         now,
		})
		return nil, fmt.Errorf("plugin unreachable: %w", reqErr)
	}
	if res.Status >= 400 {
		msg := fmt.Sprintf("plugin returned HTTP %d: %s", res.Status, truncate(string(res.Body), 300))
		_, _ = model.Query[models.Plugin]().WhereEq("id", p.ID).Update(ctx, db.Values{
			"last_health_status": "error",
			"last_health_error":  msg,
			"last_health_at":     now,
			"updated_at":         now,
		})
		return nil, fmt.Errorf("%s", msg)
	}

	var parsed map[string]any
	_ = json.Unmarshal(res.Body, &parsed)
	_, _ = model.Query[models.Plugin]().WhereEq("id", p.ID).Update(ctx, db.Values{
		"last_health_status": "ok",
		"last_health_error":  nil,
		"last_health_at":     now,
		"updated_at":         now,
	})
	return map[string]any{
		"ok":         true,
		"latency_ms": latency,
		"details":    parsed,
	}, nil
}

func healthCheckElevenLabs(ctx context.Context, p models.Plugin, now time.Time, started time.Time) (map[string]any, error) {
	endpoint := strings.TrimSpace(p.EndpointURL)
	if endpoint == "" {
		endpoint = "https://api.elevenlabs.io"
	}
	cleanBase, err := ssrf.ValidateProviderBaseURL(endpoint)
	if err != nil || cleanBase == "" {
		return nil, fmt.Errorf("invalid ElevenLabs endpoint URL")
	}

	sec := ResolveSecret(ctx, p)
	if sec == "" {
		msg := "ElevenLabs API key is required"
		_, _ = model.Query[models.Plugin]().WhereEq("id", p.ID).Update(ctx, db.Values{
			"last_health_status": "error",
			"last_health_error":  msg,
			"last_health_at":     now,
			"updated_at":         now,
		})
		return nil, fmt.Errorf("%s", msg)
	}

	voicesURL := strings.TrimRight(cleanBase, "/") + "/v1/voices"
	res, reqErr := httpclient.Timeout(12*time.Second).
		AcceptJSON().
		Header("xi-api-key", sec).
		Get(ctx, voicesURL)
	latency := int(time.Since(started).Milliseconds())
	if reqErr != nil {
		msg := truncate(reqErr.Error(), 500)
		_, _ = model.Query[models.Plugin]().WhereEq("id", p.ID).Update(ctx, db.Values{
			"last_health_status": "error",
			"last_health_error":  msg,
			"last_health_at":     now,
			"updated_at":         now,
		})
		return nil, fmt.Errorf("ElevenLabs unreachable: %w", reqErr)
	}
	if res.Status >= 400 {
		msg := fmt.Sprintf("ElevenLabs returned HTTP %d: %s", res.Status, truncate(string(res.Body), 300))
		_, _ = model.Query[models.Plugin]().WhereEq("id", p.ID).Update(ctx, db.Values{
			"last_health_status": "error",
			"last_health_error":  msg,
			"last_health_at":     now,
			"updated_at":         now,
		})
		return nil, fmt.Errorf("%s", msg)
	}

	var parsed struct {
		Voices []struct {
			VoiceID  string `json:"voice_id"`
			Name     string `json:"name"`
			Category string `json:"category"`
		} `json:"voices"`
	}
	_ = json.Unmarshal(res.Body, &parsed)

	voicesSummary := make([]map[string]string, 0, min(len(parsed.Voices), 30))
	for i, v := range parsed.Voices {
		if i >= 30 {
			break
		}
		voicesSummary = append(voicesSummary, map[string]string{
			"voice_id": v.VoiceID,
			"name":     v.Name,
			"category": v.Category,
		})
	}

	_, _ = model.Query[models.Plugin]().WhereEq("id", p.ID).Update(ctx, db.Values{
		"last_health_status": "ok",
		"last_health_error":  nil,
		"last_health_at":     now,
		"updated_at":         now,
	})
	return map[string]any{
		"ok":         true,
		"latency_ms": latency,
		"details": map[string]any{
			"voices_count": len(parsed.Voices),
			"voices":       voicesSummary,
		},
	}, nil
}

func Execute(ctx context.Context, in ExecuteRequest) (ExecuteResult, error) {
	cleanBase, err := ssrf.ValidateProviderBaseURL(in.Plugin.EndpointURL)
	if err != nil || cleanBase == "" {
		return ExecuteResult{}, fmt.Errorf("plugin endpoint URL invalid")
	}

	timeout := in.Timeout
	if timeout <= 0 {
		timeout = 4 * time.Minute
	}

	started := time.Now()
	now := date.Now(ctx)
	execRow := models.PluginExecution{
		ID:           uuid.NewV7(),
		TenantID:     in.TenantID,
		PluginID:     &in.Plugin.ID,
		PluginName:   in.Plugin.Name,
		JobID:        in.JobID,
		ProjectID:    in.ProjectID,
		TopicID:      in.TopicID,
		Hook:         in.Hook,
		Status:       "running",
		InputSummary: ptrString(truncate(in.Summary, 400)),
		StartedAt:    now,
	}
	_ = model.Create(ctx, &execRow)

	finishErr := func(err error) (ExecuteResult, error) {
		dur := int(time.Since(started).Milliseconds())
		fin := date.Now(ctx)
		msg := truncate(err.Error(), 1500)
		_, _ = model.Query[models.PluginExecution]().WhereEq("id", execRow.ID).Update(ctx, db.Values{
			"status":        "failed",
			"duration_ms":   dur,
			"error_message": msg,
			"finished_at":   fin,
		})
		return ExecuteResult{}, err
	}

	payload := map[string]any{
		"execution_id": execRow.ID.String(),
		"tenant_id":    in.TenantID.String(),
		"plugin_slug":  in.Plugin.Slug,
		"driver":       string(in.Plugin.Driver),
		"hook":         in.Hook,
		"config":       in.Plugin.Config.V,
		"input":        in.Input,
	}
	rawBody, err := json.Marshal(payload)
	if err != nil {
		return finishErr(err)
	}

	execURL := strings.TrimRight(cleanBase, "/") + "/execute"
	req := applyPluginTunnelHeaders(httpclient.Timeout(timeout).
		AcceptJSON().
		Body(rawBody, "application/json").
		Header("X-CreatorOS-Hook", in.Hook).
		Header("X-CreatorOS-Tenant", in.TenantID.String()), cleanBase)

	if sec := ResolveSecret(ctx, in.Plugin); sec != "" {
		req = req.Token(sec).Header("X-CreatorOS-Signature", signBody(sec, rawBody))
	}

	res, reqErr := req.Post(ctx, execURL)
	if reqErr != nil {
		return finishErr(fmt.Errorf("plugin request failed: %w", reqErr))
	}
	if res.Status >= 400 {
		return finishErr(fmt.Errorf("plugin HTTP %d: %s", res.Status, truncate(string(res.Body), 600)))
	}

	var rawMap map[string]any
	if err := json.Unmarshal(res.Body, &rawMap); err != nil {
		return finishErr(fmt.Errorf("plugin returned invalid JSON: %w", err))
	}

	var parsed ExecuteResult
	_ = json.Unmarshal(res.Body, &parsed)
	parsed.RawResponse = rawMap
	parsed.DurationMS = int(time.Since(started).Milliseconds())
	if !parsed.OK {
		errMsg := parsed.Message
		if errMsg == "" {
			errMsg = "plugin returned ok=false"
		}
		return finishErr(fmt.Errorf("%s", errMsg))
	}

	meta := parsed.Metadata
	if meta == nil {
		meta = rawMap
	}
	fin := date.Now(ctx)
	_, _ = model.Query[models.PluginExecution]().WhereEq("id", execRow.ID).Update(ctx, db.Values{
		"status":          "succeeded",
		"duration_ms":     parsed.DurationMS,
		"output_metadata": db.NewJSON(meta),
		"finished_at":     fin,
	})
	return parsed, nil
}

// SearchOpenAssets queries Wikimedia Commons (zero-key CC/PD media) and optionally Pexels when a key is configured.
func SearchOpenAssets(ctx context.Context, plugin *models.Plugin, query, assetType string, limit int) ([]OpenAssetCandidate, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return nil, fmt.Errorf("search query is required")
	}
	if limit <= 0 || limit > 20 {
		limit = 8
	}

	var out []OpenAssetCandidate

	// 1. If Pexels API key is stored in plugin secret & config source includes pexels, query Pexels
	if plugin != nil && plugin.EncryptedSecret != "" {
		secret := ResolveSecret(ctx, *plugin)
		if secret != "" {
			if pexelsRes, err := searchPexels(ctx, secret, q, assetType, limit); err == nil {
				out = append(out, pexelsRes...)
			}
		}
	}

	// 2. Always include open Wikimedia Commons results (CC / Public Domain, no API key required)
	wikiURL := "https://commons.wikimedia.org/w/api.php"
	if plugin != nil && strings.Contains(plugin.EndpointURL, "wikimedia.org") {
		wikiURL = plugin.EndpointURL
	}
	wikiRes, wikiErr := searchWikimediaCommons(ctx, wikiURL, q, assetType, limit)
	if wikiErr == nil {
		out = append(out, wikiRes...)
	} else if len(out) == 0 {
		return nil, wikiErr
	}

	return out, nil
}

func searchPexels(ctx context.Context, apiKey, query, assetType string, limit int) ([]OpenAssetCandidate, error) {
	client := httpclient.Timeout(12*time.Second).Header("Authorization", apiKey).AcceptJSON()
	var out []OpenAssetCandidate
	if assetType == "video" {
		endpoint := fmt.Sprintf("https://api.pexels.com/videos/search?query=%s&per_page=%d", url.QueryEscape(query), limit)
		res, err := client.Get(ctx, endpoint)
		if err != nil || res.Status >= 400 {
			return nil, fmt.Errorf("pexels search failed")
		}
		var payload struct {
			Videos []struct {
				URL   string `json:"url"`
				Image string `json:"image"`
				User  struct {
					Name string `json:"name"`
				} `json:"user"`
				VideoFiles []struct {
					Link    string `json:"link"`
					Quality string `json:"quality"`
				} `json:"video_files"`
			} `json:"videos"`
		}
		if err := json.Unmarshal(res.Body, &payload); err != nil {
			return nil, err
		}
		for _, v := range payload.Videos {
			src := v.URL
			if len(v.VideoFiles) > 0 && v.VideoFiles[0].Link != "" {
				src = v.VideoFiles[0].Link
			}
			out = append(out, OpenAssetCandidate{
				Title:       fmt.Sprintf("%s clip by %s", query, v.User.Name),
				AssetType:   "video",
				SourceURL:   v.URL,
				PreviewURL:  v.Image,
				Creator:     v.User.Name,
				LicenseName: "Pexels Free License",
				Attribution: fmt.Sprintf("Video by %s on Pexels (%s)", v.User.Name, src),
				Source:      "pexels",
			})
		}
		return out, nil
	}

	endpoint := fmt.Sprintf("https://api.pexels.com/v1/search?query=%s&per_page=%d", url.QueryEscape(query), limit)
	res, err := client.Get(ctx, endpoint)
	if err != nil || res.Status >= 400 {
		return nil, fmt.Errorf("pexels photo search failed")
	}
	var payload struct {
		Photos []struct {
			URL          string `json:"url"`
			Alt          string `json:"alt"`
			Photographer string `json:"photographer"`
			Src          struct {
				Medium string `json:"medium"`
				Large  string `json:"large"`
			} `json:"src"`
		} `json:"photos"`
	}
	if err := json.Unmarshal(res.Body, &payload); err != nil {
		return nil, err
	}
	for _, ph := range payload.Photos {
		title := ph.Alt
		if title == "" {
			title = fmt.Sprintf("%s photo by %s", query, ph.Photographer)
		}
		out = append(out, OpenAssetCandidate{
			Title:       title,
			AssetType:   "image",
			SourceURL:   ph.URL,
			PreviewURL:  ph.Src.Medium,
			Creator:     ph.Photographer,
			LicenseName: "Pexels Free License",
			Attribution: fmt.Sprintf("Photo by %s on Pexels", ph.Photographer),
			Source:      "pexels",
		})
	}
	return out, nil
}

func searchWikimediaCommons(ctx context.Context, apiEndpoint, query, assetType string, limit int) ([]OpenAssetCandidate, error) {
	searchTerm := query
	if assetType == "audio" || assetType == "music" {
		searchTerm = query + " filetype:audio"
	} else if assetType == "video" {
		searchTerm = query + " filetype:video"
	}
	u := fmt.Sprintf(
		"%s?action=query&generator=search&gsrnamespace=6&gsrsearch=%s&gsrlimit=%d&prop=imageinfo&iiprop=url|extmetadata|mime&format=json&origin=*",
		strings.TrimRight(apiEndpoint, "/"),
		url.QueryEscape(searchTerm),
		limit,
	)
	res, err := httpclient.Timeout(12*time.Second).
		Header("User-Agent", "CreatorOS-Studio/1.0 (+https://github.com/creatoros)").
		AcceptJSON().
		Get(ctx, u)
	if err != nil {
		return nil, err
	}
	if res.Status >= 400 {
		return nil, fmt.Errorf("wikimedia returned HTTP %d", res.Status)
	}

	var payload struct {
		Query struct {
			Pages map[string]struct {
				Title     string `json:"title"`
				ImageInfo []struct {
					URL            string `json:"url"`
					DescriptionURL string `json:"descriptionurl"`
					MIME           string `json:"mime"`
					ExtMetadata    map[string]struct {
						Value any `json:"value"`
					} `json:"extmetadata"`
				} `json:"imageinfo"`
			} `json:"pages"`
		} `json:"query"`
	}
	if err := json.Unmarshal(res.Body, &payload); err != nil {
		return nil, err
	}

	var out []OpenAssetCandidate
	for _, page := range payload.Query.Pages {
		if len(page.ImageInfo) == 0 {
			continue
		}
		info := page.ImageInfo[0]
		srcURL := info.DescriptionURL
		if srcURL == "" {
			srcURL = info.URL
		}
		if srcURL == "" {
			continue
		}
		artist := stripHTML(metaString(info.ExtMetadata, "Artist"))
		if artist == "" {
			artist = "Wikimedia Commons Contributor"
		}
		license := stripHTML(metaString(info.ExtMetadata, "LicenseShortName"))
		if license == "" {
			license = "Creative Commons / Public Domain"
		}
		kind := assetType
		if strings.HasPrefix(info.MIME, "video/") {
			kind = "video"
		} else if strings.HasPrefix(info.MIME, "audio/") {
			kind = "audio"
		} else if strings.HasPrefix(info.MIME, "image/") {
			kind = "image"
		}
		cleanTitle := strings.TrimPrefix(page.Title, "File:")
		out = append(out, OpenAssetCandidate{
			Title:       cleanTitle,
			AssetType:   kind,
			SourceURL:   srcURL,
			PreviewURL:  info.URL,
			Creator:     truncate(artist, 120),
			LicenseName: truncate(license, 100),
			Attribution: fmt.Sprintf("%s by %s (%s)", cleanTitle, truncate(artist, 80), truncate(license, 60)),
			Source:      "wikimedia",
		})
	}
	return out, nil
}

func metaString(meta map[string]struct {
	Value any `json:"value"`
}, key string) string {
	entry, ok := meta[key]
	if !ok || entry.Value == nil {
		return ""
	}
	if s, ok := entry.Value.(string); ok {
		return s
	}
	return fmt.Sprint(entry.Value)
}

func signBody(secret string, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write(body)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

func stripHTML(in string) string {
	var b strings.Builder
	inTag := false
	for _, r := range in {
		switch r {
		case '<':
			inTag = true
		case '>':
			inTag = false
		default:
			if !inTag {
				b.WriteRune(r)
			}
		}
	}
	return strings.TrimSpace(b.String())
}

func ptrString(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func truncate(s string, maxLen int) string {
	s = strings.TrimSpace(s)
	if len(s) <= maxLen {
		return s
	}
	return s[:maxLen]
}
