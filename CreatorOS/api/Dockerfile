FROM python:3.12.9-slim-bookworm AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

COPY requirements.txt .
RUN pip install --upgrade pip && pip install -r requirements.txt

FROM base AS dev
COPY requirements-dev.txt .
RUN pip install -r requirements-dev.txt
COPY pyproject.toml alembic.ini ./
COPY alembic ./alembic
COPY app ./app
COPY web ./web
COPY tests ./tests
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]

FROM base AS prod
RUN groupadd --gid 10001 creatoros \
    && useradd --uid 10001 --gid 10001 --shell /usr/sbin/nologin --create-home creatoros

COPY --chown=creatoros:creatoros alembic.ini ./
COPY --chown=creatoros:creatoros alembic ./alembic
COPY --chown=creatoros:creatoros app ./app
COPY --chown=creatoros:creatoros web ./web

USER creatoros
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health/live', timeout=3)"]

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "2", "--proxy-headers", "--forwarded-allow-ips", "*"]
