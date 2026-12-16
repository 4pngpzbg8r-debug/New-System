# PLAYPAUSE Unified Design System & Multi-Platform Theme Specification

> **Extracted directly from the live PLAYPAUSE codebase** (`index.html`, `src/index.css`, `src/App.tsx`, `src/components/Navbar.tsx`, `src/components/Footer.tsx`, `src/components/PublicPages.tsx`, `src/components/ParentPortal.tsx`, `src/components/StaffPortal.tsx`, `src/components/BookingModals.tsx`, `src/components/AiAssistantDrawer.tsx`, `src/components/PortalIcons3D.tsx`, and `src/context/PlatformContext.tsx`).
>
> Designed for direct drop-in adoption across:
>
> 1. **PLAYPAUSE Operative SYSTEM** (`preview--playpause-system.lovable.app`)
> 2. **PLAYPAUSE Financial Dashboard** (`playpause-financial-dashboard-final.vercel.app`)
> 3. Any future PLAYPAUSE internal, customer, or mobile-web platform.

---

## 1. Design Philosophy & Visual Identity

PLAYPAUSE uses a **dual-polarity, tactile claymorphic design language** tailored for family hospitality and high-clarity operations:

| Dimension                   | Light Theme ("Warm Linen")                                                                     | Dark Theme ("Obsidian Night")                                                        |
| --------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **Visual Personality**      | Warm cream & parchment surfaces inspired by sunlit cafés (never sterile `#FFFFFF` backgrounds) | Deep obsidian charcoal (`#111318`) with slate-charcoal elevated surfaces (`#20232B`) |
| **Primary Brand Accent**    | **PLAY Blue** `#145BFF` (Hover `#0F48D6`)                                                      | **PLAY Blue** `#145BFF` / Link Highlight `#60A5FA`                                   |
| **Secondary Brand Accent**  | **PAUSE Orange** `#FF8A32` (Hover `#EA7620`)                                                   | **PAUSE Orange** `#FF8A32` (Hover `#EA7620`)                                         |
| **Operative System Accent** | Indigo `#4F46E5` / Violet `#8B5CF6` + Mint `#10B981`                                           | Indigo `indigo-400` + Emerald `emerald-400`                                          |
| **Depth Model**             | Soft warm brown drop-shadows + crisp white top inner highlight (`.clay-card`)                  | Deep black ambient shadow + subtle `6%` white inner rim light                        |
| **Portal Gateways**         | Soft tinted linear gradient cards with `#DFD2BE` border                                        | **Frameless transparent** on dark canvas (`.dark .portal-gateway-card`)              |
| **Bilingual Typography**    | `Plus Jakarta Sans` + `DM Sans` (LTR EN) / `Cairo` (RTL AR) + `JetBrains Mono`                 | Identical stack with high-contrast `slate-100`/`white` foreground                    |

---

## 2. Complete Color Palette & Tokens

### 2.1 Surface & Canvas Ramp (Light vs. Dark)

| Semantic Role                                | Light Hex | Dark Hex                                             | Usage Across Systems                                                    |
| -------------------------------------------- | --------- | ---------------------------------------------------- | ----------------------------------------------------------------------- |
| **Page Canvas (Level 0)**                    | `#F5EFE6` | `#111318`                                            | `<body>`, `<App>` root wrapper, quote cards in light mode               |
| **Hero Top Gradient Start**                  | `#EDE3D2` | `#161B26`                                            | Homepage Hero top stop (`from-[#EDE3D2] via-[#F5EFE6] to-[#F5EFE6]`)    |
| **Footer / Recessed Band (Level 0.5)**       | `#EFE6D8` | `#14171F`                                            | Footer surface, tab bars, login left-column, Kids Zone cards            |
| **Hover / Interactive Subtle Fill**          | `#EFE5D6` | `slate-800` (`#1E293B`)                              | Navbar pill hover, button subtle hover                                  |
| **Media Well / Infographic Frame**           | `#F6EFE2` | `#191D26`                                            | Café menu item image container, portal login sidebar (`#191D26` dark)   |
| **Footer Hairline Border**                   | `#E0D4C0` | `slate-800` (`#1E293B`)                              | Footer copyright divider                                                |
| **Elevated Card / Navbar / Modal (Level 1)** | `#FBF8F2` | `#20232B` (Cards/Modals) / `#111318` (Sticky Header) | All primary `.clay-card` panels, KPI tiles, tables, drawers             |
| **Drawer / Modal Container Alt**             | `#FBF8F2` | `#171A22`                                            | Mobile drawer, Booking modals, AI drawer, inner form subcards           |
| **Input / Brightest Inset Card (Level 2)**   | `#FFFDF9` | `#171A22` or `#20232B`                               | Form inputs, selects, textareas, active tab pills, OS Sync Bridge panel |
| **Primary Card Border**                      | `#E5DAC7` | `slate-800` (`#1E293B`)                              | Card borders, header/footer borders, table header dividers              |
| **Interactive Control / Input Border**       | `#DFD2BE` | `slate-700` (`#334155`)                              | Buttons, search bar, portal gateway cards, outline controls             |
| **Inner Row Divider**                        | `#EFE6D8` | `slate-800` (`#1E293B`)                              | Table row `divide-y`, HR task card borders                              |

### 2.2 Text & Foreground Hierarchy

| Role                            | Light Value                         | Dark Value                            | Notes                                      |
| ------------------------------- | ----------------------------------- | ------------------------------------- | ------------------------------------------ |
| **Primary Heading / Ink**       | `#111318` / `slate-900` (`#0F172A`) | `#FFFFFF` / `slate-100` (`#F1F5F9`)   | Always crisp high contrast                 |
| **Body Copy**                   | `slate-700` (`#334155`)             | `slate-300` (`#CBD5E1`) / `slate-200` | Secondary paragraphs & table cells         |
| **Secondary / Helper Text**     | `slate-600` (`#475569`)             | `slate-400` (`#94A3B8`)               | Descriptions & subtitles                   |
| **Muted Labels / Placeholders** | `slate-500` / `slate-400`           | `slate-400` / `slate-500`             | KPI labels, timestamps, input placeholders |

### 2.3 Brand, Portal & Accent Colors

| Token                                | Hex / Class              | Hover / Active                 | Usage                                                                        |
| ------------------------------------ | ------------------------ | ------------------------------ | ---------------------------------------------------------------------------- |
| **Brand Primary (`PLAY Blue`)**      | `#145BFF`                | `#0F48D6`                      | Primary CTAs, Admin portal accent, active sidebar item, booking refs, prices |
| **Brand Primary Dark-Mode Link**     | `#60A5FA`                | `blue-400`                     | Active nav links & chevron icons in dark mode                                |
| **Brand Secondary (`PAUSE Orange`)** | `#FF8A32`                | `#EA7620`                      | Café CTAs, AI Ask button, Parents portal accent, Sun icons, Offer tags       |
| **Operative Accent (Indigo/Violet)** | `#4F46E5` / `indigo-600` | `indigo-400` (dark)            | Operative SYSTEM gateway, 3D OS icon core, module icons                      |
| **High-Contrast Spotlight Card**     | `#111318` (Light & Dark) | `bg-white/10` -> `bg-white/20` | Membership card, Contact Home card, Financial Dashboard banner               |

### 2.4 Semantic & Status Colors

| State                                          | Text (Light / Dark)                                        | Background Tint                                                                                               | Border                             | Solid Button     |
| ---------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ---------------- |
| **Success / Synced / Free / Available**        | `emerald-700` / `emerald-400` (`emerald-300` in pill)      | `emerald-50`, `emerald-100`, `emerald-500/10`, `emerald-500/15`, `dark:emerald-950/40`, `dark:emerald-950/60` | `emerald-200` / `dark:emerald-800` | `bg-emerald-600` |
| **Warning / Queued / Age Policy / VAT Notice** | `amber-900` / `amber-700` / `dark:amber-200` (`amber-300`) | `amber-50/80`, `amber-50/90`, `amber-500/10`, `amber-500/15`, `dark:amber-950/30`                             | `amber-200` / `dark:amber-800/50`  | `bg-amber-500`   |
| **Danger / Error / Failed / Out / Cancel**     | `red-600` (`red-700`) / `dark:red-400` (`red-300`)         | `red-50`, `red-500/10`, `red-500/15`, `dark:red-950/40`                                                       | `red-200` / `dark:red-800/60`      | `bg-red-600`     |

### 2.5 Social Brand Badges

- **WhatsApp**: `bg-emerald-600 text-white`
- **Facebook**: `bg-[#1877F2] text-white`
- **Instagram**: `bg-gradient-to-r from-[#833AB4] via-[#FD1D1D] to-[#F77737] text-white`

### 2.6 Floor Plan Zone Badges (Kids Area)

| Zone #                             | Tailwind Color   |
| ---------------------------------- | ---------------- |
| Zone 1 (Activity Tables)           | `bg-amber-500`   |
| Zone 2 (Pretend Play Village)      | `bg-emerald-600` |
| Zone 3 (Smart Check-In Gate)       | `bg-sky-500`     |
| Zone 4 (Trampoline Arena)          | `bg-orange-500`  |
| Zone 5 (Multi-Level Climbing Maze) | `bg-rose-500`    |
| Zone 6 (Ball Pit & Double Slides)  | `bg-[#145BFF]`   |

---

## 3. Gradients, Glassmorphism & Overlays

| Element                           | Light Theme                                                                                                                                                                                                                            | Dark Theme                                                                            |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| **Hero Section Backdrop**         | `bg-gradient-to-b from-[#EDE3D2] via-[#F5EFE6] to-[#F5EFE6]`                                                                                                                                                                           | `dark:from-[#161B26] dark:via-[#111318] dark:to-[#111318]`                            |
| **Admin Gateway Card**            | `bg-gradient-to-br from-[#E2ECFA] via-[#F6F1E9] to-[#FFFDF9] border border-[#DFD2BE] ring-1 ring-inset ring-white/70`                                                                                                                  | **Frameless:** `dark:ring-0 dark:border-transparent dark:bg-none dark:bg-transparent` |
| **Operative SYSTEM Gateway Card** | `bg-gradient-to-br from-[#EAE6FA] via-[#F6F1E9] to-[#FFFDF9] border border-[#DFD2BE] ring-1 ring-inset ring-white/70`                                                                                                                  | **Frameless:** `dark:ring-0 dark:border-transparent dark:bg-none dark:bg-transparent` |
| **Parents Gateway Card**          | `bg-gradient-to-br from-[#FBE7D4] via-[#F8F1E7] to-[#FFFDF9] border border-[#DFD2BE] ring-1 ring-inset ring-white/70`                                                                                                                  | **Frameless:** `dark:ring-0 dark:border-transparent dark:bg-none dark:bg-transparent` |
| **3D Icon Ambient Halos**         | Blue: `from-[#145BFF]/25 via-[#60A5FA]/15 to-[#FF8A32]/20`<br>OS: `from-indigo-500/25 via-purple-500/15 to-emerald-400/20`<br>Parents: `from-[#FF8A32]/25 via-amber-400/20 to-[#145BFF]/15`                                            | Same gradients with `blur-xl opacity-80 group-hover:opacity-100`                      |
| **Sticky Glass Navbar**           | `bg-[#FBF8F2]/90 backdrop-blur-md border-b border-[#E5DAC7]`                                                                                                                                                                           | `dark:bg-[#111318]/92 backdrop-blur-md dark:border-slate-800/80`                      |
| **Gallery & Video Scrims**        | Video bottom: `bg-gradient-to-t from-black/80 via-black/35 to-transparent`<br>Gallery home: `bg-gradient-to-t from-black/75 via-black/20 to-transparent`<br>Gallery grid: `bg-gradient-to-t from-black/80 via-black/20 to-transparent` | Same dark gradient overlays                                                           |
| **Modal / Drawer Backdrops**      | AI Drawer: `bg-black/40 backdrop-blur-xs`<br>Policy Modal: `bg-black/50`<br>Booking Modal: `bg-black/55 backdrop-blur-xs`<br>QR Modal: `bg-black/60 backdrop-blur-xs`<br>Lightbox / Floor Zoom: `bg-black/85`                          | Same scrims                                                                           |

---

## 4. Typography & Bilingual RTL/LTR Rules

### 4.1 Font Families

Loaded from Google Fonts (`display=swap`):

- **Display (LTR)**: `'Plus Jakarta Sans'` (weights `500, 600, 700, 800`)
- **UI Sans (LTR)**: `'DM Sans'` (weights `400..700`, normal & italic)
- **Arabic Display & Body (RTL)**: `'Cairo'` (weights `400, 500, 600, 700, 800`)
- **Monospace / Codes / Financial Numbers**: `'JetBrains Mono'` (weights `400, 500, 600`)

### 4.2 CSS Rules & Utilities

- **Default Direction**: `<html lang="ar" dir="rtl">` (toggled dynamically via `PlatformContext`; persisted in `localStorage` keys `pp_lang_v2` and `pp_theme`).
- **Font Selection**:
  - Default `html`: `font-family: var(--font-sans)` (`'DM Sans', 'Cairo', system-ui, sans-serif`)
  - `html[dir="rtl"]`: `font-family: 'Cairo', 'DM Sans', system-ui, sans-serif`
  - `h1, h2, h3, h4, .font-display`: `'Plus Jakarta Sans', 'Cairo', system-ui, sans-serif` (switches to `'Cairo', 'Plus Jakarta Sans', system-ui, sans-serif` in `html[dir="rtl"]`).
- **Numeric Precision**: Apply `.tabular-nums` (`font-variant-numeric: tabular-nums`) on all prices, currencies (`EGP`), KPI totals, dates, times, and ledger amounts.
- **Brand Wordmark Rule**: Always render `PLAY` (`#145BFF`) + `PAUSE` (`#FF8A32`) in `dir="ltr"` with `font-display font-extrabold tracking-tight`, even inside Arabic RTL sentences.
- **Selection Highlight**: `selection:bg-[#145BFF]/20 selection:text-[#145BFF]`.

### 4.3 Type Scale Convention

| Element                         | Classes                                                                             |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| Hero Headline (`h1`)            | `font-display text-2xl sm:text-3xl lg:text-4xl font-bold leading-snug text-balance` |
| Page Title (`h1`)               | `font-display text-3xl sm:text-4xl font-bold`                                       |
| Section Heading (`h2`)          | `font-display text-2xl sm:text-3xl font-bold`                                       |
| Card Title (`h3`)               | `font-display text-lg sm:text-xl font-bold` or `text-base font-bold`                |
| KPI Figure                      | `font-display text-2xl font-extrabold tabular-nums`                                 |
| Eyebrow / Portal Label          | `text-xs font-bold tracking-wider uppercase` (with `#145BFF` or `#FF8A32`)          |
| Monospace IDs / Refs / Vouchers | `font-mono font-bold text-xs`                                                       |

---

## 5. Elevation, Claymorphism, Radii & Motion

### 5.1 Custom Shadow Classes (from `src/index.css`)

- **`.clay-card`**:
  - Light: `0 12px 30px -10px rgba(38, 28, 12, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.85)`
  - Dark: `0 16px 36px -12px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.06)`
- **`.clay-search`**:
  - Light: `0 14px 36px -12px rgba(20, 91, 255, 0.16), 0 2px 6px rgba(17, 19, 24, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.9)`
  - Dark: `0 18px 40px -12px rgba(0, 0, 0, 0.6), inset 0 1px 0 rgba(255, 255, 255, 0.08)`
- **`.portal-gateway-card`**:
  - Light: `0 14px 30px -14px rgba(38, 28, 12, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.85)`
  - Dark: `background-image: none !important; background-color: transparent !important; border-color: transparent !important; box-shadow: none !important;`

### 5.2 Border Radii Hierarchy

- **Macro Containers / Modals / Hero Cards / Gateways**: `rounded-3xl` (`24px`)
- **Standard Cards / Inputs Containers / Primary CTAs**: `rounded-2xl` (`16px`)
- **Form Fields / Small Buttons / Nav Controls / Modals Inner**: `rounded-xl` (`12px`)
- **Segmented Tabs / Status Pills / Small Icon Buttons**: `rounded-lg` (`8px`) or `rounded-md` (`6px`)
- **Numbered Zone Badges**: `rounded-full`

### 5.3 Layout Widths & Controls

- **Primary Wide Container**: `max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8` (Navbar, Homepage, Staff Portal)
- **Portal / Content Container**: `max-w-[1280px]` or `max-w-[1200px]` or `max-w-[1160px]`
- **Auth / Form Narrow Container**: `max-w-[1000px]` or `max-w-[920px]`
- **Standard Input Heights**: `h-11` (Auth/AI), `h-10` (Public Forms/Modals/Settings), `h-9` (Compact Admin/CMS), `h-8` (Inline Table Editors)

### 5.4 Animations & Transitions

- **Page / Modal Enter (`.animate-page-enter`)**: `pageEnter 0.35s cubic-bezier(0.22, 1, 0.36, 1) forwards` (`translateY(10px)` + `opacity: 0` -> `0`, `1`)
- **3D Icon Idle Float (`.animate-float-slow`)**: `floatSlow 4.5s ease-in-out infinite` (`0px / 0deg` <-> `-4px / 1.5deg`)
- **Scroll Section Reveal (`.reveal-section` & React `<RevealSection>`)**: `opacity-0 translate-y-5` -> `opacity-100 translate-y-0` over `duration-700 ease-out`
- **Card Hover Micro-interaction**: `transition-all duration-300 hover:-translate-y-1` (gateways use `hover:-translate-y-1.5`)
- **Button Press Tactile Feedback**: `transition-transform active:scale-95`
- **Accessibility**: `@media (prefers-reduced-motion: reduce)` collapses all animation/transition durations to `0.01ms !important` and forces `.reveal-section` visible.

---

## 6. Sub-System Style Breakdown & 3D SVG Icon Palettes

### 6.1 Public Website (`PublicPages.tsx`, `Navbar.tsx`, `Footer.tsx`)

- **Header (`Navbar.tsx`)**: Sticky `h-16`, `bg-[#FBF8F2]/90 dark:bg-[#111318]/92 backdrop-blur-md`, border `#E5DAC7` / `dark:slate-800/80`. Active links use `text-[#145BFF] dark:text-[#60A5FA] border-b-2 border-[#145BFF]`.
- **Footer (`Footer.tsx`)**: `bg-[#EFE6D8] dark:bg-[#14171F]`, border `#E5DAC7` / `dark:slate-800`, logo inside `bg-[#FBF8F2] border border-[#E5DAC7]` pill.
- **Offer Cards (Kids Area)**: Weekday Offer uses `border-2 border-[#145BFF]/30`; Sunday/Tuesday Offer uses `border-2 border-[#FF8A32]/40`; Free hour tile uses `bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800`.

### 6.2 Parents Portal & Booking Modals (`ParentPortal.tsx`, `BookingModals.tsx`)

- **Auth Card**: 12-column split card (`5 cols` `#EFE6D8`/`dark:#191D26` brand panel + `7 cols` `#FBF8F2`/`dark:#20232B` form panel).
- **Segmented Tabs**: Track `bg-[#EFE6D8] dark:bg-[#20232B] border-[#E5DAC7] dark:border-slate-800 rounded-2xl p-1.5`; Active tab `bg-[#FFFDF9] dark:bg-slate-800 text-[#145BFF] shadow-xs`.
- **Membership Card**: Dark charcoal `bg-[#111318] text-white clay-card`, Loyalty Points in `text-[#FF8A32]`, Sibling Discount in `text-[#145BFF]`.
- **Digital QR Ticket**: White QR box `bg-[#FFFDF9]` or `bg-white border border-[#E5DAC7]` with `#111318` QR foreground so scanners work reliably even in Dark Mode.

### 6.3 Administration / Staff Portal (`StaffPortal.tsx`)

- **Workspace Layout**: `grid-cols-1 lg:grid-cols-12 gap-6` (`3 cols` sticky-feel sidebar card + `9 cols` main workspace).
- **Sidebar Active Item**: `bg-[#145BFF] text-white shadow-sm`; Inactive: `text-slate-700 dark:text-slate-300 hover:bg-[#EFE6D8] dark:hover:bg-slate-800`.
- **KPI Strip**: 6-card grid (`grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5`) on `#FBF8F2` / `dark:#20232B`.
- **External Financial Banner**: High-contrast `#111318` card with `#FF8A32` primary action button (`#EA7620` hover) and `bg-white/10` secondary button.
- **Owner-Only Security Card**: `border-2 border-[#145BFF]/25 clay-card` with `KeyRound` eyebrow in `#145BFF`.

### 6.4 Operative SYSTEM & Sync Bridge (`StaffPortal.tsx` & `OperatingSystemGatewayView`)

- **Primary OS Identity**: Indigo `#4F46E5` + Brand Blue `#145BFF` + Mint/Emerald `#10B981`.
- **9 Module Tiles**: Interactive cards `bg-[#FFFDF9] dark:bg-[#171A22] border-[#E5DAC7] dark:border-slate-700 hover:border-[#145BFF] hover:-translate-y-0.5` with `w-10 h-10 rounded-xl bg-[#145BFF]/10 text-[#145BFF]` icon badges.
- **Sync Status Badges**:
  - `synced`: `bg-emerald-500/15 text-emerald-600 dark:text-emerald-400`
  - `queued`: `bg-amber-500/15 text-amber-600 dark:text-amber-400`
  - `failed`: `bg-red-500/15 text-red-600 dark:text-red-400`

### 6.5 AI Assistant Drawer (`AiAssistantDrawer.tsx`)

- **Floating Button**: `fixed bottom-5 end-5 z-40 h-12 px-4 rounded-2xl bg-[#145BFF] hover:bg-[#0F48D6] text-white shadow-lg`.
- **User Bubble**: `bg-[#145BFF] text-white rounded-2xl`
- **Assistant Bubble**: `bg-[#FFFDF9] dark:bg-[#20232B] text-slate-800 dark:text-slate-100 border border-[#E5DAC7] dark:border-slate-700/60 rounded-2xl`
- **Suggested Action Chip**: `bg-[#FF8A32] hover:bg-[#EA7620] text-white rounded-lg`
- **Quick Prompt Chips**: `bg-[#F5EFE6] dark:bg-slate-800 hover:bg-[#145BFF]/10 hover:text-[#145BFF] rounded-lg`

### 6.6 3D SVG Icon Color Palettes (`PortalIcons3D.tsx`)

All three gateway icons render at `w-[104px] h-[104px] sm:w-[116px] sm:h-[116px]` inside a `group-hover:scale-105` container:

1. **`AdminPortalIcon3D` (Royal Blue Laptop + Orange Precision Gear)**
   - Glow: `drop-shadow(0 16px 24px rgba(20,91,255,0.32))`
   - Case/Lid Blues: `#1E3A8A`, `#145BFF`, `#0C2461`, `#93C5FD`, `#3B82F6`, `#1D4ED8`, `#60A5FA`, `#38BDF8`, `#0F3FB8`
   - Screen Glass: `#FFFFFF`, `#EFF6FF`, `#DBEAFE`
   - Metallic Deck/Slates: `#F8FAFC`, `#CBD5E1`, `#94A3B8`, `#64748B`, `#475569`
   - Active Indicator: `#6EE7B7` -> `#059669`
   - Floating Gear (`.animate-float-slow`): `#FED7AA`, `#FF8A32`, `#EA580C`, `#C2410C`, `#9A3412`, `#FFEDD5`, `#FFF7ED`

2. **`OsPortalIcon3D` (Indigo Server Rack + Emerald Live Pulse Ring)**
   - Glow: `drop-shadow(0 16px 24px rgba(79,70,229,0.34))`
   - Chassis & Blades: `#DDD6FE`, `#8B5CF6`, `#4F46E5`, `#4C1D95`, `#3B0764`, `#6D28D9`, `#6366F1`, `#4338CA`, `#1E1B4B`, `#3730A3`, `#C7D2FE`, `#A5B4FC`, `#EDE9FE`, `#F5F3FF`
   - Pulse Core & Telemetry: `#A7F3D0`, `#10B981`, `#047857`, `#064E3B`, `#059669`, `#ECFDF5`, `#34D399`, `#38BDF8`, `#FDE047`
   - Sync Ring (`.animate-float-slow`): `#99F6E4`, `#2DD4BF`, `#0D9488`, `#5EEAD4`

3. **`ParentsPortalIcon3D` (Warm Peach/Orange Card + Dad & Child + Floating Heart)**
   - Glow: `drop-shadow(0 16px 24px rgba(234,88,12,0.28))`
   - Card Base: `#FED7AA`, `#FF8A32`, `#EA580C`, `#C2410C`, `#9A3412`, `#FFF7ED`, `#FB923C`, `#FDBA74`
   - Warm Skin & Hair: `#FFE8D6`, `#F8C69F`, `#E5A272`, `#4A2E17`, `#6D3B1A`, `#3E2723`, `#1E293B`
   - Apparel & Crown: Dad `#60A5FA` / `#145BFF` / `#E0F2FE`; Kid `#FDE047` / `#FF8A32` / `#D97706` / `#FFFBEB` / `#B45309`
   - Floating 3D Heart (`.animate-float-slow`): `#FB7185`, `#E11D48`, `#BE123C`, `#9F1239`, `#FFE4E6`

---

## 7. Ready-to-Paste Starter Kits (For Lovable.ai & External Apps)

### 7.1 `index.html` Setup (Fonts + Base Surface + Bilingual Default)

```html
<!doctype html>
<html lang="ar" dir="rtl">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link
      href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800&family=DM+Sans:ital,opsz,wght@0,9..40,400..700;1,9..40,400..700&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap"
      rel="stylesheet"
    />
  </head>
  <body
    class="bg-[#F5EFE6] text-[#111318] dark:bg-[#111318] dark:text-slate-100 antialiased selection:bg-[#145BFF]/20 selection:text-[#145BFF]"
  >
    <div id="root"></div>
  </body>
</html>
```

### 7.2 Complete `index.css` (PLAYPAUSE Tokens + Claymorphism + shadcn/Lovable Variables)

Drop this into `src/index.css` in your **PLAYPAUSE Operative SYSTEM (Lovable)** and **Financial Dashboard** projects so both custom utility classes and standard shadcn/ui components (`Card`, `Button`, `Input`, `Dialog`, `Table`, `Badge`, `Tabs`) automatically adopt the exact Light Warm Linen & Dark Obsidian themes:

```css
@import "tailwindcss";
@custom-variant dark (&:where(.dark, .dark *));

@layer base {
  :root {
    /* Typography */
    --font-display: "Plus Jakarta Sans", "Cairo", system-ui, sans-serif;
    --font-sans: "DM Sans", "Cairo", system-ui, sans-serif;
    --font-mono: "JetBrains Mono", monospace;

    /* Raw PLAYPAUSE Palette Tokens (Light: Warm Linen) */
    --pp-bg-canvas: #f5efe6;
    --pp-bg-hero-top: #ede3d2;
    --pp-bg-subtle: #efe6d8;
    --pp-bg-hover: #efe5d6;
    --pp-bg-well: #f6efe2;
    --pp-bg-card: #fbf8f2;
    --pp-bg-input: #fffdf9;
    --pp-border-card: #e5dac7;
    --pp-border-control: #dfd2be;
    --pp-border-divider: #efe6d8;
    --pp-border-footer: #e0d4c0;
    --pp-ink: #111318;
    --pp-blue: #145bff;
    --pp-blue-hover: #0f48d6;
    --pp-orange: #ff8a32;
    --pp-orange-hover: #ea7620;
    --pp-indigo: #4f46e5;

    /* shadcn / Lovable Semantic Variables (HSL) — Light Theme */
    --background: 36 44% 93%; /* #F5EFE6 */
    --foreground: 223 17% 8%; /* #111318 */
    --card: 40 53% 97%; /* #FBF8F2 */
    --card-foreground: 223 17% 8%; /* #111318 */
    --popover: 40 53% 97%; /* #FBF8F2 */
    --popover-foreground: 223 17% 8%; /* #111318 */
    --primary: 222 100% 54%; /* #145BFF */
    --primary-foreground: 0 0% 100%; /* #FFFFFF */
    --secondary: 37 41% 89%; /* #EFE6D8 */
    --secondary-foreground: 222 47% 11%;
    --muted: 37 41% 89%; /* #EFE6D8 */
    --muted-foreground: 215 16% 47%; /* slate-500 */
    --accent: 26 100% 60%; /* #FF8A32 */
    --accent-foreground: 0 0% 100%;
    --destructive: 0 84% 60%;
    --destructive-foreground: 0 0% 100%;
    --border: 38 35% 84%; /* #E5DAC7 */
    --input: 37 33% 81%; /* #DFD2BE */
    --ring: 222 100% 54%; /* #145BFF */
    --radius: 1rem; /* 16px (rounded-2xl) */

    /* Charts & Financial Dashboard Series */
    --chart-1: 222 100% 54%; /* #145BFF PLAY Blue */
    --chart-2: 26 100% 60%; /* #FF8A32 PAUSE Orange */
    --chart-3: 160 84% 39%; /* #10B981 Emerald Income */
    --chart-4: 243 75% 59%; /* #4F46E5 Operative Indigo */
    --chart-5: 38 92% 50%; /* Amber */

    /* Sidebar Tokens */
    --sidebar-background: 40 53% 97%; /* #FBF8F2 */
    --sidebar-foreground: 223 17% 8%;
    --sidebar-primary: 222 100% 54%; /* #145BFF */
    --sidebar-primary-foreground: 0 0% 100%;
    --sidebar-accent: 37 41% 89%; /* #EFE6D8 */
    --sidebar-accent-foreground: 223 17% 8%;
    --sidebar-border: 38 35% 84%; /* #E5DAC7 */
    --sidebar-ring: 222 100% 54%;
  }

  .dark {
    /* Raw PLAYPAUSE Palette Tokens (Dark: Obsidian Night) */
    --pp-bg-canvas: #111318;
    --pp-bg-hero-top: #161b26;
    --pp-bg-subtle: #14171f;
    --pp-bg-hover: #1e293b;
    --pp-bg-well: #191d26;
    --pp-bg-card: #20232b;
    --pp-bg-input: #171a22;
    --pp-border-card: #1e293b; /* slate-800 */
    --pp-border-control: #334155; /* slate-700 */
    --pp-border-divider: #1e293b;
    --pp-border-footer: #1e293b;
    --pp-ink: #f1f5f9;

    /* shadcn / Lovable Semantic Variables (HSL) — Dark Theme */
    --background: 223 17% 8%; /* #111318 */
    --foreground: 210 40% 96%; /* slate-100 */
    --card: 224 14% 15%; /* #20232B */
    --card-foreground: 210 40% 96%;
    --popover: 224 14% 15%; /* #20232B */
    --popover-foreground: 210 40% 96%;
    --primary: 222 100% 54%; /* #145BFF */
    --primary-foreground: 0 0% 100%;
    --secondary: 223 19% 11%; /* #171A22 */
    --secondary-foreground: 210 40% 96%;
    --muted: 223 19% 11%; /* #171A22 */
    --muted-foreground: 215 20% 65%; /* slate-400 */
    --accent: 26 100% 60%; /* #FF8A32 */
    --accent-foreground: 0 0% 100%;
    --destructive: 0 63% 31%;
    --destructive-foreground: 210 40% 98%;
    --border: 217 33% 17%; /* slate-800 */
    --input: 215 25% 27%; /* slate-700 */
    --ring: 217 91% 60%; /* #60A5FA */

    /* Sidebar Tokens — Dark Theme */
    --sidebar-background: 224 14% 15%; /* #20232B */
    --sidebar-foreground: 210 40% 96%;
    --sidebar-primary: 222 100% 54%; /* #145BFF */
    --sidebar-primary-foreground: 0 0% 100%;
    --sidebar-accent: 217 33% 17%; /* slate-800 */
    --sidebar-accent-foreground: 210 40% 96%;
    --sidebar-border: 217 33% 17%;
    --sidebar-ring: 217 91% 60%;
  }

  html {
    font-family: var(--font-sans);
    scroll-behavior: smooth;
  }

  html[dir="rtl"] {
    font-family: "Cairo", "DM Sans", system-ui, sans-serif;
  }

  h1,
  h2,
  h3,
  h4,
  .font-display {
    font-family: var(--font-display);
  }

  html[dir="rtl"] h1,
  html[dir="rtl"] h2,
  html[dir="rtl"] h3,
  html[dir="rtl"] h4,
  html[dir="rtl"] .font-display {
    font-family: "Cairo", "Plus Jakarta Sans", system-ui, sans-serif;
  }
}

/* Tactile Claymorphism & Portal Surface Utilities */
.tabular-nums {
  font-variant-numeric: tabular-nums;
}

.clay-card {
  box-shadow:
    0 12px 30px -10px rgba(38, 28, 12, 0.08),
    inset 0 1px 0 rgba(255, 255, 255, 0.85);
}

.dark .clay-card {
  box-shadow:
    0 16px 36px -12px rgba(0, 0, 0, 0.55),
    inset 0 1px 0 rgba(255, 255, 255, 0.06);
}

.portal-gateway-card {
  box-shadow:
    0 14px 30px -14px rgba(38, 28, 12, 0.14),
    inset 0 1px 0 rgba(255, 255, 255, 0.85);
}

.dark .portal-gateway-card {
  background-image: none !important;
  background-color: transparent !important;
  border-color: transparent !important;
  box-shadow: none !important;
}

.clay-search {
  box-shadow:
    0 14px 36px -12px rgba(20, 91, 255, 0.16),
    0 2px 6px rgba(17, 19, 24, 0.05),
    inset 0 1px 0 rgba(255, 255, 255, 0.9);
}

.dark .clay-search {
  box-shadow:
    0 18px 40px -12px rgba(0, 0, 0, 0.6),
    inset 0 1px 0 rgba(255, 255, 255, 0.08);
}

@keyframes pageEnter {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes floatSlow {
  0%,
  100% {
    transform: translateY(0px) rotate(0deg);
  }
  50% {
    transform: translateY(-4px) rotate(1.5deg);
  }
}

.animate-page-enter {
  animation: pageEnter 0.35s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

.animate-float-slow {
  animation: floatSlow 4.5s ease-in-out infinite;
}

.reveal-section {
  opacity: 0;
  transform: translateY(16px);
  transition:
    opacity 0.55s cubic-bezier(0.22, 1, 0.36, 1),
    transform 0.55s cubic-bezier(0.22, 1, 0.36, 1);
}

.reveal-section.is-visible {
  opacity: 1;
  transform: translateY(0);
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
  .reveal-section {
    opacity: 1 !important;
    transform: none !important;
  }
}
```

### 7.3 Dark Mode Toggle Script (Framework-Agnostic TypeScript)

```ts
export type ThemeMode = "light" | "dark";

export function applyPlayPauseTheme(theme: ThemeMode) {
  const root = document.documentElement;
  if (theme === "dark") {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }
  localStorage.setItem("pp_theme", theme);
}

export function applyPlayPauseLang(lang: "ar" | "en") {
  const root = document.documentElement;
  root.lang = lang;
  root.dir = lang === "ar" ? "rtl" : "ltr";
  localStorage.setItem("pp_lang_v2", lang);
}
```

---

## 8. Machine-Readable Design Tokens (`tokens.json`)

```json
{
  "brand": {
    "name": "PLAYPAUSE",
    "wordmark": { "play": "#145BFF", "pause": "#FF8A32" },
    "primary": { "default": "#145BFF", "hover": "#0F48D6", "darkLink": "#60A5FA" },
    "secondary": { "default": "#FF8A32", "hover": "#EA7620" },
    "operative": { "indigo": "#4F46E5", "violet": "#8B5CF6", "mint": "#10B981", "teal": "#2DD4BF" }
  },
  "themes": {
    "light": {
      "name": "Warm Linen",
      "canvas": "#F5EFE6",
      "heroTop": "#EDE3D2",
      "subtleSurface": "#EFE6D8",
      "hoverSurface": "#EFE5D6",
      "mediaWell": "#F6EFE2",
      "elevatedCard": "#FBF8F2",
      "inputSurface": "#FFFDF9",
      "headerSurface": "rgba(251, 248, 242, 0.90)",
      "footerSurface": "#EFE6D8",
      "spotlightCard": "#111318",
      "borderCard": "#E5DAC7",
      "borderControl": "#DFD2BE",
      "borderDivider": "#EFE6D8",
      "borderFooter": "#E0D4C0",
      "textPrimary": "#111318",
      "textSecondary": "#334155",
      "textMuted": "#64748B",
      "gateways": {
        "admin": "linear-gradient(135deg, #E2ECFA 0%, #F6F1E9 50%, #FFFDF9 100%)",
        "os": "linear-gradient(135deg, #EAE6FA 0%, #F6F1E9 50%, #FFFDF9 100%)",
        "parents": "linear-gradient(135deg, #FBE7D4 0%, #F8F1E7 50%, #FFFDF9 100%)"
      },
      "shadows": {
        "clayCard": "0 12px 30px -10px rgba(38, 28, 12, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.85)",
        "claySearch": "0 14px 36px -12px rgba(20, 91, 255, 0.16), 0 2px 6px rgba(17, 19, 24, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.9)",
        "portalGateway": "0 14px 30px -14px rgba(38, 28, 12, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.85)"
      }
    },
    "dark": {
      "name": "Obsidian Night",
      "canvas": "#111318",
      "heroTop": "#161B26",
      "subtleSurface": "#14171F",
      "hoverSurface": "#1E293B",
      "mediaWell": "#191D26",
      "elevatedCard": "#20232B",
      "inputSurface": "#171A22",
      "headerSurface": "rgba(17, 19, 24, 0.92)",
      "footerSurface": "#14171F",
      "spotlightCard": "#111318",
      "borderCard": "#1E293B",
      "borderControl": "#334155",
      "borderDivider": "#1E293B",
      "borderFooter": "#1E293B",
      "textPrimary": "#F1F5F9",
      "textSecondary": "#CBD5E1",
      "textMuted": "#94A3B8",
      "gateways": {
        "admin": "transparent (frameless)",
        "os": "transparent (frameless)",
        "parents": "transparent (frameless)"
      },
      "shadows": {
        "clayCard": "0 16px 36px -12px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.06)",
        "claySearch": "0 18px 40px -12px rgba(0, 0, 0, 0.6), inset 0 1px 0 rgba(255, 255, 255, 0.08)",
        "portalGateway": "none (frameless)"
      }
    }
  },
  "typography": {
    "fontDisplay": "'Plus Jakarta Sans', 'Cairo', system-ui, sans-serif",
    "fontSans": "'DM Sans', 'Cairo', system-ui, sans-serif",
    "fontArabic": "'Cairo', 'DM Sans', system-ui, sans-serif",
    "fontMono": "'JetBrains Mono', monospace",
    "numericVariant": "tabular-nums"
  },
  "radii": {
    "macroCard": "1.5rem",
    "standardCard": "1rem",
    "control": "0.75rem",
    "pill": "0.5rem"
  },
  "social": {
    "whatsapp": "#059669",
    "facebook": "#1877F2",
    "instagram": "linear-gradient(90deg, #833AB4 0%, #FD1D1D 50%, #F77737 100%)"
  },
  "motion": {
    "pageEnter": "0.35s cubic-bezier(0.22, 1, 0.36, 1)",
    "floatSlow": "4.5s ease-in-out infinite",
    "revealSection": "0.55s cubic-bezier(0.22, 1, 0.36, 1)"
  }
}
```
