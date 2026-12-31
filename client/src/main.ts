import Phaser from 'phaser';
import { createClient } from '@supabase/supabase-js';
import './style.css';

const env = (import.meta as ImportMeta & { env: Record<string, string | undefined> }).env;

// Publishable key is intended for browser clients. Never put a service_role key here.
const SUPABASE_URL = env.VITE_SUPABASE_URL || 'https://qsasjcaeuqehrnvmtntw.supabase.co';
const SUPABASE_KEY = env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_SDSPoD8bd3OoqL2VopAR9g_Lz37JIN1';
const db = createClient(SUPABASE_URL, SUPABASE_KEY);

type ServerMonsterState = { id: number; x: number; y: number; hp: number };
type CloudCharacter = { x: number; y: number; hp: number };
type CloudWorldState = CloudCharacter & { monsters: ServerMonsterState[] };
type TelegramWebAppUser = {
  id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
};
type TelegramWebApp = {
  initData: string;
  initDataUnsafe: { user?: TelegramWebAppUser };
  ready(): void;
  expand(): void;
};
declare global {
  interface Window { Telegram?: { WebApp?: TelegramWebApp } }
}

let telegramUserId: number | null = null;
let telegramUsername = 'Путник';
let cloudCharacterLoadedFor: number | null = null;
let pendingCloudCharacter: CloudCharacter | null = null;
let cloudSaveBusy = false;
let cloudSaveQueued: CloudCharacter | null = null;
const telegramApp = window.Telegram?.WebApp;
const telegramInitData = telegramApp?.initData ?? '';

function setAccountStatus(message: string) {
  const node = document.querySelector<HTMLElement>('#account-status');
  if (node) node.textContent = message;
}

async function telegramCloudRequest<T>(action: 'load' | 'save' | 'move' | 'combat', character?: CloudCharacter, movement?: { dx: number; dy: number }, attack = false): Promise<T | null> {
  if (!telegramInitData) return null;
  const { data, error } = await db.functions.invoke('telegram-player', {
    body: { initData: telegramInitData, action, character, movement, attack }
  });
  if (error) {
    console.error('Telegram cloud request failed:', error);
    setAccountStatus('Ошибка облачного сохранения. Проверьте подключение игры.');
    return null;
  }
  return data as T;
}

async function loadCloudCharacter(userId: number) {
  const result = await telegramCloudRequest<{ character: CloudCharacter | null; user: TelegramWebAppUser }>('load');
  if (!result) return;
  if (result.user?.username) telegramUsername = '@' + result.user.username;
  else if (result.user?.first_name) telegramUsername = result.user.first_name;
  const nameNode = document.querySelector<HTMLElement>('#player-name');
  if (nameNode) nameNode.textContent = telegramUsername;
  if (result.character) {
    if (worldScene) worldScene.applyCloudSave(result.character);
    else pendingCloudCharacter = result.character;
    setAccountStatus('Персонаж загружен из облака');
  } else {
    setAccountStatus('Новый персонаж. Облачное сохранение включено');
    if (worldScene) void saveCloudCharacter(userId, worldScene.getSaveData());
  }
  cloudCharacterLoadedFor = userId;
}

async function saveCloudCharacter(userId: number, character: CloudCharacter) {
  cloudSaveQueued = character;
  if (cloudSaveBusy) return;
  cloudSaveBusy = true;
  try {
    while (cloudSaveQueued) {
      const current = cloudSaveQueued;
      cloudSaveQueued = null;
      const result = await telegramCloudRequest<{ ok: boolean }>('save', current);
      if (!result?.ok) break;
      setAccountStatus('Прогресс сохранён в облако');
    }
  } finally {
    cloudSaveBusy = false;
  }
}

function setupTelegramPlayer() {
  if (!telegramApp || !telegramInitData) {
    setAccountStatus('Откройте игру через Telegram, чтобы сохранить персонажа');
    const nameNode = document.querySelector<HTMLElement>('#player-name');
    if (nameNode) nameNode.textContent = 'Гость';
    return;
  }
  telegramApp.ready();
  telegramApp.expand();
  const user = telegramApp.initDataUnsafe.user;
  if (!user?.id) {
    setAccountStatus('Telegram не передал данные пользователя');
    return;
  }
  telegramUserId = user.id;
  telegramUsername = user.username ? '@' + user.username : (user.first_name || 'Путник');
  const nameNode = document.querySelector<HTMLElement>('#player-name');
  if (nameNode) nameNode.textContent = telegramUsername;
  setAccountStatus('Проверяем Telegram-профиль…');
  void loadCloudCharacter(user.id);
}


type PresencePlayer = {
  player_id: string;
  name: string;
  x: number;
  y: number;
};

const playerId = crypto.randomUUID();
const remotePlayers = new Map<string, Phaser.GameObjects.Container>();
let worldScene: Dungeon | undefined;
let serverPosition: CloudCharacter | null = null;
let lastSentAt = 0;
let lastSentX = -1;
let lastSentY = -1;
let lastMoveRequestAt = 0;
let moveRequestBusy = false;

type SavedCharacter = { x: number; y: number; hp: number };
type Monster = { body: Phaser.GameObjects.Arc; hp: number; cooldown: number; flashUntil: number; targetX: number; targetY: number };

const SAVE_KEY = 'dungeononline.character.v1';

class Dungeon extends Phaser.Scene {
  hero!: Phaser.GameObjects.Arc;
  keys!: Record<string, Phaser.Input.Keyboard.Key>;
  cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  joystickVector = new Phaser.Math.Vector2(0, 0);
  joystickPointer: Phaser.Input.Pointer | null = null;
  joystickBase!: Phaser.GameObjects.Arc;
  joystickKnob!: Phaser.GameObjects.Arc;
  attackButton!: Phaser.GameObjects.Container;
  attackRequested = false;
  obstacles: Phaser.Geom.Rectangle[] = [];
  monsters: Monster[] = [];
  hp = 100;
  readonly maxHp = 100;
  lastDamageAt = 0;
  lastSaveAt = 0;
  monsterCountText?: HTMLElement;
  healthText?: HTMLElement;
  healthBar?: HTMLElement;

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

    // Solid dungeon walls and pillars.
    this.add.rectangle(w / 2, 18, w, 24, 0x55485e);
    this.add.rectangle(w / 2, h - 18, w, 24, 0x55485e);
    this.add.rectangle(18, h / 2, 24, h, 0x55485e);
    this.add.rectangle(w - 18, h / 2, 24, h, 0x55485e);
    this.add.rectangle(w * 0.3, h * 0.3, 120, 22, 0x51465b);
    this.add.rectangle(w * 0.6, h * 0.58, 24, 130, 0x51465b);
    this.obstacles = [
      new Phaser.Geom.Rectangle(w * 0.3 - 60, h * 0.3 - 11, 120, 22),
      new Phaser.Geom.Rectangle(w * 0.6 - 12, h * 0.58 - 65, 24, 130)
    ];

    this.add.circle(w * 0.8, h * 0.25, 28, 0x7546a4).setStrokeStyle(4, 0xc59ae8);
    this.add.text(w * 0.8, h * 0.25, '✦', { fontSize: '25px' }).setOrigin(0.5);
    this.add.text(35, 35, 'ЗАБЫТЫЕ КАТАКОМБЫ', {
      fontSize: '14px', color: '#e4d4b8', fontStyle: 'bold'
    });

    let saved: SavedCharacter | null = null;
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SavedCharacter>;
        if (Number.isFinite(parsed.x) && Number.isFinite(parsed.y) && Number.isFinite(parsed.hp)) {
          saved = { x: parsed.x!, y: parsed.y!, hp: Phaser.Math.Clamp(parsed.hp!, 1, this.maxHp) };
        }
      }
    } catch { /* Ignore damaged local save and start a fresh character. */ }

    const spawnX = w * 0.48;
    const spawnY = h * 0.5;
    this.hero = this.add.circle(
      saved ? Phaser.Math.Clamp(saved.x, 40, w - 40) : spawnX,
      saved ? Phaser.Math.Clamp(saved.y, 60, h - 40) : spawnY,
      14, 0xd7b27c
    ).setStrokeStyle(4, 0x526783).setDepth(20);
    this.hp = saved?.hp ?? this.maxHp;
    if (pendingCloudCharacter) {
      const cloud = pendingCloudCharacter;
      pendingCloudCharacter = null;
      this.applyCloudSave(cloud);
    }
    this.add.arc(this.hero.x, this.hero.y - 5, 14, 180, 360, false, 0x526783)
      .setStrokeStyle(5, 0xa9c4df).setDepth(21);

    this.cursors = this.input.keyboard!.createCursorKeys();
    this.keys = this.input.keyboard!.addKeys('W,A,S,D,SPACE') as Record<string, Phaser.Input.Keyboard.Key>;

    // Three dungeon creatures patrol until the player comes close.
    this.spawnMonster(w * 0.25, h * 0.24);
    this.spawnMonster(w * 0.72, h * 0.72);
    this.spawnMonster(w * 0.82, h * 0.42);

    this.healthText = document.querySelector<HTMLElement>('#health-text') ?? undefined;
    this.healthBar = document.querySelector<HTMLElement>('#health-bar') ?? undefined;
    this.monsterCountText = document.querySelector<HTMLElement>('#monsters') ?? undefined;
    this.updateHud();

    // Touch joystick.
    const stickX = 92;
    const stickY = h - 92;
    this.joystickBase = this.add.circle(stickX, stickY, 48, 0xaaa0bd, 0.22)
      .setStrokeStyle(3, 0xd8c8ed, 0.65).setDepth(1000);
    this.joystickKnob = this.add.circle(stickX, stickY, 21, 0xd8c8ed, 0.72)
      .setStrokeStyle(2, 0xffffff, 0.8).setDepth(1001);

    // Touch attack button on the opposite side.
    const attackX = w - 92;
    const attackY = h - 92;
    const attackCircle = this.add.circle(0, 0, 43, 0xa64f61, 0.82).setStrokeStyle(3, 0xf0bdc7);
    const attackIcon = this.add.text(0, -1, '⚔', { fontSize: '30px', color: '#fff0e8' }).setOrigin(0.5);
    this.attackButton = this.add.container(attackX, attackY, [attackCircle, attackIcon]).setDepth(1002);

    const moveStick = (pointer: Phaser.Input.Pointer) => {
      const dx = pointer.x - stickX;
      const dy = pointer.y - stickY;
      const distance = Math.min(42, Math.hypot(dx, dy));
      const angle = Math.atan2(dy, dx);
      this.joystickKnob.setPosition(stickX + Math.cos(angle) * distance, stickY + Math.sin(angle) * distance);
      this.joystickVector.set(Math.cos(angle) * distance / 42, Math.sin(angle) * distance / 42);
    };
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (pointer.x < this.scale.width * 0.48 && pointer.y > this.scale.height * 0.48) {
        this.joystickPointer = pointer;
        moveStick(pointer);
      } else if (pointer.x > this.scale.width * 0.72 && pointer.y > this.scale.height * 0.68) {
        this.attackRequested = true;
        this.attackButton.setScale(0.9);
      }
    });
    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (this.joystickPointer === pointer && pointer.isDown) moveStick(pointer);
    });
    const releaseStick = (pointer: Phaser.Input.Pointer) => {
      if (this.joystickPointer === pointer) {
        this.joystickPointer = null;
        this.joystickVector.set(0, 0);
        this.joystickKnob.setPosition(stickX, stickY);
      }
      if (pointer.x > this.scale.width * 0.72 && pointer.y > this.scale.height * 0.68) {
        this.attackButton.setScale(1);
      }
    };
    this.input.on('pointerup', releaseStick);
    this.input.on('pointerupoutside', releaseStick);
  }

  spawnMonster(x: number, y: number) {
    const body = this.add.circle(x, y, 15, 0x8c526e).setStrokeStyle(3, 0xe59bb4).setDepth(15);
    this.add.circle(x - 5, y - 2, 2, 0xffe6ed).setDepth(16);
    this.add.circle(x + 5, y - 2, 2, 0xffe6ed).setDepth(16);
    this.monsters.push({ body, hp: 3, cooldown: 0, flashUntil: 0, targetX: x, targetY: y });
  }

  collidesAt(x: number, y: number) {
    const radius = 14;
    return this.obstacles.some(rect =>
      Phaser.Geom.Intersects.CircleToRectangle(new Phaser.Geom.Circle(x, y, radius), rect)
    );
  }

  getSaveData(): CloudCharacter {
    return {
      x: Math.round(this.hero.x),
      y: Math.round(this.hero.y),
      hp: this.hp
    };
  }

  applyServerWorldState(state: CloudWorldState) {
    this.applyServerPosition(state);
    for (const monsterState of state.monsters ?? []) {
      const monster = this.monsters[monsterState.id - 1];
      if (!monster) continue;
      monster.hp = monsterState.hp;
      monster.targetX = monsterState.x;
      monster.targetY = monsterState.y;
      monster.body.setAlpha(monsterState.hp > 0 ? 1 : 0.18);
      monster.body.setFillStyle(monsterState.hp > 0 ? 0x8c526e : 0x393348);
    }
  }

  applyServerPosition(position: CloudCharacter) {
    serverPosition = position;
    this.hero.setPosition(
      Phaser.Math.Clamp(position.x, 34, this.scale.width - 34),
      Phaser.Math.Clamp(position.y, 55, this.scale.height - 34)
    );
    this.hp = Phaser.Math.Clamp(position.hp, 0, this.maxHp);
    this.updateHud();
  }

  applyCloudSave(save: CloudCharacter) {
    serverPosition = save;
    this.hero.setPosition(
      Phaser.Math.Clamp(save.x, 40, this.scale.width - 40),
      Phaser.Math.Clamp(save.y, 60, this.scale.height - 40)
    );
    this.hp = Phaser.Math.Clamp(save.hp, 1, this.maxHp);
    this.updateHud();
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(this.getSaveData())); } catch { /* Optional local cache. */ }
  }

  updateHud() {
    if (this.healthText) this.healthText.textContent = this.hp + ' / ' + this.maxHp;
    if (this.healthBar) this.healthBar.style.width = (this.hp / this.maxHp * 100) + '%';
    if (this.monsterCountText) this.monsterCountText.textContent = String(this.monsters.length);
  }

  attack() {
    const now = this.time.now;
    if (now < this.lastAttackAt + 420) return;
    this.lastAttackAt = now;
    this.attackButton?.setScale(0.92);
    this.time.delayedCall(100, () => this.attackButton?.setScale(1));
    let target: Monster | undefined;
    let bestDistance = 76;
    for (const monster of this.monsters) {
      const distance = Phaser.Math.Distance.Between(this.hero.x, this.hero.y, monster.body.x, monster.body.y);
      if (distance < bestDistance) {
        target = monster;
        bestDistance = distance;
      }
    }
    if (!target) return;
    target.hp -= 1;
    target.body.setFillStyle(0xd9a0b7);
    this.time.delayedCall(110, () => {
      if (target && target.body.active) target.body.setFillStyle(0x8c526e);
    });
    if (target.hp <= 0) {
      const index = this.monsters.indexOf(target);
      if (index >= 0) this.monsters.splice(index, 1);
      target.body.destroy();
      this.updateHud();
    }
  }

  lastAttackAt = 0;

  update() {
    const delta = Math.min(this.game.loop.delta, 50);
    const speed = 3;
    const keyboardX = Number(this.cursors.right.isDown || this.keys.D.isDown)
      - Number(this.cursors.left.isDown || this.keys.A.isDown);
    const keyboardY = Number(this.cursors.down.isDown || this.keys.S.isDown)
      - Number(this.cursors.up.isDown || this.keys.W.isDown);
    const moveX = keyboardX || this.joystickVector.x;
    const moveY = keyboardY || this.joystickVector.y;
    const magnitude = Math.hypot(moveX, moveY);
    const serverControlled = Boolean(telegramUserId && cloudCharacterLoadedFor === telegramUserId);
    if (!serverControlled && magnitude > 0) {
      const dx = moveX / Math.max(1, magnitude) * speed;
      const dy = moveY / Math.max(1, magnitude) * speed;
      const nextX = Phaser.Math.Clamp(this.hero.x + dx, 34, this.scale.width - 34);
      const nextY = Phaser.Math.Clamp(this.hero.y + dy, 55, this.scale.height - 34);
      if (!this.collidesAt(nextX, this.hero.y)) this.hero.x = nextX;
      if (!this.collidesAt(this.hero.x, nextY)) this.hero.y = nextY;
    }

    const attackNow = Phaser.Input.Keyboard.JustDown(this.keys.SPACE) || this.attackRequested;
    this.attackRequested = false;
    if (serverControlled && !moveRequestBusy && Date.now() - lastMoveRequestAt >= 200) {
      lastMoveRequestAt = Date.now();
      moveRequestBusy = true;
      const dx = magnitude > 0 ? moveX / Math.max(1, magnitude) : 0;
      const dy = magnitude > 0 ? moveY / Math.max(1, magnitude) : 0;
      void telegramCloudRequest<{ ok: boolean; world: CloudWorldState }>('combat', undefined, { dx, dy }, attackNow)
        .then(result => {
          if (result?.world && worldScene) worldScene.applyServerWorldState(result.world);
        })
        .finally(() => { moveRequestBusy = false; });
    } else if (!serverControlled && attackNow) {
      this.attack();
    }

    const now = this.time.now;
    if (serverControlled) {
      // Smoothly approach server-confirmed monster coordinates instead of snapping on every response.
      const blend = 1 - Math.exp(-delta / 110);
      for (const monster of this.monsters) {
        monster.body.x += (monster.targetX - monster.body.x) * blend;
        monster.body.y += (monster.targetY - monster.body.y) * blend;
      }
    }
    if (!serverControlled) for (const monster of [...this.monsters]) {
      const distance = Phaser.Math.Distance.Between(this.hero.x, this.hero.y, monster.body.x, monster.body.y);
      if (distance < 250 && distance > 1) {
        const dx = (this.hero.x - monster.body.x) / distance * 0.75;
        const dy = (this.hero.y - monster.body.y) / distance * 0.75;
        const nextX = monster.body.x + dx;
        const nextY = monster.body.y + dy;
        if (!this.collidesAt(nextX, monster.body.y)) monster.body.x = nextX;
        if (!this.collidesAt(monster.body.x, nextY)) monster.body.y = nextY;
      }
      if (distance < 27 && now - this.lastDamageAt > 850) {
        this.hp = Math.max(0, this.hp - 10);
        this.lastDamageAt = now;
        this.updateHud();
        this.cameras.main.shake(100, 0.003);
        if (this.hp <= 0) {
          this.hp = this.maxHp;
          this.hero.setPosition(this.scale.width * 0.48, this.scale.height * 0.5);
          this.cameras.main.flash(250, 150, 40, 55);
          this.updateHud();
        }
      }
    }

    if (now - this.lastSaveAt > 1000) {
      this.lastSaveAt = now;
      const snapshot = this.getSaveData();
      try {
        localStorage.setItem(SAVE_KEY, JSON.stringify(snapshot));
      } catch { /* Storage may be unavailable in private browsing. */ }
      // Position is persisted by the server-validated movement endpoint, not client snapshots.
    }

    // Presence payloads carry the latest position. Throttle updates to avoid flooding Realtime.
    const visibleX = serverPosition?.x ?? this.hero.x;
    const visibleY = serverPosition?.y ?? this.hero.y;
    const moved = Math.abs(visibleX - lastSentX) + Math.abs(visibleY - lastSentY) >= 2;
    if (moved && Date.now() - lastSentAt >= 80 && world.state === 'joined') {
      lastSentAt = Date.now();
      lastSentX = visibleX;
      lastSentY = visibleY;
      void world.track({
        player_id: playerId, name: telegramUsername,
        x: Math.round(visibleX), y: Math.round(visibleY),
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
        duration: 90, ease: 'Linear'
      });
    }
  }

  removeRemotePlayer(id: string) {
    remotePlayers.get(id)?.destroy();
    remotePlayers.delete(id);
  }
}
setupTelegramPlayer();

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
        name: telegramUsername,
        x: Math.round(worldScene?.hero.x ?? 432),
        y: Math.round(worldScene?.hero.y ?? 300),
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
