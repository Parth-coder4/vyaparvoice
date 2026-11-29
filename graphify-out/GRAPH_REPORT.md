# Graph Report - vyaparvoice  (2026-11-29)

## Corpus Check
- 133 files · ~122,028 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 9 file(s) not represented in the graph (top: (none) 2, .db 2, .example 1)

## Summary
- 1044 nodes · 2521 edges · 54 communities (39 shown, 15 thin omitted)
- Extraction: 95% EXTRACTED · 5% INFERRED · 0% AMBIGUOUS · INFERRED: 138 edges (avg confidence: 0.9)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Hinglish Natural Language Parser
- FEFO Stock & Unit Engine
- Web Auth & PIN Pad UI
- Plan Validation & CLI Tests
- Thermal Receipt & ESC/POS Export
- SQLite WAL Database Layer
- Udhaar Ledger & Hash Audit
- Docker & Infrastructure Config
- POS Checkout & Intake Transactions
- Auth Service & Store Profile
- Stock Intake & Barcode Scanning
- OCR Radar & Khata Test Suite
- POS Voice Checkout Cart UI
- Voice & OCR Mocks/Fixtures
- E2E Workflow & Reconcile Tests
- Phonetic Hinglish Matcher
- Tamper-Evident Hash Chain Ledger
- OCR Bill Parsing Service
- Inventory Expiry Radar Service
- Dexie IndexedDB Client Storage
- Database Seed & Cryptographic Hashes
- FastAPI Auth Bearer Dependencies
- Product Catalog Management API
- Voice AI & TTS Routers
- Frontend Core NPM Dependencies
- TypeScript Build Configuration
- Web PostCSS & Styling Tooling
- Checkout Cart Components
- API Error Handling Envelopes
- Async SQLite Database Session
- FastAPI Application Entrypoint
- App Shell Layout & Sync
- Mock Voice TTS Fixture Tests
- Khata Customer & Ledger Routers
- Next.js 15 App Configuration
- Phone Normalization & Docker Tests
- Web Package Build Scripts
- Shell Demo Walkthrough Script
- Hinglish Parser Fixtures & Spikes
- Medical Salt Substitutions (FEFO)
- Tailwind CSS Configuration
- Voice Activity Detection Overrides
- CLSX Utility Dependency
- API Python Package Spec

## God Nodes (most connected - your core abstractions)
1. `cn()` - 59 edges
2. `react` - 42 edges
3. `usePosStore` - 39 edges
4. `LedgerService` - 29 edges
5. `StoreMode` - 27 edges
6. `useAuthStore` - 22 edges
7. `VoiceParseResponse` - 21 edges
8. `seed_database()` - 20 edges
9. `verify_session_token()` - 20 edges
10. `HinglishParser` - 19 edges

## Surprising Connections (you probably didn't know these)
- `get_receipt_by_id()` --uses--> `VyaparAppException`  [INFERRED]
  apps/api/app/routers/khata_ledger.py → apps/api/app/core/errors.py
- `HinglishParser` --uses--> `VoiceLineDelta`  [INFERRED]
  apps/api/app/services/hinglish_parser.py → apps/api/app/mocks/voice_ocr_stubs.py
- `HinglishParser` --uses--> `VoiceClarification`  [INFERRED]
  apps/api/app/services/hinglish_parser.py → apps/api/app/mocks/voice_ocr_stubs.py
- `PhoneticMatcher` --uses--> `VoiceClarification`  [INFERRED]
  apps/api/app/services/phonetic_matcher.py → apps/api/app/mocks/voice_ocr_stubs.py
- `HinglishParser` --uses--> `SaltSubstituteOption`  [INFERRED]
  apps/api/app/services/hinglish_parser.py → apps/api/app/mocks/voice_ocr_stubs.py

## Import Cycles
- None detected.

## Communities (54 total, 15 thin omitted)

### Community 0 - "Hinglish Natural Language Parser"
Cohesion: 0.04
Nodes (28): test_bulk_unit_peti_multiplier(), test_colloquial_price_point_20_wala_nariyal_tel(), test_colloquial_price_point_multi_pack(), test_command_hata_do(), test_command_specific_item_removal(), test_command_undo(), test_confidence_floor_ambiguous_havells_mcb(), test_electrical_canonical_w3_wire_and_clarification() (+20 more)

### Community 1 - "FEFO Stock & Unit Engine"
Cohesion: 0.05
Nodes (18): Settings, normalize_bulk_to_loose(), setup_auth_test_db(), test_offline_pin_verification_and_invalid(), test_otp_send_whatsapp_and_sms(), test_otp_verification_demo_1234_and_invalid(), test_store_profile_and_setup_endpoints(), test_tampered_token_rejection() (+10 more)

### Community 2 - "Web Auth & PIN Pad UI"
Cohesion: 0.12
Nodes (32): LoginPage(), PinPad(), PinPadProps, StoreSetupModalProps, ButtonProps, ButtonSize, ButtonVariant, sizeStyles (+24 more)

### Community 3 - "Plan Validation & CLI Tests"
Cohesion: 0.08
Nodes (14): base_plan(), ent(), plan_with(), run(), write_jsonl(), extract_prompt_slice(), main(), PlanComputer (+6 more)

### Community 4 - "Thermal Receipt & ESC/POS Export"
Cohesion: 0.12
Nodes (40): ExportPrintControls(), ExportPrintControlsProps, DEFAULT_ITEMS, ReceiptItem, ReceiptTrack, ThermalReceiptCardProps, BluetoothPrintResult, centerText() (+32 more)

### Community 5 - "SQLite WAL Database Layer"
Cohesion: 0.08
Nodes (13): get_db_connection(), init_db_schema(), lifespan(), EmptyRequest, OutboxStatusResponse, get_outbox_status(), OutboxWorker, test_e16_outbox_status_endpoint() (+5 more)

### Community 6 - "Udhaar Ledger & Hash Audit"
Cohesion: 0.11
Nodes (27): UdhaarLedgerPage(), DEFAULT_EXPIRY_ALERTS, DEFAULT_LOW_STOCK_ALERTS, FilterMode, InventoryRadarPage(), DEFAULT_LEDGER_EVENTS, DEFAULT_OUTBOX_STATUS, HashAuditAccordion() (+19 more)

### Community 7 - "Docker & Infrastructure Config"
Cohesion: 0.07
Nodes (35): build, condition, container_name, env_file, environment, healthcheck, networks, ports (+27 more)

### Community 8 - "POS Checkout & Intake Transactions"
Cohesion: 0.08
Nodes (10): commit_checkout(), commit_stock_intake(), canonical_json(), CheckoutCommitRequest, CheckoutReceiptResponse, compute_ledger_hash(), StockIntakeCommitRequest, StockIntakeResponse (+2 more)

### Community 9 - "Auth Service & Store Profile"
Cohesion: 0.13
Nodes (13): VyaparAppException, get_store_profile(), send_otp(), setup_store(), verify_auth(), AuthService, AuthSessionResponse, AuthVerifyRequest (+5 more)

### Community 10 - "Stock Intake & Barcode Scanning"
Cohesion: 0.15
Nodes (26): IntakeMode, StockIntakePage(), BarcodeScannerPanel(), BarcodeScannerPanelProps, ManualStockSheet(), INITIAL_BILL_DRAFT, OcrBillDraft, OcrBillReviewer() (+18 more)

### Community 11 - "OCR Radar & Khata Test Suite"
Cohesion: 0.09
Nodes (14): test_db(), test_e10_stock_intake_commit_ocr(), test_e10_stock_intake_commit_voice_and_manual(), test_e11_immediate_radar_refresh_after_manual_stock(), test_e11_radar_alerts_expiry_math_and_low_stock(), test_e11_radar_alerts_mode_filtering(), test_e12_radar_action_mark_return(), test_e12_radar_action_quick_restock() (+6 more)

### Community 12 - "POS Voice Checkout Cart UI"
Cohesion: 0.17
Nodes (23): CheckoutPosPage(), CheckoutCart(), CheckoutPosContent(), DEFAULT_CARTS, DEFAULT_CLARIFICATION, DEFAULT_SALT_SUBSTITUTE, ClarificationCard(), ClarificationCardProps (+15 more)

### Community 13 - "Voice & OCR Mocks/Fixtures"
Cohesion: 0.13
Nodes (12): get_electrical_voice_fixture(), get_kirana_voice_fixture(), get_medical_voice_fixture(), SaltSubstituteOption, VoiceClarification, VoiceLineDelta, VoiceParseResponse, evaluate_2pc_clarification() (+4 more)

### Community 14 - "E2E Workflow & Reconcile Tests"
Cohesion: 0.08
Nodes (12): test_endpoint_e8_medical_stock_deduction(), test_endpoint_e8_raju_sharma_reconciliation(), test_w2_kirana_voice_checkout_raju_sharma_reconciliation(), test_w3_medical_fefo_and_electrical_clarification(), test_w5_radar_expiry_relative_to_2026_11_23_and_actions(), setup_seeded_test_db(), test_c3_dates_anchored_zero_2025(), test_domain_skus_accuracy() (+4 more)

### Community 15 - "Phonetic Hinglish Matcher"
Cohesion: 0.13
Nodes (5): SkuItem, HinglishParser, ClarificationOption, MatchCandidate, PhoneticMatcher

### Community 16 - "Tamper-Evident Hash Chain Ledger"
Cohesion: 0.11
Nodes (11): LedgerEventRecord, LedgerService, LedgerVerifyResponse, test_endpoint_e6_voice_parse_medical_mode(), test_ledger_chain_extends_cleanly_after_checkout(), test_ledger_hash_chain_validity(), test_ledger_tamper_detection_broken_chain_link(), test_ledger_tamper_detection_modified_hash() (+3 more)

### Community 17 - "OCR Bill Parsing Service"
Cohesion: 0.13
Nodes (9): get_ocr_bill_fixture(), mock_ocr_parse(), OcrBillDraft, OcrItem, OcrParseRequest, parse_stock_ocr(), OcrVisionService, test_ocr_bill_fixture_with_voice_correction() (+1 more)

### Community 18 - "Inventory Expiry Radar Service"
Cohesion: 0.12
Nodes (9): execute_radar_action(), get_radar_alerts(), parse_expiry_date(), RadarActionRequest, RadarActionResponse, RadarAlertItem, RadarAlertsResponse, RadarQueryRequest (+1 more)

### Community 19 - "Dexie IndexedDB Client Storage"
Cohesion: 0.11
Nodes (18): getStoreProfile(), PaymentMode, PendingReceipt, ReceiptTrack, saveStoreProfile(), SkuBatch, StockUnit, StoreProfile (+10 more)

### Community 20 - "Database Seed & Cryptographic Hashes"
Cohesion: 0.13
Nodes (8): init_sqlite_sync_conn(), compute_event_hash(), hash_pin(), seed_database(), client(), isolated_wal_db(), test_w1_auth_otp_pin_unlock_and_store_setup(), test_w4_ocr_inv8821_live_voice_edit_and_manual_stock_radar()

### Community 21 - "FastAPI Auth Bearer Dependencies"
Cohesion: 0.11
Nodes (7): get_current_store_id(), get_checkout_store_id(), get_khata_store_id(), get_radar_store_id(), get_stock_store_id(), sign_session_token(), verify_session_token()

### Community 22 - "Product Catalog Management API"
Cohesion: 0.14
Nodes (9): get_catalog_skus(), CatalogListResponse, CatalogQueryRequest, CatalogService, KhataCustomer, SkuBatch, pick_fefo_batch(), test_fefo_batch_selection_augmentin() (+1 more)

### Community 23 - "Voice AI & TTS Routers"
Cohesion: 0.16
Nodes (6): VoiceParseRequest, VoiceTtsRequest, VoiceTtsResponse, parse_voice(), voice_tts(), VoiceAiService

### Community 24 - "Frontend Core NPM Dependencies"
Cohesion: 0.11
Nodes (19): dependencies, dexie@^4.0.11, dexie-react-hooks@^1.1.7, @leeoniya/ufuzzy@^1.0.14, lucide-react@^1.16.0, react@^19.0.0, react-dom@^19.0.0, @ricky0123/vad-react@^0.0.28 (+11 more)

### Community 25 - "TypeScript Build Configuration"
Cohesion: 0.11
Nodes (18): compilerOptions, allowJs, esModuleInterop, incremental, isolatedModules, jsx, lib, module (+10 more)

### Community 26 - "Web PostCSS & Styling Tooling"
Cohesion: 0.15
Nodes (17): devDependencies, autoprefixer@^10.4.20, postcss@^8.4.49, @types/node@^22.10.2, @types/react@^19.0.2, @types/react-dom@^19.0.2, typescript@^5.7.2, vitest@^2.1.8 (+9 more)

### Community 27 - "Checkout Cart Components"
Cohesion: 0.17
Nodes (14): CartItem, CheckoutCartProps, CheckoutPosContentProps, ManualStockSheetProps, BottomTabNavProps, TabItem, TABS, ModeOption (+6 more)

### Community 28 - "API Error Handling Envelopes"
Cohesion: 0.22
Nodes (7): build_error_response(), ErrorDetail, ErrorEnvelope, generic_exception_handler(), http_exception_handler(), validation_exception_handler(), vyapar_exception_handler()

### Community 30 - "FastAPI Application Entrypoint"
Cohesion: 0.15
Nodes (4): configure_logging(), health_check(), JsonFormatter, structured_logging_middleware()

### Community 31 - "App Shell Layout & Sync"
Cohesion: 0.21
Nodes (11): AppShell(), syncCatalogOnBoot(), AppShellProps, badgeStyles, ToastHost(), ToastHostProps, cacheSkus(), ToastItem (+3 more)

### Community 32 - "Mock Voice TTS Fixture Tests"
Cohesion: 0.20
Nodes (8): get_voice_tts_fixture(), anyio_backend(), test_api_stock_ocr_parse_initial_and_corrected(), test_api_voice_parse_electrical(), test_api_voice_parse_kirana(), test_api_voice_parse_medical(), test_api_voice_tts(), test_voice_tts_fixture()

### Community 33 - "Khata Customer & Ledger Routers"
Cohesion: 0.21
Nodes (5): get_khata_customers(), get_ledger_events(), get_receipt_by_id(), KhataCustomer, KhataListResponse

### Community 34 - "Next.js 15 App Configuration"
Cohesion: 0.18
Nodes (6): nextConfig, next@^15.1.0, metadata, RootLayout(), viewport, next

### Community 35 - "Phone Normalization & Docker Tests"
Cohesion: 0.29
Nodes (3): normalize_phone(), test_api_dockerfile_config(), test_web_dockerfile_config()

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

## Knowledge Gaps
- **3 isolated node(s):** `vyaparvoice-api`, `RFC-4180`, `RFC-4180`
  These have ≤1 connection - possible missing edges. (Counts symbols only; 412 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **15 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `LedgerService` connect `Tamper-Evident Hash Chain Ledger` to `Khata Customer & Ledger Routers`, `FEFO Stock & Unit Engine`, `POS Checkout & Intake Transactions`, `OCR Radar & Khata Test Suite`, `Inventory Expiry Radar Service`, `Database Seed & Cryptographic Hashes`, `Async SQLite Database Session`?**
  _High betweenness centrality (0.034) - this node is a cross-community bridge._
- **Are the 8 inferred relationships involving `LedgerService` (e.g. with `commit_checkout()` and `get_ledger_events()`) actually correct?**
  _`LedgerService` has 8 INFERRED edges - model-reasoned connections that need verification._
- **What connects `vyaparvoice-api`, `RFC-4180`, `RFC-4180` to the rest of the system?**
  _3 weakly-connected nodes found - possible missing edges._
- **Should `Hinglish Natural Language Parser` be split into smaller, more focused modules?**
  _Cohesion score 0.04009324009324009 - nodes in this community are weakly interconnected._
- **Why does `PhoneticMatcher` connect `Phonetic Hinglish Matcher` to `Hinglish Natural Language Parser`, `Voice & OCR Mocks/Fixtures`, `Hinglish Parser Fixtures & Spikes`?**
  _High betweenness centrality (0.031) - this node is a cross-community bridge._
- **Should `FEFO Stock & Unit Engine` be split into smaller, more focused modules?**
  _Cohesion score 0.04897959183673469 - nodes in this community are weakly interconnected._
- **Why does `react` connect `Web Auth & PIN Pad UI` to `Thermal Receipt & ESC/POS Export`, `Udhaar Ledger & Hash Audit`, `Stock Intake & Barcode Scanning`, `POS Voice Checkout Cart UI`, `Frontend Core NPM Dependencies`, `Web PostCSS & Styling Tooling`, `Checkout Cart Components`, `App Shell Layout & Sync`?**
  _High betweenness centrality (0.022) - this node is a cross-community bridge._