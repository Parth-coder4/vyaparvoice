---
name: VyaparVoice Tactile Retail
colors:
  surface: '#f9f9ff'
  surface-dim: '#cfdaf2'
  surface-bright: '#f9f9ff'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f0f3ff'
  surface-container: '#e7eeff'
  surface-container-high: '#dee8ff'
  surface-container-highest: '#d8e3fb'
  on-surface: '#111c2d'
  on-surface-variant: '#474651'
  inverse-surface: '#263143'
  inverse-on-surface: '#ecf1ff'
  outline: '#777682'
  outline-variant: '#c8c5d3'
  surface-tint: '#5654a8'
  primary: '#1a146b'
  on-primary: '#ffffff'
  primary-container: '#312e81'
  on-primary-container: '#9c9af4'
  inverse-primary: '#c3c0ff'
  secondary: '#006c49'
  on-secondary: '#ffffff'
  secondary-container: '#6cf8bb'
  on-secondary-container: '#00714d'
  tertiary: '#4d0a00'
  on-tertiary: '#ffffff'
  tertiary-container: '#741400'
  on-tertiary-container: '#ff7e60'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#e2dfff'
  primary-fixed-dim: '#c3c0ff'
  on-primary-fixed: '#100563'
  on-primary-fixed-variant: '#3e3c8f'
  secondary-fixed: '#6ffbbe'
  secondary-fixed-dim: '#4edea3'
  on-secondary-fixed: '#002113'
  on-secondary-fixed-variant: '#005236'
  tertiary-fixed: '#ffdad2'
  tertiary-fixed-dim: '#ffb4a3'
  on-tertiary-fixed: '#3d0600'
  on-tertiary-fixed-variant: '#8b1a00'
  background: '#f9f9ff'
  on-background: '#111c2d'
  surface-variant: '#d8e3fb'
typography:
  headline-xl:
    fontFamily: Plus Jakarta Sans
    fontSize: 36px
    fontWeight: '700'
    lineHeight: 44px
  headline-xl-mobile:
    fontFamily: Plus Jakarta Sans
    fontSize: 28px
    fontWeight: '700'
    lineHeight: 36px
  headline-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 28px
    fontWeight: '600'
    lineHeight: 36px
  headline-lg-mobile:
    fontFamily: Plus Jakarta Sans
    fontSize: 22px
    fontWeight: '600'
    lineHeight: 30px
  headline-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 20px
    fontWeight: '600'
    lineHeight: 28px
  body-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 18px
    fontWeight: '500'
    lineHeight: 26px
  body-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 15px
    fontWeight: '400'
    lineHeight: 22px
  body-sm:
    fontFamily: Plus Jakarta Sans
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 18px
  data-display-lg:
    fontFamily: JetBrains Mono
    fontSize: 24px
    fontWeight: '700'
    lineHeight: 32px
  data-display-md:
    fontFamily: JetBrains Mono
    fontSize: 16px
    fontWeight: '600'
    lineHeight: 24px
  data-mono-sm:
    fontFamily: JetBrains Mono
    fontSize: 13px
    fontWeight: '500'
    lineHeight: 18px
    letterSpacing: -0.01em
  label-caps:
    fontFamily: JetBrains Mono
    fontSize: 11px
    fontWeight: '600'
    lineHeight: 16px
    letterSpacing: 0.06em
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  gutter: 1rem
  gutter-desktop: 1.5rem
  margin: 1rem
  margin-tablet: 1.5rem
  margin-desktop: 2rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2.5rem
---

## Brand & Style

This design system establishes a high-reliability, voice-first inventory and point-of-sale interface tailored for Indian micro and small retail merchants across Kirana (grocery/FMCG), Medical (pharmacy/chemists), and Electrical trade verticals. 

The aesthetic marries utilitarian precision with warm, approachable physical touch metaphors:
- **Democratized Utility:** Interfaces are tuned for Tier-2 and Tier-3 merchants operating in fast-paced, noisy, multi-modal countertop environments. Visual noise is stripped back; legibility, large tap targets (minimum 44x44px), and clear voice feedback cues take precedence.
- **Polymorphic Trade Modes:** The UI structurally morphs based on trade context—accommodating loose-weight batch tracking and rapid bill creation for Kirana, strict batch/expiry/composition audit trails for Medical, and technical specs/warranty disambiguation for Electrical.
- **Auditory & Visual Synchrony:** Voice is a primary input, not an afterthought. Dynamic visual audio feedback, confirmation glows, and tactile state transitions provide immediate reassurance during offline speech-to-text processing.
- **Physical Ledger Tactility:** Grounded in high-contrast neutral slates, crisp mechanical borders, and clear semantic accents to evoke trust, accuracy, and enterprise-grade ledger integrity.

## Colors

The palette balances deep authoritative indigo-slate tones with ultra-functional contextual accents:
- **Canvas & Card Foundation:** The base canvas operates on an anti-fatigue `#F8FAFC`. Active workspaces and cards use pure `#FFFFFF` bounded by a crisp `#E2E8F0` border.
- **Primary Ink & Structure (`#312E81` & `#1E293B`):** Deep Slate Indigo and Midnight Slate are used for headers, primary transactional CTAs, navigation chrome, and high-emphasis labels to guarantee outdoor sunlight legibility (WCAG AAA).
- **Voice Active & Verified Status (`#10B981` with `#D1FAE5` Aura):** Vibrant Emerald denotes active listening states, processed verbal inputs, offline sync confirmation, and balanced ledger lines.
- **Tertiary Accent (`#FF512A`):** High-impact fiery accent used for critical highlights, urgent notifications, and interactive focal points.
- **Medical & Regulated Domain (`#0D9488`):** Clinical Teal signals pharmacy/medical workflows, drug schedule markers, and compliance actions.
- **Amber Warning & Electrical Context (`#F59E0B` with `#FEF3C7` Fill):** Warm Amber highlights voice transcription disambiguation prompts, warranty lookup alerts, and electrical specification mismatches.
- **Crimson Expiry & Urgent Alert (`#EF4444` with `#FEE2E2` Fill):** High-alert indicator for near-expiry medicine batches, out-of-stock blockers, and network sync collisions.

## Typography

The typographic hierarchy enforces a dual-engine rule:
1. **Interface & Semantics (Plus Jakarta Sans):** Handles all visual interactions, localized billing headers, merchant guidance, voice transcription transcript previews, and natural-language prompts. Its rounded geometric construction guarantees high legibility across low-cost Android displays and varying viewing angles.
2. **Numeric Precision (JetBrains Mono):** Dedicated to transactional truths—Rupee (`₹`) totals, decimal weights, inventory count tallies, batch serial numbers, HSN/GSTIN codes, and cryptographic offline sync audit hashes. This prevents optical scanning errors in fast-paced retail environments.

## Layout & Spacing

The layout model is driven by a flexible 12-column adaptive grid on tablet/desktop POS terminals, collapsing into a 4-column stacked layout on hand-held mobile devices. 

- **Mobile Viewport (<= 640px):** 16px page margins (`1rem`) and 16px gutters. Checkout summary and Floating Voice Orb remain persistently docked to the lower thumb zone.
- **POS Tablet Viewport (641px - 1024px):** 24px margins (`1.5rem`) with split dual-pane orientation: left pane for dynamic catalog search/voice transcript stream; right pane for live active cart and receipt preview.
- **Desktop/Widescreen (>= 1025px):** 32px margins (`2rem`), 24px gutters, max layout containment at 1440px to preserve comfortable scan lines.
- **Physical Touch Target Hygiene:** Component padding prioritizes minimum 44px height for interactive items (buttons, stepper controls, batch selectors) to accommodate wet or busy hands during counter operations.

## Elevation & Depth

Visual hierarchy uses tactile physical layering with structural edge clarity rather than heavy, blurry drop shadows:
- **Level 0 (Canvas):** Flat base `#F8FAFC`.
- **Level 1 (Cards & Data Tables):** Pure `#FFFFFF` surface encased in an explicit `1px solid #E2E8F0` border, backed by a micro ambient shadow: `box-shadow: 0 1px 3px 0 rgba(30, 41, 59, 0.05), 0 1px 2px -1px rgba(30, 41, 59, 0.05)`.
- **Level 2 (Active/Selected Card & Voice Orb):** Elevated interactive state with `1px solid #C7D2FE` or `#A7F3D0` based on mode, accompanied by `box-shadow: 0 4px 6px -1px rgba(30, 41, 59, 0.08), 0 2px 4px -2px rgba(30, 41, 59, 0.06)`.
- **Level 3 (Modal Sheets & Floating Action Orbs):** `box-shadow: 0 12px 24px -4px rgba(15, 23, 42, 0.12), 0 4px 8px -2px rgba(15, 23, 42, 0.06)`.
- **Voice Active Halo:** When the mic is open or offline parsing is active, the mic trigger emits an ambient emerald ring: `0 0 0 4px #D1FAE5, 0 10px 15px -3px rgba(16, 185, 129, 0.25)`.

## Shapes

The geometric framework balances friendly accessibility with organized tabular efficiency:
- **Cards & Outer Panels:** Uniform `16px` (`rounded-xl` equivalent in this system) corner radius creates distinct, friendly card modules that visually encapsulate discrete items and invoices.
- **Buttons, Steppers, & Text Inputs:** `12px` (`rounded-lg` equivalent) border radius, giving controls an ergonomic, tactile press state.
- **Glanceable Badges, Mode Toggles, and Voice Action Orb:** `9999px` full pill shapes for quick trade mode identification (e.g., Kirana vs Medical vs Electrical), stock status pills, and the central voice trigger mechanism.

## Components

### Buttons & Interactive Touchpoints
- **Primary Voice Action Button:** 56px circular or pill element anchored prominently; background `#312E81` transitioning to glowing `#10B981` during active speech listening. Minimum tap dimension 56x56px.
- **Action Buttons:** 48px standard height, `12px` border radius. Primary uses `#312E81` with white text; Secondary uses `#FFFFFF` with `1px solid #E2E8F0` and `#1E293B` text. Active press scales down slightly (`0.98`) for physical feedback.

### Input Fields & Steppers
- Input containers feature a `12px` border radius, `#FFFFFF` background, and `1.5px solid #CBD5E1` outline. On focus, transitions to `1.5px solid #312E81` with a `0 0 0 3px rgba(49, 46, 129, 0.1)` ring.
- Numeric fields for quantities and pricing default to `JetBrains Mono` with embedded increment/decrement hit zones of at least 44x44px.

### Badges & Status Chips
- Height: 26px to 30px, pill shape (`9999px`), bold uppercase styling (`label-caps`).
- **Verified / In-Stock:** Background `#D1FAE5`, text `#065F46`.
- **Batch Expiry Alert:** Background `#FEE2E2`, text `#991B1B`.
- **Disambiguation / Query:** Background `#FEF3C7`, text `#92400E`.
- **Medical Schedule H / RX:** Background `#CCFBF1`, text `#0F766E`.

### Cards & Cart Line Items
- Built with a `16px` corner radius, `#FFFFFF` fill, and `1px solid #E2E8F0`. 
- Kirana cart line items highlight unit weight and quick total.
- Medical cards surface batch number and expiry date in `data-mono-sm` adjacent to medicine salt/brand names.
- Electrical cards expose voltage/wattage specifications and warranty status indicators in `data-mono-sm`.

### Checkboxes & Selection Controls
- Sized at 22x22px with `6px` radius inside a minimum 44x44px touch target. Checked state filled with `#312E81` displaying a crisp white checkmark.
- Radio buttons feature standard circular construction with `#312E81` active inner dot.

### Voice Transcription Toast & Ledger Bar
- Floats at the bottom or top of the viewport. Features a subtle animated waveform visualizer in `#10B981`, live speech-to-text text in `Plus Jakarta Sans`, and auto-detected pricing/quantity token chips rendered in `JetBrains Mono`.