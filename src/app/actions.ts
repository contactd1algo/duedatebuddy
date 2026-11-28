"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { now } from "@/lib/clock";
import { replan } from "@/lib/engine";
import * as repo from "@/lib/repo";
import { extractFromText } from "@/lib/intake/extract";
import { assertPublicFeedUrl } from "@/lib/intake/safe-url";
import { ingest, syncSource } from "@/lib/intake/sync";
import { localParts, zonedTime } from "@/lib/time";

const E164 = /^\+[1-9]\d{7,14}$/;

function str(form: FormData, key: string) {
  return String(form.get(key) ?? "").trim();
}

export async function signUp(form: FormData) {
  const parentPhone = str(form, "parentPhone");
  const studentPhone = str(form, "studentPhone");
  const birthYear = Number(str(form, "birthYear")) || null;
  const at = await now();

  const errors: string[] = [];
  if (!E164.test(parentPhone) || !E164.test(studentPhone)) errors.push("Phone numbers must be in +15551234567 format.");
  if (form.get("parentConsent") !== "on") errors.push("Parent consent is required.");
  if (form.get("smsConsent") !== "on") errors.push("SMS consent for the student's number is required.");
  if (form.get("studentAgrees") !== "on") errors.push("Your student needs to agree too.");
  // COPPA: under-13 users need verified parental consent, which the MVP doesn't do.
  if (birthYear && at.getUTCFullYear() - birthYear < 13) errors.push("DueDateBuddy is for students 13 and older.");
  if (errors.length) redirect(`/signup?error=${encodeURIComponent(errors.join(" "))}`);

  const family = await repo.createFamily({
    parentName: str(form, "parentName"),
    parentPhone,
    parentEmail: str(form, "parentEmail") || null,
    timezone: str(form, "timezone") || "America/Los_Angeles",
    quietStart: str(form, "quietStart") || "21:30",
    quietEnd: str(form, "quietEnd") || "07:00",
    schoolEnd: str(form, "schoolEnd") || "15:00",
    kickoffTime: str(form, "kickoffTime") || "15:30",
    digestTime: "20:00",
    parentConsentAt: at,
  });
  await repo.createStudent({
    familyId: family.id,
    name: str(form, "studentName"),
    phone: studentPhone,
    birthYear,
    studentAgreedAt: at,
    smsOptInAt: at,
    coachStyle: str(form, "coachStyle") || "friendly",
  });
  redirect(`/family/${family.id}?t=${family.accessToken}&welcome=1`);
}

/** Every dashboard action re-checks the family's access token. */
async function authorize(form: FormData) {
  const f = await repo.getFamilyWithToken(Number(form.get("familyId")), str(form, "t"));
  if (!f) throw new Error("Not authorized");
  return f;
}

async function studentInFamily(f: repo.Family, form: FormData) {
  const s = await repo.getStudent(Number(form.get("studentId")));
  if (!s || s.familyId !== f.id) throw new Error("Not authorized");
  return s;
}

export async function addAssignment(form: FormData) {
  const f = await authorize(form);
  const s = await studentInFamily(f, form);
  const studentId = s.id;
  const dueAt = zonedTime(str(form, "dueDate"), str(form, "dueTime") || "08:00", f.timezone);
  await repo.upsertAssignment({
    studentId,
    source: "manual",
    title: str(form, "title"),
    course: str(form, "course") || null,
    dueAt,
    estMinutes: Number(str(form, "estMinutes")) || 45,
  });
  await replan(studentId, await now());
  revalidatePath(`/family/${f.id}`);
}

export async function updateSettings(form: FormData) {
  const f = await authorize(form);
  const familyId = f.id;
  await repo.updateFamily(familyId, {
    quietStart: str(form, "quietStart"),
    quietEnd: str(form, "quietEnd"),
    schoolEnd: str(form, "schoolEnd"),
    kickoffTime: str(form, "kickoffTime"),
    digestTime: str(form, "digestTime"),
  });
  for (const s of await repo.studentsInFamily(familyId)) {
    const intensity = form.get(`intensity_${s.id}`);
    if (intensity !== null) await repo.updateStudent(s.id, { intensity: Number(intensity) });
    await replan(s.id, await now());
  }
  revalidatePath(`/family/${familyId}`);
}

export async function resumeStudent(form: FormData) {
  const f = await authorize(form);
  const s = await studentInFamily(f, form);
  await repo.updateStudent(s.id, { pausedUntil: null });
  revalidatePath(`/family/${s.familyId}`);
}

// ---- homework sources -----------------------------------------------------

export async function addCanvasSource(form: FormData) {
  const f = await authorize(form);
  const s = await studentInFamily(f, form);
  const baseUrl = assertPublicFeedUrl(str(form, "baseUrl"));
  const src = await repo.addSource(s.id, "canvas", `Canvas (${new URL(baseUrl).hostname})`, {
    baseUrl: new URL(baseUrl).origin,
    token: str(form, "token"),
  });
  await syncSource(src, await now());
  revalidatePath(`/family/${f.id}`);
}

export async function addFeedSource(form: FormData) {
  const f = await authorize(form);
  const s = await studentInFamily(f, form);
  const url = assertPublicFeedUrl(str(form, "url"));
  const label = str(form, "label") || `Calendar feed (${new URL(url).hostname})`;
  const src = await repo.addSource(s.id, "ical", label, { url, timezone: f.timezone });
  await syncSource(src, await now());
  revalidatePath(`/family/${f.id}`);
}

export async function syncSourceNow(form: FormData) {
  const f = await authorize(form);
  const s = await studentInFamily(f, form);
  const src = (await repo.sourcesFor(s.id)).find((x) => x.id === Number(form.get("sourceId")));
  if (src) await syncSource(src, await now());
  revalidatePath(`/family/${f.id}`);
}

export async function removeSourceAction(form: FormData) {
  const f = await authorize(form);
  const s = await studentInFamily(f, form);
  await repo.removeSource(Number(form.get("sourceId")), s.id);
  revalidatePath(`/family/${f.id}`);
}

/** Paste anything: a teacher email, a syllabus, a list from a school portal. */
export async function pasteAssignments(form: FormData) {
  const f = await authorize(form);
  const s = await studentInFamily(f, form);
  const at = await now();
  const items = await extractFromText(str(form, "text"), {
    today: localParts(at, f.timezone).date,
    timezone: f.timezone,
    source: "paste",
  });
  await ingest(s.id, "paste", items, at);
  revalidatePath(`/family/${f.id}`);
}
