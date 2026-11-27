import type { IntakeItem, SyncAdapter } from "./types";
import { estimateMinutes } from "./types";

/**
 * Google Classroom (read-only). Uses the REST API directly to avoid the large
 * googleapis dependency. Scopes are the minimum to see the student's own
 * coursework and whether it has been turned in.
 */

export const CLASSROOM_SCOPES = [
  "https://www.googleapis.com/auth/classroom.courses.readonly",
  "https://www.googleapis.com/auth/classroom.coursework.me.readonly",
];

const API = "https://classroom.googleapis.com/v1";

export function authUrl(studentId: number, familyToken: string): string {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: `${process.env.APP_URL}/api/google/callback`,
    response_type: "code",
    access_type: "offline",
    prompt: "consent",
    scope: CLASSROOM_SCOPES.join(" "),
    // State ties the callback to this family's dashboard session (CSRF guard).
    state: `${studentId}:${familyToken}`,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

async function tokenRequest(body: Record<string, string>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID ?? "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      ...body,
    }),
  });
  if (!res.ok) throw new Error(`Google token error ${res.status}`);
  return (await res.json()) as { access_token: string; refresh_token?: string };
}

export function exchangeCode(code: string) {
  return tokenRequest({ code, grant_type: "authorization_code", redirect_uri: `${process.env.APP_URL}/api/google/callback` });
}

async function get<T>(path: string, token: string): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Classroom ${path} -> ${res.status}`);
  return (await res.json()) as T;
}

interface Course { id: string; name: string }
interface CourseWork {
  id: string;
  title: string;
  description?: string;
  alternateLink?: string;
  dueDate?: { year: number; month: number; day: number };
  dueTime?: { hours?: number; minutes?: number };
}
interface Submission { courseWorkId: string; state: string }

/** Classroom due dates are UTC. A missing time means end of day (23:59 UTC). */
export function classroomDue(cw: Pick<CourseWork, "dueDate" | "dueTime">): Date | null {
  if (!cw.dueDate) return null;
  const { year, month, day } = cw.dueDate;
  const h = cw.dueTime?.hours ?? (cw.dueTime ? 0 : 23);
  const m = cw.dueTime?.minutes ?? (cw.dueTime ? 0 : 59);
  return new Date(Date.UTC(year, month - 1, day, h, m));
}

export const classroomAdapter: SyncAdapter<{ refreshToken: string }> = {
  kind: "google_classroom",
  async fetch({ refreshToken }) {
    const { access_token } = await tokenRequest({ refresh_token: refreshToken, grant_type: "refresh_token" });
    const items: IntakeItem[] = [];
    const { courses = [] } = await get<{ courses?: Course[] }>("/courses?studentId=me&courseStates=ACTIVE", access_token);
    for (const course of courses) {
      const { courseWork = [] } = await get<{ courseWork?: CourseWork[] }>(
        `/courses/${course.id}/courseWork?courseWorkStates=PUBLISHED&orderBy=dueDate%20desc&pageSize=30`,
        access_token,
      );
      const { studentSubmissions = [] } = await get<{ studentSubmissions?: Submission[] }>(
        `/courses/${course.id}/courseWork/-/studentSubmissions?userId=me&pageSize=100`,
        access_token,
      );
      const state = new Map(studentSubmissions.map((x) => [x.courseWorkId, x.state]));
      for (const cw of courseWork) {
        const dueAt = classroomDue(cw);
        if (!dueAt) continue;
        const st = state.get(cw.id);
        items.push({
          externalId: cw.id,
          title: cw.title,
          course: course.name,
          description: cw.description ?? null,
          link: cw.alternateLink ?? null,
          dueAt,
          estMinutes: estimateMinutes(cw.title),
          submitted: st === "TURNED_IN" || st === "RETURNED",
        });
      }
    }
    return items;
  },
};
