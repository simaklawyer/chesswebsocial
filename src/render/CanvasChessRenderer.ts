import type { Color, PieceSymbol } from 'chess.js';

export interface BoardCell {
  type: PieceSymbol;
  color: Color;
}

export interface LegalDot {
  square: string;
  capture: boolean;
}

export interface ChessScene {
  grid: (BoardCell | null)[][];
  orientation: 'white' | 'black';
  lastMove: { from: string; to: string } | null;
  selected: string | null;
  legal: LegalDot[];
  check: string | null;
  hint: { from: string; to: string } | null;
}

interface Metrics {
  css: number;
  frame: number;
  gutter: number;
  cell: number;
  origin: number;
}

const FILES = 'abcdefgh';

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, width, height, r);
    return;
  }
  // Fallback for older Safari/WebViews without CanvasRenderingContext2D.roundRect.
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export class CanvasChessRenderer {
  private css = 320;
  private dpr = 1;
  private scene: ChessScene = {
    grid: [],
    orientation: 'white',
    lastMove: null,
    selected: null,
    legal: [],
    check: null,
    hint: null,
  };
  private drag: { piece: BoardCell; x: number; y: number; from: string } | null = null;
  private animation: { from: string; to: string; elapsed: number; duration: number; done: () => void } | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {}

  setScene(scene: ChessScene): void {
    this.scene = scene;
  }

  setDrag(piece: BoardCell | null, clientX: number, clientY: number, from = ''): void {
    if (!piece) {
      this.drag = null;
      return;
    }
    const local = this.clientLocal(clientX, clientY);
    this.drag = { piece, x: local.x, y: local.y, from };
  }

  clearDrag(): void {
    this.drag = null;
  }

  cancelAnimation(): void {
    this.animation = null;
  }

  animate(from: string, to: string, durationMs: number, done: () => void): void {
    if (durationMs <= 0) {
      this.animation = null;
      queueMicrotask(done);
      return;
    }
    this.animation = { from, to, elapsed: 0, duration: durationMs / 1000, done };
  }

  /** Advance the active visual tween. Pass delta time in seconds. */
  tick(deltaSeconds: number): void {
    if (!this.animation) return;
    this.animation.elapsed += Math.max(0, Math.min(0.05, deltaSeconds));
    if (this.animation.elapsed >= this.animation.duration) {
      const done = this.animation.done;
      this.animation = null;
      queueMicrotask(done);
    }
  }

  resize(cssPixels: number, devicePixelRatio?: number): void {
    const size = Math.max(160, Math.floor(cssPixels));
    const dpr = Math.min(devicePixelRatio ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1), 3);
    this.css = size;
    this.dpr = Math.max(1, dpr);
    this.canvas.style.width = `${size}px`;
    this.canvas.style.height = `${size}px`;
    this.canvas.width = Math.floor(size * this.dpr);
    this.canvas.height = Math.floor(size * this.dpr);
  }

  clientToSquare(clientX: number, clientY: number): string | null {
    const { x, y } = this.clientLocal(clientX, clientY);
    const { origin, cell } = this.metrics();
    const col = Math.floor((x - origin) / cell);
    const row = Math.floor((y - origin) / cell);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    const file = this.scene.orientation === 'white' ? col : 7 - col;
    const rank = this.scene.orientation === 'white' ? 7 - row : row;
    return `${FILES[file]}${rank + 1}`;
  }

  squareCenter(square: string): { x: number; y: number } | null {
    const rect = this.squareRect(square);
    if (!rect) return null;
    const box = this.canvas.getBoundingClientRect();
    const scaleX = box.width > 0 ? box.width / this.css : 1;
    const scaleY = box.height > 0 ? box.height / this.css : 1;
    return {
      x: box.left + (rect.x + rect.cell / 2) * scaleX,
      y: box.top + (rect.y + rect.cell / 2) * scaleY,
    };
  }

  draw(): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const { css, frame, gutter, cell, origin } = this.metrics();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, css, css);

    ctx.fillStyle = '#1c1612';
    ctx.fillRect(0, 0, css, css);
    drawRoundRect(ctx, 1, 1, css - 2, css - 2, 16);
    ctx.fillStyle = '#3b291e';
    ctx.fill();

    const lightTop = '#f4e4cc';
    const lightBottom = '#e7d0ae';
    const darkTop = '#a56b42';
    const darkBottom = '#75492d';

    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const x = origin + col * cell;
        const y = origin + row * cell;
        const square = this.squareAt(col, row);
        const dark = (col + row) % 2 === 1;
        const gradient = ctx.createLinearGradient(x, y, x, y + cell);
        gradient.addColorStop(0, dark ? darkTop : lightTop);
        gradient.addColorStop(1, dark ? darkBottom : lightBottom);
        ctx.fillStyle = gradient;
        ctx.fillRect(x, y, cell + 0.5, cell + 0.5);

        if (square && this.scene.lastMove && (square === this.scene.lastMove.from || square === this.scene.lastMove.to)) {
          ctx.fillStyle = 'rgba(198, 161, 91, 0.46)';
          ctx.fillRect(x, y, cell, cell);
        }
        if (square && this.scene.hint && (square === this.scene.hint.from || square === this.scene.hint.to)) {
          ctx.strokeStyle = '#e6d3a1';
          ctx.lineWidth = Math.max(2, cell * 0.06);
          ctx.strokeRect(x + 2, y + 2, cell - 4, cell - 4);
        }
        if (square && square === this.scene.check) {
          ctx.fillStyle = 'rgba(163, 59, 50, 0.55)';
          ctx.fillRect(x, y, cell, cell);
        }
        if (square && square === this.scene.selected) {
          ctx.fillStyle = 'rgba(230, 211, 161, 0.55)';
          ctx.fillRect(x, y, cell, cell);
        }
      }
    }

    ctx.fillStyle = '#e6d3a1';
    ctx.globalAlpha = 0.82;
    ctx.font = `600 ${Math.max(10, cell * 0.22)}px Manrope, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let col = 0; col < 8; col += 1) {
      const file = this.scene.orientation === 'white' ? col : 7 - col;
      ctx.fillText(FILES[file] ?? '', origin + col * cell + cell / 2, origin + 8 * cell + gutter * 0.52);
    }
    for (let row = 0; row < 8; row += 1) {
      const rank = this.scene.orientation === 'white' ? 8 - row : row + 1;
      ctx.fillText(String(rank), frame + gutter * 0.42, origin + row * cell + cell / 2);
    }
    ctx.globalAlpha = 1;

    for (const dot of this.scene.legal) {
      const rect = this.squareRect(dot.square);
      if (!rect) continue;
      const cx = rect.x + rect.cell / 2;
      const cy = rect.y + rect.cell / 2;
      ctx.beginPath();
      if (dot.capture) {
        ctx.lineWidth = Math.max(3, cell * 0.08);
        ctx.strokeStyle = 'rgba(28, 22, 18, 0.38)';
        ctx.arc(cx, cy, cell * 0.36, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(28, 22, 18, 0.28)';
        ctx.arc(cx, cy, cell * 0.13, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const hidden = new Set<string>();
    if (this.drag) hidden.add(this.drag.from);
    if (this.animation) hidden.add(this.animation.to);

    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const square = this.squareAt(col, row);
        const piece = this.pieceOn(square);
        if (!piece || hidden.has(square)) continue;
        drawPiece(ctx, piece, origin + col * cell, origin + row * cell, cell);
      }
    }

    if (this.animation) {
      const from = this.squareRect(this.animation.from);
      const to = this.squareRect(this.animation.to);
      const piece = this.pieceOn(this.animation.to);
      if (from && to && piece) {
        const progress = ease(Math.min(1, this.animation.elapsed / this.animation.duration));
        drawPiece(
          ctx,
          piece,
          from.x + (to.x - from.x) * progress,
          from.y + (to.y - from.y) * progress,
          cell,
        );
      }
    }

    if (this.drag) {
      drawPiece(ctx, this.drag.piece, this.drag.x - cell / 2, this.drag.y - cell / 2, cell * 1.08);
    }
  }

  private pieceOn(square: string): BoardCell | null {
    const file = FILES.indexOf(square[0] ?? '');
    const rank = Number(square[1]) - 1;
    if (file < 0 || rank < 0 || rank > 7) return null;
    return this.scene.grid[7 - rank]?.[file] ?? null;
  }

  private squareAt(col: number, row: number): string {
    const file = this.scene.orientation === 'white' ? col : 7 - col;
    const rank = this.scene.orientation === 'white' ? 7 - row : row;
    return `${FILES[file]}${rank + 1}`;
  }

  private squareRect(square: string): { x: number; y: number; cell: number } | null {
    if (!/^[a-h][1-8]$/.test(square)) return null;
    const file = FILES.indexOf(square[0] ?? '');
    const rank = Number(square[1]) - 1;
    const { origin, cell } = this.metrics();
    const col = this.scene.orientation === 'white' ? file : 7 - file;
    const row = this.scene.orientation === 'white' ? 7 - rank : rank;
    return { x: origin + col * cell, y: origin + row * cell, cell };
  }

  private metrics(): Metrics {
    const css = this.css;
    const frame = Math.max(6, Math.round(css * 0.016));
    const gutter = css < 420 ? 15 : 20;
    const cell = (css - frame * 2 - gutter * 2) / 8;
    return { css, frame, gutter, cell, origin: frame + gutter };
  }

  private clientLocal(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? this.css / rect.width : 1;
    const scaleY = rect.height > 0 ? this.css / rect.height : 1;
    return { x: (clientX - rect.left) * scaleX, y: (clientY - rect.top) * scaleY };
  }
}

function ease(t: number): number {
  return 1 - (1 - t) ** 3;
}

function drawPiece(
  ctx: CanvasRenderingContext2D,
  piece: BoardCell,
  x: number,
  y: number,
  size: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 100, size / 100);
  const dark = piece.color === 'b';
  const fill = ctx.createLinearGradient(18, 6, 82, 96);
  const detail = dark ? '#e6d3a1' : '#3a2a22';
  if (dark) {
    fill.addColorStop(0, '#4c3f37');
    fill.addColorStop(1, '#16110e');
    ctx.strokeStyle = '#e6d3a1';
  } else {
    fill.addColorStop(0, '#fffaf3');
    fill.addColorStop(1, '#e4d2b8');
    ctx.strokeStyle = '#3a2a22';
  }
  ctx.fillStyle = fill;
  ctx.lineWidth = 2.5;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.shadowColor = 'rgba(16, 10, 6, 0.4)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 3;
  if (dark && piece.type === 'n') {
    ctx.translate(100, 0);
    ctx.scale(-1, 1);
  }
  tracePiece(ctx, piece.type);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.stroke();
  paintPieceDetails(ctx, piece.type, detail);
  ctx.restore();
}

function tracePiece(ctx: CanvasRenderingContext2D, type: PieceSymbol): void {
  ctx.beginPath();
  if (type === 'p') {
    ctx.ellipse(50, 84, 22, 7.5, 0, 0, Math.PI * 2);
    ctx.moveTo(62, 74);
    ctx.lineTo(58, 52);
    ctx.lineTo(42, 52);
    ctx.lineTo(38, 74);
    ctx.closePath();
    ctx.moveTo(64, 38);
    ctx.arc(50, 38, 14, 0, Math.PI * 2);
    return;
  }
  if (type === 'r') {
    ctx.moveTo(24, 88); ctx.lineTo(76, 88); ctx.lineTo(72, 76); ctx.lineTo(68, 76);
    ctx.lineTo(66, 64); ctx.lineTo(70, 38); ctx.lineTo(76, 38); ctx.lineTo(76, 20);
    ctx.lineTo(62, 20); ctx.lineTo(62, 28); ctx.lineTo(54, 28); ctx.lineTo(54, 20);
    ctx.lineTo(46, 20); ctx.lineTo(46, 28); ctx.lineTo(38, 28); ctx.lineTo(38, 20);
    ctx.lineTo(24, 20); ctx.lineTo(24, 38); ctx.lineTo(30, 38); ctx.lineTo(34, 64);
    ctx.lineTo(32, 76); ctx.lineTo(28, 76); ctx.closePath();
    return;
  }
  if (type === 'b') {
    ctx.ellipse(50, 86, 22, 7, 0, 0, Math.PI * 2);
    ctx.moveTo(36, 78); ctx.quadraticCurveTo(32, 60, 40, 46);
    ctx.quadraticCurveTo(28, 36, 40, 22); ctx.quadraticCurveTo(50, 8, 60, 22);
    ctx.quadraticCurveTo(72, 36, 60, 46); ctx.quadraticCurveTo(68, 60, 64, 78);
    ctx.closePath();
    return;
  }
  if (type === 'q') {
    ctx.ellipse(50, 86, 24, 7.5, 0, 0, Math.PI * 2);
    ctx.moveTo(30, 78); ctx.lineTo(34, 48); ctx.lineTo(24, 30); ctx.lineTo(36, 42);
    ctx.lineTo(42, 18); ctx.lineTo(50, 38); ctx.lineTo(58, 16); ctx.lineTo(64, 40);
    ctx.lineTo(78, 26); ctx.lineTo(68, 48); ctx.lineTo(72, 78); ctx.closePath();
    return;
  }
  if (type === 'k') {
    ctx.ellipse(50, 88, 24, 7, 0, 0, Math.PI * 2);
    ctx.moveTo(32, 80); ctx.lineTo(36, 50); ctx.lineTo(28, 42); ctx.lineTo(42, 42);
    ctx.lineTo(42, 32); ctx.lineTo(34, 32); ctx.lineTo(34, 24); ctx.lineTo(42, 24);
    ctx.lineTo(42, 16); ctx.lineTo(58, 16); ctx.lineTo(58, 24); ctx.lineTo(66, 24);
    ctx.lineTo(66, 32); ctx.lineTo(58, 32); ctx.lineTo(58, 42); ctx.lineTo(72, 42);
    ctx.lineTo(64, 50); ctx.lineTo(68, 80); ctx.closePath();
    return;
  }
  ctx.moveTo(22, 86); ctx.lineTo(68, 86); ctx.quadraticCurveTo(74, 74, 58, 70);
  ctx.quadraticCurveTo(78, 66, 72, 50); ctx.quadraticCurveTo(84, 42, 70, 30);
  ctx.lineTo(78, 34); ctx.quadraticCurveTo(64, 18, 52, 28); ctx.quadraticCurveTo(58, 12, 42, 16);
  ctx.quadraticCurveTo(28, 8, 30, 26); ctx.quadraticCurveTo(16, 34, 24, 48);
  ctx.quadraticCurveTo(12, 58, 26, 66); ctx.quadraticCurveTo(18, 74, 30, 78);
  ctx.closePath();
}

function paintPieceDetails(ctx: CanvasRenderingContext2D, type: PieceSymbol, detail: string): void {
  ctx.save();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = detail;
  ctx.strokeStyle = detail;
  ctx.lineWidth = 2;
  if (type === 'n') {
    ctx.beginPath(); ctx.arc(54, 32, 2.3, 0, Math.PI * 2); ctx.fill();
  } else if (type === 'b') {
    ctx.beginPath(); ctx.moveTo(50, 30); ctx.lineTo(50, 48); ctx.stroke();
    ctx.beginPath(); ctx.arc(50, 16, 3.2, 0, Math.PI * 2); ctx.fill();
  } else if (type === 'q') {
    for (const [x, y] of [[24, 30], [42, 18], [50, 16], [58, 16], [78, 26]] as const) {
      ctx.beginPath(); ctx.arc(x, y, 3.2, 0, Math.PI * 2); ctx.fill();
    }
  } else if (type === 'r') {
    ctx.fillStyle = detail === '#e6d3a1' ? '#1c1612' : '#f6efe4';
    ctx.fillRect(46, 48, 8, 16);
  }
  ctx.restore();
}
