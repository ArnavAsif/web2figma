import type { CaptureProgressEvent, CaptureStage } from '../utils/messages.js';

export type ProgressListener = (event: CaptureProgressEvent) => void;

/**
 * Explicit state machine governing the website capture lifecycle.
 */
export class CaptureStateMachine {
  private stage: CaptureStage = 'IDLE';
  private percent = 0;
  private message = 'Ready';
  private readonly controller = new AbortController();
  private readonly listeners = new Set<ProgressListener>();

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  get currentStage(): CaptureStage {
    return this.stage;
  }

  get isCancelled(): boolean {
    return this.controller.signal.aborted;
  }

  onProgress(listener: ProgressListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  transition(stage: CaptureStage, percent: number, message: string): void {
    if (this.stage === 'CANCELLED' && stage !== 'CANCELLED') {
      return;
    }
    this.stage = stage;
    this.percent = Math.max(0, Math.min(100, Math.round(percent)));
    this.message = message;
    const event: CaptureProgressEvent = {
      stage: this.stage,
      percent: this.percent,
      message: this.message,
    };
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Never allow listener errors to disrupt capture
      }
    }
  }

  cancel(reason = 'Capture cancelled by user.'): void {
    if (!this.controller.signal.aborted) {
      this.controller.abort(reason);
    }
    this.transition('CANCELLED', this.percent, reason);
  }

  throwIfCancelled(): void {
    if (this.controller.signal.aborted) {
      throw new Error('CAPTURE_CANCELLED');
    }
  }
}
