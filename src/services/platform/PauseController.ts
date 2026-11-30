import type { PauseReason } from './types';

export type PauseListener = (paused: boolean, reasons: ReadonlySet<PauseReason>) => void;

/** Tracks independent pause causes so one resume event cannot unpause another system. */
export class PauseController {
  private readonly reasons = new Set<PauseReason>();
  private readonly listeners = new Set<PauseListener>();

  get paused(): boolean {
    return this.reasons.size > 0;
  }

  get activeReasons(): ReadonlySet<PauseReason> {
    return new Set(this.reasons);
  }

  pause(reason: PauseReason): void {
    if (this.reasons.has(reason)) return;
    this.reasons.add(reason);
    this.emit();
  }

  resume(reason: PauseReason): void {
    if (!this.reasons.delete(reason)) return;
    this.emit();
  }

  clear(): void {
    if (this.reasons.size === 0) return;
    this.reasons.clear();
    this.emit();
  }

  subscribe(listener: PauseListener): () => void {
    this.listeners.add(listener);
    listener(this.paused, this.activeReasons);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const reasons = this.activeReasons;
    for (const listener of this.listeners) listener(this.paused, reasons);
  }
}
