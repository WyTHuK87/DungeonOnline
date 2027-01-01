'use client';

import React, { createContext, useContext, useEffect, useState } from "react";
import Game from '@/client/game';
import { useClientContext, ClientContextProps } from '@/client/contexts/clientContext';

export type GameType = Game | null;
export type GameContextProps = {
  game: GameType;
  gameReady: Boolean;
};

const GameContext = createContext<GameContextProps>({ game: null, gameReady: false });

const useGameContext = () => {
  const context = useContext(GameContext);
  if (context === undefined) {
    throw new Error("useGameContext was used outside of its Provider");
  }
  return context;
};

const GameContextProvider = ({ children }: { children: React.ReactNode }) => {
  const { client, clientReady }: ClientContextProps = useClientContext();
  const [game, setGame] = useState<GameType>(null);
  const [gameReady, setGameReady] = useState<Boolean>(false);

  useEffect(() => {
    if (!clientReady || !client) return;

    const newGame = new Game(client);
    client.setGame(newGame);
    setGame(newGame);
    setGameReady(true);

    // Telegram identity is verified by the Supabase Edge Function.
    // The upstream guest branch is used only to enter its existing client flow;
    // no guest account or password is created.
    client.guestLogin = true;

    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (newGame.loaded) {
        window.clearInterval(timer);
        newGame.connect();
      } else if (attempts > 120) {
        window.clearInterval(timer);
        client.sendError(null, 'Не удалось подготовить игровой мир.');
      }
    }, 250);

    return () => window.clearInterval(timer);
  }, [clientReady, client]);

  return (
    <GameContext.Provider value={{ game, gameReady }}>
      {children}
    </GameContext.Provider>
  );
};

export { useGameContext, GameContextProvider };
