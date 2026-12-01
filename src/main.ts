import { Chess, type Square } from 'chess.js';
import { winnerAfterTimeout } from './services/multiplayer/timeoutRules';
import { MultiplayerService } from './services/multiplayer/MultiplayerService';
import { shouldApplyGameSnapshot } from './services/multiplayer/snapshotOrdering';
import { isSupabaseConfigured } from './services/supabase/client';
import type { MultiplayerGame, RematchOffer, TimeControl } from './services/multiplayer/types';
import { CanvasChessRenderer } from './render/CanvasChessRenderer';
import { SoundManager } from './services/audio/SoundManager';
import { DevAdapter } from './services/platform/DevAdapter';
import { PlatformManager } from './services/platform/PlatformManager';
import { YandexAdapter } from './services/platform/YandexAdapter';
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
              <span>Игрок 2</span>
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
              <span>Игрок 1 · локальная партия</span>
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

        <section class="online-panel" id="online-panel" aria-label="Онлайн-игра">
          <div class="online-panel-heading">
            <div>
              <p class="eyebrow">СЕТЕВАЯ ИГРА</p>
              <strong>Играть онлайн</strong>
            </div>
            <span class="online-connection-dot" id="online-connection-dot"></span>
          </div>
          <p class="online-status" id="online-status" aria-live="polite">Проверяем настройки подключения…</p>
          <p class="online-hint" id="online-hint">Для онлайн-игры нужны адрес Supabase и публичный ключ проекта.</p>
          <label class="online-field-label" for="online-time-control">Контроль времени</label>
          <select class="online-select" id="online-time-control">
            <option value="3+0">3 + 0 · Блиц</option>
            <option value="5+0" selected>5 + 0 · Быстрая</option>
            <option value="10+0">10 + 0 · Классика</option>
          </select>
          <div class="online-actions">
            <button class="online-button primary" id="online-find" type="button" disabled>Найти соперника</button>
            <button class="online-button" id="online-create-private" type="button" disabled>Создать комнату</button>
          </div>
          <div class="online-join-row">
            <input class="online-code-input" id="online-invite-code" type="text" inputmode="text"
              autocomplete="off" maxlength="8" placeholder="Код комнаты" aria-label="Код приватной комнаты" disabled>
            <button class="online-button compact" id="online-join-private" type="button" disabled>Войти</button>
          </div>
          <div class="online-room-code" id="online-room-code" hidden>
            <span>Код комнаты: <strong id="online-room-code-value"></strong></span>
            <button class="online-copy-button" id="online-copy-code" type="button">Копировать</button>
          </div>
          <div class="online-active-actions" id="online-active-actions" hidden>
            <button class="online-button danger" id="online-cancel" type="button" hidden>Отменить ожидание</button>
            <button class="online-button danger" id="online-resign" type="button" hidden>Сдаться</button>
            <button class="online-button danger" id="online-claim-timeout" type="button" hidden disabled>Заявить просрочку</button>
            <button class="online-button" id="online-rematch-request" type="button" hidden>Предложить реванш</button>
          </div>
          <div class="online-rematch-box" id="online-rematch-box" hidden>
            <span id="online-rematch-text">Соперник предлагает реванш</span>
            <div>
              <button class="online-button compact" id="online-rematch-accept" type="button">Принять</button>
              <button class="online-button compact" id="online-rematch-decline" type="button">Отклонить</button>
            </div>
          </div>
        </section>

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
          <button class="action-button secondary" id="sound-toggle" type="button" aria-pressed="true">
            <span class="action-icon">♫</span> Звук: вкл
          </button>
          <button class="action-button secondary" id="bot-toggle" type="button" aria-pressed="false">
            <span class="action-icon">♞</span> Играть с ботом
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

const canvas = document.querySelector<HTMLCanvasElement>('#chess-board')!;


let game = new Chess();
const renderer = new CanvasChessRenderer(canvas);
const sounds = new SoundManager();
const soundToggle = document.querySelector<HTMLButtonElement>('#sound-toggle')!;
const botToggle = document.querySelector<HTMLButtonElement>('#bot-toggle')!;
const multiplayer = isSupabaseConfigured() ? new MultiplayerService() : null;
const onlineStatus = document.querySelector<HTMLElement>('#online-status')!;
const onlineHint = document.querySelector<HTMLElement>('#online-hint')!;
const onlineConnectionDot = document.querySelector<HTMLElement>('#online-connection-dot')!;
const onlineTimeControl = document.querySelector<HTMLSelectElement>('#online-time-control')!;
const onlineFindButton = document.querySelector<HTMLButtonElement>('#online-find')!;
const onlineCreatePrivateButton = document.querySelector<HTMLButtonElement>('#online-create-private')!;
const onlineInviteCode = document.querySelector<HTMLInputElement>('#online-invite-code')!;
const onlineJoinPrivateButton = document.querySelector<HTMLButtonElement>('#online-join-private')!;
const onlineRoomCode = document.querySelector<HTMLElement>('#online-room-code')!;
const onlineRoomCodeValue = document.querySelector<HTMLElement>('#online-room-code-value')!;
const onlineCopyCodeButton = document.querySelector<HTMLButtonElement>('#online-copy-code')!;
const onlineActiveActions = document.querySelector<HTMLElement>('#online-active-actions')!;
const onlineCancelButton = document.querySelector<HTMLButtonElement>('#online-cancel')!;
const onlineResignButton = document.querySelector<HTMLButtonElement>('#online-resign')!;
const onlineClaimTimeoutButton = document.querySelector<HTMLButtonElement>('#online-claim-timeout')!;
const onlineRematchRequestButton = document.querySelector<HTMLButtonElement>('#online-rematch-request')!;
const onlineRematchBox = document.querySelector<HTMLElement>('#online-rematch-box')!;
const onlineRematchText = document.querySelector<HTMLElement>('#online-rematch-text')!;
const onlineRematchAcceptButton = document.querySelector<HTMLButtonElement>('#online-rematch-accept')!;
const onlineRematchDeclineButton = document.querySelector<HTMLButtonElement>('#online-rematch-decline')!;
const modeChip = document.querySelector<HTMLElement>('.mode-chip')!;
const topbarLabel = document.querySelector<HTMLElement>('.topbar-label')!;
const platformTarget = import.meta.env.VITE_PLATFORM ?? 'dev';
const platformAdapter = platformTarget === 'yandex' ? new YandexAdapter() : new DevAdapter();
const platformManager = new PlatformManager(platformAdapter);

if (platformTarget === 'yandex') {
  modeChip.innerHTML = '<i></i> YANDEX GAMES';
  topbarLabel.textContent = 'PLATFORM BUILD';
} else if (platformTarget === 'vk') {
  modeChip.innerHTML = '<i></i> VK SDK NOT CONFIGURED';
  topbarLabel.textContent = 'WEB PREVIEW ONLY';
  console.warn('[platform] VK adapter is not implemented; using the safe web adapter.');
} else {
  modeChip.innerHTML = '<i></i> WEB GAME';
  topbarLabel.textContent = 'LOCAL WEB BUILD';
}

const opponentName = document.querySelector<HTMLElement>('.opponent .player-meta strong')!;
const opponentDescription = document.querySelector<HTMLElement>('.opponent .player-meta span')!;
let soundEnabled = true;
let botMode = false;
let botThinking = false;
let botRequestId = 0;
const botWorker = new Worker(new URL('./features/bot/bot.worker.ts', import.meta.url), { type: 'module' });

const status = document.querySelector<HTMLElement>('#status')!;
const moveCount = document.querySelector<HTMLElement>('#move-count')!;
const moveList = document.querySelector<HTMLElement>('#move-list')!;
const turnIcon = document.querySelector<HTMLElement>('#turn-icon')!;
const undoButton = document.querySelector<HTMLButtonElement>('#undo')!;
const promotionLayer = document.querySelector<HTMLDivElement>('#promotion')!;
const promotionCancel = document.querySelector<HTMLButtonElement>('#cancel-promotion')!;
const whiteClock = document.querySelector<HTMLElement>('#white-clock')!;
const blackClock = document.querySelector<HTMLElement>('#black-clock')!;
const whitePlayerName = document.querySelector<HTMLElement>('.bottom-player .player-meta strong')!;
const whitePlayerDescription = document.querySelector<HTMLElement>('.bottom-player .player-meta span')!;
const resetButton = document.querySelector<HTMLButtonElement>('#reset')!;

interface ClockSnapshot {
  whiteMs: number;
  blackMs: number;
  running: boolean;
  timedOutColor: 'w' | 'b' | null;
}

let whiteMs = 10 * 60_000;
let blackMs = 10 * 60_000;
let clockStartedAt: number | null = null;
let timedOutColor: 'w' | 'b' | null = null;
const clockHistory: ClockSnapshot[] = [];
let localClockShouldResumeAfterPlatformPause = false;
let platformPausedState = false;

let onlinePlayerId: string | null = null;
let onlineGame: MultiplayerGame | null = null;
let pendingRematch: RematchOffer | null = null;
let onlineMode = false;
let onlineActionPending = false;
let gameUnsubscribe: (() => void) | null = null;
let rematchUnsubscribe: (() => void) | null = null;
let heartbeatTimer: number | null = null;

function setOnlineNotice(message: string, detail?: string): void {
  onlineStatus.textContent = message;
  if (detail !== undefined) onlineHint.textContent = detail;
  onlineConnectionDot.classList.toggle('connected', Boolean(multiplayer && onlinePlayerId));
}

function stopHeartbeat(): void {
  if (heartbeatTimer !== null) {
    window.clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function updateOnlineControls(): void {
  const ready = Boolean(multiplayer && onlinePlayerId);
  const waiting = onlineGame?.status === 'waiting';
  const playing = onlineGame?.status === 'playing';
  const finished = onlineGame?.status === 'finished';
  const active = waiting || playing;
  const currentClock = game.turn() === 'w' ? whiteMs : blackMs;
  const hasPrivateCode = waiting && onlineGame?.room_type === 'private' && Boolean(onlineGame.invite_code);

  onlineFindButton.disabled = !ready || onlineActionPending || Boolean(active);
  onlineCreatePrivateButton.disabled = !ready || onlineActionPending || Boolean(active);
  onlineTimeControl.disabled = !ready || onlineActionPending || Boolean(active);
  onlineInviteCode.disabled = !ready || onlineActionPending || Boolean(active);
  onlineJoinPrivateButton.disabled = !ready || onlineActionPending || Boolean(active) || onlineInviteCode.value.trim().length !== 8;

  onlineActiveActions.hidden = !active && !finished;
  onlineCancelButton.hidden = !waiting;
  onlineCancelButton.disabled = onlineActionPending;
  onlineResignButton.hidden = !playing;
  onlineResignButton.disabled = onlineActionPending;
  onlineClaimTimeoutButton.hidden = !playing;
  onlineClaimTimeoutButton.disabled = onlineActionPending || currentClock > 0;
  onlineRematchRequestButton.hidden = !finished;
  onlineRematchRequestButton.disabled = !ready || onlineActionPending;

  onlineRoomCode.hidden = !hasPrivateCode;
  onlineRoomCodeValue.textContent = hasPrivateCode ? onlineGame?.invite_code ?? '' : '';
  const incomingRematch = pendingRematch?.status === 'pending' &&
    pendingRematch.to_player_id === onlinePlayerId;
  onlineRematchBox.hidden = !incomingRematch;
  onlineRematchAcceptButton.disabled = !ready || onlineActionPending;
  onlineRematchDeclineButton.disabled = !ready || onlineActionPending;

  onlineFindButton.hidden = Boolean(active);
  onlineCreatePrivateButton.hidden = Boolean(active);
  onlineInviteCode.parentElement?.classList.toggle('online-inactive', Boolean(active));
  resetButton.innerHTML = onlineMode
    ? '<span class="action-icon">↩</span> Выйти в локальный режим'
    : '<span class="action-icon">＋</span> Новая партия';
}

function canCurrentPlayerMove(allowPromotion = false): boolean {
  if (timedOutColor !== null || game.isGameOver() || botThinking || (!allowPromotion && pendingPromotion)) return false;
  if (onlineActionPending) return false;
  if (!onlineMode) return !botMode || game.turn() !== 'b';
  if (!onlineGame || onlineGame.status !== 'playing' || !onlinePlayerId) return false;
  const remainingMs = game.turn() === 'w' ? whiteMs : blackMs;
  if (remainingMs <= 0) return false;
  const sideToMoveId = game.turn() === 'w'
    ? onlineGame.white_player_id
    : onlineGame.black_player_id;
  return sideToMoveId === onlinePlayerId;
}

function stopOnlineGameSubscription(): void {
  gameUnsubscribe?.();
  gameUnsubscribe = null;
  stopHeartbeat();
}

function applyOnlineGame(state: MultiplayerGame): void {
  if (!multiplayer || !onlinePlayerId) return;
  if (!shouldApplyGameSnapshot(onlineGame, state)) return;

  const previousId = onlineGame?.id ?? null;
  if (previousId !== state.id) stopOnlineGameSubscription();

  onlineGame = state;
  onlineMode = true;
  botMode = false;
  botThinking = false;
  botRequestId++;
  selected = null;
  pendingPromotion = null;
  promotionLayer.hidden = true;
  timedOutColor = null;
  clockHistory.length = 0;

  const restored = new Chess();
  let restoredPgn = false;
  if (state.pgn?.trim()) {
    try {
      restored.loadPgn(state.pgn);
      restoredPgn = restored.fen() === state.fen;
    } catch {
      restoredPgn = false;
    }
  }
  if (!restoredPgn) restored.load(state.fen);
  game = restored;

  whiteMs = Math.max(0, Number(state.white_time_ms ?? state.white_time_left * 1000));
  blackMs = Math.max(0, Number(state.black_time_ms ?? state.black_time_left * 1000));
  clockStartedAt = state.status === 'playing' ? Date.now() : null;

  const isWhite = state.white_player_id === onlinePlayerId;
  orientation = isWhite ? 'white' : 'black';
  whitePlayerName.textContent = isWhite ? 'Вы · белые' : 'Соперник · белые';
  whitePlayerDescription.textContent = 'Онлайн-партия';
  opponentName.textContent = state.black_player_id
    ? (isWhite ? 'Соперник · чёрные' : 'Вы · чёрные')
    : 'Ожидание соперника';
  opponentDescription.textContent = state.black_player_id ? 'Онлайн-партия' : 'Комната создана';

  if (previousId !== state.id) {
    gameUnsubscribe = multiplayer.subscribeToGame(
      state.id,
      (incoming) => applyOnlineGame(incoming),
      (channelStatus) => {
        if (channelStatus === 'CHANNEL_ERROR' || channelStatus === 'TIMED_OUT') {
          setOnlineNotice('Связь с комнатой восстанавливается', 'Доска остаётся доступной для просмотра; состояние синхронизируется с сервером.');
        } else if (channelStatus === 'SUBSCRIBED') {
          setOnlineNotice('Подключено к игровой комнате', 'Обновления партии поступают через Supabase Realtime.');
        }
      },
    );
  }

  if (state.status === 'waiting') {
    setOnlineNotice(
      state.room_type === 'private' ? 'Приватная комната создана' : 'Ищем соперника…',
      state.invite_code
        ? 'Отправьте сопернику код комнаты. Партия начнётся после его подключения.'
        : 'Ожидаем второго игрока. Не закрывайте страницу, пока идёт поиск.',
    );
    stopHeartbeat();
    heartbeatTimer = window.setInterval(async () => {
      if (!onlineGame || onlineGame.status !== 'waiting' || !multiplayer) return;
      try {
        const refreshed = await multiplayer.heartbeatWaitingGame();
        if (refreshed) applyOnlineGame(refreshed);
        else {
          stopHeartbeat();
          setOnlineNotice('Ожидание завершено', 'Комната больше не находится в очереди. Создайте новый поиск или войдите по коду.');
        }
      } catch (error) {
        setOnlineNotice('Не удалось продлить ожидание', error instanceof Error ? error.message : 'Проверьте соединение.');
      }
    }, 45_000);
  } else {
    stopHeartbeat();
    if (state.status === 'playing') {
      setOnlineNotice('Партия идёт', 'Ход и время проверяются сервером. При потере связи состояние восстановится из базы.');
    } else {
      const result = state.winner === 'draw'
        ? 'Ничья'
        : state.winner === 'white'
          ? 'Победили белые'
          : state.winner === 'black'
            ? 'Победили чёрные'
            : 'Партия завершена';
      setOnlineNotice(result, 'Можно предложить сопернику реванш или вернуться к локальной игре.');
    }
  }

  updateOnlineControls();
  render();
}

async function ensureOnlineIdentity(): Promise<string> {
  if (!multiplayer) throw new Error('Онлайн-режим не настроен. Добавьте публичные ключи Supabase в переменные окружения.');
  if (onlinePlayerId) return onlinePlayerId;

  onlinePlayerId = await multiplayer.ensurePlayerIdentity();
  rematchUnsubscribe = multiplayer.subscribeToRematches(onlinePlayerId, (offer) => {
    if (offer.to_player_id === onlinePlayerId && offer.status === 'pending') {
      pendingRematch = offer;
      onlineRematchText.textContent = 'Соперник предлагает реванш';
      updateOnlineControls();
      setOnlineNotice('Получено предложение реванша', 'Примите предложение, чтобы начать новую партию.');
      return;
    }

    if (
      offer.from_player_id === onlinePlayerId &&
      offer.status === 'accepted' &&
      offer.new_game_id
    ) {
      void multiplayer.getGame(offer.new_game_id)
        .then((nextGame) => applyOnlineGame(nextGame))
        .catch((error: unknown) => setOnlineNotice('Не удалось открыть реванш', error instanceof Error ? error.message : 'Ошибка загрузки партии.'));
    } else if (offer.from_player_id === onlinePlayerId && offer.status === 'declined') {
      setOnlineNotice('Соперник отказался от реванша');
    }
  });
  updateOnlineControls();
  return onlinePlayerId;
}

async function initializeOnline(): Promise<void> {
  if (!multiplayer) {
    setOnlineNotice('Онлайн не настроен', 'Укажите VITE_SUPABASE_URL и VITE_SUPABASE_PUBLISHABLE_KEY, затем включите Anonymous Auth в настройках Supabase.');
    updateOnlineControls();
    return;
  }

  setOnlineNotice('Подключаемся к Supabase…', 'Проверяем анонимную сессию и восстанавливаем незавершённую партию.');
  try {
    await ensureOnlineIdentity();
    const [activeGame, incomingOffer] = await Promise.all([
      multiplayer.recoverMyActiveGame(),
      multiplayer.getMyPendingRematch(),
    ]);
    if (incomingOffer) pendingRematch = incomingOffer;
    if (activeGame) {
      applyOnlineGame(activeGame);
      if (incomingOffer) {
        onlineRematchText.textContent = 'Соперник предлагает реванш';
        updateOnlineControls();
      }
    } else {
      setOnlineNotice('Подключено к Supabase', 'Вы можете искать соперника, создать приватную комнату или войти по коду.');
      updateOnlineControls();
    }
  } catch (error) {
    setOnlineNotice(
      'Не удалось подключиться',
      error instanceof Error
        ? error.message
        : 'Проверьте URL, публичный ключ проекта и доступность Anonymous Auth в Supabase.',
    );
    updateOnlineControls();
  }
}

async function submitOnlineMove(from: Square, to: Square, promotion?: 'q' | 'r' | 'b' | 'n'): Promise<void> {
  if (!multiplayer || !onlineGame || !canCurrentPlayerMove(true)) return;
  const candidate = new Chess();
  candidate.load(game.fen());
  let moveUci: string;
  let isCapture = false;
  try {
    const candidateMove = candidate.move({ from, to, ...(promotion ? { promotion } : {}) });
    if (!candidateMove) return;
    moveUci = `${candidateMove.from}${candidateMove.to}${candidateMove.promotion ?? ''}`;
    isCapture = Boolean(candidateMove.captured);
  } catch {
    return;
  }

  onlineActionPending = true;
  selected = null;
  pendingPromotion = null;
  promotionLayer.hidden = true;
  renderer.clearDrag();
  updateOnlineControls();
  status.textContent = 'Отправляем ход на сервер…';
  render();
  try {
    const updated = await multiplayer.sendMove(onlineGame.id, moveUci);
    sounds.play(isCapture ? 'capture' : 'move');
    applyOnlineGame(updated);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Сервер отклонил ход.';
    setOnlineNotice('Ход не принят', message);
    if (/STALE_GAME_STATE|POSITION_CHANGED|NOT_YOUR_TURN|GAME_NOT_FOUND/i.test(message)) {
      try {
        applyOnlineGame(await multiplayer.getGame(onlineGame.id));
      } catch {
        // Keep the last confirmed board if recovery is temporarily unavailable.
      }
    }
  } finally {
    onlineActionPending = false;
    updateOnlineControls();
    render();
  }
}

function leaveOnlineMode(): void {
  stopOnlineGameSubscription();
  onlineGame = null;
  pendingRematch = null;
  onlineMode = false;
  onlineActionPending = false;
  game = new Chess();
  botMode = false;
  botThinking = false;
  botRequestId++;
  whiteMs = 10 * 60_000;
  blackMs = 10 * 60_000;
  clockStartedAt = null;
  timedOutColor = null;
  clockHistory.length = 0;
  selected = null;
  pendingPromotion = null;
  promotionLayer.hidden = true;
  whitePlayerName.textContent = 'Белые';
  whitePlayerDescription.textContent = 'Игрок 1 · локальная партия';
  opponentName.textContent = 'Чёрные';
  opponentDescription.textContent = 'Игрок 2';
  renderer.clearDrag();
  if (animationFrame !== null) cancelAnimationFrame(animationFrame);
  animationFrame = null;
  renderer.cancelAnimation();
  setOnlineNotice(
    onlinePlayerId ? 'Подключено к Supabase' : 'Онлайн не настроен',
    'Сетевая партия сохранена на сервере. Её можно восстановить при следующем подключении.',
  );
  updateOnlineControls();
  render();
}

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
const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

function formatClock(milliseconds: number): string {
  const totalSeconds = Math.ceil(Math.max(0, milliseconds) / 1000);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function syncClock(): boolean {
  if (clockStartedAt === null || timedOutColor !== null || game.isGameOver()) return false;
  if (onlineMode && onlineGame?.status !== 'playing') return false;

  const now = Date.now();
  const elapsed = Math.max(0, now - clockStartedAt);
  clockStartedAt = now;
  if (game.turn() === 'w') {
    whiteMs = Math.max(0, whiteMs - elapsed);
    if (whiteMs === 0) {
      clockStartedAt = null;
      if (onlineMode) return true;
      timedOutColor = 'w';
      botThinking = false;
      botRequestId++;
      return true;
    }
  } else {
    blackMs = Math.max(0, blackMs - elapsed);
    if (blackMs === 0) {
      clockStartedAt = null;
      if (onlineMode) return true;
      timedOutColor = 'b';
      botThinking = false;
      botRequestId++;
      return true;
    }
  }
  return false;
}

function refreshClockUi(): void {
  whiteClock.textContent = formatClock(whiteMs);
  blackClock.textContent = formatClock(blackMs);
  const active = clockStartedAt !== null && timedOutColor === null && !game.isGameOver();
  whiteClock.classList.toggle('clock-active', active && game.turn() === 'w');
  blackClock.classList.toggle('clock-active', active && game.turn() === 'b');
}

platformManager.pauses.subscribe((paused) => {
  sounds.setMuted('platform', paused);

  // The pause controller may emit when a second reason is added while already
  // paused. Clock state changes only on the aggregate false/true transition.
  if (paused === platformPausedState) return;
  platformPausedState = paused;

  if (onlineMode) {
    // Online clocks remain server-authoritative and continue while this client is hidden.
    refreshClockUi();
    return;
  }

  if (paused) {
    const wasRunning = clockStartedAt !== null;
    const expired = syncClock();
    localClockShouldResumeAfterPlatformPause =
      wasRunning && !expired && timedOutColor === null && !game.isGameOver();
    clockStartedAt = null;
    if (expired) render();
    else refreshClockUi();
    return;
  }

  if (
    localClockShouldResumeAfterPlatformPause &&
    timedOutColor === null &&
    !game.isGameOver()
  ) {
    clockStartedAt = Date.now();
  }
  localClockShouldResumeAfterPlatformPause = false;
  refreshClockUi();
});

function timeoutText(): string {
  if (timedOutColor === null) return '';
  const expiredColor = timedOutColor === 'w' ? 'white' : 'black';
  const opponentColor = timedOutColor === 'w' ? 'b' : 'w';
  const opponentHasNonKingMaterial = game.board().some((rank) =>
    rank.some((piece) => piece?.color === opponentColor && piece.type !== 'k')
  );
  const winner = winnerAfterTimeout(expiredColor, opponentHasNonKingMaterial, game.isInsufficientMaterial());
  if (winner === 'draw') return 'Время вышло — ничья';
  return `Время вышло — ${winner === 'white' ? 'белые' : 'чёрные'} победили`;
}

function statusText(): string {
  if (onlineMode && onlineGame) {
    if (onlineActionPending) return 'Отправляем действие на сервер…';
    if (onlineGame.status === 'waiting') {
      return onlineGame.room_type === 'private' ? 'Ожидание подключения соперника' : 'Поиск соперника…';
    }
    if (onlineGame.status === 'finished') {
      if (onlineGame.winner === 'draw') return 'Партия завершена — ничья';
      if (onlineGame.winner === 'white') return 'Партия завершена — победили белые';
      if (onlineGame.winner === 'black') return 'Партия завершена — победили чёрные';
      return 'Партия завершена';
    }
    const currentClock = game.turn() === 'w' ? whiteMs : blackMs;
    if (currentClock <= 0) return 'Время истекло — подтвердите просрочку на сервере';
    if (game.isCheck()) {
      const player = game.turn() === 'w' ? 'белых' : 'чёрных';
      return `Шах — ход ${player}${canCurrentPlayerMove() ? ' (ваш ход)' : ' (ход соперника)'}`;
    }
    return canCurrentPlayerMove() ? 'Ваш ход' : 'Ход соперника';
  }
  if (timedOutColor !== null) return timeoutText();
  if (botThinking) return 'Компьютер думает…';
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
  const completedMoves = Math.ceil(history.length / 2);
  moveCount.textContent = `${completedMoves} ${completedMoves === 1 ? 'ход' : completedMoves > 1 && completedMoves < 5 ? 'хода' : 'ходов'}`;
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
  syncClock();
  renderer.setScene(createChessScene(game, { orientation, selected }));
  renderer.draw();

  status.textContent = statusText();
  turnIcon.textContent = game.isCheckmate() || game.isCheck() ? '♛' : game.turn() === 'w' ? '♙' : '♟';
  turnIcon.classList.toggle('black-turn', game.turn() === 'b');
  undoButton.disabled = onlineMode || game.history().length === 0;
  botToggle.disabled = onlineMode || game.history().length > 0 || botThinking;
  botToggle.setAttribute('aria-pressed', String(botMode));
  botToggle.innerHTML = `<span class="action-icon">♞</span> ${botMode ? 'Режим: с ботом' : 'Играть с ботом'}`;
  if (!onlineMode) {
    opponentName.textContent = botMode ? 'Компьютер' : 'Чёрные';
    opponentDescription.textContent = botMode ? 'Базовый тренировочный уровень' : 'Игрок 2';
  }
  modeChip.innerHTML = `<i></i> ${onlineMode ? 'ОНЛАЙН-ПАРТИЯ' : botMode ? 'ИГРА С БОТОМ' : 'ЛОКАЛЬНАЯ ИГРА'}`;
  refreshClockUi();
  updateOnlineControls();
  renderMoves();

  canvas.setAttribute(
    'aria-label',
    `Шахматная доска. ${statusText()}. ${selected ? `Выбрана клетка ${selected}.` : 'Выберите фигуру.'}`,
  );
}

function finishAnimation(from: Square, to: Square): void {
  if (animationFrame !== null) cancelAnimationFrame(animationFrame);
  renderer.cancelAnimation();
  if (prefersReducedMotion) {
    renderer.draw();
    return;
  }

  let active = true;
  renderer.animate(from, to, 180, () => {
    active = false;
    if (animationFrame !== null) cancelAnimationFrame(animationFrame);
    animationFrame = null;
    renderer.draw();
  });

  lastFrameTime = 0;
  const frame = (timestamp: number): void => {
    if (!active) return;
    const delta = lastFrameTime === 0 ? 0 : (timestamp - lastFrameTime) / 1000;
    lastFrameTime = timestamp;
    renderer.tick(delta);
    renderer.draw();
    if (active) animationFrame = requestAnimationFrame(frame);
  };
  animationFrame = requestAnimationFrame(frame);
}

function commitMove(
  from: Square,
  to: Square,
  promotion?: 'q' | 'r' | 'b' | 'n',
  fromBot = false,
): boolean {
  if (onlineMode) {
    if (fromBot || !canCurrentPlayerMove(true)) return false;
    void submitOnlineMove(from, to, promotion);
    return true;
  }
  if (timedOutColor !== null || game.isGameOver()) return false;
  if (botMode && game.turn() === 'b' && !botThinking && !fromBot) return false;
  if (fromBot && (!botMode || game.turn() !== 'b')) return false;
  syncClock();
  if (timedOutColor !== null) {
    render();
    return false;
  }

  const clockSnapshot: ClockSnapshot = {
    whiteMs,
    blackMs,
    running: clockStartedAt !== null,
    timedOutColor,
  };
  try {
    const move = game.move({ from, to, ...(promotion ? { promotion } : {}) });
    if (fromBot) botThinking = false;
    clockHistory.push(clockSnapshot);
    sounds.play(move.captured ? 'capture' : 'move');
    if (game.isCheckmate()) sounds.play('checkmate');
    else if (game.isCheck()) sounds.play('check');
    selected = null;
    pendingPromotion = null;
    promotionLayer.hidden = true;
    clockStartedAt = game.isGameOver() ? null : Date.now();
    render();
    finishAnimation(move.from, move.to);
    if (botMode && game.turn() === 'b' && !game.isGameOver()) requestBotMove();
    return true;
  } catch {
    return false;
  }
}

function attemptMove(from: Square, to: Square): void {
  if (!canCurrentPlayerMove()) return;
  if (botMode && game.turn() === 'b') return;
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
  if (!canCurrentPlayerMove()) return;
  if (botMode && game.turn() === 'b') return;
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

canvas.addEventListener('pointerdown', (event: PointerEvent) => {
  void sounds.unlock();
  if (!canCurrentPlayerMove()) return;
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

resetButton.addEventListener('click', async () => {
  if (onlineMode) {
    if (onlineGame?.status === 'waiting' && multiplayer) {
      try {
        if (onlineGame.room_type === 'private') await multiplayer.cancelPrivateGame(onlineGame.id);
        else await multiplayer.cancelPublicSearch(onlineGame.id);
      } catch (error) {
        setOnlineNotice('Не удалось отменить ожидание', error instanceof Error ? error.message : 'Повторите попытку.');
        return;
      }
    }
    leaveOnlineMode();
    setOnlineNotice('Локальный режим', 'Сетевая партия сохранена на сервере. Незавершённую игру можно восстановить при следующем подключении.');
    return;
  }
  botRequestId++;
  botThinking = false;
  game.reset();
  whiteMs = 10 * 60_000;
  blackMs = 10 * 60_000;
  clockStartedAt = null;
  timedOutColor = null;
  clockHistory.length = 0;
  selected = null;
  pendingPromotion = null;
  promotionLayer.hidden = true;
  renderer.clearDrag();
  if (animationFrame !== null) cancelAnimationFrame(animationFrame);
  animationFrame = null;
  renderer.cancelAnimation();
  render();
});

undoButton.addEventListener('click', () => {
  if (onlineMode || pendingPromotion) return;
  botRequestId++;
  botThinking = false;
  const plies = botMode && game.history().length >= 2 ? 2 : 1;
  let undone = false;
  for (let index = 0; index < plies; index++) {
    if (!game.undo()) break;
    undone = true;
    const snapshot = clockHistory.pop();
    if (snapshot) {
      whiteMs = snapshot.whiteMs;
      blackMs = snapshot.blackMs;
      timedOutColor = snapshot.timedOutColor;
      clockStartedAt = snapshot.running ? Date.now() : null;
    }
  }
  if (!undone) return;
  selected = null;
  if (animationFrame !== null) cancelAnimationFrame(animationFrame);
  animationFrame = null;
  renderer.cancelAnimation();
  render();
});

document.querySelector<HTMLButtonElement>('#flip')!.addEventListener('click', () => {
  orientation = orientation === 'white' ? 'black' : 'white';
  render();
});

botToggle.addEventListener('click', () => {
  if (onlineMode || game.history().length > 0 || botThinking) return;
  botMode = !botMode;
  botRequestId++;
  selected = null;
  render();
});

soundToggle.addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  sounds.setEnabled(soundEnabled);
  soundToggle.setAttribute('aria-pressed', String(soundEnabled));
  soundToggle.innerHTML = `<span class="action-icon">♫</span> Звук: ${soundEnabled ? 'вкл' : 'выкл'}`;
  if (soundEnabled) void sounds.unlock();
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

onlineInviteCode.addEventListener('input', () => {
  onlineInviteCode.value = onlineInviteCode.value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, '').slice(0, 8);
  updateOnlineControls();
});

onlineFindButton.addEventListener('click', async () => {
  if (!multiplayer || onlineActionPending) return;
  onlineActionPending = true;
  updateOnlineControls();
  try {
    await ensureOnlineIdentity();
    const gameState = await multiplayer.findOrCreateGame(onlineTimeControl.value as TimeControl);
    applyOnlineGame(gameState);
  } catch (error) {
    setOnlineNotice('Не удалось найти соперника', error instanceof Error ? error.message : 'Проверьте соединение и настройки Supabase.');
  } finally {
    onlineActionPending = false;
    updateOnlineControls();
    render();
  }
});

onlineCreatePrivateButton.addEventListener('click', async () => {
  if (!multiplayer || onlineActionPending) return;
  onlineActionPending = true;
  updateOnlineControls();
  try {
    await ensureOnlineIdentity();
    const gameState = await multiplayer.createPrivateGame(onlineTimeControl.value as TimeControl);
    applyOnlineGame(gameState);
    setOnlineNotice('Приватная комната создана', 'Скопируйте код и отправьте его сопернику. Начало партии произойдёт после его подключения.');
  } catch (error) {
    setOnlineNotice('Не удалось создать комнату', error instanceof Error ? error.message : 'Проверьте соединение и настройки Supabase.');
  } finally {
    onlineActionPending = false;
    updateOnlineControls();
    render();
  }
});

onlineJoinPrivateButton.addEventListener('click', async () => {
  if (!multiplayer || onlineActionPending) return;
  onlineActionPending = true;
  updateOnlineControls();
  try {
    await ensureOnlineIdentity();
    const gameState = await multiplayer.joinPrivateGame(onlineInviteCode.value);
    onlineInviteCode.value = '';
    applyOnlineGame(gameState);
  } catch (error) {
    setOnlineNotice('Не удалось войти в комнату', error instanceof Error ? error.message : 'Проверьте код и повторите попытку.');
  } finally {
    onlineActionPending = false;
    updateOnlineControls();
    render();
  }
});

onlineCopyCodeButton.addEventListener('click', async () => {
  const code = onlineGame?.invite_code;
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
    setOnlineNotice('Код скопирован', 'Отправьте его сопернику для входа в приватную комнату.');
  } catch {
    setOnlineNotice('Код комнаты', `Скопируйте код вручную: ${code}`);
  }
});

onlineCancelButton.addEventListener('click', async () => {
  if (!multiplayer || !onlineGame || onlineActionPending) return;
  onlineActionPending = true;
  updateOnlineControls();
  try {
    if (onlineGame.room_type === 'private') await multiplayer.cancelPrivateGame(onlineGame.id);
    else await multiplayer.cancelPublicSearch(onlineGame.id);
    leaveOnlineMode();
    setOnlineNotice('Поиск отменён', 'Можно начать новый поиск или создать приватную комнату.');
  } catch (error) {
    setOnlineNotice('Не удалось отменить поиск', error instanceof Error ? error.message : 'Комната уже могла быть подключена к игре.');
  } finally {
    onlineActionPending = false;
    updateOnlineControls();
    render();
  }
});

onlineResignButton.addEventListener('click', async () => {
  if (!multiplayer || !onlineGame || onlineActionPending) return;
  if (!window.confirm('Сдаться в этой партии?')) return;
  onlineActionPending = true;
  updateOnlineControls();
  try {
    applyOnlineGame(await multiplayer.resign(onlineGame.id));
  } catch (error) {
    setOnlineNotice('Не удалось сдаться', error instanceof Error ? error.message : 'Повторите попытку.');
  } finally {
    onlineActionPending = false;
    updateOnlineControls();
    render();
  }
});

onlineClaimTimeoutButton.addEventListener('click', async () => {
  if (!multiplayer || !onlineGame || onlineActionPending) return;
  onlineActionPending = true;
  updateOnlineControls();
  try {
    applyOnlineGame(await multiplayer.claimTimeout(onlineGame.id));
  } catch (error) {
    setOnlineNotice('Сервер не подтвердил просрочку', error instanceof Error ? error.message : 'Время проверяется сервером. Обновите часы и повторите попытку.');
  } finally {
    onlineActionPending = false;
    updateOnlineControls();
    render();
  }
});

onlineRematchRequestButton.addEventListener('click', async () => {
  if (!multiplayer || !onlineGame || onlineActionPending) return;
  onlineActionPending = true;
  updateOnlineControls();
  try {
    pendingRematch = await multiplayer.requestRematch(onlineGame.id);
    setOnlineNotice('Предложение реванша отправлено', 'Ожидаем ответа соперника.');
  } catch (error) {
    setOnlineNotice('Не удалось предложить реванш', error instanceof Error ? error.message : 'Повторите попытку.');
  } finally {
    onlineActionPending = false;
    updateOnlineControls();
    render();
  }
});

onlineRematchAcceptButton.addEventListener('click', async () => {
  if (!multiplayer || !pendingRematch || onlineActionPending) return;
  onlineActionPending = true;
  updateOnlineControls();
  try {
    const nextGame = await multiplayer.respondRematch(pendingRematch.id, true);
    pendingRematch = null;
    if (nextGame) applyOnlineGame(nextGame);
  } catch (error) {
    setOnlineNotice('Не удалось принять реванш', error instanceof Error ? error.message : 'Предложение могло истечь.');
  } finally {
    onlineActionPending = false;
    updateOnlineControls();
    render();
  }
});

onlineRematchDeclineButton.addEventListener('click', async () => {
  if (!multiplayer || !pendingRematch || onlineActionPending) return;
  onlineActionPending = true;
  updateOnlineControls();
  try {
    await multiplayer.respondRematch(pendingRematch.id, false);
    pendingRematch = null;
    setOnlineNotice('Реванш отклонён');
  } catch (error) {
    setOnlineNotice('Не удалось отклонить реванш', error instanceof Error ? error.message : 'Повторите попытку.');
  } finally {
    onlineActionPending = false;
    updateOnlineControls();
    render();
  }
});

interface BotWorkerResponse {
  id: number;
  fen: string;
  move: { from: string; to: string; promotion?: string } | null;
  error?: string;
}

function requestBotMove(): void {
  if (!botMode || game.turn() !== 'b' || game.isGameOver() || timedOutColor !== null) return;
  botThinking = true;
  const id = ++botRequestId;
  const fen = game.fen();
  render();
  botWorker.postMessage({ id, fen, budgetMs: 220 });
}

botWorker.addEventListener('message', (event: MessageEvent<BotWorkerResponse>) => {
  const response = event.data;
  if (!response || response.id !== botRequestId) return;
  if (!botMode || response.fen !== game.fen() || game.turn() !== 'b' || game.isGameOver() || timedOutColor !== null) {
    botThinking = false;
    render();
    return;
  }
  if (response.error || !response.move) {
    botThinking = false;
    render();
    status.textContent = response.error ?? 'Бот не нашёл ход';
    return;
  }
  const { from, to, promotion } = response.move;
  const validFrom = /^[a-h][1-8]$/.test(from);
  const validTo = /^[a-h][1-8]$/.test(to);
  if (!validFrom || !validTo || (promotion && !['q','r','b','n'].includes(promotion))) {
    botThinking = false;
    render();
    status.textContent = 'Ошибка ответа шахматного бота';
    return;
  }
  commitMove(from as Square, to as Square, promotion as 'q' | 'r' | 'b' | 'n' | undefined, true);
});

botWorker.addEventListener('error', () => {
  botThinking = false;
  botRequestId++;
  render();
  status.textContent = 'Ошибка локального бота';
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) platformManager.pause('hidden');
  else platformManager.resume('hidden');
});
window.addEventListener('pagehide', () => {
  stopOnlineGameSubscription();
  rematchUnsubscribe?.();
  rematchUnsubscribe = null;
  void multiplayer?.dispose();
  platformManager.dispose();
  sounds.dispose();
  botWorker.terminate();
});

window.setInterval(() => {
  const expired = syncClock();
  refreshClockUi();
  if (expired) {
    pendingPromotion = null;
    promotionLayer.hidden = true;
    selected = null;
    render();
  }
}, 200);

function resizeBoard(): void {
  const width = canvas.parentElement?.clientWidth ?? 320;
  renderer.resize(width);
  render();
}

if (typeof ResizeObserver !== 'undefined') {
  const resizeObserver = new ResizeObserver(resizeBoard);
  if (canvas.parentElement) resizeObserver.observe(canvas.parentElement);
} else {
  window.addEventListener('resize', resizeBoard);
}

async function initializePlatform(): Promise<void> {
  try {
    await platformManager.initialize();
    platformManager.ready();
    // Register the intended gameplay state even while hidden; PlatformManager
    // starts the provider lifecycle only after every pause reason is cleared.
    platformManager.gameplayStart();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Неизвестная ошибка SDK';
    console.error('[platform] SDK initialization failed:', error);
    if (platformTarget === 'yandex') {
      topbarLabel.textContent = 'YANDEX SDK UNAVAILABLE';
      topbarLabel.title = message;
    }
  }
}

renderer.resize(canvas.parentElement?.clientWidth ?? 320);
render();
void initializePlatform();
void initializeOnline();
