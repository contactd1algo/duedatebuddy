import { getDb } from "./db";

/**
 * The app's notion of "now". In SIM_MODE the simulator can fast-forward time;
 * the offset lives in the kv table so the web app and worker agree.
 */
export async function now(): Promise<Date> {
  if (process.env.SIM_MODE !== "1") return new Date();
  const db = await getDb();
  const rows = await db.query<{ value: string }>("SELECT value FROM kv WHERE key = 'sim_offset_ms'");
  const offset = rows[0] ? Number(rows[0].value) : 0;
  return new Date(Date.now() + offset);
}

export async function advanceSimClock(ms: number): Promise<void> {
  const db = await getDb();
  await db.query(
    `INSERT INTO kv (key, value) VALUES ('sim_offset_ms', $1)
     ON CONFLICT (key) DO UPDATE SET value = (kv.value::bigint + $1::bigint)::text`,
    [String(ms)],
  );
}

export async function resetSimClock(): Promise<void> {
  const db = await getDb();
  await db.query("DELETE FROM kv WHERE key = 'sim_offset_ms'");
}
