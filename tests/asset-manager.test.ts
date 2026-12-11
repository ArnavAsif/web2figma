import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  AssetRegistry,
  createDataUri,
  detectMimeFromBytes,
  exportDesignToZip,
  fetchAssetSafe,
  importDesignFromZip,
  isFigmaNativeRasterMime,
} from '@web2figma/asset-manager';
import { SCHEMA_VERSION, type Web2FigmaDocument } from '@web2figma/shared-schema';

// Valid minimal 1x1 PNG header bytes
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

describe('asset-manager registry, MIME detection, fetch, and ZIP roundtrip', () => {
  it('detects image MIME types from magic bytes accurately', () => {
    expect(detectMimeFromBytes(PNG_BYTES)).toBe('image/png');
    expect(detectMimeFromBytes(JPEG_BYTES)).toBe('image/jpeg');
    expect(isFigmaNativeRasterMime('image/png')).toBe(true);
    expect(isFigmaNativeRasterMime('image/jpeg')).toBe(true);
    expect(isFigmaNativeRasterMime('image/webp')).toBe(false);
  });

  it('assigns stable IDs and deduplicates repeated URLs and inline SVGs', () => {
    const reg = new AssetRegistry();
    const a1 = reg.registerImageUrl('https://cdn.example.com/hero.png', 'image');
    const a2 = reg.registerImageUrl('https://cdn.example.com/hero.png', 'image');
    expect(a1.id).toBe('img-001');
    expect(a2.id).toBe('img-001');

    const s1 = reg.registerInlineSvg('<svg><circle r="5"/></svg>');
    const s2 = reg.registerInlineSvg('<svg><circle r="5"/></svg>');
    expect(s1.id).toBe('svg-001');
    expect(s2.id).toBe('svg-001');
    expect(s1.status).toBe('inline-svg');
  });

  it('handles CORS and network errors explicitly without crashing', async () => {
    const corsRes = await fetchAssetSafe('https://blocked.example.com/img.png', {
      fetcher: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    expect(corsRes.ok).toBe(false);
    expect(corsRes.status).toBe('failed-cors');

    const notFoundRes = await fetchAssetSafe('https://cdn.example.com/404.png', {
      fetcher: async () => new Response(null, { status: 404, statusText: 'Not Found' }),
    });
    expect(notFoundRes.ok).toBe(false);
    expect(notFoundRes.status).toBe('failed-network');

    const okRes = await fetchAssetSafe('https://cdn.example.com/ok.png', {
      fetcher: async () =>
        new Response(PNG_BYTES, { status: 200, headers: { 'content-type': 'image/png' } }),
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.mimeType).toBe('image/png');
    expect(okRes.status).toBe('embedded');
  });

  it('exports design.json + metadata.json + assets/ to ZIP and re-imports cleanly', async () => {
    const doc: Web2FigmaDocument = {
      schemaVersion: SCHEMA_VERSION,
      metadata: {
        schemaVersion: SCHEMA_VERSION,
        generator: 'Web2Figma Test',
        capturedAt: new Date().toISOString(),
        url: 'https://example.com',
        domain: 'example.com',
        title: 'ZIP Test',
        mode: 'full-page',
        viewport: {
          preset: 'desktop',
          width: 1440,
          height: 900,
          devicePixelRatio: 1,
          simulated: false,
        },
        pageWidth: 1440,
        pageHeight: 900,
        fontsDetected: ['Inter'],
      },
      root: {
        id: 'root',
        type: 'FRAME',
        name: 'ZIP Test (1440px)',
        x: 0,
        y: 0,
        width: 1440,
        height: 900,
        fills: [],
        strokes: [],
        effects: [],
        opacity: 1,
        cornerRadius: { topLeft: 0, topRight: 0, bottomRight: 0, bottomLeft: 0 },
        clipping: true,
        layoutMode: 'NONE',
        primaryAxisSizingMode: 'FIXED',
        counterAxisSizingMode: 'FIXED',
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        itemSpacing: 0,
        constraints: { horizontal: 'MIN', vertical: 'MIN' },
        children: [],
      },
      assets: {
        'img-001': {
          id: 'img-001',
          kind: 'image',
          originalUrl: 'https://example.com/hero.png',
          mimeType: 'image/png',
          dataUri: createDataUri('image/png', PNG_BYTES),
          status: 'embedded',
        },
        'svg-001': {
          id: 'svg-001',
          kind: 'svg',
          mimeType: 'image/svg+xml',
          svgMarkup: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>',
          status: 'inline-svg',
        },
      },
      stats: {
        totalNodes: 1,
        frameNodes: 1,
        textNodes: 0,
        imageNodes: 1,
        vectorNodes: 1,
        shapeNodes: 0,
        autoLayoutFrames: 0,
        unsupportedElements: 0,
        missingAssets: 0,
        embeddedAssets: 2,
      },
      warnings: [],
    };

    const zipBytes = await exportDesignToZip(doc);
    const imported = await importDesignFromZip(zipBytes);

    expect(imported.document.metadata.title).toBe('ZIP Test');
    // Inline dataUri stripped from design.json inside ZIP, recovered from assets/img-001.png
    expect(imported.document.assets['img-001']?.dataUri).toBeUndefined();
    expect(imported.document.assets['img-001']?.zipPath).toBe('assets/img-001.png');
    expect(imported.binaryAssets['img-001']).toEqual(PNG_BYTES);
    expect(imported.svgAssets['svg-001']).toContain('<rect');
  });

  it('rejects malicious ZIP archives containing path traversal entries', async () => {
    const evilZip = new JSZip();
    evilZip.file('../escape.txt', 'malicious');
    evilZip.file('design.json', '{}');
    const bytes = await evilZip.generateAsync({ type: 'uint8array' });

    await expect(importDesignFromZip(bytes)).rejects.toThrow(/unsafe path/i);
  });
});
