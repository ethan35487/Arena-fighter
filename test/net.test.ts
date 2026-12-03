// End-to-end test of the server: two clients join a room by code, play, and one leaves.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import type { ServerMsg } from '../src/shared/protocol';
import { B } from '../src/shared/input';

const PORT = 3900 + Math.floor(Math.random() * 90);
const srv = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'pipe' });

function client() {
  const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
  const inbox: ServerMsg[] = [];
  ws.on('message', (d) => inbox.push(JSON.parse(String(d))));
  const wait = async <K extends ServerMsg['t']>(t: K, pred: (m: Extract<ServerMsg, { t: K }>) => boolean = () => true, ms = 4000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const i = inbox.findIndex((m) => m.t === t && pred(m as Extract<ServerMsg, { t: K }>));
      if (i >= 0) return inbox.splice(0, i + 1).pop() as Extract<ServerMsg, { t: K }>;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`timed out waiting for ${t}`);
  };
  return { ws, inbox, wait, send: (m: object) => ws.send(JSON.stringify(m)), open: new Promise((r) => ws.on('open', r)) };
}

async function main() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`http://localhost:${PORT}/health`);
      if (r.ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  const a = client();
  const b = client();
  await Promise.all([a.open, b.open]);

  a.send({ t: 'create', name: 'Alice', arch: 'duelist', tapJump: true });
  const joined = await a.wait('joined');
  assert.match(joined.code, /^[A-Z]{4}$/);
  console.log('  ok  room created', joined.code);

  b.send({ t: 'join', code: 'ZZZZ', name: 'Bob', arch: 'warden', tapJump: true });
  await b.wait('error');
  b.send({ t: 'join', code: joined.code.toLowerCase(), name: 'Bob', arch: 'warden', tapJump: true });
  const bj = await b.wait('joined');
  const lobby = await a.wait('lobby', (m) => m.players.length === 2);
  assert.equal(lobby.host, joined.you);
  console.log('  ok  second player joined by code (case-insensitive), bad code rejected');

  b.send({ t: 'start' }); // not host: ignored
  a.send({ t: 'addBot' });
  await a.wait('lobby', (m) => m.players.length === 3);
  a.send({ t: 'config', config: { startingLives: 1, leaderRule: 'lives' } });
  await a.wait('lobby', (m) => m.config.startingLives === 1);
  a.send({ t: 'start' });
  const st = await b.wait('start');
  assert.equal(st.state.players.length, 3);
  assert.equal(st.state.players[0].lives, 1);
  console.log('  ok  host added a bot, changed rules and started');

  // Bob holds right for a second and a half.
  for (let s = 1; s <= 90; s++) {
    b.send({ t: 'in', s, b: B.RIGHT });
    await new Promise((r) => setTimeout(r, 16));
  }
  const snap = await b.wait('snap', (m) => m.ack >= 80, 3000);
  const bob = snap.state.players.find((p) => p.id === bj.you)!;
  const start = st.state.players.find((p) => p.id === bj.you)!;
  assert.ok(bob.x !== start.x || bob.mode === 'dead' || bob.eliminated, 'bob moved');
  console.log(`  ok  inputs acknowledged (ack ${snap.ack}) and applied (x ${start.x.toFixed(0)} -> ${bob.x.toFixed(0)})`);

  // Alice leaves; with 1 life each the match should end when only one remains.
  a.ws.close();
  const lob = await b.wait('lobby', (m) => m.players.every((p) => p.id !== joined.you));
  assert.equal(lob.host, bj.you, 'host passes to Bob');
  console.log('  ok  host passed to remaining player after leaving');
  b.ws.close();
  srv.kill();
  console.log('\nnet tests passed');
}

main().catch((e) => {
  console.error(e);
  srv.kill();
  process.exit(1);
});
