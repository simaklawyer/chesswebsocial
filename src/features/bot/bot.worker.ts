import { chooseMove } from './chessAi';

interface BotRequest {
  id: number;
  fen: string;
  budgetMs?: number;
}

interface BotResponse {
  id: number;
  fen: string;
  move: ReturnType<typeof chooseMove>;
  error?: string;
}

const workerScope = self as unknown as {
  addEventListener(type: 'message', listener: (event: MessageEvent<BotRequest>) => void): void;
  postMessage(message: BotResponse): void;
};

workerScope.addEventListener('message', (event) => {
  const request = event.data;
  if (!request || !Number.isSafeInteger(request.id) || typeof request.fen !== 'string') return;

  try {
    const move = chooseMove(request.fen, request.budgetMs);
    const response: BotResponse = { id: request.id, fen: request.fen, move };
    workerScope.postMessage(response);
  } catch (error) {
    const response: BotResponse = {
      id: request.id,
      fen: request.fen,
      move: null,
      error: error instanceof Error ? error.message : 'Ошибка шахматного бота',
    };
    workerScope.postMessage(response);
  }
});
