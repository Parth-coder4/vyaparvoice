"""
Regression and Concurrency Tests for Ledger Transaction Serialization and Hash Chaining.
Validates:
1. 20 concurrent checkouts through asyncio.gather on separate connections leave the chain valid with no duplicate prev_hash.
2. A forced failure halfway through commit_checkout leaves no partial writes (strict rollback).
3. Clock helper returns real UTC time as ISO 8601 with timezone, and warns when DEMO_REFERENCE_DATE is set in production.
4. Per-store chain isolation: Two different stores maintain separate valid hash chains anchored to their own genesis hash.
"""

import asyncio
import logging
import sqlite3
import pytest
import aiosqlite

from apps.api.app.core.config import settings
from apps.api.app.core.clock import Clock
from apps.api.app.seed.seed_data import seed_database
from apps.api.app.services.ledger_service import (
    LedgerService,
    CheckoutCommitRequest,
    compute_genesis_hash,
)


@pytest.fixture
def fresh_concurrency_db(tmp_path):
    """Provides an isolated seeded test SQLite database."""
    db_file = str(tmp_path / "test_concurrency.db")
    orig_path = settings.SQLITE_DB_PATH
    settings.SQLITE_DB_PATH = db_file
    seed_database(db_path=db_file, force_reseed=True)
    yield db_file
    settings.SQLITE_DB_PATH = orig_path


@pytest.mark.asyncio
async def test_20_concurrent_checkouts_separate_connections(fresh_concurrency_db):
    """
    Test requirement: 20 concurrent checkouts through asyncio.gather on separate connections
    leave the chain valid with no duplicate prev_hash.
    """
    db_path = fresh_concurrency_db

    async def run_single_checkout(i: int):
        conn = await aiosqlite.connect(db_path, timeout=30.0)
        await conn.execute("PRAGMA journal_mode=WAL;")
        await conn.execute("PRAGMA foreign_keys=ON;")
        conn.row_factory = aiosqlite.Row
        try:
            service = LedgerService(conn)
            req = CheckoutCommitRequest(
                mode="kirana",
                payment_mode="cash",
                track="gst_pakka",
                customer_name=f"Customer {i}",
                items=[{"sku_id": "SKU-KIR-001", "qty": 1.0, "line_total_paise": 2000}],
            )
            return await service.commit_checkout(req, store_id="STORE-001")
        finally:
            await conn.close()

    # Launch 20 concurrent checkouts simultaneously
    receipts = await asyncio.gather(*[run_single_checkout(i) for i in range(20)])
    assert len(receipts) == 20

    # Verify no duplicate prev_hash across newly committed events
    new_prev_hashes = [r.prev_hash for r in receipts]
    assert len(new_prev_hashes) == len(set(new_prev_hashes)), "Duplicate prev_hash detected among concurrent checkouts!"

    # Verify the entire chain is cryptographically valid
    conn = sqlite3.connect(db_path)
    service = LedgerService(conn)
    verify_res = service.verify_hash_chain_sync(store_id="STORE-001")
    assert verify_res.chain_valid is True, f"Hash chain verification failed: {verify_res.error}"
    assert verify_res.broken_seq_id is None
    # 2 seeded events + 20 new checkouts = 22 events
    assert verify_res.checked_count == 22

    # Double-check sequence links in SQLite directly
    cur = conn.cursor()
    cur.execute("SELECT seq_id, prev_hash, event_hash FROM ledger_events WHERE store_id = 'STORE-001' ORDER BY seq_id ASC")
    rows = cur.fetchall()
    assert len(rows) == 22

    genesis_hash = compute_genesis_hash("STORE-001")
    assert rows[0][1] == genesis_hash
    for idx in range(1, len(rows)):
        assert rows[idx][1] == rows[idx - 1][2], f"Broken link at idx {idx}: {rows[idx][1]} != {rows[idx-1][2]}"

    conn.close()


@pytest.mark.asyncio
async def test_forced_failure_halfway_leaves_no_partial_writes(fresh_concurrency_db):
    """
    Test requirement: A forced failure halfway through leaves no partial writes (atomic rollback).
    """
    db_path = fresh_concurrency_db
    conn = await aiosqlite.connect(db_path, timeout=30.0)
    await conn.execute("PRAGMA journal_mode=WAL;")
    await conn.execute("PRAGMA foreign_keys=ON;")
    conn.row_factory = aiosqlite.Row

    # Record initial counts
    cur = await conn.execute("SELECT stock_base_qty FROM skus WHERE id = 'SKU-KIR-001'")
    init_stock = (await cur.fetchone())[0]

    cur = await conn.execute("SELECT COUNT(*) FROM ledger_events")
    init_event_count = (await cur.fetchone())[0]

    cur = await conn.execute("SELECT COUNT(*) FROM receipts")
    init_receipt_count = (await cur.fetchone())[0]

    service = LedgerService(conn)

    # Monkey patch canonical_json or an inner step inside commit_checkout to force an error halfway
    from unittest.mock import patch
    with patch("apps.api.app.services.ledger_service.compute_ledger_hash", side_effect=RuntimeError("Forced failure halfway")):
        req = CheckoutCommitRequest(
            mode="kirana",
            payment_mode="cash",
            track="gst_pakka",
            customer_name="Rollback Test Customer",
            items=[{"sku_id": "SKU-KIR-001", "qty": 5.0, "line_total_paise": 10000}],
        )
        with pytest.raises(RuntimeError, match="Forced failure halfway"):
            await service.commit_checkout(req, store_id="STORE-001")

    # Verify everything rolled back
    cur = await conn.execute("SELECT stock_base_qty FROM skus WHERE id = 'SKU-KIR-001'")
    after_stock = (await cur.fetchone())[0]
    assert after_stock == init_stock, "Stock deduction was not rolled back!"

    cur = await conn.execute("SELECT COUNT(*) FROM ledger_events")
    after_event_count = (await cur.fetchone())[0]
    assert after_event_count == init_event_count, "Partial ledger event was written!"

    cur = await conn.execute("SELECT COUNT(*) FROM receipts")
    after_receipt_count = (await cur.fetchone())[0]
    assert after_receipt_count == init_receipt_count, "Partial receipt was written!"

    await conn.close()


def test_clock_helper_and_warning(caplog):
    """
    Test Clock helper:
    1. Returns ISO 8601 string with UTC timezone offset or Z.
    2. Logs warning if DEMO_REFERENCE_DATE is set in production.
    3. Respects IS_DEMO flag.
    """
    now_str = Clock.now_iso()
    assert ("T" in now_str) and ("+" in now_str or "Z" in now_str)

    orig_env = settings.ENVIRONMENT
    orig_demo = settings.IS_DEMO
    try:
        # 1. Non-prod demo mode
        settings.ENVIRONMENT = "development"
        settings.IS_DEMO = True
        ref_date = Clock.get_reference_date()
        assert ref_date == "2026-11-23"

        # 2. Production warning
        with caplog.at_level(logging.WARNING):
            settings.ENVIRONMENT = "production"
            settings.IS_DEMO = False
            ref_prod = Clock.get_reference_date()
            # In non-demo, returns today's real UTC date
            assert ref_prod != ""
            assert any("DEMO_REFERENCE_DATE" in record.message and "production" in record.message for record in caplog.records)
    finally:
        settings.ENVIRONMENT = orig_env
        settings.IS_DEMO = orig_demo


@pytest.mark.asyncio
async def test_per_store_hash_chain_isolation(fresh_concurrency_db):
    """
    Test that different stores have distinct genesis hashes and separate hash chains.
    """
    db_path = fresh_concurrency_db
    conn = await aiosqlite.connect(db_path, timeout=30.0)
    await conn.execute("PRAGMA journal_mode=WAL;")
    await conn.execute("PRAGMA foreign_keys=ON;")
    conn.row_factory = aiosqlite.Row

    store_2_id = "STORE-002"
    now_iso = Clock.now_iso()
    # Insert Store #2
    await conn.execute(
        """
        INSERT INTO stores (id, shop_name, city, active_mode, created_at)
        VALUES (?, 'Second Store', 'Delhi', 'kirana', ?)
        """,
        (store_2_id, now_iso),
    )
    # Insert SKU for Store #2
    await conn.execute(
        """
        INSERT INTO skus (id, store_id, mode, name, base_unit, pack_unit, pack_size, mrp_paise, cost_paise, stock_base_qty)
        VALUES ('SKU-STORE2-01', ?, 'kirana', 'Store2 Sugar', 'g', 'kg', 1000.0, 4400, 3800, 100.0)
        """,
        (store_2_id,),
    )
    await conn.commit()

    service = LedgerService(conn)
    # Commit checkout for Store #2
    req = CheckoutCommitRequest(
        mode="kirana",
        payment_mode="cash",
        track="gst_pakka",
        customer_name="Store 2 Customer",
        items=[{"sku_id": "SKU-STORE2-01", "qty": 1.0, "line_total_paise": 4400}],
    )
    receipt_store_2 = await service.commit_checkout(req, store_id=store_2_id)

    # Genesis hash of Store 2 must match compute_genesis_hash("STORE-002")
    expected_genesis_2 = compute_genesis_hash(store_2_id)
    assert receipt_store_2.prev_hash == expected_genesis_2
    assert expected_genesis_2 != compute_genesis_hash("STORE-001")

    # Verify both chains independently
    res1 = await service.verify_hash_chain(store_id="STORE-001")
    assert res1.chain_valid is True
    assert res1.checked_count == 2

    res2 = await service.verify_hash_chain(store_id=store_2_id)
    assert res2.chain_valid is True
    assert res2.checked_count == 1

    await conn.close()
