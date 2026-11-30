/**
 * UCI Worker adapter. The engine is injected by a factory; this module never loads
 * code from a CDN and does not include Stockfish itself.
 */
import type { UciScore } from './classify';

export interface WorkerLike {
  postMessage(message: string): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface SearchOptions {
  depth?: number;
  movetimeMs?: number;
  /** Hard upper bound used when movetimeMs is omitted. Defaults to 30 seconds. */
  maxDurationMs?: number;
}

export interface SearchResult {
  bestMove: string | null;
  score: UciScore | null;
  depth: number;
  pv: string[];
  stoppedByWatchdog: boolean;
}

export interface EngineOptions {
  watchdogSlackMs?: number;
  stopGraceMs?: number;
  handshakeTimeoutMs?: number;
}

type LineListener = (line: string) => void;

interface WaitHandle {
  promise: Promise<string>;
  cancel(reason?: Error): void;
}

export class UciEngine {
  private worker: WorkerLike | null = null;
  private listeners = new Set<LineListener>();
  private rejectWaiters = new Set<(error: Error) => void>();
  private ready = false;
  private disposed = false;
  private chain: Promise<unknown> = Promise.resolve();
  private readonly opts: Required<EngineOptions>;

  constructor(
    private readonly factory: () => WorkerLike,
    options: EngineOptions = {},
  ) {
    this.opts = {
      watchdogSlackMs: options.watchdogSlackMs ?? 1500,
      stopGraceMs: options.stopGraceMs ?? 2000,
      handshakeTimeoutMs: options.handshakeTimeoutMs ?? 10_000,
    };
    for (const [name, value] of Object.entries(this.opts)) {
      if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be > 0`);
    }
  }

  analyze(fen: string, options: SearchOptions = {}): Promise<SearchResult> {
    if (this.disposed) return Promise.reject(new Error('Engine is disposed'));
    const run = (): Promise<SearchResult> => {
      if (this.disposed) throw new Error('Engine is disposed');
      return this.search(fen, options);
    };
    const result = this.chain.then(run, run);
    this.chain = result.catch(() => undefined);
    return result;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.killWorker(new Error('Engine disposed'));
  }

  private killWorker(reason?: Error): void {
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      try {
        this.worker.terminate();
      } catch {
        // Worker is already unavailable.
      }
    }
    this.worker = null;
    this.ready = false;
    this.listeners.clear();
    if (reason) {
      for (const reject of [...this.rejectWaiters]) reject(reason);
    }
  }

  private send(command: string): void {
    if (!this.worker) throw new Error('Движок не запущен');
    this.worker.postMessage(command);
  }

  private waitLine(
    predicate: (line: string) => boolean,
    timeoutMs: number,
    label: string,
  ): WaitHandle {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let listener: LineListener;
    let resolvePromise: (line: string) => void = () => undefined;
    let rejectPromise: (error: Error) => void = () => undefined;

    const cleanup = (): void => {
      this.listeners.delete(listener);
      this.rejectWaiters.delete(fail);
      if (timer !== undefined) clearTimeout(timer);
    };
    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectPromise(error);
    };

    const promise = new Promise<string>((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    });
    listener = (line: string): void => {
      if (settled || !predicate(line)) return;
      settled = true;
      cleanup();
      resolvePromise(line);
    };

    this.listeners.add(listener);
    this.rejectWaiters.add(fail);
    if (timeoutMs > 0) {
      timer = setTimeout(() => fail(new Error(`Движок не ответил: ${label}`)), timeoutMs);
    }

    return {
      promise,
      cancel: (reason = new Error(`Ожидание ${label} отменено`)) => fail(reason),
    };
  }

  private async ensureStarted(): Promise<void> {
    if (this.worker && this.ready) return;
    this.killWorker();

    const worker = this.factory();
    this.worker = worker;
    worker.onmessage = (event) => {
      const raw = event.data;
      const payload =
        typeof raw === 'string'
          ? raw
          : typeof (raw as { data?: unknown } | null)?.data === 'string'
            ? String((raw as { data: string }).data)
            : '';
      for (const line of payload.split('\n')) {
        const trimmed = line.trim();
        if (trimmed) {
          for (const listener of [...this.listeners]) listener(trimmed);
        }
      }
    };
    worker.onerror = () => {
      this.killWorker(new Error('Ошибка UCI Worker'));
    };

    const handshake = this.waitLine((line) => line === 'uciok', this.opts.handshakeTimeoutMs, 'uciok');
    try {
      this.send('uci');
      await handshake.promise;
      this.ready = true;
    } catch (error) {
      handshake.cancel(error instanceof Error ? error : new Error(String(error)));
      this.killWorker();
      throw error;
    }
  }

  private async sync(): Promise<void> {
    const ready = this.waitLine((line) => line === 'readyok', this.opts.handshakeTimeoutMs, 'readyok');
    try {
      this.send('isready');
      await ready.promise;
    } catch (error) {
      ready.cancel(error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  }

  private async search(fen: string, options: SearchOptions): Promise<SearchResult> {
    if (typeof fen !== 'string' || fen.trim() === '') throw new Error('FEN is required');
    const depth = options.depth ?? 12;
    const movetime = options.movetimeMs;
    const maxDuration = options.maxDurationMs ?? 30_000;
    if (!Number.isSafeInteger(depth) || depth < 1) throw new Error('depth must be a positive integer');
    if (movetime !== undefined && (!Number.isFinite(movetime) || movetime <= 0)) {
      throw new Error('movetimeMs must be > 0');
    }
    if (!Number.isFinite(maxDuration) || maxDuration <= 0) throw new Error('maxDurationMs must be > 0');

    await this.ensureStarted();
    await this.sync();

    let score: UciScore | null = null;
    let reachedDepth = 0;
    let pv: string[] = [];
    const infoListener: LineListener = (line) => {
      if (!line.startsWith('info ')) return;
      if (line.includes(' lowerbound') || line.includes(' upperbound')) return;
      const depthMatch = /\bdepth (\d+)/.exec(line);
      if (depthMatch) reachedDepth = Number(depthMatch[1]);
      const mate = /\bscore mate (-?\d+)/.exec(line);
      const cp = /\bscore cp (-?\d+)/.exec(line);
      if (mate) score = { mate: Number(mate[1]) };
      else if (cp) score = { cp: Number(cp[1]) };
      const pvMatch = /\bpv (.+)$/.exec(line);
      if (pvMatch) pv = pvMatch[1].trim().split(/\s+/);
    };
    this.listeners.add(infoListener);

    const best = this.waitLine((line) => line.startsWith('bestmove'), 0, 'bestmove');
    let stoppedByWatchdog = false;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let grace: ReturnType<typeof setTimeout> | undefined;
    let markStuck: (value: 'stuck') => void = () => undefined;
    const stuck = new Promise<'stuck'>((resolve) => {
      markStuck = resolve;
    });

    try {
      this.send(`position fen ${fen}`);
      this.send(movetime === undefined ? `go depth ${depth}` : `go depth ${depth} movetime ${movetime}`);

      const watchdogMs = movetime ?? maxDuration;
      watchdog = setTimeout(() => {
        stoppedByWatchdog = true;
        try {
          this.send('stop');
        } catch {
          // Worker may have failed.
        }
        grace = setTimeout(() => markStuck('stuck'), this.opts.stopGraceMs);
      }, watchdogMs + this.opts.watchdogSlackMs);

      const response = await Promise.race([best.promise, stuck]);
      if (response === 'stuck') {
        this.killWorker();
        throw new Error('Движок завис после stop и должен быть создан заново');
      }

      const match = /^bestmove (\S+)/.exec(response);
      const bestMove = match && match[1] !== '(none)' ? match[1] : null;
      return { bestMove, score, depth: reachedDepth, pv, stoppedByWatchdog };
    } finally {
      if (watchdog !== undefined) clearTimeout(watchdog);
      if (grace !== undefined) clearTimeout(grace);
      this.listeners.delete(infoListener);
      best.cancel();
    }
  }
}
