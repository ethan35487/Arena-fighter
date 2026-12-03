# Arena Fighter (working title)

A browser-based, side-view 2D multiplayer arena fighter for 2–8 players. Friends join
with a room code or link, grab swords off the floor, and knock each other through the
blast zones. Last player standing wins.

This is the **first playable prototype**: placeholder Cyber-Neon art, one arena, four
archetypes, and the Sword.

## Play on the college network (LAN)

You need [Node.js](https://nodejs.org) 18 or newer on the computer that hosts. Friends only need a browser.

1. On the host computer, open a terminal in this folder and run:
   ```
   npm install
   npm start
   ```
   (`npm install` is only needed the first time.)
2. The terminal prints addresses like `http://192.168.1.23:3000`. Open
   `http://localhost:3000` yourself, type your name, and click **Create room**.
3. The lobby shows a 4-letter room code and a link. Friends on the same network open
   that link (or the address and type the code), pick an archetype, and click **Join**.
4. When everyone is in, the host clicks **Start match**. Add practice bots if you are short of players.

**If friends can't connect:**
- When Windows asks whether to let Node.js through the firewall, tick **Private** *and*
  **Public** networks. If you missed the prompt: Windows Security → Firewall → Allow an
  app through firewall → Node.js. On a Mac: System Settings → Network → Firewall → Options.
- Everyone must be on the same Wi-Fi. Many college networks isolate devices from each
  other ("client isolation"). If pages time out even with the firewall open, use the online option below.
- Use a different port with `PORT=8080 npm start` (Windows PowerShell: `$env:PORT=8080; npm start`).

## Play online (public link)

### Quick tunnel (no account, free)
Keep `npm start` running, then in a **second** terminal:
```
npm run tunnel
```
After a few seconds it prints a link like `https://something-random.trycloudflare.com`.
Send that to your friends. It works from anywhere and changes every time you run it.
The game still runs on your computer, so keep it on and online.

### Free hosting (always-on link)
Put this repo on GitHub, then on [Render](https://render.com) choose **New → Blueprint**
and pick the repo; `render.yaml` sets everything up. Free instances go to sleep when unused
and take about a minute to wake on the first visit.

Latency matters more online than on the LAN. Pick a host close to the players.

## Controls (keyboard, all rebindable)

| Action | Key |
|---|---|
| Move | A / D (or arrows) |
| Jump / double jump | W or Space |
| Crouch / fast-fall / drop through platform | S |
| Light / Heavy / Special | J / K / L |
| Shield (hold) / parry (tap) | I |
| Dash / dodge | Shift or O |
| Pick up / throw weapon | U |

Press **H** in game, or click **Controls** in the menu, to see and rebind keys.

- **Direction + attack** picks the move: W+K up-heavy launcher, S+J in the air is a down-air.
- **W jumps after a 4-frame jump-squat.** Press W and an attack together for a grounded
  up-attack. You can turn "W jumps" off in Controls and jump with Space only.
- **Cancels:** when an attack hits, you can cancel it into a stronger tier: light → heavy → special.
- **Up + Special** is your recovery. Getting hit gives it back.
- **Parry:** tap shield up to 6 frames before a hit (10 for the Warden). The attacker is stunned.
- **Directional influence:** hold a direction when you get hit to bend your launch angle.
- **Dodge:** dashing has invincibility frames 2–8.
- Inputs are buffered for 5 frames. The page never scrolls on Space or arrows, and all keys release when the window loses focus.

## Rules

- 3 lives each (host can change). **A kill restores 1 life**, up to the cap; a kill at full lives is wasted for now.
- **Kill credit** goes to the last player who hit you within 5 seconds. Falling off with no
  recent hitter is a self-destruct: you lose a life and nobody scores.
- Respawn after 1.5 s on a top platform with 2 s of invincibility, which ends early if you attack.
- The **leader glows gold** (default: the single player with the most kills; ties mean nobody glows).
- **Sudden death** after 3 minutes (host can change): lives stop recharging and the blast zones close in.
- Last player standing wins. A solo room is practice mode and never ends.

## Archetypes and the Sword

Everyone has the same unarmed and Sword movesets. Each archetype adds a base trait and its own Sword twist.

| Archetype | Base trait | Sword twist |
|---|---|---|
| Duelist | Longer cancel windows; can chain light → light and cancel on block | **Blade Dance:** each hit in a combo makes your next attack faster (up to 3 frames) |
| Brawler | Heavy attacks have super armour against hits of 8 damage or less | **Greatsword Grip:** slower, fully armoured heavy swings that break shields |
| Skirmisher | Two air-dashes | **Dash-Slash:** your dash cuts through enemies |
| Warden | Larger parry window | **Counter-Edge:** a parry with the sword fires a guaranteed counter-slash |

Swords spawn on platforms (one per two players). Press U to pick up; press U again to
throw it (hold W to lob it upward). You drop it when you die.

## How it works

```
src/shared/   deterministic 60 Hz simulation used by both server and client
  sim.ts        movement, attacks, hits, shields, items, lives, match flow
  moves.ts      frame data (startup / active / recovery, damage, knockback)
  config.ts     match rules (all the open design questions live here)
  stage.ts      arena geometry and blast zones
server/       Node + ws: serves the client and runs rooms (authoritative)
src/client/   Phaser 3 renderer, keyboard, lobby UI, client-side prediction
test/         simulation tests and a networked end-to-end test
```

- The server runs the simulation at 60 Hz and sends snapshots 30 times a second.
- Each client sends one input mask per frame. It predicts by taking the latest snapshot
  and re-simulating its own unacknowledged inputs, so your own character responds instantly.
- No Phaser physics: all movement and collision is custom, frame-exact, and deterministic,
  which leaves the door open to rollback netcode later.
- The renderer draws every fighter as a procedural skeleton with a dark chassis, one neon
  trim colour, and white only for live hitboxes, so real rigs and shaders can drop in later.

## Development

```
npm run dev        # server with auto-restart + Vite dev server at http://localhost:5173
npm test           # simulation + networking tests
npm run typecheck
```
