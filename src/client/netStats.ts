// Second line of the F3 overlay: finds lag that FPS and ping don't show.
//   srv  server tick cost / longest pause in the server loop, ms (a free host being throttled shows big pauses)
//   snap worst gap between snapshots this second, ms (should be ~33; big gaps = stutter)
//   fix  snaps of your own fighter per second, with the average size (rubber-banding)
//   in   input delay: inputs waiting on the server x 16.7 ms + half the ping
export class NetStats {
  private lastSnap = -1;
  private gapMax = 0;
  private fixes: number[] = [];
  private sv: number[] | null = null;
  private shownGap = 0;
  private winT = 0;

  /** A snapshot arrived at `now` (ms); sv is the server's health block when it sent one. */
  snap(now: number, sv?: number[]) {
    if (this.lastSnap >= 0) this.gapMax = Math.max(this.gapMax, now - this.lastSnap);
    this.lastSnap = now;
    if (sv) this.sv = sv;
    if (now - this.winT >= 1000) { this.shownGap = this.gapMax; this.gapMax = 0; this.winT = now; }
  }

  /** Our own fighter was moved by a snapshot (px). Tiny float noise and respawns are ignored. */
  correction(px: number, now = performance.now()) {
    if (px < 1 || px > 120) return;
    this.fixes.push(now, px);
  }

  /** The overlay line, or '' before the first server health block. */
  line(pingMs: number, now = performance.now()): string {
    while (this.fixes.length && this.fixes[0] < now - 2000) this.fixes.splice(0, 2);
    const n = this.fixes.length / 2;
    let px = 0;
    for (let i = 1; i < this.fixes.length; i += 2) px += this.fixes[i];
    const fix = `fix ${(n / 2).toFixed(1)}/s${n ? ` ${Math.round(px / n)}px` : ''}`;
    if (!this.sv) return fix;
    const [tick, pause, queued] = this.sv;
    const inDelay = Math.round(queued * (1000 / 60) + Math.max(0, pingMs) / 2);
    return `srv ${tick.toFixed(1)}/${Math.round(pause)} ms · snap ${Math.round(this.shownGap)} ms · ${fix} · in ${inDelay} ms`;
  }
}
