import Phaser from 'phaser';
import { createClient } from '@supabase/supabase-js';
import './style.css';

const env = (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env;

// Publishable key is intended for browser clients. Never put a service_role key here.
const SUPABASE_URL = env.VITE_SUPABASE_URL || 'https://qsasjcaeuqehrnvmtntw.supabase.co';
const SUPABASE_KEY = env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_SDSPoD8bd3OoqL2VopAR9g_Lz37JIN1';
const db = createClient(SUPABASE_URL, SUPABASE_KEY);

type PresencePlayer = {
  player_id: string;
  name: string;
  x: number;
  y: number;
};

const playerId = crypto.randomUUID();
const remotePlayers = new Map<string, Phaser.GameObjects.Container>();
let worldScene: Dungeon | undefined;
let lastSentAt = 0;
let lastSentX = -1;
let lastSentY = -1;

class Dungeon extends Phaser.Scene {
  hero!: Phaser.GameObjects.Arc;
  keys!: Record<string, Phaser.Input.Keyboard.Key>;
  cursors!: Phaser.Types.Input.Keyboard.CursorKeys;

  create() {
    worldScene = this;
    const w = this.scale.width;
    const h = this.scale.height;
    this.add.rectangle(w / 2, h / 2, w, h, 0x191724);
    for (let y = 20; y < h; y += 48) {
      for (let x = 20; x < w; x += 48) {
        this.add.rectangle(x, y, 43, 43, 0x292536).setStrokeStyle(1, 0x393348);
      }
    }
    this.add.rectangle(w / 2, 18, w, 24, 0x55485e);
    this.add.rectangle(w / 2, h - 18, w, 24, 0x55485e);
    this.add.rectangle(18, h / 2, 24, h, 0x55485e);
    this.add.rectangle(w - 18, h / 2, 24, h, 0x55485e);
    this.add.rectangle(w * 0.3, h * 0.3, 120, 22, 0x51465b);
    this.add.rectangle(w * 0.6, h * 0.58, 24, 130, 0x51465b);
    this.add.circle(w * 0.8, h * 0.25, 28, 0x7546a4).setStrokeStyle(4, 0xc59ae8);
    this.add.text(w * 0.8, h * 0.25, '✦', { fontSize: '25px' }).setOrigin(0.5);
    this.add.text(35, 35, 'ЗАБЫТЫЕ КАТАКОМБЫ', {
      fontSize: '14px', color: '#e4d4b8', fontStyle: 'bold'
    });
    this.hero = this.add.circle(w * 0.48, h * 0.5, 14, 0xd7b27c).setStrokeStyle(4, 0x526783);
    this.add.arc(w * 0.48, h * 0.5 - 5, 14, 180, 360, false, 0x526783)
      .setStrokeStyle(5, 0xa9c4df);
    this.cursors = this.input.keyboard!.createCursorKeys();
    this.keys = this.input.keyboard!.addKeys('W,A,S,D') as Record<string, Phaser.Input.Keyboard.Key>;
  }

  update() {
    const speed = 3;
    const left = this.cursors.left.isDown || this.keys.A.isDown;
    const right = this.cursors.right.isDown || this.keys.D.isDown;
    const up = this.cursors.up.isDown || this.keys.W.isDown;
    const down = this.cursors.down.isDown || this.keys.S.isDown;
    if (left) this.hero.x -= speed;
    if (right) this.hero.x += speed;
    if (up) this.hero.y -= speed;
    if (down) this.hero.y += speed;
    this.hero.x = Phaser.Math.Clamp(this.hero.x, 34, this.scale.width - 34);
    this.hero.y = Phaser.Math.Clamp(this.hero.y, 55, this.scale.height - 34);

    // Presence payloads carry the latest position. Throttle updates to avoid flooding Realtime.
    const now = Date.now();
    const moved = Math.abs(this.hero.x - lastSentX) + Math.abs(this.hero.y - lastSentY) >= 2;
    if (moved && now - lastSentAt >= 80 && world.state === 'joined') {
      lastSentAt = now;
      lastSentX = this.hero.x;
      lastSentY = this.hero.y;
      void world.track({
        player_id: playerId,
        name: 'Путник',
        x: Math.round(this.hero.x),
        y: Math.round(this.hero.y),
        updated_at: new Date().toISOString()
      });
    }
  }

  showRemotePlayer(id: string, player: PresencePlayer) {
    let avatar = remotePlayers.get(id);
    if (!avatar) {
      const body = this.add.circle(0, 0, 13, 0x77c8a4).setStrokeStyle(3, 0xd0f5df);
      const label = this.add.text(0, -27, player.name || 'Путник', {
        fontSize: '12px', color: '#d8ffe9', backgroundColor: '#171522',
        padding: { x: 4, y: 2 }
      }).setOrigin(0.5);
      avatar = this.add.container(player.x, player.y, [body, label]);
      avatar.setDepth(10);
      remotePlayers.set(id, avatar);
    } else {
      const label = avatar.list[1] as Phaser.GameObjects.Text;
      label.setText(player.name || 'Путник');
      this.tweens.add({
        targets: avatar,
        x: Phaser.Math.Clamp(player.x, 34, this.scale.width - 34),
        y: Phaser.Math.Clamp(player.y, 55, this.scale.height - 34),
        duration: 90,
        ease: 'Linear'
      });
    }
  }

  removeRemotePlayer(id: string) {
    remotePlayers.get(id)?.destroy();
    remotePlayers.delete(id);
  }
}

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: 900,
  height: 600,
  backgroundColor: '#191724',
  scene: [Dungeon],
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH }
});

// A shared Presence channel provides live online status and ephemeral player positions.
const status = document.querySelector<HTMLElement>('#status');
const online = document.querySelector<HTMLElement>('#online');
const world = db.channel('world:main', {
  config: { presence: { key: playerId } }
});

function syncRemotePlayers() {
  const state = world.presenceState<PresencePlayer>();
  const active = new Set<string>();
  for (const [key, presences] of Object.entries(state)) {
    if (key === playerId) continue;
    const latest = presences[presences.length - 1];
    if (!latest || typeof latest.x !== 'number' || typeof latest.y !== 'number') continue;
    active.add(key);
    worldScene?.showRemotePlayer(key, latest);
  }
  for (const id of remotePlayers.keys()) {
    if (!active.has(id)) worldScene?.removeRemotePlayer(id);
  }
  const count = Object.keys(state).length;
  if (online) online.textContent = count + (count === 1 ? ' путник онлайн' : ' путников онлайн');
}

world
  .on('presence', { event: 'sync' }, syncRemotePlayers)
  .subscribe(async (state) => {
    if (state === 'SUBSCRIBED') {
      if (status) status.textContent = 'Подключено к общему миру';
      await world.track({
        player_id: playerId,
        name: 'Путник',
        x: 432,
        y: 300,
        joined_at: new Date().toISOString()
      });
      syncRemotePlayers();
    } else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') {
      if (status) status.textContent = 'Ошибка соединения с Supabase';
      if (online) online.textContent = 'Нет связи';
    } else if (state === 'CLOSED') {
      if (status) status.textContent = 'Соединение закрыто';
    }
  });

window.addEventListener('beforeunload', () => {
  void world.untrack();
  void world.unsubscribe();
});
