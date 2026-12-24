package migrations

import (
	"context"

	"go.laravel.com/db"
)

func addColabVideoPluginDriver(ctx context.Context) error {
	_, err := db.Exec(ctx, `
ALTER TABLE plugins DROP CONSTRAINT IF EXISTS plugins_driver_check;
ALTER TABLE plugins ADD CONSTRAINT plugins_driver_check CHECK (driver IN (
  'hyperframes_brag', 'yt_dlp', 'ffmpeg', 'open_assets', 'elevenlabs', 'colab_video', 'http_webhook'
));
`)
	return err
}
