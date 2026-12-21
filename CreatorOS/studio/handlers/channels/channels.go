package channels

import (
	"net/http"
	"strings"
	"uuid"

	"go.laravel.com/auth"
	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/inertia"
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
	"app/support/audit"
)

type StoreChannel struct {
	Name       string `json:"name"`
	Language   string `json:"language"`
	Niche      string `json:"niche"`
	Audience   string `json:"audience"`
	StyleGuide string `json:"style_guide"`
}

func (f *StoreChannel) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Min(2), rule.Max(160)),
		rule.Field(&f.Language, rule.Min(2), rule.Max(12)),
		rule.Field(&f.Niche, rule.Required, rule.Min(3), rule.Max(300)),
		rule.Field(&f.Audience, rule.Max(300)),
		rule.Field(&f.StyleGuide, rule.Max(4000)),
	)
}

type UpdateChannel struct {
	Name       validation.Sometimes[string] `json:"name"`
	Language   validation.Sometimes[string] `json:"language"`
	Niche      validation.Sometimes[string] `json:"niche"`
	Audience   validation.Sometimes[string] `json:"audience"`
	StyleGuide validation.Sometimes[string] `json:"style_guide"`
}

func (f *UpdateChannel) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Min(2), rule.Max(160)),
		rule.Field(&f.Language, rule.Required, rule.Min(2), rule.Max(12)),
		rule.Field(&f.Niche, rule.Required, rule.Min(3), rule.Max(300)),
		rule.Field(&f.Audience, rule.Max(300)),
		rule.Field(&f.StyleGuide, rule.Max(4000)),
	)
}

func Page(r *web.Request) *web.Response {
	user := models.CurrentUser(r)
	rows, err := listChannels(r, user.TenantID)
	if err != nil {
		return web.Fail(err)
	}
	bindingRows, err := model.Query[models.ChannelYouTubeBinding]().
		WhereEq("tenant_id", user.TenantID).
		Get(r)
	if err != nil {
		return web.Fail(err)
	}
	bindings := make([]models.PublicYouTubeBinding, 0, len(bindingRows))
	for _, b := range bindingRows {
		bindings = append(bindings, b.Public())
	}
	ytVideos, err := model.Query[models.YouTubeVideo]().
		WhereEq("tenant_id", user.TenantID).
		Latest("created_at").
		Limit(20).
		Get(r)
	if err != nil {
		return web.Fail(err)
	}
	return inertia.Render("Channels/Index", inertia.Props{
		"channels":         rows,
		"youtube_bindings": bindings,
		"youtube_videos":   ytVideos,
	})
}

func Index(r *web.Request) *web.Response {
	user := models.CurrentUser(r)
	rows, err := listChannels(r, user.TenantID)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"channels": rows})
}

func Store(r *web.Request) *web.Response {
	if _, err := createChannel(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Channel created.")
	return web.Back()
}

func StoreAPI(r *web.Request) *web.Response {
	ch, err := createChannel(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.Created(map[string]any{"channel": ch})
}

func Update(r *web.Request) *web.Response {
	if _, err := updateChannel(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Channel updated.")
	return web.Back()
}

func UpdateAPI(r *web.Request) *web.Response {
	ch, err := updateChannel(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"channel": ch})
}

func listChannels(r *web.Request, tenantID uuid.UUID) ([]models.Channel, error) {
	return model.Query[models.Channel]().
		WhereEq("tenant_id", tenantID).
		OrderBy("created_at").
		OrderBy("name").
		Get(r)
}

func createChannel(r *web.Request) (models.Channel, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.Channel{}, err
	}
	form, err := r.Validate[StoreChannel]()
	if err != nil {
		return models.Channel{}, err
	}

	lang := strings.TrimSpace(form.Language)
	if lang == "" {
		lang = "en"
	}
	user := models.CurrentUser(r)
	now := date.Now(r)
	ch := models.Channel{
		ID:         uuid.NewV7(),
		TenantID:   user.TenantID,
		Name:       strings.TrimSpace(form.Name),
		Language:   lang,
		Niche:      strings.TrimSpace(form.Niche),
		Audience:   strings.TrimSpace(form.Audience),
		StyleGuide: strings.TrimSpace(form.StyleGuide),
		CreatedAt:  now,
		UpdatedAt:  now,
	}
	if err := model.Create(r, &ch); err != nil {
		return models.Channel{}, err
	}

	act := audit.ActorFromContext(r, user)
	entType := "channel"
	entID := ch.ID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "channel.created",
		EntityType: &entType,
		EntityID:   &entID,
		Metadata:   map[string]any{"name": ch.Name},
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return ch, nil
}

func updateChannel(r *web.Request) (models.Channel, error) {
	if err := auth.Authorize(r, models.RequireEditor()); err != nil {
		return models.Channel{}, err
	}
	chID, err := uuid.Parse(r.PathValue("channel"))
	if err != nil {
		return models.Channel{}, &web.Error{Status: http.StatusNotFound, Message: "Channel not found"}
	}
	form, err := r.Validate[UpdateChannel]()
	if err != nil {
		return models.Channel{}, err
	}

	user := models.CurrentUser(r)
	current, err := model.Query[models.Channel]().
		WhereEq("id", chID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.Channel{}, &web.Error{Status: http.StatusNotFound, Message: "Channel not found"}
		}
		return models.Channel{}, err
	}

	values := db.Values{"updated_at": date.Now(r)}
	if form.Name.Present {
		values["name"] = strings.TrimSpace(form.Name.Value)
	}
	if form.Language.Present {
		values["language"] = strings.TrimSpace(form.Language.Value)
	}
	if form.Niche.Present {
		values["niche"] = strings.TrimSpace(form.Niche.Value)
	}
	if form.Audience.Present {
		values["audience"] = strings.TrimSpace(form.Audience.Value)
	}
	if form.StyleGuide.Present {
		values["style_guide"] = strings.TrimSpace(form.StyleGuide.Value)
	}

	if err := model.Update(r, &current, values); err != nil {
		return models.Channel{}, err
	}
	updated, err := model.Query[models.Channel]().WhereEq("id", chID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		return models.Channel{}, err
	}

	act := audit.ActorFromContext(r, user)
	entType := "channel"
	entID := chID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "channel.updated",
		EntityType: &entType,
		EntityID:   &entID,
		Metadata:   map[string]any{"name": updated.Name},
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return updated, nil
}
