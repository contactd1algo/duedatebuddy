import { markTurnedIn, replan } from "../engine";
import * as repo from "../repo";
import { canvasAdapter } from "./canvas";
import { classroomAdapter } from "./classroom";
import { icalAdapter } from "./ical";
import type { IntakeItem, SyncAdapter } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ADAPTERS: Record<repo.SourceKind, SyncAdapter<any>> = {
  google_classroom: classroomAdapter,
  canvas: canvasAdapter,
  ical: icalAdapter,
};

export interface IngestResult { created: number; updated: number; turnedIn: number }

/** The single path every intake source goes through. */
export async function ingest(studentId: number, source: string, items: IntakeItem[], now: Date): Promise<IngestResult> {
  const out: IngestResult = { created: 0, updated: 0, turnedIn: 0 };
  for (const it of items) {
    if (it.dueAt.getTime() < now.getTime() - 3 * 86400_000) continue;
    const { assignment, created } = await repo.upsertAssignment({
      studentId,
      source,
      externalId: it.externalId,
      course: it.course ?? null,
      title: it.title,
      description: it.description ?? null,
      link: it.link ?? null,
      dueAt: it.dueAt,
      estMinutes: it.estMinutes,
    });
    created ? out.created++ : out.updated++;
    if (it.submitted && assignment.status === "open") {
      await markTurnedIn(assignment.id, now);
      out.turnedIn++;
    }
  }
  if (out.created || out.updated) await replan(studentId, now);
  return out;
}

export async function syncSource(src: repo.Source, now: Date): Promise<IngestResult> {
  try {
    const items = await ADAPTERS[src.kind].fetch(JSON.parse(src.config), now);
    const res = await ingest(src.studentId, src.kind, items, now);
    await repo.markSourceSynced(src.id, now, null);
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[intake] ${src.kind} source ${src.id} failed: ${msg}`);
    await repo.markSourceSynced(src.id, now, msg.slice(0, 300));
    return { created: 0, updated: 0, turnedIn: 0 };
  }
}

const SYNC_EVERY_MS = 3 * 3600_000;

/** Poll every source whose last sync is older than 3 hours. */
export async function syncDue(now: Date) {
  for (const src of await repo.allSources()) {
    if (src.lastSyncedAt && now.getTime() - src.lastSyncedAt.getTime() < SYNC_EVERY_MS) continue;
    await syncSource(src, now);
  }
}
