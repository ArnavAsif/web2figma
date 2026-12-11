const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    const chunkSize = 0x8000;
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, i + chunkSize);
      chunks.push(String.fromCharCode(...slice));
    }
    return btoa(chunks.join(''));
  }

  // Pure JS fallback (for QuickJS / environments without btoa)
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    result += BASE64_CHARS[(triplet >> 18) & 0x3f];
    result += BASE64_CHARS[(triplet >> 12) & 0x3f];
    result += i + 1 < bytes.length ? BASE64_CHARS[(triplet >> 6) & 0x3f] : '=';
    result += i + 2 < bytes.length ? BASE64_CHARS[triplet & 0x3f] : '=';
  }
  return result;
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  if (typeof atob === 'function') {
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  // Pure JS fallback
  const lookup = new Uint8Array(128);
  for (let i = 0; i < BASE64_CHARS.length; i++) {
    lookup[BASE64_CHARS.charCodeAt(i)] = i;
  }
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  const outputLen = Math.floor((cleaned.length * 3) / 4) - padding;
  const output = new Uint8Array(outputLen);
  let outIdx = 0;

  for (let i = 0; i < cleaned.length; i += 4) {
    const c0 = lookup[cleaned.charCodeAt(i)] ?? 0;
    const c1 = lookup[cleaned.charCodeAt(i + 1)] ?? 0;
    const c2 = lookup[cleaned.charCodeAt(i + 2)] ?? 0;
    const c3 = lookup[cleaned.charCodeAt(i + 3)] ?? 0;
    const triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (outIdx < outputLen) output[outIdx++] = (triplet >> 16) & 0xff;
    if (outIdx < outputLen) output[outIdx++] = (triplet >> 8) & 0xff;
    if (outIdx < outputLen) output[outIdx++] = triplet & 0xff;
  }
  return output;
}

export interface ParsedDataUri {
  mimeType: string;
  isBase64: boolean;
  bytes: Uint8Array;
  text?: string;
}

export function parseDataUri(dataUri: string): ParsedDataUri | null {
  const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/i.exec(dataUri.trim());
  if (!match) return null;

  const mimeType = (match[1] || 'application/octet-stream').toLowerCase().trim();
  const isBase64 = Boolean(match[2]);
  const payload = match[3] ?? '';

  if (isBase64) {
    try {
      const bytes = base64ToUint8Array(payload);
      return { mimeType, isBase64: true, bytes };
    } catch {
      return null;
    }
  }

  try {
    const decoded = decodeURIComponent(payload);
    const bytes = new TextEncoder().encode(decoded);
    return { mimeType, isBase64: false, bytes, text: decoded };
  } catch {
    return null;
  }
}

export function createDataUri(mimeType: string, bytes: Uint8Array): string {
  return `data:${mimeType};base64,${uint8ArrayToBase64(bytes)}`;
}
