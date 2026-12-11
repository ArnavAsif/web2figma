import {
  sanitizeSvgMarkup,
  sanitizeUrl,
  type AssetLifecycleStatus,
  type AssetStatus,
  type RawAssetRecord,
} from '@web2figma/shared-schema';
import { createDataUri, parseDataUri } from './encoding.js';
import { detectMimeFromBytes, getExtensionFromMime, getMimeFromExtension } from './mime.js';

export interface AssetFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  fetcher?: typeof fetch;
  /** Credentials mode for browser fetch (defaults to 'omit'; use 'same-origin' for same-origin assets) */
  credentials?: RequestCredentials;
  /** When true (e.g. MV3 service worker with host permission), omits forced `mode: 'cors'` */
  omitCorsMode?: boolean;
}

export function mapStatusToLifecycle(status: AssetStatus): AssetLifecycleStatus {
  switch (status) {
    case 'embedded':
    case 'inline-svg':
      return 'EXTRACTED';
    case 'failed-cors':
      return 'BLOCKED_BY_CORS';
    case 'failed-network':
    case 'missing':
    case 'remote-fallback':
    default:
      return 'FAILED';
  }
}

const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

function simpleHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export class AssetRegistry {
  private readonly records = new Map<string, RawAssetRecord>();
  private readonly keyToId = new Map<string, string>();
  private counters: Record<'image' | 'svg' | 'background' | 'font', number> = {
    image: 0,
    svg: 0,
    background: 0,
    font: 0,
  };

  private nextId(kind: 'image' | 'svg' | 'background' | 'font'): string {
    this.counters[kind] += 1;
    const prefix =
      kind === 'image' ? 'img' : kind === 'svg' ? 'svg' : kind === 'background' ? 'bg' : 'font';
    return `${prefix}-${String(this.counters[kind]).padStart(3, '0')}`;
  }

  /**
   * Registers an inline SVG asset with sanitization and deduplication.
   */
  registerInlineSvg(
    rawMarkup: string,
    dimensions?: { width?: number; height?: number },
  ): RawAssetRecord {
    const cleanSvg = sanitizeSvgMarkup(rawMarkup);
    const key = `svg:${simpleHash(cleanSvg)}`;
    const existingId = this.keyToId.get(key);
    if (existingId) {
      const existing = this.records.get(existingId);
      if (existing) return existing;
    }

    const id = this.nextId('svg');
    const byteLength = new TextEncoder().encode(cleanSvg).byteLength;
    const record: RawAssetRecord = {
      id,
      kind: 'svg',
      mimeType: 'image/svg+xml',
      width: dimensions?.width,
      height: dimensions?.height,
      svgMarkup: cleanSvg,
      zipPath: `assets/${id}.svg`,
      byteLength,
      status: 'inline-svg',
      lifecycleStatus: 'EXTRACTED',
    };

    this.records.set(id, record);
    this.keyToId.set(key, id);
    return record;
  }

  /**
   * Registers an image or background URL (or data URI) and deduplicates by URL.
   */
  registerImageUrl(
    rawUrl: string,
    kind: 'image' | 'background' = 'image',
    dimensions?: { width?: number; height?: number },
    cssFilter?: string,
  ): RawAssetRecord {
    const safeUrl = sanitizeUrl(rawUrl);
    const normFilter = cssFilter && cssFilter !== 'none' ? cssFilter.trim() : undefined;
    if (!safeUrl) {
      const id = this.nextId(kind);
      const missing: RawAssetRecord = {
        id,
        kind,
        originalUrl: rawUrl,
        mimeType: 'application/octet-stream',
        width: dimensions?.width,
        height: dimensions?.height,
        ...(normFilter ? { cssFilter: normFilter } : {}),
        status: 'missing',
        lifecycleStatus: 'FAILED',
        error: 'Unsupported or unsafe asset URL.',
      };
      this.records.set(id, missing);
      return missing;
    }

    // Deduplicate across both <img> and CSS background-image by canonical URL + active CSS filter
    const filterSuffix = normFilter ? `|filter:${normFilter}` : '';
    const dedupeKey = safeUrl.startsWith('data:')
      ? `data:${simpleHash(safeUrl)}${filterSuffix}`
      : `url:${safeUrl}${filterSuffix}`;
    const existingId = this.keyToId.get(dedupeKey);
    if (existingId) {
      const existing = this.records.get(existingId);
      if (existing) return existing;
    }

    const id = this.nextId(kind);

    // Handle inline data URI immediately
    if (safeUrl.startsWith('data:')) {
      const parsed = parseDataUri(safeUrl);
      if (!parsed) {
        const failed: RawAssetRecord = {
          id,
          kind,
          mimeType: 'application/octet-stream',
          width: dimensions?.width,
          height: dimensions?.height,
          status: 'missing',
          lifecycleStatus: 'FAILED',
          error: 'Malformed data URI.',
        };
        this.records.set(id, failed);
        return failed;
      }

      const detectedMime = detectMimeFromBytes(parsed.bytes) ?? parsed.mimeType;
      if (detectedMime === 'image/svg+xml') {
        const svgText = sanitizeSvgMarkup(
          parsed.text ?? new TextDecoder('utf-8', { fatal: false }).decode(parsed.bytes),
        );
        const record: RawAssetRecord = {
          id,
          kind,
          mimeType: 'image/svg+xml',
          width: dimensions?.width,
          height: dimensions?.height,
          svgMarkup: svgText,
          zipPath: `assets/${id}.svg`,
          byteLength: new TextEncoder().encode(svgText).byteLength,
          status: 'inline-svg',
          lifecycleStatus: 'EXTRACTED',
        };
        this.records.set(id, record);
        this.keyToId.set(dedupeKey, id);
        return record;
      }

      const ext = getExtensionFromMime(detectedMime);
      const record: RawAssetRecord = {
        id,
        kind,
        mimeType: detectedMime,
        width: dimensions?.width,
        height: dimensions?.height,
        dataUri: createDataUri(detectedMime, parsed.bytes),
        zipPath: `assets/${id}.${ext}`,
        byteLength: parsed.bytes.byteLength,
        status: 'embedded',
        lifecycleStatus: 'EXTRACTED',
      };
      this.records.set(id, record);
      this.keyToId.set(dedupeKey, id);
      return record;
    }

    const mimeType = getMimeFromExtension(safeUrl);
    const ext = getExtensionFromMime(mimeType);
    const record: RawAssetRecord = {
      id,
      kind,
      originalUrl: safeUrl,
      mimeType,
      width: dimensions?.width,
      height: dimensions?.height,
      ...(normFilter ? { cssFilter: normFilter } : {}),
      zipPath: `assets/${id}.${ext}`,
      status: 'remote-fallback',
      lifecycleStatus: 'FAILED',
    };

    this.records.set(id, record);
    this.keyToId.set(dedupeKey, id);
    return record;
  }

  /**
   * Attaches already-retrieved bytes (e.g. from canvas rasterization or background fetch) to an asset.
   */
  attachEmbeddedData(
    assetId: string,
    bytes: Uint8Array,
    mimeHint?: string,
    dimensions?: { width?: number; height?: number },
  ): RawAssetRecord | undefined {
    const record = this.records.get(assetId);
    if (!record) return undefined;

    const mimeType = detectMimeFromBytes(bytes) ?? mimeHint ?? record.mimeType;
    if (mimeType === 'image/svg+xml') {
      const svgText = sanitizeSvgMarkup(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
      record.mimeType = 'image/svg+xml';
      record.svgMarkup = svgText;
      record.dataUri = undefined;
      record.zipPath = `assets/${record.id}.svg`;
      record.byteLength = new TextEncoder().encode(svgText).byteLength;
      record.status = 'inline-svg';
      record.lifecycleStatus = 'EXTRACTED';
      record.error = undefined;
    } else {
      const ext = getExtensionFromMime(mimeType);
      record.mimeType = mimeType;
      record.dataUri = createDataUri(mimeType, bytes);
      record.svgMarkup = undefined;
      record.zipPath = `assets/${record.id}.${ext}`;
      record.byteLength = bytes.byteLength;
      record.status = 'embedded';
      record.lifecycleStatus = 'EXTRACTED';
      record.error = undefined;
    }

    if (dimensions?.width) record.width = dimensions.width;
    if (dimensions?.height) record.height = dimensions.height;
    return record;
  }

  markAssetStatus(
    assetId: string,
    status: AssetStatus,
    error?: string,
    lifecycleOverride?: AssetLifecycleStatus,
  ): void {
    const record = this.records.get(assetId);
    if (!record) return;
    record.status = status;
    record.lifecycleStatus = lifecycleOverride ?? mapStatusToLifecycle(status);
    record.error = error;
  }

  get(assetId: string): RawAssetRecord | undefined {
    return this.records.get(assetId);
  }

  toRecordMap(): Record<string, RawAssetRecord> {
    const out: Record<string, RawAssetRecord> = {};
    for (const [id, rec] of this.records.entries()) {
      out[id] = { ...rec };
    }
    return out;
  }

  list(): RawAssetRecord[] {
    return Array.from(this.records.values());
  }
}

export interface SafeFetchResult {
  ok: boolean;
  bytes?: Uint8Array;
  mimeType?: string;
  status: AssetStatus;
  error?: string;
}

/**
 * Fetches an external asset safely with timeout, byte-limit protection, and explicit CORS classification.
 */
export async function fetchAssetSafe(
  url: string,
  options: AssetFetchOptions = {},
): Promise<SafeFetchResult> {
  const safeUrl = sanitizeUrl(url);
  if (!safeUrl || safeUrl.startsWith('data:')) {
    return {
      ok: false,
      status: 'missing',
      error: 'Invalid or non-HTTP asset URL.',
    };
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const fetchFn = options.fetcher ?? globalThis.fetch;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const isBlob = safeUrl.startsWith('blob:');
    const fetchInit: RequestInit = isBlob
      ? { signal: controller.signal }
      : options.omitCorsMode
        ? { credentials: options.credentials ?? 'omit', signal: controller.signal }
        : {
            mode: 'cors',
            credentials: options.credentials ?? 'omit',
            signal: controller.signal,
          };

    const response = await fetchFn(safeUrl, fetchInit);

    if (!response.ok) {
      return {
        ok: false,
        status: 'failed-network',
        error: `HTTP ${response.status} ${response.statusText}`.trim(),
      };
    }

    const contentLengthHeader = response.headers.get('content-length');
    if (contentLengthHeader) {
      const declaredSize = Number(contentLengthHeader);
      if (Number.isFinite(declaredSize) && declaredSize > maxBytes) {
        return {
          ok: false,
          status: 'remote-fallback',
          error: `Asset exceeds max size limit (${Math.round(declaredSize / 1024 / 1024)} MB).`,
        };
      }
    }

    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > maxBytes) {
      return {
        ok: false,
        status: 'remote-fallback',
        error: `Asset exceeded max allowed size (${maxBytes} bytes).`,
      };
    }

    const bytes = new Uint8Array(arrayBuffer);
    const headerMime = response.headers.get('content-type')?.split(';')[0]?.trim();
    const detectedMime = detectMimeFromBytes(bytes) ?? headerMime ?? getMimeFromExtension(safeUrl);

    return {
      ok: true,
      bytes,
      mimeType: detectedMime,
      status: detectedMime === 'image/svg+xml' ? 'inline-svg' : 'embedded',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isAbort = err instanceof Error && err.name === 'AbortError';
    if (isAbort) {
      return {
        ok: false,
        status: 'failed-network',
        error: `Request timed out after ${timeoutMs}ms.`,
      };
    }
    // Browser CORS rejections surface as TypeError("Failed to fetch")
    const looksLikeCors =
      err instanceof TypeError || /cors|failed to fetch|networkerror/i.test(message);
    return {
      ok: false,
      status: looksLikeCors ? 'failed-cors' : 'failed-network',
      error: looksLikeCors
        ? 'Blocked by CORS policy; original URL preserved as fallback.'
        : message,
    };
  } finally {
    clearTimeout(timer);
  }
}
