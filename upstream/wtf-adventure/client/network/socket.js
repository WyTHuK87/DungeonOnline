import { createClient } from '@supabase/supabase-js';
import log from '../lib/log';
import Messages from './messages';

const SUPABASE_URL = 'https://qsasjcaeuqehrnvmtntw.supabase.co';
const SUPABASE_KEY = 'sb_publishable_SDSPoD8bd3OoqL2VopAR9g_Lz37JIN1';
const EDGE_SOCKET = SUPABASE_URL.replace(/^https:/, 'wss:') + '/functions/v1/wtf-adventure';

class AdventureConnection {
  constructor(initData) {
    this.listeners = {};
    this.connected = false;
    this.disconnected = false;
    this.socket = null;
    this.heartbeat = null;
    this.supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
    this.channel = this.supabase
      .channel('wtf-adventure:world', { config: { private: true } })
      .on('broadcast', { event: 'game_event' }, ({ payload }) => {
        if (payload?.packet) {
          this.emitLocal('message', JSON.stringify(payload.packet));
        }
        if (payload?.kind === 'online') {
          window.dispatchEvent(new CustomEvent('wta-online', { detail: payload.players || [] }));
        } else if (payload?.kind === 'presence') {
          window.dispatchEvent(new CustomEvent('wta-presence', { detail: payload }));
        }
      });

    this.channel.subscribe((status) => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        this.emitLocal('error', new Error('Realtime connection failed'));
      }
    });

    const url = EDGE_SOCKET + '?initData=' + encodeURIComponent(initData);
    this.socket = new WebSocket(url);

    this.socket.addEventListener('open', () => {
      this.connected = true;
      this.emitLocal('connect');
      this.heartbeat = window.setInterval(() => {
        if (this.socket?.readyState === WebSocket.OPEN) {
          this.socket.send(JSON.stringify({ type: 'heartbeat', activity: 'Исследует мир' }));
        }
      }, 20000);
    });

    this.socket.addEventListener('message', (event) => {
      const raw = String(event.data);
      if (raw.startsWith('[')) {
        this.emitLocal('message', raw);
        return;
      }
      try {
        const payload = JSON.parse(raw);
        if (payload.type === 'online') {
          window.dispatchEvent(new CustomEvent('wta-online', { detail: payload.players || [] }));
        } else if (payload.type === 'error') {
          this.emitLocal('error', new Error(payload.message || 'Adventure server error'));
        }
      } catch {
        this.emitLocal('message', raw);
      }
    });

    this.socket.addEventListener('error', () => {
      this.emitLocal(this.connected ? 'error' : 'connect_error', new Error('Adventure connection failed'));
    });

    this.socket.addEventListener('close', () => {
      this.connected = false;
      this.disconnected = true;
      if (this.heartbeat) window.clearInterval(this.heartbeat);
      this.channel.unsubscribe();
      this.emitLocal('disconnect');
    });
  }

  on(event, callback) {
    if (!this.listeners[event]) this.listeners[event] = [];
    this.listeners[event].push(callback);
    return this;
  }

  emitLocal(event, value) {
    (this.listeners[event] || []).forEach((callback) => callback(value));
  }

  emit(event, payload) {
    if (event === 'client' && this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ type: 'client', payload }));
    }
    return this;
  }

  send(serializedPacket) {
    if (!this.connected || this.socket?.readyState !== WebSocket.OPEN) return;
    try {
      const [packet, data] = JSON.parse(serializedPacket);
      this.socket.send(JSON.stringify({ type: 'packet', packet, data }));
    } catch (error) {
      log.error('Adventure socket could not serialize packet', error);
    }
  }

  close() {
    this.socket?.close();
  }
}

/**
 * Telegram-authenticated Supabase WebSocket transport.
 * Keeps the original packet handlers so the upstream renderer can be reused.
 */
export default class Socket {
  constructor(game) {
    log.debug('Socket - constructor()', game);
    this.game = game;
    this.config = this.game.client.config;
    this.connection = null;
    this.listening = false;
    this.disconnected = false;
    this.messages = new Messages(this.game.client);
  }

  connect() {
    log.debug('Socket - connect()');

    const initData = window.Telegram?.WebApp?.initData || '';
    if (!initData) {
      this.game.client.sendError(null, 'Открой игру через Telegram, чтобы войти.');
      this.game.client.toggleLogin(false);
      return;
    }

    this.connection = new AdventureConnection(initData);

    this.connection.on('error', (error) => {
      log.error('Adventure socket error', error);
    });

    this.connection.on('connect_error', (error) => {
      log.error('Adventure connection error', error);
      this.listening = false;
      this.game.client.toggleLogin(false);
      this.game.client.sendError(null, 'Не удалось подключиться к игровому миру.');
    });

    this.connection.on('connect', () => {
      log.debug('Adventure socket connected');
      this.listening = true;
      this.game.client.updateLoader('Подключаемся к миру...');
      this.connection.emit('client', {
        gVer: this.config.version,
        cType: 'HTML5',
      });
    });

    this.connection.on('message', (message) => {
      if (this.listening) this.receive(message);
    });

    this.connection.on('disconnect', () => {
      log.debug('Adventure socket disconnected');
      this.listening = false;
      this.game.handleDisconnection(true);
    });
  }

  receive(message) {
    log.debug('Socket - receive()', message);
    if (!this.listening) return;
    if (message.startsWith('[')) {
      const data = JSON.parse(message);
      if (data.length > 1 && Array.isArray(data[0])) {
        this.messages.handleBulkData(data);
      } else {
        this.messages.handleData(data);
      }
    } else {
      this.messages.handleUTF8(message);
    }
  }

  send(packet, data) {
    log.debug('Socket - send()', packet, data);
    if (this.connection?.connected) {
      this.connection.send(JSON.stringify([packet, data]));
    }
  }
}
