package sessions

import (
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

type LoginForm struct {
	Email    string `json:"email" transform:"lowercase"`
	Password string `json:"password"`
	Remember bool   `json:"remember"`
}

func (f *LoginForm) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Email, rule.Required, rule.Email),
		rule.Field(&f.Password, rule.Required),
	)
}

func Create(r *web.Request) *web.Response {
	return inertia.Render("Auth/Login", inertia.Props{})
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[LoginForm]()
	if err != nil {
		return web.Fail(err)
	}

	if err := auth.Attempt(r, form.Email, form.Password, form.Remember); err != nil {
		return web.Fail(err)
	}

	if user := models.CurrentUser(r); user != nil {
		now := date.Now(r)
		_ = model.Update(r, user, db.Values{"last_login_at": now})

		uid := user.ID.String()
		entType := "user"
		_ = audit.Record(r, audit.Entry{
			TenantID:   user.TenantID,
			ActorType:  "user",
			ActorID:    &uid,
			ActorLabel: user.Email,
			Action:     "auth.login",
			EntityType: &entType,
			EntityID:   &uid,
			IPAddress:  audit.PtrString(r.IP()),
			RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
		})
	}

	return auth.RedirectIntendedRoute("dashboard")
}

func Destroy(r *web.Request) *web.Response {
	if user := models.CurrentUser(r); user != nil {
		uid := user.ID.String()
		entType := "user"
		_ = audit.Record(r, audit.Entry{
			TenantID:   user.TenantID,
			ActorType:  "user",
			ActorID:    &uid,
			ActorLabel: user.Email,
			Action:     "auth.logout",
			EntityType: &entType,
			EntityID:   &uid,
			IPAddress:  audit.PtrString(r.IP()),
			RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
		})
	}

	if err := auth.Logout(r); err != nil {
		return web.Fail(err)
	}
	return web.RedirectRoute("login")
}
