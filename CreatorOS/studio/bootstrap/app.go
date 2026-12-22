package bootstrap

import (
	"net"
	"net/url"
	"os"
	"strings"

	laravel "go.laravel.com"
	"go.laravel.com/auth"
	"go.laravel.com/config"
	"go.laravel.com/db"
	"go.laravel.com/db/postgres"
	"go.laravel.com/inertia"
	"go.laravel.com/middleware"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/commands"
	"app/database/migrations"
	"app/database/schema"
	"app/database/seeders"
	"app/jobs"
	"app/listeners"
	"app/models"
	"app/resources"
	"app/routes"
	"app/services"
	"app/support/security"
)

func Options() laravel.Options {
	return laravel.Options{
		Configure: func(cfg *config.Config, env *config.Env) {
			if dbQueue, ok := cfg.Queue.Connections["database"]; ok {
				dbQueue.Table = env.String("DB_QUEUE_TABLE", "queue_jobs")
				cfg.Queue.Connections["database"] = dbQueue
			}
			if cfg.Queue.Failed.Table == "" || cfg.Queue.Failed.Table == "failed_jobs" {
				cfg.Queue.Failed.Table = env.String("DB_QUEUE_FAILED_TABLE", "failed_queue_jobs")
			}
		},
		Routes: laravel.Routes{
			Web:      routes.Web,
			API:      routes.API,
			Bare:     routes.Bare,
			Channels: routes.Channels,
			Health:   "/up",
		},
		Middleware: func(m *laravel.Middleware, cfg *config.Config) {
			m.Replace(middleware.TrustHosts{Hosts: trustedHosts(cfg)})
			m.Global.Append(security.SecurityHeaders())
			m.Web.Append(auth.Session[models.User]{})
			m.Web.Append(inertia.Middleware{
				Share:     share,
				ErrorPage: "Error",
			})
		},
		Users: []laravel.UserProvider{
			laravel.Users[models.User](models.Users{}),
		},
		Views: resources.Views,

		Drivers:    []db.Driver{postgres.Driver},
		Migrations: migrations.All,
		Schema:     schema.Dumps,
		Seeders:    seeders.All,

		Commands:  commands.All,
		Schedule:  commands.Schedule,
		Listeners: listeners.All,
		Jobs:      jobs.All,

		Services: laravel.BuildServices(services.New),
	}
}

func share(r *web.Request) (inertia.Props, error) {
	user := models.CurrentUser(r)
	activeJobs := []models.CreatorJob{}
	if user != nil {
		rows, err := model.Query[models.CreatorJob]().
			WhereEq("tenant_id", user.TenantID).
			WhereIn("status", []any{models.JobQueued, models.JobRunning}).
			Latest("created_at").
			Limit(5).
			Get(r)
		if err != nil {
			return nil, err
		}
		activeJobs = rows
	}
	return inertia.Props{
		"name":        config.From(r).App.Name,
		"auth.user":   user,
		"active_jobs": activeJobs,
	}, nil
}

func trustedHosts(cfg *config.Config) []string {
	seen := map[string]struct{}{}
	var hosts []string
	add := func(h string) {
		h = strings.ToLower(strings.TrimSpace(h))
		if h == "" {
			return
		}
		if _, ok := seen[h]; ok {
			return
		}
		seen[h] = struct{}{}
		hosts = append(hosts, h)
	}

	if parsed, err := url.Parse(cfg.App.URL); err == nil {
		if host := parsed.Hostname(); host != "" {
			add(host)
			if net.ParseIP(host) == nil && host != "localhost" {
				add("*." + host)
			}
		}
	}

	// Internal Docker Compose service hostname used by n8n workflows and plugins.
	add("api")

	if cfg.App.Env != config.Production {
		add("localhost")
		add("127.0.0.1")
	}

	for _, extra := range strings.Split(os.Getenv("TRUSTED_HOSTS"), ",") {
		add(extra)
	}

	return hosts
}
