# Windows installation

1. Install Docker Desktop for Windows; enable WSL2 backend and ensure `docker compose version` works in PowerShell.
2. Prefer keeping the working copy inside the WSL Linux filesystem for heavy bind-mounted development; this Compose setup uses named volumes and can also be run from a normal Windows folder.
3. Extract CreatorOS. Copy `.env.example` to `.env`.
4. Set distinct random values for `N8N_ENCRYPTION_KEY` and `CREATOROS_API_KEY` in `.env`.
   ```powershell
   [Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Maximum 256 }))
   ```
   Run it separately for each value. Add your OpenAI API key to `.env`; keep `.env` private.
5. Start:
   ```powershell
   docker compose up -d --build
   ```
6. Check:
   ```powershell
   docker compose ps
   docker compose logs -f api
   ```
7. Stop without deleting data:
   ```powershell
   docker compose down
   ```
8. Destructive reset (deletes the CreatorOS SQLite database and n8n data volumes):
   ```powershell
   docker compose down -v
   ```
   Do not run the destructive reset if you need existing work.

Troubleshooting:
- Port conflict: change the host side of `127.0.0.1:8001:8000` or `127.0.0.1:5678:5678`.
- API cannot open its database: `docker compose logs api`; the SQLite file is initialized automatically on startup.
- OpenAI error: verify API key, model access and API billing.
