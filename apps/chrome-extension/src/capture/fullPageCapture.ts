import type { CaptureOptions, CaptureWarning } from '@web2figma/shared-schema';
import type { CaptureStateMachine } from './stateMachine.js';

export interface SavedPageState {
  scrollX: number;
  scrollY: number;
  scrollBehavior: string;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('CAPTURE_CANCELLED'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('CAPTURE_CANCELLED'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function captureCurrentPageState(): SavedPageState {
  return {
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    scrollBehavior: document.documentElement.style.scrollBehavior,
  };
}

export function restorePageState(state: SavedPageState): void {
  try {
    document.documentElement.style.scrollBehavior = 'auto';
    window.scrollTo(state.scrollX, state.scrollY);
    document.documentElement.style.scrollBehavior = state.scrollBehavior;
  } catch {
    // Best-effort restore
  }
}

export function getFullPageDimensions(): { width: number; height: number } {
  const docEl = document.documentElement;
  const body = document.body;
  const width = Math.max(
    window.innerWidth,
    docEl?.scrollWidth ?? 0,
    docEl?.clientWidth ?? 0,
    body?.scrollWidth ?? 0,
  );
  const height = Math.max(
    window.innerHeight,
    docEl?.scrollHeight ?? 0,
    docEl?.clientHeight ?? 0,
    body?.scrollHeight ?? 0,
  );
  return { width, height };
}

/**
 * Carefully steps through a long page to trigger lazy-loaded images and IntersectionObserver reveals,
 * prevents infinite-scroll loops with configurable step caps, then resets to scroll top (0, 0)
 * so sticky/fixed headers align naturally at the top of the captured document.
 */
export async function prepareFullPageForCapture(
  options: CaptureOptions,
  machine: CaptureStateMachine,
  warnings: CaptureWarning[],
): Promise<{ width: number; height: number }> {
  document.documentElement.style.scrollBehavior = 'auto';

  const viewportH = Math.max(320, window.innerHeight || 800);
  const stepPx = Math.max(360, Math.round(viewportH * 0.85));
  const initialDims = getFullPageDimensions();

  // Only scroll if the page actually extends below the viewport
  if (initialDims.height > viewportH + 40) {
    let currentY = 0;
    let steps = 0;
    let lastKnownHeight = initialDims.height;

    while (currentY < lastKnownHeight - viewportH && steps < options.maxScrollSteps) {
      machine.throwIfCancelled();
      steps += 1;
      currentY = Math.min(lastKnownHeight - viewportH, currentY + stepPx);
      window.scrollTo(0, currentY);

      const pct = 10 + Math.round((steps / Math.max(1, options.maxScrollSteps)) * 18);
      machine.transition(
        'SCROLLING_LAZY_LOAD',
        Math.min(28, pct),
        `Loading page sections (${steps}/${options.maxScrollSteps})...`,
      );

      await sleep(options.scrollStepDelayMs, machine.signal);

      // Update height, but cap runaway infinite-scroll growth at 3x initial height or 25,000px
      const updated = getFullPageDimensions();
      const maxAllowedHeight = Math.min(25000, Math.max(initialDims.height * 3, 12000));
      if (updated.height > maxAllowedHeight) {
        lastKnownHeight = maxAllowedHeight;
        warnings.push({
          code: 'SCROLL_LIMIT_REACHED',
          message: `Infinite scroll guard stopped expansion at ${maxAllowedHeight}px.`,
        });
        break;
      }
      lastKnownHeight = updated.height;
    }

    if (steps >= options.maxScrollSteps && currentY < lastKnownHeight - viewportH) {
      warnings.push({
        code: 'SCROLL_LIMIT_REACHED',
        message: `Reached max scroll steps (${options.maxScrollSteps}); lazy content further down may not be loaded.`,
      });
    }

    // Wait briefly for newly triggered images to decode (bounded at 800ms)
    const pendingImgs = Array.from(document.querySelectorAll('img')).filter(
      (img) => !img.complete && img.currentSrc,
    );
    if (pendingImgs.length > 0) {
      await Promise.race([
        Promise.all(
          pendingImgs.slice(0, 20).map(
            (img) =>
              new Promise<void>((res) => {
                img.addEventListener('load', () => res(), { once: true });
                img.addEventListener('error', () => res(), { once: true });
              }),
          ),
        ),
        sleep(800, machine.signal),
      ]);
    }
  }

  // Return to top (0,0) before geometry measurement so fixed/sticky headers sit at top cleanly
  window.scrollTo(0, 0);
  await sleep(60, machine.signal);

  return getFullPageDimensions();
}
