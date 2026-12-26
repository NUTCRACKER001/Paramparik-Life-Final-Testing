#!/usr/bin/env python3
"""Generate a salted scrypt password hash for ADMIN_PASSWORD_HASH.

Usage:
  python3 scripts/hash_password.py
  python3 scripts/hash_password.py --secret   # also prints a random SESSION_SECRET
"""

from __future__ import annotations

import argparse
import getpass
import secrets
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT_DIR))

from backend.auth import hash_password  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--secret", action="store_true", help="Also generate a random SESSION_SECRET.")
    args = parser.parse_args()

    if args.secret:
        print(f"SESSION_SECRET={secrets.token_hex(32)}")

    pw = getpass.getpass("Enter new admin password: ")
    if len(pw) < 8:
        print("Error: password must be at least 8 characters.", file=sys.stderr)
        sys.exit(1)
    confirm = getpass.getpass("Confirm admin password: ")
    if pw != confirm:
        print("Error: passwords do not match.", file=sys.stderr)
        sys.exit(1)

    print(f"ADMIN_PASSWORD_HASH={hash_password(pw)}")


if __name__ == "__main__":
    main()
