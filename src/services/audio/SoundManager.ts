export type SoundCue = 'move' | 'capture' | 'check' | 'checkmate' | 'ui';

const PATTERNS: Record<SoundCue, { frequencies: number[]; duration: number; waveform: OscillatorType }> = {
  move: { frequencies: [520], duration: 0.075, waveform: 'triangle' },
  capture: { frequencies: [310, 620], duration: 0.11, waveform: 'triangle' },
  check: { frequencies: [720, 540], duration: 0.16, waveform: 'sine' },
  checkmate: { frequencies: [500, 380, 250], duration: 0.28, waveform: 'sine' },
  ui: { frequencies: [640], duration: 0.045, waveform: 'sine' },
};

/** Asset-free short cues. AudioContext is created/resumed only after user interaction. */
export class SoundManager {
  private context: AudioContext | null = null;
  private readonly muteReasons = new Set<string>();
  private enabled = true;

  get muted(): boolean {
    return !this.enabled || this.muteReasons.size > 0;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  setMuted(reason: string, muted: boolean): void {
    if (!reason.trim()) throw new Error('Mute reason is required');
    if (muted) this.muteReasons.add(reason);
    else this.muteReasons.delete(reason);
  }

  async unlock(): Promise<boolean> {
    const Context = globalThis.AudioContext;
    if (typeof Context !== 'function') return false;
    try {
      this.context ??= new Context();
      if (this.context.state === 'suspended') await this.context.resume();
      return this.context.state === 'running';
    } catch {
      return false;
    }
  }

  play(cue: SoundCue): void {
    if (this.muted || !this.context || this.context.state !== 'running') return;
    const pattern = PATTERNS[cue];
    const start = this.context.currentTime;
    pattern.frequencies.forEach((frequency, index) => {
      const oscillator = this.context!.createOscillator();
      const gain = this.context!.createGain();
      const time = start + index * pattern.duration * 0.72;
      oscillator.type = pattern.waveform;
      oscillator.frequency.setValueAtTime(frequency, time);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.exponentialRampToValueAtTime(0.12, time + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + pattern.duration);
      oscillator.connect(gain);
      gain.connect(this.context!.destination);
      oscillator.start(time);
      oscillator.stop(time + pattern.duration + 0.01);
    });
  }

  dispose(): void {
    const context = this.context;
    this.context = null;
    if (context && context.state !== 'closed') void context.close();
  }
}
