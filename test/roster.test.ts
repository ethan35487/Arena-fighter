// Locked archetypes can't be picked: the server falls back to Duelist for a client's pick and gives bots Duelists.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import type { ServerMsg } from '../src/shared/protocol';
import { ARCHETYPES } from '../src/shared/sim';
import { PLAYABLE_ARCHETYPES, playableArch } from '../src/shared/roster';

assert.equal(playableArch('duelist'), 'duelist');
for (const a of [...ARCHETYPES, 'ninja', 7, null, undefined]) {
  if (!PLAYABLE_ARCHETYPES.includes(a as never)) assert.equal(playableArch(a), PLAYABLE_ARCHETYPES[0], `${String(a)} falls back`);
}

const PORT = 3800 + Math.floor(Math.random() * 90);
const srv = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'pipe' });
let ws: WebSocket;
const inbox: ServerMsg[] = [];
const lastLobby = async (ready: (m: Extract<ServerMsg, { t: 'lobby' }>) => boolean) => {
  const end = Date.now() + 4000;
  while (Date.now() < end) {
    const m = [...inbox].reverse().find((x) => x.t === 'lobby') as Extract<ServerMsg, { t: 'lobby' }> | undefined;
    if (m && ready(m)) return m;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out waiting for lobby');
};

async function main() {
  await new Promise((r) => srv.stdout!.on('data', (d) => String(d).includes('Arena Fighter') && r(null)));
  ws = new WebSocket(`ws://localhost:${PORT}/ws`);
  ws.on('message', (d) => inbox.push(JSON.parse(String(d))));
  await new Promise((r) => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'create', name: 'Ann', arch: 'brawler', tapJump: true }));
  let lobby = await lastLobby((m) => m.players.length === 1);
  assert.equal(lobby.players[0].arch, 'duelist', 'a locked pick on create falls back');
  ws.send(JSON.stringify({ t: 'arch', arch: 'warden' }));
  for (let i = 0; i < 4; i++) ws.send(JSON.stringify({ t: 'addBot' }));
  lobby = await lastLobby((m) => m.players.length === 5);
  assert.ok(lobby.players.every((p) => p.arch === 'duelist'), 'bots and a locked switch all stay Duelist');
  console.log('roster: 2 passed');
}
main().then(() => { srv.kill(); ws?.close(); }, (e) => { srv.kill(); console.error(e); process.exit(1); });
