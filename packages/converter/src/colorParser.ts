import type { GradientPaint, GradientStop, RGBA } from '@web2figma/shared-schema';

const NAMED_COLORS: Record<string, string> = {
  transparent: '#00000000',
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  gray: '#808080',
  grey: '#808080',
  silver: '#c0c0c0',
  maroon: '#800000',
  olive: '#808000',
  lime: '#00ff00',
  aqua: '#00ffff',
  teal: '#008080',
  navy: '#000080',
  fuchsia: '#ff00ff',
  purple: '#800080',
  orange: '#ffa500',
  pink: '#ffc0cb',
  indigo: '#4b0082',
  violet: '#ee82ee',
  gold: '#ffd700',
  coral: '#ff7f50',
  salmon: '#fa8072',
  tomato: '#ff6347',
  crimson: '#dc143c',
  turquoise: '#40e0d0',
  skyblue: '#87ceeb',
  steelblue: '#4682b4',
  slategray: '#708090',
  darkgray: '#a9a9a9',
  lightgray: '#d3d3d3',
  whitesmoke: '#f5f5f5',
  ivory: '#fffff0',
  beige: '#f5f5dc',
};

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function parseAlpha(val: string | undefined): number {
  if (!val) return 1;
  const trimmed = val.trim();
  if (trimmed.endsWith('%')) {
    return clamp01(parseFloat(trimmed) / 100);
  }
  return clamp01(parseFloat(trimmed));
}

function hslToRgb(hDeg: number, sPct: number, lPct: number): { r: number; g: number; b: number } {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const s = clamp01(sPct / 100);
  const l = clamp01(lPct / 100);

  if (s === 0) {
    return { r: l, g: l, b: l };
  }

  const hue2rgb = (p: number, q: number, t: number): number => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: hue2rgb(p, q, h + 1 / 3),
    g: hue2rgb(p, q, h),
    b: hue2rgb(p, q, h - 1 / 3),
  };
}

function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308
    ? 12.92 * clamped
    : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

/**
 * Exact Björn Ottosson OKLab -> sRGB conversion (used by Tailwind CSS v4 & modern Chrome CSSOM).
 */
function oklabToSrgb(L: number, a: number, b: number): { r: number; g: number; b: number } {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const rLin = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return {
    r: clamp01(linearToSrgb(rLin)),
    g: clamp01(linearToSrgb(gLin)),
    b: clamp01(linearToSrgb(bLin)),
  };
}

function parseAngleDegToken(token: string): number {
  const val = parseFloat(token);
  if (!Number.isFinite(val)) return 0;
  if (token.endsWith('turn')) return val * 360;
  if (token.endsWith('rad')) return (val * 180) / Math.PI;
  if (token.endsWith('grad')) return val * 0.9;
  return val;
}

/**
 * Parses a CSS color string into Figma-normalized RGBA (0..1 per channel).
 * Supports hex, rgb/rgba, CSS Color 4 space/slash syntax, hsl/hsla, oklab, oklch, color(srgb), and named colors.
 */
export function parseCssColor(raw: string | undefined): RGBA | null {
  if (!raw) return null;
  let str = raw.trim().toLowerCase();
  if (!str || str === 'none' || str === 'inherit' || str === 'initial' || str === 'unset') {
    return null;
  }

  if (str in NAMED_COLORS) {
    str = NAMED_COLORS[str]!;
  }

  // Hex formats: #rgb, #rgba, #rrggbb, #rrggbbaa
  if (str.startsWith('#')) {
    const hex = str.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0]! + hex[0]!, 16) / 255;
      const g = parseInt(hex[1]! + hex[1]!, 16) / 255;
      const b = parseInt(hex[2]! + hex[2]!, 16) / 255;
      const a = hex.length === 4 ? parseInt(hex[3]! + hex[3]!, 16) / 255 : 1;
      if ([r, g, b, a].some(Number.isNaN)) return null;
      return { r: clamp01(r), g: clamp01(g), b: clamp01(b), a: clamp01(a) };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16) / 255;
      const g = parseInt(hex.slice(2, 4), 16) / 255;
      const b = parseInt(hex.slice(4, 6), 16) / 255;
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      if ([r, g, b, a].some(Number.isNaN)) return null;
      return { r: clamp01(r), g: clamp01(g), b: clamp01(b), a: clamp01(a) };
    }
    return null;
  }

  // rgb() / rgba() (comma or space/slash CSS Color 4)
  const rgbMatch = /^rgba?\(([^)]+)\)$/.exec(str);
  if (rgbMatch && rgbMatch[1]) {
    const body = rgbMatch[1].trim();
    const slashParts = body.split('/');
    const channelParts = slashParts[0]!
      .replace(/,/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    if (channelParts.length >= 3) {
      const parseChannel = (token: string): number => {
        if (token.endsWith('%')) {
          return clamp01(parseFloat(token) / 100);
        }
        return clamp01(parseFloat(token) / 255);
      };
      const r = parseChannel(channelParts[0]!);
      const g = parseChannel(channelParts[1]!);
      const b = parseChannel(channelParts[2]!);
      const alphaToken = slashParts[1] ?? channelParts[3];
      const a = parseAlpha(alphaToken);
      return { r, g, b, a };
    }
  }

  // hsl() / hsla()
  const hslMatch = /^hsla?\(([^)]+)\)$/.exec(str);
  if (hslMatch && hslMatch[1]) {
    const body = hslMatch[1].trim();
    const slashParts = body.split('/');
    const parts = slashParts[0]!
      .replace(/,/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length >= 3) {
      const hue = parseAngleDegToken(parts[0]!);
      const s = parseFloat(parts[1]!);
      const l = parseFloat(parts[2]!);
      const rgb = hslToRgb(hue, s, l);
      const alphaToken = slashParts[1] ?? parts[3];
      return { ...rgb, a: parseAlpha(alphaToken) };
    }
  }

  // oklab(L a b [/ alpha]) — Tailwind v4 computed color format
  const oklabMatch = /^oklab\(([^)]+)\)$/.exec(str);
  if (oklabMatch && oklabMatch[1]) {
    const body = oklabMatch[1].trim();
    const slashParts = body.split('/');
    const parts = slashParts[0]!.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 3) {
      const parseL = (t: string) => (t.endsWith('%') ? parseFloat(t) / 100 : parseFloat(t));
      const parseAB = (t: string) => (t.endsWith('%') ? (parseFloat(t) / 100) * 0.4 : parseFloat(t));
      const L = parseL(parts[0]!);
      const a = parseAB(parts[1]!);
      const b = parseAB(parts[2]!);
      if ([L, a, b].every(Number.isFinite)) {
        const rgb = oklabToSrgb(L, a, b);
        return { ...rgb, a: parseAlpha(slashParts[1]) };
      }
    }
  }

  // oklch(L C H [/ alpha]) — Tailwind v4 computed color format
  const oklchMatch = /^oklch\(([^)]+)\)$/.exec(str);
  if (oklchMatch && oklchMatch[1]) {
    const body = oklchMatch[1].trim();
    const slashParts = body.split('/');
    const parts = slashParts[0]!.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 3) {
      const L = parts[0]!.endsWith('%') ? parseFloat(parts[0]!) / 100 : parseFloat(parts[0]!);
      const C = parts[1]!.endsWith('%') ? (parseFloat(parts[1]!) / 100) * 0.4 : parseFloat(parts[1]!);
      const Hdeg = parts[2] === 'none' ? 0 : parseAngleDegToken(parts[2]!);
      if ([L, C, Hdeg].every(Number.isFinite)) {
        const rad = (Hdeg * Math.PI) / 180;
        const rgb = oklabToSrgb(L, C * Math.cos(rad), C * Math.sin(rad));
        return { ...rgb, a: parseAlpha(slashParts[1]) };
      }
    }
  }

  // color(srgb r g b [/ alpha]) or color(display-p3 r g b [/ alpha])
  const colorFnMatch = /^color\(\s*(srgb|srgb-linear|display-p3)\s+([^)]+)\)$/.exec(str);
  if (colorFnMatch && colorFnMatch[2]) {
    const space = colorFnMatch[1];
    const slashParts = colorFnMatch[2].trim().split('/');
    const parts = slashParts[0]!.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 3) {
      const parseC = (t: string) => (t.endsWith('%') ? parseFloat(t) / 100 : parseFloat(t));
      let r = parseC(parts[0]!);
      let g = parseC(parts[1]!);
      let b = parseC(parts[2]!);
      if ([r, g, b].every(Number.isFinite)) {
        if (space === 'srgb-linear') {
          r = linearToSrgb(r);
          g = linearToSrgb(g);
          b = linearToSrgb(b);
        }
        return { r: clamp01(r), g: clamp01(g), b: clamp01(b), a: parseAlpha(slashParts[1]) };
      }
    }
  }

  return null;
}

export function isVisibleColor(color: RGBA | null): color is RGBA {
  return color !== null && color.a > 0.001;
}

/**
 * Splits a CSS argument list by top-level commas (respecting parentheses).
 */
export function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function parseDirectionAngleDeg(token: string): number | null {
  const t = token.trim().toLowerCase();
  const degMatch = /^(-?[\d.]+)(deg|rad|turn|grad)$/.exec(t);
  if (degMatch) {
    const val = parseFloat(degMatch[1]!);
    const unit = degMatch[2];
    if (unit === 'deg') return val;
    if (unit === 'turn') return val * 360;
    if (unit === 'rad') return (val * 180) / Math.PI;
    if (unit === 'grad') return val * 0.9;
  }

  if (t.startsWith('to ')) {
    const dir = t.slice(3).trim();
    switch (dir) {
      case 'top':
        return 0;
      case 'top right':
      case 'right top':
        return 45;
      case 'right':
        return 90;
      case 'bottom right':
      case 'right bottom':
        return 135;
      case 'bottom':
        return 180;
      case 'bottom left':
      case 'left bottom':
        return 225;
      case 'left':
        return 270;
      case 'top left':
      case 'left top':
        return 315;
    }
  }
  return null;
}

/**
 * Converts a CSS linear-gradient angle (0deg = bottom->top, 90deg = left->right,
 * 135deg = top-left->bottom-right, 180deg = top->bottom) into Figma's exact 2x3
 * normalized `gradientTransform` matrix (mapping Node UV (u,v) -> gradient axis g in [0,1]).
 */
function cssAngleToFigmaMatrix(angleDeg: number): [[number, number, number], [number, number, number]] {
  const rad = (angleDeg * Math.PI) / 180;
  // Direction vector along which gradient progresses from 0% -> 100% in screen coords (+X right, +Y down)
  const dx = Math.sin(rad);
  const dy = -Math.cos(rad);
  const tx = 0.5 - 0.5 * dx - 0.5 * dy;
  const ty = 0.5 + 0.5 * dy - 0.5 * dx;
  return [
    [Number(dx.toFixed(6)), Number(dy.toFixed(6)), Number(tx.toFixed(6))],
    [Number((-dy).toFixed(6)), Number(dx.toFixed(6)), Number(ty.toFixed(6))],
  ];
}

function parseColorStops(tokens: string[]): GradientStop[] {
  const rawStops: Array<{ color: RGBA; position?: number }> = [];

  for (const token of tokens) {
    const trimmed = token.trim();
    if (!trimmed) continue;

    // Try extracting trailing percentage e.g. "rgba(0,0,0,0.5) 45%"
    const pctMatch = /^(.*?)\s+(-?[\d.]+%)\s*$/.exec(trimmed);
    if (pctMatch) {
      const color = parseCssColor(pctMatch[1]);
      if (color) {
        rawStops.push({ color, position: clamp01(parseFloat(pctMatch[2]!) / 100) });
        continue;
      }
    }

    // Try extracting trailing angle stop for conic-gradient e.g. "#ff0000 90deg" or "#00ff00 0.5turn"
    const angleMatch = /^(.*?)\s+(-?[\d.]+(?:deg|turn|rad|grad))\s*$/i.exec(trimmed);
    if (angleMatch) {
      const color = parseCssColor(angleMatch[1]);
      if (color) {
        const deg = parseAngleDegToken(angleMatch[2]!.toLowerCase());
        rawStops.push({ color, position: clamp01(deg / 360) });
        continue;
      }
    }

    // Try extracting trailing px (approximate as undefined to evenly distribute)
    const pxMatch = /^(.*?)\s+(-?[\d.]+px)\s*$/.exec(trimmed);
    if (pxMatch) {
      const color = parseCssColor(pxMatch[1]);
      if (color) {
        rawStops.push({ color });
        continue;
      }
    }

    const color = parseCssColor(trimmed);
    if (color) {
      rawStops.push({ color });
    }
  }

  if (rawStops.length < 2) return [];

  // Fill implicit start/end positions and interpolate missing positions
  if (rawStops[0]!.position === undefined) rawStops[0]!.position = 0;
  if (rawStops[rawStops.length - 1]!.position === undefined) {
    rawStops[rawStops.length - 1]!.position = 1;
  }

  let lastDefinedIdx = 0;
  for (let i = 1; i < rawStops.length; i++) {
    if (rawStops[i]!.position !== undefined) {
      const gapCount = i - lastDefinedIdx;
      if (gapCount > 1) {
        const startPos = rawStops[lastDefinedIdx]!.position!;
        const endPos = rawStops[i]!.position!;
        for (let k = 1; k < gapCount; k++) {
          rawStops[lastDefinedIdx + k]!.position =
            startPos + ((endPos - startPos) * k) / gapCount;
        }
      }
      lastDefinedIdx = i;
    }
  }

  return rawStops.map((s) => ({
    position: clamp01(s.position ?? 0),
    color: s.color,
  }));
}

/**
 * Detects a repeating pixel-pattern `repeating-linear-gradient(...)` (e.g. `0px, 3px, 3px, 6px`)
 * used to draw custom CSS dashed/dotted divider lines via `background-size: 100% 1px; background-position: bottom;`.
 * Returns an exact Figma DASHED Stroke when matched, and prevents tiny repeating px patterns from
 * stretching into giant full-box gradient washes!
 */
export function parseRepeatingGradientDashedBorder(
  backgroundImage: string | undefined,
  backgroundSize: string | undefined,
  backgroundPosition: string | undefined,
): import('@web2figma/shared-schema').Stroke | null {
  if (!backgroundImage || !/repeating-linear-gradient\(/i.test(backgroundImage)) return null;

  // Use balanced-parenthesis extraction so nested rgba(...)/rgb(...) inside stops never truncate early!
  const layers = splitTopLevelCommas(backgroundImage);
  let inner: string | null = null;
  for (const layer of layers) {
    const trimmed = layer.trim();
    const m = /^repeating-linear-gradient\(([\s\S]+)\)$/i.exec(trimmed);
    if (m && m[1]) {
      inner = m[1];
      break;
    }
  }
  if (!inner) return null;

  const args = splitTopLevelCommas(inner);
  if (args.length < 3) return null;

  let angleDeg = 180;
  let stopStartIdx = 0;
  const maybeAngle = parseDirectionAngleDeg(args[0]!);
  if (maybeAngle !== null) {
    angleDeg = maybeAngle;
    stopStartIdx = 1;
  }

  // Extract visible stop color and px dash/gap lengths
  let dashColor: RGBA | null = null;
  const pxStops: Array<{ color: RGBA; px: number }> = [];
  for (const tok of args.slice(stopStartIdx)) {
    const pxMatch = /^(.*?)\s+(-?[\d.]+)px\s*$/i.exec(tok.trim());
    if (!pxMatch) continue;
    const c = parseCssColor(pxMatch[1]);
    const pxVal = parseFloat(pxMatch[2]!);
    if (c && Number.isFinite(pxVal)) {
      pxStops.push({ color: c, px: pxVal });
      if (!dashColor && isVisibleColor(c)) dashColor = c;
    }
  }

  if (!dashColor || pxStops.length < 2) return null;
  const maxStopPx = Math.max(...pxStops.map((s) => s.px));
  if (maxStopPx <= 0 || maxStopPx > 40) return null;

  // Determine dash & gap lengths
  const firstTransparent = pxStops.find((s) => !isVisibleColor(s.color));
  const dashLen = Math.max(1, Math.round(firstTransparent?.px ?? maxStopPx / 2));
  const gapLen = Math.max(1, Math.round(Math.max(1, maxStopPx - dashLen)));

  // Check background-size & background-position for a thin border line (<= 4px tall or wide)
  const sizeParts = (backgroundSize || '').trim().toLowerCase().split(/\s+/);
  const posLower = (backgroundPosition || '').trim().toLowerCase();
  const normAngle = ((angleDeg % 360) + 360) % 360;
  const isHorizontalLine =
    normAngle === 90 || normAngle === 270 || (sizeParts[1] && /^[\d.]+px$/.test(sizeParts[1]) && parseFloat(sizeParts[1]) <= 4);

  if (isHorizontalLine) {
    const lineH =
      sizeParts[1] && /^[\d.]+px$/.test(sizeParts[1]) ? Math.max(1, parseFloat(sizeParts[1])) : 1;
    const isTop = posLower.includes('top') || posLower.endsWith(' 0%') || posLower.endsWith(' 0px');
    return {
      color: dashColor,
      weight: lineH,
      topWeight: isTop ? lineH : 0,
      rightWeight: 0,
      bottomWeight: isTop ? 0 : lineH,
      leftWeight: 0,
      align: 'INSIDE',
      style: 'DASHED',
      dashPattern: [dashLen, gapLen],
    };
  }

  const lineW =
    sizeParts[0] && /^[\d.]+px$/.test(sizeParts[0]) ? Math.max(1, parseFloat(sizeParts[0])) : 1;
  const isRight = posLower.includes('right') || posLower.startsWith('100%');
  return {
    color: dashColor,
    weight: lineW,
    topWeight: 0,
    rightWeight: isRight ? lineW : 0,
    bottomWeight: 0,
    leftWeight: isRight ? 0 : lineW,
    align: 'INSIDE',
    style: 'DASHED',
    dashPattern: [dashLen, gapLen],
  };
}

/**
 * Parses a single CSS gradient token (`linear-gradient(...)` or `radial-gradient(...)`).
 */
export function parseSingleCssGradient(layer: string): GradientPaint | null {
  const trimmed = layer.trim();
  const linearMatch = /^(repeating-)?linear-gradient\(([\s\S]+)\)$/i.exec(trimmed);
  if (linearMatch && linearMatch[2]) {
    const isRepeating = Boolean(linearMatch[1]);
    const args = splitTopLevelCommas(linearMatch[2]);
    if (args.length < 2) return null;

    // Never stretch tiny repeating px patterns (e.g. `repeating-linear-gradient(90deg, ... 3px, ... 6px)`
    // used for custom 1px dotted borders!) into giant full-box gradient fills!
    if (isRepeating) {
      const pxVals = args
        .map((a) => /(-?[\d.]+)px\s*$/i.exec(a.trim()))
        .filter(Boolean)
        .map((m) => parseFloat(m![1]!))
        .filter(Number.isFinite);
      if (pxVals.length >= 2 && Math.max(...pxVals) <= 40) {
        return null;
      }
    }

    let angleDeg = 180; // CSS default is top -> bottom
    let stopStartIdx = 0;
    const maybeAngle = parseDirectionAngleDeg(args[0]!);
    if (maybeAngle !== null) {
      angleDeg = maybeAngle;
      stopStartIdx = 1;
    }

    const stops = parseColorStops(args.slice(stopStartIdx));
    if (stops.length >= 2) {
      return {
        type: 'GRADIENT_LINEAR',
        gradientStops: stops,
        gradientTransform: cssAngleToFigmaMatrix(angleDeg),
        visible: true,
      };
    }
  }

  const radialMatch = /^(?:repeating-)?radial-gradient\(([\s\S]+)\)$/i.exec(trimmed);
  if (radialMatch && radialMatch[1]) {
    const args = splitTopLevelCommas(radialMatch[1]);
    if (args.length < 2) return null;

    // Skip shape/position descriptor if first arg is not a color
    const firstIsColor = parseCssColor(args[0]!.split(/\s+/)[0]) !== null;
    const stops = parseColorStops(firstIsColor ? args : args.slice(1));
    if (stops.length >= 2) {
      return {
        type: 'GRADIENT_RADIAL',
        gradientStops: stops,
        gradientTransform: [
          [1, 0, 0],
          [0, 1, 0],
        ],
        visible: true,
      };
    }
  }

  // conic-gradient([from angle] [at cx cy], stop1, stop2, ...) -> Native Figma GRADIENT_ANGULAR!
  const conicMatch = /^(?:repeating-)?conic-gradient\(([\s\S]+)\)$/i.exec(trimmed);
  if (conicMatch && conicMatch[1]) {
    const args = splitTopLevelCommas(conicMatch[1]);
    if (args.length < 2) return null;

    let fromAngleDeg = 0;
    let stopStartIdx = 0;
    const firstArg = args[0]!.trim().toLowerCase();
    if (firstArg.startsWith('from ') || firstArg.startsWith('at ')) {
      const fromMatch = /from\s+(-?[\d.]+(?:deg|rad|turn|grad))/i.exec(firstArg);
      if (fromMatch && fromMatch[1]) {
        fromAngleDeg = parseAngleDegToken(fromMatch[1]);
      }
      stopStartIdx = 1;
    }

    const stops = parseColorStops(args.slice(stopStartIdx));
    if (stops.length >= 2) {
      return {
        type: 'GRADIENT_ANGULAR',
        gradientStops: stops,
        gradientTransform: cssAngleToFigmaMatrix(fromAngleDeg),
        visible: true,
      };
    }
  }

  return null;
}

/**
 * Parses the first supported CSS linear-gradient() or radial-gradient() from a background-image string.
 */
export function parseCssGradient(backgroundImage: string | undefined): GradientPaint | null {
  if (!backgroundImage || backgroundImage === 'none') return null;

  const layers = splitTopLevelCommas(backgroundImage);
  for (const layer of layers) {
    const parsed = parseSingleCssGradient(layer);
    if (parsed) return parsed;
  }

  return null;
}

/**
 * Parses ALL CSS background-image layers (gradients + url() images) in Figma bottom-to-top fill order.
 * CSS specifies the topmost layer first, whereas Figma paints index 0 at the bottom and last index on top.
 */
export function parseCssBackgroundLayers(
  backgroundImage: string | undefined,
): Array<{ kind: 'gradient'; paint: GradientPaint } | { kind: 'url'; url: string; urlIndex: number }> {
  if (!backgroundImage || backgroundImage === 'none') return [];

  const layers = splitTopLevelCommas(backgroundImage);
  const parsedTopToBottom: Array<
    { kind: 'gradient'; paint: GradientPaint } | { kind: 'url'; url: string; urlIndex: number }
  > = [];
  let urlIndex = 0;

  for (const layer of layers) {
    const trimmed = layer.trim();
    if (!trimmed || trimmed === 'none') continue;

    const grad = parseSingleCssGradient(trimmed);
    if (grad) {
      parsedTopToBottom.push({ kind: 'gradient', paint: grad });
      continue;
    }

    const urlMatch = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"'\s]+))\s*\)/i.exec(trimmed);
    const url = urlMatch?.[1] ?? urlMatch?.[2] ?? urlMatch?.[3];
    if (url) {
      parsedTopToBottom.push({ kind: 'url', url: url.trim(), urlIndex });
      urlIndex += 1;
    }
  }

  // Reverse so CSS bottom layer becomes Figma fills[0] and CSS top layer paints last on top
  return parsedTopToBottom.reverse();
}

/**
 * Extracts all url(...) references from a CSS background-image property.
 */
export function extractCssBackgroundUrls(backgroundImage: string | undefined): string[] {
  if (!backgroundImage || backgroundImage === 'none') return [];
  const urls: string[] = [];
  const regex = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"'\s]+))\s*\)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(backgroundImage)) !== null) {
    const url = match[1] ?? match[2] ?? match[3];
    if (url) urls.push(url.trim());
  }
  return urls;
}
