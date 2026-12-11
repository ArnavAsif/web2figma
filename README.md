# Web2Figma

**Web2Figma** is a local-first, privacy-respecting Chrome Extension + Figma Plugin monorepo that captures accessible websites in Google Chrome, converts their DOM structure, computed CSS, typography, layouts, images, and SVGs into a versioned **Web2Figma Design JSON** schema, and imports them into Figma as **editable layers, frames, Auto Layout structures, editable text, vectors, and images**.

All processing runs **100% locally** inside Chrome and Figma. No backend server, no paid API, no analytics, and no Chrome Web Store developer account are required.

---

## Architecture

```text
web2figma/
├── apps/
│   ├── chrome-extension/     # Manifest V3 Chrome Extension (React + TS + Vite)
│   └── figma-plugin/         # Official Figma Plugin API importer (TS + React + Vite)
├── packages/
│   ├── shared-schema/        # Versioned Web2Figma Design JSON schema, validator & sanitizer
│   ├── asset-manager/        # Asset registry, CORS-safe fetch, MIME detection, ZIP export/import
│   └── converter/            # DOM & Computed CSS -> Figma layout, paint, typography converter
├── tests/                    # Automated Vitest suite (schema, converter, assets, E2E archetypes)
└── docs/
    ├── INSTALLATION.md       # Step-by-step local Chrome & Figma setup
    ├── DEVELOPMENT.md        # Architecture, scripts, schema details & extension guide
    └── TROUBLESHOOTING.md    # Common issues, CORS, fonts, and Figma import fixes
```

---

## Key Features

### Chrome Extension (Manifest V3)
- **Four Capture Modes**:
  - **Full Page Capture**: Explicit state machine with bounded lazy-load scroll sweep, infinite-scroll loop protection, sticky/fixed header coordinate alignment, and guaranteed scroll restoration.
  - **Selected Section Capture**: Shadow-DOM-isolated visual picker overlay with hover highlight, element badge, `Parent ↑` / `Child ↓` hierarchy stepping, click-to-capture, and `Esc` cancel (automatically removed before DOM capture).
  - **Multi-Section Capture**: Pin multiple sections across a page with numbered overlays (preventing duplicate/nested overlaps) and merge them cleanly into one organized vertical design document.
  - **Visible Viewport Capture**: Captures only elements intersecting the currently visible viewport.
- **Interactive State & Stability Controls**:
  - **Pause Animations** (reversible CSS injection freezing animations/transitions during capture) & **Wait for Images & Fonts** (`document.fonts.ready` + pending image decode).
  - **Capture State Selector**: Current State, Hover State, Open Dropdown, Open Nav Menu, Open Modal, Expanded Accordion, or Selected Tab (with optional 3-second prep countdown — never executes untrusted scripts).
  - **Shadow DOM & Video Posters**: Traverses open Shadow DOM Web Components and extracts `<video poster="...">` or untainted video frames.
- **Responsive Viewport Options**:
  - **Current Tab** (captures the live tab at its exact current width)
  - **Simulated Viewport Window** (`Desktop 1440px`, `Laptop 1280px`, `Tablet 768px`, `Mobile 390px`, or `Custom 320–2560px`) — opens a temporary sized Chrome window so CSS responsive media queries genuinely re-evaluate before capture.
- **Visual Fidelity Validation & Capture Preview**:
  - Thumbnail preview, page dimensions, element/text/image/SVG/unsupported/missing-asset counters.
  - **Capture Quality Report**: Honest fidelity score (0–100, never falsely claiming 100% when mismatches exist), editable vs hybrid-partial node counts, Auto Layout vs coordinate fallback counts, unsupported CSS breakdown, and approximate viewport pixel similarity comparison against the real browser screenshot.
  - **Download ZIP** (`design.json`, `metadata.json`, and `assets/`), **Download JSON**, or **Copy Design JSON** (to paste inside the Figma Plugin).
- **Privacy & Minimum Permissions**:
  - Uses only `activeTab`, `scripting`, `storage`, and `downloads`.
  - Optional `<all_urls>` host permission can be toggled in Settings solely to embed cross-origin CDN images blocked by page CORS.
  - Blocks Chrome internal pages (`chrome://`, `chrome-extension://`, Chrome Web Store).

### Figma Plugin (Official Figma Plugin API)
- **100% Local**: `networkAccess.allowedDomains: ["none"]`.
- **Import Modes**: Upload `.zip`, upload `.json`, or paste Design JSON directly into the plugin's **Paste Design JSON** tab (backwards compatible with v1.0.0 and v1.1.0 exports).
- **Editable Layer Generation**:
  - Frames, nested Frames, editable Text nodes (including **Rich Text Inline Runs** via `setRangeFontName`, `setRangeFontSize`, `setRangeFills`, `setRangeTextDecoration`, `setRangeLetterSpacing`, and `setRangeHyperlink`), Images (`figma.createImage`), inline SVGs (`figma.createNodeFromSvg`), Rectangles, Ellipses (`figma.createEllipse`), Lines, and Groups.
  - Full visual fidelity: multi-layer stacked backgrounds (solid + multiple gradients + multiple images in accurate paint order), `backdrop-filter: blur()` → Figma `BACKGROUND_BLUR`, `mix-blend-mode` → `blendMode`, `text-shadow` → text `DROP_SHADOW`, 2D CSS rotation decomposition, and CSS `z-index` visual stacking order sorting.
  - Flexbox -> Figma Auto Layout (`HORIZONTAL` / `VERTICAL`, `itemSpacing`, `padding`, `primaryAxisAlignItems`, `counterAxisAlignItems`, `layoutWrap`, and `layoutPositioning: 'ABSOLUTE'` for absolute children).
  - 2D CSS Grids preserved accurately with exact coordinates + `gridInfo` metadata.
  - Repeated sibling card/item semantic numbering (`Product Card 01`, `Product Card 02`, ...).
  - Font loading via `figma.loadFontAsync()` with safe fallback chain (`Requested -> CSS Fallbacks -> Inter -> Roboto`) and transparent fallback reporting.
  - Side-by-side canvas placement when importing multiple viewports (Desktop, Tablet, Mobile) onto the same page.
  - Security validation on import: strict JSON schema check, prototype-pollution stripping, SVG script/event-handler sanitization, and ZIP path-traversal (Zip Slip) & zip-bomb protection.

---

## Requirements

- **Node.js**: v18.18+ or v20+ (verified on Node v26.14.0)
- **npm**: v9+ (included with Node.js)
- **Google Chrome** (or Chromium-based browser with Developer Mode extensions)
- **Figma Desktop App** (required by Figma to import local development plugins via manifest; free Figma Starter plan works for local plugin development)

---

## Quick Start (Local Build & Run)

### 1. Install Dependencies
```bash
npm install
```
> **Windows PowerShell note**: If PowerShell blocks `npm.ps1` due to execution policy, use `npm.cmd install`, `npm.cmd run build`, and `npm.cmd test`.

### 2. Build Everything
```bash
npm run build
```
Individual build targets:
- `npm run build:packages` — builds `shared-schema`, `asset-manager`, `converter`
- `npm run build:extension` — builds the Chrome Extension into `apps/chrome-extension/dist/`
- `npm run build:plugin` — builds the Figma Plugin into `apps/figma-plugin/dist/`

### 3. Run Automated Tests, Typecheck & Lint
```bash
npm test
npm run typecheck
npm run lint
```

### 4. Load the Chrome Extension Locally (No Chrome Web Store Fee)
1. Open Chrome and go to `chrome://extensions/`.
2. Turn on **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked**.
4. Select the folder: `apps/chrome-extension/dist`
5. Pin **Web2Figma** to your Chrome toolbar.

### 5. Load the Figma Plugin Locally
1. Open the **Figma Desktop App** and open any design file.
2. From the top menu go to **Plugins → Development → Import plugin from manifest...**
3. Select the file: `apps/figma-plugin/manifest.json`
4. Run the plugin via **Plugins → Development → Web2Figma**.

---

## End-to-End Workflow

1. Navigate to any accessible `http://` or `https://` website in Chrome.
2. Click the **Web2Figma** icon in the Chrome toolbar.
3. Choose **Full Page**, **Section**, or **Viewport** capture mode and your viewport option.
4. Click **Capture Website** (or **Pick Section on Page** and click any section).
5. Review the **Capture Preview** (thumbnail, layer counts, asset counts, and warnings).
6. Click **Download ZIP** (recommended for sites with images) or **Download JSON** / **Copy Design JSON**.
7. Open the **Web2Figma** plugin in Figma, drop the `.zip`/`.json` file (or paste JSON into the **Paste Design JSON** tab), verify the metadata preview, choose import scale, and click **Import Into Current Figma Page**.

---

## Known Platform Limitations

- **CSS 1:1 Parity**: Complex CSS features without direct Figma equivalents (`clip-path`, `backdrop-filter`, CSS animations/transitions, `transform: matrix3d`, complex `grid-template-areas`, `<iframe>` / `<video>` internals) are approximated using bounding boxes and preserved in node metadata.
- **Cross-Origin Images (CORS)**: Websites serving images from strict CDN CORS policies cannot be read by page scripts unless you enable the optional **Cross-Origin Image Fetch** permission in the extension Settings panel. When an image cannot be fetched, Web2Figma preserves its original URL and renders a clean labeled placeholder frame in Figma rather than crashing.
- **Custom Web Fonts**: Figma can only apply fonts installed locally on your machine or bundled with Figma. Unavailable fonts safely fall back to `Inter` / `Roboto` and are listed in the import summary report.
- **Copy Design JSON**: Pasting raw JSON directly onto the Figma canvas will not create layers; always paste it into the **Paste Design JSON** tab inside the Web2Figma Figma Plugin.

---

## Additional Documentation

- [docs/INSTALLATION.md](docs/INSTALLATION.md) — Detailed installation steps and verification
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — Architecture, schema reference, and testing checklist
- [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) — Common errors and fixes
