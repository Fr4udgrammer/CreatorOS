package ai

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"go.laravel.com/httpclient"

	"app/support/ssrf"
)

type TrendingCategory struct {
	Slug          string `json:"slug"`
	Label         string `json:"label"`
	Niche         string `json:"niche"`
	Audience      string `json:"audience"`
	StyleGuide    string `json:"style_guide,omitempty"`
	SuggestedName string `json:"suggested_name,omitempty"`
}

type TrendingSuggestion struct {
	Title    string `json:"title"`
	Niche    string `json:"niche"`
	Audience string `json:"audience"`
	Category string `json:"category"`
	Source   string `json:"source"`
	Live     bool   `json:"live"`
	Traffic  string `json:"traffic,omitempty"`
	URL      string `json:"url,omitempty"`
}

type TrendingFeed struct {
	Category    string               `json:"category"`
	Categories  []TrendingCategory   `json:"categories"`
	Suggestions []TrendingSuggestion `json:"suggestions"`
	LiveCount   int                  `json:"live_count"`
	UpdatedAt   time.Time            `json:"updated_at"`
}

var trendingCategories = []TrendingCategory{
	{
		Slug:     "all",
		Label:    "All",
		Niche:    "Trending explainers, finance, history, comedy, and tech",
		Audience: "Curious English-speaking adults",
	},
	{
		Slug:          "finance",
		Label:         "Finance",
		Niche:         "Personal finance, investing, and money explainers",
		Audience:      "Young adults and everyday earners",
		StyleGuide:    "Plain-English money math, concrete real-world examples, balanced risk notes, zero get-rich-quick hype.",
		SuggestedName: "Money Made Clear",
	},
	{
		Slug:          "jokes",
		Label:         "Jokes",
		Niche:         "Comedy, sharp jokes, and relatable humor shorts",
		Audience:      "English-speaking comedy fans",
		StyleGuide:    "Tight setup-punchline pacing, relatable everyday hooks, clean witty tone, strong visual timing.",
		SuggestedName: "Daily Punchline",
	},
	{
		Slug:          "history",
		Label:         "History",
		Niche:         "Untold history, empires, and turning-point stories",
		Audience:      "History buffs and curious adults",
		StyleGuide:    "Narrative-first storytelling, primary historical sources, clear timelines, grounded maps and visuals.",
		SuggestedName: "Hidden History",
	},
	{
		Slug:          "tech",
		Label:         "Tech & AI",
		Niche:         "AI tools, software, and future tech explainers",
		Audience:      "Tech enthusiasts and builders",
		StyleGuide:    "Clear visual metaphors, hands-on demos and benchmarks, hype-free takeaways, accurate terminology.",
		SuggestedName: "Tech Decoded",
	},
	{
		Slug:          "science",
		Label:         "Science",
		Niche:         "Space, physics, and surprising science breakthroughs",
		Audience:      "Curious English-speaking adults",
		StyleGuide:    "Primary papers first, intuitive analogies, honest uncertainty notes, crisp diagrams and animations.",
		SuggestedName: "Curious Science",
	},
	{
		Slug:          "psychology",
		Label:         "Psychology",
		Niche:         "Human behavior, habits, and cognitive biases",
		Audience:      "Self-improvement and psychology readers",
		StyleGuide:    "Evidence-based behavioral insights, relatable daily scenarios, empathetic tone, no pop-psych myths.",
		SuggestedName: "Mind Patterns",
	},
	{
		Slug:          "business",
		Label:         "Business",
		Niche:         "Startup stories, business models, and market shifts",
		Audience:      "Founders, professionals, and curious viewers",
		StyleGuide:    "Sharp unit-economics breakdowns, clear cause-and-effect arcs, verified numbers, neutral analysis.",
		SuggestedName: "Business Unpacked",
	},
	{
		Slug:          "mystery",
		Label:         "Mystery",
		Niche:         "Unsolved mysteries, strange events, and deep dives",
		Audience:      "Documentary and storytelling fans",
		StyleGuide:    "Measured documentary pacing, clearly separate facts from theories, respectful sourcing, atmospheric hooks.",
		SuggestedName: "Archive Mysteries",
	},
	{
		Slug:          "health",
		Label:         "Health",
		Niche:         "Sleep, nutrition, and evidence-based wellness tips",
		Audience:      "Health-conscious adults",
		StyleGuide:    "Peer-reviewed health guidance, practical daily habits, transparent caveats, zero miracle-cure claims.",
		SuggestedName: "Everyday Health Lab",
	},
}

var trendingCategoryBySlug = func() map[string]TrendingCategory {
	m := make(map[string]TrendingCategory, len(trendingCategories))
	for _, c := range trendingCategories {
		m[c.Slug] = c
	}
	return m
}()

var curatedTrendingByCategory = map[string][]TrendingSuggestion{
	"finance": {
		{
			Title:    "Paycheck-to-paycheck traps people miss",
			Niche:    "Personal finance: hidden paycheck-to-paycheck spending traps and simple fixes",
			Audience: "Young adults and everyday earners",
			Category: "finance",
			Source:   "Trending format",
		},
		{
			Title:    "Index funds vs. high-yield savings",
			Niche:    "Personal finance explainer comparing index funds and high-yield savings for beginners",
			Audience: "First-time investors in their 20s and 30s",
			Category: "finance",
			Source:   "Trending format",
		},
		{
			Title:    "Credit card points & fee myths",
			Niche:    "Finance breakdown: credit card rewards myths, interest math, and smart payoff habits",
			Audience: "Budget-conscious working adults",
			Category: "finance",
			Source:   "Trending format",
		},
		{
			Title:    "How inflation actually eats your cash",
			Niche:    "Money explainer on inflation, purchasing power, and protecting everyday savings",
			Audience: "Curious English-speaking adults",
			Category: "finance",
			Source:   "Trending format",
		},
	},
	"jokes": {
		{
			Title:    "Relatable office & remote work jokes",
			Niche:    "Comedy shorts: sharp, relatable jokes about office life, meetings, and remote work",
			Audience: "Working adults and comedy fans",
			Category: "jokes",
			Source:   "Trending format",
		},
		{
			Title:    "Quick-fire dad jokes & clever puns",
			Niche:    "Clean comedy: rapid-fire dad jokes, clever wordplay, and unexpected punchlines",
			Audience: "Family-friendly English-speaking comedy viewers",
			Category: "jokes",
			Source:   "Trending format",
		},
		{
			Title:    "Everyday tech & phone humor",
			Niche:    "Observational comedy and jokes about smartphones, AI assistants, and group chats",
			Audience: "Millennials, Gen Z, and tech-savvy comedy fans",
			Category: "jokes",
			Source:   "Trending format",
		},
		{
			Title:    "Dating & adulthood comedy skits",
			Niche:    "Short comedy scripts and punchy jokes about modern adulthood, errands, and budgeting",
			Audience: "Young adults who love relatable humor",
			Category: "jokes",
			Source:   "Trending format",
		},
	},
	"history": {
		{
			Title:    "Forgotten inventions that changed history",
			Niche:    "History storytelling: forgotten inventions and accidents that reshaped daily life",
			Audience: "History buffs and curious adults",
			Category: "history",
			Source:   "Trending format",
		},
		{
			Title:    "Bizarre laws & rules from ancient empires",
			Niche:    "Ancient history deep dive into surprising laws and everyday life in past empires",
			Audience: "Curious adults who love storytelling",
			Category: "history",
			Source:   "Trending format",
		},
		{
			Title:    "Moments that nearly changed the world",
			Niche:    "Turning-point history: close calls and overlooked decisions that altered global events",
			Audience: "Documentary and history enthusiasts",
			Category: "history",
			Source:   "Trending format",
		},
		{
			Title:    "How everyday food shaped empires",
			Niche:    "History explainer tracing how spices, coffee, or bread drove trade and empires",
			Audience: "Curious English-speaking adults",
			Category: "history",
			Source:   "Trending format",
		},
	},
	"tech": {
		{
			Title:    "AI agents people actually use daily",
			Niche:    "Tech & AI explainer: practical AI workflows and agents that save hours every week",
			Audience: "Tech enthusiasts, creators, and knowledge workers",
			Category: "tech",
			Source:   "Trending format",
		},
		{
			Title:    "Why modern apps feel slower than 2010",
			Niche:    "Software and tech explainer on bloat, cloud latency, and why apps feel sluggish",
			Audience: "Developers and curious everyday tech users",
			Category: "tech",
			Source:   "Trending format",
		},
		{
			Title:    "Cybersecurity scams to spot right now",
			Niche:    "Tech safety breakdown of modern phishing, voice cloning, and account takeover scams",
			Audience: "Everyday internet users and families",
			Category: "tech",
			Source:   "Trending format",
		},
	},
	"science": {
		{
			Title:    "Weird physics hiding in daily life",
			Niche:    "Science explainer revealing counterintuitive physics behind everyday objects",
			Audience: "Curious English-speaking adults",
			Category: "science",
			Source:   "Trending format",
		},
		{
			Title:    "Deep ocean discoveries & odd species",
			Niche:    "Science storytelling on recent deep-sea discoveries and extreme marine biology",
			Audience: "Nature and science documentary fans",
			Category: "science",
			Source:   "Trending format",
		},
		{
			Title:    "Space missions reshaping what we know",
			Niche:    "Astronomy and space explainer covering telescopes, exoplanets, and lunar missions",
			Audience: "Space fans and curious adults",
			Category: "science",
			Source:   "Trending format",
		},
	},
	"psychology": {
		{
			Title:    "Why your brain procrastinates on easy tasks",
			Niche:    "Psychology explainer on procrastination, dopamine loops, and practical habit shifts",
			Audience: "Students, professionals, and self-improvement viewers",
			Category: "psychology",
			Source:   "Trending format",
		},
		{
			Title:    "Cognitive biases marketers use on you",
			Niche:    "Behavioral psychology breakdown of anchoring, scarcity, and pricing bias in daily life",
			Audience: "Curious adults and consumers",
			Category: "psychology",
			Source:   "Trending format",
		},
		{
			Title:    "Subtle body language & conversation cues",
			Niche:    "Evidence-based psychology tips on listening, rapport, and everyday communication",
			Audience: "Young professionals and psychology readers",
			Category: "psychology",
			Source:   "Trending format",
		},
	},
	"business": {
		{
			Title:    "How small brands beat industry giants",
			Niche:    "Business case study explaining how challenger brands outsmart legacy competitors",
			Audience: "Founders, marketers, and business readers",
			Category: "business",
			Source:   "Trending format",
		},
		{
			Title:    "Hidden economics of subscription apps",
			Niche:    "Business model explainer on recurring revenue, churn, and subscription fatigue",
			Audience: "Founders, professionals, and curious viewers",
			Category: "business",
			Source:   "Trending format",
		},
		{
			Title:    "Why famous retail chains collapse",
			Niche:    "Business post-mortem analyzing debt, consumer shifts, and supply chain mistakes",
			Audience: "Business and finance enthusiasts",
			Category: "business",
			Source:   "Trending format",
		},
	},
	"mystery": {
		{
			Title:    "Unsolved disappearances with new clues",
			Niche:    "Documentary-style storytelling on famous historical mysteries and modern evidence",
			Audience: "Mystery and storytelling fans",
			Category: "mystery",
			Source:   "Trending format",
		},
		{
			Title:    "Unexplained radio signals & odd archives",
			Niche:    "Mystery explainer examining puzzling historical recordings and scientific theories",
			Audience: "Curious adults who enjoy deep dives",
			Category: "mystery",
			Source:   "Trending format",
		},
		{
			Title:    "Heists & con stories that sounded fake",
			Niche:    "True mystery narrative covering audacious historical heists and clever investigations",
			Audience: "Documentary and true-story fans",
			Category: "mystery",
			Source:   "Trending format",
		},
	},
	"health": {
		{
			Title:    "Simple sleep habits backed by research",
			Niche:    "Evidence-based health explainer on circadian rhythm, light, and deeper sleep",
			Audience: "Health-conscious working adults",
			Category: "health",
			Source:   "Trending format",
		},
		{
			Title:    "Nutrition myths doctors wish would fade",
			Niche:    "Practical nutrition and wellness explainer debunking viral diet misconceptions",
			Audience: "Adults looking for realistic health advice",
			Category: "health",
			Source:   "Trending format",
		},
		{
			Title:    "Desk posture & stress reset routines",
			Niche:    "Wellness tips for desk workers covering mobility, eye strain, and daily energy",
			Audience: "Remote workers and busy professionals",
			Category: "health",
			Source:   "Trending format",
		},
	},
}

var trendingCache struct {
	sync.RWMutex
	items     []TrendingSuggestion
	fetchedAt time.Time
}

const trendingCacheTTL = 15 * time.Minute

var categoryKeywordMatchers = []struct {
	slug     string
	keywords []string
}{
	{"finance", []string{"stock", "stocks", "market", "inflation", "bank", "fed ", "interest rate", "crypto", "bitcoin", "tax", "mortgage", "recession", "dollar", "tariff", "economy", "economic", "investing", "earnings", "salary", "debt", "bond", "etf", "nasdaq", "s&p"}},
	{"jokes", []string{"comedy", "comedian", "stand-up", "standup", "snl", "satire", "parody", "meme", "memes", "funny", "joke", "jokes", "humor", "roast", "prank", "sitcom", "late night"}},
	{"history", []string{"history", "historical", "ancient", "empire", "dynasty", "century", "war ", "wwii", "ww1", "medieval", "king ", "queen ", "archaeolog", "museum", "revolution", "treaty", "civilization", "roman", "egypt", "ottoman", "colonial"}},
	{"tech", []string{"ai ", "artificial intelligence", "openai", "gemini", "claude", "nvidia", "apple", "iphone", "google", "microsoft", "meta ", "software", "chip", "semiconductor", "robot", "cyber", "hack", "app ", "smartphone", "linux", "quantum"}},
	{"science", []string{"nasa", "space", "mars", "moon", "galaxy", "planet", "physics", "biology", "fossil", "species", "earthquake", "volcano", "climate", "telescope", "rocket", "asteroid", "solar", "quantum", "research study", "scientist"}},
	{"psychology", []string{"psychology", "mental health", "anxiety", "dopamine", "therapy", "memory", "habit", "burnout", "stress", "brain", "cognitive", "personality", "addiction", "sleep", "loneliness"}},
	{"business", []string{"ceo", "startup", "company", "merger", "acquisition", "layoff", "retail", "airline", "amazon", "tesla", "walmart", "brand", "ipo", "billion", "revenue", "supply chain", "business"}},
	{"mystery", []string{"mystery", "unsolved", "disappear", "missing", "investigation", "murder", "crime", "cold case", "heist", "spy", "conspiracy", "secret", "trial"}},
	{"health", []string{"health", "vaccine", "fda", "disease", "virus", "cancer", "heart", "diet", "nutrition", "protein", "fitness", "medicine", "drug", "doctor", "hospital", "sleep", "vitamin"}},
}

var nonSlugWikiPrefix = regexp.MustCompile(`^(Special|File|Wikipedia|Help|Portal|Template|Category|Talk):`)

func TrendingCategories() []TrendingCategory {
	out := make([]TrendingCategory, len(trendingCategories))
	copy(out, trendingCategories)
	return out
}

func ResetTrendingCache() {
	trendingCache.Lock()
	trendingCache.items = nil
	trendingCache.fetchedAt = time.Time{}
	trendingCache.Unlock()
}

func FetchTrendingSuggestions(ctx context.Context, category string, limit int, refresh bool) TrendingFeed {
	cat := strings.ToLower(strings.TrimSpace(category))
	if _, ok := trendingCategoryBySlug[cat]; !ok {
		cat = "all"
	}
	if limit <= 0 {
		limit = 6
	}
	if limit > 12 {
		limit = 12
	}

	liveItems, updatedAt := loadLiveTrending(ctx, refresh)

	var picked []TrendingSuggestion
	seen := make(map[string]struct{})
	add := func(s TrendingSuggestion) {
		if len(picked) >= limit {
			return
		}
		key := strings.ToLower(strings.TrimSpace(s.Title))
		if key == "" {
			return
		}
		if _, exists := seen[key]; exists {
			return
		}
		seen[key] = struct{}{}
		s.Niche = truncate(strings.TrimSpace(s.Niche), 260)
		s.Audience = truncate(strings.TrimSpace(s.Audience), 200)
		picked = append(picked, s)
	}

	liveCount := 0
	if cat == "all" {
		// Prioritize live trends across sources, then mix in popular curated niches.
		liveQuota := min(max(limit/2, 3), limit)
		for _, item := range liveItems {
			if liveCount >= liveQuota {
				break
			}
			before := len(picked)
			add(item)
			if len(picked) > before {
				liveCount++
			}
		}
		for _, nicheSlug := range []string{"finance", "jokes", "history", "tech", "science", "psychology", "business", "mystery", "health"} {
			if len(picked) >= limit {
				break
			}
			if list := curatedTrendingByCategory[nicheSlug]; len(list) > 0 {
				add(list[0])
			}
		}
	} else {
		for _, item := range liveItems {
			if item.Category == cat {
				before := len(picked)
				add(item)
				if len(picked) > before {
					liveCount++
				}
			}
		}
		for _, item := range curatedTrendingByCategory[cat] {
			add(item)
		}
	}

	return TrendingFeed{
		Category:    cat,
		Categories:  TrendingCategories(),
		Suggestions: picked,
		LiveCount:   liveCount,
		UpdatedAt:   updatedAt,
	}
}

func loadLiveTrending(ctx context.Context, refresh bool) ([]TrendingSuggestion, time.Time) {
	if !refresh {
		trendingCache.RLock()
		if len(trendingCache.items) > 0 && time.Since(trendingCache.fetchedAt) < trendingCacheTTL {
			items := make([]TrendingSuggestion, len(trendingCache.items))
			copy(items, trendingCache.items)
			ts := trendingCache.fetchedAt
			trendingCache.RUnlock()
			return items, ts
		}
		trendingCache.RUnlock()
	}

	var (
		wg        sync.WaitGroup
		gtItems   []TrendingSuggestion
		wikiItems []TrendingSuggestion
	)
	wg.Add(2)
	go func() {
		defer wg.Done()
		gtItems = fetchGoogleTrendsRSS(ctx, 18)
	}()
	go func() {
		defer wg.Done()
		wikiItems = fetchWikipediaMostRead(ctx, 18)
	}()
	wg.Wait()

	merged := make([]TrendingSuggestion, 0, len(gtItems)+len(wikiItems))
	// Interleave Google Trends and Wikipedia so "All" gets a balanced mix.
	maxLen := max(len(gtItems), len(wikiItems))
	seen := make(map[string]struct{})
	for i := range maxLen {
		if i < len(gtItems) {
			k := strings.ToLower(gtItems[i].Title)
			if _, ok := seen[k]; !ok {
				seen[k] = struct{}{}
				merged = append(merged, gtItems[i])
			}
		}
		if i < len(wikiItems) {
			k := strings.ToLower(wikiItems[i].Title)
			if _, ok := seen[k]; !ok {
				seen[k] = struct{}{}
				merged = append(merged, wikiItems[i])
			}
		}
	}

	now := time.Now().UTC()
	if len(merged) > 0 {
		trendingCache.Lock()
		trendingCache.items = merged
		trendingCache.fetchedAt = now
		trendingCache.Unlock()
	}
	return merged, now
}

func fetchGoogleTrendsRSS(ctx context.Context, maxItems int) []TrendingSuggestion {
	endpoint := "https://trends.google.com/trending/rss?geo=US"
	res, err := httpclient.Timeout(5*time.Second).
		Header("User-Agent", "CreatorOS-Studio/1.0").
		Get(ctx, endpoint)
	if err != nil || res.Status >= http.StatusBadRequest {
		return nil
	}

	var feed struct {
		Channel struct {
			Items []struct {
				Title         string `xml:"title"`
				ApproxTraffic string `xml:"approx_traffic"`
				Link          string `xml:"link"`
				NewsItems     []struct {
					Title string `xml:"news_item_title"`
					URL   string `xml:"news_item_url"`
				} `xml:"news_item"`
			} `xml:"item"`
		} `xml:"channel"`
	}
	if err := xml.Unmarshal(res.Body, &feed); err != nil {
		return nil
	}

	out := make([]TrendingSuggestion, 0, min(maxItems, len(feed.Channel.Items)))
	for _, item := range feed.Channel.Items {
		if len(out) >= maxItems {
			break
		}
		title := cleanHTMLText(item.Title)
		if title == "" {
			continue
		}
		contextHint := title
		sourceURL := strings.TrimSpace(item.Link)
		if len(item.NewsItems) > 0 {
			if newsTitle := cleanHTMLText(item.NewsItems[0].Title); newsTitle != "" {
				contextHint += " " + newsTitle
			}
			if sourceURL == "" {
				sourceURL = strings.TrimSpace(item.NewsItems[0].URL)
			}
		}
		if validURL, vErr := ssrf.ValidatePublicHTTPURL(sourceURL); vErr == nil {
			sourceURL = validURL
		} else {
			sourceURL = ""
		}

		catSlug := classifyTrendingTopic(contextHint)
		audience := "Curious English-speaking adults"
		if meta, ok := trendingCategoryBySlug[catSlug]; ok {
			audience = meta.Audience
		}
		nichePrompt := fmt.Sprintf("Trending now: %s — explain what happened, why it matters, and key takeaways", title)
		out = append(out, TrendingSuggestion{
			Title:    truncate(title, 80),
			Niche:    truncate(nichePrompt, 260),
			Audience: audience,
			Category: catSlug,
			Source:   "Google Trends",
			Live:     true,
			Traffic:  strings.TrimSpace(item.ApproxTraffic),
			URL:      sourceURL,
		})
	}
	return out
}

func fetchWikipediaMostRead(ctx context.Context, maxItems int) []TrendingSuggestion {
	targetDay := time.Now().UTC().Add(-24 * time.Hour)
	endpoint := fmt.Sprintf(
		"https://en.wikipedia.org/api/rest_v1/feed/featured/%04d/%02d/%02d",
		targetDay.Year(),
		targetDay.Month(),
		targetDay.Day(),
	)
	res, err := httpclient.Timeout(5*time.Second).
		Header("User-Agent", "CreatorOS-Studio/1.0").
		AcceptJSON().
		Get(ctx, endpoint)
	if err != nil || res.Status >= http.StatusBadRequest {
		return nil
	}

	var payload struct {
		MostRead struct {
			Articles []struct {
				Title           string `json:"title"`
				NormalizedTitle string `json:"normalizedtitle"`
				Description     string `json:"description"`
				Extract         string `json:"extract"`
				Views           int    `json:"views"`
				ContentURLs     struct {
					Desktop struct {
						Page string `json:"page"`
					} `json:"desktop"`
				} `json:"content_urls"`
			} `json:"articles"`
		} `json:"mostread"`
	}
	if err := json.Unmarshal(res.Body, &payload); err != nil {
		return nil
	}

	articles := payload.MostRead.Articles
	sort.SliceStable(articles, func(i, j int) bool {
		return articles[i].Views > articles[j].Views
	})

	out := make([]TrendingSuggestion, 0, min(maxItems, len(articles)))
	for _, art := range articles {
		if len(out) >= maxItems {
			break
		}
		rawTitle := strings.TrimSpace(art.Title)
		if rawTitle == "" || rawTitle == "Main_Page" || nonSlugWikiPrefix.MatchString(rawTitle) {
			continue
		}
		title := cleanHTMLText(art.NormalizedTitle)
		if title == "" {
			title = strings.ReplaceAll(rawTitle, "_", " ")
		}
		desc := cleanHTMLText(art.Description)
		lowerDesc := strings.ToLower(desc)
		if strings.Contains(lowerDesc, "wikimedia") || strings.Contains(lowerDesc, "disambiguation") || strings.Contains(lowerDesc, "list of ") {
			continue
		}

		sourceURL := strings.TrimSpace(art.ContentURLs.Desktop.Page)
		if validURL, vErr := ssrf.ValidatePublicHTTPURL(sourceURL); vErr == nil {
			sourceURL = validURL
		} else {
			sourceURL = ""
		}

		catSlug := classifyTrendingTopic(title + " " + desc + " " + art.Extract)
		audience := "Curious English-speaking adults"
		if meta, ok := trendingCategoryBySlug[catSlug]; ok {
			audience = meta.Audience
		}
		nichePrompt := fmt.Sprintf("Trending topic: %s", title)
		if desc != "" {
			nichePrompt = fmt.Sprintf("Trending topic: %s (%s) — story and key takeaways", title, desc)
		}
		var traffic string
		if art.Views >= 1000 {
			traffic = fmt.Sprintf("%dK views", art.Views/1000)
		}
		out = append(out, TrendingSuggestion{
			Title:    truncate(title, 80),
			Niche:    truncate(nichePrompt, 260),
			Audience: audience,
			Category: catSlug,
			Source:   "Wikipedia",
			Live:     true,
			Traffic:  traffic,
			URL:      sourceURL,
		})
	}
	return out
}

func classifyTrendingTopic(text string) string {
	low := " " + strings.ToLower(text) + " "
	bestSlug := "all"
	bestScore := 0
	for _, matcher := range categoryKeywordMatchers {
		score := 0
		for _, kw := range matcher.keywords {
			if strings.Contains(low, kw) {
				score++
			}
		}
		if score > bestScore {
			bestScore = score
			bestSlug = matcher.slug
		}
	}
	return bestSlug
}
