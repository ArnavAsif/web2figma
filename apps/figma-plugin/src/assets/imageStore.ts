import {
  detectMimeFromBytes,
  isFigmaNativeRasterMime,
  parseDataUri,
} from '@web2figma/asset-manager';
import type { AssetLifecycleStatus, AssetManifestEntry } from '@web2figma/shared-schema';

/**
 * Manages Figma image handles (`figma.createImage`) with deduplication,
 * format validation (PNG/JPEG/GIF), and explicit lifecycle status tracking.
 */
export class FigmaImageStore {
  private readonly imageHashByAssetId = new Map<string, string>();
  private readonly failedAssetIds = new Set<string>();
  private readonly missingAssetReasons = new Map<string, string>();
  private readonly assetStatuses = new Map<string, AssetLifecycleStatus>();

  constructor(
    private readonly manifest: Record<string, AssetManifestEntry>,
    private readonly binaryAssets: Record<string, Uint8Array>,
    private readonly svgAssets: Record<string, string>,
  ) {}

  getSvgMarkup(assetId: string | undefined, inlineFallback?: string): string | undefined {
    const markup =
      (assetId && this.svgAssets[assetId]) ||
      (assetId && this.manifest[assetId]?.svgMarkup) ||
      inlineFallback;
    if (markup && assetId) {
      this.assetStatuses.set(assetId, 'IMPORTED');
    }
    return markup;
  }

  getOrCreateImageHash(assetId: string): string | null {
    const cached = this.imageHashByAssetId.get(assetId);
    if (cached) return cached;
    if (this.failedAssetIds.has(assetId)) return null;

    let bytes = this.binaryAssets[assetId];
    const entry = this.manifest[assetId];

    // Fallback to inline dataUri (JSON-only import mode)
    if (!bytes && entry?.dataUri) {
      const parsed = parseDataUri(entry.dataUri);
      if (parsed) {
        bytes = parsed.bytes;
      }
    }

    if (!bytes || bytes.byteLength === 0) {
      this.failedAssetIds.add(assetId);
      const lifecycle: AssetLifecycleStatus =
        entry?.lifecycleStatus ??
        (entry?.status === 'failed-cors' ? 'BLOCKED_BY_CORS' : 'FAILED');
      this.assetStatuses.set(assetId, lifecycle);
      const reason = entry?.error || entry?.status || 'Image bytes not available in import package.';
      this.missingAssetReasons.set(assetId, `[${lifecycle}] ${assetId}: ${reason}`);
      return null;
    }

    // Verify Figma-compatible raster format (PNG, JPEG, GIF) before calling figma.createImage
    const detectedMime = detectMimeFromBytes(bytes) ?? entry?.mimeType ?? '';
    if (!isFigmaNativeRasterMime(detectedMime)) {
      this.failedAssetIds.add(assetId);
      this.assetStatuses.set(assetId, 'UNSUPPORTED');
      this.missingAssetReasons.set(
        assetId,
        `[UNSUPPORTED] ${assetId}: Format "${detectedMime || 'unknown'}" is not natively supported by Figma createImage (PNG/JPEG/GIF required).`,
      );
      return null;
    }

    try {
      const figmaImg = figma.createImage(bytes);
      this.imageHashByAssetId.set(assetId, figmaImg.hash);
      this.assetStatuses.set(assetId, 'IMPORTED');
      return figmaImg.hash;
    } catch (err) {
      this.failedAssetIds.add(assetId);
      this.assetStatuses.set(assetId, 'FAILED');
      this.missingAssetReasons.set(
        assetId,
        `[FAILED] ${assetId}: Figma image decode failed (${err instanceof Error ? err.message : String(err)}).`,
      );
      return null;
    }
  }

  getImportedAssetCount(): number {
    let count = 0;
    for (const status of this.assetStatuses.values()) {
      if (status === 'IMPORTED') count += 1;
    }
    return count;
  }

  getAssetLifecycleMap(): Record<string, AssetLifecycleStatus> {
    const out: Record<string, AssetLifecycleStatus> = {};
    for (const [id, st] of this.assetStatuses.entries()) {
      out[id] = st;
    }
    return out;
  }

  getMissingAssets(): string[] {
    return Array.from(this.missingAssetReasons.values());
  }
}
