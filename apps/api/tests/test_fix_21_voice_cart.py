"""
Fix 21: Voice cart semantics tests for HinglishParser and /api/v1/voice/reprice.
"""

import pytest
from fastapi.testclient import TestClient

from apps.api.app.main import app
from apps.api.app.core.security import get_current_store_id
from apps.api.app.services.hinglish_parser import HinglishParser


@pytest.fixture
def parser():
    return HinglishParser()


@pytest.fixture
def client():
    return TestClient(app)


def test_do_aur_chini_increments(parser):
    """'do aur chini' must parse as a single increment delta (qty=2, mode='increment')."""
    res = parser.parse_command("do aur chini", mode="kirana")
    assert len(res.deltas) == 1
    d = res.deltas[0]
    assert d.action == "add"
    assert d.mode == "increment"
    assert d.sku_id == "SKU-KIR-002"
    assert d.qty_input == 2.0
    assert d.unit_input == "kg"
    assert d.confidence >= 0.85


def test_chini_hata_do_removes(parser):
    """'chini hata do' must emit a remove delta for SKU-KIR-002 with mode='set'."""
    res = parser.parse_command("chini hata do", mode="kirana")
    assert len(res.deltas) == 1
    d = res.deltas[0]
    assert d.action == "remove"
    assert d.mode == "set"
    assert d.sku_id == "SKU-KIR-002"
    assert d.confidence >= 0.85


def test_wapas_emits_undo(parser):
    """'wapas' must emit an undo delta."""
    res = parser.parse_command("wapas", mode="kirana")
    assert len(res.deltas) == 1
    d = res.deltas[0]
    assert d.action == "undo"
    assert d.mode == "set"
    assert d.confidence >= 0.85


def test_update_emits_set_mode(parser):
    """Explicit update like 'chini 3 kilo karo' with chini in cart_snapshot emits update + set."""
    res = parser.parse_command(
        "chini 3 kilo karo",
        mode="kirana",
        cart_snapshot=[{"sku_id": "SKU-KIR-002", "qty": 1, "unit": "kg"}],
    )
    assert len(res.deltas) == 1
    d = res.deltas[0]
    assert d.action == "update"
    assert d.mode == "set"
    assert d.sku_id == "SKU-KIR-002"
    assert d.qty_input == 3.0


def test_low_confidence_parse_changes_nothing(parser):
    """Ambiguous / low-confidence parse emits clarification < 0.85 and no deltas."""
    res = parser.parse_command("Havells MCB", mode="electrical")
    assert res.clarification is not None
    assert res.clarification.confidence < 0.85
    assert res.deltas == []


def test_voice_reprice_endpoint(client):
    """POST /api/v1/voice/reprice deterministically re-prices merged Chini line (2.25 kg = 66600 paise)."""
    resp = client.post(
        "/api/v1/voice/reprice",
        json={
            "mode": "kirana",
            "sku_id": "SKU-KIR-002",
            "qty": 2.25,
            "unit": "kg",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["sku_id"] == "SKU-KIR-002"
    assert data["qty_input"] == 2.25
    assert data["unit_input"] == "kg"
    assert data["qty_base"] == 2250.0
    assert data["unit_price_paise"] == 29600
    assert data["line_total_paise"] == 66600
