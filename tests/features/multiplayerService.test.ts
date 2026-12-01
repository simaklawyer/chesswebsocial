import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MultiplayerService } from '../../src/services/multiplayer/MultiplayerService';

function createClient(overrides: Record<string, unknown> = {}) {
  const client = {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      signInAnonymously: vi.fn().mockResolvedValue({
        data: { user: { id: 'player-1' } },
        error: null,
      }),
      onAuthStateChange: vi.fn().mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      }),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
    functions: {
      invoke: vi.fn().mockResolvedValue({ data: { game: { id: 'game-1' } }, error: null }),
    },
    channel: vi.fn(),
    removeChannel: vi.fn(),
    ...overrides,
  };
  return client;
}

describe('MultiplayerService', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('deduplicates concurrent anonymous identity initialization', async () => {
    const client = createClient();
    const service = new MultiplayerService(client as never);

    const [first, second] = await Promise.all([
      service.ensurePlayerIdentity(),
      service.ensurePlayerIdentity(),
    ]);

    expect(first).toBe('player-1');
    expect(second).toBe('player-1');
    expect(client.auth.getSession).toHaveBeenCalledTimes(1);
    expect(client.auth.signInAnonymously).toHaveBeenCalledTimes(1);
  });

  it('reuses an existing authenticated session without anonymous sign-in', async () => {
    const client = createClient({
      auth: {
        ...createClient().auth,
        getSession: vi.fn().mockResolvedValue({
          data: { session: { user: { id: 'existing-player' } } },
          error: null,
        }),
      },
    });
    const service = new MultiplayerService(client as never);

    await expect(service.ensurePlayerIdentity()).resolves.toBe('existing-player');
    expect(client.auth.signInAnonymously).not.toHaveBeenCalled();
  });

  it('does not call the private-room RPC for malformed invite codes', async () => {
    const client = createClient();
    const service = new MultiplayerService(client as never);

    await expect(service.joinPrivateGame('bad-code')).rejects.toThrow(
      'Код комнаты должен содержать 8 символов.',
    );
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it('normalizes valid invite codes before sending them to the RPC', async () => {
    const game = { id: 'game-1' };
    const client = createClient({
      rpc: vi.fn().mockResolvedValue({ data: game, error: null }),
    });
    const service = new MultiplayerService(client as never);

    await expect(service.joinPrivateGame(' abcd-2345 ')).resolves.toEqual(game);
    expect(client.rpc).toHaveBeenCalledWith('join_private_game', {
      p_invite_code: 'ABCD2345',
    });
  });

  it('maps room lifecycle rate-limit errors to a readable retry message', async () => {
    const client = createClient({
      rpc: vi.fn().mockResolvedValue({
        data: null,
        error: { message: 'GAME_RPC_RATE_LIMIT_EXCEEDED: game_lifecycle' },
      }),
    });
    const service = new MultiplayerService(client as never);

    await expect(service.createPrivateGame('5+0')).rejects.toThrow(
      'Не удалось создать приватную комнату: Слишком много действий. Подождите и повторите попытку.',
    );
  });

  it('maps rematch rate-limit errors to a readable retry message', async () => {
    const client = createClient({
      rpc: vi.fn().mockResolvedValue({
        data: null,
        error: { message: 'GAME_RPC_RATE_LIMIT_EXCEEDED: rematch' },
      }),
    });
    const service = new MultiplayerService(client as never);

    await expect(service.requestRematch('game-1')).rejects.toThrow(
      'Слишком много действий. Подождите и повторите попытку.',
    );
  });

  it('surfaces server error messages from Edge Function responses', async () => {
    const response = new Response(JSON.stringify({ error: 'NOT_YOUR_TURN' }), {
      status: 409,
      headers: { 'Content-Type': 'application/json' },
    });
    const client = createClient({
      functions: {
        invoke: vi.fn().mockResolvedValue({
          data: null,
          error: Object.assign(new Error('FunctionsHttpError'), { context: response }),
        }),
      },
    });
    const service = new MultiplayerService(client as never);

    await expect(service.sendMove('game-1', 'e2e4')).rejects.toThrow('NOT_YOUR_TURN');
    expect(client.functions.invoke).toHaveBeenCalledWith('game-action', {
      body: { action: 'move', gameId: 'game-1', moveUci: 'e2e4' },
    });
  });

  it('rejects an Edge Function response without a game snapshot', async () => {
    const client = createClient({
      functions: {
        invoke: vi.fn().mockResolvedValue({ data: {}, error: null }),
      },
    });
    const service = new MultiplayerService(client as never);

    await expect(service.resign('game-1')).rejects.toThrow(
      'Сервер не вернул актуальное состояние партии.',
    );
  });
});
