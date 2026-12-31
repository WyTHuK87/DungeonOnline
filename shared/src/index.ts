export type Direction = "up" | "down" | "left" | "right";

export interface PlayerSnapshot {
  id: string;
  name: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
}

export interface WorldSnapshot {
  type: "world:snapshot";
  players: PlayerSnapshot[];
  serverTime: number;
}

export type ClientMessage =
  | { type: "player:move"; direction: Direction; sequence: number }
  | { type: "player:hello"; name: string };

export type ServerMessage = WorldSnapshot
  | { type: "player:joined"; player: PlayerSnapshot }
  | { type: "player:left"; id: string }
  | { type: "error"; message: string };

export const WORLD = { width: 24, height: 16, tileSize: 32 } as const;
