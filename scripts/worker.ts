/**
 * Long-running scheduler for hosts that run it as a separate process (e.g. the
 * Render worker with Postgres). With the embedded database, use
 * RUN_SCHEDULER=1 on the web server instead.
 *   npm run worker
 */
import { startScheduler } from "../src/lib/scheduler";

startScheduler();
