from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import cast

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from app.config import get_settings
from app.db import close_pool, init_pool
from app.logging_config import configure_logging
from app.middleware import RequestIDMiddleware, SecurityHeadersMiddleware, limiter
from app.routers import audit, auth, channels, health, jobs, production, providers, scripts, topics

logger = logging.getLogger("creatoros.app")


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    configure_logging(settings.log_level)
    init_pool()
    logger.info("CreatorOS API started", extra={"app_env": settings.app_env})
    try:
        yield
    finally:
        close_pool()
        logger.info("CreatorOS API stopped")


def _rate_limit_handler(request: Request, exc: Exception) -> Response:
    return _rate_limit_exceeded_handler(request, cast(RateLimitExceeded, exc))


def create_app() -> FastAPI:
    settings = get_settings()
    docs_url = "/docs" if settings.docs_enabled else None
    redoc_url = "/redoc" if settings.docs_enabled else None
    openapi_url = "/openapi.json" if settings.docs_enabled else None

    application = FastAPI(
        title="CreatorOS API",
        version="1.0.0",
        description=(
            "Production CreatorOS control plane for Phase 1 ideation/review "
            "and Phase 2 production handoff."
        ),
        lifespan=lifespan,
        docs_url=docs_url,
        redoc_url=redoc_url,
        openapi_url=openapi_url,
    )

    application.state.limiter = limiter
    application.add_exception_handler(RateLimitExceeded, _rate_limit_handler)

    application.add_middleware(SecurityHeadersMiddleware)
    application.add_middleware(RequestIDMiddleware)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "X-CSRF-Token", "X-API-Key", "Idempotency-Key", "X-Request-ID"],
    )

    @application.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        if isinstance(exc, HTTPException):
            return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})
        logger.exception("Unhandled server exception", extra={"path": request.url.path})
        return JSONResponse(
            status_code=500,
            content={"detail": "Internal server error"},
        )

    application.include_router(health.router)
    application.include_router(auth.router)
    application.include_router(providers.router)
    application.include_router(channels.router)
    application.include_router(topics.router)
    application.include_router(scripts.router)
    application.include_router(production.router)
    application.include_router(jobs.router)
    application.include_router(audit.router)

    web_dir = Path(__file__).resolve().parent.parent / "web"
    if web_dir.is_dir():
        application.mount("/", StaticFiles(directory=web_dir, html=True), name="web")

    return application


app = create_app()
