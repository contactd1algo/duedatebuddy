/**
 * Long-running scheduler for hosts without a cron service. Runs the same work
 * as /api/cron/tick once a minute.
 *   npm run worker
 */
import { now } from "../src/lib/clock";
import { syncDue } from "../src/lib/intake/sync";
import { tick } from "../src/lib/engine";

async function loop() {
  const at = await now();
  try {
    await syncDue(at);
    const r = await tick(at);
    if (r.sent) console.log(`[${at.toISOString()}] sent ${r.sent}, checked ${r.checked}`);
  } catch (err) {
    console.error("[worker] tick failed", err);
  }
  setTimeout(loop, 60_000 - (Date.now() % 60_000));
}

void loop();
