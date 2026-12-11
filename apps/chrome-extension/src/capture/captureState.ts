import { EXTENSION_IGNORE_ATTR } from './visibility.js';

/**
 * Temporarily pauses CSS animations and transitions so animated elements are captured
 * in a clean, stable visual frame. Always returns a cleanup function that restores the page.
 */
export function pausePageAnimations(): () => void {
  const styleEl = document.createElement('style');
  styleEl.id = 'web2figma-pause-animations';
  styleEl.setAttribute(EXTENSION_IGNORE_ATTR, 'true');
  styleEl.textContent = `
    *, *::before, *::after {
      animation-play-state: paused !important;
      transition-duration: 0s !important;
      transition-delay: 0s !important;
      scroll-behavior: auto !important;
    }
  `;
  (document.head || document.documentElement).appendChild(styleEl);

  return () => {
    try {
      if (styleEl.parentNode) {
        styleEl.parentNode.removeChild(styleEl);
      }
    } catch {
      // Best-effort cleanup
    }
  };
}

/**
 * Waits for N `requestAnimationFrame` cycles (with bounded timeout fallback) so browser layout,
 * style recalculation, and paint stabilize before capturing bounding boxes.
 */
export async function waitForLayoutStabilization(
  signal: AbortSignal,
  frames = 2,
): Promise<void> {
  if (signal.aborted) throw new Error('CAPTURE_CANCELLED');

  const nextFrame = (): Promise<void> =>
    new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new Error('CAPTURE_CANCELLED'));
        return;
      }
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(safetyTimer);
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        clearTimeout(safetyTimer);
        reject(new Error('CAPTURE_CANCELLED'));
      };
      // Guard against backgrounded tabs where rAF may be throttled
      const safetyTimer = setTimeout(done, 80);
      signal.addEventListener('abort', onAbort, { once: true });

      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => done());
      } else {
        setTimeout(done, 1);
      }
    });

  for (let i = 0; i < Math.max(1, frames); i++) {
    await nextFrame();
  }
}

/**
 * Waits for `document.fonts.ready` and currently loading/decoding visible images
 * (with bounded timeout so slow CDNs or infinite animations never stall capture).
 */
export async function waitForFontsAndImages(
  signal: AbortSignal,
  maxWaitMs = 2500,
): Promise<void> {
  if (signal.aborted) throw new Error('CAPTURE_CANCELLED');

  const tasks: Promise<unknown>[] = [];

  if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
    tasks.push(document.fonts.ready.catch(() => {}));
  }

  const candidateImgs = Array.from(document.querySelectorAll('img')).filter(
    (img) => Boolean(img.currentSrc || img.getAttribute('src')),
  );

  for (const img of candidateImgs.slice(0, 32)) {
    if (!img.complete) {
      tasks.push(
        new Promise<void>((resolve) => {
          const done = () => resolve();
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
        }),
      );
    } else if (typeof img.decode === 'function' && img.naturalWidth > 0) {
      tasks.push(img.decode().catch(() => {}));
    }
  }

  if (tasks.length === 0) return;

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      resolve();
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('CAPTURE_CANCELLED'));
    };

    const timer = setTimeout(finish, maxWaitMs);
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.allSettled(tasks).then(finish);
  });
}

/**
 * Optional safe countdown delay allowing the user to trigger a hover, open dropdown, menu,
 * modal, accordion, or tab state manually without Web2Figma ever executing untrusted scripts.
 */
export async function waitForInteractiveStateDelay(
  delayMs: number,
  signal: AbortSignal,
  onTick?: (secondsLeft: number) => void,
): Promise<void> {
  if (!delayMs || delayMs <= 0) return;

  const totalSec = Math.max(1, Math.ceil(delayMs / 1000));
  for (let sec = totalSec; sec >= 1; sec--) {
    if (signal.aborted) throw new Error('CAPTURE_CANCELLED');
    onTick?.(sec);
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, 1000);
      const onAbort = () => {
        clearTimeout(t);
        reject(new Error('CAPTURE_CANCELLED'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
}
