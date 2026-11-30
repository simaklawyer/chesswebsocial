import { Chess, type Square } from "chess.js";
import "./style.css";

const root = document.querySelector<HTMLDivElement>("#app");
if (!root) throw new Error("Application root #app was not found");

const game = new Chess();
root.innerHTML = "<main class='app'><header><b>♞ CHESSWEBSOCIAL</b><span id='status'>Ход белых</span></header><section><div class='board' id='board' aria-label='Шахматная доска'></div><aside><small>ЛОКАЛЬНАЯ ИГРА</small><h1>Шахматы</h1><p>Стартовая сборка для проверки шахматной логики. Архитектура будет уточнена после аудита вариантов проекта.</p><p id='last-move'>Последний ход: —</p><button id='reset'>Новая партия</button></aside></section></main>";

const board = document.querySelector<HTMLDivElement>("#board")!;
const status = document.querySelector<HTMLSpanElement>("#status")!;
const lastMove = document.querySelector<HTMLParagraphElement>("#last-move")!;
const files = "abcdefgh";
const glyphs: Record<string, string> = { wk:"♔", wq:"♕", wr:"♖", wb:"♗", wn:"♘", wp:"♙", bk:"♚", bq:"♛", br:"♜", bb:"♝", bn:"♞", bp:"♟" };
let selected: Square | null = null;
let targets = new Set<Square>();

function render(): void {
  board.replaceChildren();
  game.board().forEach((rank, row) => rank.forEach((piece, col) => {
    const square = (files[col] + String(8 - row)) as Square;
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "square " + ((row + col) % 2 === 0 ? "light" : "dark");
    cell.setAttribute("aria-label", square);
    if (selected === square) cell.classList.add("selected");
    if (targets.has(square)) cell.classList.add(piece ? "capture" : "target");
    if (piece) {
      const span = document.createElement("span");
      span.className = piece.color === "w" ? "white-piece" : "black-piece";
      span.textContent = glyphs[piece.color + piece.type];
      cell.append(span);
    }
    cell.addEventListener("click", () => onSquare(square));
    board.append(cell);
  }));
  status.textContent = game.isCheckmate() ? "Мат" : game.isDraw() ? "Ничья" : game.isCheck() ? "Шах" : game.turn() === "w" ? "Ход белых" : "Ход чёрных";
}

function onSquare(square: Square): void {
  if (selected) {
    try {
      const move = game.move({ from: selected, to: square, promotion: "q" });
      if (move) {
        lastMove.textContent = "Последний ход: " + move.from + " → " + move.to;
        selected = null;
        targets.clear();
        render();
        return;
      }
    } catch { /* Illegal move: allow selecting another own piece. */ }
  }
  const piece = game.get(square);
  if (piece && piece.color === game.turn()) {
    selected = square;
    targets = new Set(game.moves({ square, verbose: true }).map(move => move.to));
  } else {
    selected = null;
    targets.clear();
  }
  render();
}

document.querySelector<HTMLButtonElement>("#reset")!.addEventListener("click", () => {
  game.reset(); selected = null; targets.clear(); lastMove.textContent = "Последний ход: —"; render();
});
render();
