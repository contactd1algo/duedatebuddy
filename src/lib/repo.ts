import { getDb } from "./db";
import type { BlockState, BlockStatus } from "./escalation";

/** Typed data access. Postgres column names are snake_case; app objects are camelCase. */

export interface Family {
  id: number;
  parentName: string;
  parentPhone: string;
  parentEmail: string | null;
  timezone: string;
  quietStart: string;
  quietEnd: string;
  /** Weekday school hours are quiet until this local time. */
  schoolEnd: string;
  kickoffTime: string;
  digestTime: string;
  parentConsentAt: Date | null;
  /** When the parent proved they own parentPhone with a one-time code. */
  phoneVerifiedAt: Date | null;
}

export interface Student {
  id: number;
  familyId: number;
  name: string;
  phone: string;
  birthYear: number | null;
  studentAgreedAt: Date | null;
  /** Set when the student replies YES to the welcome text. No coaching texts before that. */
  smsOptInAt: Date | null;
  smsOptedOutAt: Date | null;
  /** When the YES/STOP welcome text was last sent. */
  optInRequestedAt: Date | null;
  /** Daily homework check-in ("what homework did you get today?"). */
  checkinEnabled: boolean;
  checkinAskedAt: Date | null;
  checkinAnsweredAt: Date | null;
  /** How the last check-in was answered: added (homework came in) or none. */
  checkinAnswer: string | null;
  checkinReminders: number;
  coachStyle: string;
  intensity: number;
  pausedUntil: Date | null;
  /** Code in the student's forwarding email address. */
  intakeCode: string;
  lastKickoffOn: string | null;
  lastDigestOn: string | null;
}

export interface Assignment {
  id: number;
  studentId: number;
  source: string;
  externalId: string | null;
  course: string | null;
  title: string;
  description: string | null;
  link: string | null;
  dueAt: Date;
  estMinutes: number;
  /**
   * open: still to do. awaiting_proof: student says it's done, not verified yet.
   * done: verified (see verifiedBy).
   */
  status: "open" | "awaiting_proof" | "done" | "dropped";
  completedAt: Date | null;
  proof: string | null;
  proofRequestedAt: Date | null;
  proofReminders: number;
  /** How completion was verified: lms (turned in on Classroom/Canvas), photo, link, photo_unchecked. */
  verifiedBy: string | null;
}

export interface Block extends BlockState {
  id: number;
  assignmentId: number;
  studentId: number;
  lastReplyAt: Date | null;
}

export interface Message {
  id: number;
  studentId: number;
  direction: "in" | "out";
  audience: "student" | "parent";
  channel: string;
  body: string;
  reason: string | null;
  rung: number | null;
  blockId: number | null;
  createdAt: Date;
}

type Row = Record<string, unknown>;
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
function map<T>(row: Row): T {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) out[camel(k)] = v;
  return out as T;
}

async function q<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const db = await getDb();
  return (await db.query<Row>(sql, params)).map((r) => map<T>(r));
}

// ---- families & students ------------------------------------------------

export async function createFamily(
  f: Omit<Family, "id" | "parentConsentAt" | "phoneVerifiedAt" | "schoolEnd"> & {
    parentConsentAt?: Date;
    phoneVerifiedAt?: Date;
    schoolEnd?: string;
  },
) {
  const [row] = await q<Family>(
    `INSERT INTO families (parent_name, parent_phone, parent_email, timezone, quiet_start, quiet_end, kickoff_time, digest_time, parent_consent_at, school_end, phone_verified_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [f.parentName, f.parentPhone, f.parentEmail, f.timezone, f.quietStart, f.quietEnd, f.kickoffTime, f.digestTime, f.parentConsentAt ?? null, f.schoolEnd ?? "15:00", f.phoneVerifiedAt ?? null],
  );
  return row;
}

export async function createStudent(s: {
  familyId: number;
  name: string;
  phone: string;
  birthYear?: number | null;
  studentAgreedAt?: Date | null;
  smsOptInAt?: Date | null;
  coachStyle?: string;
}) {
  const [row] = await q<Student>(
    `INSERT INTO students (family_id, name, phone, birth_year, student_agreed_at, sms_opt_in_at, coach_style)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [s.familyId, s.name, s.phone, s.birthYear ?? null, s.studentAgreedAt ?? null, s.smsOptInAt ?? null, s.coachStyle ?? "friendly"],
  );
  return row;
}

export const getFamily = async (id: number) => (await q<Family>("SELECT * FROM families WHERE id = $1", [id]))[0];

/** The family a parent logs in to: the newest one registered to their verified number. */
export const familyByParentPhone = async (phone: string) =>
  (await q<Family>("SELECT * FROM families WHERE parent_phone = $1 ORDER BY phone_verified_at DESC NULLS LAST, id DESC LIMIT 1", [phone]))[0];
export const studentByPhone = async (phone: string) =>
  (await q<Student>("SELECT * FROM students WHERE phone = $1", [phone]))[0];
export const getStudent = async (id: number) => (await q<Student>("SELECT * FROM students WHERE id = $1", [id]))[0];
export const listStudents = () => q<Student>("SELECT * FROM students ORDER BY id");
export const listFamilies = () => q<Family>("SELECT * FROM families ORDER BY id");
export const studentsInFamily = (familyId: number) =>
  q<Student>("SELECT * FROM students WHERE family_id = $1 ORDER BY id", [familyId]);

export async function findByPhone(phone: string): Promise<{ student?: Student; family?: Family }> {
  const [student] = await q<Student>("SELECT * FROM students WHERE phone = $1", [phone]);
  if (student) return { student };
  const [family] = await q<Family>("SELECT * FROM families WHERE parent_phone = $1", [phone]);
  return { family };
}

const STUDENT_COLS = new Set([
  "name", "phone", "coachStyle", "intensity", "pausedUntil",
  "lastKickoffOn", "lastDigestOn", "smsOptInAt", "smsOptedOutAt", "studentAgreedAt", "optInRequestedAt",
  "checkinEnabled", "checkinAskedAt", "checkinAnsweredAt", "checkinAnswer", "checkinReminders",
]);
const FAMILY_COLS = new Set(["timezone", "quietStart", "quietEnd", "schoolEnd", "kickoffTime", "digestTime", "parentEmail", "parentConsentAt", "phoneVerifiedAt"]);

function setClause(patch: Row, allowed: Set<string>) {
  const keys = Object.keys(patch).filter((k) => allowed.has(k));
  return { sql: keys.map((k, i) => `${snake(k)} = $${i + 2}`).join(", "), values: keys.map((k) => patch[k]) };
}

export async function updateStudent(id: number, patch: Partial<Student>) {
  const { sql, values } = setClause(patch as Row, STUDENT_COLS);
  if (sql) await q(`UPDATE students SET ${sql} WHERE id = $1`, [id, ...values]);
}

export async function updateFamily(id: number, patch: Partial<Family>) {
  const { sql, values } = setClause(patch as Row, FAMILY_COLS);
  if (sql) await q(`UPDATE families SET ${sql} WHERE id = $1`, [id, ...values]);
}

// ---- assignments ---------------------------------------------------------

export async function upsertAssignment(a: {
  studentId: number;
  source: string;
  externalId?: string | null;
  course?: string | null;
  title: string;
  description?: string | null;
  link?: string | null;
  dueAt: Date;
  estMinutes?: number;
}): Promise<{ assignment: Assignment; created: boolean }> {
  const externalId = a.externalId ?? `${a.source}-${a.title}-${a.dueAt.toISOString()}`;
  const existing = await q<Assignment>(
    "SELECT * FROM assignments WHERE student_id = $1 AND source = $2 AND external_id = $3",
    [a.studentId, a.source, externalId],
  );
  if (existing[0]) {
    const [row] = await q<Assignment>(
      `UPDATE assignments SET title = $2, course = $3, description = $4, link = $5, due_at = $6 WHERE id = $1 RETURNING *`,
      [existing[0].id, a.title, a.course ?? null, a.description ?? null, a.link ?? null, a.dueAt],
    );
    return { assignment: row, created: false };
  }
  const [row] = await q<Assignment>(
    `INSERT INTO assignments (student_id, source, external_id, course, title, description, link, due_at, est_minutes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [a.studentId, a.source, externalId, a.course ?? null, a.title, a.description ?? null, a.link ?? null, a.dueAt, a.estMinutes ?? 45],
  );
  return { assignment: row, created: true };
}

export const getAssignment = async (id: number) =>
  (await q<Assignment>("SELECT * FROM assignments WHERE id = $1", [id]))[0];

export const openAssignments = (studentId: number) =>
  q<Assignment>("SELECT * FROM assignments WHERE student_id = $1 AND status = 'open' ORDER BY due_at", [studentId]);

export const allAssignments = (studentId: number) =>
  q<Assignment>("SELECT * FROM assignments WHERE student_id = $1 ORDER BY due_at DESC LIMIT 100", [studentId]);

export type VerifiedBy = "lms" | "photo" | "link" | "photo_unchecked";

export async function completeAssignment(id: number, at: Date, proof: string | null, verifiedBy: VerifiedBy) {
  await q(
    "UPDATE assignments SET status = 'done', completed_at = $2, proof = COALESCE($3, proof), verified_by = $4 WHERE id = $1",
    [id, at, proof, verifiedBy],
  );
  await q("UPDATE work_blocks SET status = 'done', next_check_at = NULL WHERE assignment_id = $1 AND status NOT IN ('done','missed')", [id]);
}

// ---- work blocks ----------------------------------------------------------

/** Student says it's done: stop scheduling work, start asking for proof. */
export async function requestProof(id: number, at: Date) {
  await q(
    "UPDATE assignments SET status = 'awaiting_proof', proof_requested_at = COALESCE(proof_requested_at, $2) WHERE id = $1 AND status = 'open'",
    [id, at],
  );
  // Blocks already under way count as worked; future ones are no longer needed.
  await q("DELETE FROM work_blocks WHERE assignment_id = $1 AND status = 'scheduled' AND start_at > $2", [id, at]);
  await q("UPDATE work_blocks SET status = 'done', next_check_at = NULL WHERE assignment_id = $1 AND status NOT IN ('done','missed')", [id]);
}

/** "Not done yet": back on the plan, with at least 30 more minutes of work. */
export async function reopenAssignment(id: number) {
  await q(
    `UPDATE assignments SET status = 'open', proof_requested_at = NULL, proof_reminders = 0,
       est_minutes = GREATEST(est_minutes, (SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (end_at - start_at)) / 60), 0)::int
         FROM work_blocks WHERE assignment_id = $1 AND status = 'done')) + 30
     WHERE id = $1 AND status = 'awaiting_proof'`,
    [id],
  );
}

export const awaitingProof = (studentId: number) =>
  q<Assignment>("SELECT * FROM assignments WHERE student_id = $1 AND status = 'awaiting_proof' ORDER BY proof_requested_at DESC", [studentId]);

export const allAwaitingProof = () =>
  q<Assignment>("SELECT * FROM assignments WHERE status = 'awaiting_proof' ORDER BY proof_requested_at");

export async function bumpProofReminder(id: number) {
  await q("UPDATE assignments SET proof_reminders = proof_reminders + 1 WHERE id = $1", [id]);
}

export async function insertBlock(b: { assignmentId: number; studentId: number; startAt: Date; endAt: Date }) {
  const [row] = await q<Block>(
    `INSERT INTO work_blocks (assignment_id, student_id, start_at, end_at, next_check_at) VALUES ($1,$2,$3,$4,$3) RETURNING *`,
    [b.assignmentId, b.studentId, b.startAt, b.endAt],
  );
  return row;
}

export const blocksDue = (now: Date) =>
  q<Block>(
    `SELECT * FROM work_blocks WHERE status NOT IN ('done','missed') AND next_check_at IS NOT NULL AND next_check_at <= $1 ORDER BY next_check_at`,
    [now],
  );

export const futureBlocks = (studentId: number, from: Date) =>
  q<Block>(
    `SELECT * FROM work_blocks WHERE student_id = $1 AND status = 'scheduled' AND start_at >= $2 ORDER BY start_at`,
    [studentId, from],
  );

export const blocksForStudent = (studentId: number, from: Date) =>
  q<Block>(`SELECT * FROM work_blocks WHERE student_id = $1 AND end_at >= $2 ORDER BY start_at LIMIT 50`, [studentId, from]);

/** The block a student reply most likely refers to: the one we've been nudging. */
export async function currentBlock(studentId: number, now: Date): Promise<Block | undefined> {
  const rows = await q<Block>(
    `SELECT * FROM work_blocks WHERE student_id = $1 AND status IN ('pending','active','scheduled') AND start_at <= $2::timestamptz + interval '30 minutes'
     ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, start_at LIMIT 1`,
    [studentId, now],
  );
  return rows[0];
}

/** True when another of the student's blocks is mid-ladder or in progress. */
export async function hasLiveBlock(studentId: number, exceptId: number): Promise<boolean> {
  const rows = await q<{ id: number }>(
    `SELECT id FROM work_blocks WHERE student_id = $1 AND id <> $2 AND status IN ('pending','active') LIMIT 1`,
    [studentId, exceptId],
  );
  return rows.length > 0;
}

export const workedMinutes = async (assignmentId: number) =>
  Number(
    (
      await q<{ m: string }>(
        `SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (end_at - start_at)) / 60), 0) AS m FROM work_blocks WHERE assignment_id = $1 AND status = 'done'`,
        [assignmentId],
      )
    )[0]?.m ?? 0,
  );

export async function deleteFutureScheduledBlocks(studentId: number, from: Date) {
  await q(`DELETE FROM work_blocks WHERE student_id = $1 AND status = 'scheduled' AND rung = 0 AND snoozes = 0 AND start_at >= $2`, [studentId, from]);
}

export async function updateBlock(id: number, patch: Partial<Block>) {
  const allowed = new Set(["status", "startAt", "endAt", "rung", "nudgesAtRung", "snoozes", "nextCheckAt", "called", "parentAlerted", "lastReplyAt"]);
  const { sql, values } = setClause(patch as Row, allowed);
  if (sql) await q(`UPDATE work_blocks SET ${sql} WHERE id = $1`, [id, ...values]);
}

export const missedBlocksSince = async (studentId: number, since: Date) =>
  Number((await q<{ n: string }>(`SELECT count(*) AS n FROM work_blocks WHERE student_id = $1 AND status = 'missed' AND start_at >= $2`, [studentId, since]))[0].n);

// ---- messages --------------------------------------------------------------

export async function logMessage(m: Omit<Message, "id" | "createdAt"> & { createdAt?: Date }) {
  const [row] = await q<Message>(
    `INSERT INTO messages (student_id, direction, audience, channel, body, reason, rung, block_id, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9, now())) RETURNING *`,
    [m.studentId, m.direction, m.audience, m.channel, m.body, m.reason, m.rung, m.blockId, m.createdAt ?? null],
  );
  return row;
}

export const messagesFor = (studentId: number, limit = 200) =>
  q<Message>(`SELECT * FROM (SELECT * FROM messages WHERE student_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2) t ORDER BY created_at, id`, [studentId, limit]);

export async function outboundCount(studentId: number, since: Date): Promise<number> {
  const [row] = await q<{ n: string }>(
    `SELECT count(*) AS n FROM messages WHERE student_id = $1 AND direction = 'out' AND audience = 'student' AND created_at >= $2`,
    [studentId, since],
  );
  return Number(row.n);
}

export async function logRisk(studentId: number, messageId: number | null, level: string, source: string) {
  await q(`INSERT INTO risk_events (student_id, message_id, level, source) VALUES ($1,$2,$3,$4)`, [studentId, messageId, level, source]);
}

export const openRiskEvents = () =>
  q<{ id: number; studentId: number; level: string; source: string; createdAt: Date }>(
    `SELECT * FROM risk_events WHERE reviewed_at IS NULL ORDER BY created_at DESC`,
  );

// ---- intake sources ---------------------------------------------------------

export type SourceKind = "google_classroom" | "canvas" | "ical";

export interface Source {
  id: number;
  studentId: number;
  kind: SourceKind;
  label: string;
  config: string; // JSON; holds credentials, so never send it to the browser
  lastSyncedAt: Date | null;
  lastError: string | null;
}

export async function addSource(studentId: number, kind: SourceKind, label: string, config: object) {
  const [row] = await q<Source>(
    `INSERT INTO sources (student_id, kind, label, config) VALUES ($1,$2,$3,$4) RETURNING *`,
    [studentId, kind, label, JSON.stringify(config)],
  );
  return row;
}

export const sourcesFor = (studentId: number) =>
  q<Source>("SELECT * FROM sources WHERE student_id = $1 ORDER BY id", [studentId]);
export const allSources = () => q<Source>("SELECT * FROM sources ORDER BY id");

export async function markSourceSynced(id: number, at: Date, error: string | null) {
  await q("UPDATE sources SET last_synced_at = $2, last_error = $3 WHERE id = $1", [id, at, error]);
}

export async function removeSource(id: number, studentId: number) {
  await q("DELETE FROM sources WHERE id = $1 AND student_id = $2", [id, studentId]);
}

export const findByIntakeCode = async (code: string) =>
  (await q<Student>("SELECT * FROM students WHERE intake_code = $1", [code.toLowerCase()]))[0];

export type { BlockStatus };
