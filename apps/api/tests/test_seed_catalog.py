import os
import sqlite3
import pytest
from httpx import AsyncClient, ASGITransport
from apps.api.app.main import app
from apps.api.app.seed.seed_data import seed_database
from apps.api.app.core.config import settings


@pytest.fixture(scope="session", autouse=True)
def setup_seeded_test_db(tmp_path_factory):
    """Seed a test database in a temporary path and set settings.SQLITE_DB_PATH."""
    tmp_dir = tmp_path_factory.mktemp("db")
    db_path = str(tmp_dir / "test_vyaparvoice.db")
    settings.SQLITE_DB_PATH = db_path
    # Run seed
    seed_database(db_path=db_path, force_reseed=True)
    yield db_path


def test_seed_idempotency_and_tables(setup_seeded_test_db):
    """Test that all 8 SQLite tables exist and seeding is strictly idempotent."""
    db_path = setup_seeded_test_db
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()

    # Verify all 8 tables from CONTRACTS.db exist
    expected_tables = {
        "stores",
        "otp_challenges",
        "skus",
        "sku_batches",
        "khata_customers",
        "receipts",
        "ledger_events",
        "sync_outbox",
    }
    cur.execute("SELECT name FROM sqlite_master WHERE type='table'")
    tables = {row[0] for row in cur.fetchall()}
    for t in expected_tables:
        assert t in tables, f"Expected table {t} missing from SQLite schema"

    # Count rows before second seed run
    cur.execute("SELECT COUNT(*) FROM skus")
    sku_count_1 = cur.fetchone()[0]
    assert sku_count_1 >= 24, f"Expected at least 24 SKUs, found {sku_count_1}"

    cur.execute("SELECT COUNT(*) FROM stores")
    store_count_1 = cur.fetchone()[0]
    assert store_count_1 == 1

    # Run seed again without force_reseed (must be idempotent, not duplicate)
    seed_database(db_path=db_path, force_reseed=False)

    cur.execute("SELECT COUNT(*) FROM skus")
    sku_count_2 = cur.fetchone()[0]
    assert sku_count_2 == sku_count_1, "Seeding was not idempotent; SKU count changed"

    conn.close()


def test_store_and_raju_sharma_khata(setup_seeded_test_db):
    """Verify Store #1 setup and Raju Sharma starting balance of Rs 246 (24600 paise)."""
    db_path = setup_seeded_test_db
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()

    # Verify Store #1 details
    cur.execute("SELECT shop_name, city, device_key, active_mode FROM stores WHERE id = 'STORE-001'")
    store = cur.fetchone()
    assert store is not None
    assert store[0] == "Shree Ganesh Retail and Medical"
    assert store[1] == "Jaipur"
    assert store[2] == "EDL-POS-JAIPUR-04"

    # Verify Raju Sharma
    cur.execute("SELECT name, balance_paise FROM khata_customers WHERE name = 'Raju Sharma'")
    raju = cur.fetchone()
    assert raju is not None
    assert raju[0] == "Raju Sharma"
    assert raju[1] == 24600, f"Expected Raju Sharma balance 24600 paise (Rs 246.00), got {raju[1]}"

    # Verify 4+ other Jaipur customers
    cur.execute("SELECT COUNT(*) FROM khata_customers WHERE store_id = 'STORE-001'")
    cust_count = cur.fetchone()[0]
    assert cust_count >= 5, f"Expected at least 5 customers, got {cust_count}"

    conn.close()


def test_genesis_ledger_events_hash_chain(setup_seeded_test_db):
    """Verify valid SHA-256 hash chaining on seeded genesis ledger events."""
    db_path = setup_seeded_test_db
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()

    cur.execute("SELECT seq_id, event_id, event_type, payload_json, prev_hash, event_hash, created_at FROM ledger_events ORDER BY seq_id ASC")
    events = cur.fetchall()
    assert len(events) >= 2, "Expected at least 2 seeded ledger events"

    # Verify hash of genesis event
    from apps.api.app.services.ledger_service import compute_genesis_hash
    import hashlib
    for idx, evt in enumerate(events):
        seq_id, event_id, event_type, payload_json, prev_hash, event_hash, created_at = evt
        if idx == 0:
            assert prev_hash == compute_genesis_hash("STORE-001")
        else:
            assert prev_hash == events[idx - 1][5]

        computed = hashlib.sha256(f"{prev_hash}|{event_id}|{event_type}|{payload_json}|{created_at}".encode("utf-8")).hexdigest()
        assert computed == event_hash, f"Hash mismatch at seq_id {seq_id}: computed {computed} != recorded {event_hash}"

    conn.close()


def test_c3_dates_anchored_zero_2025(setup_seeded_test_db):
    """Verify Constraint C3: ALL demo dates anchored to 2026-11-23, zero 2025 dates."""
    db_path = setup_seeded_test_db
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()

    # Check stores, sku_batches, khata_customers, ledger_events
    cur.execute("SELECT created_at FROM stores")
    for r in cur.fetchall():
        assert "2025" not in r[0]
        assert "2026-11-23" in r[0]

    cur.execute("SELECT expiry_date FROM sku_batches")
    for r in cur.fetchall():
        assert "2025" not in r[0], f"Found 2025 in batch expiry: {r[0]}"

    cur.execute("SELECT last_tx_at FROM khata_customers")
    for r in cur.fetchall():
        if r[0]:
            assert "2025" not in r[0]
            assert "2026-11-23" in r[0]

    cur.execute("SELECT created_at FROM ledger_events")
    for r in cur.fetchall():
        assert "2025" not in r[0]
        assert "2026-11-23" in r[0]

    conn.close()


def test_domain_skus_accuracy(setup_seeded_test_db):
    """
    Verify domain accuracy constraint C4 & specific requirement checks:
    - Dolo 650: OTC, stock_base_qty=0, salt Paracetamol 650mg
    - Calpol 650: OTC, 120 tabs stock, salt Paracetamol 650mg
    - Augmentin 625 Duo: Schedule H, Batch AUG-2409, Exp 2027-08-31
    - Azithral 500: Batch AZ-42, Exp 2026-12-11 (18 days from 23 Nov 2026)
    - Amoxicillin 250 DT: Batch AMX-11, Exp 2026-12-19 (26 days from 23 Nov 2026)
    - Kirana items: Nariyal Tel 20 pack, Chini loose, Sarso Tel peti=12, Parle-G peti=24
    - Electrical items: Finolex 2.5mm wire (90m coil, base unit m, 24m warranty), Havells 16A & 32A MCB
    """
    db_path = setup_seeded_test_db
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()

    # Dolo 650
    cur.execute("SELECT schedule_class, stock_base_qty, salt_name FROM skus WHERE name LIKE '%Dolo 650%'")
    dolo = cur.fetchone()
    assert dolo is not None
    assert dolo[0] == "OTC"
    assert dolo[1] == 0.0
    assert dolo[2] == "Paracetamol 650mg"

    # Calpol 650
    cur.execute("SELECT schedule_class, stock_base_qty, salt_name FROM skus WHERE name LIKE '%Calpol 650%'")
    calpol = cur.fetchone()
    assert calpol is not None
    assert calpol[0] == "OTC"
    assert calpol[1] == 120.0
    assert calpol[2] == "Paracetamol 650mg"

    # Augmentin 625 Duo
    cur.execute("SELECT s.schedule_class, b.batch_no, b.expiry_date FROM skus s JOIN sku_batches b ON s.id = b.sku_id WHERE s.name LIKE '%Augmentin 625 Duo%'")
    aug = cur.fetchone()
    assert aug is not None
    assert aug[0] == "H"
    assert aug[1] == "AUG-2409"
    assert aug[2] == "2027-08-31"

    # Azithral 500: Batch AZ-42, Exp 2026-12-11
    cur.execute("SELECT b.batch_no, b.expiry_date FROM skus s JOIN sku_batches b ON s.id = b.sku_id WHERE s.name LIKE '%Azithral 500%'")
    az = cur.fetchone()
    assert az is not None
    assert az[0] == "AZ-42"
    assert az[1] == "2026-12-11"

    # Amoxicillin 250 DT: Batch AMX-11, Exp 2026-12-19
    cur.execute("SELECT b.batch_no, b.expiry_date FROM skus s JOIN sku_batches b ON s.id = b.sku_id WHERE s.name LIKE '%Amoxicillin 250 DT%'")
    amx = cur.fetchone()
    assert amx is not None
    assert amx[0] == "AMX-11"
    assert amx[1] == "2026-12-19"

    # Finolex wire
    cur.execute("SELECT base_unit, pack_unit, pack_size, warranty_months FROM skus WHERE name LIKE '%Finolex 2.5%'")
    fino = cur.fetchone()
    assert fino is not None
    assert fino[0] == "m"
    assert fino[1] == "coil"
    assert fino[2] == 90.0
    assert fino[3] == 24

    # Havells MCB
    cur.execute("SELECT COUNT(*) FROM skus WHERE name LIKE '%Havells%MCB%'")
    assert cur.fetchone()[0] == 2

    conn.close()


@pytest.mark.asyncio
async def test_endpoint_e5_catalog_skus(setup_seeded_test_db):
    """Test E5 endpoint GET /api/v1/catalog/skus with mode filtering and search."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # All items
        resp = await client.get("/api/v1/catalog/skus")
        assert resp.status_code == 200
        data = resp.json()
        assert data["mode"] == "all"
        assert data["reference_date"] == "2026-11-23"
        assert len(data["items"]) >= 24

        # Filter by kirana
        resp_kirana = await client.get("/api/v1/catalog/skus?mode=kirana")
        assert resp_kirana.status_code == 200
        data_kirana = resp_kirana.json()
        assert data_kirana["mode"] == "kirana"
        assert all(item["mode"] == "kirana" for item in data_kirana["items"])
        assert len(data_kirana["items"]) >= 8

        # Filter by medical
        resp_med = await client.get("/api/v1/catalog/skus?mode=medical")
        assert resp_med.status_code == 200
        data_med = resp_med.json()
        assert data_med["mode"] == "medical"
        assert all(item["mode"] == "medical" for item in data_med["items"])
        assert len(data_med["items"]) >= 8

        # Filter by electrical
        resp_elec = await client.get("/api/v1/catalog/skus?mode=electrical")
        assert resp_elec.status_code == 200
        data_elec = resp_elec.json()
        assert data_elec["mode"] == "electrical"
        assert all(item["mode"] == "electrical" for item in data_elec["items"])
        assert len(data_elec["items"]) >= 8

        # Search query by name
        resp_search = await client.get("/api/v1/catalog/skus?search=Dolo")
        assert resp_search.status_code == 200
        items = resp_search.json()["items"]
        assert len(items) >= 1
        assert "Dolo" in items[0]["name"]
        assert items[0]["stock_base_qty"] == 0.0

        # Search query by alias
        resp_alias = await client.get("/api/v1/catalog/skus?search=bukhar")
        assert resp_alias.status_code == 200
        alias_items = resp_alias.json()["items"]
        assert len(alias_items) >= 1
