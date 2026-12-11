import { countDesignNodes, type Web2FigmaDocument } from '@web2figma/shared-schema';
import { FontResolver } from '../assets/fontResolver.js';
import { FigmaImageStore } from '../assets/imageStore.js';
import {
  generateFigmaNode,
  type GenerationContext,
} from '../generators/nodeGenerator.js';
import type {
  FigmaImportOptions,
  ImportProgressPayload,
  ImportSummaryReport,
} from '../messages.js';

/**
 * Calculates a clean non-overlapping canvas X coordinate to the right of existing top-level
 * frames on the current page — ideal for importing Desktop, Tablet, and Mobile captures side-by-side.
 */
function findNextCanvasPosition(): { x: number; y: number } {
  const existing = figma.currentPage.children;
  if (existing.length === 0) {
    return { x: 0, y: 0 };
  }
  let maxRight = -Infinity;
  let minY = Infinity;
  for (const node of existing) {
    const right = node.x + node.width;
    if (right > maxRight) maxRight = right;
    if (node.y < minY) minY = node.y;
  }
  return {
    x: Number.isFinite(maxRight) ? Math.round(maxRight + 120) : 0,
    y: Number.isFinite(minY) ? Math.round(minY) : 0,
  };
}

export class FigmaDesignImporter {
  private activeContext: GenerationContext | null = null;

  cancel(): void {
    if (this.activeContext) {
      this.activeContext.cancelled = true;
    }
  }

  async importDocument(
    doc: Web2FigmaDocument,
    binaryAssets: Record<string, Uint8Array>,
    svgAssets: Record<string, string>,
    options: FigmaImportOptions,
    onProgress: (payload: ImportProgressPayload) => void,
  ): Promise<ImportSummaryReport | null> {
    const startMs = Date.now();
    const totalNodes = countDesignNodes(doc.root);
    const fontResolver = new FontResolver();
    const imageStore = new FigmaImageStore(doc.assets, binaryAssets, svgAssets);

    const ctx: GenerationContext = {
      options,
      fontResolver,
      imageStore,
      totalNodes,
      processed: 0,
      created: 0,
      failed: 0,
      warnings: [],
      importErrors: [],
      textWrappingMismatches: [],
      cancelled: false,
      onProgress: (message) => {
        onProgress({
          processed: ctx.processed,
          total: ctx.totalNodes,
          created: ctx.created,
          failed: ctx.failed,
          message,
        });
      },
    };

    this.activeContext = ctx;

    try {
      ctx.onProgress('Preparing Figma canvas...');
      const placement = findNextCanvasPosition();

      const rootScene = await generateFigmaNode(
        doc.root,
        figma.currentPage,
        false,
        ctx,
        true,
      );

      if (ctx.cancelled) {
        if (rootScene && !rootScene.removed) {
          rootScene.remove();
        }
        return null;
      }

      if (rootScene) {
        rootScene.x = placement.x;
        rootScene.y = placement.y;
        figma.currentPage.selection = [rootScene];
        figma.viewport.scrollAndZoomIntoView([rootScene]);
      }

      ctx.onProgress('Import finished!');

      return {
        rootFrameName: rootScene?.name ?? doc.root.name,
        createdCount: ctx.created,
        failedCount: ctx.failed,
        importedAssetsCount: imageStore.getImportedAssetCount(),
        missingAssets: imageStore.getMissingAssets(),
        fontFallbacks: fontResolver.getFallbackReport(),
        textWrappingMismatches: ctx.textWrappingMismatches,
        importErrors: ctx.importErrors,
        warnings: ctx.warnings,
        durationMs: Date.now() - startMs,
      };
    } finally {
      this.activeContext = null;
    }
  }
}
