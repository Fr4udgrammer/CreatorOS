package studio

import (
	"strings"
	"uuid"

	"go.laravel.com/inertia"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/handlers/topics"
	"app/models"
	"app/services"
)

type StudioQuery struct {
	ChannelID string `json:"channel"`
	TopicID   string `json:"topic"`
	View      string `json:"view"`
	Stage     string `json:"stage"`
	Q         string `json:"q"`
	Sort      string `json:"sort"`
	Page      int    `json:"page"`
}

func Index(r *web.Request) *web.Response {
	q, err := r.Query[StudioQuery]()
	if err != nil {
		return web.Fail(err)
	}
	user := models.CurrentUser(r)

	channelsList, err := model.Query[models.Channel]().
		WhereEq("tenant_id", user.TenantID).
		OrderBy("created_at").
		OrderBy("name").
		Get(r)
	if err != nil {
		return web.Fail(err)
	}

	providersRows, err := model.Query[models.AIProviderConfig]().
		WhereEq("tenant_id", user.TenantID).
		WhereEq("is_active", true).
		OrderByDesc("is_default").
		Latest("created_at").
		Get(r)
	if err != nil {
		return web.Fail(err)
	}
	providers := make([]models.PublicAIProvider, 0, len(providersRows))
	for _, p := range providersRows {
		providers = append(providers, p.Public())
	}

	var activeChannelID uuid.UUID
	if parsed, pErr := uuid.Parse(strings.TrimSpace(q.ChannelID)); pErr == nil {
		for _, ch := range channelsList {
			if ch.ID == parsed {
				activeChannelID = ch.ID
				break
			}
		}
	}
	if activeChannelID == uuid.Nil() && len(channelsList) > 0 {
		activeChannelID = channelsList[0].ID
	}

	view := q.View
	if view != "active" && view != "archived" && view != "all" {
		view = "active"
	}
	stage := q.Stage
	if stage != "idea" && stage != "researching" && stage != "researched" && stage != "scripted" {
		stage = "all"
	}
	if view == "archived" {
		stage = "all"
	}
	sort := q.Sort
	if sort != "score_desc" {
		sort = "newest"
	}
	page := q.Page
	if page < 1 {
		page = 1
	}
	perPage := 50
	offset := (page - 1) * perPage

	var topicRows []models.Topic
	totalTopics := 0
	if activeChannelID != uuid.Nil() {
		topicRows, totalTopics, err = topics.LoadList(r, user.TenantID, activeChannelID, topics.ListQuery{
			ChannelID: activeChannelID.String(),
			Limit:     perPage,
			Offset:    offset,
			View:      view,
			Stage:     stage,
			Q:         q.Q,
			Sort:      sort,
		})
		if err != nil {
			return web.Fail(err)
		}
	} else {
		topicRows = []models.Topic{}
	}

	var selectedDetail *topics.Detail
	if parsedTopic, pErr := uuid.Parse(strings.TrimSpace(q.TopicID)); pErr == nil {
		if d, dErr := topics.LoadDetail(r, user.TenantID, parsedTopic); dErr == nil {
			selectedDetail = d
		}
	}

	activeJobs, err := model.Query[models.CreatorJob]().
		WhereEq("tenant_id", user.TenantID).
		WhereIn("status", []any{models.JobQueued, models.JobRunning}).
		Latest("created_at").
		Limit(5).
		Get(r)
	if err != nil {
		return web.Fail(err)
	}

	svc := services.From(r)
	var envFallbackModel *string
	if svc.Settings.OpenAIAPIKey != "" {
		m := svc.Settings.OpenAIModel
		envFallbackModel = &m
	}

	var selectedChannelStr string
	var ytBinding *models.PublicYouTubeBinding
	if activeChannelID != uuid.Nil() {
		selectedChannelStr = activeChannelID.String()
		if b, bErr := model.Query[models.ChannelYouTubeBinding]().
			WhereEq("tenant_id", user.TenantID).
			WhereEq("channel_id", activeChannelID).
			First(r); bErr == nil {
			pub := b.Public()
			ytBinding = &pub
		}
	}

	pluginRows, err := model.Query[models.Plugin]().
		WhereEq("tenant_id", user.TenantID).
		WhereEq("is_enabled", true).
		OrderBy("category").
		OrderByDesc("is_default").
		Get(r)
	if err != nil {
		return web.Fail(err)
	}
	enabledPlugins := make([]models.PublicPlugin, 0, len(pluginRows))
	for _, p := range pluginRows {
		enabledPlugins = append(enabledPlugins, p.Public())
	}

	return inertia.Render("Studio/Index", inertia.Props{
		"channels":                channelsList,
		"providers":               providers,
		"plugins":                 enabledPlugins,
		"youtube_binding":         ytBinding,
		"env_fallback_configured": svc.Settings.OpenAIAPIKey != "",
		"env_fallback_model":      envFallbackModel,
		"topics":                  topicRows,
		"total_topics":            totalTopics,
		"selected_channel_id":     selectedChannelStr,
		"selected_detail":         selectedDetail,
		"active_jobs":             activeJobs,
		"filters": map[string]any{
			"view":     view,
			"stage":    stage,
			"q":        strings.TrimSpace(q.Q),
			"sort":     sort,
			"page":     page,
			"per_page": perPage,
		},
	})
}
