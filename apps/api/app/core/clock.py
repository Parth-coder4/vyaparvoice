"""
VyaparVoice v2.0 - Core Time and Clock Utilities.
Provides real UTC time formatting with timezone and safe demo reference date handling.
"""

import logging
from datetime import datetime, timezone
from apps.api.app.core.config import settings

logger = logging.getLogger("vyaparvoice_clock")


class Clock:
    """Helper that returns real UTC time as ISO 8601 with timezone, and safe demo reference date."""

    @staticmethod
    def now_iso() -> str:
        """Returns real UTC time as ISO 8601 string with timezone (e.g. 2026-11-29T04:15:30.123456+00:00 or ...Z)."""
        return datetime.now(timezone.utc).isoformat()

    @staticmethod
    def get_reference_date() -> str:
        """
        Returns the reference date for demo radar/expiry calculations.
        Keep DEMO_REFERENCE_DATE only when an explicit demo setting is on (IS_DEMO=True),
        and log a warning if it is set in production.
        """
        env = (settings.ENVIRONMENT or "").lower()
        is_prod = env in ("production", "prod")

        if is_prod and settings.DEMO_REFERENCE_DATE:
            logger.warning(
                "DEMO_REFERENCE_DATE '%s' is configured in production environment! "
                "Production should not rely on demo reference dates.",
                settings.DEMO_REFERENCE_DATE,
            )

        if settings.IS_DEMO and settings.DEMO_REFERENCE_DATE:
            return settings.DEMO_REFERENCE_DATE

        # When not demo, return current real UTC date
        return datetime.now(timezone.utc).strftime("%Y-%m-%d")
