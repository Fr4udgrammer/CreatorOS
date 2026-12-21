# n8n Upgrade Procedure

The project previously pinned n8n `1.85.4`. The Compose default is `1.123.109`, the latest 1.x bridge release, so the 2.x compatibility report can be reviewed before the major upgrade. n8n requires a staged upgrade to cross major versions. Do not set the Compose image to 3.x until the steps below are complete.

## Upgrade path

1. Back up the `n8n` PostgreSQL database and the `n8n_data` volume. Keep the `N8N_ENCRYPTION_KEY` unchanged; n8n needs it to read saved credentials.
2. Start the latest 1.x release (`1.123.109`) and review **Settings → Migration Report** for 2.x compatibility. Fix any findings before moving on.
3. Upgrade to the latest 2.x release (`2.50.12`) and review **Settings → Migration Report** for 3.x compatibility. Fix and save the affected workflows.
4. Take a fresh backup. Upgrade to stable 3.x (`3.6.4`) only after the 3.x report is clean or all remaining findings are explicitly accepted.
5. Confirm n8n starts, stored credentials can connect, and active workflows can run before enabling production automation again.

### PowerShell commands for each stage

Run these from the project root. The shell variable overrides the Compose default for that command session:

```powershell
$env:N8N_VERSION = '1.123.109'
docker compose pull n8n
docker compose up -d n8n
```

After checking the 2.x migration report, repeat with `$env:N8N_VERSION = '2.50.12'`. After checking the 3.x migration report and making a fresh backup, repeat with `$env:N8N_VERSION = '3.6.4'`.

After migration, set `N8N_VERSION=3.6.4` in `.env` to use the stable 3.x release. Rolling back the image alone does not reverse n8n database migrations; restore the matching database backup and `n8n_data` snapshot to roll back.
