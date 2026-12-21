from fastapi import APIRouter, HTTPException

from app.db import db

router = APIRouter(tags=["health"])


@router.get("/health/live")
def health_live() -> dict[str, str]:
    return {"status": "ok", "service": "creatoros-api"}


@router.get("/health/ready")
def health_ready() -> dict[str, str | int]:
    try:
        with db() as conn:
            conn.execute("SELECT 1")
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Database is not ready") from exc
    return {
        "status": "ok",
        "database": "ok",
        "service": "creatoros-api",
        "phase": 2,
        "stage": "production-handoff",
    }


@router.get("/health")
def health() -> dict[str, str | int]:
    return health_ready()
