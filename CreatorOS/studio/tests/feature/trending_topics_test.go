package feature

import (
	"encoding/json"
	"strings"
	"testing"

	"go.laravel.com/httpclienttest"

	"app/ai"
	"app/database/factories"
	"app/tests"
)

func TestTrendingTopicsEndpointLiveAndFallback(t *testing.T) {
	ai.ResetTrendingCache()
	t.Cleanup(ai.ResetTrendingCache)

	client := tests.New(t)
	editor := client.Create(factories.User)

	// Unauthenticated request redirects to login
	client.Get("/topics/trending").AssertRedirect("/login")

	rssXML := `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:ht="https://trends.google.com/trending/rss">
  <channel>
    <item>
      <title>Fed interest rate decision</title>
      <ht:approx_traffic>200K+</ht:approx_traffic>
      <link>https://example.com/fed-rate</link>
      <ht:news_item>
        <ht:news_item_title>Stock market reacts to inflation report</ht:news_item_title>
        <ht:news_item_url>https://example.com/news</ht:news_item_url>
      </ht:news_item>
    </item>
    <item>
      <title>Stand-up comedy special goes viral</title>
      <ht:approx_traffic>50K+</ht:approx_traffic>
      <link>https://example.com/comedy</link>
    </item>
  </channel>
</rss>`

	wikiJSON := map[string]any{
		"mostread": map[string]any{
			"articles": []map[string]any{
				{
					"title":           "Roman_Empire",
					"normalizedtitle": "Roman Empire",
					"description":     "Post-Republican period of ancient Rome",
					"extract":         "Ancient Roman history and empire.",
					"views":           150000,
					"content_urls": map[string]any{
						"desktop": map[string]any{
							"page": "https://en.wikipedia.org/wiki/Roman_Empire",
						},
					},
				},
				{
					"title":           "Main_Page",
					"normalizedtitle": "Main Page",
					"views":           9999999,
				},
			},
		},
	}

	fakeHTTP := httpclienttest.New(client)
	fakeHTTP.Respond("trends.google.com/trending/rss", httpclienttest.Text(rssXML))
	fakeHTTP.Respond("en.wikipedia.org/api/rest_v1/feed/featured", httpclienttest.JSON(wikiJSON))

	// 1. All category returns live trends interleaved + curated niches
	res := client.ActingAs(&editor).Get("/topics/trending?category=all&limit=6&refresh=1").AssertOK()
	var allFeed ai.TrendingFeed
	if err := json.Unmarshal([]byte(res.Body), &allFeed); err != nil {
		t.Fatalf("failed to decode trending feed: %v", err)
	}
	if allFeed.LiveCount < 2 {
		t.Fatalf("expected at least 2 live items, got %d (%+v)", allFeed.LiveCount, allFeed.Suggestions)
	}
	for _, s := range allFeed.Suggestions {
		if s.Title == "Main Page" {
			t.Fatalf("expected Wikipedia Main_Page to be filtered out")
		}
		if len(s.Niche) < 3 || len(s.Niche) > 300 {
			t.Fatalf("niche prompt out of validation range: %q", s.Niche)
		}
	}

	// 2. Finance category surfaces the matching live Google Trend first
	finRes := client.ActingAs(&editor).Get("/topics/trending?category=finance&limit=4").AssertOK()
	var finFeed ai.TrendingFeed
	if err := json.Unmarshal([]byte(finRes.Body), &finFeed); err != nil {
		t.Fatalf("failed to decode finance feed: %v", err)
	}
	if len(finFeed.Suggestions) != 4 {
		t.Fatalf("expected 4 finance suggestions, got %d", len(finFeed.Suggestions))
	}
	if !finFeed.Suggestions[0].Live || !strings.Contains(finFeed.Suggestions[0].Title, "Fed interest rate") {
		t.Fatalf("expected live finance trend first, got %+v", finFeed.Suggestions[0])
	}

	// 3. History category surfaces Wikipedia Roman Empire first
	histRes := client.ActingAs(&editor).Get("/topics/trending?category=history&limit=4").AssertOK()
	var histFeed ai.TrendingFeed
	if err := json.Unmarshal([]byte(histRes.Body), &histFeed); err != nil {
		t.Fatalf("failed to decode history feed: %v", err)
	}
	if len(histFeed.Suggestions) != 4 {
		t.Fatalf("expected 4 history suggestions, got %d", len(histFeed.Suggestions))
	}
	if !histFeed.Suggestions[0].Live || histFeed.Suggestions[0].Title != "Roman Empire" {
		t.Fatalf("expected live history trend first, got %+v", histFeed.Suggestions[0])
	}

	// 4. Jokes category surfaces comedy live trend + curated jokes formats
	jokesRes := client.ActingAs(&editor).Get("/topics/trending?category=jokes&limit=4").AssertOK()
	var jokesFeed ai.TrendingFeed
	if err := json.Unmarshal([]byte(jokesRes.Body), &jokesFeed); err != nil {
		t.Fatalf("failed to decode jokes feed: %v", err)
	}
	if len(jokesFeed.Suggestions) != 4 {
		t.Fatalf("expected 4 jokes suggestions, got %d", len(jokesFeed.Suggestions))
	}
	if !jokesFeed.Suggestions[0].Live || !strings.Contains(strings.ToLower(jokesFeed.Suggestions[0].Title), "comedy") {
		t.Fatalf("expected live comedy trend first, got %+v", jokesFeed.Suggestions[0])
	}

	// 5. Upstream outage gracefully falls back to curated suggestions
	ai.ResetTrendingCache()
	failHTTP := httpclienttest.New(client)
	failHTTP.Respond("trends.google.com/trending/rss", httpclienttest.Status(500))
	failHTTP.Respond("en.wikipedia.org/api/rest_v1/feed/featured", httpclienttest.Status(500))
	fbRes := client.ActingAs(&editor).Get("/topics/trending?category=finance&limit=4&refresh=1").AssertOK()
	var fbFeed ai.TrendingFeed
	if err := json.Unmarshal([]byte(fbRes.Body), &fbFeed); err != nil {
		t.Fatalf("failed to decode fallback feed: %v", err)
	}
	if fbFeed.LiveCount != 0 || len(fbFeed.Suggestions) != 4 {
		t.Fatalf("expected 4 curated fallback items and 0 live, got live=%d len=%d", fbFeed.LiveCount, len(fbFeed.Suggestions))
	}
}
