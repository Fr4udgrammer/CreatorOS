from __future__ import annotations

import argparse
import sys
from uuid import uuid4

from app.config import get_settings
from app.db import close_pool, db, init_pool
from app.security import generate_api_key, hash_password
from app.services.audit import record_audit


def _ensure_default_tenant_and_channel(tenant_id: str) -> None:
    with db() as conn:
        conn.execute(
            """
            INSERT INTO tenants (id, name, slug)
            VALUES (%s, 'CreatorOS Workspace', 'default')
            ON CONFLICT (id) DO NOTHING
            """,
            (tenant_id,),
        )
        conn.execute(
            """
            INSERT INTO channels (id, tenant_id, name, language, niche, audience)
            VALUES (
              %s, %s, 'Future Explained (development channel)', 'en',
              'Technology, science and business explainers',
              'Curious English-speaking adults'
            )
            ON CONFLICT (id) DO NOTHING
            """,
            (tenant_id, tenant_id),
        )


def cmd_bootstrap_admin(args: argparse.Namespace) -> int:
    settings = get_settings()
    email = args.email.strip().lower()
    if len(args.password) < 10:
        print("Error: password must be at least 10 characters.", file=sys.stderr)
        return 1

    _ensure_default_tenant_and_channel(settings.default_tenant_id)
    pw_hash = hash_password(args.password)
    with db() as conn:
        existing = conn.execute(
            "SELECT id FROM users WHERE tenant_id = %s AND email = %s",
            (settings.default_tenant_id, email),
        ).fetchone()
        if existing:
            conn.execute(
                """
                UPDATE users
                SET password_hash = %s, role = 'admin', is_active = true, full_name = %s
                WHERE id = %s
                """,
                (pw_hash, args.full_name, existing["id"]),
            )
            user_id = str(existing["id"])
            print(f"Updated admin user: {email} ({user_id})")
        else:
            user_id = str(uuid4())
            conn.execute(
                """
                INSERT INTO users (id, tenant_id, email, full_name, password_hash, role, is_active)
                VALUES (%s, %s, %s, %s, %s, 'admin', true)
                """,
                (user_id, settings.default_tenant_id, email, args.full_name, pw_hash),
            )
            print(f"Created admin user: {email} ({user_id})")
        record_audit(
            conn,
            tenant_id=settings.default_tenant_id,
            actor_type="cli",
            actor_id=user_id,
            actor_label=f"cli:{email}",
            action="admin.bootstrapped",
            entity_type="user",
            entity_id=user_id,
        )
    return 0


def cmd_create_api_key(args: argparse.Namespace) -> int:
    settings = get_settings()
    _ensure_default_tenant_and_channel(settings.default_tenant_id)
    raw_key, prefix, key_hash = generate_api_key()
    key_id = str(uuid4())
    with db() as conn:
        conn.execute(
            """
            INSERT INTO api_keys (id, tenant_id, name, key_prefix, key_hash, role)
            VALUES (%s, %s, %s, %s, %s, %s)
            """,
            (key_id, settings.default_tenant_id, args.name.strip(), prefix, key_hash, args.role),
        )
        record_audit(
            conn,
            tenant_id=settings.default_tenant_id,
            actor_type="cli",
            actor_id=key_id,
            actor_label=f"cli:key:{args.name.strip()}",
            action="api_key.created",
            entity_type="api_key",
            entity_id=key_id,
            metadata={"role": args.role, "prefix": prefix},
        )
    print(f"API Key created (store securely; shown once):\n{raw_key}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="CreatorOS management CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    boot = sub.add_parser("bootstrap-admin", help="Create or update the initial admin account")
    boot.add_argument("--email", required=True)
    boot.add_argument("--password", required=True)
    boot.add_argument("--full-name", default="Workspace Owner")
    boot.set_defaults(func=cmd_bootstrap_admin)

    key_cmd = sub.add_parser("create-api-key", help="Create a hashed API key for n8n or automation")
    key_cmd.add_argument("--name", required=True)
    key_cmd.add_argument("--role", choices=["admin", "editor", "reviewer"], default="editor")
    key_cmd.set_defaults(func=cmd_create_api_key)

    args = parser.parse_args()
    init_pool()
    try:
        return int(args.func(args))
    finally:
        close_pool()


if __name__ == "__main__":
    raise SystemExit(main())
