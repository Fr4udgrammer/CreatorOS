package migrations

import "go.laravel.com/db"

var All = []db.Migration{
	{Name: "0001_01_01_000000_create_framework_tables", Run: createFrameworkTables},
	{Name: "0001_01_01_000001_create_creatoros_schema", Run: createCreatorOSSchema},
	{Name: "0001_01_01_000002_create_integrations_and_plugins", Run: createIntegrationsAndPlugins},
	{Name: "0001_01_01_000003_add_provider_usage_limits", Run: addProviderUsageLimits},
	{Name: "0001_01_01_000004_add_elevenlabs_plugin_driver", Run: addElevenLabsPluginDriver},
	{Name: "0001_01_01_000005_add_colab_video_plugin_driver", Run: addColabVideoPluginDriver},
}
