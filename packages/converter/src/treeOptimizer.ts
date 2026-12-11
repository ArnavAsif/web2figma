import type { DesignNode } from '@web2figma/shared-schema';

const PRESERVED_LANDMARKS = new Set([
  'body',
  'header',
  'nav',
  'main',
  'section',
  'article',
  'aside',
  'footer',
  'form',
  'button',
  'a',
  'input',
  'textarea',
  'select',
]);

function isRedundantWrapper(node: DesignNode): boolean {
  if (node.type !== 'FRAME') return false;
  if (node.children.length !== 1) return false;
  if (node.fills.length > 0) return false;
  if (node.strokes.length > 0) return false;
  if (node.effects.length > 0) return false;
  if (node.clipping) return false;
  if (node.opacity < 0.999) return false;
  if (node.layoutMode !== 'NONE') return false;

  const hasPadding =
    node.padding.top > 0 ||
    node.padding.right > 0 ||
    node.padding.bottom > 0 ||
    node.padding.left > 0;
  if (hasPadding) return false;

  const tag = node.metadata?.sourceTag?.toLowerCase();
  if (tag && PRESERVED_LANDMARKS.has(tag)) return false;

  // Don't collapse if node carries an explicit meaningful ID or link/button role
  if (node.metadata?.isButton || node.metadata?.isLink) return false;

  return true;
}

/**
 * Collapses redundant unstyled single-child wrapper frames while preserving exact coordinates.
 */
export function optimizeDesignTree(node: DesignNode, isRoot = true): DesignNode {
  const optimizedChildren = node.children.map((child) => optimizeDesignTree(child, false));

  let current: DesignNode = {
    ...node,
    children: optimizedChildren,
  };

  if (!isRoot && isRedundantWrapper(current)) {
    const onlyChild = current.children[0]!;
    current = {
      ...onlyChild,
      x: Number((current.x + onlyChild.x).toFixed(2)),
      y: Number((current.y + onlyChild.y).toFixed(2)),
      // Keep absolute positioning flag if the collapsed wrapper was absolute inside an auto-layout parent
      layoutPositioning:
        current.layoutPositioning === 'ABSOLUTE' ? 'ABSOLUTE' : onlyChild.layoutPositioning,
    };
  }

  return current;
}
