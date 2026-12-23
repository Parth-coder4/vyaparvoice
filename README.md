# VyaparVoice v2.0

An offline-first, voice-native Retail POS, Inventory, and Udhaar/Khata ERP built for Indian micro and small merchants across **Kirana**, **Medical (Pharmacy)**, and **Electrical** retail verticals.

Runs as a **Web App / PWA** (Next.js 15), a **native Android app** (Capacitor), and a **FastAPI backend** with dual database support (**SQLite WAL** for local/single-node and **PostgreSQL / Supabase** for multi-tenant cloud deployments).

---

## Key Features

- **Voice-First Hinglish Checkout** — Capture spoken orders using hybrid on-device/cloud speech recognition (Groq Whisper, Sarvam AI, or deterministic offline parser fallback) with Voice Activity Detection (`@ricky0123/vad-react`) and phonetic fuzzy matching (`@leeoniya/ufuzzy`).
- **Deterministic Money & Inventory Math** — All currency calculations execute in **integer paise** (never floating point). Bulk-to-loose unit conversions, GST, and **FEFO (First-Expired, First-Out)** batch deductions are strictly deterministic.
- **Local-First & Offline Capable** — Client state persists immediately to IndexedDB via Dexie.js with an append-only sync queue and static-assets-only Service Worker (`apps/web/public/sw.js`).
- **Hybrid Stock Intake (OCR + Barcode)** — Scan barcodes/QR codes via `zxing-wasm` or parse supplier bills with block-based OCR and reconciliation.
- **Inventory & Expiry Radar** — Track expiring batches and low-stock alerts anchored to a configurable reference date (`DEMO_REFERENCE_DATE` in demo mode).
- **Tamper-Evident Khata / Udhaar Ledger** — Append-only customer credit ledger with receipt verification, hash audit, thermal/ESC-POS receipt formatting, and export/print controls.
- **Multi-Tenant Auth & Store Setup** — Supports OTP/PIN login, JWT sessions (`HS256`), and optional Supabase / Google Auth onboarding.
- **Cross-Platform Delivery** — Deploy as a Dockerized web + API stack, a standalone PWA, or a Capacitor Android APK/AAB.

---

## Architecture & Repository Layout

```text
vyaparvoice/
├── apps/
│   ├── api/                        # FastAPI backend (Python 3.11+)
│   │   ├── app/
│   │   │   ├── core/               # Config, DB adapters (SQLite/Postgres), errors, security, money
│   │   │   ├── mocks/              # Optional mock stubs (gated by USE_MOCK_STUBS=true)
│   │   │   ├── models/             # SQL schema & sync models
│   │   │   ├── routers/            # REST API routers (/api/v1/*)
│   │   │   ├── seed/               # Optional synthetic demo seeder (SEED_DEMO_DATA=true)
│   │   │   ├── services/           # Voice, Hinglish parser, OCR, FEFO, ledger, radar, auth
│   │   │   ├── workers/            # Background sync_outbox worker
│   │   │   └── main.py             # FastAPI app entrypoint & health checks
│   │   ├── scripts/recreate_db.py  # Local DB reset helper
│   │   ├── tests/                  # Pytest suite
│   │   ├── Dockerfile
│   │   ├── pyproject.toml
│   │   └── requirements.txt
│   └── web/                        # Next.js 15 frontend (App Router, React 19, TypeScript)
│       ├── android/                # Capacitor Android project
│       ├── public/                 # Icons, manifest assets, static-assets-only sw.js
│       ├── src/
│       │   ├── app/                # Routes: /, /login, /auth/callback, /bills, /ledger, /radar, /stock
│       │   ├── components/         # UI primitives & domain components (pos, stock, radar, ledger, auth)
│       │   ├── hooks/              # Voice orb & hybrid voice hooks
│       │   ├── lib/                # Dexie DB, sync queue, API client, offline parser, ESC/POS, camera
│       │   ├── store/              # Zustand stores (auth, POS)
│       │   └── styles/             # Tailwind globals & design tokens
│       ├── tests/                  # Vitest & mobile E2E specs
│       ├── capacitor.config.ts
│       ├── Dockerfile
│       ├── next.config.ts
│       └── package.json
├── scripts/
│   ├── demo_walkthrough.sh         # Demo walkthrough script
│   └── recreate_db.py              # Root DB reset helper
├── supabase/
│   └── migrations/
│       └── 001_vyaparvoice_postgres.sql  # Multi-tenant PostgreSQL schema
├── .github/workflows/
│   └── backend-ci.yml              # Ruff F821, import check, and pytest matrix (3.11, 3.12)
├── docker-compose.yml              # Local containerized API + Web stack
├── .env.example                    # Environment configuration template
└── pytest.ini
```

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Backend** | Python 3.11+, FastAPI, Uvicorn, Pydantic v2, `aiosqlite`, `psycopg[binary]` + `psycopg_pool`, PyJWT, `httpx` |
| **Database** | SQLite (WAL mode, FK enforcement) by default; PostgreSQL / Supabase when `DATABASE_URL` is set |
| **Frontend** | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v3, Zustand, Dexie.js (IndexedDB), `lucide-react` |
| **Voice / OCR / Scan** | `@ricky0123/vad-react`, `@leeoniya/ufuzzy`, `zxing-wasm`, Groq Whisper / Sarvam AI / Gemini Vision (optional) |
| **Mobile** | Capacitor (`@capacitor/android`, `camera`, `app`, `browser`, `status-bar`, audio recorder, speech recognition) |
| **Testing & CI** | Pytest, `pytest-asyncio`, Ruff (`F821`), Vitest, Happy DOM, `fake-indexeddb`, GitHub Actions |

---

## Prerequisites

- **Python** 3.11 or 3.12
- **Node.js** (LTS) and **npm**
- **Docker & Docker Compose** *(optional, for containerized run)*
- **Android Studio / JDK 21** *(optional, for Android APK/AAB builds)*

---

## Quick Start

### 1. Configure Environment Variables

Copy the template and adjust values as needed:

```bash
cp .env.example .env
```

> **Note:** On PowerShell, use `Copy-Item .env.example .env`.  
> When `ENVIRONMENT` is not `development`, `SECRET_KEY` **must** be explicitly set to a strong secret of at least 32 bytes.

### 2. Run with Docker Compose

```bash
docker compose up --build
```

- **Web UI:** http://localhost:3000
- **API:** http://localhost:8000
- **Readiness check:** http://localhost:8000/health/ready

The SQLite database persists in the `vyapar_sqlite_data` Docker volume (`/data/vyaparvoice.db`).

### 3. Run Locally (Without Docker)

#### Backend (`apps/api`)

```bash
# Create & activate a virtual environment
python -m venv .venv
source .venv/bin/activate        # Windows PowerShell: .venv\Scripts\Activate.ps1

# Install backend with dev dependencies
pip install -e "./apps/api[dev]"

# (Optional) Seed synthetic demo data on SQLite
export SEED_DEMO_DATA=true       # PowerShell: $env:SEED_DEMO_DATA="true"

# Start API server
uvicorn apps.api.app.main:app --reload --port 8000
```

#### Frontend (`apps/web`)

```bash
cd apps/web
npm install
npm run dev
```

Open http://localhost:3000. In non-mobile builds, [`apps/web/next.config.ts`](apps/web/next.config.ts) automatically rewrites `/api/:path*` to `API_INTERNAL_URL` (defaulting to `http://localhost:8000/api/:path*`).

---

## Android Build (Capacitor)

```bash
cd apps/web
npm run sync:mobile   # Runs BUILD_TARGET=mobile next build (static export) + npx cap sync
```

Then open `apps/web/android` in Android Studio (or run Gradle from `apps/web/android`) to build/run on a device or emulator.

> Do **not** commit `local.properties`, `key.properties`, `*.jks`, `*.keystore`, `*.apk`, `*.aab`, or `google-services.json` — these are already ignored in [`.gitignore`](.gitignore) and [`apps/web/android/.gitignore`](apps/web/android/.gitignore).

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `ENVIRONMENT` | `development` | Runtime environment (`development`, `production`, etc.) |
| `HOST` / `PORT` | `0.0.0.0` / `8000` | API server bind host and port |
| `SECRET_KEY` | *(dev fallback)* | HS256 JWT signing secret (**required, min 32 bytes** outside `development`) |
| `CORS_ORIGINS` | `["*"]` *(see `.env.example`)* | JSON array of allowed CORS origins |
| `SQLITE_DB_PATH` | `vyaparvoice.db` | Path to local SQLite database file |
| `DATABASE_URL` | `""` | PostgreSQL / Supabase connection URL (switches backend from SQLite to Postgres) |
| `SUPABASE_URL` | `""` | Supabase project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_JWT_SECRET` | `""` | Supabase HS256 JWT secret |
| `SUPABASE_ANON_KEY` | `""` | Supabase anonymous/publishable key |
| `GROQ_API_KEY` | *(empty)* | Optional Groq Whisper cloud ASR key |
| `GEMINI_API_KEY` | *(empty)* | Optional Google Gemini API key (vision/OCR & extraction) |
| `SARVAM_API_KEY` | *(empty)* | Optional Sarvam AI ASR/TTS key |
| `SYNC_TARGET_URL` | *(empty)* | Optional upstream cloud sync endpoint URL |
| `SYNC_AUTH_TOKEN` | *(empty)* | Optional Bearer token for upstream cloud sync |
| `OUTBOX_MAX_ATTEMPTS` | `5` | Max retries for failed outbox events |
| `OUTBOX_IN_FLIGHT_TIMEOUT_SECONDS` | `300` | Stale `in_flight` recovery timeout (seconds) |
| `DEMO_REFERENCE_DATE` | `2026-11-23` | Reference anchor date for deterministic expiry/FEFO radar math |
| `IS_DEMO` | `true` | Enables `DEMO_REFERENCE_DATE` usage |
| `DEMO_AUTH` | `false` | Enables demo OTP/PIN bypass in development |
| `SEED_DEMO_DATA` | `false` | When `true` on SQLite, seeds synthetic demo data on API startup |
| `USE_MOCK_STUBS` | `false` | Mounts mock fixture endpoints for standalone UI testing |
| `API_INTERNAL_URL` | `http://localhost:8000/api/:path*` | Next.js rewrite destination for `/api/:path*` |
| `BUILD_TARGET` | *(unset)* | Set to `mobile` for static Capacitor export |

When external AI keys (`GROQ_API_KEY`, `GEMINI_API_KEY`, `SARVAM_API_KEY`) are omitted, the backend runs cleanly in `degraded_mode` using offline/deterministic fallbacks.

---

## API Overview

All errors conform to a strict envelope:

```json
{
  "error": {
    "code": "...",
    "message": "...",
    "degraded_mode": false
  }
}
```

### Health
- `GET /health` — Service status, DB backend, AI provider availability, and `degraded_mode`
- `GET /health/ready` — Readiness probe verifying DB connectivity and core schema tables

### Auth & Store (`/api/v1/auth`, `/api/v1/store`)
- `GET /api/v1/auth/me`
- `POST /api/v1/auth/onboarding`
- `POST /api/v1/auth/register`
- `POST /api/v1/auth/otp/send`
- `POST /api/v1/auth/verify`
- `POST /api/v1/auth/pin-login`
- `POST /api/v1/auth/pin/verify`
- `POST /api/v1/auth/change-pin`
- `POST /api/v1/auth/logout`
- `POST /api/v1/store/setup`
- `GET /api/v1/store/profile`

### Catalog, Voice & Checkout
- `GET /api/v1/catalog/skus`
- `POST /api/v1/catalog/skus/enrich-aliases`
- `POST /api/v1/voice/parse`
- `POST /api/v1/voice/tts`
- `POST /api/v1/voice/reprice`
- `POST /api/v1/checkout/commit`

### Stock, Radar & Sync Outbox
- `POST /api/v1/stock/ocr/parse`
- `POST /api/v1/stock/intake/commit`
- `GET /api/v1/radar/alerts`
- `POST /api/v1/radar/action`
- `GET /api/v1/sync/outbox/status`
- `POST /api/v1/sync/outbox/retry-failed`
- `POST /api/v1/sync/outbox/{event_id}/retry`

### Khata Ledger & Receipts
- `GET /api/v1/khata/customers`
- `POST /api/v1/khata/customers`
- `POST /api/v1/khata/customers/{customer_id}/transaction`
- `GET /api/v1/ledger/events`
- `GET /api/v1/ledger/verify`
- `GET /api/v1/receipts`
- `GET /api/v1/receipts/{receipt_id}`

---

## Testing & Verification

### Backend

```bash
# Run lint check matching CI
ruff check --select F821 apps/api/app

# Verify app imports cleanly
python -c "import apps.api.app.main"

# Run full pytest suite
python -m pytest apps/api/tests -q
```

### Frontend

```bash
cd apps/web
npm run typecheck
npm test
npm run build
```

---

## Database Notes

- **SQLite (default):** Runs in WAL mode with foreign keys enabled and a 30s connection timeout. To reset the local DB, use `python scripts/recreate_db.py` (or `python apps/api/scripts/recreate_db.py`).
- **PostgreSQL / Supabase:** Apply [`supabase/migrations/001_vyaparvoice_postgres.sql`](supabase/migrations/001_vyaparvoice_postgres.sql) and set `DATABASE_URL` (plus `SUPABASE_URL` / `SUPABASE_JWT_SECRET` / `SUPABASE_ANON_KEY` if using Supabase Auth).

---

## CI

GitHub Actions ([`.github/workflows/backend-ci.yml`](.github/workflows/backend-ci.yml)) runs on pushes and pull requests to `main` and `master` across Python `3.11` and `3.12`:
1. Installs `./apps/api[dev]` and `ruff`
2. Runs `ruff check --select F821 apps/api/app`
3. Verifies `import apps.api.app.main`
4. Runs `python -m pytest apps/api/tests -q`

---

## Sub-Project Documentation

- Backend notes: [`apps/api/README.md`](apps/api/README.md)
- Frontend & design tokens: [`apps/web/README.md`](apps/web/README.md)
