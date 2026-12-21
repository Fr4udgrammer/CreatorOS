package topics

import (
	"strings"

	"go.laravel.com/web"

	"app/ai"
)

type TrendingQuery struct {
	Category string `json:"category"`
	Limit    int    `json:"limit"`
	Refresh  string `json:"refresh"`
}

func Trending(r *web.Request) *web.Response {
	q, err := r.Query[TrendingQuery]()
	if err != nil {
		return web.Fail(err)
	}
	refreshFlag := strings.ToLower(strings.TrimSpace(q.Refresh))
	refresh := refreshFlag == "1" || refreshFlag == "true" || refreshFlag == "yes"
	feed := ai.FetchTrendingSuggestions(r, q.Category, q.Limit, refresh)
	return web.JSON(feed)
}
