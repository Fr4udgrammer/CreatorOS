package ops

import (
	"go.laravel.com/inertia"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

type PageQuery struct {
	Limit  int `json:"limit"`
	Offset int `json:"offset"`
}

func Page(r *web.Request) *web.Response {
	user := models.CurrentUser(r)

	jobsList, err := model.Query[models.CreatorJob]().
		WhereEq("tenant_id", user.TenantID).
		Latest("created_at").
		Limit(30).
		Get(r)
	if err != nil {
		return web.Fail(err)
	}

	runs, err := model.Query[models.AgentRun]().
		WhereEq("tenant_id", user.TenantID).
		Latest("started_at").
		Limit(30).
		Get(r)
	if err != nil {
		return web.Fail(err)
	}

	logs, err := model.Query[models.AuditLog]().
		WhereEq("tenant_id", user.TenantID).
		Latest("created_at").
		Limit(50).
		Get(r)
	if err != nil {
		return web.Fail(err)
	}

	var users []models.User
	var apiKeys []models.APIKey
	if user.IsAdmin() {
		users, err = model.Query[models.User]().
			WhereEq("tenant_id", user.TenantID).
			Oldest("created_at").
			Get(r)
		if err != nil {
			return web.Fail(err)
		}
		apiKeys, err = model.Query[models.APIKey]().
			WhereEq("tenant_id", user.TenantID).
			Latest("created_at").
			Get(r)
		if err != nil {
			return web.Fail(err)
		}
	}

	return inertia.Render("Ops/Index", inertia.Props{
		"jobs":       jobsList,
		"agent_runs": runs,
		"audit_logs": logs,
		"users":      users,
		"api_keys":   apiKeys,
	})
}

func AuditLogs(r *web.Request) *web.Response {
	q, err := r.Query[PageQuery]()
	if err != nil {
		return web.Fail(err)
	}
	limit := q.Limit
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	offset := q.Offset
	if offset < 0 {
		offset = 0
	}
	user := models.CurrentUser(r)
	rows, err := model.Query[models.AuditLog]().
		WhereEq("tenant_id", user.TenantID).
		Latest("created_at").
		Limit(limit).
		Offset(offset).
		Get(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"audit_logs": rows})
}

func AgentRuns(r *web.Request) *web.Response {
	q, err := r.Query[PageQuery]()
	if err != nil {
		return web.Fail(err)
	}
	limit := q.Limit
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	offset := q.Offset
	if offset < 0 {
		offset = 0
	}
	user := models.CurrentUser(r)
	rows, err := model.Query[models.AgentRun]().
		WhereEq("tenant_id", user.TenantID).
		Latest("started_at").
		Limit(limit).
		Offset(offset).
		Get(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"agent_runs": rows})
}
