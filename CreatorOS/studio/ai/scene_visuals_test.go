package ai

import (
	"fmt"
	"strings"
	"testing"

	"app/models"
)

func TestSanitizeSceneSVGAllowsCleanArtAndBlocksUnsafeMarkup(t *testing.T) {
	raw := "```svg\n<svg viewBox=\"0 0 540 960\">\n" +
		"<defs><linearGradient id=\"s1_g1\"><stop offset=\"0%\" stop-color=\"#fff\"/></linearGradient></defs>\n" +
		"<script>alert(1)</script>\n" +
		"<foreignObject><div>nope</div></foreignObject>\n" +
		"<image href=\"https://evil.example/a.png\"/>\n" +
		"<g onclick=\"evil()\">\n" +
		"  <rect x=\"10\" y=\"10\" width=\"100\" height=\"80\" fill=\"url(#s1_g1)\" stroke=\"#1f2328\"/>\n" +
		"  <circle cx=\"60\" cy=\"40\" r=\"20\" fill=\"#638464\"/>\n" +
		"  <path d=\"M20 70 Q60 90 100 70\" stroke=\"#1f2328\" fill=\"none\"/>\n" +
		"  <use href=\"#s1_g1\"/>\n" +
		"  <use xlink:href=\"https://evil.example/x.svg#foo\"/>\n" +
		"</g></svg>\n```"

	clean, err := SanitizeSceneSVG(raw)
	if err != nil {
		t.Fatalf("expected valid sanitized SVG, got err: %v", err)
	}
	for _, banned := range []string{"<script", "<foreignObject", "<image", "onclick", "evil.example", "<svg", "</svg>", "```"} {
		if strings.Contains(strings.ToLower(clean), strings.ToLower(banned)) {
			t.Fatalf("sanitized SVG still contains banned token %q: %s", banned, clean)
		}
	}
	for _, kept := range []string{"url(#s1_g1)", `href="#s1_g1"`, "<rect", "<circle", "<path"} {
		if !strings.Contains(clean, kept) {
			t.Fatalf("sanitized SVG dropped valid token %q: %s", kept, clean)
		}
	}

	if _, err := SanitizeSceneSVG("<rect x=\"0\" y=\"0\" width=\"1\" height=\"1\"/>"); err == nil {
		t.Fatal("expected sparse SVG to be rejected")
	}
	if _, err := SanitizeSceneSVG(""); err == nil {
		t.Fatal("expected empty SVG to be rejected")
	}
}

func TestShotNeedsVisualAndRetryClassification(t *testing.T) {
	done := models.ProductionShot{
		VisualSVG:    `<g><rect width="10" height="10"/><circle cx="5" cy="5" r="2"/><path d="M0 0 L10 10"/></g>`,
		VisualFormat: "landscape",
		VisualTone:   "cartoon",
	}
	if shotNeedsVisual(done, "landscape", "cartoon", false) {
		t.Fatal("expected completed matching scene not to need regeneration")
	}
	if !shotNeedsVisual(done, "landscape", "cartoon", true) {
		t.Fatal("expected force=true to trigger regeneration")
	}
	if !shotNeedsVisual(done, "vertical", "cartoon", false) {
		t.Fatal("expected format mismatch to trigger regeneration")
	}
	if !shotNeedsVisual(models.ProductionShot{}, "landscape", "cartoon", false) {
		t.Fatal("expected empty SVG to trigger regeneration")
	}

	if !isRetryableVisualErr(&TransientError{Message: "Gemini HTTP 503"}) {
		t.Fatal("expected TransientError to be retryable")
	}
	if !isRetryableVisualErr(fmt.Errorf("scene 1 invalid SVG: empty svg_markup")) {
		t.Fatal("expected empty svg_markup error to be retryable")
	}
	if isRetryableVisualErr(&PermanentError{Message: "invalid api key"}) {
		t.Fatal("expected PermanentError not to be retryable")
	}
}

func TestSavedArtDirectionAndReadyCountResume(t *testing.T) {
	shots := []models.ProductionShot{
		{
			VisualSVG:          `<g><rect width="10" height="10"/><circle cx="5" cy="5" r="2"/><path d="M0 0 L10 10"/></g>`,
			VisualFormat:       "landscape",
			VisualTone:         "cartoon",
			VisualArtDirection: "Detective Maya in navy trench coat, cool snowy Boulder palette.",
		},
		{
			VisualSVG:    `<g><rect width="10" height="10"/><circle cx="5" cy="5" r="2"/><path d="M0 0 L10 10"/></g>`,
			VisualFormat: "landscape",
			VisualTone:   "cartoon",
		},
		{
			// Pending scene (e.g. stopped here due to quota)
		},
	}

	if got := CountReadyVisuals(shots, "landscape", "cartoon"); got != 2 {
		t.Fatalf("expected 2 ready visuals, got %d", got)
	}
	if got := CountReadyVisuals(shots, "vertical", "cartoon"); got != 0 {
		t.Fatalf("expected 0 ready visuals for vertical format, got %d", got)
	}
	if got := savedArtDirection(shots, "landscape", "cartoon"); got != "Detective Maya in navy trench coat, cool snowy Boulder palette." {
		t.Fatalf("unexpected saved art direction: %q", got)
	}
	if got := savedArtDirection(shots, "vertical", "cartoon"); got != "" {
		t.Fatalf("expected empty art direction for mismatched format, got %q", got)
	}
}
