'use client';

import { useEffect, useState } from 'react';

type TelegramWebApp = {
  ready?: () => void;
  expand?: () => void;
  disableVerticalSwipes?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  isVersionAtLeast?: (version: string) => boolean;
  onEvent?: (event: string, callback: () => void) => void;
  offEvent?: (event: string, callback: () => void) => void;
  BackButton?: { hide?: () => void };
  viewportHeight?: number;
  viewportStableHeight?: number;
};

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

const directions = [
  { label: '↑', key: 38, name: 'Вверх' },
  { label: '←', key: 37, name: 'Влево' },
  { label: '↓', key: 40, name: 'Вниз' },
  { label: '→', key: 39, name: 'Вправо' },
];

const TelegramBridge = () => {
  const [isTelegram, setIsTelegram] = useState(false);

  useEffect(() => {
    const app = window.Telegram?.WebApp;
    if (!app) return;

    setIsTelegram(true);
    app.ready?.();
    app.expand?.();
    app.disableVerticalSwipes?.();
    app.setHeaderColor?.('#171923');
    app.setBackgroundColor?.('#10131b');
    app.BackButton?.hide?.();

    const updateViewport = () => {
      const height = app.viewportStableHeight || app.viewportHeight || window.visualViewport?.height || window.innerHeight;
      document.documentElement.style.setProperty('--tg-viewport-height', height + 'px');
      document.documentElement.style.setProperty('--tg-safe-top', 'env(safe-area-inset-top, 0px)');
      document.documentElement.style.setProperty('--tg-safe-bottom', 'env(safe-area-inset-bottom, 0px)');
    };

    updateViewport();
    app.onEvent?.('viewportChanged', updateViewport);
    window.visualViewport?.addEventListener('resize', updateViewport);
    window.addEventListener('resize', updateViewport);

    return () => {
      app.offEvent?.('viewportChanged', updateViewport);
      window.visualViewport?.removeEventListener('resize', updateViewport);
      window.removeEventListener('resize', updateViewport);
    };
  }, []);

  const press = (key: number) => {
    const event = new KeyboardEvent('keydown', { key: key === 38 ? 'ArrowUp' : key === 40 ? 'ArrowDown' : key === 37 ? 'ArrowLeft' : 'ArrowRight', bubbles: true });
    Object.defineProperty(event, 'which', { get: () => key });
    Object.defineProperty(event, 'keyCode', { get: () => key });
    document.dispatchEvent(event);
  };

  const release = (key: number) => {
    const event = new KeyboardEvent('keyup', { key: key === 38 ? 'ArrowUp' : key === 40 ? 'ArrowDown' : key === 37 ? 'ArrowLeft' : 'ArrowRight', bubbles: true });
    Object.defineProperty(event, 'which', { get: () => key });
    Object.defineProperty(event, 'keyCode', { get: () => key });
    document.dispatchEvent(event);
  };

  return (
    <>
      {isTelegram && <div className="telegram-mobile-controls" aria-label="Управление персонажем">
        <div className="telegram-dpad">
          {directions.map((direction) => (
            <button
              key={direction.key}
              type="button"
              aria-label={direction.name}
              onContextMenu={(event) => event.preventDefault()}
              onPointerDown={(event) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); press(direction.key); }}
              onPointerUp={() => release(direction.key)}
              onPointerCancel={() => release(direction.key)}
              onLostPointerCapture={() => release(direction.key)}
            >{direction.label}</button>
          ))}
        </div>
      </div>}
    </>
  );
};

export default TelegramBridge;
