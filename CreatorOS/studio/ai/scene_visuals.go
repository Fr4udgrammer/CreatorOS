package ai

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"sync"
	"time"
	"uuid"

	"app/models"
)

type SceneVisualRequest struct {
	TenantID         uuid.UUID
	ProjectID        uuid.UUID
	JobID            *uuid.UUID
	ProviderConfigID *uuid.UUID
	ModelName        string
	UseEnvFallback   bool
	Channel          models.Channel
	Topic            models.Topic
	Script           models.Script
	Shots            []models.ProductionShot
	Format           string // landscape | vertical | square
	Tone             string // cartoon | polished | cinematic | chaotic | default
	ForceRegenerate  bool
	// OnBatchSaved is invoked after each batch/retry applies valid SVG scenes so callers can checkpoint shot_plan.
	OnBatchSaved func(ctx context.Context, shots []models.ProductionShot, ready, total int) error
	// OnProgress emits short human-readable status updates for live job streaming.
	OnProgress func(ctx context.Context, message string)
}

type SceneVisualResult struct {
	Shots        []models.ProductionShot
	Generated    int
	ModelUsed    string
	ArtDirection string
}

var (
	svgCodeFenceRe      = regexp.MustCompile("(?is)^```(?:svg|xml|html)?\\s*|\\s*```$")
	svgXMLHeaderRe      = regexp.MustCompile(`(?is)<\?xml[^>]*\?>|<!doctype[^>]*>`)
	svgDangerousBlockRe = regexp.MustCompile(`(?is)<(script|foreignObject|iframe|object|embed|style|audio|video)\b[^>]*>.*?</(script|foreignObject|iframe|object|embed|style|audio|video)>`)
	svgSelfClosingBadRe = regexp.MustCompile(`(?is)<(script|foreignObject|iframe|object|embed|style|link|meta|image|audio|video)\b[^>]*/?>`)
	svgOuterTagOpenRe   = regexp.MustCompile(`(?is)^\s*<svg\b[^>]*>`)
	svgOuterTagCloseRe  = regexp.MustCompile(`(?is)</svg>\s*$`)
	svgEventAttrRe      = regexp.MustCompile(`(?is)\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)`)
	svgHrefAttrRe       = regexp.MustCompile(`(?is)\s+(?:xlink:)?href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))`)
	svgDrawElemRe       = regexp.MustCompile(`(?i)<(path|circle|ellipse|rect|line|polygon|polyline|text)\b`)
	hexColorRe          = regexp.MustCompile(`^#[0-9a-fA-F]{3,8}$`)
)

func canvasForFormat(format string) (int, int, string) {
	switch format {
	case "vertical":
		return 540, 960, "Keep main characters/props inside x=32..508, y=100..660. Leave y=690..850 clean for bold centered word captions."
	case "square":
		return 720, 720, "Keep main characters/props inside x=48..672, y=60..540. Leave y=565..670 clean for bold centered word captions."
	default:
		return 960, 540, "Keep main characters/props inside x=56..904, y=42..396. Leave y=416..504 clean for bold centered word captions."
	}
}

func toneArtBrief(tone string) string {
	switch tone {
	case "cartoon":
		return "Bright daylight 2D cartoon explainer illustration style (inspired by viral editorial comic reels): soft sky-blue/pastel daylight backgrounds, flat cream clouds or clean environmental backdrops, warm ground plane, thick crisp charcoal ink outlines (#1f2328, stroke-width 2.5–3.5, stroke-linecap/linejoin round), flat cel-shading, expressive full-body original characters, tactile hand-drawn documents/contracts/charts/signposts/diagrams with real labels & numbers from the script, bold visual metaphors (red X, sweeping arrows, lightbulbs, crowd silhouettes). Bold bright yellow captions (#ffe838) with dark outline (#14171a). Use original characters only — never copyrighted characters."
	case "polished":
		return "Crisp modern editorial vector illustration style: deep slate/teal harmonious backgrounds, clean geometric props, expressive stylized illustrated characters interacting with custom data diagrams, charts, timelines, and visual metaphors tailored to the topic. Bright mint/white captions with crisp dark outline."
	case "cinematic":
		return "Atmospheric illustrated storybook style: rich dramatic lighting gradients, layered foreground/midground/background silhouettes, expressive illustrated characters, custom props and visual diagrams matching the story mood. High-contrast warm captions with dark outline."
	case "chaotic":
		return "High-energy vibrant pop-comic vector illustration style: bold complementary palette, dynamic diagonal action lines, expressive exaggerated cartoon characters, punchy comic speech bubbles, props, and visual gags tailored to the narration. Bold yellow captions with crisp black outline."
	default:
		return "Clean minimalist editorial vector illustration style: soft neutral-warm palette, expressive original illustrated characters, crisp diagrams, icons, and visual metaphors matching each scene's narration. Clear high-contrast captions with dark outline."
	}
}

func SanitizeSceneSVG(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", fmt.Errorf("empty svg_markup")
	}
	s = svgCodeFenceRe.ReplaceAllString(s, "")
	s = svgXMLHeaderRe.ReplaceAllString(s, "")
	s = svgDangerousBlockRe.ReplaceAllString(s, "")
	s = svgSelfClosingBadRe.ReplaceAllString(s, "")
	s = strings.TrimSpace(s)
	s = svgOuterTagOpenRe.ReplaceAllString(s, "")
	s = svgOuterTagCloseRe.ReplaceAllString(s, "")
	s = svgEventAttrRe.ReplaceAllString(s, "")

	// Block any external or javascript: href/xlink:href references; keep internal #ids only.
	s = svgHrefAttrRe.ReplaceAllStringFunc(s, func(match string) string {
		sub := svgHrefAttrRe.FindStringSubmatch(match)
		val := ""
		if len(sub) >= 5 {
			for _, candidate := range []string{sub[2], sub[3], sub[4]} {
				if candidate != "" {
					val = strings.TrimSpace(candidate)
					break
				}
			}
		}
		if strings.HasPrefix(val, "#") {
			return match
		}
		return ""
	})

	// Reject any css url(http...) or data: references
	low := strings.ToLower(s)
	if strings.Contains(low, "javascript:") || strings.Contains(low, "url(http") || strings.Contains(low, "url('http") || strings.Contains(low, `url("http`) {
		return "", fmt.Errorf("svg_markup contains disallowed external url reference")
	}

	s = strings.TrimSpace(s)
	matches := svgDrawElemRe.FindAllString(s, -1)
	if len(matches) < 3 || len(s) < 120 {
		return "", fmt.Errorf("svg_markup is too sparse (%d primitives, %d bytes)", len(matches), len(s))
	}
	return s, nil
}

func normalizeHex(val, fallback string) string {
	v := strings.TrimSpace(val)
	if hexColorRe.MatchString(v) {
		return v
	}
	return fallback
}

func normalizeMotion(val string) string {
	switch strings.ToLower(strings.TrimSpace(val)) {
	case "float", "zoom_in", "pan_left", "pan_right", "bounce", "subtle":
		return strings.ToLower(strings.TrimSpace(val))
	default:
		return "float"
	}
}

func shotNeedsVisual(s models.ProductionShot, format, tone string, force bool) bool {
	return force ||
		strings.TrimSpace(s.VisualSVG) == "" ||
		s.VisualFormat != format ||
		s.VisualTone != tone
}

func savedArtDirection(shots []models.ProductionShot, format, tone string) string {
	for _, s := range shots {
		if !shotNeedsVisual(s, format, tone, false) && strings.TrimSpace(s.VisualArtDirection) != "" {
			return strings.TrimSpace(s.VisualArtDirection)
		}
	}
	return ""
}

func CountReadyVisuals(shots []models.ProductionShot, format, tone string) int {
	ready := 0
	for _, s := range shots {
		if !shotNeedsVisual(s, format, tone, false) {
			ready++
		}
	}
	return ready
}

func isRetryableVisualErr(err error) bool {
	if err == nil {
		return false
	}
	var transientErr *TransientError
	if errors.As(err, &transientErr) {
		return true
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "empty svg_markup") ||
		strings.Contains(msg, "invalid svg") ||
		strings.Contains(msg, "no matching scene") ||
		strings.Contains(msg, "http 503") ||
		strings.Contains(msg, "http 502") ||
		strings.Contains(msg, "http 504") ||
		strings.Contains(msg, "timeout")
}

func sleepWithContext(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return &CancelledError{Message: "Cancelled by user"}
	case <-t.C:
		return nil
	}
}

func GenerateSceneVisuals(ctx context.Context, req SceneVisualRequest) (SceneVisualResult, error) {
	shots := make([]models.ProductionShot, len(req.Shots))
	copy(shots, req.Shots)

	var pending []int
	for i, s := range shots {
		if shotNeedsVisual(s, req.Format, req.Tone, req.ForceRegenerate) {
			pending = append(pending, i)
		}
	}
	if len(pending) == 0 {
		return SceneVisualResult{Shots: shots, Generated: 0}, nil
	}

	vw, vh, safeGuide := canvasForFormat(req.Format)
	artStyle := toneArtBrief(req.Tone)

	defaultBGTop, defaultBGBot := "#8fb2c1", "#a6c4cf"
	defaultCap, defaultStroke := "#ffe838", "#14171a"
	if req.Tone == "polished" {
		defaultBGTop, defaultBGBot = "#0f2329", "#173640"
		defaultCap, defaultStroke = "#5eead4", "#061116"
	} else if req.Tone == "cinematic" {
		defaultBGTop, defaultBGBot = "#12101f", "#24172b"
		defaultCap, defaultStroke = "#ff5f96", "#09070f"
	} else if req.Tone == "chaotic" {
		defaultBGTop, defaultBGBot = "#201342", "#351e68"
		defaultCap, defaultStroke = "#fde047", "#110a24"
	} else if req.Tone == "default" {
		defaultBGTop, defaultBGBot = "#f4f1ea", "#e5dfd3"
		defaultCap, defaultStroke = "#ffe838", "#1f2328"
	}

	instructions := fmt.Sprintf(
		"You are the CreatorOS Visual Art Director & SVG Illustrator. "+
			"For EVERY scene requested, design and author a UNIQUE, ORIGINAL, richly illustrated inline SVG scene (viewBox=\"0 0 %d %d\") "+
			"containing custom characters, props, physical materials (documents, charts, objects, environments), and diagrams directly depicting that scene's narration and facts. "+
			"NEVER reuse generic placeholder templates. "+
			"Art direction style: %s "+
			"Composition rule: %s "+
			"Character consistency rule: If `art_direction` is empty, return a CONCISE 2-3 sentence recurring character & color bible in `art_direction`. If `art_direction` is already provided, follow it closely and return an empty string \"\" for `art_direction` to save output tokens for the SVG artwork. "+
			"CRITICAL: `svg_markup` MUST contain the complete non-empty inner SVG markup for every requested scene (never return an empty string). "+
			"Technical SVG rules: Output ONLY inner SVG markup (inside <g>...</g>, NO outer <svg> tag, NO markdown fences, NO <script>, NO <style>, NO <image>, NO <foreignObject>, NO external URLs, NO event handlers). "+
			"Use rich layered shapes (<path>, <rect>, <circle>, <ellipse>, <polygon>, <line>, <text>, and optional <defs><linearGradient id=\"g1\">...</linearGradient></defs> with unique scene-prefixed IDs like s1_g1). "+
			"Every scene should have 18–55 clean SVG primitives with expressive characters (eyes, brows, mouth, hair/accessories, torso, arms, legs, shadows), props/materials with real words or numbers from that scene, and clear visual hierarchy (no overlapping text!). "+
			"Prefer font-family=\"DejaVu Sans, sans-serif\" on <text> nodes. Return valid JSON matching the schema.",
		vw, vh, artStyle, safeGuide,
	)

	var mu sync.Mutex
	var artDirection string
	var modelUsed string
	generatedCount := 0
	totalShots := len(shots)

	readyCountLocked := func() int {
		ready := 0
		for _, s := range shots {
			if !shotNeedsVisual(s, req.Format, req.Tone, false) {
				ready++
			}
		}
		return ready
	}

	emitProgress := func(msg string) {
		if req.OnProgress != nil {
			pCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			defer cancel()
			req.OnProgress(pCtx, msg)
		}
	}

	checkpoint := func() error {
		mu.Lock()
		snapshot := make([]models.ProductionShot, len(shots))
		copy(snapshot, shots)
		ready := readyCountLocked()
		mu.Unlock()
		emitProgress(fmt.Sprintf("Generating visuals: %d/%d scenes ready", ready, totalShots))
		if req.OnBatchSaved != nil {
			saveCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
			defer cancel()
			return req.OnBatchSaved(saveCtx, snapshot, ready, totalShots)
		}
		return nil
	}

	if req.ForceRegenerate {
		// Clear existing visuals and checkpoint before regenerating so a mid-run quota error
		// leaves remaining scenes empty and cleanly resumable later.
		for i := range shots {
			shots[i].VisualSVG = ""
			shots[i].VisualSummary = ""
			shots[i].VisualBGTop = ""
			shots[i].VisualBGBottom = ""
			shots[i].VisualCaptionColor = ""
			shots[i].VisualCaptionStroke = ""
			shots[i].VisualMotion = ""
			shots[i].VisualFormat = ""
			shots[i].VisualTone = ""
			shots[i].VisualModel = ""
			shots[i].VisualArtDirection = ""
		}
		if err := checkpoint(); err != nil {
			return SceneVisualResult{}, err
		}
	} else {
		artDirection = savedArtDirection(shots, req.Format, req.Tone)
	}

	// Process 2 scenes per call for rich artwork without hitting LLM completion token limits.
	const batchSize = 2
	var batches [][]int
	for start := 0; start < len(pending); start += batchSize {
		end := min(start+batchSize, len(pending))
		batches = append(batches, pending[start:end])
	}

	emitProgress(fmt.Sprintf("Generating visuals: %d/%d scenes ready", totalShots-len(pending), totalShots))

	processBatch := func(batchCtx context.Context, batchIdxs []int) error {
		runBatchWithLocalRetry := func(idxs []int) error {
			var lastErr error
			for attempt := 0; attempt < 2; attempt++ {
				if batchCtx.Err() != nil {
					return &CancelledError{Message: "Cancelled by user"}
				}
				if attempt > 0 {
					emitProgress(fmt.Sprintf("Retrying scene batch (%v) after transient error…", oneBasedLabels(idxs)))
					if err := sleepWithContext(batchCtx, time.Duration(attempt)*2*time.Second); err != nil {
						return err
					}
				}
				mu.Lock()
				ad := artDirection
				mu.Unlock()

				applied, err := generateVisualBatch(batchCtx, req, shots, &mu, idxs, vw, vh, instructions, ad, &artDirection, &modelUsed, &generatedCount, defaultBGTop, defaultBGBot, defaultCap, defaultStroke)
				if applied > 0 {
					if saveErr := checkpoint(); saveErr != nil {
						return saveErr
					}
				}
				if err == nil {
					return nil
				}
				lastErr = err
				if !isRetryableVisualErr(err) {
					return err
				}
			}
			return lastErr
		}

		if err := runBatchWithLocalRetry(batchIdxs); err != nil {
			// If a 2-scene batch failed, retry each still-missing scene individually.
			if len(batchIdxs) > 1 && isRetryableVisualErr(err) {
				for _, singleIdx := range batchIdxs {
					mu.Lock()
					missing := shotNeedsVisual(shots[singleIdx], req.Format, req.Tone, false)
					mu.Unlock()
					if !missing {
						continue
					}
					if err2 := runBatchWithLocalRetry([]int{singleIdx}); err2 != nil {
						return err2
					}
				}
			} else {
				return err
			}
		}

		// Retry any single scene in the batch that returned invalid/empty SVG.
		for _, idx := range batchIdxs {
			mu.Lock()
			missing := shotNeedsVisual(shots[idx], req.Format, req.Tone, false)
			mu.Unlock()
			if missing {
				if err := runBatchWithLocalRetry([]int{idx}); err != nil {
					return err
				}
			}
		}
		return nil
	}

	// Run batch 1 sequentially when starting fresh to establish art_direction for character & palette consistency.
	remainingBatches := batches
	if artDirection == "" {
		if err := processBatch(ctx, batches[0]); err != nil {
			return SceneVisualResult{
				Shots:        shots,
				Generated:    generatedCount,
				ModelUsed:    modelUsed,
				ArtDirection: artDirection,
			}, err
		}
		remainingBatches = batches[1:]
	}

	// Run remaining batches with bounded concurrency (up to 3 in flight) to cut wall-clock latency ~3x.
	if len(remainingBatches) > 0 {
		const maxWorkers = 3
		waveCtx, cancelWave := context.WithCancel(ctx)
		defer cancelWave()

		jobsCh := make(chan []int, len(remainingBatches))
		for _, b := range remainingBatches {
			jobsCh <- b
		}
		close(jobsCh)

		var wg sync.WaitGroup
		var errMu sync.Mutex
		var firstErr error
		workers := min(maxWorkers, len(remainingBatches))
		for w := 0; w < workers; w++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for batchIdxs := range jobsCh {
					if waveCtx.Err() != nil {
						return
					}
					if err := processBatch(waveCtx, batchIdxs); err != nil {
						errMu.Lock()
						if firstErr == nil {
							firstErr = err
							cancelWave()
						}
						errMu.Unlock()
						return
					}
				}
			}()
		}
		wg.Wait()
		if firstErr != nil {
			return SceneVisualResult{
				Shots:        shots,
				Generated:    generatedCount,
				ModelUsed:    modelUsed,
				ArtDirection: artDirection,
			}, firstErr
		}
	}

	return SceneVisualResult{
		Shots:        shots,
		Generated:    generatedCount,
		ModelUsed:    modelUsed,
		ArtDirection: artDirection,
	}, nil
}

func oneBasedLabels(idxs []int) []int {
	out := make([]int, len(idxs))
	for i, v := range idxs {
		out[i] = v + 1
	}
	return out
}

func generateVisualBatch(
	ctx context.Context,
	req SceneVisualRequest,
	shots []models.ProductionShot,
	mu *sync.Mutex,
	batchIdxs []int,
	vw, vh int,
	instructions string,
	artDirectionInput string,
	artDirection *string,
	modelUsed *string,
	generatedCount *int,
	defaultBGTop, defaultBGBot, defaultCap, defaultStroke string,
) (int, error) {
	mu.Lock()
	scenePayloads := make([]map[string]any, 0, len(batchIdxs))
	for _, idx := range batchIdxs {
		s := shots[idx]
		scenePayloads = append(scenePayloads, map[string]any{
			"scene_number":   idx + 1,
			"section":        s.Section,
			"narration_cue":  s.NarrationCue,
			"visual_brief":   s.VisualBrief,
			"on_screen_text": s.OnScreenText,
			"asset_type":     s.SuggestedAssetType,
		})
	}
	totalScenes := len(shots)
	mu.Unlock()

	var batch SceneVisualBatch
	outcome, err := RunStructuredAgent(ctx, AgentRequest{
		TenantID:               req.TenantID,
		AgentName:              "Visual Art Director",
		EntityType:             "video_project",
		EntityID:               req.ProjectID,
		JobID:                  req.JobID,
		ProviderConfigID:       req.ProviderConfigID,
		ModelName:              req.ModelName,
		UseEnvironmentFallback: req.UseEnvFallback,
		SchemaName:             "scene_visuals",
		Instructions:           instructions,
		Payload: map[string]any{
			"channel": map[string]any{
				"name":        req.Channel.Name,
				"niche":       req.Channel.Niche,
				"audience":    req.Channel.Audience,
				"style_guide": req.Channel.StyleGuide,
			},
			"topic": map[string]any{
				"title": req.Topic.Title,
				"angle": req.Topic.Angle,
			},
			"script_title":  req.Script.Title,
			"format":        req.Format,
			"tone":          req.Tone,
			"viewbox":       fmt.Sprintf("0 0 %d %d", vw, vh),
			"total_scenes":  totalScenes,
			"art_direction": artDirectionInput,
			"scenes":        scenePayloads,
		},
		Target: &batch,
	})
	if err != nil {
		return 0, err
	}

	allowed := make(map[int]bool, len(batchIdxs))
	for _, idx := range batchIdxs {
		allowed[idx+1] = true
	}

	applied := 0
	var lastSanitizeErr error
	mu.Lock()
	if strings.TrimSpace(outcome.ModelUsed) != "" {
		*modelUsed = outcome.ModelUsed
	}
	if *artDirection == "" && strings.TrimSpace(batch.ArtDirection) != "" {
		*artDirection = strings.TrimSpace(batch.ArtDirection)
	}
	usedModel := *modelUsed
	for _, item := range batch.Scenes {
		if !allowed[item.SceneNumber] {
			continue
		}
		cleanSVG, sErr := SanitizeSceneSVG(item.SVGMarkup)
		if sErr != nil {
			lastSanitizeErr = fmt.Errorf("scene %d invalid SVG: %w", item.SceneNumber, sErr)
			continue
		}
		idx := item.SceneNumber - 1
		shots[idx].VisualSVG = cleanSVG
		shots[idx].VisualSummary = truncate(strings.TrimSpace(item.Summary), 280)
		shots[idx].VisualBGTop = normalizeHex(item.BGTop, defaultBGTop)
		shots[idx].VisualBGBottom = normalizeHex(item.BGBottom, defaultBGBot)
		shots[idx].VisualCaptionColor = normalizeHex(item.CaptionColor, defaultCap)
		shots[idx].VisualCaptionStroke = normalizeHex(item.CaptionStroke, defaultStroke)
		shots[idx].VisualMotion = normalizeMotion(item.Motion)
		shots[idx].VisualFormat = req.Format
		shots[idx].VisualTone = req.Tone
		shots[idx].VisualModel = usedModel
		if *artDirection != "" {
			shots[idx].VisualArtDirection = *artDirection
		}
		applied++
		*generatedCount++
	}
	mu.Unlock()

	if applied == 0 && lastSanitizeErr != nil {
		return 0, &TransientError{Message: fmt.Sprintf("AI visual generation returned unusable SVG: %v", lastSanitizeErr)}
	}
	if applied == 0 {
		return 0, &TransientError{Message: "AI visual generation returned no matching scene visuals"}
	}
	return applied, nil
}
