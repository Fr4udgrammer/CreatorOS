package health

import (
	"net/http"

	"go.laravel.com/db"
	"go.laravel.com/web"
)

func Live(*web.Request) *web.Response {
	return web.JSON(map[string]any{
		"status":  "ok",
		"service": "creatoros-studio",
		"stack":   "laravel-go",
	})
}

func Ready(r *web.Request) *web.Response {
	if _, err := db.SelectOne[int](r, "SELECT 1"); err != nil {
		return web.JSON(map[string]any{
			"status": "error",
			"detail": "Database is not ready",
		}).WithStatus(http.StatusServiceUnavailable)
	}
	return web.JSON(map[string]any{
		"status":   "ok",
		"database": "ok",
		"service":  "creatoros-studio",
		"stack":    "laravel-go",
		"phase":    2,
		"stage":    "production-handoff",
	})
}
