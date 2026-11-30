#!/usr/bin/env python3
"""
VyaparVoice Dev-Only Database Recreation Script.
Recreates the database file from scratch and populates initial domain seed.
Usage:
    python apps/api/scripts/recreate_db.py [optional_path_to_db]
"""

import os
import sys

# Ensure apps/api is in python path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..")))

from apps.api.app.core.config import settings
from apps.api.app.seed.seed_data import recreate_database


def main():
    target_path = sys.argv[1] if len(sys.argv) > 1 else settings.SQLITE_DB_PATH
    print(f"[DEV] Recreating database at: {target_path}")
    recreate_database(target_path)
    print(f"[DEV] Database successfully recreated and seeded at {target_path}")


if __name__ == "__main__":
    main()
