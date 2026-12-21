package webflash

import (
	"errors"
	"net/http"
	"strings"

	"go.laravel.com/inertia"
	"go.laravel.com/web"
)

// FailAction flashes actionable domain errors (404, 409, 422, 503) back to the
// current Inertia page instead of replacing the workspace with a full-page error screen.
func FailAction(r *web.Request, err error) *web.Response {
	var wErr *web.Error
	if errors.As(err, &wErr) {
		switch wErr.Status {
		case http.StatusNotFound, http.StatusConflict, http.StatusUnprocessableEntity, http.StatusServiceUnavailable:
			msg := strings.TrimSpace(wErr.Message)
			if msg == "" {
				msg = http.StatusText(wErr.Status)
			}
			inertia.Flash(r, "error", msg)
			return web.Back()
		}
	}
	return web.Fail(err)
}
