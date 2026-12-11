// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AssetRegistry,
  exportDesignToZip,
  importDesignFromZip,
  parseDataUri,
} from '@web2figma/asset-manager';
import {
  convertCaptureToDesign,
  extractTransformRotation,
  parseCssColor,
} from '@web2figma/converter';
import {
  DEFAULT_CAPTURE_OPTIONS,
  validateWeb2FigmaDocument,
  type DesignNode,
  type RawCaptureDocument,
} from '@web2figma/shared-schema';
import {
  extractCanvasImageFilter,
  extractImageElement,
  isPlaceholderImageUrl,
  readImageDimensionsFromBytes,
  resolveBestImageSource,
  resolvePendingAssets,
  svgContainsRasterImage,
  unwrapProxiedImageUrl,
} from '../apps/chrome-extension/src/assets/mediaExtractor.js';
import { executeWebsiteCapture } from '../apps/chrome-extension/src/capture/captureOrchestrator.js';
import { CaptureStateMachine } from '../apps/chrome-extension/src/capture/stateMachine.js';
import { FigmaDesignImporter } from '../apps/figma-plugin/src/importer/importOrchestrator.js';
import { DEFAULT_FIGMA_IMPORT_OPTIONS } from '../apps/figma-plugin/src/messages.js';

const PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAADklEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SVG_DATA_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'%3E%3Crect width='24' height='24' rx='6' fill='%232563eb'/%3E%3C/svg%3E";

function assignRect(el: Element, x: number, y: number, width: number, height: number): void {
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      x,
      y,
      left: x,
      top: y,
      right: x + width,
      bottom: y + height,
      width,
      height,
      toJSON: () => ({}),
    }),
  });
}

function findNode(root: DesignNode, predicate: (n: DesignNode) => boolean): DesignNode | undefined {
  if (predicate(root)) return root;
  for (const child of root.children) {
    const found = findNode(child, predicate);
    if (found) return found;
  }
  return undefined;
}

function collectSubtreeText(node: DesignNode): string {
  const parts: string[] = [];
  const walk = (n: DesignNode): void => {
    if (n.type === 'TEXT' && n.text && !n.metadata?.isPseudo) parts.push(n.text.trim());
    for (const c of n.children) walk(c);
  };
  walk(node);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function installV120MockFigma(availableFonts: Array<{ family: string; style: string }>) {
  const createdNodes: Array<Record<string, unknown>> = [];

  const makeBase = (type: string) => {
    const children: Array<Record<string, unknown>> = [];
    const node: Record<string, unknown> = {
      type,
      name: '',
      x: 0,
      y: 0,
      width: 100,
      height: 20,
      opacity: 1,
      rotation: 0,
      blendMode: 'PASS_THROUGH',
      fills: [],
      strokes: [],
      effects: [],
      children,
      removed: false,
      resize(w: number, h: number) {
        this.width = w;
        this.height = h;
      },
      appendChild(child: Record<string, unknown>) {
        children.push(child);
      },
      setPluginData() {},
      remove() {
        this.removed = true;
      },
    };
    createdNodes.push(node);
    return node;
  };

  const page = makeBase('PAGE');
  page.selection = [];

  const mockFigma = {
    currentPage: page,
    viewport: { scrollAndZoomIntoView: () => {} },
    listAvailableFontsAsync: async () => availableFonts.map((fontName) => ({ fontName })),
    createFrame: () => makeBase('FRAME'),
    createRectangle: () => makeBase('RECTANGLE'),
    createEllipse: () => makeBase('ELLIPSE'),
    createLine: () => makeBase('LINE'),
    createText: () => {
      const t = makeBase('TEXT');
      t.characters = '';
      t.textAutoResize = 'NONE';
      t.setRangeFontName = () => {};
      t.setRangeFontSize = () => {};
      t.setRangeFills = () => {};
      t.setRangeTextDecoration = () => {};
      t.setRangeLetterSpacing = () => {};
      t.setRangeHyperlink = () => {};
      return t;
    },
    createNodeFromSvg: (svg: string) => {
      const f = makeBase('FRAME');
      f.svgSource = svg;
      return f;
    },
    createImage: (bytes: Uint8Array) => ({ hash: `figma-img-${bytes.byteLength}` }),
    group: (nodes: Array<Record<string, unknown>>, parent: Record<string, unknown>) => {
      const g = makeBase('GROUP');
      g.children = nodes;
      (parent.children as Array<Record<string, unknown>>).push(g);
      return g;
    },
    loadFontAsync: async (font: { family: string; style: string }) => {
      const exists = availableFonts.some(
        (f) => f.family === font.family && f.style === font.style,
      );
      if (!exists) throw new Error(`Font unavailable: ${font.family} ${font.style}`);
    },
  };

  (globalThis as Record<string, unknown>).figma = mockFigma;
  return { createdNodes, page };
}

beforeEach(() => {
  document.body.innerHTML = '';
  document.title = 'v1.2.0 Regression Test';
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  const origGetComputedStyle = window.getComputedStyle.bind(window);
  window.getComputedStyle = ((el: Element, pseudo?: string | null) => {
    if (pseudo === '::before' && el.id === 'btn-with-pseudo') {
      return {
        content: '""',
        width: '140px',
        height: '40px',
        left: '0px',
        top: '0px',
        backgroundColor: 'rgba(255, 255, 255, 0.08)',
        backgroundImage: 'none',
        fontFamily: 'Inter',
        fontSize: '14px',
        fontWeight: '600',
        fontStyle: 'normal',
        lineHeight: '20px',
        letterSpacing: 'normal',
        textAlign: 'center',
        textTransform: 'none',
        textDecoration: 'none',
        color: 'rgb(255, 255, 255)',
        opacity: '1',
        position: 'absolute',
        zIndex: 'auto',
        transform: 'none',
        display: 'block',
        getPropertyValue: () => '',
      } as unknown as CSSStyleDeclaration;
    }
    if (pseudo) return { content: 'none' } as CSSStyleDeclaration;
    return origGetComputedStyle(el);
  }) as typeof window.getComputedStyle;
  assignRect(document.body, 0, 0, 1440, 1200);
});

describe('Web2Figma v1.2.0 P0/P1/P2 Root-Cause Regression Tests', () => {
  it('[P0-IMG-1] resolves lazy data-src, <picture><source srcset>, SVG <img>, cross-kind deduplication, and ZIP PACKAGED lifecycle', async () => {
    document.body.innerHTML = `
      <picture>
        <source srcset="https://cdn.example.com/pic-1x.png 1x, ${PNG_DATA_URI} 2x" />
        <img id="lazy-img" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" data-src="${PNG_DATA_URI}" alt="Lazy Hero" />
      </picture>
      <img id="svg-img" src="${SVG_DATA_URI}" alt="Brand Icon" />
    `;
    const lazyImg = document.getElementById('lazy-img') as HTMLImageElement;
    const svgImg = document.getElementById('svg-img') as HTMLImageElement;
    assignRect(lazyImg, 0, 0, 300, 180);
    assignRect(svgImg, 0, 200, 24, 24);

    // Must ignore 1x1 gif placeholder and resolve data-src
    expect(resolveBestImageSource(lazyImg)).toBe(PNG_DATA_URI);

    // Cross-kind URL deduplication: same URL registered as img and background gets ONE asset ID
    const reg = new AssetRegistry();
    const a1 = reg.registerImageUrl('https://cdn.example.com/shared.png', 'image');
    const a2 = reg.registerImageUrl('https://cdn.example.com/shared.png', 'background');
    expect(a1.id).toBe(a2.id);

    const design = await executeWebsiteCapture({
      options: { ...DEFAULT_CAPTURE_OPTIONS, scrollStepDelayMs: 1 },
      machine: new CaptureStateMachine(),
    });

    // External/data-URI SVG <img> MUST become a crisp VECTOR node (never a gray missing placeholder!)
    const svgNode = findNode(design.root, (n) => n.metadata?.sourceId === 'svg-img');
    expect(svgNode?.type).toBe('VECTOR');
    expect(svgNode?.svgMarkup).toContain('<rect');

    // Lazy image extracted with EXTRACTED lifecycle -> ZIP export marks PACKAGED -> Figma marks IMPORTED!
    const lazyNode = findNode(design.root, (n) => n.metadata?.sourceId === 'lazy-img');
    expect(lazyNode?.type).toBe('IMAGE');
    expect(design.assets[lazyNode!.imageAssetId!]?.lifecycleStatus).toBe('EXTRACTED');

    const zipBytes = await exportDesignToZip(design);
    const imported = await importDesignFromZip(zipBytes);
    expect(imported.document.assets[lazyNode!.imageAssetId!]?.lifecycleStatus).toBe('PACKAGED');
    expect(imported.binaryAssets[lazyNode!.imageAssetId!]?.byteLength).toBeGreaterThan(0);

    installV120MockFigma([{ family: 'Inter', style: 'Regular' }]);
    const importer = new FigmaDesignImporter();
    const report = await importer.importDocument(
      imported.document,
      imported.binaryAssets,
      imported.svgAssets,
      DEFAULT_FIGMA_IMPORT_OPTIONS,
      () => {},
    );

    expect(report?.importedAssetsCount).toBeGreaterThanOrEqual(2);
    expect(report?.missingAssets).toHaveLength(0);
  });

  it('[P0-BTN-1] NEVER drops button text with ::before pseudo-elements, SVG icons (even if Range returns 0x0), nested spans, or input[type=submit]', async () => {
    document.body.innerHTML = `
      <button id="btn-with-pseudo" style="padding:10px 20px;background-color:#0f172a;color:#ffffff;font-size:14px;">Deploy Project</button>
      <button id="btn-icon-text" style="display:flex;align-items:center;gap:8px;padding:10px 18px;background-color:#2563eb;color:#ffffff;font-size:14px;">
        <svg width="16" height="16" viewBox="0 0 16 16"><path d="M0 0h16v16H0z"/></svg>
        Get Started Now
      </button>
      <button id="btn-nested-span" style="padding:10px 18px;background-color:#2563eb;color:#ffffff;font-size:14px;">
        <span><strong>Upgrade</strong> Plan</span>
      </button>
      <input id="btn-submit-default" type="submit" style="padding:10px 18px;background-color:#2563eb;color:#ffffff;" />
    `;

    assignRect(document.getElementById('btn-with-pseudo')!, 20, 20, 140, 40);
    assignRect(document.getElementById('btn-icon-text')!, 20, 80, 170, 40);
    assignRect(document.querySelector('#btn-icon-text svg')!, 38, 92, 16, 16);
    assignRect(document.getElementById('btn-nested-span')!, 20, 140, 140, 40);
    assignRect(document.querySelector('#btn-nested-span span')!, 38, 150, 104, 20);
    assignRect(document.querySelector('#btn-nested-span strong')!, 38, 150, 62, 20);
    assignRect(document.getElementById('btn-submit-default')!, 20, 200, 100, 40);

    // Force Range.getBoundingClientRect() to return 0x0 to reproduce real-world icon+text drop bug!
    const origCreateRange = document.createRange.bind(document);
    document.createRange = () => {
      const r = origCreateRange();
      r.getBoundingClientRect = () =>
        ({ x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }) as DOMRect;
      return r;
    };

    const design = await executeWebsiteCapture({
      options: { ...DEFAULT_CAPTURE_OPTIONS, scrollStepDelayMs: 1 },
      machine: new CaptureStateMachine(),
    });

    // All 4 buttons MUST preserve their complete visible labels!
    const pseudoBtn = findNode(design.root, (n) => n.metadata?.sourceId === 'btn-with-pseudo');
    expect(collectSubtreeText(pseudoBtn!)).toBe('Deploy Project');

    const iconBtn = findNode(design.root, (n) => n.metadata?.sourceId === 'btn-icon-text');
    expect(collectSubtreeText(iconBtn!)).toContain('Get Started Now');

    const nestedBtn = findNode(design.root, (n) => n.metadata?.sourceId === 'btn-nested-span');
    expect(collectSubtreeText(nestedBtn!)).toContain('Upgrade');
    expect(collectSubtreeText(nestedBtn!)).toContain('Plan');

    const submitBtn = findNode(design.root, (n) => n.metadata?.sourceId === 'btn-submit-default');
    expect(collectSubtreeText(submitBtn!)).toBe('Submit');

    // Quality report button integrity audit confirms 0 missing button labels!
    expect(design.qualityReport?.missingButtonTextCount).toBe(0);
  });

  it('[P1-TXT-1 & P1-IMG-CROP] keeps single-line labels WIDTH_AND_HEIGHT (no accidental wrap), multi-line paragraphs HEIGHT, and computes object-position CROP transforms', async () => {
    document.body.innerHTML = `
      <button id="single-line-btn" style="padding:10px 18px;font-size:14px;line-height:20px;white-space:nowrap;text-align:center;">Start Free Trial</button>
      <p id="multi-line-para" style="font-size:16px;line-height:24px;">This is a longer multi-line paragraph that wraps across three lines in the browser layout.</p>
      <img id="portrait-crop" src="${PNG_DATA_URI}" style="width:200px;height:200px;object-fit:cover;object-position:50% 0%;" />
    `;

    assignRect(document.getElementById('single-line-btn')!, 20, 20, 140, 40);
    // Multi-line paragraph height 72px = 3 lines at 24px line-height
    assignRect(document.getElementById('multi-line-para')!, 20, 80, 280, 72);
    const cropImg = document.getElementById('portrait-crop') as HTMLImageElement;
    assignRect(cropImg, 20, 170, 200, 200);
    Object.defineProperty(cropImg, 'naturalWidth', { configurable: true, value: 200 });
    Object.defineProperty(cropImg, 'naturalHeight', { configurable: true, value: 400 });

    const design = await executeWebsiteCapture({
      options: { ...DEFAULT_CAPTURE_OPTIONS, scrollStepDelayMs: 1 },
      machine: new CaptureStateMachine(),
    });

    const btnLabel = findNode(
      design.root,
      (n) => n.type === 'TEXT' && n.text === 'Start Free Trial',
    );
    expect(btnLabel?.typography?.isSingleLine).toBe(true);
    expect(btnLabel?.typography?.expectedLineCount).toBe(1);

    const paraNode = findNode(design.root, (n) => n.metadata?.sourceId === 'multi-line-para');
    expect(paraNode?.typography?.isSingleLine).toBe(false);
    expect(paraNode?.typography?.expectedLineCount).toBe(3);

    const { createdNodes } = installV120MockFigma([
      { family: 'Inter', style: 'Regular' },
      { family: 'Inter', style: 'SemiBold' },
    ]);
    const importer = new FigmaDesignImporter();
    await importer.importDocument(design, {}, {}, DEFAULT_FIGMA_IMPORT_OPTIONS, () => {});

    const figmaBtnText = createdNodes.find(
      (n) => n.type === 'TEXT' && n.characters === 'Start Free Trial',
    );
    expect(figmaBtnText?.textAutoResize).toBe('WIDTH_AND_HEIGHT');

    const figmaParaText = createdNodes.find(
      (n) => n.type === 'TEXT' && String(n.characters).includes('multi-line paragraph'),
    );
    expect(figmaParaText?.textAutoResize).toBe('HEIGHT');

    // Non-center object-position (50% 0%) produces exact Figma CROP paint with imageTransform!
    const figmaCropImg = createdNodes.find(
      (n) => n.type === 'RECTANGLE' && Array.isArray(n.fills) && n.fills.some((f: { type: string }) => f.type === 'IMAGE'),
    );
    const imgFill = (figmaCropImg?.fills as Array<{ type: string; scaleMode?: string; imageTransform?: number[][] }> | undefined)?.find(
      (f) => f.type === 'IMAGE',
    );
    expect(imgFill?.scaleMode).toBe('CROP');
    expect(imgFill?.imageTransform?.[1]?.[2]).toBe(0); // top-aligned ty = 0
  });

  it('[P2-ANIM-1] supports Stable Capture Mode (pauses & cleans up) and Current Animation State Mode without mutating styles, and validates the 20-case HTML regression fixture', async () => {
    const fixtureHtml = fs.readFileSync(
      path.resolve(process.cwd(), 'tests/fixtures/regression-showcase.html'),
      'utf8',
    );
    document.documentElement.innerHTML = fixtureHtml;
    assignRect(document.body, 0, 0, 1440, 1200);
    document.querySelectorAll('header, section, article, button, input, nav, div, h1, h3, p, a, span, img, svg').forEach((el, idx) => {
      assignRect(el, (idx % 4) * 20, idx * 24, 240, 36);
    });

    // 1. Current Animation State mode must NOT inject pause style
    let sawPauseStyleInLiveMode = false;
    const liveMachine = new CaptureStateMachine();
    liveMachine.onProgress(() => {
      if (document.getElementById('web2figma-pause-animations')) {
        sawPauseStyleInLiveMode = true;
      }
    });
    const liveDesign = await executeWebsiteCapture({
      options: {
        ...DEFAULT_CAPTURE_OPTIONS,
        animationMode: 'current-state',
        pauseAnimations: false,
        scrollStepDelayMs: 1,
      },
      machine: liveMachine,
    });
    expect(sawPauseStyleInLiveMode).toBe(false);
    expect(validateWeb2FigmaDocument(liveDesign).valid).toBe(true);

    // 2. Stable Capture Mode pauses during capture and ALWAYS removes style tag afterward
    const stableDesign = await executeWebsiteCapture({
      options: {
        ...DEFAULT_CAPTURE_OPTIONS,
        animationMode: 'stable',
        pauseAnimations: true,
        scrollStepDelayMs: 1,
      },
      machine: new CaptureStateMachine(),
    });
    expect(document.getElementById('web2figma-pause-animations')).toBeNull();
    expect(validateWeb2FigmaDocument(stableDesign).valid).toBe(true);
    expect(stableDesign.qualityReport?.missingButtonTextCount).toBe(0);
    expect(stableDesign.stats.textNodes).toBeGreaterThanOrEqual(8);
  });

  it('[BrightAnts real-site regressions] parses Tailwind v4 oklab/oklch, renders background-clip:text as gradient TEXT (not solid box), skips broken 0x0 decorative imgs, and detects >4096px PNGs', async () => {
    // 1. Tailwind v4 oklab() / oklch() / color(srgb)
    const white80 = parseCssColor('oklab(0.999994 0.0000455677 0.0000200868 / 0.8)');
    expect(white80).not.toBeNull();
    expect(white80!.r).toBeGreaterThan(0.98);
    expect(white80!.g).toBeGreaterThan(0.98);
    expect(white80!.b).toBeGreaterThan(0.98);
    expect(white80!.a).toBeCloseTo(0.8, 2);

    const oklchBlue = parseCssColor('oklch(0.62 0.21 259 / 0.9)');
    expect(oklchBlue).not.toBeNull();
    expect(oklchBlue!.b).toBeGreaterThan(0.8);
    expect(oklchBlue!.a).toBeCloseTo(0.9, 2);

    const srgbRed = parseCssColor('color(srgb 0.9 0.1 0.1 / 0.5)');
    expect(srgbRed).toEqual({ r: 0.9, g: 0.1, b: 0.1, a: 0.5 });

    // 2. Oversized PNG IHDR dimension detection (1920 x 7629 like BrightAnts Apex Commerce)
    const fakeTallPng = new Uint8Array(24);
    fakeTallPng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const dv = new DataView(fakeTallPng.buffer);
    dv.setUint32(16, 1920, false);
    dv.setUint32(20, 7629, false);
    expect(readImageDimensionsFromBytes(fakeTallPng, 'image/png')).toEqual({
      width: 1920,
      height: 7629,
    });

    // 3. background-clip: text gradient heading + broken 0x0 decorative img + oklab secondary button
    document.body.innerHTML = `
      <h1 id="grad-heading" style="font-size:48px;font-weight:700;background-image:linear-gradient(90deg, rgb(26, 86, 200), rgb(232, 35, 26));color:rgb(240, 239, 255);">Shipped fast.</h1>
      <img id="broken-deco" src="https://brightants.com/assets/hero-ant.png" alt="" />
      <a id="oklab-btn" href="https://brightants.vercel.app/work" style="border:1px solid #ffffff;padding:12px 24px;">View our work</a>
    `;

    const gradH1 = document.getElementById('grad-heading')!;
    const brokenImg = document.getElementById('broken-deco') as HTMLImageElement;
    const oklabBtn = document.getElementById('oklab-btn')!;
    assignRect(gradH1, 32, 80, 420, 56);
    assignRect(brokenImg, 500, 100, 48, 48);
    Object.defineProperty(brokenImg, 'complete', { configurable: true, value: true });
    Object.defineProperty(brokenImg, 'naturalWidth', { configurable: true, value: 0 });
    Object.defineProperty(brokenImg, 'naturalHeight', { configurable: true, value: 0 });
    assignRect(oklabBtn, 32, 160, 180, 56);

    // Emulate Chrome CSSOM returning backgroundClip='text' & oklab() values
    const baseStyle = window.getComputedStyle.bind(window);
    window.getComputedStyle = ((el: Element, pseudo?: string | null) => {
      if (pseudo) return { content: 'none' } as CSSStyleDeclaration;
      const st = baseStyle(el);
      if (el.id === 'grad-heading') {
        return new Proxy(st, {
          get(target, prop, receiver) {
            if (prop === 'backgroundClip') return 'text';
            if (prop === 'getPropertyValue') {
              return (name: string) => {
                if (name === '-webkit-background-clip') return 'text';
                if (name === '-webkit-text-fill-color') return 'rgba(0, 0, 0, 0)';
                return target.getPropertyValue(name);
              };
            }
            const v = Reflect.get(target, prop, receiver);
            return typeof v === 'function' ? v.bind(target) : v;
          },
        });
      }
      if (el.id === 'oklab-btn') {
        return new Proxy(st, {
          get(target, prop, receiver) {
            if (prop === 'color') return 'oklab(0.999994 0.0000455677 0.0000200868 / 0.8)';
            if (prop === 'getPropertyValue') {
              return (name: string) => {
                if (name.endsWith('-color') && name.startsWith('border-')) {
                  return 'oklab(0.999994 0.0000455678 0.0000200868 / 0.18)';
                }
                return target.getPropertyValue(name);
              };
            }
            const v = Reflect.get(target, prop, receiver);
            return typeof v === 'function' ? v.bind(target) : v;
          },
        });
      }
      return st;
    }) as typeof window.getComputedStyle;

    const design = await executeWebsiteCapture({
      options: { ...DEFAULT_CAPTURE_OPTIONS, scrollStepDelayMs: 1 },
      machine: new CaptureStateMachine(),
    });

    // Broken 0x0 decorative img MUST be skipped (no white square placeholder!)
    expect(findNode(design.root, (n) => n.metadata?.sourceId === 'broken-deco')).toBeUndefined();

    // Gradient text MUST be a TEXT node with GRADIENT_LINEAR fill directly on the text!
    const gradNode = findNode(design.root, (n) => n.metadata?.sourceId === 'grad-heading');
    expect(gradNode?.type).toBe('TEXT');
    expect(gradNode?.fills.some((f) => f.type === 'GRADIENT_LINEAR')).toBe(true);

    // Secondary Tailwind v4 oklab button MUST preserve visible white/80 text & white/18 stroke!
    const secBtn = findNode(design.root, (n) => n.metadata?.sourceId === 'oklab-btn');
    expect(secBtn?.strokes).toHaveLength(1);
    expect(secBtn?.strokes[0]?.color.r).toBeGreaterThan(0.98);
    expect(secBtn?.strokes[0]?.color.a).toBeCloseTo(0.18, 2);

    // Figma plugin applies GRADIENT_LINEAR directly onto TextNode.fills (never overwrites with solid white!)
    const { createdNodes } = installV120MockFigma([
      { family: 'Inter', style: 'Regular' },
      { family: 'Inter', style: 'Bold' },
    ]);
    const importer = new FigmaDesignImporter();
    await importer.importDocument(design, {}, {}, DEFAULT_FIGMA_IMPORT_OPTIONS, () => {});

    const figmaGradText = createdNodes.find(
      (n) => n.type === 'TEXT' && n.characters === 'Shipped fast.',
    );
    expect(
      (figmaGradText?.fills as Array<{ type: string }> | undefined)?.some(
        (f) => f.type === 'GRADIENT_LINEAR',
      ),
    ).toBe(true);
  });

  it('[Hero mx-auto + grayscale filter + Next.js proxied small ants] preserves centered Hero coordinates, bakes filter key, and recovers proxied cross-origin ants from same-page cache', async () => {
    // 1. Hero <section class="flex flex-col"> with centered <div style="margin: 0 240px"> MUST NOT snap to x = 0 via Auto Layout!
    document.body.innerHTML = `
      <section id="hero-sec" style="display:flex;flex-direction:column;background-color:#1a191c;">
        <div id="hero-container" style="margin-left:240px;margin-right:240px;">
          <h1>Expert work.</h1>
        </div>
      </section>
    `;
    assignRect(document.getElementById('hero-sec')!, 0, 0, 1920, 800);
    assignRect(document.getElementById('hero-container')!, 240, 80, 1440, 600);
    assignRect(document.querySelector('#hero-container h1')!, 240, 120, 500, 60);

    const design = await executeWebsiteCapture({
      options: { ...DEFAULT_CAPTURE_OPTIONS, scrollStepDelayMs: 1 },
      machine: new CaptureStateMachine(),
    });

    const heroSec = findNode(design.root, (n) => n.metadata?.sourceId === 'hero-sec');
    // Must keep exact coordinates (layoutMode === 'NONE') instead of slamming centered child to x=0
    expect(heroSec?.layoutMode).toBe('NONE');
    const heroHeading = findNode(design.root, (n) => n.type === 'TEXT' && n.text === 'Expert work.');
    expect(heroHeading?.x).toBe(240);

    // 2. CSS filter extraction strips blur/drop-shadow (handled natively by Figma) and keeps grayscale/brightness
    expect(extractCanvasImageFilter('grayscale(1) brightness(0.84) drop-shadow(0 4px 8px #000)')).toBe(
      'grayscale(1) brightness(0.84)',
    );
    expect(extractCanvasImageFilter('blur(8px)')).toBeUndefined();

    // 3. Next.js /_next/image?url=... unwrapping + same-page cache recovery for cross-origin small ants
    const proxyUrl =
      'https://brightants.vercel.app/_next/image?url=https%3A%2F%2Fbrightants.com%2Fassets%2Fhero-ant-CJ4ECHM-.png&w=640&q=75';
    const upstreamUrl = 'https://brightants.com/assets/hero-ant-CJ4ECHM-.png';
    expect(unwrapProxiedImageUrl(proxyUrl)).toBe(upstreamUrl);

    const reg = new AssetRegistry();
    const bigAnt = reg.registerImageUrl(proxyUrl, 'image', { width: 640, height: 531 }, 'grayscale(1)');
    const smallAnt = reg.registerImageUrl(
      upstreamUrl,
      'image',
      { width: 48, height: 48 },
      'grayscale(1) brightness(0.84)',
    );
    // Different CSS filters create distinct assets so each variant keeps its own brightness/grayscale!
    expect(bigAnt.id).not.toBe(smallAnt.id);
    expect(smallAnt.cssFilter).toBe('grayscale(1) brightness(0.84)');

    // Seed unfiltered cache from same-origin big ant -> small ant recovers pixels with zero network/CORS errors!
    const validPngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    const cache = new Map<string, Uint8Array>([[upstreamUrl, validPngBytes]]);
    reg.attachEmbeddedData(bigAnt.id, validPngBytes, 'image/png');

    await resolvePendingAssets(reg, [], new AbortController().signal, undefined, undefined, cache);
    expect(reg.get(smallAnt.id)?.status).toBe('embedded');
    expect(reg.get(smallAnt.id)?.lifecycleStatus).toBe('EXTRACTED');
  });

  it('[Payoneer + BrightAnts real-site fidelity] parses ;charset=UTF-8 SVG data URIs, preserves ::after arrow vectors, guards WP-Rocket placeholders, rasterizes hybrid <svg><image>, parses nested drop-shadow filters, and restores skewed thin hairlines', async () => {
    // 1. RFC 2397 data URI with ;charset=UTF-8 (Payoneer "Get Started ->" ::after icon)
    const arrowDataUri =
      "data:image/svg+xml;charset=UTF-8,%3csvg xmlns='http://www.w3.org/2000/svg' width='13' height='11' viewBox='0 0 13 11'%3e%3cpath d='M1 5.5H12' stroke='white'/%3e%3c/svg%3e";
    const parsedArrow = parseDataUri(arrowDataUri);
    expect(parsedArrow).not.toBeNull();
    expect(parsedArrow?.mimeType).toBe('image/svg+xml');
    expect(parsedArrow?.text).toContain('<path');

    const reg = new AssetRegistry();
    const arrowAsset = reg.registerImageUrl(arrowDataUri, 'background');
    expect(arrowAsset.status).toBe('inline-svg');
    expect(arrowAsset.svgMarkup).toContain('<path');

    // 2. WP-Rocket empty SVG placeholder detection & canvas rasterization guard (Payoneer Sarah Louise portrait)
    const wpRocketPlaceholder =
      "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%201000%20760'%3E%3C/svg%3E";
    expect(isPlaceholderImageUrl(wpRocketPlaceholder)).toBe(true);
    expect(isPlaceholderImageUrl(arrowDataUri)).toBe(false);

    document.body.innerHTML = `<img id="wp-lazy-portrait" width="1000" height="760" src="${wpRocketPlaceholder}" data-lazy-src="https://pages.payoneer.com/wp-content/uploads/sarah-louise-testimonial.jpg.webp" />`;
    const lazyImg = document.getElementById('wp-lazy-portrait') as HTMLImageElement;
    Object.defineProperty(lazyImg, 'currentSrc', { configurable: true, value: wpRocketPlaceholder });
    Object.defineProperty(lazyImg, 'complete', { configurable: true, value: true });
    Object.defineProperty(lazyImg, 'naturalWidth', { configurable: true, value: 1000 });
    Object.defineProperty(lazyImg, 'naturalHeight', { configurable: true, value: 760 });

    const lazyMedia = extractImageElement(lazyImg, window.getComputedStyle(lazyImg), reg, [], 'n-lazy');
    expect(lazyMedia.src).toBe('https://pages.payoneer.com/wp-content/uploads/sarah-louise-testimonial.jpg.webp');
    // MUST stay 'remote-fallback' so resolvePendingAssets fetches the real .webp instead of embedding the empty SVG!
    expect(reg.get(lazyMedia.assetId!)?.status).toBe('remote-fallback');

    // 3. Hybrid <svg> with embedded <image> (Payoneer <dotlottie-player> "Earn more, grow more")
    const lottieSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 588 555"><g><image href="data:image/png;base64,iVBORw0KGgo=" width="588" height="555"/></g></svg>`;
    expect(svgContainsRasterImage(lottieSvg)).toBe(true);
    expect(svgContainsRasterImage(arrowAsset.svgMarkup)).toBe(false);

    const lottieAsset = reg.registerInlineSvg(lottieSvg, { width: 588, height: 555 });
    const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    reg.attachEmbeddedData(lottieAsset.id, fakePng, 'image/png', { width: 1176, height: 1110 });
    expect(reg.get(lottieAsset.id)?.status).toBe('embedded');
    expect(reg.get(lottieAsset.id)?.svgMarkup).toBeUndefined();

    // 4. Parenthesis-balanced CSS filter extraction (BrightAnts ant #7 with nested drop-shadow(rgba(...)))
    expect(
      extractCanvasImageFilter(
        'grayscale(1) contrast(1.06) brightness(1.06) drop-shadow(rgba(0, 0, 0, 0.55) 0px 14px 18px)',
      ),
    ).toBe('grayscale(1) contrast(1.06) brightness(1.06)');

    // 5. Thin skewed strip local geometry (BrightAnts w-[2px] h-full skewX(-10deg) hairline)
    const skewInfo = extractTransformRotation('matrix(1, 0, -0.176327, 1, 0, 0)', 2, 1274);
    expect(skewInfo.rotationDeg).toBeCloseTo(10, 1);
    expect(skewInfo.localWidth).toBeCloseTo(1.97, 1);
    expect(skewInfo.localHeight).toBeCloseTo(1293.65, 0);
    expect(skewInfo.unsupported).toBeUndefined();

    // 6. End-to-end converter check: <a class="btn"> with ::after SVG arrow + rasterized Lottie SVG + skewed hairline
    const baseGeom = {
      x: 0,
      y: 0,
      width: 1440,
      height: 900,
      top: 0,
      right: 1440,
      bottom: 900,
      left: 0,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      boxSizing: 'border-box',
      position: 'relative',
      zIndex: 'auto',
      transform: 'none',
    };
    const baseTypo = {
      fontFamily: 'Inter, sans-serif',
      fontSize: 16,
      fontWeight: '600',
      fontStyle: 'normal',
      lineHeight: '20px',
      letterSpacing: 'normal',
      textAlign: 'left',
      textTransform: 'none',
      textDecoration: 'none',
      color: 'rgb(255, 255, 255)',
      whiteSpace: 'nowrap',
      wordBreak: 'normal',
    };
    const noBorder = { width: 0, style: 'none', color: 'transparent' };
    const baseVisual = {
      backgroundColor: 'rgba(0, 0, 0, 0)',
      backgroundImage: 'none',
      backgroundSize: 'auto',
      backgroundPosition: '0% 0%',
      backgroundRepeat: 'no-repeat',
      opacity: 1,
      borderTop: noBorder,
      borderRight: noBorder,
      borderBottom: noBorder,
      borderLeft: noBorder,
      borderRadius: { topLeft: 0, topRight: 0, bottomRight: 0, bottomLeft: 0 },
      boxShadow: 'none',
      outline: 'none',
      overflowX: 'visible',
      overflowY: 'visible',
      visibility: 'visible',
    };
    const baseLayout = {
      display: 'block',
      flexDirection: 'row',
      flexWrap: 'nowrap',
      justifyContent: 'normal',
      alignItems: 'normal',
      alignSelf: 'auto',
      flexGrow: 0,
      flexShrink: 1,
      rowGap: 0,
      columnGap: 0,
      gridTemplateColumns: 'none',
      gridTemplateRows: 'none',
      gridAutoFlow: 'row',
    };

    const rawDoc: RawCaptureDocument = {
      captureVersion: '1.1.0',
      capturedAt: new Date().toISOString(),
      url: 'https://example.com',
      domain: 'example.com',
      title: 'Real Site Regressions',
      mode: 'full-page',
      viewport: { preset: 'desktop', width: 1440, height: 900, devicePixelRatio: 1, simulated: false },
      pageDimensions: { width: 1440, height: 900, originX: 0, originY: 0 },
      options: DEFAULT_CAPTURE_OPTIONS,
      stats: {
        totalElements: 4,
        textNodes: 1,
        imageNodes: 0,
        svgNodes: 1,
        unsupportedElements: 0,
        missingAssets: 0,
        embeddedAssets: 2,
        durationMs: 10,
        truncated: false,
      },
      fontsDetected: ['Inter'],
      warnings: [],
      assets: reg.toRecordMap(),
      root: {
        id: 'root',
        tag: 'body',
        classNames: [],
        geometry: baseGeom,
        typography: baseTypo,
        visual: baseVisual,
        layout: baseLayout,
        children: [
          {
            id: 'btn-get-started',
            tag: 'a',
            elementId: 'btn-get-started',
            classNames: ['btn', 'btn-arrow'],
            text: 'Get Started',
            geometry: {
              ...baseGeom,
              x: 100,
              y: 20,
              width: 150,
              height: 44,
              padding: { top: 10, right: 20, bottom: 10, left: 20 },
            },
            typography: baseTypo,
            visual: { ...baseVisual, backgroundColor: 'rgb(88, 80, 236)' },
            layout: {
              ...baseLayout,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              columnGap: 10,
            },
            children: [
              {
                id: 'btn-get-started-after',
                tag: 'a',
                classNames: [],
                isPseudo: 'after',
                geometry: { ...baseGeom, x: 214, y: 36, width: 16, height: 12 },
                typography: baseTypo,
                visual: { ...baseVisual, backgroundImage: `url("${arrowDataUri}")` },
                layout: baseLayout,
                backgroundAssetId: arrowAsset.id,
                children: [],
              },
            ],
          },
          {
            id: 'lottie-hero',
            tag: 'svg',
            elementId: 'lottie-hero',
            classNames: [],
            geometry: { ...baseGeom, x: 600, y: 100, width: 588, height: 555 },
            typography: baseTypo,
            visual: baseVisual,
            layout: baseLayout,
            media: {
              kind: 'svg',
              svgMarkup: lottieSvg,
              naturalWidth: 588,
              naturalHeight: 555,
              assetId: lottieAsset.id,
            },
            children: [],
          },
          {
            id: 'skew-hairline',
            tag: 'div',
            elementId: 'skew-hairline',
            classNames: ['w-[2px]', 'h-full'],
            geometry: {
              ...baseGeom,
              x: 533.15,
              y: 0,
              width: 226.69,
              height: 1274.28,
              offsetWidth: 2,
              offsetHeight: 1274,
              position: 'absolute',
              transform: 'matrix(1, 0, -0.176327, 1, 0, 0)',
            },
            typography: baseTypo,
            visual: {
              ...baseVisual,
              backgroundImage: 'linear-gradient(rgb(26, 86, 200), rgb(232, 35, 26))',
              opacity: 0.06,
            },
            layout: baseLayout,
            children: [],
          },
        ],
      },
    };

    const design = convertCaptureToDesign(rawDoc);

    // Get Started button has [TEXT "Get Started", VECTOR arrow] in exact order!
    const getStarted = findNode(design.root, (n) => n.metadata?.sourceId === 'btn-get-started');
    expect(getStarted?.children).toHaveLength(2);
    expect(getStarted?.children[0]?.type).toBe('TEXT');
    expect(getStarted?.children[0]?.text).toBe('Get Started');
    expect(getStarted?.children[1]?.type).toBe('VECTOR');
    expect(getStarted?.children[1]?.svgMarkup).toContain('<path');

    // Rasterized Lottie <svg><image> converted to IMAGE node with embedded PNG asset!
    const lottieNode = findNode(design.root, (n) => n.metadata?.sourceId === 'lottie-hero');
    expect(lottieNode?.type).toBe('IMAGE');
    expect(lottieNode?.imageAssetId).toBe(lottieAsset.id);

    // Skewed 2px hairline stays ~1.97px wide with +10° rotation (NOT a 226px-wide vertical stripe!)
    const hairlineNode = findNode(design.root, (n) => n.metadata?.sourceId === 'skew-hairline');
    expect(hairlineNode?.type).toBe('RECTANGLE');
    expect(hairlineNode?.width).toBeLessThan(3);
    expect(hairlineNode?.rotation).toBeCloseTo(10, 1);
  });
});
