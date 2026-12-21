package ai

import "app/models"

type GeneratedTopic struct {
	Title           string   `json:"title"`
	Angle           string   `json:"angle"`
	AudiencePromise *string  `json:"audience_promise"`
	Rationale       *string  `json:"rationale"`
	PriorityScore   *float64 `json:"priority_score"`
}

type TopicResults struct {
	Topics []GeneratedTopic `json:"topics"`
}

type ResearchResults struct {
	Summary          string                      `json:"summary"`
	KeyFacts         []models.ResearchFact       `json:"key_facts"`
	SourceLeads      []models.ResearchSourceLead `json:"source_leads"`
	UncertaintyNotes []string                    `json:"uncertainty_notes"`
}

type ScriptResults struct {
	Title                    string                        `json:"title"`
	Hook                     string                        `json:"hook"`
	Outline                  []models.ScriptOutlineSection `json:"outline"`
	Narration                string                        `json:"narration"`
	VisualDirections         []models.VisualDirection      `json:"visual_directions"`
	EstimatedDurationSeconds *int                          `json:"estimated_duration_seconds"`
}

type ProductionPlan struct {
	Shots []models.ProductionShot `json:"shots"`
}

type SceneVisualItem struct {
	SceneNumber   int    `json:"scene_number"`
	Summary       string `json:"summary"`
	BGTop         string `json:"bg_top"`
	BGBottom      string `json:"bg_bottom"`
	CaptionColor  string `json:"caption_color"`
	CaptionStroke string `json:"caption_stroke"`
	Motion        string `json:"motion"`
	SVGMarkup     string `json:"svg_markup"`
}

type SceneVisualBatch struct {
	ArtDirection string            `json:"art_direction"`
	Scenes       []SceneVisualItem `json:"scenes"`
}

type PingResult struct {
	OK bool `json:"ok"`
}

func schemaFor(target string) map[string]any {
	switch target {
	case "topics":
		return map[string]any{
			"type":                 "object",
			"additionalProperties": false,
			"required":             []string{"topics"},
			"properties": map[string]any{
				"topics": map[string]any{
					"type":     "array",
					"minItems": 1,
					"items": map[string]any{
						"type":                 "object",
						"additionalProperties": false,
						"required":             []string{"title", "angle", "audience_promise", "rationale", "priority_score"},
						"properties": map[string]any{
							"title":            map[string]any{"type": "string"},
							"angle":            map[string]any{"type": "string"},
							"audience_promise": map[string]any{"type": "string"},
							"rationale":        map[string]any{"type": "string"},
							"priority_score":   map[string]any{"type": "number"},
						},
					},
				},
			},
		}
	case "research":
		return map[string]any{
			"type":                 "object",
			"additionalProperties": false,
			"required":             []string{"summary", "key_facts", "source_leads", "uncertainty_notes"},
			"properties": map[string]any{
				"summary": map[string]any{"type": "string"},
				"key_facts": map[string]any{
					"type": "array",
					"items": map[string]any{
						"type":                 "object",
						"additionalProperties": false,
						"required":             []string{"claim", "confidence", "verification_needed", "suggested_primary_source"},
						"properties": map[string]any{
							"claim":                    map[string]any{"type": "string"},
							"confidence":               map[string]any{"type": "string", "enum": []string{"high", "medium", "low"}},
							"verification_needed":      map[string]any{"type": "boolean"},
							"suggested_primary_source": map[string]any{"type": "string"},
						},
					},
				},
				"source_leads": map[string]any{
					"type": "array",
					"items": map[string]any{
						"type":                 "object",
						"additionalProperties": false,
						"required":             []string{"publisher_or_institution", "search_query", "why_relevant"},
						"properties": map[string]any{
							"publisher_or_institution": map[string]any{"type": "string"},
							"search_query":             map[string]any{"type": "string"},
							"why_relevant":             map[string]any{"type": "string"},
						},
					},
				},
				"uncertainty_notes": map[string]any{
					"type":  "array",
					"items": map[string]any{"type": "string"},
				},
			},
		}
	case "script":
		return map[string]any{
			"type":                 "object",
			"additionalProperties": false,
			"required":             []string{"title", "hook", "outline", "narration", "visual_directions", "estimated_duration_seconds"},
			"properties": map[string]any{
				"title": map[string]any{"type": "string"},
				"hook":  map[string]any{"type": "string"},
				"outline": map[string]any{
					"type":     "array",
					"minItems": 1,
					"items": map[string]any{
						"type":                 "object",
						"additionalProperties": false,
						"required":             []string{"heading", "purpose"},
						"properties": map[string]any{
							"heading": map[string]any{"type": "string"},
							"purpose": map[string]any{"type": "string"},
						},
					},
				},
				"narration": map[string]any{"type": "string"},
				"visual_directions": map[string]any{
					"type": "array",
					"items": map[string]any{
						"type":                 "object",
						"additionalProperties": false,
						"required":             []string{"section", "visual"},
						"properties": map[string]any{
							"section": map[string]any{"type": "string"},
							"visual":  map[string]any{"type": "string"},
						},
					},
				},
				"estimated_duration_seconds": map[string]any{"type": "integer"},
			},
		}
	case "production":
		return map[string]any{
			"type":                 "object",
			"additionalProperties": false,
			"required":             []string{"shots"},
			"properties": map[string]any{
				"shots": map[string]any{
					"type":     "array",
					"minItems": 1,
					"items": map[string]any{
						"type":                 "object",
						"additionalProperties": false,
						"required":             []string{"section", "narration_cue", "visual_brief", "suggested_asset_type", "duration_seconds", "on_screen_text"},
						"properties": map[string]any{
							"section":              map[string]any{"type": "string"},
							"narration_cue":        map[string]any{"type": "string"},
							"visual_brief":         map[string]any{"type": "string"},
							"suggested_asset_type": map[string]any{"type": "string", "enum": []string{"video", "image", "graphic", "screen_recording", "animation"}},
							"duration_seconds":     map[string]any{"type": "integer"},
							"on_screen_text":       map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
						},
					},
				},
			},
		}
	case "scene_visuals":
		return map[string]any{
			"type":                 "object",
			"additionalProperties": false,
			"required":             []string{"art_direction", "scenes"},
			"properties": map[string]any{
				"art_direction": map[string]any{"type": "string"},
				"scenes": map[string]any{
					"type":     "array",
					"minItems": 1,
					"items": map[string]any{
						"type":                 "object",
						"additionalProperties": false,
						"required":             []string{"scene_number", "summary", "bg_top", "bg_bottom", "caption_color", "caption_stroke", "motion", "svg_markup"},
						"properties": map[string]any{
							"scene_number":   map[string]any{"type": "integer"},
							"summary":        map[string]any{"type": "string"},
							"bg_top":         map[string]any{"type": "string"},
							"bg_bottom":      map[string]any{"type": "string"},
							"caption_color":  map[string]any{"type": "string"},
							"caption_stroke": map[string]any{"type": "string"},
							"motion":         map[string]any{"type": "string", "enum": []string{"float", "zoom_in", "pan_left", "pan_right", "bounce", "subtle"}},
							"svg_markup":     map[string]any{"type": "string"},
						},
					},
				},
			},
		}
	default:
		return map[string]any{
			"type":                 "object",
			"additionalProperties": false,
			"required":             []string{"ok"},
			"properties": map[string]any{
				"ok": map[string]any{"type": "boolean"},
			},
		}
	}
}
