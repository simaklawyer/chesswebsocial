import { Chess, type Square } from 'chess.js';
import { CanvasChessRenderer } from './render/CanvasChessRenderer';
import { createChessScene } from './render/scene';
import './style.css';

const root = document.querySelector<HTMLDivElement>('#app');
if (!root) throw new Error('Application root #app was not found');

root.innerHTML = `
  <main class="app">
    <header class="topbar">
      <a class="brand" href="#" aria-label="ChessWebSocial — главная">
        <span class="brand-mark">♞</span>
        <span class="brand-name">CHESS<span>WEB</span>SOCIAL</span>
      </a>
      <div class="topbar-right">
        <span class="mode-chip"><i></i> ЛОКАЛЬНАЯ ИГРА</span>
        <span class="topbar-label">ДЕМО-СБОРКА</span>
      </div>
    </header>

    <section class="workspace">
      <div class="play-column">
        <div class="players">
          <div class="player-card opponent">
            <div class="avatar black-avatar">♚</div>
            <div class="player-meta">
              <strong>Чёрные</strong>
              <span>Локальный соперник</span>
            </div>
            <div class="clock" id="black-clock">10:00</div>
          </div>
        </div>

        <div class="board-frame">
          <canvas id="chess-board" class="board-canvas" role="application"
            aria-label="Шахматная доска. Нажмите фигуру, затем клетку для хода."
            tabindex="0"></canvas>
        </div>

        <div class="players bottom-player">
          <div class="player-card current">
            <div class="avatar white-avatar">♔</div>
            <div class="player-meta">
              <strong>Белые</strong>
              <span>Вы играете за белых</span>
            </div>
            <div class="clock active-clock" id="white-clock">10:00</div>
          </div>
        </div>
      </div>

      <aside class="side-panel">
        <div class="panel-heading">
          <div>
            <p class="eyebrow">CHESSWEBSOCIAL</p>
            <h1>Партия</h1>
          </div>
          <span class="live-dot" id="live-indicator" title="Локальный режим"></span>
        </div>

        <div class="turn-card">
          <span class="turn-icon" id="turn-icon">♙</span>
          <div>
            <span class="eyebrow">ТЕКУЩИЙ ХОД</span>
            <strong id="status">Ход белых</strong>
          </div>
        </div>

        <div class="section-title">
          <span>История ходов</span>
          <span class="muted" id="move-count">0 ходов</span>
        </div>
        <div class="move-list" id="move-list" aria-live="polite">
          <div class="empty-moves">Сделайте первый ход</div>
        </div>

        <div class="panel-actions">
          <button class="action-button secondary" id="undo" type="button" disabled>
            <span class="action-icon">↶</span> Отменить
          </button>
          <button class="action-button secondary" id="flip" type="button">
            <span class="action-icon">⇅</span> Перевернуть
          </button>
          <button class="action-button primary" id="reset" type="button">
            <span class="action-icon">＋</span> Новая партия
          </button>
        </div>

        <div class="panel-footnote">
          <span class="footnote-icon">◆</span>
          <span>Локальный режим для проверки доски и шахматной механики. Онлайн-игра подключается отдельно.</span>
        </div>
      </aside>
    </section>

    <div class="promotion-backdrop" id="promotion" hidden>
      <div class="promotion-dialog" role="dialog" aria-modal="true" aria-labelledby="promotion-title">
        <p class="eyebrow">ПРЕВРАЩЕНИЕ ПЕШКИ</p>
        <h2 id="promotion-title">Выберите фигуру</h2>
        <div class="promotion-options">
          <button type="button" data-promotion="q" aria-label="Ферзь">♕</button>
          <button type="button" data-promotion="r" aria-label="Ладья">♖</button>
          <button type="button" data-promotion="b" aria-label="Слон">♗</button>
          <button type="button" data-promotion="n" aria-label="Конь">♘</button>
        </div>
        <button class="promotion-cancel" id="cancel-promotion" type="button">Отмена</button>
      </div>
    </div>

    <footer class="footer">
      <span>CHESSWEBSOCIAL</span>
      <span>Шахматы · Точность · Соперничество</span>
    </footer>
  </main>
`;

const canvas = document.querySelector<HTMLCanvasElement>('#chess-board');
if (!canvas) throw new Error('Chess canvas was not found');

const game = new Chess();
const renderer = new CanvasChessRenderer(canvas);
const status = document.querySelector<HTMLElement>('#status')!;
const moveCount = document.querySelector<HTMLElement>('#move-count')!;
const moveList = document.querySelector<HTMLElement>('#move-list')!;
const turnIcon = document.querySelector<HTMLElement>('#turn-icon')!;
const undoButton = document.querySelector<HTMLButtonElement>('#undo')!;
const promotionLayer = document.querySelector<HTMLDivElement>('#promotion')!;
const promotionCancel = document.querySelector<HTMLButtonElement>('#cancel-promotion')!;
const whiteClock = document.querySelector<HTMLElement>('#white-clock')!;
const blackClock = document.querySelector<HTMLElement>('#black-clock')!;

let selected: Square | null = null;
let orientation: 'white' | 'black' = 'white';
let pendingPromotion: { from: Square; to: Square } | null = null;
let pointer: {
  id: number;
  from: Square | null;
  startX: number;
  startY: number;
  dragging: boolean;
} | null = null;
let animationFrame: number | null = null;
let lastFrameTime = 0;
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function formatClock(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function statusText(): string {
  if (game.isCheckmate()) return `Мат — ${game.turn() === 'w' ? 'чёрные' : 'белые'} победили`;
  if (game.isStalemate()) return 'Пат — ничья';
  if (game.isThreefoldRepetition()) return 'Ничья — троекратное повторение';
  if (game.isInsufficientMaterial()) return 'Ничья — недостаточно материала';
  if (game.isDraw()) return 'Ничья';
  if (game.isCheck()) return `Шах — ход ${game.turn() === 'w' ? 'белых' : 'чёрных'}`;
  return game.turn() === 'w' ? 'Ход белых' : 'Ход чёрных';
}

function renderMoves(): void {
  const history = game.history({ verbose: true });
  moveCount.textContent = `${Math.ceil(history.length / 2)} ${history.length === 1 ? 'полуход' : 'полуходов'}`;
  moveList.replaceChildren();
  if (history.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-moves';
    empty.textContent = 'Сделайте первый ход';
    moveList.append(empty);
    return;
  }

  for (let index = 0; index < history.length; index += 2) {
    const row = document.createElement('div');
    row.className = 'move-row';
    const number = document.createElement('span');
    number.className = 'move-number';
    number.textContent = `${Math.floor(index / 2) + 1}.`;
    const white = document.createElement('span');
    white.className = 'move-san';
    white.textContent = history[index]?.san ?? '';
    const black = document.createElement('span');
    black.className = 'move-san black-san';
    black.textContent = history[index + 1]?.san ?? '—';
    if (index + 2 === history.length) {
      (history[index + 1] ? black : white).classList.add('latest-move');
    }
    row.append(number, white, black);
    moveList.append(row);
  }
  moveList.scrollTop = moveList.scrollHeight;
}

function render(): void {
  const last = game.history({ verbose: true }).at(-1);
  const checkSquare = game.isCheck()
    ? game.board().flatMap((rank, row) => rank.map((piece, col) =>
        piece?.type === 'k' && piece.color === game.turn()
          ? (`${'abcdefgh'[col]}${8 - row}` as Square)
          : null
      )).find((square): square is Square => square !== null) ?? null
    : null;

  renderer.setScene(createChessScene(game, { orientation, selected }));
  renderer.draw();

  status.textContent = statusText();
  turnIcon.textContent = game.isCheckmate() || game.isCheck() ? '♛' : game.turn() === 'w' ? '♙' : '♟';
  turnIcon.classList.toggle('black-turn', game.turn() === 'b');
  undoButton.disabled = game.history().length === 0;
  whiteClock.classList.toggle('clock-active', game.turn() === 'w' && !game.isGameOver());
  blackClock.classList.toggle('clock-active', game.turn() === 'b' && !game.isGameOver());
  whiteClock.textContent = formatClock(600);
  blackClock.textContent = formatClock(600);
  renderMoves();
  canvas.setAttribute('aria-label',
    `Шахматная доска. ${statusText()}. ${selected ? `Выбрана клетка ${selected}.` : 'Выберите фигуру.'}`
  );
  if (last) {
    canvas.dataset.lastMove = `${last.from}-${last.to}`;
  } else {
    delete canvas.dataset.lastMove;
  }
  void checkSquare;
}

function finishAnimation(from: Square, to: Square): void {
  if (prefersReducedMotion) {
    renderer.draw();
    return;
  }
  renderer.animate(from, to, 180, () => {
    animationFrame = null;
    renderer.draw();
  });
  lastFrameTime = 0;
  const frame = (timestamp: number): void => {
    if (animationFrame === null && lastFrameTime === 0) {
      // The completion callback owns the single active tween.
    }
    const delta = lastFrameTime === 0 ? 0 : (timestamp - lastFrameTime) / 1000;
    lastFrameTime = timestamp;
    renderer.tick(delta);
    renderer.draw();
    animationFrame = requestAnimationFrame(frame);
    // The animation callback clears the active marker when the tween ends.
  };
  if (animationFrame !== null) cancelAnimationFrame(animationFrame);
  animationFrame = requestAnimationFrame(frame);
}

function commitMove(from: Square, to: Square, promotion?: 'q' | 'r' | 'b' | 'n'): boolean {
  try {
    const move = game.move({ from, to, ...(promotion ? { promotion } : {}) });
    selected = null;
    pendingPromotion = null;
    promotionLayer.hidden = true;
    render();
    finishAnimation(move.from, move.to);
    return true;
  } catch {
    return false;
  }
}

function attemptMove(from: Square, to: Square): void {
  const choices = game.moves({ square: from, verbose: true }).filter((move) => move.to === to);
  if (choices.length === 0) {
    const piece = game.get(to);
    if (piece?.color === game.turn()) {
      selected = to;
    } else {
      selected = null;
    }
    render();
    return;
  }
  const promotions = choices.filter((move) => move.promotion);
  if (promotions.length > 1) {
    pendingPromotion = { from, to };
    promotionLayer.hidden = false;
    promotionLayer.querySelector<HTMLButtonElement>('[data-promotion="q"]')?.focus();
    return;
  }
  commitMove(from, to, promotions[0]?.promotion as 'q' | 'r' | 'b' | 'n' | undefined);
}

function selectSquare(square: Square): void {
  if (game.isGameOver() || pendingPromotion) return;
  if (selected) {
    if (selected === square) {
      selected = null;
      render();
      return;
    }
    attemptMove(selected, square);
    return;
  }
  const piece = game.get(square);
  if (piece && piece.color === game.turn()) selected = square;
  render();
}

function resizeBoard(): void {
  const width = canvas.parentElement?.clientWidth ?? 320;
  renderer.resize(width);
  render();
}

canvas.addEventListener('pointerdown', (event: PointerEvent) => {
  if (pendingPromotion || game.isGameOver()) return;
  const squareText = renderer.clientToSquare(event.clientX, event.clientY);
  if (!squareText) return;
  const square = squareText as Square;
  const piece = game.get(square);
  pointer = {
    id: event.pointerId,
    from: piece?.color === game.turn() ? square : null,
    startX: event.clientX,
    startY: event.clientY,
    dragging: false,
  };
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', (event: PointerEvent) => {
  if (!pointer || pointer.id !== event.pointerId || !pointer.from) return;
  if (!pointer.dragging && Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) > 6) {
    pointer.dragging = true;
    selected = pointer.from;
  }
  if (pointer.dragging) {
    const piece = game.get(pointer.from);
    if (piece) renderer.setDrag({ type: piece.type, color: piece.color }, event.clientX, event.clientY, pointer.from);
    renderer.setScene(createChessScene(game, { orientation, selected }));
    renderer.draw();
  }
});

canvas.addEventListener('pointerup', (event: PointerEvent) => {
  if (!pointer || pointer.id !== event.pointerId) return;
  const state = pointer;
  pointer = null;
  const squareText = renderer.clientToSquare(event.clientX, event.clientY);
  renderer.clearDrag();
  if (state.dragging) {
    if (state.from && squareText) attemptMove(state.from, squareText as Square);
    else render();
  } else if (squareText) {
    selectSquare(squareText as Square);
  } else {
    render();
  }
});

canvas.addEventListener('pointercancel', () => {
  pointer = null;
  renderer.clearDrag();
  render();
});

canvas.addEventListener('keydown', (event: KeyboardEvent) => {
  if (event.key === 'Escape' && selected) {
    selected = null;
    render();
  }
});

document.querySelector<HTMLButtonElement>('#reset')!.addEventListener('click', () => {
  game.reset();
  selected = null;
  pendingPromotion = null;
  promotionLayer.hidden = true;
  renderer.clearDrag();
  if (animationFrame !== null) cancelAnimationFrame(animationFrame);
  animationFrame = null;
  render();
});

undoButton.addEventListener('click', () => {
  if (pendingPromotion) return;
  if (game.undo()) {
    selected = null;
    render();
  }
});

document.querySelector<HTMLButtonElement>('#flip')!.addEventListener('click', () => {
  orientation = orientation === 'white' ? 'black' : 'white';
  render();
});

promotionLayer.querySelectorAll<HTMLButtonElement>('[data-promotion]').forEach((button) => {
  button.addEventListener('click', () => {
    if (!pendingPromotion) return;
    const piece = button.dataset.promotion as 'q' | 'r' | 'b' | 'n';
    commitMove(pendingPromotion.from, pendingPromotion.to, piece);
  });
});

promotionCancel.addEventListener('click', () => {
  pendingPromotion = null;
  promotionLayer.hidden = true;
  selected = null;
  render();
});

promotionLayer.addEventListener('click', (event) => {
  if (event.target === promotionLayer) {
    pendingPromotion = null;
    promotionLayer.hidden = true;
    selected = null;
    render();
  }
});

if (typeof ResizeObserver !== 'undefined') {
  const resizeObserver = new ResizeObserver(resizeBoard);
  if (canvas.parentElement) resizeObserver.observe(canvas.parentElement);
} else {
  window.addEventListener('resize', resizeBoard);
}

renderer.resize(canvas.parentElement?.clientWidth ?? 320);
render();
