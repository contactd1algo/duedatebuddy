import { SCHEMA_SQL } from "./schema";

/**
 * Minimal database layer: raw SQL over either node-postgres (production) or
 * PGlite (embedded Postgres for local dev, the simulator and tests). Both speak
 * the same Postgres dialect and return `{ rows }`, so the rest of the app never
 * cares which one is underneath.
 */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}

let dbPromise: Promise<Db> | null = null;

export function getDb(): Promise<Db> {
  if (!dbPromise) dbPromise = openDb(process.env.DATABASE_URL);
  return dbPromise;
}

/** Test hook: swap in a fresh database (e.g. an in-memory PGlite). */
export function setDb(db: Db | null) {
  dbPromise = db ? Promise.resolve(db) : null;
}

export async function openDb(url?: string, opts: { memory?: boolean } = {}): Promise<Db> {
  let db: Db;
  if (url) {
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: url });
    db = {
      async query<T>(sql: string, params: unknown[] = []) {
        const res = await pool.query(sql, params);
        return res.rows as T[];
      },
      close: () => pool.end(),
    };
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    if (!opts.memory) (await import("node:fs")).mkdirSync("./.data", { recursive: true });
    const lite = opts.memory ? new PGlite() : new PGlite("./.data/pglite");
    db = {
      async query<T>(sql: string, params: unknown[] = []) {
        const res = await lite.query(sql, params);
        return res.rows as T[];
      },
      close: () => lite.close(),
    };
  }
  await migrate(db);
  return db;
}

async function migrate(db: Db) {
  for (const stmt of SCHEMA_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await db.query(stmt);
  }
}
