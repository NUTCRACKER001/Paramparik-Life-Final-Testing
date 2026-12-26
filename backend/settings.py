"""Which environment this is, and whether it may use the database it has been given.

The database address comes from DATABASE_URL (or POSTGRES_URL). A development or preview copy of the shop never connects
to a remote database by accident: on start-up the shop creates tables and starter data, so pointing it at the live
database from a developer's computer must be a deliberate act. Messages name settings, never their values.
"""

from __future__ import annotations

import os
from urllib.parse import parse_qs, unquote, urlsplit

ENVIRONMENTS = ("development", "test", "staging", "production")
_LOCAL = {"", "localhost", "127.0.0.1", "::1"}


def _get(name: str) -> str:
    return (os.environ.get(name) or "").strip()


def environment() -> str:
    """Vercel decides on Vercel (a preview can't call itself production); elsewhere APP_ENV, then ENV, then development."""
    vercel = _get("VERCEL_ENV").lower()
    if vercel == "production":
        return "production"
    if vercel == "preview":
        return "staging"
    for name in ("APP_ENV", "ENV"):
        if _get(name).lower() in ENVIRONMENTS:
            return _get(name).lower()
    return "staging" if _get("VERCEL") and vercel != "development" else "development"


def _host(url: str) -> str:
    parts = urlsplit(url)
    return unquote(parts.hostname or (parse_qs(parts.query).get("host") or [""])[0]).lower()


def _plain(host: str) -> str:
    """Neon's pooled and direct host names are the same database."""
    return host.strip().lower().replace("-pooler.", ".", 1)


def database() -> tuple[str, str | None]:
    """Returns (address, None), or ('', why not). ('', None) means no address is set at all."""
    url = _get("DATABASE_URL") or _get("POSTGRES_URL")
    if not url:
        return "", None
    try:
        host = _host(url) if url.startswith(("postgres://", "postgresql://")) else None
    except ValueError:
        host = None
    if host is None:
        return "", (
            "DATABASE_URL is set but isn't a connection string. It must start with postgresql:// - "
            "without quotes, 'psql' or 'DATABASE_URL=' in front."
        )
    remote = host not in _LOCAL and not host.startswith("/")
    if remote and environment() != "production" and _plain(_get("ALLOW_REMOTE_DATABASE")) != _plain(host):
        return "", (
            "This copy of the shop isn't production, and its DATABASE_URL points at a remote database. To protect live data "
            "it won't connect. Leave DATABASE_URL empty to use the local SQLite file, or set ALLOW_REMOTE_DATABASE to that "
            "database's exact host name."
        )
    return url, None
