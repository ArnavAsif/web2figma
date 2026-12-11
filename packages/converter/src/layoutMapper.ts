import type {
  AutoLayoutHint,
  AxisSizingMode,
  CaptureOptions,
  CounterAxisAlign,
  LayoutMode,
  Padding,
  PrimaryAxisAlign,
  RawElementNode,
} from '@web2figma/shared-schema';

export interface MappedLayout {
  layoutMode: LayoutMode;
  primaryAxisSizingMode: AxisSizingMode;
  counterAxisSizingMode: AxisSizingMode;
  primaryAxisAlignItems?: PrimaryAxisAlign;
  counterAxisAlignItems?: CounterAxisAlign;
  layoutWrap?: 'NO_WRAP' | 'WRAP';
  padding: Padding;
  itemSpacing: number;
  counterAxisSpacing?: number;
  reverseChildren: boolean;
  autoLayoutHint: AutoLayoutHint;
  gridInfo?: {
    templateColumns: string;
    templateRows: string;
    columnGap: number;
    rowGap: number;
  };
}

function mapJustifyContent(val: string): PrimaryAxisAlign {
  switch (val.trim().toLowerCase()) {
    case 'center':
      return 'CENTER';
    case 'flex-end':
    case 'end':
    case 'right':
      return 'MAX';
    case 'space-between':
    case 'space-around':
    case 'space-evenly':
      return 'SPACE_BETWEEN';
    default:
      return 'MIN';
  }
}

function mapAlignItems(val: string): CounterAxisAlign {
  switch (val.trim().toLowerCase()) {
    case 'center':
      return 'CENTER';
    case 'flex-end':
    case 'end':
      return 'MAX';
    case 'baseline':
      return 'BASELINE';
    default:
      return 'MIN';
  }
}

function isFlowChild(child: RawElementNode): boolean {
  const pos = child.geometry.position.toLowerCase();
  return pos !== 'absolute' && pos !== 'fixed';
}

/**
 * Checks whether flow children are monotonically arranged along the primary axis
 * without destructive overlap or negative margins that Auto Layout would distort.
 */
function childrenFitAutoLayoutAxis(
  children: RawElementNode[],
  axis: 'HORIZONTAL' | 'VERTICAL',
  reversed: boolean,
  justifyContent = 'normal',
): { safe: boolean; inferredGap: number; reason?: string } {
  const flowChildren = children.filter(isFlowChild);
  if (flowChildren.length === 0) {
    return { safe: false, inferredGap: 0, reason: 'No in-flow children.' };
  }

  for (const child of flowChildren) {
    const m = child.geometry.margin;
    if (m.top < -2 || m.left < -2 || m.right < -2 || m.bottom < -2) {
      return {
        safe: false,
        inferredGap: 0,
        reason: 'Negative child margins would be distorted by Auto Layout.',
      };
    }

    // CRITICAL FIX: Figma Auto Layout ignores per-child CSS margins (like `mx-auto` centering!).
    // If a child has cross-axis margins > 2px, converting the parent to Auto Layout would slam
    // centered sections (e.g. Hero container-site) to x = 0 on the far left!
    if (axis === 'VERTICAL' && (m.left > 2 || m.right > 2)) {
      return {
        safe: false,
        inferredGap: 0,
        reason: 'Child horizontal margins (e.g. mx-auto centering) preserved via exact coordinates.',
      };
    }
    if (axis === 'HORIZONTAL' && (m.top > 2 || m.bottom > 2)) {
      return {
        safe: false,
        inferredGap: 0,
        reason: 'Child vertical margins preserved via exact coordinates.',
      };
    }
  }

  if (flowChildren.length === 1) {
    const onlyM = flowChildren[0]!.geometry.margin;
    if (
      (axis === 'VERTICAL' && (onlyM.top > 2 || onlyM.bottom > 2)) ||
      (axis === 'HORIZONTAL' && (onlyM.left > 2 || onlyM.right > 2))
    ) {
      return {
        safe: false,
        inferredGap: 0,
        reason: 'Single child primary-axis margin preserved via exact coordinates.',
      };
    }
    return { safe: true, inferredGap: 0 };
  }

  const ordered = reversed ? [...flowChildren].reverse() : flowChildren;
  const gaps: number[] = [];

  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1]!;
    const curr = ordered[i]!;
    const gap =
      axis === 'HORIZONTAL'
        ? curr.geometry.x - (prev.geometry.x + prev.geometry.width)
        : curr.geometry.y - (prev.geometry.y + prev.geometry.height);

    // Allow tiny subpixel rounding overlap (-4px), reject major visual overlap
    if (gap < -4) {
      return {
        safe: false,
        inferredGap: 0,
        reason: 'Overlapping or wrapped children detected; preserving exact coordinates.',
      };
    }
    gaps.push(Math.max(0, gap));
  }

  const justifyNorm = justifyContent.trim().toLowerCase();
  const isDistributed =
    justifyNorm === 'space-between' ||
    justifyNorm === 'space-around' ||
    justifyNorm === 'space-evenly';

  if (!isDistributed && gaps.length >= 2) {
    const minGap = Math.min(...gaps);
    const maxGap = Math.max(...gaps);
    if (maxGap - minGap > 6) {
      return {
        safe: false,
        inferredGap: 0,
        reason: 'Non-uniform child spacing/margins preserved via exact coordinates.',
      };
    }
  }

  const avgGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  return { safe: true, inferredGap: round2(avgGap) };
}

function round2(val: number): number {
  return Number.isFinite(val) ? Number(val.toFixed(2)) : 0;
}

/**
 * Converts CSS Flexbox / Grid layout into Figma Auto Layout when safe and faithful,
 * preserving subpixel padding & gap precision without distorting element dimensions.
 */
export function mapLayout(raw: RawElementNode, options: CaptureOptions): MappedLayout {
  const display = raw.layout.display.toLowerCase().trim();
  // Account for visible border widths inside box-sizing: border-box so Figma INSIDE strokes + Auto Layout padding match browser content box
  const borderBoxExtra =
    raw.geometry.boxSizing === 'border-box'
      ? {
          top: raw.visual.borderTop.style !== 'none' ? raw.visual.borderTop.width : 0,
          right: raw.visual.borderRight.style !== 'none' ? raw.visual.borderRight.width : 0,
          bottom: raw.visual.borderBottom.style !== 'none' ? raw.visual.borderBottom.width : 0,
          left: raw.visual.borderLeft.style !== 'none' ? raw.visual.borderLeft.width : 0,
        }
      : { top: 0, right: 0, bottom: 0, left: 0 };

  const padding: Padding = options.preserveDimensionsAndSpacing
    ? {
        top: Math.max(0, round2((raw.geometry.padding.top || 0) + borderBoxExtra.top)),
        right: Math.max(0, round2((raw.geometry.padding.right || 0) + borderBoxExtra.right)),
        bottom: Math.max(0, round2((raw.geometry.padding.bottom || 0) + borderBoxExtra.bottom)),
        left: Math.max(0, round2((raw.geometry.padding.left || 0) + borderBoxExtra.left)),
      }
    : { top: 0, right: 0, bottom: 0, left: 0 };

  const baseNone: MappedLayout = {
    layoutMode: 'NONE',
    primaryAxisSizingMode: 'FIXED',
    counterAxisSizingMode: 'FIXED',
    padding,
    itemSpacing: 0,
    reverseChildren: false,
    autoLayoutHint: {
      detected: false,
      applied: false,
      sourceDisplay: display,
    },
  };

  if (!options.detectFlexboxAndGrid) {
    return baseNone;
  }

  // Never apply Auto Layout to zero-dimension wrapper containers (e.g. <header> wrapping a position:fixed navbar)
  if (raw.geometry.width < 2 || raw.geometry.height < 2) {
    return baseNone;
  }

  // Handle CSS Flexbox
  if (display === 'flex' || display === 'inline-flex') {
    const dir = raw.layout.flexDirection.toLowerCase().trim();
    const isColumn = dir === 'column' || dir === 'column-reverse';
    const reversed = dir === 'row-reverse' || dir === 'column-reverse';
    const axis: LayoutMode = isColumn ? 'VERTICAL' : 'HORIZONTAL';
    const isWrapped = raw.layout.flexWrap.toLowerCase().trim() === 'wrap';

    if (!options.generateAutoLayoutHints) {
      return {
        ...baseNone,
        autoLayoutHint: {
          detected: true,
          applied: false,
          reason: 'Auto Layout generation disabled in capture options.',
          sourceDisplay: display,
        },
      };
    }

    const fitCheck = childrenFitAutoLayoutAxis(
      raw.children,
      axis,
      reversed,
      raw.layout.justifyContent,
    );
    const explicitGap = isColumn ? raw.layout.rowGap : raw.layout.columnGap;
    const counterGap = isColumn ? raw.layout.columnGap : raw.layout.rowGap;

    // If wrapped into multiple lines, only apply Auto Layout when Figma WRAP works cleanly (single-axis flow)
    if (!fitCheck.safe && !isWrapped) {
      return {
        ...baseNone,
        autoLayoutHint: {
          detected: true,
          applied: false,
          reason: fitCheck.reason,
          sourceDisplay: display,
        },
      };
    }

    // For wrapped multi-line flex containers, check if children actually span multiple rows/cols.
    // Figma WRAP only applies to HORIZONTAL layoutMode reliably.
    if (isWrapped && !fitCheck.safe && axis === 'VERTICAL') {
      return {
        ...baseNone,
        autoLayoutHint: {
          detected: true,
          applied: false,
          reason: 'Vertical wrapped flexbox approximated with absolute coordinates.',
          sourceDisplay: display,
        },
      };
    }

    const spacing =
      explicitGap > 0 ? round2(explicitGap) : Math.max(0, round2(fitCheck.inferredGap));

    return {
      layoutMode: axis,
      primaryAxisSizingMode: 'FIXED',
      counterAxisSizingMode: 'FIXED',
      primaryAxisAlignItems: mapJustifyContent(raw.layout.justifyContent),
      counterAxisAlignItems: mapAlignItems(raw.layout.alignItems),
      layoutWrap: isWrapped ? 'WRAP' : 'NO_WRAP',
      padding,
      itemSpacing: spacing,
      ...(isWrapped && counterGap > 0 ? { counterAxisSpacing: round2(counterGap) } : {}),
      reverseChildren: reversed,
      autoLayoutHint: {
        detected: true,
        applied: true,
        sourceDisplay: display,
      },
    };
  }

  // Handle CSS Grid
  if (display === 'grid' || display === 'inline-grid') {
    const gridInfo = {
      templateColumns: raw.layout.gridTemplateColumns,
      templateRows: raw.layout.gridTemplateRows,
      columnGap: Math.max(0, Math.round(raw.layout.columnGap || 0)),
      rowGap: Math.max(0, Math.round(raw.layout.rowGap || 0)),
    };

    // Detect clean single-column or single-row grids where Auto Layout is lossless
    const colTracks = raw.layout.gridTemplateColumns
      .trim()
      .split(/\s+/)
      .filter((t) => t && t !== 'none');

    if (options.generateAutoLayoutHints && colTracks.length === 1) {
      const fitCheck = childrenFitAutoLayoutAxis(raw.children, 'VERTICAL', false);
      if (fitCheck.safe) {
        return {
          layoutMode: 'VERTICAL',
          primaryAxisSizingMode: 'FIXED',
          counterAxisSizingMode: 'FIXED',
          primaryAxisAlignItems: 'MIN',
          counterAxisAlignItems: 'MIN',
          layoutWrap: 'NO_WRAP',
          padding,
          itemSpacing: gridInfo.rowGap || fitCheck.inferredGap,
          reverseChildren: false,
          autoLayoutHint: {
            detected: true,
            applied: true,
            reason: 'Single-column CSS Grid mapped to vertical Auto Layout.',
            sourceDisplay: display,
          },
          gridInfo,
        };
      }
    }

    // Multi-column CSS Grid: preserve exact child coordinates inside Frame so 2D grid tracks never collapse
    return {
      ...baseNone,
      autoLayoutHint: {
        detected: true,
        applied: false,
        reason: '2D CSS Grid preserved with exact child coordinates inside Frame.',
        sourceDisplay: display,
      },
      gridInfo,
    };
  }

  return baseNone;
}
