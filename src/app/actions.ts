"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { now } from "@/lib/clock";
import { markHomeworkReported, replan, requestOptIn } from "@/lib/engine";
import * as repo from "@/lib/repo";
import { describeAdded, extractHomework, readImage, toItems } from "@/lib/intake/extract";
import type { IntakeItem } from "@/lib/intake/types";
import { assertPublicFeedUrl } from "@/lib/intake/safe-url";
import { ingest, syncSource } from "@/lib/intake/sync";
import { localParts, zonedTime } from "@/lib/time";
import { normalizePhone } from "@/lib/phone";
import {
  AuthError, challengeInfo, endAllSessions, startVerification, verifyCode, type SignupData,
} from "@/lib/auth";
import { clientIp, getChallenge, requireFamily, setChallenge, signIn, signOut } from "@/lib/session";

function str(form: FormData, key: string) {
  return String(form.get(key) ?? "").trim();
}

const back = (path: string, error: string) => redirect(`${path}?error=${encodeURIComponent(error)}`);

// ---- signup, login, logout ---------------------------------------------------

/**
 * Step 1 of signup: validate, then text the parent a code. Nothing is saved
 * as a family until the code proves the parent owns that number.
 */
export async function signUp(form: FormData) {
  const parentPhone = normalizePhone(str(form, "parentPhone"));
  const studentPhone = normalizePhone(str(form, "studentPhone"));
  const birthYear = Number(str(form, "birthYear")) || null;
  const at = await now();

  const errors: string[] = [];
  if (!parentPhone || !studentPhone) errors.push("Enter both mobile numbers, for example (555) 123-4567.");
  else if (parentPhone === studentPhone) errors.push("The parent and student need different phone numbers.");
  if (!str(form, "parentName") || !str(form, "studentName")) errors.push("Enter both names.");
  if (form.get("parentConsent") !== "on") errors.push("Parent consent is required.");
  if (form.get("smsConsent") !== "on") errors.push("Consent to texts is required.");
  if (form.get("studentAgrees") !== "on") errors.push("Your student needs to agree too.");
  // COPPA: under-13 users need verified parental consent, which the MVP doesn't do.
  if (birthYear && at.getUTCFullYear() - birthYear < 13) errors.push("DueDateBuddy is for students 13 and older.");
  if (!errors.length && (await repo.familyByParentPhone(parentPhone!))) {
    errors.push("That parent number already has an account. Log in instead.");
  }
  if (!errors.length && (await repo.studentByPhone(studentPhone!))) {
    errors.push("That student number is already signed up.");
  }
  if (errors.length) back("/signup", errors.join(" "));

  const data: SignupData = {
    parentName: str(form, "parentName"),
    parentPhone: parentPhone!,
    parentEmail: str(form, "parentEmail") || null,
    timezone: str(form, "timezone") || "America/Los_Angeles",
    quietStart: str(form, "quietStart") || "21:30",
    quietEnd: str(form, "quietEnd") || "07:00",
    schoolEnd: str(form, "schoolEnd") || "15:00",
    kickoffTime: str(form, "kickoffTime") || "15:30",
    studentName: str(form, "studentName"),
    studentPhone: studentPhone!,
    birthYear,
    coachStyle: str(form, "coachStyle") || "friendly",
  };
  let challenge: string;
  try {
    challenge = await startVerification({ phone: data.parentPhone, purpose: "signup", payload: data, ip: await clientIp() });
  } catch (e) {
    return back("/signup", e instanceof AuthError ? e.message : "Couldn't send the code. Try again.");
  }
  await setChallenge(challenge);
  redirect("/verify");
}

export async function requestLoginCode(form: FormData) {
  const phone = normalizePhone(str(form, "phone"));
  if (!phone) return back("/login", "Enter your mobile number, for example (555) 123-4567.");
  let challenge: string;
  try {
    challenge = await startVerification({ phone, purpose: "login", ip: await clientIp() });
  } catch (e) {
    return back("/login", e instanceof AuthError ? e.message : "Couldn't send the code. Try again.");
  }
  await setChallenge(challenge);
  redirect("/verify");
}

export async function resendCode() {
  const challenge = await getChallenge();
  const info = challenge && (await challengeInfo(challenge));
  if (!info) return back("/login", "That code has expired. Start again.");
  let next: string;
  try {
    next = await startVerification({ phone: info.phone, purpose: info.purpose, payload: info.payload, ip: await clientIp() });
  } catch (e) {
    return back("/verify", e instanceof AuthError ? e.message : "Couldn't send the code. Try again.");
  }
  await setChallenge(next);
  redirect("/verify?resent=1");
}

/** Step 2 of signup and login: check the code, then create the account and/or session. */
export async function verifyCodeAction(form: FormData) {
  const challenge = await getChallenge();
  if (!challenge) return back("/login", "That code has expired. Start again.");
  let result: Awaited<ReturnType<typeof verifyCode>>;
  try {
    result = await verifyCode(challenge, str(form, "code"));
  } catch (e) {
    return back("/verify", e instanceof AuthError ? e.message : "Something went wrong. Try again.");
  }

  if (result.purpose === "login") {
    const family = await repo.familyByParentPhone(result.phone);
    if (!family) return back("/login", "There's no account for that number. Sign up first.");
    if (!family.phoneVerifiedAt) await repo.updateFamily(family.id, { phoneVerifiedAt: new Date() });
    await signIn(family.id);
    redirect("/family");
  }

  const d = result.payload!;
  // Re-check: someone may have registered these numbers while the code was in flight.
  if ((await repo.familyByParentPhone(d.parentPhone)) || (await repo.studentByPhone(d.studentPhone))) {
    return back("/login", "Those numbers are already signed up. Log in instead.");
  }
  const at = await now();
  const family = await repo.createFamily({
    parentName: d.parentName,
    parentPhone: d.parentPhone,
    parentEmail: d.parentEmail,
    timezone: d.timezone,
    quietStart: d.quietStart,
    quietEnd: d.quietEnd,
    schoolEnd: d.schoolEnd,
    kickoffTime: d.kickoffTime,
    digestTime: "20:00",
    parentConsentAt: at,
    phoneVerifiedAt: new Date(),
  });
  const student = await repo.createStudent({
    familyId: family.id,
    name: d.studentName,
    phone: d.studentPhone,
    birthYear: d.birthYear,
    studentAgreedAt: at,
    smsOptInAt: null, // set when the student replies YES
    coachStyle: d.coachStyle,
  });
  await requestOptIn(student, family, at);
  await signIn(family.id);
  redirect("/family?welcome=1");
}

export async function logout() {
  await signOut();
  redirect("/login?out=1");
}

export async function logoutEverywhere() {
  const f = await requireFamily();
  await endAllSessions(f.id);
  await signOut();
  redirect("/login?out=1");
}

/** Every dashboard action runs as the signed-in parent's family. */
async function authorize(_form?: FormData) {
  return requireFamily();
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
  revalidatePath("/family");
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
    if (form.get(`checkinShown_${s.id}`)) await repo.updateStudent(s.id, { checkinEnabled: form.get(`checkin_${s.id}`) === "on" });
    await replan(s.id, await now());
  }
  revalidatePath("/family");
}

export async function resendOptIn(form: FormData) {
  const f = await authorize(form);
  const s = await studentInFamily(f, form);
  await requestOptIn(s, f, await now());
  revalidatePath("/family");
}

export async function resumeStudent(form: FormData) {
  const f = await authorize(form);
  const s = await studentInFamily(f, form);
  await repo.updateStudent(s.id, { pausedUntil: null });
  revalidatePath("/family");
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
  revalidatePath("/family");
}

export async function addFeedSource(form: FormData) {
  const f = await authorize(form);
  const s = await studentInFamily(f, form);
  const url = assertPublicFeedUrl(str(form, "url"));
  const label = str(form, "label") || `Calendar feed (${new URL(url).hostname})`;
  const src = await repo.addSource(s.id, "ical", label, { url, timezone: f.timezone });
  await syncSource(src, await now());
  revalidatePath("/family");
}

export async function syncSourceNow(form: FormData) {
  const f = await authorize(form);
  const s = await studentInFamily(f, form);
  const src = (await repo.sourcesFor(s.id)).find((x) => x.id === Number(form.get("sourceId")));
  if (src) await syncSource(src, await now());
  revalidatePath("/family");
}

export async function removeSourceAction(form: FormData) {
  const f = await authorize(form);
  const s = await studentInFamily(f, form);
  await repo.removeSource(Number(form.get("sourceId")), s.id);
  revalidatePath("/family");
}

/**
 * The dashboard's "Add homework" box: a typed or pasted list and/or a photo or
 * screenshot. Typed lists work without AI (quick parser); photos need Claude.
 */
export async function addHomework(form: FormData) {
  const f = await authorize(form);
  const s = await studentInFamily(f, form);
  const at = await now();
  const text = str(form, "text");
  const photo = str(form, "photo");
  if (!text && !photo) return back("/family", "Type the homework or add a photo first.");

  let items: IntakeItem[] = [];
  if (text) items = await extractHomework(text, { now: at, timezone: f.timezone, source: "parent_web" });
  if (photo) {
    const reading = await readImage(
      { data: photo, mediaType: "image/jpeg" },
      { today: localParts(at, f.timezone).date, timezone: f.timezone, caption: text },
    );
    if (reading?.kind === "assignment_list") items = [...items, ...toItems(reading.assignments, "parent_photo", f.timezone)];
  }
  if (!items.length) {
    return back("/family", "I couldn't find homework with due days in that. Try one per line, like \"math p.112 due tmrw\".");
  }
  await ingest(s.id, "parent_web", items, at);
  await markHomeworkReported(s.id, at);
  revalidatePath("/family");
  redirect(`/family?added=${encodeURIComponent(`Added for ${s.name}: ${describeAdded(items, f.timezone)}.`)}`);
}
