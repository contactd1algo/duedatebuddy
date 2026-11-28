/**
 * Optional in-process scheduler. With RUN_SCHEDULER=1 the web server itself
 * runs the coach's every-minute check, so a single process does everything.
 * Required with the embedded database (PGlite allows one process at a time);
 * used by the Droplet setup in deploy/droplet.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.RUN_SCHEDULER !== "1") return;
  const { startScheduler } = await import("./lib/scheduler");
  startScheduler();
}
