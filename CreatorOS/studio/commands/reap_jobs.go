package commands

import (
	"context"

	"go.laravel.com/console"

	"app/actions"
)

type ReapJobs struct{}

func (*ReapJobs) Name() string { return "jobs:reap" }
func (*ReapJobs) Description() string {
	return "Re-queue or fail stale AI jobs left running across restarts"
}

func (*ReapJobs) Run(ctx context.Context, out *console.Console) error {
	count, err := actions.ReapStaleJobs(ctx)
	if err != nil {
		return err
	}
	out.Infof("Reaped %d stale job(s).", count)
	return nil
}
