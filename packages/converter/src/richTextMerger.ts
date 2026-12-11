import {
  sanitizeText,
  type CaptureOptions,
  type RawElementNode,
  type TextStyleRange,
} from '@web2figma/shared-schema';
import { isVisibleColor, parseCssColor } from './colorParser.js';
import { mapTypography } from './typographyMapper.js';

const RICH_TEXT_CONTAINER_TAGS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'blockquote',
  'figcaption',
  'label',
  'dd',
  'dt',
]);

const INLINE_TEXT_TAGS = new Set([
  '#text',
  'span',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'ins',
  'a',
  'code',
  'small',
  'mark',
  'sub',
  'sup',
  'abbr',
  'cite',
  'time',
  'q',
  'br',
]);

function hasBoxChrome(node: RawElementNode): boolean {
  // Elements using `background-clip: text` apply their gradient/bg to the TEXT glyphs, NOT a container box!
  const isTextClip = (node.visual.backgroundClip ?? '').trim().toLowerCase() === 'text';
  if (!isTextClip) {
    if (isVisibleColor(parseCssColor(node.visual.backgroundColor))) return true;
    if (node.visual.backgroundImage && node.visual.backgroundImage !== 'none') return true;
  } else {
    // Keep gradient-clipped inline spans (like `<span>Delivered.</span>`) as distinct TEXT nodes
    // so Figma can apply a true GRADIENT_LINEAR fill directly to that span's text!
    if (node.visual.backgroundImage && node.visual.backgroundImage !== 'none') return true;
  }
  if (node.visual.boxShadow && node.visual.boxShadow !== 'none') return true;
  const borders = [
    node.visual.borderTop,
    node.visual.borderRight,
    node.visual.borderBottom,
    node.visual.borderLeft,
  ];
  for (const b of borders) {
    if (b.width > 0 && b.style !== 'none' && b.style !== 'hidden') return true;
  }
  const pad = node.geometry.padding;
  if (pad.left > 4 || pad.right > 4 || pad.top > 2 || pad.bottom > 2) return true;
  return false;
}

function isPureInlineSubtree(node: RawElementNode): boolean {
  const tag = node.tag.toLowerCase();
  if (!INLINE_TEXT_TAGS.has(tag)) return false;
  if (node.media || node.backgroundAssetId) return false;
  if (tag !== '#text' && tag !== 'br') {
    const disp = node.layout.display.toLowerCase();
    if (disp !== 'inline' && disp !== 'contents') return false;
    if (hasBoxChrome(node)) return false;
  }
  for (const child of node.children) {
    if (!isPureInlineSubtree(child)) return false;
  }
  return true;
}

export interface ConsolidatedRichText {
  text: string;
  runs: TextStyleRange[];
}

/**
 * Checks whether a block text container (e.g. `<p>Hello <strong>world</strong> and <a href="#">more</a></p>`)
 * can be consolidated into ONE editable Figma TextNode with styled character ranges (`textRuns`).
 */
export function tryConsolidateRichText(
  raw: RawElementNode,
  options: CaptureOptions,
): ConsolidatedRichText | null {
  if (options.preserveEditableText === false) return null;
  const tag = raw.tag.toLowerCase();
  if (!RICH_TEXT_CONTAINER_TAGS.has(tag)) return null;
  // Never merge flex/grid containers whose children are positioned by gaps or grid tracks
  const parentDisp = raw.layout.display.toLowerCase();
  if (parentDisp.includes('flex') || parentDisp.includes('grid')) return null;
  if (raw.children.length === 0) return null;

  // Ensure container itself doesn't have box chrome (if it does, keep as FRAME containing rich TEXT)
  for (const child of raw.children) {
    if (!isPureInlineSubtree(child)) return null;
  }

  let fullText = '';
  const runs: TextStyleRange[] = [];

  const collect = (node: RawElementNode, inheritedHref?: string): void => {
    const childTag = node.tag.toLowerCase();
    const activeHref = node.href ?? inheritedHref;

    if (childTag === 'br') {
      fullText += '\n';
      return;
    }

    if (node.children.length === 0 && node.text) {
      const piece = sanitizeText(node.text);
      if (!piece) return;

      // Insert space between adjacent inline runs when needed
      if (
        fullText.length > 0 &&
        !/[\s(\n]$/.test(fullText) &&
        !/^[\s.,!?;:)\]]/.test(piece)
      ) {
        fullText += ' ';
      }

      const start = fullText.length;
      fullText += piece;
      const end = fullText.length;

      runs.push({
        start,
        end,
        typography: mapTypography(node.typography),
        ...(activeHref ? { href: activeHref } : {}),
      });
      return;
    }

    for (const c of node.children) {
      collect(c, activeHref);
    }
  };

  for (const child of raw.children) {
    collect(child, raw.href);
  }

  if (!fullText.trim() || runs.length === 0) return null;
  return { text: fullText, runs };
}
