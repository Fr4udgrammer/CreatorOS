package plugins

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"go.laravel.com/db"
	"go.laravel.com/httpclient"
	"go.laravel.com/model"

	"app/models"
	"app/support/ssrf"
)

// ColabPollInterval controls how often CreatorOS polls Colab for video job progress.
// Exported as a variable so unit tests can use a short interval.
var ColabPollInterval = 4 * time.Second

type ColabVideoConfig struct {
	ModelName         string  `json:"model_name"`
	NumFrames         int     `json:"num_frames"`
	FPS               int     `json:"fps"`
	NumInferenceSteps int     `json:"num_inference_steps"`
	GuidanceScale     float64 `json:"guidance_scale"`
	Width             int     `json:"width"`
	Height            int     `json:"height"`
	LoopMode          string  `json:"loop_mode"`
}

type ColabClipRequest struct {
	Prompt            string  `json:"prompt"`
	NegativePrompt    string  `json:"negative_prompt,omitempty"`
	Width             int     `json:"width"`
	Height            int     `json:"height"`
	NumFrames         int     `json:"num_frames"`
	FPS               int     `json:"fps"`
	NumInferenceSteps int     `json:"num_inference_steps"`
	GuidanceScale     float64 `json:"guidance_scale"`
	Seed              *int    `json:"seed,omitempty"`
}

type ColabClipResult struct {
	JobID      string
	Model      string
	DurationMS int
	SizeBytes  int64
}

func SnapColabFrames(n int) int {
	if n < 9 {
		n = 9
	}
	if n > 129 {
		n = 129
	}
	k := int(math.Round(float64(n-1) / 4.0))
	if k < 2 {
		k = 2
	}
	return 4*k + 1
}

func SnapColabDim(v int) int {
	if v < 256 {
		v = 256
	}
	if v > 1280 {
		v = 1280
	}
	snapped := (v / 16) * 16
	if snapped < 256 {
		return 256
	}
	return snapped
}

func NormalizeColabVideoConfig(raw map[string]any) ColabVideoConfig {
	cfg := ColabVideoConfig{
		ModelName:         "HunyuanVideo",
		NumFrames:         25,
		FPS:               8,
		NumInferenceSteps: 20,
		GuidanceScale:     6.0,
		Width:             720,
		Height:            480,
		LoopMode:          "pingpong",
	}
	if raw == nil {
		return cfg
	}
	if s := strings.TrimSpace(cfgString(raw, "model_name")); s != "" {
		cfg.ModelName = s
	}
	if v, ok := cfgInt(raw, "num_frames"); ok && v > 0 {
		cfg.NumFrames = SnapColabFrames(v)
	}
	if v, ok := cfgInt(raw, "fps"); ok && v > 0 {
		if v < 4 {
			v = 4
		}
		if v > 30 {
			v = 30
		}
		cfg.FPS = v
	}
	if v, ok := cfgInt(raw, "num_inference_steps"); ok && v > 0 {
		if v < 5 {
			v = 5
		}
		if v > 60 {
			v = 60
		}
		cfg.NumInferenceSteps = v
	}
	if v, ok := cfgFloat(raw, "guidance_scale"); ok && v > 0 {
		if v < 1.0 {
			v = 1.0
		}
		if v > 20.0 {
			v = 20.0
		}
		cfg.GuidanceScale = v
	}
	if v, ok := cfgInt(raw, "width"); ok && v > 0 {
		cfg.Width = SnapColabDim(v)
	}
	if v, ok := cfgInt(raw, "height"); ok && v > 0 {
		cfg.Height = SnapColabDim(v)
	}
	if lm := strings.ToLower(strings.TrimSpace(cfgString(raw, "loop_mode"))); lm == "pingpong" || lm == "slowmo_loop" {
		cfg.LoopMode = lm
	}
	return cfg
}

func ResolveColabDimensions(cfg ColabVideoConfig, format string) (int, int) {
	w := SnapColabDim(cfg.Width)
	h := SnapColabDim(cfg.Height)
	switch strings.ToLower(strings.TrimSpace(format)) {
	case "vertical":
		if w > h {
			return h, w
		}
		return w, h
	case "square":
		side := min(w, h)
		if side < 480 {
			side = 480
		}
		side = SnapColabDim(side)
		return side, side
	default:
		if h > w {
			return h, w
		}
		return w, h
	}
}

func BuildColabScenePrompt(topicTitle, tone string, shot models.ProductionShot) string {
	styleHint := "cinematic lighting, smooth natural camera motion, high detail, clean visual storytelling, no text or watermarks"
	switch strings.ToLower(strings.TrimSpace(tone)) {
	case "cartoon":
		styleHint = "vibrant stylized 3D animated film look, expressive motion, soft studio lighting, smooth camera movement, no text or watermarks"
	case "cinematic":
		styleHint = "cinematic documentary footage, anamorphic depth of field, moody atmospheric lighting, slow tracking shot, 4k photorealistic, no text"
	case "chaotic":
		styleHint = "dynamic kinetic cinematography, energetic camera sweep, vivid high-contrast color grading, crisp motion, no text"
	case "polished":
		styleHint = "clean editorial commercial cinematography, crisp lighting, smooth dolly motion, modern aesthetic, no text or overlays"
	}

	parts := []string{}
	if brief := strings.TrimSpace(shot.VisualBrief); brief != "" {
		parts = append(parts, brief)
	} else if sec := strings.TrimSpace(shot.Section); sec != "" {
		parts = append(parts, sec)
	}
	if len(parts) == 0 && strings.TrimSpace(topicTitle) != "" {
		parts = append(parts, strings.TrimSpace(topicTitle))
	}
	if cue := strings.TrimSpace(shot.NarrationCue); cue != "" && len(strings.Join(parts, " ")) < 120 {
		parts = append(parts, "Context: "+truncate(cue, 160))
	}
	parts = append(parts, styleHint)
	return truncate(strings.Join(parts, ". "), 900)
}

func isNgrokEndpoint(raw string) bool {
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

func applyPluginTunnelHeaders(req *httpclient.Client, endpoint string) *httpclient.Client {
	if isNgrokEndpoint(endpoint) {
		return req.Header("ngrok-skip-browser-warning", "true")
	}
	return req
}

func healthCheckColabVideo(ctx context.Context, p models.Plugin, now time.Time, started time.Time) (map[string]any, error) {
	cleanBase, err := ssrf.ValidateProviderBaseURL(p.EndpointURL)
	if err != nil || cleanBase == "" {
		msg := "Colab tunnel URL is required (e.g. https://xxxx.trycloudflare.com)"
		_, _ = model.Query[models.Plugin]().WhereEq("id", p.ID).Update(ctx, db.Values{
			"last_health_status": "error",
			"last_health_error":  msg,
			"last_health_at":     now,
			"updated_at":         now,
		})
		return nil, fmt.Errorf("%s", msg)
	}

	healthURL := strings.TrimRight(cleanBase, "/") + "/health"
	req := applyPluginTunnelHeaders(httpclient.Timeout(15*time.Second).AcceptJSON(), cleanBase)
	if sec := ResolveSecret(ctx, p); sec != "" {
		req = req.Token(sec)
	}
	res, reqErr := req.Get(ctx, healthURL)
	latency := int(time.Since(started).Milliseconds())
	if reqErr != nil {
		msg := truncate(fmt.Sprintf("Colab server unreachable: %v", reqErr), 500)
		_, _ = model.Query[models.Plugin]().WhereEq("id", p.ID).Update(ctx, db.Values{
			"last_health_status": "error",
			"last_health_error":  msg,
			"last_health_at":     now,
			"updated_at":         now,
		})
		return nil, fmt.Errorf("%s", msg)
	}
	if res.Status >= 400 {
		msg := fmt.Sprintf("Colab server returned HTTP %d: %s", res.Status, truncate(string(res.Body), 300))
		_, _ = model.Query[models.Plugin]().WhereEq("id", p.ID).Update(ctx, db.Values{
			"last_health_status": "error",
			"last_health_error":  msg,
			"last_health_at":     now,
			"updated_at":         now,
		})
		return nil, fmt.Errorf("%s", msg)
	}

	var parsed map[string]any
	if err := json.Unmarshal(res.Body, &parsed); err != nil {
		msg := "Colab server /health did not return valid JSON (check that the tunnel is still running)"
		_, _ = model.Query[models.Plugin]().WhereEq("id", p.ID).Update(ctx, db.Values{
			"last_health_status": "error",
			"last_health_error":  msg,
			"last_health_at":     now,
			"updated_at":         now,
		})
		return nil, fmt.Errorf("%s", msg)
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
		"details":    parsed,
	}, nil
}

func GenerateColabVideoClip(
	ctx context.Context,
	p models.Plugin,
	reqPayload ColabClipRequest,
	destAbsPath string,
	onProgress func(step, totalSteps int, status string),
) (ColabClipResult, error) {
	cleanBase, err := ssrf.ValidateProviderBaseURL(p.EndpointURL)
	if err != nil || cleanBase == "" {
		return ColabClipResult{}, fmt.Errorf("invalid Colab Video Server URL: set your active tunnel URL in Plugins")
	}
	base := strings.TrimRight(cleanBase, "/")
	secret := ResolveSecret(ctx, p)

	makeClient := func(timeout time.Duration) *httpclient.Client {
		c := applyPluginTunnelHeaders(httpclient.Timeout(timeout), base)
		if secret != "" {
			c = c.Token(secret)
		}
		return c
	}

	started := time.Now()
	submitRes, err := makeClient(30*time.Second).AcceptJSON().JSON(reqPayload).Post(ctx, base+"/v1/videos/generations")
	if err != nil {
		return ColabClipResult{}, fmt.Errorf("could not submit video job to Colab server: %w", err)
	}
	if submitRes.Status >= 400 {
		return ColabClipResult{}, fmt.Errorf("Colab server rejected job (HTTP %d): %s", submitRes.Status, truncate(string(submitRes.Body), 400))
	}

	var submitBody struct {
		JobID  string `json:"job_id"`
		Status string `json:"status"`
		Model  string `json:"model"`
	}
	if err := json.Unmarshal(submitRes.Body, &submitBody); err != nil || strings.TrimSpace(submitBody.JobID) == "" {
		return ColabClipResult{}, fmt.Errorf("Colab server returned invalid job response: %s", truncate(string(submitRes.Body), 300))
	}
	jobID := strings.TrimSpace(submitBody.JobID)
	modelName := strings.TrimSpace(submitBody.Model)

	cancelRemote := func() {
		cCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		_, _ = makeClient(5*time.Second).AcceptJSON().Delete(cCtx, base+"/v1/videos/generations/"+url.PathEscape(jobID))
	}

	pollInterval := ColabPollInterval
	if pollInterval <= 0 {
		pollInterval = 4 * time.Second
	}

	consecutiveErrors := 0
	for {
		select {
		case <-ctx.Done():
			cancelRemote()
			return ColabClipResult{}, ctx.Err()
		default:
		}

		pollRes, pollErr := makeClient(20*time.Second).AcceptJSON().Get(ctx, base+"/v1/videos/generations/"+url.PathEscape(jobID))
		if pollErr != nil {
			consecutiveErrors++
			if consecutiveErrors >= 6 {
				return ColabClipResult{}, fmt.Errorf("lost connection to Colab server while polling job %s: %w", jobID, pollErr)
			}
			select {
			case <-ctx.Done():
				cancelRemote()
				return ColabClipResult{}, ctx.Err()
			case <-time.After(pollInterval):
				continue
			}
		}
		if pollRes.Status >= 500 || pollRes.Status == http.StatusTooManyRequests {
			consecutiveErrors++
			if consecutiveErrors >= 6 {
				return ColabClipResult{}, fmt.Errorf("Colab server error HTTP %d while polling job %s: %s", pollRes.Status, jobID, truncate(string(pollRes.Body), 300))
			}
			select {
			case <-ctx.Done():
				cancelRemote()
				return ColabClipResult{}, ctx.Err()
			case <-time.After(pollInterval):
				continue
			}
		}
		consecutiveErrors = 0

		if pollRes.Status >= 400 {
			return ColabClipResult{}, fmt.Errorf("Colab poll returned HTTP %d: %s", pollRes.Status, truncate(string(pollRes.Body), 300))
		}

		var st struct {
			Status     string  `json:"status"`
			Step       int     `json:"step"`
			TotalSteps int     `json:"total_steps"`
			Progress   float64 `json:"progress"`
			Error      string  `json:"error"`
			Model      string  `json:"model"`
		}
		if err := json.Unmarshal(pollRes.Body, &st); err != nil {
			return ColabClipResult{}, fmt.Errorf("Colab poll returned invalid JSON: %w", err)
		}
		if strings.TrimSpace(st.Model) != "" {
			modelName = strings.TrimSpace(st.Model)
		}
		if onProgress != nil {
			totalSteps := st.TotalSteps
			if totalSteps <= 0 {
				totalSteps = reqPayload.NumInferenceSteps
			}
			onProgress(st.Step, totalSteps, st.Status)
		}

		switch strings.ToLower(strings.TrimSpace(st.Status)) {
		case "succeeded", "completed":
			goto download
		case "failed", "error":
			errMsg := strings.TrimSpace(st.Error)
			if errMsg == "" {
				errMsg = "Colab video generation failed"
			}
			return ColabClipResult{}, fmt.Errorf("Colab generation failed: %s", errMsg)
		case "cancelled":
			return ColabClipResult{}, context.Canceled
		}

		select {
		case <-ctx.Done():
			cancelRemote()
			return ColabClipResult{}, ctx.Err()
		case <-time.After(pollInterval):
		}
	}

download:
	dlRes, err := makeClient(2*time.Minute).Get(ctx, base+"/v1/videos/generations/"+url.PathEscape(jobID)+"/download")
	if err != nil {
		return ColabClipResult{}, fmt.Errorf("could not download generated clip from Colab: %w", err)
	}
	if dlRes.Status >= 400 {
		return ColabClipResult{}, fmt.Errorf("Colab download returned HTTP %d: %s", dlRes.Status, truncate(string(dlRes.Body), 300))
	}
	if len(dlRes.Body) < 1024 {
		return ColabClipResult{}, fmt.Errorf("Colab downloaded clip is unexpectedly small (%d bytes)", len(dlRes.Body))
	}

	if err := os.MkdirAll(filepath.Dir(destAbsPath), 0o755); err != nil {
		return ColabClipResult{}, fmt.Errorf("could not create clip output directory: %w", err)
	}
	tmpPath := destAbsPath + ".tmp"
	if err := os.WriteFile(tmpPath, dlRes.Body, 0o644); err != nil {
		return ColabClipResult{}, fmt.Errorf("could not write clip temp file: %w", err)
	}
	if err := os.Rename(tmpPath, destAbsPath); err != nil {
		_ = os.Remove(tmpPath)
		return ColabClipResult{}, fmt.Errorf("could not save clip file: %w", err)
	}

	return ColabClipResult{
		JobID:      jobID,
		Model:      modelName,
		DurationMS: int(time.Since(started).Milliseconds()),
		SizeBytes:  int64(len(dlRes.Body)),
	}, nil
}

func cfgString(m map[string]any, key string) string {
	v, ok := m[key]
	if !ok || v == nil {
		return ""
	}
	if s, ok := v.(string); ok {
		return s
	}
	return fmt.Sprint(v)
}

func cfgInt(m map[string]any, key string) (int, bool) {
	v, ok := m[key]
	if !ok || v == nil {
		return 0, false
	}
	switch t := v.(type) {
	case int:
		return t, true
	case int64:
		return int(t), true
	case float64:
		return int(math.Round(t)), true
	case string:
		if parsed, err := strconv.Atoi(strings.TrimSpace(t)); err == nil {
			return parsed, true
		}
	}
	return 0, false
}

func cfgFloat(m map[string]any, key string) (float64, bool) {
	v, ok := m[key]
	if !ok || v == nil {
		return 0, false
	}
	switch t := v.(type) {
	case float64:
		return t, true
	case int:
		return float64(t), true
	case int64:
		return float64(t), true
	case string:
		if parsed, err := strconv.ParseFloat(strings.TrimSpace(t), 64); err == nil {
			return parsed, true
		}
	}
	return 0, false
}
