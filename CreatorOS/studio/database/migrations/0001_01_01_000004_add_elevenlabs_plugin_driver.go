package migrations

import (
	"context"

	"go.laravel.com/db"
)

func addElevenLabsPluginDriver(ctx context.Context) error {
	_, err := db.Exec(ctx, `
ALTER TABLE plugins DROP CONSTRAINT IF EXISTS plugins_driver_check;
ALTER TABLE plugins ADD CONSTRAINT plugins_driver_check CHECK (driver IN (
  'hyperframes_brag', 'yt_dlp', 'ffmpeg', 'open_assets', 'elevenlabs', 'http_webhook'
));
`)
	return err
}
