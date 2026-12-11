const DANGEROUS_PROTOCOLS = ['javascript:', 'vbscript:', 'file:'];

/**
 * Validates and sanitizes URLs so dangerous schemes are never stored or followed.
 */
export function sanitizeUrl(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;

  const lower = trimmed.toLowerCase();
  for (const proto of DANGEROUS_PROTOCOLS) {
    if (lower.startsWith(proto)) {
      return undefined;
    }
  }

  // Allow safe data URIs only for images (never text/html or scripts)
  if (lower.startsWith('data:')) {
    if (
      lower.startsWith('data:image/png;') ||
      lower.startsWith('data:image/jpeg;') ||
      lower.startsWith('data:image/jpg;') ||
      lower.startsWith('data:image/gif;') ||
      lower.startsWith('data:image/webp;') ||
      lower.startsWith('data:image/svg+xml;') ||
      lower.startsWith('data:image/svg+xml,')
    ) {
      return trimmed;
    }
    return undefined;
  }

  if (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('blob:http://') ||
    lower.startsWith('blob:https://') ||
    lower.startsWith('/') ||
    lower.startsWith('#')
  ) {
    return trimmed;
  }

  return undefined;
}

/**
 * Strips script tags, foreignObject elements, event handlers, and javascript: hrefs
 * from SVG markup so untrusted website SVGs cannot inject scripts.
 */
export function sanitizeSvgMarkup(rawSvg: string): string {
  if (!rawSvg) return '';
  let svg = rawSvg.trim();

  // Remove <script>...</script> and self-closing <script/>
  svg = svg.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  svg = svg.replace(/<script\b[^>]*\/>/gi, '');

  // Remove <foreignObject>...</foreignObject> (can embed arbitrary HTML/JS)
  svg = svg.replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject>/gi, '');

  // Remove inline event handlers (onload=, onclick=, onerror=, etc.)
  svg = svg.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Neutralize javascript: or vbscript: in href / xlink:href
  svg = svg.replace(
    /((?:xlink:)?href\s*=\s*["'])\s*(?:javascript|vbscript|data:text\/html)[^"']*["']/gi,
    '$1#"',
  );

  // Ensure xmlns is present on root <svg> for Figma's createNodeFromSvg
  if (/<svg\b/i.test(svg) && !/<svg\b[^>]*\bxmlns=/i.test(svg)) {
    svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }

  return svg;
}

/**
 * Cleans layer names for Figma's layers panel.
 */
export function sanitizeLayerName(name: string, fallback = 'Layer'): string {
  const cleaned = name
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Normalizes extracted text while preserving intentional newlines.
 */
export function sanitizeText(text: string): string {
  return text.split('\0').join('').replace(/\r\n/g, '\n');
}

/**
 * Guards against ZIP path traversal attacks (Zip Slip).
 * Accepts only safe relative POSIX-style paths like "design.json", "metadata.json", or "assets/img-001.png".
 */
export function isSafeZipPath(entryPath: string): boolean {
  if (!entryPath || entryPath.length > 260) return false;
  if (entryPath.includes('\0')) return false;
  // Normalize backslashes for check
  const normalized = entryPath.replace(/\\/g, '/');
  if (normalized.startsWith('/') || normalized.startsWith('~')) return false;
  // Disallow Windows drive letters e.g. C:/
  if (/^[a-zA-Z]:/.test(normalized)) return false;

  const segments = normalized.split('/');
  for (const seg of segments) {
    if (seg === '..' || seg === '.') return false;
  }

  return true;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Recursively strips prototype-pollution keys from untrusted JSON objects.
 */
export function stripDangerousKeys<T>(input: T): T {
  if (input === null || typeof input !== 'object') {
    return input;
  }
  if (Array.isArray(input)) {
    return input.map((item) => stripDangerousKeys(item)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    clean[key] = stripDangerousKeys(value);
  }
  return clean as T;
}
