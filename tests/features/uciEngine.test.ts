import { describe, expect, it } from 'vitest';
import { UciEngine, type WorkerLike } from '../../src/features/analysis/uciEngine';

type Mode = 'normal' | 'hang-until-stop' | 'ignore-stop';

class FakeEngine implements WorkerLike {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  terminated = false;
  private currentFen = '';
  private searching = false;

  constructor(private readonly mode: Mode) {}

  private emit(line: string, delay = 1): void {
    setTimeout(() => {
      if (!this.terminated) this.onmessage?.({ data: line });
    }, delay);
  }

  postMessage(command: string): void {
    if (command === 'uci') this.emit('uciok');
    else if (command === 'isready') this.emit('readyok');
    else if (command.startsWith('position fen ')) this.currentFen = command.slice('position fen '.length);
    else if (command.startsWith('go ')) {
      this.searching = true;
      this.emit('info depth 5 score cp 10 pv a2a3');
      this.emit(`info depth 8 score cp 25 pv ${this.currentFen}`, 2);
      if (this.mode === 'normal') this.finish(5);
    } else if (command === 'stop' && this.searching && this.mode !== 'ignore-stop') {
      this.finish(1);
    }
  }

  private finish(delay: number): void {
    this.searching = false;
    this.emit(`bestmove bm-${this.currentFen}`, delay);
  }

  terminate(): void {
    this.terminated = true;
  }
}

describe('UciEngine worker adapter', () => {
  it('parses info and bestmove', async () => {
    const engine = new UciEngine(() => new FakeEngine('normal'));
    const result = await engine.analyze('FEN-A', { depth: 8 });
    expect(result).toMatchObject({ bestMove: 'bm-FEN-A', depth: 8, score: { cp: 25 }, stoppedByWatchdog: false });
    expect(result.pv).toEqual(['FEN-A']);
    engine.dispose();
  });

  it('serializes multiple searches without mixing positions', async () => {
    const engine = new UciEngine(() => new FakeEngine('normal'));
    const [a, b, c] = await Promise.all([
      engine.analyze('FEN-1'), engine.analyze('FEN-2'), engine.analyze('FEN-3'),
    ]);
    expect([a.bestMove, b.bestMove, c.bestMove]).toEqual(['bm-FEN-1', 'bm-FEN-2', 'bm-FEN-3']);
    engine.dispose();
  });

  it('waits for the stopped search to finish before accepting the next search result', async () => {
    const engine = new UciEngine(
      () => new FakeEngine('hang-until-stop'),
      { watchdogSlackMs: 10, stopGraceMs: 200 },
    );
    const first = await engine.analyze('FEN-OLD', { movetimeMs: 20 });
    expect(first.stoppedByWatchdog).toBe(true);
    expect(first.bestMove).toBe('bm-FEN-OLD');
    const second = await engine.analyze('FEN-NEW', { movetimeMs: 20 });
    expect(second.bestMove).toBe('bm-FEN-NEW');
    engine.dispose();
  });

  it('recreates a worker which ignores stop and allows the queued request to continue', async () => {
    let created = 0;
    const engine = new UciEngine(
      () => {
        created++;
        return new FakeEngine(created === 1 ? 'ignore-stop' : 'normal');
      },
      { watchdogSlackMs: 10, stopGraceMs: 30 },
    );
    await expect(engine.analyze('FEN-X', { movetimeMs: 10 })).rejects.toThrow(/должен быть создан заново/);
    const result = await engine.analyze('FEN-Y');
    expect(result.bestMove).toBe('bm-FEN-Y');
    expect(created).toBe(2);
    engine.dispose();
  });
});
