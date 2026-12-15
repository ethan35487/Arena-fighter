import Phaser from 'phaser';
import { PLAYABLE_ARCHETYPES, playableArch } from '../shared/roster';
import { ARCHETYPES, Arch, GameEvent, GameState, Player } from '../shared/sim';
import type { LobbyPlayer, ServerMsg } from '../shared/protocol';
import type { GameConfig } from '../shared/config';
import { ACTIONS } from '../shared/input';
import { VIEW_H, VIEW_W } from '../shared/stage';
import { Net } from './net';
import { Keyboard, ACTION_LABELS, keyName } from './keys';
import { Predictor } from './predict';
import { NetStats } from './netStats';
import { PressLatency } from './pressLatency';
import { RenderSmoother } from './smooth';
import { RemoteInterp, eventIds } from './interp';
import { applyPatch } from '../shared/delta';
import { ArenaScene, TRIM_CSS } from './render';
import { Training } from './training';
import { loadProfile, saveProfile, exportCode, importCode } from './profile';
import { PERK_UNLOCKS, sanitizePerks } from '../shared/perks';
import { perkShortNames, renderPerkPicker } from './perkPicker';
import {
  accountLevel, applyMatch, fighterLevel, getLoadout, isUnlocked, levelForXp, lockedMovesRemoved, matchXp, MAX_LEVEL,
  Loadout, MOVE_SLOTS, moveUnlocksFor, MOVE_UNLOCKS, Profile, xpForLevel,
} from '../shared/progression';
import { CosmeticSlot, DEFAULT_LOADOUT, SLOTS, TRIMS, cosmeticsFor, lockedCosmeticsRemoved } from '../shared/cosmetics';
import { HeroView } from './menuHero';
import { applyUiScale, getUiScale, setUiScale } from './uiScale';
import { getVolume, isMuted, setMuted, setVolume, unlockAudio } from './audio';

const ARCH_INFO: Record<Arch, { name: string; style: string; trait: string }> = {
  duelist: { name: 'Duelist', style: 'Fast, technical combos', trait: 'Longer cancel windows; can chain light into light and cancel on block.' },
  brawler: { name: 'Brawler', style: 'Heavy hits, armour', trait: 'Heavy attacks have super armour against hits of 8 damage or less.' },
  skirmisher: { name: 'Skirmisher', style: 'Mobility, hit-and-run', trait: 'Two air-dashes instead of one.' },
  warden: { name: 'Warden', style: 'Defence and punishes', trait: 'A larger parry window.' },
};


/** From this many players the HUD cards shrink so the row of them still fits one line on a laptop. */
const HUD_COMPACT_PLAYERS = 6;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const menuHero = new HeroView($('menu-fighter') as unknown as SVGSVGElement, $('hero-frame'));
const lobbyHero = new HeroView($('lobby-fighter') as unknown as SVGSVGElement, $('lobby-hero-frame'));
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function store(key: string, v?: string): string {
  try {
    if (v !== undefined) localStorage.setItem(key, v);
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------- state

const net = new Net();
const keys = new Keyboard();
/** F3 overlay: press-to-motion delay of your own fighter. */
const pressLatency = new PressLatency();
keys.onPress = (action, t) => pressLatency.press(action, t);
let myId = -1;
let roomCode = '';
let hostId = -1;
let lobbyPlayers: LobbyPlayer[] = [];
let myArch: Arch = playableArch(store('arena-fighter.arch'));
let predictor: Predictor | null = null;
let scene: ArenaScene | null = null;
const smoother = new RenderSmoother();
/** Other fighters are drawn from server snapshots, slightly in the past (interp.ts). */
const interp = new RemoteInterp();
/** The last server snapshot, the base that delta snapshots patch. */
let netBase: GameState | null = null;

// ---- performance settings (saved per browser)
let lowFx = localStorage.getItem('af.lowFx') === '1';
let showStats = localStorage.getItem('af.netStats') === '1';
const statsBox = () => document.getElementById('netstats-box')!;
function setShowStats(v: boolean) {
  showStats = v;
  localStorage.setItem('af.netStats', v ? '1' : '0');
  statsBox().classList.toggle('hidden', !v);
  const cb = document.getElementById('netstats') as HTMLInputElement | null;
  if (cb) cb.checked = v;
}
let game: Phaser.Game | null = null;
let lastEnded = false;
let profile: Profile = loadProfile();
/** Every event of the current match, for XP at the end. */
let matchEvents: GameEvent[] = [];

/** The loadout to send for the current fighter, with anything still locked dropped. */
const myLoadout = () => {
  const l = lockedMovesRemoved(profile, myArch, getLoadout(profile, myArch));
  return {
    ...l,
    perks: sanitizePerks(l.perks, myArch).filter((id) => isUnlocked(profile, PERK_UNLOCKS.find((u) => u.id === id)!)),
    cosmetics: lockedCosmeticsRemoved(myArch, l.cosmetics, (u) => isUnlocked(profile, u)),
  };
};
let perksEnabled = true;

// ---------------------------------------------------------------- screens

function show(id: 'menu' | 'lobby' | 'game-screen') {
  for (const s of ['menu', 'lobby', 'game-screen']) $(s).classList.toggle('hidden', s !== id);
  keys.enabled = id === 'game-screen';
  if (id === 'menu') showMenuPanel(menuPanel);
  menuHero.run(id === 'menu');
  syncLobbyHero();
}

/** The lobby fighter only exists on the Customise tab, so it only animates there. */
function syncLobbyHero() {
  lobbyHero.run(!$('lobby').classList.contains('hidden') && !$('pane-customise').classList.contains('hidden'));
}

/** Character tab: one card per archetype. Unfinished fighters are shown, clearly locked. */
function renderArchs() {
  const el = $('lobby-archs');
  el.innerHTML = ARCHETYPES.map((a) => {
    const i = ARCH_INFO[a];
    const open = PLAYABLE_ARCHETYPES.includes(a);
    const badge = open ? `<span class="lv">LV ${fighterLevel(profile, a)}</span>` : '<span class="soon">COMING SOON</span>';
    return `<button class="arch-card ${a === myArch ? 'on' : ''}" data-arch="${a}" ${open ? '' : 'disabled'} aria-pressed="${a === myArch}"><b>${i.name.toUpperCase()}</b>${badge}<em>${i.style}</em><small>${i.trait}</small></button>`;
  }).join('');
  el.querySelectorAll<HTMLButtonElement>('.arch-card:not([disabled])').forEach((b) =>
    b.addEventListener('click', () => {
      myArch = b.dataset.arch as Arch;
      store('arena-fighter.arch', myArch);
      renderArchs();
      renderMastery();
      refreshHero();
      if (roomCode) net.send({ t: 'arch', arch: myArch, loadout: myLoadout() });
    }),
  );
  const perks = perkShortNames(myLoadout().perks);
  $('loadout-summary').innerHTML =
    `<div><small>MASTERY</small><b>Lv ${fighterLevel(profile, myArch)}</b></div>` +
    `<div><small>PERKS</small><b>${perks ? esc(perks) : 'None equipped'}</b></div>`;
}

/** Lobby tabs: Lobby (players, rules), Character (archetype, loadout), Customise (look). */
type LobbyTab = 'lobby' | 'character' | 'customise';
function showLobbyTab(tab: LobbyTab) {
  for (const t of ['lobby', 'character', 'customise']) {
    $(`pane-${t}`).classList.toggle('hidden', t !== tab);
    $(`tab-${t}`).classList.toggle('on', t === tab);
    $(`tab-${t}`).setAttribute('aria-selected', String(t === tab));
  }
  syncLobbyHero();
}
$('tab-lobby').addEventListener('click', () => showLobbyTab('lobby'));
$('tab-character').addEventListener('click', () => showLobbyTab('character'));
$('tab-customise').addEventListener('click', () => showLobbyTab('customise'));
window.addEventListener('keydown', (e) => {
  if ($('lobby').classList.contains('hidden') || anyOverlay() || keys.rebinding) return;
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
  if (e.code === 'Digit1') showLobbyTab('lobby');
  else if (e.code === 'Digit2') showLobbyTab('character');
  else if (e.code === 'Digit3') showLobbyTab('customise');
});

// ---------------------------------------------------------------- menu

const nameInput = $<HTMLInputElement>('name');
const codeInput = $<HTMLInputElement>('code');
nameInput.value = store('arena-fighter.name');
const urlRoom = new URLSearchParams(location.search).get('room');
if (urlRoom) codeInput.value = urlRoom.toUpperCase().slice(0, 4);
renderArchs();

async function ensureConnected() {
  if (net.open) return;
  await net.connect();
}

/** Set by "Practice vs 3 bots": once the room exists, add bots and start. */
let practicePending = false;

async function go(kind: 'create' | 'join' | 'practice') {
  practicePending = kind === 'practice';
  if (kind === 'practice') kind = 'create';
  $('menu-error').textContent = '';
  const name = nameInput.value.trim() || 'Player';
  store('arena-fighter.name', name);
  const code = codeInput.value.trim().toUpperCase();
  if (kind === 'join' && code.length !== 4) {
    $('menu-error').textContent = 'Enter the 4-letter room code.';
    return;
  }
  try {
    await ensureConnected();
  } catch (e) {
    $('menu-error').textContent = (e as Error).message;
    return;
  }
  profile = { ...profile, name };
  saveProfile(profile);
  if (kind === 'create') net.send({ t: 'create', name, arch: myArch, tapJump: keys.tapJump, loadout: myLoadout() });
  else net.send({ t: 'join', code, name, arch: myArch, tapJump: keys.tapJump, loadout: myLoadout() });
}

$('create').addEventListener('click', () => go('create'));
$('practice').addEventListener('click', () => go('practice'));
$('join').addEventListener('click', () => go('join'));
codeInput.addEventListener('keydown', (e) => e.key === 'Enter' && go('join'));

// ---------------------------------------------------------------- lobby

$('add-bot').addEventListener('click', () => net.send({ t: 'addBot' }));
$('remove-bot').addEventListener('click', () => net.send({ t: 'removeBot' }));
$('start').addEventListener('click', () => net.send({ t: 'start' }));
$('back-lobby').addEventListener('click', () => net.send({ t: 'toLobby' }));
const sendConfig = () =>
  net.send({ t: 'config', config: { startingLives: Number($<HTMLSelectElement>('cfg-lives').value), leaderRule: $<HTMLSelectElement>('cfg-leader').value as GameConfig['leaderRule'], suddenDeathSeconds: Number($<HTMLSelectElement>('cfg-sd').value), perks: $<HTMLSelectElement>('cfg-perks').value === 'on' } });
for (const id of ['cfg-lives', 'cfg-leader', 'cfg-sd', 'cfg-perks']) $(id).addEventListener('change', sendConfig);

function renderLobby(players: LobbyPlayer[], config: GameConfig) {
  const isHost = hostId === myId;
  $('room-code').textContent = roomCode;
  $('count').textContent = `(${players.length}/${config.maxPlayers})`;
  $('players').innerHTML = players
    .map((p) => `<li class="${p.id === myId ? 'me' : ''}" style="--trim:${TRIM_CSS[p.trim % 8]}"><span class="swatch"></span><span class="pname">${esc(p.name)}${p.id === myId ? ' <em>YOU</em>' : ''}</span><span class="tag">${p.id === hostId ? '<b>HOST</b>' : ''}${p.bot ? '<b>BOT</b>' : ''}${ARCH_INFO[p.arch].name}</span>${p.perks.length ? `<span class="perks">${esc(perkShortNames(p.perks))}</span>` : ''}</li>`)
    .join('');
  $('host-bots').classList.toggle('hidden', !isHost);
  const startBtn = $<HTMLButtonElement>('start');
  startBtn.classList.toggle('hidden', !isHost);
  startBtn.textContent = players.length < 2 ? 'Start practice (solo)' : 'Start match';
  $('wait-note').textContent = isHost ? (players.length < 2 ? 'Add a bot or wait for friends. Solo matches never end.' : '') : 'Waiting for the host to start…';
  $<HTMLSelectElement>('cfg-lives').value = String(config.startingLives);
  $<HTMLSelectElement>('cfg-leader').value = config.leaderRule;
  $<HTMLSelectElement>('cfg-sd').value = String(config.suddenDeathSeconds);
  $<HTMLSelectElement>('cfg-perks').value = config.perks ? 'on' : 'off';
  if (perksEnabled !== config.perks) {
    perksEnabled = config.perks;
    renderPerks();
  }
  for (const id of ['cfg-lives', 'cfg-leader', 'cfg-sd', 'cfg-perks']) $<HTMLSelectElement>(id).disabled = !isHost;
  $('rules-note').textContent = isHost ? '' : '(host sets these)';
}

function renderShareLinks(lanUrls: string[], publicUrl: string | null) {
  // If you opened the game via localhost, friends need your LAN or public address instead.
  const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
  const bases = publicUrl ? [publicUrl] : local && lanUrls.length ? lanUrls : [location.origin];
  $('share-links').innerHTML = bases
    .map((b) => `${b}/?room=${roomCode}`)
    .map((u) => `<div class="share-link"><input readonly value="${esc(u)}" /><button data-copy="${esc(u)}">Copy</button></div>`)
    .join('') + (local && !lanUrls.length && !publicUrl ? '<div class="muted">No network address found. Are you on Wi-Fi or Ethernet?</div>' : '');
  $('share-links').querySelectorAll<HTMLButtonElement>('button[data-copy]').forEach((b) =>
    b.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(b.dataset.copy!);
        b.textContent = 'Copied';
      } catch {
        (b.previousElementSibling as HTMLInputElement).select();
      }
    }),
  );
}

// ---------------------------------------------------------------- network

net.onClose = () => {
  if (game) {
    game.destroy(true);
    game = null;
    scene = null;
  }
  predictor = null;
  roomCode = '';
  show('menu');
  $('menu-error').textContent = 'Disconnected from the server.';
};

net.onMsg = (m: ServerMsg) => {
  switch (m.t) {
    case 'error':
      $('menu-error').textContent = m.msg;
      break;
    case 'joined':
      myId = m.you;
      roomCode = m.code;
      history.replaceState(null, '', `?room=${m.code}`);
      renderShareLinks(m.lanUrls, m.publicUrl);
      show('lobby');
      if (practicePending) {
        practicePending = false;
        for (let i = 0; i < 3; i++) net.send({ t: 'addBot' });
        net.send({ t: 'start' });
      }
      break;
    case 'lobby':
      hostId = m.host;
      lobbyPlayers = m.players;
      renderLobby(m.players, m.config);
      if (m.phase === 'lobby' && predictor) leaveGame();
      if (m.phase === 'lobby') show('lobby');
      $('back-lobby').classList.toggle('hidden', hostId !== myId);
      $('results-wait').classList.toggle('hidden', hostId === myId);
      break;
    case 'start':
      netBase = m.state;
      startGame(m.state);
      break;
    case 'pong':
      pingMs = pingMs < 0 ? performance.now() - m.c : pingMs * 0.7 + (performance.now() - m.c) * 0.3;
      break;
    case 'snap': {
      // full snapshot, or a delta against the last one we got (mutated in place: nothing else edits it)
      let state: GameState;
      if (m.state) state = netBase = m.state;
      else if (netBase && netBase.frame === m.base) state = netBase = applyPatch(netBase, m.d);
      else break; // missed the base: wait for the next keyframe (at most a second)
      if (!predictor) startGame(state);
      predictor!.onSnapshot(state, m.ack);
      interp.push(state, performance.now());
      netStats.snap(performance.now(), m.sv);
      if (m.ev.length) {
        matchEvents.push(...m.ev);
        // effects you are part of play now, in step with your predicted fighter; the rest wait until the
        // interpolated fighters they belong to reach that frame (the scene releases them)
        const mine = (e: GameEvent) => { const ids = eventIds(e); return !ids.length || ids.includes(myId); };
        const ownFx = m.ev.filter(mine);
        if (ownFx.length) scene?.playEvents(ownFx, state);
        interp.queue(m.ev.filter((e) => !mine(e)), state.frame);
        feed(m.ev, state);
      }
      break;
    }
  }
};

// ---------------------------------------------------------------- game

function startGame(state: GameState) {
  predictor = new Predictor(myId);
  predictor.reset(state);
  pressLatency.reset();
  smoother.reset();
  smoother.onTick(state);
  interp.reset();
  interp.push(state, performance.now());
  lastEnded = false;
  matchEvents = [];
  $('results').classList.add('hidden');
  $('feed').innerHTML = '';
  $('banner').textContent = '';
  ensureGame();
  scene!.myId = myId;
}

/** Show the game screen and start the Phaser canvas once (shared by online matches and Training). */
function ensureGame(): ArenaScene {
  show('game-screen');
  if (!game) {
    scene = new ArenaScene();
    scene.getState = () => (training.active ? training.state : predictor?.state ?? null);
    scene.smoother = smoother;
    scene.getInterp = () => (training.active ? null : interp);
    scene.getAlpha = () => acc / STEP;
    scene.onFrame = (me) => {
      pressLatency.frame(me, performance.now());
    };
    scene.lowFx = lowFx;
    game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: 'game',
      width: VIEW_W,
      height: VIEW_H,
      backgroundColor: '#05060a',
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      input: { keyboard: false, mouse: false, touch: false },
      audio: { noAudio: true },
      banner: false,
      scene: [scene],
    });
  }
  return scene!;
}

// ---------------------------------------------------------------- training (local, offline: no server, no XP)
const training = new Training({
  keys,
  enterGame: () => {
    $('results').classList.add('hidden');
    pressLatency.reset();
    return ensureGame();
  },
  exit: () => show('menu'),
  profile: () => profile,
  setProfile: (p) => {
    profile = p;
    saveProfile(profile);
    renderArchs();
    renderMastery();
  },
  arch: () => myArch,
});
// The main menu's Training button asks for this; cancelling tells it Training is here.
window.addEventListener('arena:open-training', (e) => {
  e.preventDefault();
  if (!predictor) training.open();
});

function leaveGame() {
  predictor = null;
}

// Fixed 60 Hz input + prediction loop, independent of the render frame rate.
const STEP = 1000 / 60;
let acc = 0;
let last = performance.now();
function loop(now: number) {
  acc += now - last;
  last = now;
  // A hitch shorter than half a second is caught up. Dropping it (the old 200 ms rule) left the server a few ticks
  // ahead of this client, which showed up as a rubber-band snap on our own fighter.
  if (acc > 500) acc = STEP;
  while (acc >= STEP) {
    acc -= STEP;
    if (training.active) {
      training.tick(keys.mask(), STEP / 1000);
      if (training.state) smoother.onTick(training.state); // same in-between-tick smoothing as online play
    }
    else if (predictor) {
      const input = predictor.tick(keys.mask());
      if (input) net.send({ t: 'in', s: input.s, b: input.b });
      if (predictor.state) smoother.onTick(predictor.state, predictor.corrections ?? undefined);
      const c = predictor.corrections?.get(myId);
      if (c) netStats.correction(Math.hypot(c.dx, c.dy));
    }
  }
  $('open-pause').classList.toggle('hidden', !inOnlineMatch());
  if (predictor?.state && !training.active) updateHud(predictor.state);
  updateStats(now);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---- FPS + ping overlay: tells a slow laptop (low FPS) apart from a slow connection (high ping)
const netStats = new NetStats();
let pingMs = -1;
let lastPing = 0;
let frames = 0;
let fpsT = 0;
let fps = 0;
/** Longest gap between two rendered frames in the current half-second window (ms): a hitch shows here first. */
let worstMs = 0;
let lastFrameT = 0;
function updateStats(now: number) {
  frames++;
  if (lastFrameT) worstMs = Math.max(worstMs, now - lastFrameT);
  lastFrameT = now;
  if (now - fpsT >= 500) {
    fps = Math.round((frames * 1000) / (now - fpsT));
    const worst = Math.round(worstMs);
    frames = 0;
    fpsT = now;
    worstMs = 0;
    if (showStats && training.active) {
      // Training is offline: no ping, but the same frame and input numbers as a match
      const press = pressLatency.median();
      statsBox().textContent = `${fps} FPS · worst frame ${worst} ms${lowFx ? ' · Low FX' : ''} · press→motion ${press < 0 ? '…' : Math.round(press) + ' ms'}`;
    } else if (showStats && predictor) {
      const press = pressLatency.median();
      statsBox().textContent = `${fps} FPS · ${pingMs < 0 ? '…' : Math.round(pingMs) + ' ms'}${lowFx ? ' · Low FX' : ''}`
        + ` · press→motion ${press < 0 ? '…' : Math.round(press) + ' ms'}`;
      const net2 = netStats.line(pingMs);
      // buf: how far behind the newest snapshot other fighters are drawn (interpolation buffer, grows with jitter)
      if (net2) statsBox().textContent += `\n${net2} · buf ${Math.round(interp.delay * STEP)} ms`;
    }
  }
  if (showStats && predictor && now - lastPing > 1000) {
    lastPing = now;
    net.send({ t: 'ping', c: now });
  }
}

keys.onBlur = () => {
  // Make sure the server sees the release even if the tab stops ticking.
  if (predictor) {
    const input = predictor.tick(0);
    if (input) net.send({ t: 'in', s: input.s, b: 0 });
  }
};

// ---------------------------------------------------------------- HUD

let hudFrame = -1;
function updateHud(s: GameState) {
  if (s.frame === hudFrame) return;
  hudFrame = s.frame;
  if (s.frame % 3 === 0 || s.phase === 'ended') {
    $('hud').classList.toggle('many', s.players.length >= HUD_COMPACT_PLAYERS);
    $('hud').innerHTML = s.players
      .map((p) => {
        const trim = TRIM_CSS[p.trim % 8];
        const heat = Math.min(1, p.damage / 150);
        const col = `rgb(255,${Math.round(255 - heat * 200)},${Math.round(255 - heat * 220)})`;
        const pips = Array.from({ length: s.config.maxLives }, (_, i) => `<span class="pip" style="background:${i < p.lives ? trim : '#222a3d'}"></span>`).join('');
        const status = p.mode === 'dead' ? 'respawning' : p.eliminated ? 'OUT' : '';
        return `<div class="card ${p.eliminated ? 'out' : ''} ${s.leader === p.id ? 'leader' : ''} ${p.id === myId ? 'me' : ''}" style="border-top-color:${trim}">
          <div class="nm" style="color:${trim}">${s.leader === p.id ? '♛ ' : ''}${esc(p.name)}</div>
          <div class="ar">${ARCH_INFO[p.arch].name}</div>
          <div class="dmg" style="color:${col}">${p.eliminated ? '—' : Math.floor(p.damage) + '%'}</div>
          <div class="meta"><span>${pips}</span><span>${p.kills} KO</span><span class="st">${status}</span></div>
        </div>`;
      })
      .join('');
  }
  const secs = Math.floor(s.frame / 60);
  const timer = $('timer');
  const sd = s.config.suddenDeathSeconds;
  if (s.suddenDeath) {
    timer.textContent = 'SUDDEN DEATH';
    timer.classList.add('sd');
  } else {
    timer.classList.remove('sd');
    const fmt = (t: number) => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    timer.textContent = sd > 0 ? `${fmt(secs)}  ·  sudden death in ${fmt(Math.max(0, sd - secs))}` : fmt(secs);
  }
  if (s.players.length === 1) timer.textContent = 'PRACTICE  ·  ' + timer.textContent;
  if (s.phase === 'ended' && !lastEnded) {
    lastEnded = true;
    showResults(s);
  }
}

function nameOf(s: GameState, id: number) {
  const p = s.players.find((q) => q.id === id);
  return p ? `<span style="color:${TRIM_CSS[p.trim % 8]}">${esc(p.name)}</span>` : '?';
}

function feed(ev: GameEvent[], s: GameState) {
  const out: string[] = [];
  for (const e of ev) {
    if (e.k === 'kill') out.push(`${nameOf(s, e.killer)} KO'd ${nameOf(s, e.victim)}${e.lifeGained ? ' <span class="muted">+1 life</span>' : ''}`);
    if (e.k === 'selfdestruct') out.push(`${nameOf(s, e.victim)} fell off`);
    if (e.k === 'eliminated') out.push(`${nameOf(s, e.id)} is <b>eliminated</b>`);
    if (e.k === 'suddendeath') banner('SUDDEN DEATH', '#ff3355');
    if (e.k === 'parry' && e.perfect) out.push(`${nameOf(s, e.v)} <b>perfect parry</b>`);
    if (e.k === 'guardbreak') out.push(`${nameOf(s, e.a)} <b>broke</b> ${nameOf(s, e.v)}'s guard`);
  }
  const f = $('feed');
  for (const html of out) {
    const d = document.createElement('div');
    d.innerHTML = html;
    f.appendChild(d);
    setTimeout(() => d.remove(), 4000);
  }
  while (f.children.length > 6) f.firstChild!.remove();
}

function banner(text: string, color: string) {
  const b = $('banner');
  b.textContent = text;
  b.style.color = color;
  setTimeout(() => b.textContent === text && (b.textContent = ''), 2500);
}

const STAT_COLUMNS: { head: string; tip: string; get: (p: Player) => number }[] = [
  { head: 'KO', tip: 'Knock-outs', get: (p) => p.kills },
  { head: 'PARRY', tip: 'Parries landed', get: (p) => p.stats.parries },
  { head: 'PERFECT', tip: 'Perfect parries', get: (p) => p.stats.perfectParries },
  { head: 'BLOCK', tip: 'Attacks blocked', get: (p) => p.stats.blocks },
  { head: 'G-BREAK', tip: 'Guards broken in others', get: (p) => p.stats.guardBreaks },
  { head: 'BURST', tip: 'Hit-stun burst-outs', get: (p) => p.stats.bursts },
  { head: 'OVERHEAD', tip: 'Overheads landed over a guard', get: (p) => p.stats.overheads },
  { head: 'COMBO', tip: 'Longest combo (hits in a row before the target could act)', get: (p) => p.stats.bestCombo },
  { head: 'RIPOSTE', tip: 'Ripostes landed', get: (p) => p.stats.ripostes },
];

/** Results table: one row per player in placement order, one column per counted mechanic. */
function statsTable(s: GameState, order: Player[]) {
  const head = STAT_COLUMNS.map((c) => `<th title="${c.tip}">${c.head}</th>`).join('');
  const rows = order.map((p) => {
    const cells = STAT_COLUMNS.map((c) => {
      const n = c.get(p);
      return `<td${n ? '' : ' class="zero"'}>${n}</td>`;
    }).join('');
    return `<tr><td class="place">${p.placement || '-'}</td><td>${nameOf(s, p.id)} <span class="muted">${ARCH_INFO[p.arch].name}</span></td>${cells}</tr>`;
  }).join('');
  return `<tr><th></th><th></th>${head}</tr>${rows}`;
}

function showResults(s: GameState) {
  const w = s.players.find((p) => p.id === s.winner);
  $('winner').innerHTML = w ? `${nameOf(s, w.id)} wins!` : 'Draw!';
  const order = [...s.players].sort((a, b) => (a.placement || 99) - (b.placement || 99));
  $('match-stats').innerHTML = statsTable(s, order);
  $('xp-result').innerHTML = awardXp(s);
  $('results').classList.remove('hidden');
}

// ---------------------------------------------------------------- controls panel

function renderBindings() {
  $('bind-table').innerHTML = ACTIONS.map(
    (a) => `<tr><td>${ACTION_LABELS[a]}</td><td>${keys.bindings[a].map((c, i) => `<span class="key" data-action="${a}" data-i="${i}">${keyName(c)}</span>`).join('')}<span class="key" data-action="${a}" data-i="new">+</span></td></tr>`,
  ).join('');
  $('bind-table').querySelectorAll<HTMLElement>('.key').forEach((k) =>
    k.addEventListener('click', () => {
      k.classList.add('wait');
      k.textContent = '…';
      keys.rebinding = { action: k.dataset.action as (typeof ACTIONS)[number], done: renderBindings };
    }),
  );
  $<HTMLInputElement>('tapjump').checked = keys.tapJump;
}

function openControls() {
  renderBindings();
  $('controls').classList.remove('hidden');
  keys.enabled = false;
}
function closeControls() {
  $('controls').classList.add('hidden');
  keys.enabled = !$('game-screen').classList.contains('hidden') && !overlayOpen('pause');
}
$('open-controls').addEventListener('click', openControls);
$('open-controls-2').addEventListener('click', openControls);
$('close-controls').addEventListener('click', closeControls);
$('reset-binds').addEventListener('click', () => {
  keys.reset();
  renderBindings();
});
$<HTMLInputElement>('tapjump').addEventListener('change', (e) => keys.setTapJump((e.target as HTMLInputElement).checked));
$<HTMLInputElement>('lowfx').checked = lowFx;
$<HTMLInputElement>('lowfx').addEventListener('change', (e) => {
  lowFx = (e.target as HTMLInputElement).checked;
  localStorage.setItem('af.lowFx', lowFx ? '1' : '0');
  if (scene) scene.lowFx = lowFx;
});
$<HTMLInputElement>('volume').value = String(Math.round(getVolume() * 100));
$<HTMLInputElement>('mute').checked = isMuted();
$<HTMLInputElement>('volume').addEventListener('input', (e) => setVolume(Number((e.target as HTMLInputElement).value) / 100));
$<HTMLInputElement>('mute').addEventListener('change', (e) => setMuted((e.target as HTMLInputElement).checked));
applyUiScale();
$<HTMLSelectElement>('ui-scale').value = String(getUiScale());
$<HTMLSelectElement>('ui-scale').addEventListener('change', (e) => setUiScale(Number((e.target as HTMLSelectElement).value)));
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('keydown', unlockAudio);
setShowStats(showStats);
$<HTMLInputElement>('netstats').addEventListener('change', (e) => setShowStats((e.target as HTMLInputElement).checked));
window.addEventListener('keydown', (e) => {
  if (e.code !== 'F3') return;
  e.preventDefault();
  setShowStats(!showStats);
});
keys.onKey = (code) => {
  if (code === 'KeyH' && !keys.isBound('KeyH') && $('menu').classList.contains('hidden')) {
    if ($('controls').classList.contains('hidden')) openControls();
    else closeControls();
  }
};
// Registered before the Controls Esc handler so Esc inside Controls only closes Controls.
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Escape' || e.repeat || keys.rebinding || overlayOpen('controls')) return;
  if (overlayOpen('pause')) closePause();
  else openPause();
});
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && !$('controls').classList.contains('hidden') && !keys.rebinding) closeControls();
});

// ---------------------------------------------------------------- in-match menu
// Online matches cannot pause, so this is an overlay: inputs are blocked, the fighter stands still.
const inOnlineMatch = () => !!predictor && !training.active && !overlayOpen('results') && !$('game-screen').classList.contains('hidden');
function openPause() {
  if (!inOnlineMatch() || overlayOpen('pause')) return;
  $<HTMLInputElement>('pause-volume').value = String(Math.round(getVolume() * 100));
  $<HTMLInputElement>('pause-mute').checked = isMuted();
  $('pause-confirm').classList.add('hidden');
  $('pause').classList.remove('hidden');
  keys.enabled = false;
  $('pause-resume').focus();
}
function closePause() {
  $('pause').classList.add('hidden');
  keys.enabled = !overlayOpen('controls');
}
function leaveMatch() {
  closePause();
  net.leave();
  if (game) {
    game.destroy(true);
    game = null;
    scene = null;
  }
  predictor = null;
  roomCode = '';
  show('menu');
}
$('open-pause').addEventListener('click', openPause);

// Lobby and results: Back leaves the room. With other people in it, the first press asks for a second.
const LEAVE_CONFIRM_MS = 3000;
let leaveArmed = 0;
function askLeaveRoom() {
  const others = lobbyPlayers.some((p) => !p.bot && p.id !== myId);
  if (others && Date.now() > leaveArmed) {
    leaveArmed = Date.now() + LEAVE_CONFIRM_MS;
    $('leave-lobby').innerHTML = '<kbd>Esc</kbd>LEAVE? PRESS AGAIN';
    setTimeout(() => ($('leave-lobby').innerHTML = '<kbd>Esc</kbd>LEAVE ROOM'), LEAVE_CONFIRM_MS);
    return;
  }
  leaveArmed = 0;
  $('leave-lobby').innerHTML = '<kbd>Esc</kbd>LEAVE ROOM';
  leaveMatch();
}
$('leave-lobby').addEventListener('click', askLeaveRoom);
$('leave-results').addEventListener('click', leaveMatch);
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Escape' || e.repeat || keys.rebinding || e.target instanceof HTMLSelectElement || $('lobby').classList.contains('hidden') || anyOverlay()) return;
  askLeaveRoom();
});
$('pause-resume').addEventListener('click', closePause);
$('pause-controls').addEventListener('click', openControls);
$('pause-leave').addEventListener('click', () => $('pause-confirm').classList.remove('hidden'));
$('pause-leave-no').addEventListener('click', () => $('pause-confirm').classList.add('hidden'));
$('pause-leave-yes').addEventListener('click', leaveMatch);
$<HTMLInputElement>('pause-volume').addEventListener('input', (e) => {
  setVolume(Number((e.target as HTMLInputElement).value) / 100);
  $<HTMLInputElement>('volume').value = (e.target as HTMLInputElement).value;
});
$<HTMLInputElement>('pause-mute').addEventListener('change', (e) => {
  setMuted((e.target as HTMLInputElement).checked);
  $<HTMLInputElement>('mute').checked = (e.target as HTMLInputElement).checked;
});

void lobbyPlayers;

// ---------------------------------------------------------------- mastery

/** Adds this match's XP to the profile and returns the results-screen summary. */
function awardXp(s: GameState): string {
  const me = s.players.find((p) => p.id === myId);
  if (!me || s.players.length < 2) return ''; // spectators and solo practice earn nothing
  const isBot = (id: number) => !!s.players.find((p) => p.id === id)?.bot;
  const won = s.winner === myId;
  const xp = matchXp(matchEvents, myId, { won, placement: me.placement, players: s.players.length }, isBot);
  const before = fighterLevel(profile, me.arch);
  profile = applyMatch(profile, me.arch, xp.total, won);
  saveProfile(profile);
  const after = fighterLevel(profile, me.arch);
  const fresh = MOVE_UNLOCKS.filter((u) => u.fighter === me.arch && u.level > before && u.level <= after);
  const parts = [['match', xp.played], ['damage', xp.damage], ['KOs', xp.kos], ['parries', xp.parries], ['placing', xp.placing]]
    .filter(([, v]) => v)
    .map(([k, v]) => `${k} ${v}`)
    .join(' · ');
  renderArchs();
  renderMastery();
  return `<div class="xp-gain">+${xp.total} ${ARCH_INFO[me.arch].name} XP <span class="muted">(${parts})</span></div>` +
    (after > before ? `<div class="lvl-up">Level ${after}!${fresh.map((u) => ` Unlocked <b>${esc(u.name)}</b>.`).join('')}</div>` : '');
}

function renderMastery() {
  renderPerks();
  refreshHero();
  const xp = profile.fighters[myArch]?.xp ?? 0;
  const lv = levelForXp(xp);
  const lo = xpForLevel(lv);
  const hi = xpForLevel(lv + 1);
  const pct = lv >= MAX_LEVEL ? 100 : Math.round(((xp - lo) / (hi - lo)) * 100);
  $('mastery-head').innerHTML = `${ARCH_INFO[myArch].name} <b>Lv ${lv}</b> <span class="muted">${lv >= MAX_LEVEL ? 'max level' : `${(xp - lo).toLocaleString()} / ${(hi - lo).toLocaleString()} XP`}</span>`;
  $('mastery-fill').style.width = pct + '%';

  const slots = MOVE_SLOTS[myArch] ?? [];
  const loadout = getLoadout(profile, myArch);
  $('move-slots').innerHTML = slots.length
    ? slots.map((sl) => {
      const opts = moveUnlocksFor(myArch).filter((u) => u.slot === sl.slot);
      const options = [`<option value="">${esc(sl.defaultName)} (default)</option>`]
        .concat(opts.map((u) => `<option value="${u.id}" ${isUnlocked(profile, u) ? '' : 'disabled'} ${loadout.moves[sl.slot] === u.id ? 'selected' : ''}>${esc(u.name)}${isUnlocked(profile, u) ? '' : ` (Lv ${u.level})`}</option>`))
        .join('');
      const chosen = opts.find((u) => u.id === loadout.moves[sl.slot] && isUnlocked(profile, u));
      return `<label class="slot"><span>${esc(sl.name)} <small class="muted">${esc(sl.input)}</small></span>
        <select data-slot="${sl.slot}">${options}</select>
        <small class="muted">${esc(chosen ? chosen.desc : sl.defaultDesc)}</small></label>`;
    }).join('')
    : '<div class="muted">Move unlocks for this fighter are coming later.</div>';
  renderCosmetics(loadout);
  $('move-slots').querySelectorAll<HTMLSelectElement>('select').forEach((sel) =>
    sel.addEventListener('change', () => {
      const l = getLoadout(profile, myArch);
      if (sel.value) l.moves[sel.dataset.slot!] = sel.value;
      else delete l.moves[sel.dataset.slot!];
      profile = { ...profile, loadouts: { ...profile.loadouts, [myArch]: l } };
      saveProfile(profile);
      renderMastery();
      if (roomCode) net.send({ t: 'loadout', loadout: myLoadout() });
    }),
  );
}

const COSMETIC_SLOT_NAMES: Record<CosmeticSlot, string> = { trim: 'Neon trim', chassis: 'Chassis', visor: 'Visor', smear: 'Sword smear', seams: 'Seams', flare: 'Stock-take flare' };

function renderCosmetics(loadout: Loadout) {
  const rows = SLOTS.map((slot) => {
    if (slot === 'trim') {
      const cur = loadout.cosmetics.trim ?? DEFAULT_LOADOUT.trim;
      return `<label class="slot"><span>${COSMETIC_SLOT_NAMES.trim}</span><select data-cslot="trim">${TRIMS.map((t) => `<option value="${t.id}" ${t.id === cur ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
        <small class="muted">Your first choice. If someone who joined earlier has it, you get the next free colour.</small></label>`;
    }
    const items = cosmeticsFor(myArch, slot);
    if (items.length < 2) return '';
    const cur = loadout.cosmetics[slot] ?? DEFAULT_LOADOUT[slot];
    return `<label class="slot"><span>${COSMETIC_SLOT_NAMES[slot]}</span><select data-cslot="${slot}">${items.map((c) => {
      const ok = isUnlocked(profile, c);
      return `<option value="${c.id}" ${ok ? '' : 'disabled'} ${c.id === cur && ok ? 'selected' : ''}>${esc(c.name)}${ok ? '' : ` (${c.fighter === 'any' ? 'account ' : ''}Lv ${c.level})`}</option>`;
    }).join('')}</select></label>`;
  }).join('');
  for (const id of ['cosmetic-slots', 'cosmetic-slots-lobby']) $(id).innerHTML = rows;
  document.querySelectorAll<HTMLSelectElement>('.cosmetic-slots select').forEach((sel) =>
    sel.addEventListener('change', () => {
      const l = getLoadout(profile, myArch);
      l.cosmetics = { ...l.cosmetics, [sel.dataset.cslot!]: sel.value };
      profile = { ...profile, loadouts: { ...profile.loadouts, [myArch]: l } };
      saveProfile(profile);
      refreshHero();
      if (roomCode) net.send({ t: 'loadout', loadout: myLoadout() });
    }),
  );
}

function renderPerks() {
  $('perks-note').textContent = perksEnabled ? '(3 max, one per type)' : '(the host turned perks off)';
  renderPerkPicker({
    el: $('perk-slots'),
    arch: myArch,
    perks: myLoadout().perks,
    isUnlocked: (p) => isUnlocked(profile, PERK_UNLOCKS.find((u) => u.id === p.id)!),
    editable: perksEnabled,
    onChange: (perks) => {
      const l = getLoadout(profile, myArch);
      profile = { ...profile, loadouts: { ...profile.loadouts, [myArch]: { ...l, perks } } };
      saveProfile(profile);
      if (roomCode) net.send({ t: 'loadout', loadout: myLoadout() });
    },
  });
}

$('save-export').addEventListener('click', () => {
  const box = $<HTMLTextAreaElement>('save-code');
  box.value = exportCode(profile);
  box.select();
  $('save-note').textContent = 'Copy this code somewhere safe (Ctrl+C). Paste it on another laptop to bring your progress.';
});
$('save-import').addEventListener('click', () => {
  const p = importCode($<HTMLTextAreaElement>('save-code').value);
  if (!p) {
    $('save-note').textContent = 'That is not a save code.';
    return;
  }
  profile = p;
  saveProfile(profile);
  if (p.name) nameInput.value = p.name;
  renderArchs();
  renderMastery();
  if (roomCode) net.send({ t: 'loadout', loadout: myLoadout() });
  $('save-note').textContent = 'Progress loaded.';
});
renderMastery();

// ---------------------------------------------------------------- main menu

type MenuPanel = 'main' | 'play';
let menuPanel: MenuPanel = urlRoom ? 'play' : 'main';
function showMenuPanel(p: MenuPanel) {
  menuPanel = p;
  $('menu-main').classList.toggle('hidden', p !== 'main');
  $('menu-play').classList.toggle('hidden', p !== 'play');
}
function openPlay() {
  showMenuPanel('play');
  (codeInput.value ? $('join') : nameInput.value ? $('create') : nameInput).focus();
}
function closePlay() {
  showMenuPanel('main');
  $('open-play').focus();
}
$('open-play').addEventListener('click', openPlay);
$('close-play').addEventListener('click', closePlay);

const overlayOpen = (id: string) => !$(id).classList.contains('hidden');
const anyOverlay = () => ['controls', 'fighter', 'howto'].some(overlayOpen);
function openOverlay(id: 'fighter' | 'howto') {
  $(id).classList.remove('hidden');
  $(id).querySelector<HTMLElement>('.back')?.focus();
}
function closeOverlay(id: 'fighter' | 'howto') {
  $(id).classList.add('hidden');
  if (id === 'fighter') renderArchs();
}
for (const b of ['open-fighter', 'open-fighter-2', 'open-fighter-lobby']) $(b).addEventListener('click', () => openOverlay('fighter'));
$('close-fighter').addEventListener('click', () => closeOverlay('fighter'));
function showFighterTab(look: boolean) {
  $('fighter-loadout').classList.toggle('hidden', look);
  $('fighter-look').classList.toggle('hidden', !look);
  for (const [id, on] of [['ftab-loadout', !look], ['ftab-look', look]] as const) {
    $(id).classList.toggle('on', on);
    $(id).setAttribute('aria-selected', String(on));
  }
}
$('ftab-loadout').addEventListener('click', () => showFighterTab(false));
$('ftab-look').addEventListener('click', () => showFighterTab(true));
$('open-howto').addEventListener('click', () => openOverlay('howto'));
$('close-howto').addEventListener('click', () => closeOverlay('howto'));

// Training lives in its own module. It handles this event and calls preventDefault().
$('training').addEventListener('click', () => {
  const handled = !window.dispatchEvent(new CustomEvent('arena:open-training', { cancelable: true }));
  if (!handled) $('menu-error').textContent = 'Training is coming soon.';
});

/** Keyboard: arrows move between menu buttons, Enter picks, letters jump, Esc goes back. */
window.addEventListener('keydown', (e) => {
  if (keys.rebinding) return;
  if (e.code === 'Escape') {
    if (overlayOpen('fighter')) return closeOverlay('fighter');
    if (overlayOpen('howto')) return closeOverlay('howto');
    if (!$('menu').classList.contains('hidden') && menuPanel === 'play' && !anyOverlay()) return closePlay();
  }
  if ($('menu').classList.contains('hidden') || anyOverlay()) return;
  const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement;
  if (typing || menuPanel !== 'main') return;
  const items = [...document.querySelectorAll<HTMLButtonElement>('#menu-main .nav-item')];
  const at = items.indexOf(document.activeElement as HTMLButtonElement);
  if (e.code === 'ArrowDown') {
    e.preventDefault();
    items[(at + 1) % items.length].focus();
  } else if (e.code === 'ArrowUp') {
    e.preventDefault();
    items[(at - 1 + items.length) % items.length].focus();
  } else if (e.code === 'Enter' && at < 0) {
    e.preventDefault();
    openPlay();
  } else {
    const jump: Record<string, string> = { KeyT: 'training', KeyF: 'open-fighter', KeyS: 'open-controls', KeyH: 'open-howto' };
    if (jump[e.code]) {
      e.preventDefault();
      $(jump[e.code]).click();
    }
  }
});

function refreshHero() {
  const l = myLoadout();
  for (const h of [menuHero, lobbyHero]) h.set(myArch, l.cosmetics, (c) => isUnlocked(profile, c));
  $('hero-name').textContent = ARCH_INFO[myArch].name.toUpperCase();
  $('hero-sub').textContent = `Mastery Lv ${fighterLevel(profile, myArch)} · ${ARCH_INFO[myArch].style}${myArch === 'duelist' ? '' : ' · rig coming soon'}`;
  $('lobby-hero-name').textContent = ARCH_INFO[myArch].name.toUpperCase();
  $('lobby-hero-sub').textContent = `${nameInput.value.trim() || 'New player'} · Lv ${fighterLevel(profile, myArch)}`;
  $('profile-name').textContent = nameInput.value.trim() || 'New player';
  $('profile-lv').textContent = `Account Lv ${accountLevel(profile)}`;
}
nameInput.addEventListener('input', refreshHero);

refreshHero();
show('menu');
// After the boot menu: opening Training first left it ticking unseen behind the menu (and its state on screen in
// the next online match), with the menu fighter animating over it.
if (location.hash === '#training') training.open();
