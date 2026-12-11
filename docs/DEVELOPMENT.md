# Web2Figma Development & Testing Guide

## Workspace Scripts

Run from the monorepo root:

| Command | Description |
| --- | --- |
| `npm run build` | Builds all shared packages, Chrome Extension, and Figma Plugin |
| `npm run build:packages` | Builds `@web2figma/shared-schema`, `@web2figma/asset-manager`, `@web2figma/converter` |
| `npm run build:extension` | Rebuilds packages + Chrome Extension (`apps/chrome-extension/dist`) |
| `npm run build:plugin` | Rebuilds packages + Figma Plugin (`apps/figma-plugin/dist`) |
| `npm run typecheck` | Runs TypeScript strict checks across all workspaces (including `@figma/plugin-typings`) |
| `npm run lint` | Runs ESLint across all packages and apps |
| `npm test` | Runs the Vitest automated test suite |
| `npm run clean` | Removes all `dist/` directories |

---

## Data Pipeline

```text
[Webpage DOM + CSSOM]
        │
        ▼ (Chrome Content Script: fullPageCapture -> domTraversal -> mediaExtractor)
RawCaptureDocument
        │
        ▼ (@web2figma/converter: colorParser, styleMapper, typographyMapper, layoutMapper, treeOptimizer)
Web2FigmaDocument (Schema v1.1.0, backwards compatible with v1.0.0)
        │
        ├──▶ JSON Export / Clipboard Copy
        └──▶ ZIP Export (@web2figma/asset-manager: design.json + metadata.json + assets/*)
                  │
                  ▼ (Figma Plugin UI: ZIP validation + schema validation)
        FigmaDesignImporter (FontResolver + FigmaImageStore + NodeGenerator)
                  │
                  ▼ (Official Figma Plugin API)
        [Editable Figma Frames, Auto Layout, Text, Vectors, Images]
```

---

## Reproducible Manual End-to-End Testing Checklist

Use this checklist to validate real browser + Figma Desktop integration after building:

### A. Chrome Extension Capture Matrix
- [ ] **Restricted pages**: Open `chrome://extensions/` and verify popup shows **Restricted** badge and disables Capture.
- [ ] **Simple HTML page** (e.g. `https://example.com`): Full Page capture succeeds; JSON & ZIP export cleanly.
- [ ] **React / Next.js app** (e.g. `https://nextjs.org` or `https://react.dev`): Unnecessary wrapper `div`s collapsed; headings, buttons, and links preserved.
- [ ] **Shopify storefront**: Product grid captured with prices, titles, images, and badges intact.
- [ ] **WordPress blog/editorial page**: Header, article typography, blockquotes, and sidebar preserved.
- [ ] **Complex SaaS landing page** (e.g. Stripe/Linear-style page): Gradients, box-shadows, rounded corners, and CTA buttons captured cleanly.
- [ ] **Image-heavy page**: Embedded images render; CORS-blocked images show explicit warning count and do not crash capture.
- [ ] **Nested Flexbox layout**: Navigation bars and card rows detect `HORIZONTAL` / `VERTICAL` Auto Layout with accurate padding and gaps.
- [ ] **CSS Grid layout**: Multi-column grids preserve 2D card positions without collapsing onto one axis.
- [ ] **Long scrolling page**: Lazy-loaded images load during scroll sweep, scroll guard prevents infinite loop, and original scroll position restores afterward.
- [ ] **Custom fonts page**: Detected font family names recorded in `metadata.fontsDetected`.
- [ ] **SVG icons**: Inline `<svg>` icons capture as `VECTOR` nodes with `currentColor` resolved.
- [ ] **Selected Section & Multi-Section Capture**: Click **Pick Section on Page** or **Pick Multiple Sections on Page**, hover sections, press `↑` / `↓` to step parent/child, pin multiple numbered sections without overlap, click **Capture All**, verify overlay is absent from capture and badge updates to `OK`.
- [ ] **Rich Inline Text**: Capture a paragraph with bold, italic, colored, and underlined hyperlink spans and verify Figma creates ONE editable Text node with mixed character formatting and clickable hyperlinks.
- [ ] **Glassmorphism, Blend Modes, Rotation & Stacking Order**: Capture a sticky navbar with `backdrop-filter: blur(...)`, `z-index`, `mix-blend-mode`, and rotated badges; verify `BACKGROUND_BLUR`, `blendMode`, rotation, and visual layering in Figma.
- [ ] **Shadow DOM & Video Posters**: Capture a page containing an open Shadow DOM Web Component and a `<video poster="...">`; verify both reconstruct into editable Figma layers.
- [ ] **Capture Quality Report & Pixel Comparison**: Inspect the expandable **Capture Quality Report** in the Chrome Extension preview and confirm fidelity score, editable/hybrid counts, viewport pixel similarity check, and unsupported CSS details display honestly.
- [ ] **Simulated Responsive Viewport**: Switch viewport to `Mobile 390px` or `Tablet 768px`, run capture, verify temporary sized window renders mobile breakpoints and closes automatically.

### B. Figma Plugin Import Matrix
- [ ] **ZIP Import**: Upload exported `.zip` in Figma Plugin; verify metadata preview matches capture counts; import creates editable frame.
- [ ] **JSON Import**: Upload standalone `.json` file; verify inline images and SVGs import.
- [ ] **Paste JSON**: Copy JSON from Chrome Extension, paste in Plugin's **Paste Design JSON** tab, validate, and import.
- [ ] **Editable Text**: Double-click imported headings/paragraphs/buttons in Figma and edit text directly.
- [ ] **Auto Layout**: Inspect imported flex containers in Figma right panel and verify Auto Layout direction, gap, and padding.
- [ ] **Images & SVGs**: Verify embedded images render with preserved aspect ratios and inline SVGs are editable vector frames.
- [ ] **Font Fallback Reporting**: Import a page using an uninstalled web font and confirm Figma uses `Inter`/`Roboto` cleanly and lists the fallback in the summary report.
- [ ] **Missing Asset Fallback**: Import a capture with a CORS-blocked image and confirm a labeled dashed placeholder frame is created without crashing.
- [ ] **Multi-Viewport Placement**: Import Desktop (`1440px`) and Mobile (`390px`) captures into the same Figma page and verify they appear neatly side-by-side (120px spacing) without overlapping.
- [ ] **Import Scale**: Test importing at `0.5×` and `1×` scale and verify geometry and font sizes scale proportionally.
- [ ] **Malformed File Security**: Attempt uploading invalid JSON or a corrupt ZIP and verify a clean error message is shown without crashing the plugin.
