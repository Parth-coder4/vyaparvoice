"""
VyaparVoice v2.0 - Pure-Python Spatial Slicer for HF RapidOCR Word-Level Tokens.
Render 512MB invariant: Pure Python stdlib only (no cv2, numpy, torch, onnxruntime).

Pipeline:
1. Normalize bbox tokens ([bbox, text, conf]) from 4-point polygons or [x1, y1, x2, y2].
2. Anchor-based logical zone slicing (HEADER / TABLE / FOOTER) using COLUMN_ANCHORS.
3. Slope-aware Y-row clustering (0.55 * median_height + local dy/dx baseline slope)
   and X-column bucketing (preserving blank cells such as Pack without shifting).
4. Domain-specific field normalization for Medical, Kirana, and Electrical bills.
"""

from __future__ import annotations

import calendar
import re
import statistics
from dataclasses import asdict, dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Tuple


# Canonical table column names and their recognized header aliases (lowercase).
COLUMN_HEADER_ALIASES: Dict[str, Tuple[str, ...]] = {
    "sn": ("sn", "s.no", "sno", "s.n", "sr", "sr.no", "srno", "sl", "sl.no", "slno", "no."),
    "qty": ("qty", "qnty", "quantity", "qty.", "pcs", "units"),
    "pack": ("pack", "pkg", "packing", "pck", "pack."),
    "product": (
        "product",
        "particulars",
        "description",
        "item",
        "item name",
        "product name",
        "name of item",
        "goods",
        "medicine",
        "item/particulars",
    ),
    "batch": ("batch", "batch no", "batchno", "b.no", "bno", "batch.", "lot"),
    "exp": ("exp", "exp.", "expiry", "exp date", "exp.dt", "exp dt", "expiry date"),
    "hsn": ("hsn", "hsn/sac", "hsn code", "hsncode", "sac"),
    "mrp": ("mrp", "m.r.p", "m.r.p.", "max retail price", "maximum retail price"),
    "rate": ("rate", "price", "p.rate", "prate", "pts", "ptr", "unit rate", "net rate", "disc rate"),
    "dis": ("dis", "disc", "dis%", "disc%", "discount", "dis.", "disc."),
    "sgst": ("sgst", "sgst%", "sgst amt", "sgst."),
    "cgst": ("cgst", "cgst%", "cgst amt", "cgst."),
    "amount": ("amount", "amt", "total", "net amt", "net amount", "value", "amt."),
}

# Flattened lookup from normalized alias -> canonical column name.
_ALIAS_TO_CANONICAL: Dict[str, str] = {}
for _canon, _aliases in COLUMN_HEADER_ALIASES.items():
    for _alias in _aliases:
        _ALIAS_TO_CANONICAL[_alias] = _canon

# Footer boundary markers (uppercase).
_FOOTER_MARKERS = (
    "GRAND TOTAL",
    "SUB TOTAL",
    "SUBTOTAL",
    "NET TOTAL",
    "NET AMOUNT",
    "NET PAYABLE",
    "ROUND OFF",
    "ROUNDOFF",
    "AMOUNT IN WORDS",
    "GST SUMMARY",
    "TAX SUMMARY",
    "CLASS",
)

_HEADER_NOISE_PATTERNS = (
    r"\bTAX\s+INVOICE\b",
    r"\bCASH\s+MEMO\b",
    r"\bESTIMATE\b",
    r"\bBILL\s+OF\s+SUPPLY\b",
    r"\bGSTIN\b",
    r"\bINVOICE\s*(NO|NUMBER|#)\b",
    r"\bDATE\b",
    r"\bPHONE\b",
    r"\bPH\s*:",
    r"\bMOB\b",
    r"\bDL\s*NO\b",
)

_GSTIN_RE = re.compile(r"\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b")
_INV_NO_RE = re.compile(
    r"(?:INV(?:OICE)?\s*(?:NO|NUM|NUMBER|#)?|BILL\s*NO)\s*[:.\-#]?\s*([A-Z0-9][A-Z0-9/\-]{1,24})",
    re.IGNORECASE,
)
_DATE_RE = re.compile(r"\b(\d{1,4})[/\-.](\d{1,2})[/\-.](\d{2,4})\b")
_EXP_MY_RE = re.compile(r"^\s*(\d{1,2})\s*[/\-.]\s*(\d{2,4})\s*$")
_EXP_YMD_RE = re.compile(r"^\s*(\d{4})-(\d{2})-(\d{2})\s*$")
_NUMERIC_RE = re.compile(r"[-+]?\d[\d,]*\.?\d*")

_KIRANA_UNIT_RE = re.compile(
    r"\b(peti|pkt|packet|bag|box|tin|case|carton|ctn|jar|btl|bottle|kg|g|gm|l|ltr|ml|pcs|pc|dz|dozen)\b",
    re.IGNORECASE,
)
_KIRANA_PACK_EXPR_RE = re.compile(
    r"\b(\d+\s*[*xX]\s*\d+(?:\s*(?:g|gm|kg|ml|l|pcs))?)\b",
    re.IGNORECASE,
)
_ELEC_SPEC_RE = re.compile(
    r"\b(\d+(?:\.\d+)?\s*(?:w|watt|watts|v|volt|volts|a|amp|amps|kv|kva|sqmm|mm|m|mtr|coil|hz))\b",
    re.IGNORECASE,
)
_ELEC_WARRANTY_RE = re.compile(
    r"\b(\d{1,2})\s*(?:yr|yrs|year|years|m|mo|mos|month|months)\s*(?:warr(?:anty)?|guar(?:antee)?)?\b",
    re.IGNORECASE,
)


@dataclass
class OcrToken:
    """Normalized OCR token with bounding box geometry."""

    text: str
    conf: float
    x_min: float
    y_min: float
    x_max: float
    y_max: float
    cx: float
    cy: float
    width: float
    height: float


@dataclass
class SegmentedBill:
    """Structured output returned by segment_ocr_tokens."""

    header: Dict[str, Any]
    items: List[Dict[str, Any]]
    footer: Dict[str, Any]
    column_anchors: Dict[str, Dict[str, float]]
    has_pack_col: bool
    column_schema: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    def __getitem__(self, key: str) -> Any:
        return getattr(self, key)

    def get(self, key: str, default: Any = None) -> Any:
        return getattr(self, key, default)

    def __contains__(self, key: str) -> bool:
        return hasattr(self, key) and key in (
            "header",
            "items",
            "footer",
            "column_anchors",
            "has_pack_col",
            "column_schema",
        )

    def keys(self) -> Tuple[str, ...]:
        return (
            "header",
            "items",
            "footer",
            "column_anchors",
            "has_pack_col",
            "column_schema",
        )


def _normalize_token(raw_token: Any) -> Optional[OcrToken]:
    """Convert raw RapidOCR token ([bbox, text, conf] or dict) into OcrToken."""
    bbox: Any = None
    text: str = ""
    conf: float = 1.0

    if isinstance(raw_token, dict):
        bbox = raw_token.get("bbox") or raw_token.get("box")
        text = str(raw_token.get("text", "")).strip()
        conf = float(raw_token.get("conf", raw_token.get("confidence", 1.0)))
    elif isinstance(raw_token, (list, tuple)) and len(raw_token) >= 2:
        bbox = raw_token[0]
        text = str(raw_token[1]).strip()
        if len(raw_token) >= 3 and raw_token[2] is not None:
            conf = float(raw_token[2])
    else:
        return None

    if not text or not bbox:
        return None

    # Support 4-point polygon [[x1,y1],[x2,y2],[x3,y3],[x4,y4]]
    if isinstance(bbox[0], (list, tuple)):
        xs = [float(pt[0]) for pt in bbox]
        ys = [float(pt[1]) for pt in bbox]
        x_min, x_max = min(xs), max(xs)
        y_min, y_max = min(ys), max(ys)
    # Support flat [x1, y1, x2, y2]
    elif len(bbox) == 4:
        x1, y1, x2, y2 = (float(v) for v in bbox)
        x_min, x_max = min(x1, x2), max(x1, x2)
        y_min, y_max = min(y1, y2), max(y1, y2)
    else:
        return None

    width = max(0.0, x_max - x_min)
    height = max(0.0, y_max - y_min)
    return OcrToken(
        text=text,
        conf=conf,
        x_min=x_min,
        y_min=y_min,
        x_max=x_max,
        y_max=y_max,
        cx=(x_min + x_max) / 2.0,
        cy=(y_min + y_max) / 2.0,
        width=width,
        height=height,
    )


def _canonical_header_name(text: str) -> Optional[str]:
    """Map raw token text to a canonical table column name if recognized."""
    cleaned = re.sub(r"[^a-z0-9.%/-]+", " ", text.lower()).strip()
    if not cleaned:
        return None
    if cleaned in _ALIAS_TO_CANONICAL:
        return _ALIAS_TO_CANONICAL[cleaned]
    stripped = cleaned.rstrip(".:")
    if stripped in _ALIAS_TO_CANONICAL:
        return _ALIAS_TO_CANONICAL[stripped]
    # Check individual words inside a combined header token (e.g., "Batch No")
    for alias, canon in _ALIAS_TO_CANONICAL.items():
        if len(alias) >= 3 and re.search(rf"\b{re.escape(alias)}\b", cleaned):
            return canon
    return None


def _fit_line_slope(points: Sequence[Tuple[float, float]]) -> Tuple[float, float]:
    """
    Compute ordinary least-squares line y = slope * x + intercept.
    Returns (slope, intercept). Clamps slope to [-0.25, 0.25] to guard against
    vertical/degenerate fits.
    """
    n = len(points)
    if n == 0:
        return 0.0, 0.0
    if n == 1:
        return 0.0, points[0][1]

    mean_x = sum(p[0] for p in points) / n
    mean_y = sum(p[1] for p in points) / n
    denom = sum((p[0] - mean_x) ** 2 for p in points)
    if denom <= 1e-9:
        return 0.0, mean_y

    slope = sum((p[0] - mean_x) * (p[1] - mean_y) for p in points) / denom
    slope = max(-0.25, min(0.25, slope))
    intercept = mean_y - slope * mean_x
    return slope, intercept


def _estimate_global_slope(tokens: List[OcrToken], median_height: float) -> float:
    """
    Estimate baseline tilt (dy/dx) from horizontally separated token pairs
    or from candidate header anchor tokens.
    """
    if len(tokens) < 2:
        return 0.0

    # First try fitting candidate header tokens if >= 3 exist in a tight band.
    header_candidates = [t for t in tokens if _canonical_header_name(t.text) is not None]
    if len(header_candidates) >= 3:
        # Try each candidate as a seed and pick the largest collinear subset.
        best_group: List[OcrToken] = []
        y_tol = max(1e-5, 0.75 * median_height)
        for seed in header_candidates:
            group = [t for t in header_candidates if abs(t.cy - seed.cy) <= 3.0 * y_tol]
            if len(group) > len(best_group):
                best_group = group
        if len(best_group) >= 3:
            slope, _ = _fit_line_slope([(t.cx, t.cy) for t in best_group])
            return slope

    # Fallback: median slope of nearest-right-neighbor pairs with small tilt.
    sorted_x = sorted(tokens, key=lambda t: t.cx)
    slopes: List[float] = []
    min_dx = max(1e-4, 2.0 * median_height)
    for i, t1 in enumerate(sorted_x):
        for t2 in sorted_x[i + 1 : i + 8]:
            dx = t2.cx - t1.cx
            if dx < min_dx:
                continue
            dy = t2.cy - t1.cy
            if abs(dy) <= 1.5 * median_height and abs(dy / dx) <= 0.20:
                slopes.append(dy / dx)
                break

    if slopes:
        return max(-0.25, min(0.25, statistics.median(slopes)))
    return 0.0


def _cluster_rows_slope_aware(
    tokens: List[OcrToken],
    median_height: float,
    global_slope: float,
) -> List[List[OcrToken]]:
    """
    Cluster tokens into visual rows using adaptive Y-threshold (0.55 * median_height)
    and local left-to-right baseline slope (dy/dx).
    """
    if not tokens:
        return []

    y_thresh = max(1e-5, 0.55 * median_height)
    # Sort by deskewed Y first, then left-to-right X.
    ordered = sorted(tokens, key=lambda t: (t.cy - global_slope * t.cx, t.cx))

    rows: List[List[OcrToken]] = []
    row_models: List[Tuple[float, float]] = []  # (local_slope, intercept)

    for tok in ordered:
        best_idx = -1
        best_dist = y_thresh + 1.0

        # Check recent rows (most likely match) for smallest vertical residual.
        start_idx = max(0, len(rows) - 6)
        for idx in range(start_idx, len(rows)):
            slope, intercept = row_models[idx]
            expected_y = slope * tok.cx + intercept
            dist = abs(tok.cy - expected_y)
            if dist <= y_thresh and dist < best_dist:
                best_dist = dist
                best_idx = idx

        if best_idx == -1:
            rows.append([tok])
            intercept = tok.cy - global_slope * tok.cx
            row_models.append((global_slope, intercept))
        else:
            row = rows[best_idx]
            row.append(tok)
            xs = [t.cx for t in row]
            span_x = max(xs) - min(xs)
            if len(row) >= 3 and span_x >= max(1e-4, 3.0 * median_height):
                local_slope, local_intercept = _fit_line_slope([(t.cx, t.cy) for t in row])
                # Blend local slope with global slope for stability
                blended_slope = 0.7 * local_slope + 0.3 * global_slope
                mean_x = sum(t.cx for t in row) / len(row)
                mean_y = sum(t.cy for t in row) / len(row)
                row_models[best_idx] = (blended_slope, mean_y - blended_slope * mean_x)
            else:
                mean_x = sum(t.cx for t in row) / len(row)
                mean_y = sum(t.cy for t in row) / len(row)
                row_models[best_idx] = (global_slope, mean_y - global_slope * mean_x)

    # Sort tokens left-to-right within each row, and sort rows top-to-bottom.
    for row in rows:
        row.sort(key=lambda t: t.cx)
    rows.sort(key=lambda r: statistics.median(t.cy - global_slope * t.cx for t in r))
    return rows


def _find_column_anchor_row(rows: List[List[OcrToken]]) -> Optional[int]:
    """
    Find the row index containing >= 3 known table column headers.
    If multiple rows qualify, pick the one with the highest count of distinct canonical headers.
    """
    best_idx: Optional[int] = None
    best_count = 2  # Must be >= 3

    for idx, row in enumerate(rows):
        matched_cols = set()
        for tok in row:
            canon = _canonical_header_name(tok.text)
            if canon is not None:
                matched_cols.add(canon)
        if len(matched_cols) > best_count:
            best_count = len(matched_cols)
            best_idx = idx

    return best_idx


def _build_column_anchors(anchor_row: List[OcrToken]) -> Dict[str, Dict[str, float]]:
    """
    Build X-column intervals from the detected COLUMN_ANCHORS row.
    Uses gap midpoints between adjacent header bounding boxes when non-overlapping,
    falling back to center midpoints, so wide columns like Product do not lose
    leading characters into a blank Pack column.
    """
    detected: List[Tuple[str, OcrToken]] = []
    seen = set()
    for tok in sorted(anchor_row, key=lambda t: t.cx):
        canon = _canonical_header_name(tok.text)
        if canon and canon not in seen:
            seen.add(canon)
            detected.append((canon, tok))

    anchors: Dict[str, Dict[str, float]] = {}
    if not detected:
        return anchors

    n = len(detected)
    for i, (col_name, tok) in enumerate(detected):
        if i == 0:
            left = float("-inf")
        else:
            prev_tok = detected[i - 1][1]
            if prev_tok.x_max <= tok.x_min:
                # Place split closer to the narrower/preceding header if current is product
                if col_name == "product":
                    left = prev_tok.x_max + 0.35 * (tok.x_min - prev_tok.x_max)
                else:
                    left = (prev_tok.x_max + tok.x_min) / 2.0
            else:
                left = (prev_tok.cx + tok.cx) / 2.0

        if i == n - 1:
            right = float("inf")
        else:
            next_tok = detected[i + 1][1]
            if tok.x_max <= next_tok.x_min:
                if detected[i + 1][0] == "product":
                    right = tok.x_max + 0.35 * (next_tok.x_min - tok.x_max)
                else:
                    right = (tok.x_max + next_tok.x_min) / 2.0
            else:
                right = (tok.cx + next_tok.cx) / 2.0

        anchors[col_name] = {
            "left": left,
            "right": right,
            "cx": tok.cx,
            "x_min": tok.x_min,
            "x_max": tok.x_max,
        }

    return anchors


def _json_safe_anchors(anchors: Dict[str, Dict[str, float]]) -> Dict[str, Dict[str, float]]:
    """Replace -inf/inf with large finite bounds for JSON serialization."""
    safe: Dict[str, Dict[str, float]] = {}
    for col, bounds in anchors.items():
        left = bounds["left"]
        right = bounds["right"]
        safe[col] = {
            "left": -1e9 if left == float("-inf") else round(left, 6),
            "right": 1e9 if right == float("inf") else round(right, 6),
            "cx": round(bounds["cx"], 6),
            "x_min": round(bounds["x_min"], 6),
            "x_max": round(bounds["x_max"], 6),
        }
    return safe


def _is_footer_row(row: List[OcrToken]) -> bool:
    """Detect whether a row marks the start of the FOOTER block."""
    row_text = " ".join(t.text for t in row).upper()
    for marker in _FOOTER_MARKERS:
        if marker in row_text:
            return True
    return False


def _assign_token_to_column(
    tok: OcrToken,
    anchors: Dict[str, Dict[str, float]],
) -> Optional[str]:
    """Bucket a token into a column purely by its X coordinate."""
    for col_name, bounds in anchors.items():
        if bounds["left"] <= tok.cx < bounds["right"]:
            return col_name

    # Fallback: nearest column center
    if anchors:
        return min(anchors.keys(), key=lambda c: abs(tok.cx - anchors[c]["cx"]))
    return None


def normalize_expiry_date(raw_exp: str) -> str:
    """
    Normalize Medical expiry date (`M/YY`, `MM/YY`, `MM/YYYY`, `YYYY-MM-DD`)
    to ISO `YYYY-MM-last_day` (e.g. `08/27` -> `2027-08-31`).
    """
    if not raw_exp:
        return ""
    cleaned = raw_exp.strip()
    if _EXP_YMD_RE.match(cleaned):
        return cleaned

    m = _EXP_MY_RE.match(cleaned)
    if m:
        month = int(m.group(1))
        year_raw = m.group(2)
        year = 2000 + int(year_raw) if len(year_raw) == 2 else int(year_raw)
        if 1 <= month <= 12 and 2000 <= year <= 2199:
            last_day = calendar.monthrange(year, month)[1]
            return f"{year:04d}-{month:02d}-{last_day:02d}"

    return cleaned


def _normalize_date_str(raw_date: str) -> str:
    """Normalize DD/MM/YYYY or DD-MM-YY to YYYY-MM-DD when unambiguous."""
    m = _DATE_RE.search(raw_date)
    if not m:
        return ""
    p1, p2, p3 = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if p1 > 1900:  # YYYY-MM-DD
        year, month, day = p1, p2, p3
    else:
        day, month = p1, p2
        year = 2000 + p3 if p3 < 100 else p3
    if 1 <= month <= 12 and 1 <= day <= 31:
        return f"{year:04d}-{month:02d}-{day:02d}"
    return m.group(0)


def _normalize_domain_item(row_dict: Dict[str, str], mode: str) -> Dict[str, Any]:
    """Normalize domain-specific fields on a bucketed table row."""
    item: Dict[str, Any] = dict(row_dict)

    if mode == "medical":
        if "batch" in item and item["batch"]:
            item["batch_no"] = re.sub(r"\s+", "", item["batch"]).upper()
        if "exp" in item and item["exp"]:
            item["expiry_date"] = normalize_expiry_date(item["exp"])
        if "hsn" in item and item["hsn"]:
            item["hsn_code"] = re.sub(r"[^0-9]", "", item["hsn"])

    elif mode == "kirana":
        combined = f"{item.get('pack', '')} {item.get('product', '')} {item.get('qty', '')}".strip()
        unit_m = _KIRANA_UNIT_RE.search(combined)
        if unit_m:
            unit_norm = unit_m.group(1).lower()
            if unit_norm in ("packet",):
                unit_norm = "pkt"
            elif unit_norm in ("ltr",):
                unit_norm = "l"
            elif unit_norm in ("gm",):
                unit_norm = "g"
            item["pack_unit"] = unit_norm
        pack_expr_m = _KIRANA_PACK_EXPR_RE.search(combined)
        if pack_expr_m:
            item["pack_spec"] = re.sub(r"\s+", "", pack_expr_m.group(1).lower())

    elif mode == "electrical":
        combined = f"{item.get('product', '')} {item.get('pack', '')}".strip()
        specs = [re.sub(r"\s+", "", m.group(1).upper()) for m in _ELEC_SPEC_RE.finditer(combined)]
        if specs:
            item["specs"] = specs
        warr_m = _ELEC_WARRANTY_RE.search(combined)
        if warr_m:
            val = int(warr_m.group(1))
            matched_text = warr_m.group(0).lower()
            item["warranty_months"] = val * 12 if ("yr" in matched_text or "year" in matched_text) else val

    return item


def _parse_header_block(header_rows: List[List[OcrToken]]) -> Dict[str, Any]:
    """Extract structured metadata from the HEADER zone."""
    raw_lines = [" ".join(t.text for t in row) for row in header_rows]
    full_text = "\n".join(raw_lines)

    gstin_m = _GSTIN_RE.search(full_text)
    inv_m = _INV_NO_RE.search(full_text)
    date_norm = _normalize_date_str(full_text)

    distributor_name = ""
    for line in raw_lines:
        upper = line.upper()
        if any(re.search(pat, upper) for pat in _HEADER_NOISE_PATTERNS):
            continue
        if len(line.strip()) >= 3:
            distributor_name = line.strip()
            break

    return {
        "distributor_name": distributor_name,
        "invoice_no": inv_m.group(1).strip() if inv_m else "",
        "invoice_date": date_norm,
        "gstin": gstin_m.group(0) if gstin_m else "",
        "raw_lines": raw_lines,
    }


def _extract_last_number(text: str) -> Optional[str]:
    matches = _NUMERIC_RE.findall(text)
    if not matches:
        return None
    return matches[-1].replace(",", "")


def _parse_footer_block(footer_rows: List[List[OcrToken]]) -> Dict[str, Any]:
    """Extract totals and tax summary lines from the FOOTER zone."""
    raw_lines = [" ".join(t.text for t in row) for row in footer_rows]
    subtotal: Optional[str] = None
    grand_total: Optional[str] = None
    round_off: Optional[str] = None
    sgst_total: Optional[str] = None
    cgst_total: Optional[str] = None
    gst_slabs: List[str] = []

    for line in raw_lines:
        upper = line.upper()
        if "SUB TOTAL" in upper or "SUBTOTAL" in upper:
            subtotal = _extract_last_number(line) or subtotal
        elif "GRAND TOTAL" in upper or "NET PAYABLE" in upper or "NET AMOUNT" in upper:
            grand_total = _extract_last_number(line) or grand_total
        elif "ROUND OFF" in upper or "ROUNDOFF" in upper:
            round_off = _extract_last_number(line) or round_off
        elif "SGST" in upper and "CGST" not in upper:
            sgst_total = _extract_last_number(line) or sgst_total
        elif "CGST" in upper and "SGST" not in upper:
            cgst_total = _extract_last_number(line) or cgst_total
        elif "CLASS" in upper or "GST" in upper:
            gst_slabs.append(line)

    return {
        "subtotal": subtotal,
        "sgst_total": sgst_total,
        "cgst_total": cgst_total,
        "round_off": round_off,
        "grand_total": grand_total,
        "gst_slabs": gst_slabs,
        "raw_lines": raw_lines,
    }


def segment_ocr_tokens(
    tokens: Sequence[Any],
    mode: str = "kirana",
    saved_anchors: Optional[Dict[str, Dict[str, float]]] = None,
) -> SegmentedBill:
    """
    Pure-Python spatial slicer for HF RapidOCR word-level tokens.

    Args:
        tokens: Sequence of [bbox, text, conf] (4-point polygon or [x1,y1,x2,y2]).
        mode: Store mode ("kirana", "medical", "electrical").
        saved_anchors: Optional saved column_anchors dict from bill_template_store.

    Returns:
        SegmentedBill (supports both attribute and dict-style access).
    """
    norm_tokens: List[OcrToken] = []
    for raw in tokens:
        tok = _normalize_token(raw)
        if tok is not None:
            norm_tokens.append(tok)

    if not norm_tokens:
        anchors_safe = _json_safe_anchors(saved_anchors) if saved_anchors else {}
        schema = list(anchors_safe.keys())
        return SegmentedBill(
            header={"distributor_name": "", "invoice_no": "", "invoice_date": "", "gstin": "", "raw_lines": []},
            items=[],
            footer={"subtotal": None, "sgst_total": None, "cgst_total": None, "round_off": None, "grand_total": None, "gst_slabs": [], "raw_lines": []},
            column_anchors=anchors_safe,
            has_pack_col="pack" in schema,
            column_schema=schema,
        )

    heights = [t.height for t in norm_tokens if t.height > 0]
    median_height = statistics.median(heights) if heights else 1.0
    global_slope = _estimate_global_slope(norm_tokens, median_height)
    rows = _cluster_rows_slope_aware(norm_tokens, median_height, global_slope)

    anchor_row_idx = _find_column_anchor_row(rows)

    if anchor_row_idx is not None:
        raw_anchors = _build_column_anchors(rows[anchor_row_idx])
        header_rows = rows[:anchor_row_idx]
        after_anchor_rows = rows[anchor_row_idx + 1 :]
    elif saved_anchors:
        raw_anchors = {
            k: {
                "left": float(v["left"]),
                "right": float(v["right"]),
                "cx": float(v.get("cx", (v["left"] + v["right"]) / 2.0)),
                "x_min": float(v.get("x_min", v["left"])),
                "x_max": float(v.get("x_max", v["right"])),
            }
            for k, v in saved_anchors.items()
        }
        header_rows = []
        after_anchor_rows = rows
    else:
        raw_anchors = {}
        header_rows = rows
        after_anchor_rows = []

    # Split TABLE vs FOOTER at first footer marker row
    footer_idx: Optional[int] = None
    for i, row in enumerate(after_anchor_rows):
        if _is_footer_row(row):
            footer_idx = i
            break

    if footer_idx is not None:
        table_rows = after_anchor_rows[:footer_idx]
        footer_rows = after_anchor_rows[footer_idx:]
    else:
        table_rows = after_anchor_rows
        footer_rows = []

    column_schema = list(raw_anchors.keys())
    has_pack_col = "pack" in column_schema

    items: List[Dict[str, Any]] = []
    for row in table_rows:
        bucketed: Dict[str, List[str]] = {col: [] for col in column_schema}
        for tok in row:
            col = _assign_token_to_column(tok, raw_anchors)
            if col is not None:
                bucketed[col].append(tok.text)

        row_dict: Dict[str, str] = {col: " ".join(parts).strip() for col, parts in bucketed.items()}
        if not any(row_dict.values()):
            continue
        items.append(_normalize_domain_item(row_dict, mode))

    return SegmentedBill(
        header=_parse_header_block(header_rows),
        items=items,
        footer=_parse_footer_block(footer_rows),
        column_anchors=_json_safe_anchors(raw_anchors),
        has_pack_col=has_pack_col,
        column_schema=column_schema,
    )
