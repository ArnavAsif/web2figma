import {
  sanitizeSvgMarkup,
  type Paint,
  type RawElementNode,
  type RGBA,
} from '@web2figma/shared-schema';
import { isVisibleColor, parseCssColor, splitTopLevelCommas } from './colorParser.js';

export interface ParsedClipPath {
  kind: 'polygon' | 'circle' | 'ellipse' | 'inset' | 'path';
  /** Solid black SVG shape at (0..width, 0..height) for Figma `isMask = true` vector masking */
  maskSvg: string;
  /** Builds a colored/gradient-filled standalone SVG vector for leaf `clip-path` shapes */
  buildFilledSvg: (fills: Paint[]) => string;
}

function r2(n: number): number {
  return Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
}

function rgbaToCss(color: RGBA, extraOpacity = 1): string {
  const r = Math.round(Math.max(0, Math.min(1, color.r)) * 255);
  const g = Math.round(Math.max(0, Math.min(1, color.g)) * 255);
  const b = Math.round(Math.max(0, Math.min(1, color.b)) * 255);
  const a = Number(Math.max(0, Math.min(1, color.a * extraOpacity)).toFixed(4));
  return a >= 0.999 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`;
}

/**
 * Resolves a CSS length/percentage/keyword coordinate relative to `refSize`.
 */
function resolveCoord(token: string | undefined, refSize: number, fallback: number): number {
  if (!token) return fallback;
  const t = token.trim().toLowerCase();
  if (t === 'left' || t === 'top') return 0;
  if (t === 'right' || t === 'bottom') return refSize;
  if (t === 'center') return refSize / 2;
  if (t.endsWith('%')) {
    const pct = parseFloat(t);
    return Number.isFinite(pct) ? (pct / 100) * refSize : fallback;
  }
  if (t.endsWith('px')) {
    const val = parseFloat(t);
    return Number.isFinite(val) ? val : fallback;
  }
  const num = parseFloat(t);
  return Number.isFinite(num) ? num : fallback;
}

function buildSvgWithFills(
  shapeElement: string,
  width: number,
  height: number,
  fills: Paint[],
): string {
  const w = Math.max(1, r2(width));
  const h = Math.max(1, r2(height));

  // Find topmost visible gradient or solid fill
  const visibleFills = fills.filter((f) => f.visible !== false);
  const lastGradient = [...visibleFills]
    .reverse()
    .find((f) => f.type === 'GRADIENT_LINEAR' || f.type === 'GRADIENT_RADIAL');
  const lastSolid = [...visibleFills].reverse().find((f) => f.type === 'SOLID');

  if (lastGradient && lastGradient.type === 'GRADIENT_LINEAR' && lastGradient.gradientStops.length >= 2) {
    // Reconstruct approximate SVG linearGradient vector from Figma gradientTransform row 0
    const dx = lastGradient.gradientTransform[0][0];
    const dy = lastGradient.gradientTransform[0][1];
    const x1 = r2((0.5 - 0.5 * dx) * 100);
    const y1 = r2((0.5 - 0.5 * dy) * 100);
    const x2 = r2((0.5 + 0.5 * dx) * 100);
    const y2 = r2((0.5 + 0.5 * dy) * 100);
    const stopsXml = lastGradient.gradientStops
      .map(
        (s) =>
          `<stop offset="${r2(s.position * 100)}%" stop-color="${rgbaToCss(s.color, lastGradient.opacity ?? 1)}"/>`,
      )
      .join('');
    return sanitizeSvgMarkup(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g0" x1="${x1}%" y1="${y1}%" x2="${x2}%" y2="${y2}%">${stopsXml}</linearGradient></defs>${shapeElement.replace('FILL_TOKEN', 'url(#g0)')}</svg>`,
    );
  }

  const fillColor =
    lastSolid && lastSolid.type === 'SOLID'
      ? rgbaToCss(lastSolid.color, lastSolid.opacity ?? 1)
      : '#000000';

  return sanitizeSvgMarkup(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${shapeElement.replace('FILL_TOKEN', fillColor)}</svg>`,
  );
}

/**
 * Parses standard CSS `clip-path` geometry (`polygon()`, `circle()`, `ellipse()`, `inset()`, `path()`)
 * into an exact Figma-compatible vector SVG alternative (used either as a standalone VECTOR node for leaf
 * shapes like CSS triangles/chevrons/hexagons, or as a Figma `isMask = true` vector mask for clipped images/frames).
 */
export function parseCssClipPath(
  rawClipPath: string | undefined,
  width: number,
  height: number,
): ParsedClipPath | null {
  if (!rawClipPath) return null;
  const trimmed = rawClipPath.trim();
  if (!trimmed || trimmed === 'none') return null;

  const w = Math.max(1, width);
  const h = Math.max(1, height);

  // 1. polygon([evenodd|nonzero,] x1 y1, x2 y2, ...)
  const polyMatch = /^polygon\(\s*([\s\S]+?)\s*\)$/i.exec(trimmed);
  if (polyMatch && polyMatch[1]) {
    const parts = splitTopLevelCommas(polyMatch[1]);
    let fillRule = 'nonzero';
    let startIdx = 0;
    const firstLower = (parts[0] ?? '').trim().toLowerCase();
    if (firstLower === 'evenodd' || firstLower === 'nonzero') {
      fillRule = firstLower;
      startIdx = 1;
    }

    const points: string[] = [];
    for (let i = startIdx; i < parts.length; i++) {
      const coords = parts[i]!.trim().split(/\s+/).filter(Boolean);
      if (coords.length < 2) continue;
      const x = r2(resolveCoord(coords[0], w, 0));
      const y = r2(resolveCoord(coords[1], h, 0));
      points.push(`${x},${y}`);
    }

    if (points.length >= 3) {
      const shape = `<polygon points="${points.join(' ')}" fill-rule="${fillRule}" fill="FILL_TOKEN"/>`;
      return {
        kind: 'polygon',
        maskSvg: buildSvgWithFills(shape, w, h, []),
        buildFilledSvg: (fills) => buildSvgWithFills(shape, w, h, fills),
      };
    }
  }

  // 2. circle([radius] [at cx cy])
  const circleMatch = /^circle\(\s*([\s\S]*?)\s*\)$/i.exec(trimmed);
  if (circleMatch) {
    const body = (circleMatch[1] ?? '').trim();
    const [radPartRaw, posPartRaw] = body.split(/\s+at\s+/i);
    const posTokens = (posPartRaw ?? '').trim().split(/\s+/).filter(Boolean);
    const cx = r2(resolveCoord(posTokens[0], w, w / 2));
    const cy = r2(resolveCoord(posTokens[1], h, h / 2));

    const radTok = (radPartRaw ?? '').trim().toLowerCase();
    const refDiag = Math.hypot(w, h) / Math.SQRT2;
    let radius: number;
    if (!radTok || radTok === 'closest-side') {
      radius = Math.min(cx, w - cx, cy, h - cy);
    } else if (radTok === 'farthest-side') {
      radius = Math.max(cx, w - cx, cy, h - cy);
    } else {
      radius = resolveCoord(radTok, refDiag, Math.min(w, h) / 2);
    }
    radius = Math.max(0.5, r2(radius));

    const shape = `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="FILL_TOKEN"/>`;
    return {
      kind: 'circle',
      maskSvg: buildSvgWithFills(shape, w, h, []),
      buildFilledSvg: (fills) => buildSvgWithFills(shape, w, h, fills),
    };
  }

  // 3. ellipse([rx ry] [at cx cy])
  const ellipseMatch = /^ellipse\(\s*([\s\S]*?)\s*\)$/i.exec(trimmed);
  if (ellipseMatch) {
    const body = (ellipseMatch[1] ?? '').trim();
    const [radPartRaw, posPartRaw] = body.split(/\s+at\s+/i);
    const posTokens = (posPartRaw ?? '').trim().split(/\s+/).filter(Boolean);
    const cx = r2(resolveCoord(posTokens[0], w, w / 2));
    const cy = r2(resolveCoord(posTokens[1], h, h / 2));
    const radTokens = (radPartRaw ?? '').trim().split(/\s+/).filter(Boolean);
    const rx = Math.max(0.5, r2(resolveCoord(radTokens[0], w, w / 2)));
    const ry = Math.max(0.5, r2(resolveCoord(radTokens[1] ?? radTokens[0], h, h / 2)));

    const shape = `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="FILL_TOKEN"/>`;
    return {
      kind: 'ellipse',
      maskSvg: buildSvgWithFills(shape, w, h, []),
      buildFilledSvg: (fills) => buildSvgWithFills(shape, w, h, fills),
    };
  }

  // 4. inset(top [right [bottom [left]]] [round r])
  const insetMatch = /^inset\(\s*([\s\S]+?)\s*\)$/i.exec(trimmed);
  if (insetMatch && insetMatch[1]) {
    const [boxPartRaw, roundPartRaw] = insetMatch[1].split(/\s+round\s+/i);
    const boxTokens = (boxPartRaw ?? '').trim().split(/\s+/).filter(Boolean);
    if (boxTokens.length >= 1) {
      const top = resolveCoord(boxTokens[0], h, 0);
      const right = resolveCoord(boxTokens[1] ?? boxTokens[0], w, 0);
      const bottom = resolveCoord(boxTokens[2] ?? boxTokens[0], h, 0);
      const left = resolveCoord(boxTokens[3] ?? boxTokens[1] ?? boxTokens[0], w, 0);
      const rxVal = roundPartRaw ? resolveCoord(roundPartRaw.trim().split(/\s+/)[0], Math.min(w, h), 0) : 0;
      const rw = Math.max(0.5, r2(w - left - right));
      const rh = Math.max(0.5, r2(h - top - bottom));
      const radAttr = rxVal > 0 ? ` rx="${r2(rxVal)}" ry="${r2(rxVal)}"` : '';
      const shape = `<rect x="${r2(left)}" y="${r2(top)}" width="${rw}" height="${rh}"${radAttr} fill="FILL_TOKEN"/>`;
      return {
        kind: 'inset',
        maskSvg: buildSvgWithFills(shape, w, h, []),
        buildFilledSvg: (fills) => buildSvgWithFills(shape, w, h, fills),
      };
    }
  }

  // 5. path("M ...")
  const pathMatch = /^path\(\s*(?:(?:evenodd|nonzero)\s*,\s*)?["']([^"']+)["']\s*\)$/i.exec(trimmed);
  if (pathMatch && pathMatch[1]) {
    const d = pathMatch[1].trim();
    if (d.length > 0) {
      const shape = `<path d="${d.replace(/"/g, '')}" fill="FILL_TOKEN"/>`;
      return {
        kind: 'path',
        maskSvg: buildSvgWithFills(shape, w, h, []),
        buildFilledSvg: (fills) => buildSvgWithFills(shape, w, h, fills),
      };
    }
  }

  return null;
}

/**
 * Detects classic CSS border triangles (`width: 0; height: 0` with 1 colored border side + 2 transparent
 * adjacent border sides) and generates an exact crisp Figma-compatible SVG triangle vector!
 */
export function detectCssBorderTriangle(raw: RawElementNode): string | null {
  if (raw.children.length > 0 || raw.text?.trim()) return null;
  if (isVisibleColor(parseCssColor(raw.visual.backgroundColor))) return null;

  const { borderTop, borderRight, borderBottom, borderLeft } = raw.visual;
  const tw = borderTop.style !== 'none' && borderTop.style !== 'hidden' ? borderTop.width : 0;
  const rw = borderRight.style !== 'none' && borderRight.style !== 'hidden' ? borderRight.width : 0;
  const bw = borderBottom.style !== 'none' && borderBottom.style !== 'hidden' ? borderBottom.width : 0;
  const lw = borderLeft.style !== 'none' && borderLeft.style !== 'hidden' ? borderLeft.width : 0;

  const w = raw.geometry.width;
  const h = raw.geometry.height;
  if (w < 2 || h < 2) return null;

  // Inner content box must be ~0x0 (total box equals sum of opposite borders)
  if (Math.abs(w - (lw + rw)) > 1.5 || Math.abs(h - (tw + bw)) > 1.5) return null;

  const topC = tw > 0 ? parseCssColor(borderTop.color) : null;
  const rightC = rw > 0 ? parseCssColor(borderRight.color) : null;
  const bottomC = bw > 0 ? parseCssColor(borderBottom.color) : null;
  const leftC = lw > 0 ? parseCssColor(borderLeft.color) : null;

  const visibleCount = [topC, rightC, bottomC, leftC].filter(isVisibleColor).length;
  if (visibleCount !== 1) return null;

  let points = '';
  let color: RGBA | null = null;

  if (isVisibleColor(topC) && lw > 0 && rw > 0) {
    // Downward-pointing triangle (border-top colored)
    points = `0,0 ${r2(w)},0 ${r2(lw)},${r2(tw)}`;
    color = topC;
  } else if (isVisibleColor(bottomC) && lw > 0 && rw > 0) {
    // Upward-pointing triangle (border-bottom colored)
    points = `0,${r2(h)} ${r2(w)},${r2(h)} ${r2(lw)},${r2(h - bw)}`;
    color = bottomC;
  } else if (isVisibleColor(leftC) && tw > 0 && bw > 0) {
    // Right-pointing triangle (border-left colored)
    points = `0,0 0,${r2(h)} ${r2(lw)},${r2(tw)}`;
    color = leftC;
  } else if (isVisibleColor(rightC) && tw > 0 && bw > 0) {
    // Left-pointing triangle (border-right colored)
    points = `${r2(w)},0 ${r2(w)},${r2(h)} ${r2(w - rw)},${r2(tw)}`;
    color = rightC;
  }

  if (!points || !color) return null;

  return sanitizeSvgMarkup(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${r2(w)}" height="${r2(h)}" viewBox="0 0 ${r2(w)} ${r2(h)}"><polygon points="${points}" fill="${rgbaToCss(color)}"/></svg>`,
  );
}
