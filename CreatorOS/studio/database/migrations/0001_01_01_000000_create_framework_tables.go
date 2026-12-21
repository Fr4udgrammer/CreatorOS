package migrations

import (
	"context"

	"go.laravel.com/cache"
	"go.laravel.com/queue"
	"go.laravel.com/schema"
)

func createFrameworkTables(ctx context.Context) error {
	if err := schema.Create(ctx, "sessions", func(table *schema.Blueprint) {
		table.String("id").Primary()
		table.String("user_id").Length(64).Nullable().Index()
		table.String("ip_address").Length(45).Nullable()
		table.Text("user_agent").Nullable()
		table.LongText("payload")
		table.Timestamp("last_activity").Index()
	}); err != nil {
		return err
	}

	if err := cache.CreateTables(ctx); err != nil {
		return err
	}

	return queue.CreateTables(ctx)
}
