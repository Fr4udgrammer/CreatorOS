from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from psycopg import Connection
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

from app.config import get_settings

_pool: ConnectionPool[Connection[dict[str, Any]]] | None = None


def init_pool() -> ConnectionPool[Connection[dict[str, Any]]]:
    global _pool
    if _pool is None:
        settings = get_settings()
        _pool = ConnectionPool(
            conninfo=settings.database_url,
            min_size=settings.db_pool_min_size,
            max_size=settings.db_pool_max_size,
            open=True,
            kwargs={"row_factory": dict_row, "autocommit": False},
        )
    return _pool


def close_pool() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


def get_pool() -> ConnectionPool[Connection[dict[str, Any]]]:
    if _pool is None:
        return init_pool()
    return _pool


@contextmanager
def db() -> Iterator[Connection[dict[str, Any]]]:
    pool = get_pool()
    with pool.connection() as conn:
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise


def jsonb(value: Any) -> Jsonb:
    return Jsonb(value)
