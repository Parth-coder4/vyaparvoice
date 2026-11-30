# Graph Report - vyaparvoice  (2026-11-30)

## Corpus Check
- 124 files · ~144,908 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 9 file(s) not represented in the graph (top: (none) 4, .example 1, .ico 1)

## Summary
- 1516 nodes · 3546 edges · 82 communities (49 shown, 33 thin omitted)
- Extraction: 94% EXTRACTED · 6% INFERRED · 0% AMBIGUOUS · INFERRED: 207 edges (avg confidence: 0.89)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Hinglish Natural Language Parser
- voice_ocr_stubs.py
- react
- Plan Validation & CLI Tests
- Thermal Receipt & ESC/POS Export
- get_db_connection
- usePosStore
- Docker & Infrastructure Config
- test_ledger_concurrency_rollback.py
- auth.py
- usePosStore
- test_ocr_radar_khata.py
- POS Voice Checkout Cart UI
- voice_ocr_stubs.py
- radar_service.py
- posStore.ts
- sqlite3
- OCR Bill Parsing Service
- test_fixes_2_to_9.py
- authStore.ts
- test_fix_21_voice_cart.py
- ledger/page.tsx
- Product Catalog Management API
- config.py
- Frontend Core NPM Dependencies
- TypeScript Build Configuration
- Web PostCSS & Styling Tooling
- client
- test_checkout_fefo_ledger.py
- auto_authenticate_legacy_tests
- ledger_service.py
- database.py
- test_fixes_11_to_15.py
- ._extract_quantity_and_unit
- next
- get_otp_sender
- test_fix_19_500_increments_attempts_sets_last_error_and_backoff
- Web Package Build Scripts
- Shell Demo Walkthrough Script
- Hinglish Parser Fixtures & Spikes
- clean_db
- Tailwind CSS Configuration
- Voice Activity Detection Overrides
- PhoneticMatcher
- API Python Package Spec
- VoiceAiService
- steps
- DESIGN.md
- khata_ledger.py
- dexie@^4.0.11
- VyaparVoice Web App (v2.0)
- VyaparVoice API Backend
- test_health_container.py
- test_e2e_workflows.py
- .parse_command
- test_auth_otp_pin.py
- README.md
- migrations.py

## God Nodes (most connected - your core abstractions)
1. `LedgerService` - 45 edges
2. `usePosStore` - 45 edges
3. `react` - 45 edges
4. `seed_database()` - 36 edges
5. `VyaparAppException` - 32 edges
6. `CheckoutPosContent()` - 23 edges
7. `useAuthStore` - 23 edges
8. `HinglishParser` - 20 edges
9. `get_db_connection()` - 20 edges
10. `VoiceParseResponse` - 18 edges

## Surprising Connections (you probably didn't know these)
- `main()` --calls--> `recreate_database()`  [EXTRACTED]
  scripts/recreate_db.py → apps/api/app/seed/seed_data.py
- `test_electrical_canonical_w3_wire_and_clarification()` --uses--> `VoiceParseResponse`  [INFERRED]
  apps/api/tests/test_hinglish_spike.py → apps/api/app/mocks/voice_ocr_stubs.py
- `test_kirana_canonical_w2_raju_udhaar_rs_94()` --uses--> `VoiceParseResponse`  [INFERRED]
  apps/api/tests/test_hinglish_spike.py → apps/api/app/mocks/voice_ocr_stubs.py
- `test_medical_canonical_w3_schedule_h_and_salt_substitute()` --uses--> `VoiceParseResponse`  [INFERRED]
  apps/api/tests/test_hinglish_spike.py → apps/api/app/mocks/voice_ocr_stubs.py
- `test_electrical_voice_fixture()` --uses--> `VoiceParseResponse`  [INFERRED]
  apps/api/tests/test_mocks.py → apps/api/app/mocks/voice_ocr_stubs.py

## Import Cycles
- None detected.

## Communities (82 total, 33 thin omitted)

### Community 0 - "Hinglish Natural Language Parser"
Cohesion: 0.06
Nodes (15): test_bulk_unit_peti_multiplier(), test_colloquial_price_point_20_wala_nariyal_tel(), test_colloquial_price_point_multi_pack(), test_command_hata_do(), test_electrical_canonical_w3_wire_and_clarification(), test_indian_fraction_dedh_kilo(), test_indian_fraction_paav_chini(), test_khata_tagging_raju_ke_khate_mein() (+7 more)

### Community 1 - "voice_ocr_stubs.py"
Cohesion: 0.11
Nodes (16): get_electrical_voice_fixture(), get_kirana_voice_fixture(), get_medical_voice_fixture(), SaltSubstituteOption, VoiceClarification, VoiceLineDelta, VoiceParseRequest, VoiceParseResponse (+8 more)

### Community 2 - "react"
Cohesion: 0.09
Nodes (39): LoginPage(), PinPad(), PinPadProps, CheckoutCart(), CheckoutCartProps, ClarificationCard(), ClarificationCardProps, DEFAULT_OPTIONS (+31 more)

### Community 3 - "Plan Validation & CLI Tests"
Cohesion: 0.08
Nodes (14): base_plan(), ent(), plan_with(), run(), write_jsonl(), extract_prompt_slice(), main(), PlanComputer (+6 more)

### Community 4 - "Thermal Receipt & ESC/POS Export"
Cohesion: 0.10
Nodes (3): ExportPrintControls(), ExportPrintControlsProps, RFC-4180

### Community 5 - "get_db_connection"
Cohesion: 0.06
Nodes (22): get_db_connection(), init_db_schema(), build_error_response(), ErrorDetail, ErrorEnvelope, generic_exception_handler(), http_exception_handler(), validation_exception_handler() (+14 more)

### Community 6 - "usePosStore"
Cohesion: 0.14
Nodes (16): DEFAULT_EXPIRY_ALERTS, DEFAULT_LOW_STOCK_ALERTS, FilterMode, InventoryRadarPage(), StockViewFilter, RadarAlertCard(), RadarAlertCardProps, RadarAlertItem (+8 more)

### Community 7 - "Docker & Infrastructure Config"
Cohesion: 0.07
Nodes (35): build, condition, container_name, env_file, environment, healthcheck, networks, ports (+27 more)

### Community 8 - "test_ledger_concurrency_rollback.py"
Cohesion: 0.14
Nodes (9): commit_checkout(), CheckoutCommitRequest, compute_genesis_hash(), LedgerService, fresh_concurrency_db(), test_20_concurrent_checkouts_separate_connections(), run_single_checkout(), test_forced_failure_halfway_leaves_no_partial_writes() (+1 more)

### Community 9 - "auth.py"
Cohesion: 0.09
Nodes (15): get_client_ip(), get_current_store_id(), get_store_profile(), logout(), send_otp(), setup_store(), verify_auth(), AuthService (+7 more)

### Community 10 - "usePosStore"
Cohesion: 0.09
Nodes (17): IntakeMode, StockIntakePage(), BarcodeScannerPanel(), BarcodeScannerPanelProps, ManualStockSheet(), ManualStockSheetProps, INITIAL_BILL_DRAFT, OcrBillDraft (+9 more)

### Community 11 - "test_ocr_radar_khata.py"
Cohesion: 0.09
Nodes (14): test_db(), test_e10_stock_intake_commit_ocr(), test_e10_stock_intake_commit_voice_and_manual(), test_e11_immediate_radar_refresh_after_manual_stock(), test_e11_radar_alerts_expiry_math_and_low_stock(), test_e11_radar_alerts_mode_filtering(), test_e12_radar_action_mark_return(), test_e12_radar_action_quick_restock() (+6 more)

### Community 12 - "POS Voice Checkout Cart UI"
Cohesion: 0.08
Nodes (16): CheckoutPosPage(), CustomerOption, ApplyVoiceParsedParams, applyVoiceParsedResponse(), buildCartItemFromDelta(), CheckoutPosContent(), CheckoutPosContentProps, generateClientReceiptId() (+8 more)

### Community 13 - "voice_ocr_stubs.py"
Cohesion: 0.14
Nodes (10): get_voice_tts_fixture(), anyio_backend(), test_api_stock_ocr_parse_initial_and_corrected(), test_api_voice_parse_electrical(), test_api_voice_parse_kirana(), test_api_voice_parse_medical(), test_api_voice_tts(), test_electrical_voice_fixture() (+2 more)

### Community 14 - "radar_service.py"
Cohesion: 0.11
Nodes (12): VyaparAppException, execute_radar_action(), get_radar_alerts(), parse_expiry_date(), RadarActionRequest, RadarActionResponse, RadarAlertItem, RadarAlertsResponse (+4 more)

### Community 15 - "posStore.ts"
Cohesion: 0.17
Nodes (9): BottomTabNavProps, TabItem, TABS, badgeStyles, ToastHostProps, getInitialOfflineMode(), NavTab, PosState (+1 more)

### Community 16 - "sqlite3"
Cohesion: 0.07
Nodes (17): test_ledger_chain_extends_cleanly_after_checkout(), test_ledger_hash_chain_validity(), test_ledger_tamper_detection_broken_chain_link(), test_ledger_tamper_detection_modified_hash(), test_ledger_tamper_detection_modified_payload(), ledger_test_db(), test_delete_middle_row_detected(), test_delete_tail_detected_as_tail_truncated() (+9 more)

### Community 17 - "OCR Bill Parsing Service"
Cohesion: 0.17
Nodes (8): get_ocr_bill_fixture(), mock_ocr_parse(), OcrBillDraft, OcrItem, OcrParseRequest, OcrVisionService, test_ocr_bill_fixture_with_voice_correction(), test_ocr_bill_fixture_without_correction()

### Community 18 - "test_fixes_2_to_9.py"
Cohesion: 0.05
Nodes (24): round_half_up(), allocate_fefo(), calculate_gst_split(), compute_line_pricing(), convert_to_base_units(), expiry_tuple_to_str(), find_salt_substitute(), _get_batch_attr() (+16 more)

### Community 19 - "authStore.ts"
Cohesion: 0.07
Nodes (15): metadata, RootLayout(), viewport, AppShell(), AppShellProps, AuthMethod, AuthSessionResponse, AuthState (+7 more)

### Community 20 - "test_fix_21_voice_cart.py"
Cohesion: 0.12
Nodes (8): client(), parser(), test_chini_hata_do_removes(), test_do_aur_chini_increments(), test_low_confidence_parse_changes_nothing(), test_update_emits_set_mode(), test_voice_reprice_endpoint(), test_wapas_emits_undo()

### Community 21 - "ledger/page.tsx"
Cohesion: 0.14
Nodes (16): UdhaarLedgerPage(), DEFAULT_LEDGER_EVENTS, DEFAULT_OUTBOX_STATUS, HashAuditAccordion(), HashAuditAccordionProps, LedgerEventItem, LedgerEventType, OutboxStatus (+8 more)

### Community 22 - "Product Catalog Management API"
Cohesion: 0.13
Nodes (10): get_catalog_skus(), CatalogListResponse, CatalogQueryRequest, CatalogService, KhataCustomer, SkuBatch, SkuItem, ClarificationOption (+2 more)

### Community 23 - "config.py"
Cohesion: 0.06
Nodes (19): init_sqlite_sync_conn(), compute_event_hash(), compute_genesis_hash(), hash_pin(), recreate_database(), seed_database(), main(), setup_auth_test_db() (+11 more)

### Community 24 - "Frontend Core NPM Dependencies"
Cohesion: 0.11
Nodes (19): dependencies, clsx@^2.1.1, dexie-react-hooks@^1.1.7, @leeoniya/ufuzzy@^1.0.14, lucide-react@^1.16.0, react@^19.0.0, react-dom@^19.0.0, @ricky0123/vad-react@^0.0.28 (+11 more)

### Community 25 - "TypeScript Build Configuration"
Cohesion: 0.11
Nodes (18): compilerOptions, allowJs, esModuleInterop, incremental, isolatedModules, jsx, lib, module (+10 more)

### Community 26 - "Web PostCSS & Styling Tooling"
Cohesion: 0.13
Nodes (21): devDependencies, autoprefixer@^10.4.20, fake-indexeddb@^6.2.8, happy-dom@^21.0.4, postcss@^8.4.49, @types/node@^22.10.2, @types/react@^19.0.2, @types/react-dom@^19.0.2 (+13 more)

### Community 28 - "test_checkout_fefo_ledger.py"
Cohesion: 0.05
Nodes (19): evaluate_2pc_clarification(), normalize_bulk_to_loose(), fresh_test_db(), test_2pc_clarification_havells_mcb(), test_bulk_to_loose_augmentin_loose_tabs(), test_bulk_to_loose_chini_paav_kg_to_grams(), test_bulk_to_loose_finolex_wire_cut(), test_bulk_to_loose_parle_g_peti_to_packets() (+11 more)

### Community 30 - "ledger_service.py"
Cohesion: 0.09
Nodes (12): get_ledger_events(), commit_stock_intake(), parse_stock_ocr(), canonical_json(), CheckoutItemRequest, CheckoutReceiptResponse, compute_items_digest(), compute_ledger_hash_v2() (+4 more)

### Community 31 - "database.py"
Cohesion: 0.10
Nodes (8): get_db(), get_current_store_id(), EmptyRequest, OutboxRetryResponse, OutboxStatusResponse, get_outbox_status(), retry_all_failed_outbox(), retry_outbox_event()

### Community 32 - "test_fixes_11_to_15.py"
Cohesion: 0.06
Nodes (25): generate_otp(), hash_pin_code(), create_store_jwt(), test_fix_11_expired_otp_code_is_rejected(), test_fix_11_five_wrong_otp_codes_lock_challenge(), test_fix_11_hardcoded_1234_rejected_when_demo_auth_false(), test_fix_11_send_otp_does_not_leak_phone_registration_status(), test_fix_11_used_otp_code_cannot_be_reused() (+17 more)

### Community 34 - "next"
Cohesion: 0.33
Nodes (3): nextConfig, next@^15.1.0, next

### Community 35 - "get_otp_sender"
Cohesion: 0.16
Nodes (5): ConsoleOtpSender, get_otp_sender(), OtpSender, SmsOtpSender, WhatsAppOtpSender

### Community 36 - "test_fix_19_500_increments_attempts_sets_last_error_and_backoff"
Cohesion: 0.11
Nodes (14): OutboxWorker, _make_store_token(), _seed_second_store(), test_fix_17_checkout_idempotency_cash_no_double_deduction(), test_fix_17_checkout_idempotency_udhaar_no_double_charge(), test_fix_19_2xx_marks_synced_and_sends_idempotency_and_auth_headers(), handler(), test_fix_19_500_increments_attempts_sets_last_error_and_backoff() (+6 more)

### Community 37 - "Web Package Build Scripts"
Cohesion: 0.29
Nodes (7): scripts, build, dev, lint, start, test, typecheck

### Community 38 - "Shell Demo Walkthrough Script"
Cohesion: 0.60
Nodes (5): get_time_ms(), log_fail(), log_info(), log_pass(), demo_walkthrough.sh script

### Community 41 - "Tailwind CSS Configuration"
Cohesion: 0.50
Nodes (3): tailwindcss@^3.4.17, config, tailwindcss

### Community 42 - "Voice Activity Detection Overrides"
Cohesion: 0.67
Nodes (3): overrides, @ricky0123/vad-react, react

### Community 45 - "PhoneticMatcher"
Cohesion: 0.08
Nodes (8): PhoneticMatcher, test_confidence_floor_ambiguous_havells_mcb(), test_phonetic_matching_ajithral(), test_phonetic_matching_finolex_taar(), test_phonetic_matching_ogamentin(), test_phonetic_matching_parle_ji(), test_phonetic_normalization_sound_rules(), test_unambiguous_havells_mcb_variants()

### Community 55 - "steps"
Cohesion: 0.10
Nodes (20): jobs, test, python-version, name, on, pull_request, push, branches (+12 more)

### Community 57 - "DESIGN.md"
Cohesion: 0.14
Nodes (13): Badges & Status Chips, Brand & Style, Buttons & Interactive Touchpoints, Cards & Cart Line Items, Checkboxes & Selection Controls, Colors, Components, Elevation & Depth (+5 more)

### Community 58 - "khata_ledger.py"
Cohesion: 0.12
Nodes (12): Clock, create_khata_customer(), CreateKhataCustomerRequest, CustomerTransactionRequest, CustomerTransactionResponse, get_khata_customers(), get_receipt_by_id(), KhataCustomer (+4 more)

### Community 61 - "VyaparVoice Web App (v2.0)"
Cohesion: 0.33
Nodes (5): API Proxy Rewrites, Commands, Design Tokens, Tech Stack, VyaparVoice Web App (v2.0)

### Community 62 - "VyaparVoice API Backend"
Cohesion: 0.40
Nodes (4): Architecture Highlights, Endpoints Owned (SCAF-1), Getting Started, VyaparVoice API Backend

### Community 64 - "test_health_container.py"
Cohesion: 0.08
Nodes (13): Settings, test_fix_15_empty_or_whitespace_api_keys_evaluate_to_none(), test_fix_15_production_rejects_missing_or_insecure_secret(), test_fix_19_config_empty_sync_strings_normalized_to_none(), test_api_dockerfile_config(), test_api_health_detailed_flags(), test_api_health_endpoint(), test_api_health_production_no_demo_leak() (+5 more)

### Community 65 - "test_e2e_workflows.py"
Cohesion: 0.12
Nodes (7): test_w1_auth_otp_pin_unlock_and_store_setup(), test_w2_kirana_voice_checkout_raju_sharma_reconciliation(), test_w3_medical_fefo_and_electrical_clarification(), test_w4_ocr_inv8821_live_voice_edit_and_manual_stock_radar(), test_w5_radar_expiry_relative_to_2026_11_23_and_actions(), test_w6_sha256_hash_chain_tamper_event_hash_and_prev_hash(), test_w6_sha256_hash_chain_verification_and_tamper_detection()

### Community 69 - ".parse_command"
Cohesion: 0.09
Nodes (12): test_command_specific_item_removal(), test_command_undo(), test_indian_fraction_aadha_kilo(), test_indian_fraction_dhai_meter(), test_payment_tagging_cash(), test_self_correction_do_nahi_teen(), test_compound_indian_fractions(), test_devanagari_kirana_multi_item_and_khata() (+4 more)

### Community 74 - "test_auth_otp_pin.py"
Cohesion: 0.06
Nodes (23): get_secret_key(), hash_otp(), sign_session_token(), TokenPayload, verify_pin_code(), verify_session_token(), verify_token(), test_offline_pin_verification_and_invalid() (+15 more)

### Community 77 - "migrations.py"
Cohesion: 0.36
Nodes (3): apply_migrations(), apply_migrations_sync(), _build_sku_batches_copy_sql()

## Knowledge Gaps
- **2 isolated node(s):** `RFC-4180`, `vyaparvoice-api`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 651 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **33 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `LedgerService` connect `test_ledger_concurrency_rollback.py` to `test_e2e_workflows.py`, `test_ocr_radar_khata.py`, `radar_service.py`, `sqlite3`, `VoiceAiService`, `khata_ledger.py`, `test_checkout_fefo_ledger.py`, `ledger_service.py`, `database.py`?**
  _High betweenness centrality (0.019) - this node is a cross-community bridge._
- **Are the 19 inferred relationships involving `LedgerService` (e.g. with `commit_checkout()` and `get_ledger_events()`) actually correct?**
  _`LedgerService` has 19 INFERRED edges - model-reasoned connections that need verification._
- **What connects `RFC-4180`, `vyaparvoice-api` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Hinglish Natural Language Parser` be split into smaller, more focused modules?**
  _Cohesion score 0.0625 - nodes in this community are weakly interconnected._
- **Why does `seed_database()` connect `config.py` to `test_fixes_11_to_15.py`, `test_e2e_workflows.py`, `test_fix_19_500_increments_attempts_sets_last_error_and_backoff`, `get_db_connection`, `clean_db`, `test_ledger_concurrency_rollback.py`, `test_auth_otp_pin.py`, `test_ocr_radar_khata.py`, `migrations.py`, `sqlite3`, `test_fixes_2_to_9.py`, `test_checkout_fefo_ledger.py`?**
  _High betweenness centrality (0.019) - this node is a cross-community bridge._
- **Should `voice_ocr_stubs.py` be split into smaller, more focused modules?**
  _Cohesion score 0.112375533428165 - nodes in this community are weakly interconnected._
- **Should `react` be split into smaller, more focused modules?**
  _Cohesion score 0.09195402298850575 - nodes in this community are weakly interconnected._