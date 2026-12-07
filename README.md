# Arena Fighter (working title)

A browser-based, side-view 2D multiplayer arena fighter for 2–8 players. Friends join
with a room code or link, grab swords off the floor, and knock each other through the
blast zones. Last player standing wins.

This is the **first playable prototype**: placeholder Cyber-Neon art, one arena, four
archetypes, and the Sword.

> **All rights reserved.** You're welcome to look at the code, but you may not use, copy,
> modify, host, or monetise this game or any part of it without written permission from
> Ethan ([ethan35487](https://github.com/ethan35487)). See [LICENSE](LICENSE).

## Play online, with nothing installed (recommended)

This puts the game on a free [Render](https://render.com) server with a permanent
`https://arena-fighter-xxxx.onrender.com` link. You only need a web browser, and you never
have to open github.com. Your friends just open the link.

1. Open this link: **https://render.com/deploy?repo=https://github.com/ethan35487/Arena-fighter**
2. Sign up with your **email** (not "GitHub"), confirm the email, and come back to the link.
3. Check that the region says **Frankfurt** and the plan says **Free**, then click
   **Deploy Blueprint** (or **Apply**).
4. Wait about 3 to 5 minutes for the first build. Open the **arena-fighter** service and
   click the `.onrender.com` link at the top. That is the game.
5. Type your name, pick an archetype, and click **Create room**. Send the lobby link to friends.

**Good to know**
- Free servers sleep after 15 minutes with nobody playing. The first visit after that takes
  about a minute to wake up, then it's normal.
- Because the repo isn't linked to a GitHub account on Render, new versions don't go live by
  themselves. After an update, open the service and click **Manual Deploy → Deploy latest commit**.
- If Render asks to verify a payment card, the free plan still costs nothing.

## Other ways to host

### GitHub Codespaces (needs github.com)

This runs the game on GitHub's computers. It only works where github.com isn't blocked. You only need
a web browser and your GitHub account. Your friends don't need anything, not even a GitHub account.

1. Sign in to GitHub, then click this button:

   [![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/ethan35487/Arena-fighter)

2. Click **Create codespace**. A code editor opens in your browser. Leave it alone for
   about 2 minutes while it sets itself up (the first time takes the longest).
3. The game opens in a new tab by itself. If it doesn't, look at the bottom of the editor
   for the line `Game link (send this to friends): https://...` and click it.
   (Or open the **PORTS** tab and click the globe icon next to port 3000.)
4. Type your name, pick an archetype, and click **Create room**.
5. The lobby shows a link with your room code in it. Send that link to your friends.
   They open it, type a name, and click **Join**.
6. When everyone is in, click **Start match**. Short on players? Click **Add practice bot**.

Good to know:
- Keep the editor tab open while you play. When nobody is connected it goes to sleep
  after about 30 minutes, which saves your free hours.
- To play again another day, go to [github.com/codespaces](https://github.com/codespaces)
  and open the same codespace. You get a new game link each time it starts.
- Free GitHub accounts get 120 "core hours" a month, which is about 60 hours of play on
  the default machine. No payment card is needed. When the free hours run out it simply stops until next month.
- If friends see a GitHub sign-in page instead of the game: in the editor, open the
  **PORTS** tab, right-click port 3000, and choose **Port Visibility → Public**.


### On a computer that can install software
If someone has a PC where they can install [Node.js](https://nodejs.org) (18 or newer),
it can host for everyone on the same network:

1. Download this repo (green **Code** button → **Download ZIP**) and unzip it.
2. Open a terminal in that folder and run `npm install` once, then `npm start` each time.
3. The terminal prints addresses like `http://192.168.1.23:3000`. Open `http://localhost:3000`
   yourself and create a room. Friends on the same Wi-Fi open the link shown in the lobby.

If friends can't connect: let Node.js through the firewall when Windows asks (tick
**Private** and **Public**). College Wi-Fi often blocks devices from reaching each other.
If so, keep `npm start` running and run `npm run tunnel` in a second terminal. It prints a
public `https://...trycloudflare.com` link that works from anywhere.

## Controls (keyboard, all rebindable)

| Action | Key |
|---|---|
| Move | A / D (or arrows) |
| Jump / double jump | W or Space |
| Crouch / fast-fall / drop through platform | S |
| Light / Heavy / Special | J / K / L |
| Shield (hold) / parry (tap) | I |
| Dash / dodge | Shift or O |
| Pick up weapon | U |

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

Swords spawn on platforms (one per two players). Press U to pick up. You drop it when you die.
(Throwing is switched off for now: set `FEATURES.throwing` in `src/shared/config.ts` to bring it back.)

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
