"""Which database the shop may connect to. Nothing here opens a connection.

Run:  python3 tests/test_settings.py
"""

from __future__ import annotations

import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend import db, settings  # noqa: E402

REMOTE = "postgresql://someone:s3cret-pass@ep-example-pooler.region.aws.neon.tech/shop?sslmode=require"
LIVE = {"VERCEL": "1", "VERCEL_ENV": "production", "DATABASE_URL": REMOTE}


def with_env(**env):
    return patch.dict(os.environ, env, clear=True)


class SettingsTests(unittest.TestCase):
    def test_environment(self):
        for env, want in [({}, "development"), ({"ENV": "production"}, "production"), ({"APP_ENV": "staging"}, "staging"), ({"VERCEL": "1", "VERCEL_ENV": "production"}, "production"),
                          ({"VERCEL": "1", "VERCEL_ENV": "preview", "APP_ENV": "production"}, "staging"), ({"VERCEL": "1"}, "staging")]:
            with self.subTest(env), with_env(**env):
                self.assertEqual(settings.environment(), want)

    def test_remote_database_only_in_production_or_when_named_exactly(self):
        for env, ok in [(LIVE, True), ({"DATABASE_URL": REMOTE}, False), ({"DATABASE_URL": REMOTE, "ALLOW_REMOTE_DATABASE": "yes"}, False), ({**LIVE, "VERCEL_ENV": "preview"}, False),
                        ({"DATABASE_URL": REMOTE, "ALLOW_REMOTE_DATABASE": "ep-example.region.aws.neon.tech"}, True), ({"DATABASE_URL": "postgresql://me@localhost/dev"}, True), ({"DATABASE_URL": "postgresql:///dev?host=/tmp/pg"}, True)]:
            with self.subTest(env), with_env(**env):
                url, problem = settings.database()
                self.assertEqual(bool(url), ok)
                self.assertEqual(problem is None, ok)
                self.assertEqual(db.get_db_info()["configured"], ok)

    def test_blocked_copy_never_connects_or_falls_back(self):
        with tempfile.TemporaryDirectory() as d, with_env(DATABASE_URL=REMOTE, SQLITE_PATH=str(Path(d) / "x.db")):
            with self.assertRaises(db.DatabaseConfigError) as e, db.connect_db():
                pass
            self.assertNotIn("s3cret", str(e.exception))
            self.assertFalse((Path(d) / "x.db").exists())

    def test_pasted_command_or_quotes_are_named_not_shown(self):
        for v in [f"psql '{REMOTE}'", f"DATABASE_URL={REMOTE}", f'"{REMOTE}"', "hello"]:
            with self.subTest(v), with_env(**{**LIVE, "DATABASE_URL": v}):
                self.assertIn("isn't a connection string", settings.database()[1])
                self.assertNotIn("s3cret", settings.database()[1])

    def test_no_database_set_still_uses_sqlite_locally(self):
        with with_env():
            self.assertEqual(settings.database(), ("", None))
            self.assertEqual(db.get_db_info()["mode"], "sqlite")


if __name__ == "__main__":
    unittest.main()
