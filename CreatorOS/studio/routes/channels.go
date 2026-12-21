package routes

import (
	"go.laravel.com/auth"
	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/models"
)

func Channels(channel *routing.Channels) {
	channel.PrivateRequest("tenant.{tenant}", func(r *web.Request) (bool, error) {
		if auth.ID(r) == "" {
			return false, nil
		}
		user := models.CurrentUser(r)
		if user == nil || !user.IsActive {
			return false, nil
		}
		return user.TenantID.String() == r.PathValue("tenant"), nil
	})
}
