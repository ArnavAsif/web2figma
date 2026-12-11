# Web2Figma Local Installation Guide

This guide walks through installing and running **Web2Figma** locally with zero paid services and without publishing to the Chrome Web Store or Figma Community.

---

## 1. Prerequisites

| Requirement | Version / Notes |
| --- | --- |
| Node.js | v18.18+ or v20+ (LTS recommended) |
| npm | v9+ (bundled with Node.js) |
| Google Chrome | Latest stable version |
| Figma Desktop App | Required for `Import plugin from manifest...` (free Figma Starter plan works) |

Check your local versions:
```bash
node -v
npm -v
```

---

## 2. Install & Build

From the repository root (`web2figma/`):

```bash
npm install
npm run build
```

Verify the build artifacts exist:
- Chrome Extension output: `apps/chrome-extension/dist/manifest.json`, `popup.html`, `background.js`, `content.js`, `icons/`
- Figma Plugin output: `apps/figma-plugin/manifest.json`, `apps/figma-plugin/dist/code.js`, `apps/figma-plugin/dist/ui.html`

---

## 3. Install the Chrome Extension (Unpacked)

1. Open Google Chrome and navigate to `chrome://extensions/`.
2. Enable **Developer mode** using the toggle in the top-right corner.
3. Click **Load unpacked**.
4. Browse to and select `apps/chrome-extension/dist`.
5. Click the Extensions puzzle icon in Chrome's toolbar and pin **Web2Figma** for quick access.

### Optional: Enable Cross-Origin Image Embedding
If you capture sites that host images on external CDNs with strict CORS policies:
1. Open the **Web2Figma** popup.
2. Click the **Settings** gear icon in the top-right corner.
3. Click **Enable** next to **Cross-Origin Image Fetch** and accept Chrome's permission prompt.
4. You can click **Revoke** at any time to remove this optional host permission.

---

## 4. Import the Figma Plugin for Local Development

1. Open the **Figma Desktop App** (Figma's browser version does not allow importing local manifest files).
2. Open any Figma design file.
3. In the top menu bar, click **Plugins → Development → Import plugin from manifest...**
4. Browse to `apps/figma-plugin/manifest.json` and open it.
5. Launch it anytime via **Plugins → Development → Web2Figma**.

---

## 5. Run Your First Capture-to-Figma Flow

1. Open a website in Chrome (e.g. a landing page, documentation site, or storefront).
2. Open **Web2Figma** from the toolbar.
3. Select **Full Page** mode and click **Capture Website**.
4. Wait for the progress bar to complete and review the **Capture Preview**.
5. Click **Download ZIP** to save `web2figma-<domain>-<timestamp>.zip`.
6. Switch to Figma, run **Plugins → Development → Web2Figma**, drag and drop the `.zip` file into the upload area, check the preview stats, and click **Import Into Current Figma Page**.
7. Verify you can double-click text layers to edit text, inspect Auto Layout frames in the right sidebar, and move/resize individual components.
