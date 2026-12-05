# Graph Report - vyaparvoice  (2026-12-05)

## Corpus Check
- 133 files · ~139,520 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 9 file(s) not represented in the graph (top: (none) 4, .example 1, .ico 1)

## Summary
- 1629 nodes · 3926 edges · 87 communities (52 shown, 35 thin omitted)
- Extraction: 94% EXTRACTED · 6% INFERRED · 0% AMBIGUOUS · INFERRED: 230 edges (avg confidence: 0.9)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Hinglish Natural Language Parser
- voice_ocr_stubs.py
- aiosqlite
- Plan Validation & CLI Tests
- Thermal Receipt & ESC/POS Export
- main.py
- usePosStore
- Docker & Infrastructure Config
- seed_database
- auth.py
- ManualStockSheet.tsx
- test_ocr_radar_khata.py
- CheckoutPosContent.tsx
- vitest
- test_fixes_2_to_9.py
- dexieDb.ts
- sqlite3
- OCR Bill Parsing Service
- unit_fefo_engine.py
- authStore.ts
- test_fix_21_voice_cart.py
- ledger/page.tsx
- Product Catalog Management API
- test_seed_catalog.py
- Frontend Core NPM Dependencies
- TypeScript Build Configuration
- Web PostCSS & Styling Tooling
- useVoiceOrb.ts
- migrations.py
- test_health_check_endpoint
- ledger_service.py
- routers/sync.py
- auth_service.py
- test_error_envelope_formatting
- layout.tsx
- get_otp_sender
- test_fix_19_500_increments_attempts_sets_last_error_and_backoff
- Web Package Build Scripts
- Shell Demo Walkthrough Script
- tailwind-merge
- Tailwind CSS Configuration
- Voice Activity Detection Overrides
- PhoneticMatcher
- offlineVoiceParser.ts
- API Python Package Spec
- voice_ocr_stubs.py
- steps
- DESIGN.md
- khata_ledger.py
- VyaparAppException
- package.json
- VyaparVoice Web App (v2.0)
- VyaparVoice API Backend
- .append_event
- test_health_container.py
- asyncio
- README.md
- parse_voice
- _DummyAsyncClient
- test_endpoint_e5_catalog_skus

## God Nodes (most connected - your core abstractions)
1. `usePosStore` - 47 edges
2. `react` - 46 edges
3. `LedgerService` - 45 edges
4. `seed_database()` - 36 edges
5. `VyaparAppException` - 32 edges
6. `CheckoutPosContent()` - 31 edges
7. `cn()` - 31 edges
8. `HinglishParser` - 24 edges
9. `VoiceAiService` - 24 edges
10. `useAuthStore` - 23 edges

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

## Communities (87 total, 35 thin omitted)

### Community 0 - "Hinglish Natural Language Parser"
Cohesion: 0.04
Nodes (33): HinglishParser, matcher(), parser(), test_bulk_unit_peti_multiplier(), test_colloquial_price_point_20_wala_nariyal_tel(), test_colloquial_price_point_multi_pack(), test_command_hata_do(), test_command_specific_item_removal() (+25 more)

### Community 1 - "voice_ocr_stubs.py"
Cohesion: 0.12
Nodes (13): get_electrical_voice_fixture(), get_kirana_voice_fixture(), get_medical_voice_fixture(), VoiceLineDelta, anyio_backend(), test_api_stock_ocr_parse_initial_and_corrected(), test_api_voice_parse_electrical(), test_api_voice_parse_kirana() (+5 more)

### Community 2 - "aiosqlite"
Cohesion: 0.24
Nodes (4): get_ledger_events(), compute_genesis_hash(), LedgerVerifyResponse, test_per_store_hash_chain_isolation()

### Community 3 - "Plan Validation & CLI Tests"
Cohesion: 0.08
Nodes (14): base_plan(), ent(), plan_with(), run(), write_jsonl(), extract_prompt_slice(), main(), PlanComputer (+6 more)

### Community 4 - "Thermal Receipt & ESC/POS Export"
Cohesion: 0.12
Nodes (38): ExportPrintControls(), ExportPrintControlsProps, DEMO_RAJU_SHARMA_RECEIPT, BluetoothPrintResult, centerText(), concatByteArrays(), divider(), downloadReceiptSlipFallback() (+30 more)

### Community 5 - "main.py"
Cohesion: 0.07
Nodes (19): get_db(), get_db_connection(), init_db_schema(), configure_logging(), health_check(), health_ready(), _is_vision_library_available(), JsonFormatter (+11 more)

### Community 6 - "usePosStore"
Cohesion: 0.10
Nodes (28): LoginPage(), DEFAULT_EXPIRY_ALERTS, DEFAULT_LOW_STOCK_ALERTS, FilterMode, InventoryRadarPage(), StockViewFilter, PinPad(), PinPadProps (+20 more)

### Community 7 - "Docker & Infrastructure Config"
Cohesion: 0.07
Nodes (35): build, condition, container_name, env_file, environment, healthcheck, networks, ports (+27 more)

### Community 8 - "seed_database"
Cohesion: 0.05
Nodes (20): init_sqlite_sync_conn(), structured_logging_middleware(), compute_event_hash(), compute_genesis_hash(), hash_pin(), seed_database(), setup_auth_test_db(), fresh_test_db() (+12 more)

### Community 9 - "auth.py"
Cohesion: 0.09
Nodes (15): get_client_ip(), get_current_store_id(), get_store_profile(), logout(), send_otp(), setup_store(), verify_auth(), AuthService (+7 more)

### Community 10 - "ManualStockSheet.tsx"
Cohesion: 0.10
Nodes (36): IntakeMode, StockIntakePage(), BarcodeScannerPanel(), BarcodeScannerPanelProps, ManualStockSheet(), ManualStockSheetProps, INITIAL_BILL_DRAFT, OcrBillDraft (+28 more)

### Community 11 - "test_ocr_radar_khata.py"
Cohesion: 0.09
Nodes (14): test_db(), test_e10_stock_intake_commit_ocr(), test_e10_stock_intake_commit_voice_and_manual(), test_e11_immediate_radar_refresh_after_manual_stock(), test_e11_radar_alerts_expiry_math_and_low_stock(), test_e11_radar_alerts_mode_filtering(), test_e12_radar_action_mark_return(), test_e12_radar_action_quick_restock() (+6 more)

### Community 12 - "CheckoutPosContent.tsx"
Cohesion: 0.09
Nodes (48): CheckoutPosPage(), CheckoutCart(), CheckoutCartProps, applyVoiceParsedResponse(), buildCartItemFromDelta(), CheckoutPosContent(), loadCustomers(), CheckoutPosContentProps (+40 more)

### Community 14 - "test_fixes_2_to_9.py"
Cohesion: 0.05
Nodes (24): execute_radar_action(), get_radar_alerts(), parse_expiry_date(), RadarActionRequest, RadarActionResponse, RadarAlertItem, RadarAlertsResponse, RadarQueryRequest (+16 more)

### Community 15 - "dexieDb.ts"
Cohesion: 0.08
Nodes (42): AppShellProps, TopStatusBarProps, ApiError, apiRequest(), ApiResponse, CheckoutCommitPayload, CheckoutItem, CheckoutReceiptResponse (+34 more)

### Community 16 - "sqlite3"
Cohesion: 0.06
Nodes (30): CheckoutCommitRequest, LedgerService, test_endpoint_e6_voice_parse_electrical_mode(), test_endpoint_e6_voice_parse_kirana_mode(), test_endpoint_e6_voice_parse_medical_mode(), test_endpoint_e7_voice_tts(), test_endpoint_e8_medical_stock_deduction(), test_endpoint_e8_raju_sharma_reconciliation() (+22 more)

### Community 17 - "OCR Bill Parsing Service"
Cohesion: 0.14
Nodes (9): get_ocr_bill_fixture(), mock_ocr_parse(), OcrBillDraft, OcrItem, OcrParseRequest, parse_stock_ocr(), OcrVisionService, test_ocr_bill_fixture_with_voice_correction() (+1 more)

### Community 18 - "unit_fefo_engine.py"
Cohesion: 0.08
Nodes (15): round_half_up(), SaltSubstituteOption, allocate_fefo(), evaluate_2pc_clarification(), expiry_tuple_to_str(), find_salt_substitute(), _get_batch_attr(), parse_expiry() (+7 more)

### Community 19 - "authStore.ts"
Cohesion: 0.10
Nodes (25): CartItem, DEMO_AUTH_DEFAULTS, DEMO_CARTS, DEMO_CLARIFICATION, DEMO_CUSTOMER, DEMO_SALT_SUBSTITUTE, DEMO_STORE_PROFILE, DemoReceiptData (+17 more)

### Community 20 - "test_fix_21_voice_cart.py"
Cohesion: 0.07
Nodes (10): get_current_store_id(), auto_authenticate_legacy_tests(), client(), parser(), test_chini_hata_do_removes(), test_do_aur_chini_increments(), test_low_confidence_parse_changes_nothing(), test_update_emits_set_mode() (+2 more)

### Community 21 - "ledger/page.tsx"
Cohesion: 0.15
Nodes (19): UdhaarLedgerPage(), DEFAULT_LEDGER_EVENTS, DEFAULT_OUTBOX_STATUS, HashAuditAccordion(), HashAuditAccordionProps, LedgerEventItem, LedgerEventType, OutboxStatus (+11 more)

### Community 22 - "Product Catalog Management API"
Cohesion: 0.12
Nodes (10): get_catalog_skus(), CatalogListResponse, CatalogQueryRequest, CatalogService, KhataCustomer, SkuBatch, SkuItem, ClarificationOption (+2 more)

### Community 23 - "test_seed_catalog.py"
Cohesion: 0.14
Nodes (6): setup_seeded_test_db(), test_c3_dates_anchored_zero_2025(), test_domain_skus_accuracy(), test_genesis_ledger_events_hash_chain(), test_seed_idempotency_and_tables(), test_store_and_raju_sharma_khata()

### Community 24 - "Frontend Core NPM Dependencies"
Cohesion: 0.12
Nodes (16): dependencies, clsx@^2.1.1, dexie@^4.0.11, @leeoniya/ufuzzy@^1.0.14, next@^15.1.0, react@^19.0.0, react-dom@^19.0.0, @ricky0123/vad-react@^0.0.28 (+8 more)

### Community 25 - "TypeScript Build Configuration"
Cohesion: 0.11
Nodes (18): compilerOptions, allowJs, esModuleInterop, incremental, isolatedModules, jsx, lib, module (+10 more)

### Community 26 - "Web PostCSS & Styling Tooling"
Cohesion: 0.12
Nodes (16): devDependencies, autoprefixer@^10.4.20, fake-indexeddb@^6.2.8, happy-dom@^21.0.4, postcss@^8.4.49, @types/node@^22.10.2, @types/react@^19.0.2, typescript@^5.7.2 (+8 more)

### Community 27 - "useVoiceOrb.ts"
Cohesion: 0.12
Nodes (18): CustomerOption, ApplyVoiceParsedParams, blobToBase64(), isChromeDesktopBrowser(), MAX_RECORDING_MS, MIN_AUDIO_BLOB_BYTES, pickSupportedAudioMime(), PREFERRED_AUDIO_MIMES (+10 more)

### Community 28 - "migrations.py"
Cohesion: 0.36
Nodes (3): apply_migrations(), apply_migrations_sync(), _build_sku_batches_copy_sql()

### Community 30 - "ledger_service.py"
Cohesion: 0.11
Nodes (8): commit_checkout(), canonical_json(), CheckoutItemRequest, CheckoutReceiptResponse, compute_items_digest(), compute_ledger_hash(), compute_ledger_hash_v2(), compute_line_pricing()

### Community 31 - "routers/sync.py"
Cohesion: 0.13
Nodes (8): Clock, EmptyRequest, OutboxRetryResponse, OutboxStatusResponse, get_outbox_status(), retry_all_failed_outbox(), retry_outbox_event(), test_clock_helper_and_warning()

### Community 32 - "auth_service.py"
Cohesion: 0.03
Nodes (48): generate_otp(), get_secret_key(), hash_otp(), hash_pin_code(), sign_session_token(), TokenPayload, verify_pin_code(), verify_session_token() (+40 more)

### Community 34 - "layout.tsx"
Cohesion: 0.20
Nodes (6): nextConfig, metadata, RootLayout(), viewport, AppShell(), next

### Community 35 - "get_otp_sender"
Cohesion: 0.16
Nodes (5): ConsoleOtpSender, get_otp_sender(), OtpSender, SmsOtpSender, WhatsAppOtpSender

### Community 36 - "test_fix_19_500_increments_attempts_sets_last_error_and_backoff"
Cohesion: 0.11
Nodes (13): OutboxWorker, fresh_db(), _make_store_token(), _seed_second_store(), test_fix_17_checkout_idempotency_cash_no_double_deduction(), test_fix_17_checkout_idempotency_udhaar_no_double_charge(), test_fix_19_2xx_marks_synced_and_sends_idempotency_and_auth_headers(), handler() (+5 more)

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
Nodes (10): VoiceClarification, PhoneticMatcher, test_confidence_floor_ambiguous_havells_mcb(), test_phonetic_matching_ajithral(), test_phonetic_matching_finolex_taar(), test_phonetic_matching_ogamentin(), test_phonetic_matching_parle_ji(), test_phonetic_normalization_sound_rules() (+2 more)

### Community 46 - "offlineVoiceParser.ts"
Cohesion: 0.13
Nodes (22): COMMODITY_MAP, computeLinePricing(), DEV_CONSONANTS, DEV_DIGITS, DEV_INDEP_VOWELS, DEV_MATRAS, DEV_WORD_OVERRIDES, extractPaymentAndKhata() (+14 more)

### Community 54 - "voice_ocr_stubs.py"
Cohesion: 0.07
Nodes (19): get_voice_tts_fixture(), VoiceParseRequest, VoiceParseResponse, VoiceRepriceRequest, VoiceRepriceResponse, VoiceTtsRequest, VoiceTtsResponse, normalize_bulk_to_loose() (+11 more)

### Community 55 - "steps"
Cohesion: 0.09
Nodes (21): jobs, test, python-version, name, on, pull_request, push, branches (+13 more)

### Community 57 - "DESIGN.md"
Cohesion: 0.14
Nodes (13): Badges & Status Chips, Brand & Style, Buttons & Interactive Touchpoints, Cards & Cart Line Items, Checkboxes & Selection Controls, Colors, Components, Elevation & Depth (+5 more)

### Community 58 - "khata_ledger.py"
Cohesion: 0.16
Nodes (11): create_khata_customer(), CreateKhataCustomerRequest, CustomerTransactionRequest, CustomerTransactionResponse, get_khata_customers(), get_receipt_by_id(), KhataCustomer, KhataListResponse (+3 more)

### Community 59 - "VyaparAppException"
Cohesion: 0.19
Nodes (8): build_error_response(), ErrorDetail, ErrorEnvelope, generic_exception_handler(), http_exception_handler(), validation_exception_handler(), vyapar_exception_handler(), VyaparAppException

### Community 60 - "package.json"
Cohesion: 0.20
Nodes (9): dexie-react-hooks@^1.1.7, lucide-react@^1.16.0, @types/react-dom@^19.0.2, name, private, version, dexie-react-hooks, lucide-react (+1 more)

### Community 61 - "VyaparVoice Web App (v2.0)"
Cohesion: 0.33
Nodes (5): API Proxy Rewrites, Commands, Design Tokens, Tech Stack, VyaparVoice Web App (v2.0)

### Community 62 - "VyaparVoice API Backend"
Cohesion: 0.40
Nodes (4): Architecture Highlights, Endpoints Owned (SCAF-1), Getting Started, VyaparVoice API Backend

### Community 63 - ".append_event"
Cohesion: 0.14
Nodes (5): commit_stock_intake(), LedgerEventRecord, StockIntakeCommitRequest, StockIntakeResponse, convert_to_base_units()

### Community 64 - "test_health_container.py"
Cohesion: 0.18
Nodes (5): Settings, test_fix_15_empty_or_whitespace_api_keys_evaluate_to_none(), test_fix_15_production_rejects_missing_or_insecure_secret(), test_fix_19_config_empty_sync_strings_normalized_to_none(), test_settings_validation_and_ephemeral_secret()

### Community 75 - "asyncio"
Cohesion: 0.17
Nodes (5): test_api_health_detailed_flags(), test_api_health_endpoint(), test_api_health_production_no_demo_leak(), test_api_health_ready_failure(), test_api_health_ready_success()

### Community 77 - "parse_voice"
Cohesion: 0.20
Nodes (3): parse_voice(), reprice_voice_line(), voice_tts()

## Knowledge Gaps
- **1 isolated node(s):** `vyaparvoice-api`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 680 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **35 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `VoiceAiService` connect `voice_ocr_stubs.py` to `Hinglish Natural Language Parser`?**
  _High betweenness centrality (0.020) - this node is a cross-community bridge._
- **Are the 19 inferred relationships involving `LedgerService` (e.g. with `commit_checkout()` and `get_ledger_events()`) actually correct?**
  _`LedgerService` has 19 INFERRED edges - model-reasoned connections that need verification._
- **What connects `vyaparvoice-api` to the rest of the system?**
  _1 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Hinglish Natural Language Parser` be split into smaller, more focused modules?**
  _Cohesion score 0.03614457831325301 - nodes in this community are weakly interconnected._
- **Why does `seed_database()` connect `seed_database` to `auth_service.py`, `test_fix_19_500_increments_attempts_sets_last_error_and_backoff`, `main.py`, `test_ocr_radar_khata.py`, `test_fixes_2_to_9.py`, `sqlite3`, `test_seed_catalog.py`, `migrations.py`?**
  _High betweenness centrality (0.020) - this node is a cross-community bridge._
- **Should `voice_ocr_stubs.py` be split into smaller, more focused modules?**
  _Cohesion score 0.1225296442687747 - nodes in this community are weakly interconnected._
- **Why does `HinglishParser` connect `Hinglish Natural Language Parser` to `voice_ocr_stubs.py`, `test_fix_21_voice_cart.py`, `PhoneticMatcher`, `Product Catalog Management API`?**
  _High betweenness centrality (0.017) - this node is a cross-community bridge._