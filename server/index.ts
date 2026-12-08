// One process: serves the built client over HTTP and runs game rooms over WebSocket.
// Usage: npm start   (or PORT=8080 npm start)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { Room, Member } from './room';
import { ARCHETYPES, Arch } from '../src/shared/sim';
import { TICK_RATE } from '../src/shared/config';
import type { ClientMsg, ServerMsg } from '../src/shared/protocol';
import { Loadout, sanitizeLoadout } from '../src/shared/progression';
import { sanitizePerks } from '../src/shared/perks';

/** The mastery clamp, plus the perk rules (known ids, one per tag, fighter exclusions). */
function cleanLoadout(arch: Arch, raw: unknown): Loadout {
  const l = sanitizeLoadout(arch, raw);
  l.perks = sanitizePerks(l.perks, arch);
  return l;
}

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');

/** The address friends should use when the server runs online (Codespaces, Render, or set by hand). */
function publicUrl(): string | null {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const cs = process.env.CODESPACE_NAME;
  const domain = process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN;
  if (cs && domain) return `https://${cs}-${PORT}.${domain}`;
  if (process.env.RENDER_EXTERNAL_URL) return process.env.RENDER_EXTERNAL_URL;
  return null;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://x');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  let file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)));
  if (!file.startsWith(ROOT)) {
    res.writeHead(403).end();
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(ROOT, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(500, { 'content-type': 'text/plain' }).end('Client not built. Run "npm start" (it builds first) or "npm run build".');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

function lanAddresses(): string[] {
  const out: string[] = [];
  if (publicUrl()) return out; // container addresses are useless to friends
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${PORT}`);
  }
  return out;
}

// ---------------------------------------------------------------- rooms

const rooms = new Map<string, Room>();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O, they look like 1 and 0

function newCode(): string {
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
}

let nextId = 1;
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws: WebSocket) => {
  const id = nextId++;
  let room: Room | null = null;
  const send = (m: ServerMsg) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  const cleanName = (n: unknown) => String(n ?? '').replace(/[^\w \-.!?]/g, '').trim().slice(0, 16) || `Player ${id}`;
  const cleanArch = (a: unknown): Arch => (ARCHETYPES.includes(a as Arch) ? (a as Arch) : 'duelist');

  const enter = (r: Room, msg: { name: string; arch: Arch; tapJump: boolean; loadout?: Loadout }) => {
    room = r;
    const m: Member = {
      id, name: cleanName(msg.name), arch: cleanArch(msg.arch), tapJump: msg.tapJump !== false, bot: false, ws,
      loadout: cleanLoadout(cleanArch(msg.arch), msg.loadout),
      queue: [], lastBtn: 0, ack: 0, brain: { last: 0, cooldown: 0 },
    };
    send({ t: 'joined', code: r.code, you: id, lanUrls: lanAddresses(), publicUrl: publicUrl() });
    r.add(m);
  };

  ws.on('message', (raw) => {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (msg.t === 'ping') {
      if (ws.readyState === 1 && typeof msg.c === 'number') ws.send(`{"t":"pong","c":${msg.c}}`);
      return;
    }
    if (msg.t === 'in') {
      room?.input(id, msg.s, msg.b);
      return;
    }
    if (msg.t === 'create') {
      if (room) return;
      const r = new Room(newCode());
      rooms.set(r.code, r);
      enter(r, msg);
      return;
    }
    if (msg.t === 'join') {
      if (room) return;
      const r = rooms.get(String(msg.code || '').toUpperCase().trim());
      if (!r) return send({ t: 'error', msg: 'No room with that code. Check the code, or create a new room.' });
      if (r.members.length >= r.config.maxPlayers) return send({ t: 'error', msg: 'That room is full.' });
      enter(r, msg);
      return;
    }
    if (!room) return;
    const isHost = room.hostId === id;
    const me = room.members.find((m) => m.id === id);
    switch (msg.t) {
      case 'arch':
        if (me && room.phase === 'lobby') {
          me.arch = cleanArch(msg.arch);
          me.loadout = cleanLoadout(me.arch, msg.loadout);
          room.broadcastLobby();
        }
        break;
      case 'loadout':
        if (me && room.phase === 'lobby') {
          me.loadout = cleanLoadout(me.arch, msg.loadout);
          room.broadcastLobby();
        }
        break;
      case 'config':
        if (isHost) room.setConfig(msg.config);
        break;
      case 'addBot':
        if (isHost) room.addBot();
        break;
      case 'removeBot':
        if (isHost) room.removeBot();
        break;
      case 'start':
        if (isHost && room.phase === 'lobby') room.start();
        break;
      case 'toLobby':
        if (isHost) room.toLobby();
        break;
    }
  });

  ws.on('close', () => {
    if (!room) return;
    room.remove(id);
    if (room.humans.length === 0) rooms.delete(room.code);
  });
});

// ---------------------------------------------------------------- fixed 60 Hz loop

const STEP_MS = 1000 / TICK_RATE;
let last = performance.now();
let acc = 0;
let costSum = 0, ticks = 0, gapMax = 0, healthT = last;
setInterval(() => {
  const now = performance.now();
  gapMax = Math.max(gapMax, now - last);
  acc += now - last;
  last = now;
  // A stall (CPU throttling on a free host) used to throw away everything past 250 ms, so the server fell behind the
  // players' clocks and their queued inputs were dropped. Catch up on anything under 2 s instead; the sim is cheap.
  if (acc > 2000) acc = STEP_MS;
  while (acc >= STEP_MS) {
    acc -= STEP_MS;
    const t0 = performance.now();
    for (const r of rooms.values()) r.tick();
    costSum += performance.now() - t0;
    ticks++;
  }
  if (now - healthT >= 1000) {
    Room.health = { tickMs: ticks ? costSum / ticks : 0, gapMs: gapMax };
    costSum = 0; ticks = 0; gapMax = 0; healthT = now;
  }
}, 4);

// While people are connected, print a short status line once a minute. On Codespaces,
// terminal output counts as activity, so this keeps the server awake during play and
// lets it go to sleep once everyone has left.
setInterval(() => {
  let players = 0;
  for (const r of rooms.values()) players += r.humans.length;
  if (players > 0) console.log(`  [${new Date().toLocaleTimeString()}] ${rooms.size} room(s), ${players} player(s) connected`);
}, 60_000);

server.listen(PORT, HOST, () => {
  const urls = lanAddresses();
  const pub = publicUrl();
  console.log('\n  Arena Fighter server is running.\n');
  if (pub) {
    console.log(`  Game link (send this to friends):   ${pub}`);
    console.log('\n  Leave this tab open while you play.\n');
    return;
  }
  console.log(`  On this computer:   http://localhost:${PORT}`);
  if (urls.length) {
    console.log('  Friends on the same network open one of these:');
    for (const u of urls) console.log(`                      ${u}`);
  } else console.log('  No network address found. Are you connected to Wi-Fi or Ethernet?');
  console.log('\n  If friends cannot connect, allow Node.js through your firewall (see README).\n');
});
