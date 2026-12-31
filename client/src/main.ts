import Phaser from 'phaser';
import { createClient } from '@supabase/supabase-js';
import './style.css';

const env = (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env;

// Supabase publishable key is intended for browser clients.
// GitHub Actions variables can override these defaults.
const SUPABASE_URL = env.VITE_SUPABASE_URL || 'https://qsasjcaeuqehrnvmtntw.supabase.co';
const SUPABASE_KEY = env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_SDSPoD8bd3OoqL2VopAR9g_Lz37JIN1';
const db = createClient(SUPABASE_URL, SUPABASE_KEY);

class Dungeon extends Phaser.Scene {
  hero!: Phaser.GameObjects.Arc;
  keys!: Record<string, Phaser.Input.Keyboard.Key>;
  cursors!: Phaser.Types.Input.Keyboard.CursorKeys;

  create() {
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

// One persistent channel instance is used for subscribe, presence updates and state reads.
const status = document.querySelector<HTMLElement>('#status');
const online = document.querySelector<HTMLElement>('#online');
const playerId = crypto.randomUUID();
const world = db.channel('world:main', {
  config: { presence: { key: playerId } }
});

world
  .on('presence', { event: 'sync' }, () => {
    const players = world.presenceState();
    const count = Object.keys(players).length;
    if (online) online.textContent = count + (count === 1 ? ' путник онлайн' : ' путников онлайн');
  })
  .subscribe(async (state) => {
    if (state === 'SUBSCRIBED') {
      if (status) status.textContent = 'Подключено к облачному миру';
      await world.track({
        player_id: playerId,
        name: 'Путник',
        joined_at: new Date().toISOString()
      });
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
