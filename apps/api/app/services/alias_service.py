"""
VyaparVoice v2.0 - Automatic Hindi (Devanagari) & Hinglish SKU Alias Generator.

Render 512MB invariant:
- Pure Python stdlib + `httpx` + `aiosqlite` only (zero heavy ML/CV imports).
- Uses a single batched Gemini REST request for all SKUs missing a Hindi/Devanagari
  alias, keeping commits fast and gracefully degrading if GEMINI_API_KEY is absent
  or unreachable.
"""

from __future__ import annotations

import json
import logging
import os
import re
from typing import Any, Dict, List, Optional

import aiosqlite
import httpx

from apps.api.app.core.config import settings
from apps.api.app.core.database import get_db_connection
from apps.api.app.services.catalog_service import _resolve_tenant_id, _tenant_where_clause, DEFAULT_SHOP_ID
from apps.api.app.services.phonetic_matcher import PhoneticMatcher

logger = logging.getLogger("vyaparvoice_api.alias_service")

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
DEFAULT_GEMINI_ALIAS_MODEL = "gemini-3.1-flash-lite"
ALIAS_TIMEOUT_SECONDS = 15.0
MAX_ALIASES_PER_SKU = 12
MAX_ALIAS_LENGTH = 60

_DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")

_ALIAS_SYSTEM_INSTRUCTION = """You generate short spoken Indian retail voice-search aliases for shopkeeper SKUs (medical, kirana, electrical).

For each input SKU object {"sku_id": "...", "name": "...", "mode": "..."}, return 4 to 6 concise spoken aliases:
- Include 2 natural Hindi (Devanagari script) pronunciation aliases (e.g., "इट्रैकैम", "इट्रैकैम कैप्सूल", "डाइक्लोरान ए", "सोरजेल", "कैलाफाइन लोशन", "पार्ले जी").
- Include 2 to 4 common Roman Hinglish spellings/short names without pack codes like "10*" or "<Lot>" (e.g., "itrachem", "itrachem 200", "itracam", "soregel", "sore gel").
- Keep each alias under 40 characters. Never invent prices, strengths, or wrong brands.

Return ONLY valid JSON object mapping each sku_id string to an array of alias strings:
{
  "SKU-ID-1": ["alias1", "alias2", "हिंदी नाम"],
  "SKU-ID-2": ["alias1", "alias2", "हिंदी नाम"]
}"""


def has_hindi_alias(aliases: List[str]) -> bool:
    """Return True when at least one alias contains Devanagari characters."""
    return any(isinstance(a, str) and bool(_DEVANAGARI_RE.search(a)) for a in aliases)


def normalize_aliases(raw_aliases: Any, sku_name: str = "") -> List[str]:
    """Deduplicate, trim, length-bound, and lowercase ASCII aliases while preserving Unicode."""
    candidates: List[str] = []
    if isinstance(raw_aliases, list):
        candidates.extend(str(a) for a in raw_aliases if a is not None)
    if sku_name:
        candidates.insert(0, sku_name)

    seen = set()
    cleaned: List[str] = []
    for raw in candidates:
        tok = re.sub(r"\s+", " ", str(raw).strip())
        if not tok or len(tok) > MAX_ALIAS_LENGTH:
            continue
        norm_key = tok.lower() if not _DEVANAGARI_RE.search(tok) else tok
        if norm_key in seen:
            continue
        seen.add(norm_key)
        cleaned.append(norm_key)
        if len(cleaned) >= MAX_ALIASES_PER_SKU:
            break
    return cleaned


def _get_gemini_api_key() -> Optional[str]:
    env_key = os.getenv("GEMINI_API_KEY")
    if env_key and env_key.strip():
        return env_key.strip()
    cfg_key = getattr(settings, "GEMINI_API_KEY", None)
    return cfg_key.strip() if isinstance(cfg_key, str) and cfg_key.strip() else None


def _get_gemini_model() -> str:
    env_model = os.getenv("GEMINI_OCR_MODEL")
    if env_model and env_model.strip():
        return env_model.strip()
    return DEFAULT_GEMINI_ALIAS_MODEL


async def generate_hindi_aliases_batch(
    items: List[Dict[str, str]],
    *,
    api_key: Optional[str] = None,
    model: Optional[str] = None,
    timeout: float = ALIAS_TIMEOUT_SECONDS,
) -> Dict[str, List[str]]:
    """
    Generate Devanagari + Roman Hinglish aliases for a batch of SKUs in ONE Gemini REST call.
    Returns `{sku_id: [alias, ...]}`. Gracefully returns `{}` on missing key or error.
    """
    if not items:
        return {}

    resolved_key = (api_key or "").strip() or _get_gemini_api_key()
    if not resolved_key:
        return {}

    resolved_model = (model or "").strip() or _get_gemini_model()
    url = f"{GEMINI_API_BASE}/{resolved_model}:generateContent"
    payload = {
        "systemInstruction": {"parts": [{"text": _ALIAS_SYSTEM_INSTRUCTION}]},
        "contents": [
            {
                "role": "user",
                "parts": [{"text": json.dumps(items, ensure_ascii=False)}],
            }
        ],
        "generationConfig": {
            "temperature": 0.1,
            "responseMimeType": "application/json",
            "thinkingConfig": {"thinkingBudget": 0},
        },
    }
    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": resolved_key,
    }

    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, json=payload, headers=headers)
        if resp.status_code != 200:
            logger.warning("Gemini alias generation HTTP %s: %s", resp.status_code, resp.text[:200])
            return {}
        body = resp.json()
        candidates = body.get("candidates") or []
        parts = (candidates[0].get("content") or {}).get("parts") or []
        raw_text = "".join(str(p.get("text") or "") for p in parts).strip()
        if raw_text.startswith("```"):
            raw_text = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text, flags=re.DOTALL).strip()
        parsed = json.loads(raw_text)
        if not isinstance(parsed, dict):
            return {}

        valid_ids = {str(it["sku_id"]) for it in items if it.get("sku_id")}
        out: Dict[str, List[str]] = {}
        for sku_id, alias_list in parsed.items():
            sid = str(sku_id)
            if sid not in valid_ids or not isinstance(alias_list, list):
                continue
            cleaned = normalize_aliases(alias_list)
            if cleaned:
                out[sid] = cleaned
        return out
    except Exception as exc:
        logger.warning("Gemini alias generation failed: %s", exc)
        return {}


async def enrich_missing_sku_aliases_on_conn(
    db: Any,
    store_id: Optional[str] = None,
    sku_ids: Optional[List[str]] = None,
    *,
    shop_id: str = DEFAULT_SHOP_ID,
    use_gemini: bool = True,
    api_key: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Find shop-scoped SKUs lacking a Hindi (Devanagari) alias, generate aliases in one
    batched Gemini request (plus deterministic medical aliases), and persist to
    `skus.hinglish_aliases_json`. Never modifies `ledger_events`.
    """
    if sku_ids is not None and len(sku_ids) == 0:
        return {"checked": 0, "updated": 0, "updated_sku_ids": []}

    tenant_id = _resolve_tenant_id(shop_id=shop_id, store_id=store_id)
    tenant_sql, tenant_params = _tenant_where_clause(tenant_id)

    if sku_ids:
        placeholders = ",".join("?" for _ in sku_ids)
        cur = await db.execute(
            f"SELECT id, mode, name, base_unit, dosage_form, hinglish_aliases_json "
            f"FROM skus WHERE {tenant_sql} AND id IN ({placeholders})",
            [*tenant_params, *sku_ids],
        )
    else:
        cur = await db.execute(
            f"SELECT id, mode, name, base_unit, dosage_form, hinglish_aliases_json "
            f"FROM skus WHERE {tenant_sql}",
            tenant_params,
        )
    rows = await cur.fetchall()

    missing_rows = []
    parsed_by_id: Dict[str, List[str]] = {}
    for row in rows:
        try:
            existing = json.loads(row["hinglish_aliases_json"] or "[]")
            if not isinstance(existing, list):
                existing = []
        except Exception:
            existing = []
        parsed_by_id[row["id"]] = existing
        if not has_hindi_alias(existing):
            missing_rows.append(row)

    if not missing_rows:
        return {"checked": len(rows), "updated": 0, "updated_sku_ids": []}

    generated_map: Dict[str, List[str]] = {}
    if use_gemini:
        batch_payload = [
            {"sku_id": r["id"], "name": r["name"], "mode": r["mode"]}
            for r in missing_rows
        ]
        generated_map = await generate_hindi_aliases_batch(batch_payload, api_key=api_key)

    updated_ids: List[str] = []
    for row in missing_rows:
        sid = row["id"]
        existing = parsed_by_id[sid]
        merged: List[str] = list(existing)

        if row["mode"] == "medical" or PhoneticMatcher.looks_like_medical_name(row["name"]):
            for extra in PhoneticMatcher.derive_medical_aliases(
                row["name"],
                base_unit=row["base_unit"] or "",
                dosage_form=row["dosage_form"],
            ):
                if extra not in merged:
                    merged.append(extra)

        for extra in generated_map.get(sid, []):
            if extra not in merged:
                merged.append(extra)

        final_aliases = normalize_aliases(merged, sku_name=row["name"])
        if final_aliases != existing:
            await db.execute(
                f"UPDATE skus SET hinglish_aliases_json = ? WHERE id = ? AND {tenant_sql}",
                [json.dumps(final_aliases, ensure_ascii=False), sid, *tenant_params],
            )
            updated_ids.append(sid)

    if updated_ids:
        await db.commit()

    return {
        "checked": len(rows),
        "updated": len(updated_ids),
        "updated_sku_ids": updated_ids,
    }


async def enrich_missing_sku_aliases(
    db_path: str,
    store_id: Optional[str] = None,
    sku_ids: Optional[List[str]] = None,
    *,
    shop_id: str = DEFAULT_SHOP_ID,
) -> Dict[str, Any]:
    """Background-task safe entrypoint using its own DB connection."""
    tenant_id = _resolve_tenant_id(shop_id=shop_id, store_id=store_id)
    try:
        conn = await get_db_connection(db_path)
        try:
            return await enrich_missing_sku_aliases_on_conn(
                conn,
                store_id=tenant_id,
                sku_ids=sku_ids,
                shop_id=tenant_id,
                use_gemini=True,
            )
        finally:
            await conn.close()
    except Exception as exc:
        logger.warning("Background Hindi alias enrichment failed for %s: %s", tenant_id, exc)
        return {"checked": 0, "updated": 0, "updated_sku_ids": []}
