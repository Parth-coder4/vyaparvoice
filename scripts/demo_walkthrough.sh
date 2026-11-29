#!/usr/bin/env bash
# ==============================================================================
# VyaparVoice v2.0 - Ticket DEMO-1: Reproducible 3-Mode Demo Walkthrough & Audit
#
# Validates W1-W6 against the running local API (http://localhost:8000):
#   W1: Merchant Unlock & Store Setup via OTP 1234
#   W2: Kirana Voice Checkout for Raju Sharma (Rs 246 + Rs 94 = Rs 340 Due)
#   W3: Medical Augmentin 625 Duo FEFO + Dolo-to-Calpol Salt Substitute
#       Electrical Havells MCB 0.78 Confidence 2PC + Finolex 15m Wire Cut
#   W4: Single-Mode Kirana OCR INV-8821 Live Voice Edit (-Rs 480 -> Rs 5,040)
#   W5: Inventory Radar 30-Day FEFO Expiry (Azithral 18d, Amoxicillin 26d) + Mark Return
#   W6: Cryptographic SHA-256 Hash Chain Verification (chain_valid: true)
# ==============================================================================

set -euo pipefail

API_URL="${API_URL:-http://localhost:8000}"
DEMO_REFERENCE_DATE="${DEMO_REFERENCE_DATE:-2026-11-23}"

# Colors for terminal output
BOLD="\033[1m"
GREEN="\033[32m"
RED="\033[31m"
CYAN="\033[36m"
YELLOW="\033[33m"
RESET="\033[0m"

pass_count=0
fail_count=0
start_total_ms=0

get_time_ms() {
    python3 -c "import time; print(int(time.time() * 1000))"
}

log_info() {
    echo -e "${CYAN}[INFO]${RESET} $1"
}

log_pass() {
    local step_name="$1"
    local duration_ms="$2"
    local detail="${3:-}"
    pass_count=$((pass_count + 1))
    printf "${GREEN}${BOLD}[PASS]${RESET} (${YELLOW}%4d ms${RESET}) %-52s %s\n" "$duration_ms" "$step_name" "$detail"
}

log_fail() {
    local step_name="$1"
    local duration_ms="$2"
    local detail="${3:-}"
    fail_count=$((fail_count + 1))
    printf "${RED}${BOLD}[FAIL]${RESET} (${YELLOW}%4d ms${RESET}) %-52s %s\n" "$duration_ms" "$step_name" "$detail"
    echo -e "${RED}[ERROR] Step failed: $step_name - $detail${RESET}"
    exit 1
}

# ------------------------------------------------------------------------------
# 0. Check Environment & Dependencies
# ------------------------------------------------------------------------------
echo -e "${BOLD}========================================================================${RESET}"
echo -e "${BOLD}   VyaparVoice v2.0 - End-to-End Demo Walkthrough & Audit (W1-W6)       ${RESET}"
echo -e "${BOLD}   Anchored Reference Date: ${CYAN}${DEMO_REFERENCE_DATE}${RESET}${BOLD} | API: ${CYAN}${API_URL}${RESET}"
echo -e "${BOLD}========================================================================${RESET}"

if ! command -v curl >/dev/null 2>&1; then
    echo -e "${RED}[FATAL] curl is required but not installed on PATH.${RESET}"
    exit 1
fi

if ! command -v python3 >/dev/null 2>&1; then
    echo -e "${RED}[FATAL] python3 is required but not installed on PATH.${RESET}"
    exit 1
fi

start_total_ms=$(get_time_ms)

# ------------------------------------------------------------------------------
# Step 0: Reset and Re-seed SQLite Database Anchored to 2026-11-23
# ------------------------------------------------------------------------------
log_info "Resetting and re-seeding SQLite database anchored to ${DEMO_REFERENCE_DATE}..."
step_start=$(get_time_ms)

if ! DEMO_REFERENCE_DATE="${DEMO_REFERENCE_DATE}" python3 -m apps.api.app.seed.seed_data --reset >/dev/null 2>&1; then
    duration=$(( $(get_time_ms) - step_start ))
    log_fail "DB Reset & Reseed" "$duration" "Failed to seed SQLite database."
fi
duration=$(( $(get_time_ms) - step_start ))
log_pass "Step 0: SQLite DB Reset & Seed (2026-11-23)" "$duration" "Genesis state ready"

# Verify API is alive and reachable
step_start=$(get_time_ms)
api_ready=0
for i in {1..10}; do
    if curl -s -f "${API_URL}/api/v1/sync/outbox/status" >/dev/null 2>&1; then
        api_ready=1
        break
    fi
    sleep 0.5
done

if [ "$api_ready" -ne 1 ]; then
    echo -e "${RED}[FATAL] Cannot connect to API server at ${API_URL}.${RESET}"
    echo -e "Please start the backend: uvicorn apps.api.app.main:app --port 8000"
    exit 1
fi
duration=$(( $(get_time_ms) - step_start ))
log_pass "Step 0b: API Health & Connectivity Check" "$duration" "Connected to ${API_URL}"

# ------------------------------------------------------------------------------
# Step 1: W1 - Merchant WhatsApp OTP (1234) Unlock & Store Profile Setup
# ------------------------------------------------------------------------------
step_start=$(get_time_ms)

# 1a. Send OTP
OTP_REQ='{"phone": "9829012345", "channel": "whatsapp"}'
OTP_RESP=$(curl -s -X POST "${API_URL}/api/v1/auth/otp/send" \
    -H "Content-Type: application/json" \
    -d "$OTP_REQ")

python3 -c "
import sys, json
data = json.loads('''$OTP_RESP''')
assert data.get('sent') is True, f'OTP send failed: {data}'
assert '1234' in data.get('demo_hint', ''), f'Demo hint missing 1234: {data}'
"

# 1b. Verify OTP 1234
VERIFY_REQ='{"phone": "9829012345", "method": "otp", "code": "1234", "device_key": "EDL-POS-JAIPUR-04"}'
VERIFY_RESP=$(curl -s -X POST "${API_URL}/api/v1/auth/verify" \
    -H "Content-Type: application/json" \
    -d "$VERIFY_REQ")

AUTH_TOKEN=$(python3 -c "
import sys, json
data = json.loads('''$VERIFY_RESP''')
assert data.get('store_id') == 'STORE-001', f'Unexpected store_id: {data}'
assert data.get('counter_label') == 'Counter #1', f'Unexpected counter: {data}'
assert data.get('device_key') == 'EDL-POS-JAIPUR-04', f'Unexpected device: {data}'
token = data.get('token')
assert token and len(token) > 20, f'Invalid session token: {data}'
print(token)
")

# 1c. Update Store Setup Profile
SETUP_REQ='{
  "shop_name": "Shree Ganesh Retail and Medical",
  "city": "Jaipur",
  "primary_mode": "kirana",
  "gstin": "08ABCDE1234F1Z5",
  "fssai_no": "12214024000123",
  "drug_license_no": "RAJ-JPR-2024-D104",
  "bis_id": "CM/L-8200145290",
  "bt_printer_enabled": true,
  "bt_scale_enabled": true,
  "counter_pin": "1234"
}'
SETUP_RESP=$(curl -s -X POST "${API_URL}/api/v1/store/setup" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${AUTH_TOKEN}" \
    -d "$SETUP_REQ")

python3 -c "
import sys, json
data = json.loads('''$SETUP_RESP''')
assert data.get('shop_name') == 'Shree Ganesh Retail and Medical', f'Shop name mismatch: {data}'
assert data.get('primary_mode') == 'kirana', f'Primary mode mismatch: {data}'
assert data.get('bt_printer_enabled') is True, f'BT printer toggle failed: {data}'
"

duration=$(( $(get_time_ms) - step_start ))
log_pass "Step 1: W1 - OTP 1234 Unlock & Store Setup" "$duration" "Counter #1 (Jaipur) unlocked"

# ------------------------------------------------------------------------------
# Step 2: W2 - Kirana Voice Checkout for Raju Sharma (verifying Rs 340 due)
# ------------------------------------------------------------------------------
step_start=$(get_time_ms)

# 2a. Voice Parse: 20 wala nariyal tel, paav chini, Raju ke khate mein
VOICE_PARSE_REQ='{
  "mode": "kirana",
  "transcript": "20 wala nariyal tel, paav chini, Raju ke khate mein"
}'
VOICE_PARSE_RESP=$(curl -s -X POST "${API_URL}/api/v1/voice/parse" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${AUTH_TOKEN}" \
    -d "$VOICE_PARSE_REQ")

python3 -c "
import sys, json
data = json.loads('''$VOICE_PARSE_RESP''')
assert data.get('customer_name') == 'Raju Sharma', f'Customer extraction failed: {data}'
assert data.get('payment_mode') == 'udhaar', f'Payment mode extraction failed: {data}'
deltas = data.get('deltas', [])
assert len(deltas) >= 2, f'Expected at least 2 line deltas, got: {deltas}'
total_paise = sum(d.get('line_total_paise', 0) for d in deltas)
assert total_paise == 9400, f'Expected 9400 paise (Rs 94), got {total_paise}'
"

# 2b. Checkout Commit: Commit cart to SQLite WAL & SHA-256 Ledger
CHECKOUT_COMMIT_REQ='{
  "mode": "kirana",
  "payment_mode": "udhaar",
  "track": "gst_pakka",
  "customer_name": "Raju Sharma",
  "items": [
    {
      "sku_id": "SKU-KIR-002",
      "sku_name": "Parachute Coconut Oil 20 wala",
      "qty": 1.0,
      "unit": "pkt",
      "qty_base": 1.0,
      "base_unit": "pkt",
      "unit_price_paise": 2000,
      "line_total_paise": 2000,
      "gst_rate_bps": 500
    },
    {
      "sku_id": "SKU-KIR-001",
      "sku_name": "Madhur Pure Sugar",
      "qty": 0.25,
      "unit": "kg",
      "qty_base": 250.0,
      "base_unit": "g",
      "unit_price_paise": 7400,
      "line_total_paise": 7400,
      "gst_rate_bps": 0
    }
  ]
}'
CHECKOUT_RESP=$(curl -s -X POST "${API_URL}/api/v1/checkout/commit" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${AUTH_TOKEN}" \
    -d "$CHECKOUT_COMMIT_REQ")

python3 -c "
import sys, json
data = json.loads('''$CHECKOUT_RESP''')
prev_due = data.get('prev_due_paise')
total = data.get('total_paise')
new_due = data.get('new_due_paise')
assert prev_due == 24600, f'Expected prev_due 24600 paise (Rs 246), got {prev_due}'
assert total == 9400, f'Expected total 9400 paise (Rs 94), got {total}'
assert new_due == 34000, f'Expected new_due 34000 paise (Rs 340), got {new_due}'
assert data.get('customer_name') == 'Raju Sharma', f'Customer mismatch: {data}'
assert data.get('ledger_seq_id', 0) > 0, f'Invalid ledger seq id: {data}'
assert len(data.get('event_hash', '')) == 64, f'Invalid event_hash length: {data}'
"

duration=$(( $(get_time_ms) - step_start ))
log_pass "Step 2: W2 - Kirana Checkout Raju Sharma (Rs 340)" "$duration" "Prev Rs 246 + Today Rs 94 = Rs 340 Due"

# ------------------------------------------------------------------------------
# Step 3: W3 - Medical Augmentin FEFO + Dolo-to-Calpol Substitute
# ------------------------------------------------------------------------------
step_start=$(get_time_ms)

# 3a. Voice Parse: Augmentin loose + Dolo OOS
MED_PARSE_REQ='{
  "mode": "medical",
  "transcript": "Augmentin 625 Duo 4 tabs aur Dolo 650"
}'
MED_PARSE_RESP=$(curl -s -X POST "${API_URL}/api/v1/voice/parse" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${AUTH_TOKEN}" \
    -d "$MED_PARSE_REQ")

python3 -c "
import sys, json
data = json.loads('''$MED_PARSE_RESP''')
deltas = data.get('deltas', [])
assert len(deltas) >= 1, f'Expected Augmentin delta, got: {deltas}'
aug = deltas[0]
assert 'Augmentin' in aug.get('sku_name', ''), f'Expected Augmentin, got {aug}'
assert aug.get('qty_input') == 4.0, f'Expected 4 tabs, got {aug.get(\"qty_input\")}'
assert aug.get('unit_input') == 'tab', f'Expected tab unit, got {aug.get(\"unit_input\")}'
assert aug.get('schedule_class') == 'H', f'Expected Schedule H, got {aug.get(\"schedule_class\")}'
assert aug.get('batch_no') == 'AUG-2409', f'Expected FEFO batch AUG-2409, got {aug.get(\"batch_no\")}'

sub = data.get('salt_substitute')
assert sub is not None, f'Expected Dolo 650 salt substitute, got None: {data}'
assert 'Dolo' in sub.get('requested_sku', ''), f'Expected Dolo requested, got {sub}'
assert sub.get('substitute_name') == 'Calpol 650', f'Expected Calpol 650, got {sub}'
assert sub.get('strips_in_stock') == 12, f'Expected 12 strips, got {sub.get(\"strips_in_stock\")}'
assert 'Paracetamol' in sub.get('salt_name', ''), f'Expected Paracetamol salt, got {sub}'
"

# 3b. Commit Augmentin 4 loose tabs checkout
MED_COMMIT_REQ='{
  "mode": "medical",
  "payment_mode": "cash",
  "track": "gst_pakka",
  "items": [
    {
      "sku_id": "SKU-MED-003",
      "sku_name": "Augmentin 625 Duo Tablet",
      "qty": 4.0,
      "unit": "tab",
      "qty_base": 4.0,
      "base_unit": "tab",
      "unit_price_paise": 2010,
      "line_total_paise": 8040,
      "batch_no": "AUG-2409",
      "gst_rate_bps": 1200
    }
  ]
}'
MED_COMMIT_RESP=$(curl -s -X POST "${API_URL}/api/v1/checkout/commit" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${AUTH_TOKEN}" \
    -d "$MED_COMMIT_REQ")

python3 -c "
import sys, json
data = json.loads('''$MED_COMMIT_RESP''')
assert data.get('total_paise') == 8040, f'Expected 8040 paise (Rs 80.40), got {data.get(\"total_paise\")}'
assert data.get('ledger_seq_id', 0) > 0, f'Invalid ledger seq id: {data}'
assert len(data.get('event_hash', '')) == 64, f'Invalid event_hash length: {data}'
"

duration=$(( $(get_time_ms) - step_start ))
log_pass "Step 3: W3 - Medical Augmentin FEFO & Calpol Sub" "$duration" "Batch AUG-2409 loose 4-tab + Calpol OOS sub"

# ------------------------------------------------------------------------------
# Step 4: W3 - Electrical Havells 0.78 2PC + Finolex 15m Wire Cut
# ------------------------------------------------------------------------------
step_start=$(get_time_ms)

ELEC_PARSE_REQ='{
  "mode": "electrical",
  "transcript": "Finolex 2.5mm wire 15m and Havells MCB"
}'
ELEC_PARSE_RESP=$(curl -s -X POST "${API_URL}/api/v1/voice/parse" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${AUTH_TOKEN}" \
    -d "$ELEC_PARSE_REQ")

python3 -c "
import sys, json
data = json.loads('''$ELEC_PARSE_RESP''')
deltas = data.get('deltas', [])
assert len(deltas) >= 1, f'Expected Finolex delta, got: {deltas}'
fin = deltas[0]
assert 'Finolex' in fin.get('sku_name', ''), f'Expected Finolex wire, got {fin}'
assert fin.get('qty_input') == 15.0, f'Expected 15m, got {fin.get(\"qty_input\")}'
assert fin.get('unit_input') == 'm', f'Expected m unit, got {fin.get(\"unit_input\")}'
assert fin.get('remaining_base_qty') == 75.0, f'Expected 75m remaining, got {fin.get(\"remaining_base_qty\")}'
assert fin.get('warranty_months') == 24, f'Expected 24m warranty, got {fin.get(\"warranty_months\")}'

clar = data.get('clarification')
assert clar is not None, f'Expected 2PC clarification for Havells MCB, got None: {data}'
assert clar.get('confidence') == 0.78, f'Expected 0.78 confidence, got {clar.get(\"confidence\")}'
options = clar.get('options', [])
assert len(options) == 2, f'Expected 2 options (16A / 32A), got: {options}'
labels = [f\"{opt.get('label', '')} {opt.get('spec', '')}\" for opt in options]
assert any('16' in l for l in labels), f'Option 16A missing: {labels}'
assert any('32' in l for l in labels), f'Option 32A missing: {labels}'
"

duration=$(( $(get_time_ms) - step_start ))
log_pass "Step 4: W3 - Electrical Havells 2PC & Wire Cut" "$duration" "0.78 confidence 16A/32A + 15m cut (75m left)"

# ------------------------------------------------------------------------------
# Step 5: W4 - Kirana OCR INV-8821 Live Voice Edit (-Rs 480 -> Rs 5,040)
# ------------------------------------------------------------------------------
step_start=$(get_time_ms)

# 5a. Initial OCR Parse
OCR_INIT_REQ='{
  "mode": "kirana",
  "demo_bill_id": "INV-8821"
}'
OCR_INIT_RESP=$(curl -s -X POST "${API_URL}/api/v1/stock/ocr/parse" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${AUTH_TOKEN}" \
    -d "$OCR_INIT_REQ")

python3 -c "
import sys, json
data = json.loads('''$OCR_INIT_RESP''')
assert data.get('invoice_no') == 'INV-8821', f'Expected INV-8821, got {data}'
assert data.get('distributor_name') == 'Mahalaxmi Distributors', f'Distributor mismatch: {data}'
assert data.get('total_paise') == 552000, f'Expected 552000 paise (Rs 5,520), got {data.get(\"total_paise\")}'
"

# 5b. Live Hinglish Voice Correction: 10 Peti -> 8 Peti
OCR_EDIT_REQ='{
  "mode": "kirana",
  "demo_bill_id": "INV-8821",
  "voice_correction": "Parle-G 10 peti nahi, aath (8) peti aayi hai"
}'
OCR_EDIT_RESP=$(curl -s -X POST "${API_URL}/api/v1/stock/ocr/parse" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${AUTH_TOKEN}" \
    -d "$OCR_EDIT_REQ")

EDITED_ITEMS_JSON=$(python3 -c "
import sys, json
data = json.loads('''$OCR_EDIT_RESP''')
assert data.get('total_paise') == 504000, f'Expected 504000 paise (Rs 5,040), got {data.get(\"total_paise\")}'
assert data.get('delta_paise') == -48000, f'Expected delta -48000 paise (-Rs 480), got {data.get(\"delta_paise\")}'
items = data.get('items', [])
parle = next((it for it in items if 'Parle-G' in it.get('sku_name', '')), None)
assert parle is not None, f'Parle-G item missing: {items}'
assert parle.get('qty') == 8.0, f'Expected 8 peti, got {parle.get(\"qty\")}'
print(json.dumps(items))
")

# 5c. Commit Verified Stock Intake
STOCK_COMMIT_REQ=$(python3 -c "
import json
print(json.dumps({
    'source': 'ocr',
    'mode': 'kirana',
    'invoice_no': 'INV-8821',
    'distributor_name': 'Mahalaxmi Distributors',
    'items': json.loads('''$EDITED_ITEMS_JSON''')
}))
")

STOCK_COMMIT_RESP=$(curl -s -X POST "${API_URL}/api/v1/stock/intake/commit" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${AUTH_TOKEN}" \
    -d "$STOCK_COMMIT_REQ")

python3 -c "
import sys, json
data = json.loads('''$STOCK_COMMIT_RESP''')
assert data.get('committed_count') == 2, f'Expected 2 committed items, got {data}'
assert data.get('radar_refreshed') is True, f'Expected radar_refreshed true, got {data}'
assert data.get('ledger_seq_id', 0) > 0, f'Invalid ledger seq id: {data}'
assert len(data.get('event_hash', '')) == 64, f'Invalid event_hash length: {data}'
"

duration=$(( $(get_time_ms) - step_start ))
log_pass "Step 5: W4 - Kirana OCR Voice Edit (-Rs 480)" "$duration" "INV-8821 corrected 10->8 Peti to Rs 5,040"

# ------------------------------------------------------------------------------
# Step 6: W5 - Radar 18d/26d Expiry Check Relative to 2026-11-23
# ------------------------------------------------------------------------------
step_start=$(get_time_ms)

# 6a. Query Radar Alerts
RADAR_RESP=$(curl -s -X GET "${API_URL}/api/v1/radar/alerts?mode=all&window_days=30" \
    -H "Authorization: Bearer ${AUTH_TOKEN}")

python3 -c "
import sys, json
data = json.loads('''$RADAR_RESP''')
assert data.get('reference_date') == '2026-11-23', f'Reference date mismatch: {data}'
alerts = data.get('expiry_alerts', [])

azithral = next((a for a in alerts if a.get('batch_no') == 'AZ-42'), None)
assert azithral is not None, f'Azithral AZ-42 expiry alert missing: {alerts}'
assert azithral.get('days_left') == 18, f'Expected 18 days left for AZ-42, got {azithral.get(\"days_left\")}'
assert azithral.get('expiry_date') == '2026-12-11', f'Expected exp 2026-12-11, got {azithral.get(\"expiry_date\")}'

amox = next((a for a in alerts if a.get('batch_no') == 'AMX-11'), None)
assert amox is not None, f'Amoxicillin AMX-11 expiry alert missing: {alerts}'
assert amox.get('days_left') == 26, f'Expected 26 days left for AMX-11, got {amox.get(\"days_left\")}'
assert amox.get('expiry_date') == '2026-12-19', f'Expected exp 2026-12-19, got {amox.get(\"expiry_date\")}'
"

# 6b. Radar Action: Mark Return on Azithral 500 (AZ-42)
RADAR_ACTION_REQ='{
  "action": "mark_return",
  "sku_id": "SKU-MED-004",
  "batch_no": "AZ-42"
}'
RADAR_ACTION_RESP=$(curl -s -X POST "${API_URL}/api/v1/radar/action" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${AUTH_TOKEN}" \
    -d "$RADAR_ACTION_REQ")

python3 -c "
import sys, json
data = json.loads('''$RADAR_ACTION_RESP''')
assert data.get('status') == 'return_marked', f'Status mismatch: {data}'
assert data.get('ledger_seq_id', 0) > 0, f'Invalid ledger seq id: {data}'
assert len(data.get('event_hash', '')) == 64, f'Invalid event_hash length: {data}'
"

duration=$(( $(get_time_ms) - step_start ))
log_pass "Step 6: W5 - Radar 18d/26d Expiry & Mark Return" "$duration" "AZ-42 (18d) + AMX-11 (26d) relative to 23 Nov 2026"

# ------------------------------------------------------------------------------
# Step 7: W6 - Final SHA-256 Chain Verification (chain_valid: true)
# ------------------------------------------------------------------------------
step_start=$(get_time_ms)

LEDGER_VERIFY_RESP=$(curl -s -X GET "${API_URL}/api/v1/ledger/events?verify_chain=true" \
    -H "Authorization: Bearer ${AUTH_TOKEN}")

CHAIN_VALID_STATUS=$(python3 -c "
import sys, json
data = json.loads('''$LEDGER_VERIFY_RESP''')
chain_valid = data.get('chain_valid')
broken_seq_id = data.get('broken_seq_id')
checked_count = data.get('checked_count', 0)
events = data.get('events', [])

print(f'chain_valid: {str(chain_valid).lower()}')

assert chain_valid is True, f'Cryptographic chain verification FAILED: {data}'
assert broken_seq_id is None, f'Broken sequence detected at seq_id {broken_seq_id}: {data}'
assert checked_count >= 5, f'Expected at least 5 ledger events, got {checked_count}'

# Validate continuous cryptographic link across all sequence events
for i in range(1, len(events)):
    prev_evt = events[i-1]
    curr_evt = events[i]
    assert curr_evt.get('prev_hash') == prev_evt.get('event_hash'), (
        f'Hash chain broken between seq {prev_evt.get(\"seq_id\")} and {curr_evt.get(\"seq_id\")}: '
        f'{curr_evt.get(\"prev_hash\")} != {prev_evt.get(\"event_hash\")}'
    )
print(f'Verified {checked_count} consecutive immutable SHA-256 event blocks.')
")

duration=$(( $(get_time_ms) - step_start ))
log_pass "Step 7: W6 - SHA-256 Immutable Ledger Audit" "$duration" "chain_valid: true (100% cryptographic integrity)"

# ------------------------------------------------------------------------------
# Summary & Completion
# ------------------------------------------------------------------------------
total_duration=$(( $(get_time_ms) - start_total_ms ))
echo -e "${BOLD}========================================================================${RESET}"
echo -e "${GREEN}${BOLD}   DEMO WALKTHROUGH COMPLETE: ${pass_count} PASSED, ${fail_count} FAILED (${total_duration} ms)   ${RESET}"
echo -e "${CYAN}${BOLD}   Final Cryptographic Status: chain_valid: true                        ${RESET}"
echo -e "${BOLD}========================================================================${RESET}"

exit 0
