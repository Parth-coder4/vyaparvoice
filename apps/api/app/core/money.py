"""
VyaparVoice v2.0 - Core Money & Rounding Utilities.
All money in integer paise. No floats for money.
Rounding is round-half-up via round_half_up helper.
"""

from decimal import Decimal, ROUND_HALF_UP
from typing import Union


def round_half_up(value: Union[float, int, Decimal, str]) -> int:
    """
    Deterministic round-half-up to nearest integer paise.
    e.g. 476.1904 -> 476, 2.5 -> 3, 3.5 -> 4.
    """
    d = Decimal(str(value))
    return int(d.quantize(Decimal("1"), rounding=ROUND_HALF_UP))
