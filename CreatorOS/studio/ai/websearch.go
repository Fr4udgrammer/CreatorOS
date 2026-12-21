package ai

import (
	"context"
	"encoding/json"
	"fmt"
	"html"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"go.laravel.com/httpclient"

	"app/models"
	"app/support/ssrf"
)

type WebSearchResult struct {
	Title   string `json:"title"`
	URL     string `json:"url"`
	Snippet string `json:"snippet,omitempty"`
}

var (
	htmlTagRe    = regexp.MustCompile(`<[^>]+>`)
	whitespaceRe = regexp.MustCompile(`\s+`)
	nonWordRe    = regexp.MustCompile(`[^a-zA-Z0-9\-\s]+`)
)

var queryStopWords = map[string]bool{
	"a": true, "an": true, "the": true, "and": true, "or": true, "but": true,
	"of": true, "in": true, "on": true, "at": true, "to": true, "for": true,
	"with": true, "by": true, "from": true, "about": true, "into": true, "over": true,
	"why": true, "how": true, "what": true, "when": true, "where": true, "who": true,
	"your": true, "our": true, "their": true, "this": true, "that": true, "these": true,
	"is": true, "are": true, "was": true, "were": true, "be": true, "been": true,
	"do": true, "does": true, "did": true, "can": true, "could": true, "will": true,
	"hidden": true, "secret": true, "truth": true, "actually": true, "really": true,
	"explained": true, "guide": true, "look": true, "practical": true, "demystifying": true,
	"rather": true, "than": true, "just": true, "blaming": true, "inside": true,
}

// SearchWeb queries official, documented public JSON APIs (CrossRef scholarly works +
// Wikipedia REST v1 search) so OpenAI-compatible (Groq, OpenRouter, LM Studio) and Ollama
// models can produce grounded, web-cited research briefs without native provider search tools.
func SearchWeb(ctx context.Context, query string, maxResults int) ([]WebSearchResult, error) {
	cleanQuery := strings.TrimSpace(whitespaceRe.ReplaceAllString(query, " "))
	if cleanQuery == "" {
		return nil, &PermanentError{Message: "Web search query is empty"}
	}
	if len(cleanQuery) > 220 {
		cleanQuery = strings.TrimSpace(cleanQuery[:220])
	}
	if maxResults <= 0 || maxResults > 10 {
		maxResults = 6
	}

	var results []WebSearchResult
	seen := make(map[string]struct{})
	add := func(item WebSearchResult) {
		if len(results) >= maxResults {
			return
		}
		cleanURL, err := ssrf.ValidatePublicHTTPURL(item.URL)
		if err != nil || cleanURL == "" {
			return
		}
		if _, exists := seen[cleanURL]; exists {
			return
		}
		title := cleanHTMLText(item.Title)
		if title == "" {
			title = cleanURL
		}
		seen[cleanURL] = struct{}{}
		results = append(results, WebSearchResult{
			Title:   truncate(title, 200),
			URL:     cleanURL,
			Snippet: truncate(cleanHTMLText(item.Snippet), 400),
		})
	}

	// 1. Official CrossRef REST API (peer-reviewed papers & DOIs)
	crossrefQuota := max(maxResults/2, 3)
	crossrefItems, crossrefErr := searchCrossRef(ctx, cleanQuery, crossrefQuota)
	for _, item := range crossrefItems {
		add(item)
	}

	// 2. Official Wikipedia REST v1 page search using concise keywords for high precision
	wikiQuery := buildFocusedKeywordQuery(cleanQuery, 4)
	wikiItems, wikiErr := searchWikipediaREST(ctx, wikiQuery, maxResults-len(results))
	for _, item := range wikiItems {
		add(item)
	}

	// Retry Wikipedia with top 2-3 keywords if strict 4-keyword query returned nothing
	if len(wikiItems) == 0 && len(results) < maxResults {
		shorter := buildFocusedKeywordQuery(cleanQuery, 2)
		if shorter != "" && shorter != wikiQuery {
			if moreWiki, err := searchWikipediaREST(ctx, shorter, maxResults-len(results)); err == nil {
				for _, item := range moreWiki {
					add(item)
				}
			}
		}
	}

	if len(results) == 0 && crossrefErr != nil && wikiErr != nil {
		return nil, &TransientError{Message: fmt.Sprintf("Live web research lookup failed: %v", crossrefErr)}
	}

	return results, nil
}

func searchCrossRef(ctx context.Context, query string, maxResults int) ([]WebSearchResult, error) {
	if maxResults <= 0 {
		maxResults = 3
	}
	endpoint := fmt.Sprintf(
		"https://api.crossref.org/works?query=%s&rows=%d&select=DOI,title,URL,container-title,published",
		url.QueryEscape(query),
		maxResults,
	)
	res, err := httpclient.Timeout(12*time.Second).
		Header("User-Agent", "CreatorOS-Research/1.0").
		AcceptJSON().
		Get(ctx, endpoint)
	if err != nil {
		return nil, err
	}
	if res.Status >= http.StatusBadRequest {
		return nil, fmt.Errorf("CrossRef API returned HTTP %d", res.Status)
	}

	var parsed struct {
		Message struct {
			Items []struct {
				DOI            string   `json:"DOI"`
				Title          []string `json:"title"`
				URL            string   `json:"URL"`
				ContainerTitle []string `json:"container-title"`
				Published      *struct {
					DateParts [][]int `json:"date-parts"`
				} `json:"published"`
			} `json:"items"`
		} `json:"message"`
	}
	if err := json.Unmarshal(res.Body, &parsed); err != nil {
		return nil, err
	}

	results := make([]WebSearchResult, 0, len(parsed.Message.Items))
	for _, item := range parsed.Message.Items {
		if len(item.Title) == 0 || strings.TrimSpace(item.Title[0]) == "" {
			continue
		}
		targetURL := strings.TrimSpace(item.URL)
		if targetURL == "" && strings.TrimSpace(item.DOI) != "" {
			targetURL = "https://doi.org/" + strings.TrimSpace(item.DOI)
		}
		if targetURL == "" {
			continue
		}
		var meta []string
		if len(item.ContainerTitle) > 0 && strings.TrimSpace(item.ContainerTitle[0]) != "" {
			meta = append(meta, strings.TrimSpace(item.ContainerTitle[0]))
		}
		if item.Published != nil && len(item.Published.DateParts) > 0 && len(item.Published.DateParts[0]) > 0 {
			meta = append(meta, fmt.Sprintf("%d", item.Published.DateParts[0][0]))
		}
		if item.DOI != "" {
			meta = append(meta, "DOI: "+item.DOI)
		}
		results = append(results, WebSearchResult{
			Title:   item.Title[0],
			URL:     targetURL,
			Snippet: strings.Join(meta, " · "),
		})
	}
	return results, nil
}

func searchWikipediaREST(ctx context.Context, query string, maxResults int) ([]WebSearchResult, error) {
	if maxResults <= 0 {
		maxResults = 3
	}
	endpoint := fmt.Sprintf(
		"https://en.wikipedia.org/w/rest.php/v1/search/page?q=%s&limit=%d",
		url.QueryEscape(query),
		maxResults,
	)
	res, err := httpclient.Timeout(12*time.Second).
		Header("User-Agent", "CreatorOS-Research/1.0").
		AcceptJSON().
		Get(ctx, endpoint)
	if err != nil {
		return nil, err
	}
	if res.Status >= http.StatusBadRequest {
		return nil, fmt.Errorf("Wikipedia REST API returned HTTP %d", res.Status)
	}

	var parsed struct {
		Pages []struct {
			Key         string `json:"key"`
			Title       string `json:"title"`
			Description string `json:"description"`
			Excerpt     string `json:"excerpt"`
		} `json:"pages"`
	}
	if err := json.Unmarshal(res.Body, &parsed); err != nil {
		return nil, err
	}

	results := make([]WebSearchResult, 0, len(parsed.Pages))
	for _, page := range parsed.Pages {
		key := strings.TrimSpace(page.Key)
		if key == "" {
			key = strings.ReplaceAll(strings.TrimSpace(page.Title), " ", "_")
		}
		if key == "" {
			continue
		}
		snippet := cleanHTMLText(page.Excerpt)
		if desc := strings.TrimSpace(page.Description); desc != "" {
			if snippet != "" {
				snippet = desc + " — " + snippet
			} else {
				snippet = desc
			}
		}
		results = append(results, WebSearchResult{
			Title:   page.Title + " — Wikipedia",
			URL:     "https://en.wikipedia.org/wiki/" + url.PathEscape(key),
			Snippet: snippet,
		})
	}
	return results, nil
}

func buildFocusedKeywordQuery(raw string, maxWords int) string {
	cleaned := nonWordRe.ReplaceAllString(raw, " ")
	tokens := strings.Fields(cleaned)
	var picked []string
	seen := make(map[string]bool)
	for _, tok := range tokens {
		low := strings.ToLower(tok)
		if len(low) < 3 || queryStopWords[low] || seen[low] {
			continue
		}
		seen[low] = true
		picked = append(picked, tok)
		if len(picked) >= maxWords {
			break
		}
	}
	if len(picked) == 0 {
		return truncate(strings.TrimSpace(raw), 80)
	}
	return strings.Join(picked, " ")
}

func cleanHTMLText(raw string) string {
	noTags := htmlTagRe.ReplaceAllString(raw, " ")
	unescaped := html.UnescapeString(noTags)
	return strings.TrimSpace(whitespaceRe.ReplaceAllString(unescaped, " "))
}

func extractResearchSearchQuery(payload any, fallback string) string {
	encoded, err := json.Marshal(payload)
	if err == nil {
		var envelope struct {
			Topic *struct {
				Title string `json:"title"`
				Angle string `json:"angle"`
			} `json:"topic"`
		}
		if json.Unmarshal(encoded, &envelope) == nil && envelope.Topic != nil {
			title := strings.TrimSpace(envelope.Topic.Title)
			angle := strings.TrimSpace(envelope.Topic.Angle)
			if title != "" {
				// Combine concise title keywords with technical terms from angle (if any)
				titleKW := buildFocusedKeywordQuery(title, 5)
				angleKW := buildFocusedKeywordQuery(angle, 4)
				if angleKW != "" {
					return buildFocusedKeywordQuery(titleKW+" "+angleKW, 7)
				}
				return titleKW
			}
		}
	}
	return buildFocusedKeywordQuery(fallback, 6)
}

func citationsFromSearchResults(results []WebSearchResult) []models.Citation {
	out := make([]models.Citation, 0, len(results))
	for _, r := range results {
		out = append(out, models.Citation{
			Title: r.Title,
			URL:   r.URL,
		})
	}
	return out
}
