export type GameStatus = 'waiting' | 'playing' | 'finished';
export type GameRoomType = 'public' | 'private';
export type PlayerColor = 'white' | 'black';
export type GameWinner = PlayerColor | 'draw' | null;
export type TimeControl = '3+0' | '5+0' | '10+0';
export type RematchOfferStatus = 'pending' | 'accepted' | 'declined' | 'expired';

export interface MultiplayerGame {
  id: string;
  status: GameStatus;
  room_type: GameRoomType;
  invite_code: string | null;
  time_control: TimeControl;
  white_player_id: string;
  black_player_id: string | null;
  fen: string;
  last_move: string | null;
  winner: GameWinner;
  white_time_left: number;
  black_time_left: number;
  white_time_ms: number;
  black_time_ms: number;
  updated_at: string;
  queue_started_at: string;
  pgn: string;
  version: number;
  ply_count: number;
}

export interface RematchOffer {
  id: string;
  game_id: string;
  from_player_id: string;
  to_player_id: string;
  status: RematchOfferStatus;
  new_game_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface GameActionResponse {
  game: MultiplayerGame;
}
