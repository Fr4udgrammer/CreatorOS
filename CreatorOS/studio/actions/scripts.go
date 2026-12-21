package actions

import (
	"fmt"
	"strings"

	"app/models"
)

type DiffLine struct {
	Kind string `json:"kind"` // "equal" | "add" | "remove"
	Text string `json:"text"`
}

type ScriptDiff struct {
	BaseVersion    int        `json:"base_version"`
	TargetVersion  int        `json:"target_version"`
	TitleChanged   bool       `json:"title_changed"`
	HookChanged    bool       `json:"hook_changed"`
	NarrationLines []DiffLine `json:"narration_lines"`
}

func BuildScriptMarkdown(script models.Script, brief *models.ResearchBrief) string {
	duration := "N/A"
	if script.EstimatedDurationSeconds != nil {
		duration = fmt.Sprintf("%ds", *script.EstimatedDurationSeconds)
	}

	lines := []string{
		fmt.Sprintf("# %s", script.Title),
		"",
		fmt.Sprintf("- **Version**: %d", script.VersionNumber),
		fmt.Sprintf("- **Status**: %s", script.Status),
		fmt.Sprintf("- **Estimated Duration**: %s", duration),
		"",
		"## Hook",
		"",
		script.Hook,
		"",
		"## Outline",
		"",
	}

	for i, section := range script.Outline.V {
		lines = append(lines, fmt.Sprintf("%d. **%s** — %s", i+1, section.Heading, section.Purpose))
	}

	lines = append(lines, "", "## Narration", "", script.Narration, "")

	if len(script.VisualDirections.V) > 0 {
		lines = append(lines, "## Visual Directions", "")
		for _, vd := range script.VisualDirections.V {
			lines = append(lines, fmt.Sprintf("- **%s**: %s", vd.Section, vd.Visual))
		}
		lines = append(lines, "")
	}

	if brief != nil && len(brief.Citations.V) > 0 {
		lines = append(lines, "## Research Citations", "")
		for _, cite := range brief.Citations.V {
			title := cite.Title
			if title == "" {
				title = "Source"
			}
			lines = append(lines, fmt.Sprintf("- [%s](%s)", title, cite.URL))
		}
		lines = append(lines, "")
	}

	return strings.Join(lines, "\n")
}

func ComputeScriptDiff(base, target models.Script) ScriptDiff {
	a := strings.Split(base.Narration, "\n")
	b := strings.Split(target.Narration, "\n")

	m, n := len(a), len(b)
	dp := make([][]int, m+1)
	for i := range dp {
		dp[i] = make([]int, n+1)
	}
	for i := m - 1; i >= 0; i-- {
		for j := n - 1; j >= 0; j-- {
			if a[i] == b[j] {
				dp[i][j] = dp[i+1][j+1] + 1
			} else if dp[i+1][j] >= dp[i][j+1] {
				dp[i][j] = dp[i+1][j]
			} else {
				dp[i][j] = dp[i][j+1]
			}
		}
	}

	var diff []DiffLine
	i, j := 0, 0
	for i < m && j < n {
		if a[i] == b[j] {
			diff = append(diff, DiffLine{Kind: "equal", Text: a[i]})
			i++
			j++
		} else if dp[i+1][j] >= dp[i][j+1] {
			diff = append(diff, DiffLine{Kind: "remove", Text: a[i]})
			i++
		} else {
			diff = append(diff, DiffLine{Kind: "add", Text: b[j]})
			j++
		}
	}
	for ; i < m; i++ {
		diff = append(diff, DiffLine{Kind: "remove", Text: a[i]})
	}
	for ; j < n; j++ {
		diff = append(diff, DiffLine{Kind: "add", Text: b[j]})
	}

	return ScriptDiff{
		BaseVersion:    base.VersionNumber,
		TargetVersion:  target.VersionNumber,
		TitleChanged:   base.Title != target.Title,
		HookChanged:    base.Hook != target.Hook,
		NarrationLines: diff,
	}
}
