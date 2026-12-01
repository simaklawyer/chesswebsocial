import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../supabase/client';
import type { GameActionResponse, MultiplayerGame, RematchOffer, TimeControl } from './types';

function firstRow<T>(data: unknown): T | null {
  if (Array.isArray(data)) return (data[0] as T | undefined) ?? null;
  return data && typeof data === 'object' ? data as T : null;
}

function requireRow<T>(data: unknown, message: string): T {
  const row = firstRow<T>(data);
  if (!row) throw new Error(message);
  return row;
}

function formatRateLimitError(message: string): string {
  return message.includes('GAME_RPC_RATE_LIMIT_EXCEEDED')
    ? 'Слишком много действий. Подождите и повторите попытку.'
    : message;
}

export type RealtimeStatus = 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED' | string;

export class MultiplayerService {
  private readonly gameChannels = new Map<string, RealtimeChannel>();
  private readonly rematchChannels = new Set<RealtimeChannel>();
  private identityPromise: Promise<string> | null = null;

  constructor(private readonly client: SupabaseClient = getSupabaseClient()) {}

  async ensurePlayerIdentity(): Promise<string> {
    if (this.identityPromise) return this.identityPromise;

    const pending = (async () => {
      const { data: sessionData, error: sessionError } = await this.client.auth.getSession();
      if (sessionError) throw new Error(`Не удалось проверить сессию: ${sessionError.message}`);
      if (sessionData.session?.user) return sessionData.session.user.id;

      const { data, error } = await this.client.auth.signInAnonymously();
      if (error || !data.user) {
        throw new Error(`Не удалось создать анонимную сессию Supabase: ${error?.message ?? 'пользователь не получен'}`);
      }
      return data.user.id;
    })();

    this.identityPromise = pending;
    try {
      return await pending;
    } finally {
      if (this.identityPromise === pending) this.identityPromise = null;
    }
  }

  onAuthStateChange(callback: (event: string, playerId: string | null) => void): () => void {
    const { data } = this.client.auth.onAuthStateChange((event, session) => {
      callback(event, session?.user.id ?? null);
    });
    return () => data.subscription.unsubscribe();
  }

  async signOut(): Promise<void> {
    const { error } = await this.client.auth.signOut();
    if (error) throw new Error(`Не удалось завершить сеанс: ${error.message}`);
    this.identityPromise = null;
    this.unsubscribeAll();
  }

  async recoverMyActiveGame(): Promise<MultiplayerGame | null> {
    const { data, error } = await this.client.rpc('get_my_active_game');
    if (error) throw new Error(`Не удалось восстановить партию: ${error.message}`);
    return firstRow<MultiplayerGame>(data);
  }

  async heartbeatWaitingGame(): Promise<MultiplayerGame | null> {
    const { data, error } = await this.client.rpc('heartbeat_my_waiting_game');
    if (error) throw new Error(`Не удалось продлить ожидание комнаты: ${formatRateLimitError(error.message)}`);
    return firstRow<MultiplayerGame>(data);
  }

  async findOrCreateGame(timeControl: TimeControl): Promise<MultiplayerGame> {
    const { data, error } = await this.client.rpc('find_or_create_game', {
      p_time_control: timeControl,
    });
    if (error) throw new Error(`Ошибка поиска игры: ${formatRateLimitError(error.message)}`);
    return requireRow<MultiplayerGame>(data, 'Матчмейкинг не вернул игровую комнату.');
  }

  async createPrivateGame(timeControl: TimeControl): Promise<MultiplayerGame> {
    const { data, error } = await this.client.rpc('create_private_game', {
      p_time_control: timeControl,
    });
    if (error) throw new Error(`Не удалось создать приватную комнату: ${this.privateRoomError(error.message)}`);
    return requireRow<MultiplayerGame>(data, 'Сервер не вернул созданную комнату.');
  }

  async joinPrivateGame(inviteCode: string): Promise<MultiplayerGame> {
    const normalizedCode = inviteCode.trim().toUpperCase().replace(/[\s-]/g, '');
    if (!/^[A-HJ-NP-Z2-9]{8}$/.test(normalizedCode)) {
      throw new Error('Код комнаты должен содержать 8 символов.');
    }
    const { data, error } = await this.client.rpc('join_private_game', {
      p_invite_code: normalizedCode,
    });
    if (error) throw new Error(`Не удалось подключиться к комнате: ${this.privateRoomError(error.message)}`);
    return requireRow<MultiplayerGame>(data, 'Сервер не вернул подключённую комнату.');
  }

  async cancelPrivateGame(gameId: string): Promise<void> {
    const { data, error } = await this.client.rpc('cancel_private_game', {
      p_game_id: gameId,
    });
    if (error) throw new Error(`Не удалось отменить комнату: ${formatRateLimitError(error.message)}`);
    if (data !== true) throw new Error('Комната уже занята, завершена или недоступна для отмены.');
  }

  async cancelPublicSearch(gameId: string): Promise<void> {
    const { data, error } = await this.client.rpc('cancel_public_search', {
      p_game_id: gameId,
    });
    if (error) throw new Error(`Не удалось отменить поиск: ${formatRateLimitError(error.message)}`);
    if (data !== true) throw new Error('Поиск уже завершён или соперник успел подключиться.');
  }

  async requestRematch(gameId: string): Promise<RematchOffer> {
    const { data, error } = await this.client.rpc('request_rematch', {
      p_game_id: gameId,
    });
    if (error) throw new Error(this.rematchError(error.message));
    return requireRow<RematchOffer>(data, 'Сервер не вернул предложение реванша.');
  }

  async getMyPendingRematch(): Promise<RematchOffer | null> {
    const { data, error } = await this.client.rpc('get_my_pending_rematch');
    if (error) throw new Error(`Не удалось проверить предложения реванша: ${error.message}`);
    return firstRow<RematchOffer>(data);
  }

  async getRematchOffer(gameId: string): Promise<RematchOffer | null> {
    const { data, error } = await this.client.rpc('get_rematch_offer', {
      p_game_id: gameId,
    });
    if (error) throw new Error(`Не удалось обновить предложение реванша: ${error.message}`);
    return firstRow<RematchOffer>(data);
  }

  async respondRematch(offerId: string, accept: boolean): Promise<MultiplayerGame | null> {
    const { data, error } = await this.client.rpc('respond_rematch', {
      p_offer_id: offerId,
      p_accept: accept,
    });
    if (error) throw new Error(this.rematchError(error.message));
    if (accept) return requireRow<MultiplayerGame>(data, 'Предложение уже истекло или больше недоступно.');
    return firstRow<MultiplayerGame>(data);
  }

  async getGame(gameId: string): Promise<MultiplayerGame> {
    const { data, error } = await this.client
      .from('games')
      .select('*')
      .eq('id', gameId)
      .single();
    if (error || !data) throw new Error(`Не удалось загрузить партию: ${error?.message ?? 'пустой ответ'}`);
    return data as unknown as MultiplayerGame;
  }

  subscribeToGame(
    gameId: string,
    onUpdate: (game: MultiplayerGame) => void,
    onStatus?: (status: RealtimeStatus) => void,
  ): () => void {
    this.unsubscribeFromGame(gameId);
    const channel = this.client
      .channel(`game:${gameId}`)
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'games',
        filter: `id=eq.${gameId}`,
      }, (payload) => {
        const updated = payload.new as Partial<MultiplayerGame>;
        if (updated && updated.id === gameId) onUpdate(updated as MultiplayerGame);
      })
      .subscribe((status, error) => {
        if (error) console.error('[Supabase Realtime]', error.message);
        onStatus?.(status);
      });

    this.gameChannels.set(gameId, channel);
    return () => this.unsubscribeFromGame(gameId);
  }

  subscribeToRematches(playerId: string, onUpdate: (offer: RematchOffer) => void): () => void {
    const incoming = this.client
      .channel(`rematches:incoming:${playerId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'rematch_offers',
        filter: `to_player_id=eq.${playerId}`,
      }, (payload) => {
        const row = payload.new as Partial<RematchOffer>;
        if (row && typeof row.id === 'string') onUpdate(row as RematchOffer);
      });
    const outgoing = this.client
      .channel(`rematches:outgoing:${playerId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'rematch_offers',
        filter: `from_player_id=eq.${playerId}`,
      }, (payload) => {
        const row = payload.new as Partial<RematchOffer>;
        if (row && typeof row.id === 'string') onUpdate(row as RematchOffer);
      });

    this.rematchChannels.add(incoming);
    this.rematchChannels.add(outgoing);
    incoming.subscribe();
    outgoing.subscribe();

    return () => {
      this.rematchChannels.delete(incoming);
      this.rematchChannels.delete(outgoing);
      void this.client.removeChannel(incoming);
      void this.client.removeChannel(outgoing);
    };
  }

  async sendMove(gameId: string, moveUci: string): Promise<MultiplayerGame> {
    return this.invokeAction({ action: 'move', gameId, moveUci });
  }

  async resign(gameId: string): Promise<MultiplayerGame> {
    return this.invokeAction({ action: 'resign', gameId });
  }

  async claimTimeout(gameId: string): Promise<MultiplayerGame> {
    return this.invokeAction({ action: 'claim_timeout', gameId });
  }

  async dispose(): Promise<void> {
    this.unsubscribeAll();
  }

  unsubscribeFromGame(gameId: string): void {
    const channel = this.gameChannels.get(gameId);
    if (!channel) return;
    this.gameChannels.delete(gameId);
    void this.client.removeChannel(channel);
  }

  unsubscribeAll(): void {
    for (const id of [...this.gameChannels.keys()]) this.unsubscribeFromGame(id);
    for (const channel of this.rematchChannels) void this.client.removeChannel(channel);
    this.rematchChannels.clear();
  }

  private async invokeAction(body: Record<string, string>): Promise<MultiplayerGame> {
    const { data, error } = await this.client.functions.invoke<GameActionResponse>('game-action', {
      body,
    });
    if (error) {
      let message = error.message || 'Сервер отклонил действие.';
      const context = (error as unknown as { context?: unknown }).context;
      if (context instanceof Response) {
        try {
          const payload = await context.clone().json() as { error?: unknown };
          if (typeof payload.error === 'string') message = payload.error;
        } catch {
          // Keep the SDK error when the response body is not JSON.
        }
      }
      throw new Error(message);
    }
    if (!data?.game) throw new Error('Сервер не вернул актуальное состояние партии.');
    return data.game;
  }

  private privateRoomError(message: string): string {
    const known: Record<string, string> = {
      INVALID_INVITE_CODE: 'Код комнаты введён неверно.',
      ROOM_NOT_FOUND: 'Комната с таким кодом не найдена.',
      ROOM_ALREADY_TAKEN: 'В комнате уже есть второй игрок.',
      ROOM_EXPIRED: 'Срок действия комнаты истёк.',
      CANNOT_JOIN_OWN_ROOM: 'Нельзя войти в собственную комнату.',
      ACTIVE_GAME_EXISTS: 'У одного из игроков уже есть незавершённая партия.',
      INVALID_TIME_CONTROL: 'Выбран неподдерживаемый контроль времени.',
    };
    return known[message] ?? formatRateLimitError(message);
  }

  private rematchError(message: string): string {
    const known: Record<string, string> = {
      ACTIVE_GAME_EXISTS: 'У одного из игроков уже есть незавершённая партия. Сначала завершите её.',
      REMATCH_NOT_AVAILABLE: 'Для этой партии реванш больше недоступен.',
      REMATCH_ALREADY_OFFERED: 'Соперник уже предложил реванш. Проверьте входящие предложения.',
      REMATCH_ALREADY_USED: 'Реванш по этой партии уже был сыгран.',
      REMATCH_OFFER_NOT_FOUND: 'Предложение реванша не найдено или адресовано другому игроку.',
      REMATCH_OFFER_NOT_PENDING: 'Это предложение уже обработано.',
      INVALID_REMATCH_RESPONSE: 'Не удалось определить ваш ответ на предложение.',
      INVALID_TIME_CONTROL: 'Выбран неподдерживаемый контроль времени.',
    };
    return known[message] ?? formatRateLimitError(message);
  }
}
