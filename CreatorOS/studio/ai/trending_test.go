package ai

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestClassifyTrendingTopic(t *testing.T) {
	cases := []struct {
		text string
		want string
	}{
		{"Fed interest rate decision shakes stock market and inflation", "finance"},
		{"Stand-up comedian drops hilarious new comedy special", "jokes"},
		{"Ancient Roman empire treaty discovered by archaeologists", "history"},
		{"OpenAI launches new artificial intelligence chip", "tech"},
		{"NASA space telescope spots distant galaxy planet", "science"},
		{"How dopamine habits fuel procrastination and anxiety", "psychology"},
		{"Startup CEO announces billion dollar retail acquisition", "business"},
		{"Unsolved cold case mystery gets new investigation", "mystery"},
		{"Doctor shares vaccine and nutrition sleep findings", "health"},
		{"Unrelated random phrase xyz", "all"},
	}
	for _, tc := range cases {
		got := classifyTrendingTopic(tc.text)
		if got != tc.want {
			t.Errorf("classifyTrendingTopic(%q) = %q, want %q", tc.text, got, tc.want)
		}
	}
}

func TestFetchTrendingSuggestionsCategoriesAndBounds(t *testing.T) {
	// Pre-populate cache with deterministic sample items so this unit test stays offline.
	trendingCache.Lock()
	trendingCache.items = []TrendingSuggestion{
		{
			Title:    "Fed interest rate decision",
			Niche:    "Trending now: Fed interest rate decision — explain what happened, why it matters, and key takeaways",
			Audience: "Young adults and everyday earners",
			Category: "finance",
			Source:   "Google Trends",
			Live:     true,
			Traffic:  "200K+",
		},
		{
			Title:    "Stand-up comedy special goes viral",
			Niche:    "Trending now: Stand-up comedy special goes viral — explain what happened, why it matters, and key takeaways",
			Audience: "English-speaking comedy fans",
			Category: "jokes",
			Source:   "Google Trends",
			Live:     true,
			Traffic:  "50K+",
		},
		{
			Title:    "Roman Empire",
			Niche:    "Trending topic: Roman Empire (Post-Republican period of ancient Rome) — story and key takeaways",
			Audience: "History buffs and curious adults",
			Category: "history",
			Source:   "Wikipedia",
			Live:     true,
			Traffic:  "150K views",
		},
	}
	trendingCache.fetchedAt = time.Now().UTC()
	trendingCache.Unlock()
	t.Cleanup(ResetTrendingCache)

	all := FetchTrendingSuggestions(context.Background(), "all", 6, false)
	if all.LiveCount != 3 || len(all.Suggestions) != 6 {
		t.Fatalf("expected 3 live and 6 total for all, got live=%d len=%d", all.LiveCount, len(all.Suggestions))
	}

	for _, cat := range []string{"finance", "jokes", "history"} {
		feed := FetchTrendingSuggestions(context.Background(), cat, 4, false)
		if feed.Category != cat || len(feed.Suggestions) != 4 {
			t.Fatalf("category %s: expected 4 suggestions, got %d", cat, len(feed.Suggestions))
		}
		if !feed.Suggestions[0].Live || feed.Suggestions[0].Category != cat {
			t.Fatalf("category %s: expected live item first, got %+v", cat, feed.Suggestions[0])
		}
		for _, s := range feed.Suggestions {
			if len(s.Niche) < 3 || len(s.Niche) > 300 {
				t.Fatalf("niche out of validation range: %q", s.Niche)
			}
			if len(s.Audience) > 300 {
				t.Fatalf("audience out of validation range: %q", s.Audience)
			}
		}
	}

	// Ensure JSON output matches frontend contract
	raw, err := json.Marshal(all)
	if err != nil {
		t.Fatalf("marshal error: %v", err)
	}
	for _, key := range []string{`"category"`, `"categories"`, `"suggestions"`, `"live_count"`, `"updated_at"`} {
		if !strings.Contains(string(raw), key) {
			t.Fatalf("expected JSON key %s in %s", key, string(raw))
		}
	}

	// Ensure every non-"all" category ships channel preset metadata
	for _, c := range all.Categories {
		if c.Slug == "all" {
			continue
		}
		if strings.TrimSpace(c.StyleGuide) == "" {
			t.Errorf("category %s missing style_guide", c.Slug)
		}
		if strings.TrimSpace(c.SuggestedName) == "" {
			t.Errorf("category %s missing suggested_name", c.Slug)
		}
	}
}
