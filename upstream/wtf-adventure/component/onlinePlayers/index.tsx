'use client';

import { useEffect, useState } from 'react';

type OnlinePlayer = {
  telegram_id?: number;
  display_name: string;
  x?: number;
  y?: number;
  map_id?: string;
  activity?: string;
};

const OnlinePlayers = () => {
  const [players, setPlayers] = useState<OnlinePlayer[]>([]);

  useEffect(() => {
    const update = (event: Event) => {
      const detail = (event as CustomEvent<OnlinePlayer[]>).detail;
      if (Array.isArray(detail)) setPlayers(detail);
    };
    window.addEventListener('wta-online', update);
    return () => window.removeEventListener('wta-online', update);
  }, []);

  return (
    <div
      id="wta-online-bar"
      aria-live="polite"
      style={{
        position: 'absolute',
        zIndex: 120,
        top: 8,
        left: '50%',
        transform: 'translateX(-50%)',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        maxWidth: 'min(92vw, 560px)',
        padding: '7px 12px',
        borderRadius: 18,
        background: 'rgba(15, 20, 28, .82)',
        color: '#fff',
        fontSize: 12,
        lineHeight: 1.3,
        pointerEvents: 'none',
        boxShadow: '0 2px 12px rgba(0,0,0,.24)',
      }}
    >
      <strong style={{ whiteSpace: 'nowrap' }}>{players.length} онлайн</strong>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {players.slice(0, 6).map((player) => player.display_name).join(' · ') || 'Ты пока один в мире'}
      </span>
    </div>
  );
};

export default OnlinePlayers;
