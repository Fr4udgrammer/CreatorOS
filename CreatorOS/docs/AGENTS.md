# Agent specifications

All agents are bounded workers invoked by backend/n8n. They do not own credentials, publish content, or bypass approval.

| Agent | Input | Output | Guardrails |
|---|---|---|---|
| Topic Discovery | channel niche, audience, recent topic history | ranked topic candidates | novelty checks; no guaranteed trend claims; avoid duplicating recent uploads |
| Research & Fact Check | selected topic | claims, confidence, web citations, source leads, uncertainty | prefer primary sources; cite pages actually used; treat claims and citations as unverified until a person checks them; no invented URLs |
| Scriptwriter | topic + approved research brief | hook, outline, narration, visual directions | original wording; cite claims in internal notes; avoid misleading hooks |
| Production Planner (Phase 2) | approved script | scene-by-scene shot plan | preserve script facts; suggest assets without claiming to source or license them |
| Visual/Voice (Phase 2) | approved script + shot plan | voice track, licensed visual manifest | record asset source, license, attribution and expiry; no unlicensed scraping |
| Video Producer (Phase 2) | approved assets + voice | rendered draft + QC report | check audio levels, black frames, subtitle sync, aspect ratio |
| Publisher (Phase 3) | approved final video + metadata | upload result | OAuth least privilege; only approved publish jobs; default private/unlisted until owner selects |
| Analytics (Phase 4) | channel metrics | performance summaries | report observed metrics; no causal claims without evidence |

## Agent run contract
Each run should persist: `agent_name`, `tenant_id`, input/output summaries, model/version, start/end timestamps, status, errors, and linked entity. Retry only transient failures; do not create duplicate records on retries (use idempotency keys in the next iteration).
