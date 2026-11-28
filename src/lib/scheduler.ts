import { now } from "./clock";
import { syncDue } from "./intake/sync";
import { tick } from "./engine";

let started = false;
let running = false;

/** Runs sync + tick at the top of every minute. Overlapping runs are skipped. */
export function startScheduler() {
  if (started) return;
  started = true;
  const loop = async () => {
    if (!running) {
      running = true;
      const at = await now();
      try {
        await syncDue(at);
        const r = await tick(at);
        if (r.sent) console.log(`[scheduler ${at.toISOString()}] sent ${r.sent}, checked ${r.checked}`);
      } catch (err) {
        console.error("[scheduler] tick failed", err);
      } finally {
        running = false;
      }
    }
    setTimeout(loop, 60_000 - (Date.now() % 60_000));
  };
  setTimeout(loop, 5_000);
  console.log("[scheduler] started");
}
