"""
VyaparVoice v2.0 - SPIKE-1 Hinglish ASR Phonetic Fraction Parser Latency Spike Tests.
Contract Version: v1.0 (SPIKE-1, R1, NFR1, NFR4, C2, C4).

Validates:
1. Indian Hinglish Phonetic Normalization & Trigram Matching:
   - "Parle Ji" -> "Parle-G 80g" (SKU-KIR-005)
   - "Ajithral" -> "Azithral 500" (SKU-MED-004)
   - "Ogamentin" -> "Augmentin 625 Duo" (SKU-MED-003)
   - "Finolex taar" -> "Finolex 2.5mm FR Wire" (SKU-ELE-001)
2. 0.85 Confidence Floor: Ambiguous "Havells MCB" returns confidence < 0.85 (0.78)
   and 2PC VoiceClarification ("16 Amp (Solah)" vs "32 Amp (Battis)").
3. Colloquial Price Points: "20 wala nariyal tel" -> price-targeted resolution (2000 paise).
4. Indian Fractions & Bulk Units: paav (250g), aadha (500g), dedh (1.5), dhai (2.5),
   peti (24x), patta/strip (10x), goli/tab, meter/m.
5. Mid-sentence Self-Corrections & Undo: "nahi 2 nahi 3", "10 peti nahi 8 peti karo", "hata do", "undo".
6. Payment & Khata Tagging: "Raju ke khate mein" -> udhaar, Raju Sharma, UPI, cash.
7. Exact Domain Accuracy (Kirana, Medical, Electrical).
8. Latency Benchmark: P95 offline edge execution < 150ms over 100 iterations.
"""

import time
import pytest
from apps.api.app.services.phonetic_matcher import PhoneticMatcher, CANONICAL_SKUS
from apps.api.app.services.hinglish_parser import HinglishParser
from apps.api.app.mocks.voice_ocr_stubs import VoiceParseResponse, VoiceLineDelta


@pytest.fixture
def parser():
    """HinglishParser instance initialized with canonical master catalog."""
    return HinglishParser()


@pytest.fixture
def matcher():
    """PhoneticMatcher instance initialized with canonical master catalog."""
    return PhoneticMatcher()


# =====================================================================
# 1. PHONETIC NORMALIZATION & MATCHING TESTS (Requirement 2)
# =====================================================================

def test_phonetic_normalization_sound_rules(matcher):
    """Test sound substitutions: ph->f, z->j, th->t, w->v, long vowels, doubled consonants."""
    assert matcher.normalize_phonetic("Phinolex") == matcher.normalize_phonetic("Finolex")
    assert matcher.normalize_phonetic("Ajithral") == matcher.normalize_phonetic("Azithral")
    assert matcher.normalize_phonetic("Hawells") == matcher.normalize_phonetic("Havells")
    assert matcher.normalize_phonetic("Parle Ji") == matcher.normalize_phonetic("Parle-G")
    assert matcher.normalize_phonetic("Ogamentin") == matcher.normalize_phonetic("Augmentin")


def test_phonetic_matching_parle_ji(matcher):
    """'Parle Ji' MUST match 'Parle-G Gold Biscuits 80g' with confidence >= 0.85."""
    cand, clar = matcher.match_sku("Parle Ji", mode="kirana")
    assert cand is not None
    assert cand.sku_id == "SKU-KIR-005"
    assert "Parle-G" in cand.sku_name
    assert cand.score >= 0.85
    assert clar is None


def test_phonetic_matching_ajithral(matcher):
    """'Ajithral' MUST match 'Azithral 500 Tablet' with confidence >= 0.85."""
    cand, clar = matcher.match_sku("Ajithral", mode="medical")
    assert cand is not None
    assert cand.sku_id == "SKU-MED-004"
    assert "Azithral" in cand.sku_name
    assert cand.score >= 0.85
    assert clar is None


def test_phonetic_matching_ogamentin(matcher):
    """'Ogamentin' MUST match 'Augmentin 625 Duo Tablet' with confidence >= 0.85."""
    cand, clar = matcher.match_sku("Ogamentin", mode="medical")
    assert cand is not None
    assert cand.sku_id == "SKU-MED-003"
    assert "Augmentin" in cand.sku_name
    assert cand.score >= 0.85
    assert clar is None


def test_phonetic_matching_finolex_taar(matcher):
    """'Finolex taar' MUST match 'Finolex 2.5 sq mm FR PVC Insulated Wire' with confidence >= 0.85."""
    cand, clar = matcher.match_sku("Finolex taar", mode="electrical")
    assert cand is not None
    assert cand.sku_id == "SKU-ELE-001"
    assert "Finolex" in cand.sku_name
    assert cand.score >= 0.85
    assert clar is None


# =====================================================================
# 2. CONFIDENCE FLOOR (0.85) & 2PC CLARIFICATION (Requirement 3)
# =====================================================================

def test_confidence_floor_ambiguous_havells_mcb(matcher):
    """
    Ambiguous 'Havells MCB' (matching both 16A and 32A) MUST strictly return
    confidence < 0.85 (e.g. 0.78) with a 2PC VoiceClarification payload.
    """
    cand, clar = matcher.match_sku("Havells MCB", mode="electrical")
    assert cand is not None
    # Confidence MUST be strictly under 0.85
    assert cand.score < 0.85
    assert cand.score == 0.78
    assert cand.is_ambiguous is True

    # Clarification payload check
    assert clar is not None
    assert clar.confidence == 0.78
    assert "16 Amp (Solah)" in clar.prompt_hi or "16 Amp" in clar.prompt_hi
    assert len(clar.options) == 2

    labels = [opt["label"] for opt in clar.options]
    assert "16 Amp (Solah)" in labels
    assert "32 Amp (Battis)" in labels

    sku_ids = [opt["sku_id"] for opt in clar.options]
    assert "SKU-ELE-002" in sku_ids  # 16A
    assert "SKU-ELE-003" in sku_ids  # 32A


def test_unambiguous_havells_mcb_variants(matcher):
    """Explicit variants like 'Havells 16A' or 'solah amp' MUST return confidence >= 0.85 without clarification."""
    cand_16, clar_16 = matcher.match_sku("Havells 16A MCB", mode="electrical")
    assert cand_16 is not None
    assert cand_16.sku_id == "SKU-ELE-002"
    assert cand_16.score >= 0.85
    assert clar_16 is None

    cand_32, clar_32 = matcher.match_sku("Havells 32A MCB", mode="electrical")
    assert cand_32 is not None
    assert cand_32.sku_id == "SKU-ELE-003"
    assert cand_32.score >= 0.85
    assert clar_32 is None


# =====================================================================
# 3. COLLOQUIAL PRICE POINTS (Requirement 1)
# =====================================================================

def test_colloquial_price_point_20_wala_nariyal_tel(parser):
    """'20 wala nariyal tel' resolves to price-targeted pack (SKU-KIR-001 @ 2000 paise)."""
    res = parser.parse_command("20 wala nariyal tel", mode="kirana")
    assert len(res.deltas) == 1
    delta = res.deltas[0]
    assert delta.sku_id == "SKU-KIR-001"
    assert delta.qty_input == 1.0
    assert delta.unit_input == "pkt"
    assert delta.unit_price_paise == 2000
    assert delta.line_total_paise == 2000
    assert delta.confidence >= 0.85


def test_colloquial_price_point_multi_pack(parser):
    """'do packet 20 wala nariyal tel' extracts quantity 2.0 with 20 wala pack."""
    res = parser.parse_command("do packet 20 wala nariyal tel", mode="kirana")
    assert len(res.deltas) == 1
    delta = res.deltas[0]
    assert delta.sku_id == "SKU-KIR-001"
    assert delta.qty_input == 2.0
    assert delta.line_total_paise == 4000


# =====================================================================
# 4. INDIAN FRACTIONS & BULK UNITS (Requirement 1)
# =====================================================================

def test_indian_fraction_paav_chini(parser):
    """'paav chini' resolves to 0.25 kg = 250g loose sugar."""
    res = parser.parse_command("paav chini", mode="kirana")
    assert len(res.deltas) == 1
    delta = res.deltas[0]
    assert delta.sku_id == "SKU-KIR-002"
    assert delta.qty_input == 0.25
    assert delta.unit_input == "kg"
    assert delta.qty_base == 250.0
    assert delta.base_unit == "g"


def test_indian_fraction_aadha_kilo(parser):
    """'aadha kilo chini' resolves to 0.5 kg = 500g."""
    res = parser.parse_command("aadha kilo chini", mode="kirana")
    assert len(res.deltas) == 1
    delta = res.deltas[0]
    assert delta.qty_input == 0.5
    assert delta.unit_input == "kg"
    assert delta.qty_base == 500.0
    assert delta.base_unit == "g"


def test_indian_fraction_dedh_kilo(parser):
    """'dedh kilo atta' resolves to 1.5 kg."""
    res = parser.parse_command("dedh kilo aashirvaad atta", mode="kirana")
    assert len(res.deltas) == 1
    assert res.deltas[0].qty_input == 1.5


def test_indian_fraction_dhai_meter(parser):
    """'dhai meter finolex wire' resolves to 2.5 m cut length."""
    res = parser.parse_command("dhai meter finolex wire", mode="electrical")
    assert len(res.deltas) == 1
    delta = res.deltas[0]
    assert delta.qty_input == 2.5
    assert delta.unit_input == "m"
    assert delta.qty_base == 2.5
    assert delta.base_unit == "m"


def test_bulk_unit_peti_multiplier(parser):
    """'10 peti parle g' expands base quantity by pack_size (24x -> 240 packets)."""
    res = parser.parse_command("10 peti parle g", mode="kirana")
    assert len(res.deltas) == 1
    delta = res.deltas[0]
    assert delta.qty_input == 10.0
    assert delta.unit_input == "peti"
    assert delta.qty_base == 240.0
    assert delta.base_unit == "pkt"


def test_medical_units_strip_and_goli(parser):
    """'1 strip calpol' -> 10 tabs; '4 goli augmentin' -> 4 loose tabs."""
    r_strip = parser.parse_command("ek strip calpol", mode="medical")
    assert len(r_strip.deltas) == 1
    assert r_strip.deltas[0].qty_input == 1.0
    assert r_strip.deltas[0].unit_input == "strip"
    assert r_strip.deltas[0].qty_base == 10.0
    assert r_strip.deltas[0].base_unit == "tab"

    r_tab = parser.parse_command("chaar goli augmentin", mode="medical")
    assert len(r_tab.deltas) == 1
    assert r_tab.deltas[0].qty_input == 4.0
    assert r_tab.deltas[0].unit_input == "tab"
    assert r_tab.deltas[0].qty_base == 4.0
    assert r_tab.deltas[0].base_unit == "tab"


# =====================================================================
# 5. MID-SENTENCE SELF-CORRECTIONS & UNDO (Requirement 1)
# =====================================================================

def test_self_correction_nahi_2_nahi_3(parser):
    """'Parle G nahi 2 nahi 3' corrects old qty 2 to new qty 3."""
    res = parser.parse_command("Parle G nahi 2 nahi 3", mode="kirana")
    assert len(res.deltas) == 1
    delta = res.deltas[0]
    assert delta.qty_input == 3.0
    assert delta.qty_base == 3.0
    assert delta.unit_input == "pkt"


def test_self_correction_10_peti_nahi_8_peti(parser):
    """'Parle-G 10 peti nahi 8 peti karo' updates qty to 8 peti (192 base pkts)."""
    res = parser.parse_command("Parle-G 10 peti nahi 8 peti karo", mode="kirana")
    assert len(res.deltas) == 1
    delta = res.deltas[0]
    assert delta.qty_input == 8.0
    assert delta.unit_input == "peti"
    assert delta.qty_base == 192.0  # 8 * 24 pkts


def test_self_correction_do_nahi_teen(parser):
    """'Aashirvaad atta do nahi teen packet' updates qty to 3."""
    res = parser.parse_command("Aashirvaad atta do nahi teen packet", mode="kirana")
    assert len(res.deltas) == 1
    assert res.deltas[0].qty_input == 3.0


def test_command_undo(parser):
    """'undo' or 'wapas lo' emits action='undo' delta."""
    res = parser.parse_command("undo")
    assert len(res.deltas) == 1
    assert res.deltas[0].action == "undo"


def test_command_hata_do(parser):
    """'hata do' emits action='remove' delta."""
    res = parser.parse_command("hata do")
    assert len(res.deltas) == 1
    assert res.deltas[0].action == "remove"


def test_command_specific_item_removal(parser):
    """'maggi hata do' emits action='remove' for Maggi SKU."""
    res = parser.parse_command("maggi hata do", mode="kirana")
    assert len(res.deltas) == 1
    delta = res.deltas[0]
    assert delta.action == "remove"
    assert delta.sku_id == "SKU-KIR-008"
    assert "Maggi" in delta.sku_name


# =====================================================================
# 6. PAYMENT & KHATA TAGGING (Requirement 1)
# =====================================================================

def test_khata_tagging_raju_ke_khate_mein(parser):
    """'Raju ke khate mein' tags payment_mode='udhaar' and customer_name='Raju Sharma'."""
    res = parser.parse_command("1 packet maggi Raju ke khate mein", mode="kirana")
    assert res.payment_mode == "udhaar"
    assert res.customer_name == "Raju Sharma"


def test_payment_tagging_upi(parser):
    """'UPI se payment' sets payment_mode='upi'."""
    res = parser.parse_command("1 packet maggi UPI", mode="kirana")
    assert res.payment_mode == "upi"


def test_payment_tagging_cash(parser):
    """'cash mein' sets payment_mode='cash'."""
    res = parser.parse_command("1 packet maggi cash", mode="kirana")
    assert res.payment_mode == "cash"


# =====================================================================
# 7. MULTI-DOMAIN CANONICAL WORKFLOW ACCURACY (W2, W3, C4)
# =====================================================================

def test_kirana_canonical_w2_raju_udhaar_rs_94(parser):
    """
    Kirana W2 & C4 canonical reconciliation:
    '20 wala nariyal tel, paav chini, Raju ke khate mein'
    - Nariyal Tel 20 wala: 2000 paise (Rs 20)
    - Paav Chini: 7400 paise (Rs 74)
    - Total = 9400 paise (Rs 94.00)
    - Reconciles: Raju Sharma Rs 246 prev due + Rs 94 bill = Rs 340 new due.
    """
    res = parser.parse_command("20 wala nariyal tel, paav chini, Raju ke khate mein", mode="kirana")
    assert isinstance(res, VoiceParseResponse)
    assert res.customer_name == "Raju Sharma"
    assert res.payment_mode == "udhaar"
    assert res.engine_mode == "offline_fallback"
    assert len(res.deltas) == 2

    # Verify line 1: Nariyal Tel 20
    d1 = res.deltas[0]
    assert d1.sku_id == "SKU-KIR-001"
    assert d1.unit_price_paise == 2000
    assert d1.line_total_paise == 2000
    assert d1.qty_input == 1.0
    assert d1.confidence >= 0.85

    # Verify line 2: Paav Chini
    d2 = res.deltas[1]
    assert d2.sku_id == "SKU-KIR-002"
    assert d2.unit_input == "kg"
    assert d2.qty_input == 0.25
    assert d2.qty_base == 250.0
    assert d2.base_unit == "g"
    assert d2.line_total_paise == 7400
    assert d2.confidence >= 0.85

    # Verify total bill = Rs 94.00 (9400 paise)
    total_bill_paise = sum(d.line_total_paise for d in res.deltas)
    assert total_bill_paise == 9400


def test_medical_canonical_w3_schedule_h_and_salt_substitute(parser):
    """
    Medical W3 & C4 canonical workflow:
    'Augmentin 625 Duo 4 goli aur Dolo 650 ek strip'
    - Augmentin 625 Duo: Schedule H loose tabs, batch AUG-2409, 6 tabs remaining in strip.
    - Dolo 650: OTC and Out Of Stock (stock = 0), triggers Calpol 650 substitute (12 strips in stock).
    """
    res = parser.parse_command("Augmentin 625 Duo 4 goli aur Dolo 650 ek strip", mode="medical")
    assert isinstance(res, VoiceParseResponse)
    assert len(res.deltas) == 1

    # Augmentin verification
    d = res.deltas[0]
    assert d.sku_id == "SKU-MED-003"
    assert "Augmentin" in d.sku_name
    assert d.qty_input == 4.0
    assert d.unit_input == "tab"
    assert d.schedule_class == "H"
    assert d.batch_no == "AUG-2409"
    assert d.expiry_date == "08/27"
    assert d.remaining_base_qty == 6.0  # 10 - 4 = 6 tabs remaining in opened strip
    assert d.confidence >= 0.85

    # Salt substitute verification (Dolo 650 OOS -> Calpol 650)
    assert res.salt_substitute is not None
    assert "Dolo 650" in res.salt_substitute.requested_sku
    assert res.salt_substitute.substitute_sku_id == "SKU-MED-002"
    assert "Calpol 650" in res.salt_substitute.substitute_name
    assert res.salt_substitute.strips_in_stock == 12
    assert res.salt_substitute.mrp_paise == 3200


def test_electrical_canonical_w3_wire_and_clarification(parser):
    """
    Electrical W3 & NFR4 canonical workflow:
    'Finolex 2.5mm wire pandrah meter kaat do aur Havells MCB'
    - Finolex Wire: 15m cut from 90m coil -> 75m remaining in open coil, 24M warranty.
    - Havells MCB: Triggers 2PC clarification with confidence 0.78 (< 0.85 floor).
    """
    res = parser.parse_command("Finolex 2.5mm wire pandrah meter kaat do aur Havells MCB", mode="electrical")
    assert isinstance(res, VoiceParseResponse)
    assert len(res.deltas) == 1

    # Wire cut verification
    d = res.deltas[0]
    assert d.sku_id == "SKU-ELE-001"
    assert d.qty_input == 15.0
    assert d.unit_input == "m"
    assert d.qty_base == 15.0
    assert d.base_unit == "m"
    assert d.remaining_base_qty == 75.0  # 90m coil - 15m cut = 75m left in coil
    assert d.warranty_months == 24
    assert d.confidence >= 0.85

    # Havells MCB 2PC clarification verification
    assert res.clarification is not None
    assert res.clarification.confidence == 0.78  # Strictly < 0.85 floor
    assert len(res.clarification.options) == 2
    labels = [opt["label"] for opt in res.clarification.options]
    assert "16 Amp (Solah)" in labels
    assert "32 Amp (Battis)" in labels


# =====================================================================
# 8. OFFLINE LATENCY BENCHMARK (Requirement 1, NFR1: < 150ms p95)
# =====================================================================

def test_offline_latency_benchmark_under_150ms_p95(parser):
    """
    Benchmark deterministic offline Hinglish parsing latency across 100 iterations.
    Asserts P95 latency is strictly < 150ms (NFR1 local offline edge path).
    """
    sample_transcripts = [
        "20 wala nariyal tel, paav chini, Raju ke khate mein",
        "Augmentin 625 Duo 4 goli aur Dolo 650 ek strip",
        "Finolex 2.5mm wire pandrah meter kaat do aur Havells MCB",
        "Parle-G 10 peti nahi 8 peti karo",
        "Aashirvaad atta paanch kilo cash",
        "dhai meter finolex taar UPI",
        "chaar goli combiflam",
        "undo",
        "maggi hata do",
        "Philips 9W bulb do packet cash",
    ]

    latencies_ms = []

    # Warmup
    for text in sample_transcripts[:3]:
        parser.parse_command(text)

    # 100 Benchmark Iterations
    iterations = 100
    for i in range(iterations):
        query = sample_transcripts[i % len(sample_transcripts)]
        t_start = time.perf_counter()
        res = parser.parse_command(query)
        t_elapsed = (time.perf_counter() - t_start) * 1000.0
        latencies_ms.append(t_elapsed)

        # Assert response validity
        assert res.engine_mode == "offline_fallback"
        assert res.latency_ms >= 0

    latencies_ms.sort()
    p50 = latencies_ms[int(0.50 * iterations)]
    p95 = latencies_ms[int(0.95 * iterations)]
    p99 = latencies_ms[int(0.99 * iterations)]
    avg = sum(latencies_ms) / iterations

    print(f"\n[LATENCY BENCHMARK - 100 RUNS] Avg: {avg:.2f}ms | P50: {p50:.2f}ms | P95: {p95:.2f}ms | P99: {p99:.2f}ms")

    # Strict NFR1 / SPIKE-1 assertion: P95 latency MUST be strictly < 150ms!
    assert p95 < 150.0, f"P95 latency {p95:.2f}ms exceeded 150ms SLA!"
    # Even stricter: Average latency should easily be < 25ms offline!
    assert avg < 25.0, f"Average latency {avg:.2f}ms exceeded 25ms target!"
