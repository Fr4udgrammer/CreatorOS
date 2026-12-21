import csv
import io
import json
from typing import Any, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Body, Depends, Header, HTTPException, Query, Request, Response

from app.config import get_settings
from app.db import db
from app.middleware import get_client_ip, limiter
from app.schemas.production import AssetRequest
from app.schemas.providers import JobTriggerRequest
from app.security import Principal, get_current_principal, require_roles
from app.services.audit import record_audit
from app.services.jobs import enqueue_job
from app.services.openai_service import resolve_provider_config

router = APIRouter(prefix="/api/v1", tags=["production"])


def _sync_project_readiness(conn: Any, tenant_id: str, project_id: str) -> str:
    project = conn.execute(
        "SELECT status, shot_plan FROM video_projects WHERE id = %s AND tenant_id = %s",
        (project_id, tenant_id),
    ).fetchone()
    if not project or project["status"] not in {"planning", "assets_pending", "ready_to_render"}:
        return project["status"] if project else "planning"
    shot_plan = project.get("shot_plan") or []
    if not shot_plan:
        return project["status"]
    assets = conn.execute(
        "SELECT scene_number, license_status FROM assets WHERE project_id = %s AND tenant_id = %s",
        (project_id, tenant_id),
    ).fetchall()
    has_unverified = any(a["license_status"] in {"needs_review", "rejected"} for a in assets)
    verified_scenes = {a["scene_number"] for a in assets if a["license_status"] == "verified"}
    all_scenes_covered = all(scene in verified_scenes for scene in range(1, len(shot_plan) + 1))
    next_status = (
        "ready_to_render" if (assets and not has_unverified and all_scenes_covered) else "assets_pending"
    )
    if next_status != project["status"]:
        conn.execute(
            "UPDATE video_projects SET status = %s, updated_at = now() WHERE id = %s AND tenant_id = %s",
            (next_status, project_id, tenant_id),
        )
    return next_status


@router.post("/scripts/{script_id}/production-project")
def create_production_project(
    script_id: UUID,
    request: Request,
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    with db() as conn:
        script = conn.execute(
            "SELECT * FROM scripts WHERE id = %s AND tenant_id = %s",
            (str(script_id), principal.tenant_id),
        ).fetchone()
        if not script:
            raise HTTPException(status_code=404, detail="Script not found")
        if script["status"] != "approved":
            raise HTTPException(status_code=409, detail="Approve the script before starting production")
        project = conn.execute(
            "SELECT * FROM video_projects WHERE script_id = %s AND tenant_id = %s",
            (str(script_id), principal.tenant_id),
        ).fetchone()
        if not project:
            project = conn.execute(
                """
                INSERT INTO video_projects (id, tenant_id, topic_id, script_id, status)
                VALUES (%s, %s, %s, %s, 'planning')
                RETURNING *
                """,
                (str(uuid4()), principal.tenant_id, str(script["topic_id"]), str(script_id)),
            ).fetchone()
            assert project is not None
            record_audit(
                conn,
                tenant_id=principal.tenant_id,
                actor_type=principal.actor_type,
                actor_id=principal.actor_id,
                actor_label=principal.label,
                action="production.project_created",
                entity_type="video_project",
                entity_id=str(project["id"]),
                ip_address=get_client_ip(request),
                request_id=request.headers.get("x-request-id"),
            )
        assert project is not None
        project["assets"] = conn.execute(
            """
            SELECT * FROM assets
            WHERE project_id = %s AND tenant_id = %s
            ORDER BY scene_number, created_at
            """,
            (project["id"], principal.tenant_id),
        ).fetchall()
    return {"production_project": project}


@router.post("/video-projects/{project_id}/plan", status_code=202)
@limiter.limit(lambda: get_settings().rate_limit_ai)
def generate_production_plan(
    project_id: UUID,
    request: Request,
    response: Response,
    body: JobTriggerRequest | None = Body(default=None),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    with db() as conn:
        project = conn.execute(
            "SELECT * FROM video_projects WHERE id = %s AND tenant_id = %s",
            (str(project_id), principal.tenant_id),
        ).fetchone()
        if not project:
            raise HTTPException(status_code=404, detail="Production project not found")
        script = conn.execute(
            "SELECT id, status FROM scripts WHERE id = %s AND tenant_id = %s",
            (str(project["script_id"]), principal.tenant_id),
        ).fetchone()
        if not script or script["status"] != "approved":
            raise HTTPException(status_code=409, detail="Production planning requires an approved script")
        if project["shot_plan"]:
            response.status_code = 200
            project["assets"] = conn.execute(
                """
                SELECT * FROM assets
                WHERE project_id = %s AND tenant_id = %s
                ORDER BY scene_number, created_at
                """,
                (str(project_id), principal.tenant_id),
            ).fetchall()
            return {"production_project": project, "job": None, "deduplicated": False}

        req_provider_id = str(body.provider_config_id) if body and body.provider_config_id else None
        resolved = resolve_provider_config(conn, principal.tenant_id, req_provider_id)
        if not resolved:
            raise HTTPException(
                status_code=404 if req_provider_id else 503,
                detail=(
                    "Selected AI provider configuration not found"
                    if req_provider_id
                    else "No AI provider configured. Add an API key or Ollama endpoint in AI Providers."
                ),
            )

        job, deduplicated = enqueue_job(
            conn,
            tenant_id=principal.tenant_id,
            created_by=principal.label,
            job_type="production_plan",
            entity_type="video_project",
            entity_id=str(project_id),
            payload={"project_id": str(project_id), "script_id": str(script["id"])},
            idempotency_key=idempotency_key,
            provider_config_id=resolved.config_id,
            provider_name=resolved.provider,
        )
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="job.enqueued.production_plan",
            entity_type="job",
            entity_id=str(job["id"]),
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"job": job, "deduplicated": deduplicated}


@router.post("/video-projects/{project_id}/assets")
def add_project_asset(
    project_id: UUID,
    request: Request,
    body: AssetRequest,
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    with db() as conn:
        project = conn.execute(
            "SELECT * FROM video_projects WHERE id = %s AND tenant_id = %s",
            (str(project_id), principal.tenant_id),
        ).fetchone()
        if not project:
            raise HTTPException(status_code=404, detail="Production project not found")
        if project["status"] not in {"planning", "assets_pending", "ready_to_render"}:
            raise HTTPException(status_code=409, detail="Assets cannot be changed after rendering starts")
        shot_plan = project["shot_plan"] or []
        if not shot_plan:
            raise HTTPException(status_code=409, detail="Generate the shot plan before adding assets")
        if body.scene_number > len(shot_plan):
            raise HTTPException(status_code=422, detail="Scene number is outside this shot plan")
        asset = conn.execute(
            """
            INSERT INTO assets (
              id, tenant_id, project_id, scene_number, asset_type, source_url,
              creator, license_name, attribution, license_expires_at, notes
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING *
            """,
            (
                str(uuid4()),
                principal.tenant_id,
                str(project_id),
                body.scene_number,
                body.asset_type,
                body.source_url,
                body.creator.strip(),
                body.license_name.strip(),
                body.attribution.strip(),
                body.license_expires_at,
                body.notes.strip(),
            ),
        ).fetchone()
        assert asset is not None
        project_status = _sync_project_readiness(conn, principal.tenant_id, str(project_id))
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="asset.added",
            entity_type="asset",
            entity_id=str(asset["id"]),
            metadata={"project_id": str(project_id), "scene_number": body.scene_number},
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {
        "asset": asset,
        "project_status": project_status,
        "message": (
            "Source recorded. Review the source terms and attribution "
            "before marking the license checked."
        ),
    }


@router.post("/assets/{asset_id}/verify-license")
def verify_asset_license(
    asset_id: UUID,
    request: Request,
    principal: Principal = Depends(require_roles("admin", "editor", "reviewer")),
) -> dict[str, Any]:
    with db() as conn:
        asset = conn.execute(
            """
            UPDATE assets
            SET license_status = 'verified',
                license_checked_by = %s,
                license_checked_at = now()
            WHERE id = %s AND tenant_id = %s AND license_status IN ('needs_review', 'rejected')
            RETURNING *
            """,
            (principal.label, str(asset_id), principal.tenant_id),
        ).fetchone()
        if not asset:
            asset = conn.execute(
                "SELECT * FROM assets WHERE id = %s AND tenant_id = %s",
                (str(asset_id), principal.tenant_id),
            ).fetchone()
            if not asset:
                raise HTTPException(status_code=404, detail="Asset not found")
            if asset["license_status"] != "verified":
                raise HTTPException(
                    status_code=409,
                    detail=f"Cannot verify an asset in status {asset['license_status']}",
                )
        project_status = _sync_project_readiness(conn, principal.tenant_id, str(asset["project_id"]))
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="asset.license_verified",
            entity_type="asset",
            entity_id=str(asset_id),
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {
        "asset": asset,
        "project_status": project_status,
        "message": f"License check recorded by {principal.label}.",
    }


@router.post("/assets/{asset_id}/reject-license")
def reject_asset_license(
    asset_id: UUID,
    request: Request,
    principal: Principal = Depends(require_roles("admin", "editor", "reviewer")),
) -> dict[str, Any]:
    with db() as conn:
        asset = conn.execute(
            """
            UPDATE assets
            SET license_status = 'rejected',
                license_checked_by = %s,
                license_checked_at = now()
            WHERE id = %s AND tenant_id = %s AND license_status IN ('needs_review', 'verified')
            RETURNING *
            """,
            (principal.label, str(asset_id), principal.tenant_id),
        ).fetchone()
        if not asset:
            asset = conn.execute(
                "SELECT * FROM assets WHERE id = %s AND tenant_id = %s",
                (str(asset_id), principal.tenant_id),
            ).fetchone()
            if not asset:
                raise HTTPException(status_code=404, detail="Asset not found")
        project_status = _sync_project_readiness(conn, principal.tenant_id, str(asset["project_id"]))
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="asset.license_rejected",
            entity_type="asset",
            entity_id=str(asset_id),
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"asset": asset, "project_status": project_status, "message": "Asset license marked as rejected."}


@router.post("/assets/{asset_id}/reopen-license")
def reopen_asset_license(
    asset_id: UUID,
    request: Request,
    principal: Principal = Depends(require_roles("admin", "editor", "reviewer")),
) -> dict[str, Any]:
    with db() as conn:
        asset = conn.execute(
            """
            UPDATE assets
            SET license_status = 'needs_review',
                license_checked_by = NULL,
                license_checked_at = NULL
            WHERE id = %s AND tenant_id = %s
            RETURNING *
            """,
            (str(asset_id), principal.tenant_id),
        ).fetchone()
        if not asset:
            raise HTTPException(status_code=404, detail="Asset not found")
        project_status = _sync_project_readiness(conn, principal.tenant_id, str(asset["project_id"]))
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="asset.license_reopened",
            entity_type="asset",
            entity_id=str(asset_id),
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"asset": asset, "project_status": project_status, "message": "Asset returned to needs review."}


@router.delete("/assets/{asset_id}")
def delete_asset(
    asset_id: UUID,
    request: Request,
    principal: Principal = Depends(require_roles("admin", "editor")),
) -> dict[str, Any]:
    with db() as conn:
        row = conn.execute(
            """
            SELECT a.id, a.project_id, vp.status AS project_status
            FROM assets a
            JOIN video_projects vp ON vp.id = a.project_id AND vp.tenant_id = a.tenant_id
            WHERE a.id = %s AND a.tenant_id = %s
            """,
            (str(asset_id), principal.tenant_id),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Asset not found")
        if row["project_status"] not in {"planning", "assets_pending", "ready_to_render"}:
            raise HTTPException(status_code=409, detail="Assets cannot be removed after rendering starts")
        conn.execute(
            "DELETE FROM assets WHERE id = %s AND tenant_id = %s",
            (str(asset_id), principal.tenant_id),
        )
        project_status = _sync_project_readiness(conn, principal.tenant_id, str(row["project_id"]))
        record_audit(
            conn,
            tenant_id=principal.tenant_id,
            actor_type=principal.actor_type,
            actor_id=principal.actor_id,
            actor_label=principal.label,
            action="asset.deleted",
            entity_type="asset",
            entity_id=str(asset_id),
            ip_address=get_client_ip(request),
            request_id=request.headers.get("x-request-id"),
        )
    return {"deleted": True, "asset_id": str(asset_id), "project_status": project_status}


@router.get("/video-projects/{project_id}/manifest")
def export_production_manifest(
    project_id: UUID,
    format: Literal["json", "csv"] = Query(default="json"),
    principal: Principal = Depends(get_current_principal),
) -> Response:
    with db() as conn:
        project = conn.execute(
            "SELECT * FROM video_projects WHERE id = %s AND tenant_id = %s",
            (str(project_id), principal.tenant_id),
        ).fetchone()
        if not project:
            raise HTTPException(status_code=404, detail="Production project not found")
        assets = conn.execute(
            "SELECT * FROM assets WHERE project_id = %s AND tenant_id = %s ORDER BY scene_number, created_at",
            (str(project_id), principal.tenant_id),
        ).fetchall()

    if format == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            [
                "scene_number",
                "asset_type",
                "source_url",
                "creator",
                "license_name",
                "attribution",
                "license_status",
                "license_checked_by",
                "license_checked_at",
                "license_expires_at",
            ]
        )
        for asset in assets:
            writer.writerow(
                [
                    asset["scene_number"],
                    asset["asset_type"],
                    asset["source_url"],
                    asset["creator"],
                    asset["license_name"],
                    asset["attribution"],
                    asset["license_status"],
                    asset["license_checked_by"] or "",
                    asset["license_checked_at"] or "",
                    asset["license_expires_at"] or "",
                ]
            )
        return Response(
            content=buf.getvalue(),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="manifest-{project_id}.csv"'},
        )

    payload = json.dumps({"production_project": project, "assets": assets}, indent=2, default=str)
    return Response(
        content=payload,
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="manifest-{project_id}.json"'},
    )
