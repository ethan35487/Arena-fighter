# CLAUDE.md: Arena Fighter working rules

Browser 2D side-view platform fighter for 3–8 players (LAN, with an online fallback on Render).
Owner: Ethan (ethan35487). All rights reserved (see LICENSE). Read this before every task.

## Stack

- TypeScript (strict), Phaser 3 client built with Vite, Node + `ws` server run with `tsx`.
- No Phaser physics. All movement and collision is custom, frame-exact and deterministic.
- Keyboard only for v1: WASD move, J light, K heavy, L shield/parry, I special, Shift/O dash.
- Ethan's laptop can't install anything. Everything must run in the browser from a hosted build.

## Layout

```
src/shared/    deterministic 60 Hz sim, used by server (authority) and client (prediction)
  sim.ts         match flow, movement, attacks, hits, guard, parry, lives
  moves.ts       generic frame data (startup / active / recovery, damage, knockback)
  duelistTree.ts Duelist combo tree frame data (mirrors the rig clips)
  config.ts      match rules and tunables (host-changeable ones live here)
  stage.ts       arena geometry, blast zones
  protocol.ts    client/server message types; delta.ts snapshot diffs
  perks.ts, progression.ts, cosmetics.ts, training.ts   loadout, mastery, unlocks, drills
src/rig/       skeletal rig engine (core.ts), SVG and Phaser renderers, locomotion
src/fighters/  per-fighter rig definitions and clips (duelist.ts, duelistMovement.ts)
src/client/    Phaser scenes, rendering, camera, input, net, prediction, lobby UI
server/        HTTP + ws server, rooms (room.ts), bots (bot.ts)
test/          *.test.ts, run by test/run-all.mjs (new files are picked up automatically)
```

## Code style

- 2-space indent, single quotes, semicolons, `const` by default. Match the file you are in.
- Named exports only. `import type` for type-only imports.
- Shared code (`src/shared/`) must not import from `src/client/`, `server/`, Phaser or the DOM.
- A file starts with a short comment saying what it owns and any rule it must keep.
- Doc-comment fields with units (frames, px, px/s). Frames are 60 Hz ticks.
- No magic numbers in logic. Tunables go in a named constant or `config.ts`.
- Keep functions small. Split a file before it grows past ~800 lines (`sim.ts` is the exception
  we are working down, so don't make it bigger without reason).
- No dead code, commented-out blocks or stray `console.log`. Comments say why, not what.
- No new dependencies without asking Ethan first. Pin exact versions.

## Simulation and networking rules

- The sim is deterministic: next state = f(state, input masks). Never use `Math.random`,
  `Date.now`, `performance.now` or anything else time- or order-dependent in `src/shared/`.
  If you need randomness, seed it from state.
- The server is authoritative. It steps the sim at 60 Hz and sends snapshots at 30 Hz.
  Clients only send input masks and predict their own fighter (`src/client/predict.ts`).
- Never trust the client: sanitize every incoming config, loadout and perk list on the server
  (`sanitizeConfig`, `sanitizeLoadout`, `sanitizePerks`).
- State must stay cloneable plain data (no class instances, closures or Phaser objects).
- Visual-only effects (hit-stop shake, flashes, chromatic split) live in the client and never
  change sim state.

## Frame data

- Generic moves: `src/shared/moves.ts`. Duelist: `src/shared/duelistTree.ts`.
- The rig clips in `src/fighters/duelist.ts` and `duelistTree.ts` must agree.
  `test/duelistTree.test.ts` fails if they drift. Change both in the same PR.
- The rig is time-warped to the sim's frame data. Animation polish must never move hitbox
  frames.

## Design rules (Ethan's, non-negotiable)

- **Parryable:** every attack on every weapon must be reasonably parryable, with a readable tell.
  Fast weapons still get a visible windup.
- **No jiggle:** no wobble or purposeless motion. Idle is a held guard. Every attack has a clear
  anticipation, active and recovery phase, its own distinct path, and lights/heavies chain
  smoothly. Cloth uses critically damped springs. Camera kick is directional, never random.
- **Art:** Cyber-Neon / Hard-Light. Vector, geometric, modular full-body skeletal rigs with named
  bones (`<limb>_<f|b>_<segment>`), segmented armour and glowing seams. Never frame-by-frame
  sprites or bitmaps for fighters.
- **3-colour palette per fighter:** dark chassis, one neon trim, white/bright only for active
  hitboxes, blades and projectiles. Shades of chassis and trim are allowed. Backgrounds stay dark
  and low-contrast.
- **VFX:** shader or procedural (smears, hit-stop, chromatic aberration, glitch bursts).
- **Readability first:** in an 8-player scrum you must still read who is attacking whom.
- **Progression:** mastery unlocks options, not power. Sidegrades, perks that each have a cost,
  cosmetics. Cosmetics never change hitboxes or tells.
- **New mechanic needs a tutorial?** Say so to Ethan in the PR. Don't build one unasked.

## Before you open a PR

1. `npm run typecheck` passes.
2. `npm test` passes. Add or update a test for any sim, frame-data or protocol change.
   Write tests against the sim (`createMatch` / `step`), not the renderer.
3. Anything visible: run the game and check it in a browser.
   `PORT=3100 npx tsx server/index.ts`, then the Playwright script `browser-qa.cjs`
   (kept in the project files under `arena-fighter/qa/`) against `http://localhost:3100/`.
   Attach a screenshot for visual changes.
4. If a test was already failing on `main`, say so in the PR. Never skip or delete a test to go
   green.

## PR conventions

- One task per PR, small and reviewable. No drive-by refactors in feature PRs.
- Branch from the latest `main`. Rebase or merge `main` in before asking for review.
- Title in the imperative ("Add block cost"). Body: what changed, why, how it was tested,
  anything left open, and any new tunable with its default.
- Don't change frame data, tunables or rules beyond what the task asked for. Propose instead.

## After merge

- Render does not auto-deploy. Remind Ethan: open the service on Render and click
  **Manual Deploy → Deploy latest commit**.
