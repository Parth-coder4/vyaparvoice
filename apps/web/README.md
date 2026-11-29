# VyaparVoice Web App (v2.0)

Tactile, voice-first retail point-of-sale and inventory ERP built for Indian micro & small merchants across Kirana, Medical, and Electrical trade verticals.

## Tech Stack
- **Framework**: Next.js 15 (App Router, React 19, TypeScript)
- **Styling**: Tailwind CSS v3 with custom design tokens mapped from `tokens.css`
- **State Management**: Zustand
- **Local Storage**: Dexie.js (IndexedDB)
- **Voice / VAD**: `@ricky0123/vad-react`
- **Search**: `@leeoniya/ufuzzy`
- **Barcode / QR Scanner**: `zxing-wasm`
- **Icons**: `lucide-react`
- **Testing**: Vitest

## Design Tokens
Defined strictly per `plan_state.json` CONTRACTS v1.0 and `DESIGN.md`:
- `primary`: `#1a146b`
- `secondary`: `#006c49`
- `accent`: `#10b981`
- `medical`: `#0d9488`
- `electrical`: `#d97706`
- `error`: `#ba1a1a`
- `background`: `#f9f9ff`
- `surface`: `#ffffff`
- `text`: `#111c2d`
- Typography: `Plus Jakarta Sans` (base) & `JetBrains Mono` (numbers & codes)
- Radius MD: `12px`
- Spacing MD: `16px`
- Shadow MD: `0 4px 12px rgba(26,20,107,0.08)`
- Motion Base: `150ms`

## API Proxy Rewrites
In development and container environments, `/api/:path*` is automatically rewritten in `next.config.ts` to `process.env.API_INTERNAL_URL || "http://localhost:8000/api/:path*"`.

## Commands
- `npm run dev`: Start Next.js development server
- `npm run build`: Build production assets
- `npm run typecheck`: Run TypeScript compiler without emitting JS
- `npm test`: Run Vitest token & unit test suite
