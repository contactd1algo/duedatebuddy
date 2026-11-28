import { NextResponse } from "next/server";
import { now } from "@/lib/clock";
import { extractHomework } from "@/lib/intake/extract";
import { ingest } from "@/lib/intake/sync";
import * as repo from "@/lib/repo";

export const dynamic = "force-dynamic";

/**
 * Inbound email webhook. Each student has a forwarding address like
 * hw+<code>@<INTAKE_EMAIL_DOMAIN>. Forward teacher emails, class newsletters or
 * syllabi there and the coach extracts the assignments.
 *
 * Works with Postmark (JSON: To/Subject/TextBody) and SendGrid Inbound Parse
 * (form: to/subject/text). Point the provider at
 * /api/intake/email?secret=<INTAKE_EMAIL_SECRET>.
 */
export async function POST(req: Request) {
  const secret = process.env.INTAKE_EMAIL_SECRET;
  if (!secret || new URL(req.url).searchParams.get("secret") !== secret) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let to = "", subject = "", text = "";
  if ((req.headers.get("content-type") ?? "").includes("application/json")) {
    const j = (await req.json()) as Record<string, string>;
    to = j.To ?? j.to ?? "";
    subject = j.Subject ?? j.subject ?? "";
    text = j.TextBody ?? j.text ?? j.StrippedTextReply ?? "";
  } else {
    const form = await req.formData();
    to = String(form.get("to") ?? "");
    subject = String(form.get("subject") ?? "");
    text = String(form.get("text") ?? "");
  }

  const code = to.match(/hw\+([a-z0-9]+)@/i)?.[1];
  const student = code ? await repo.findByIntakeCode(code) : undefined;
  if (!student) return NextResponse.json({ ok: true, ignored: "unknown address" });

  const family = await repo.getFamily(student.familyId);
  const at = await now();
  const items = await extractHomework(`Subject: ${subject}\n\n${text}`, {
    now: at,
    timezone: family.timezone,
    source: "email",
    requireDue: true,
  });
  if (!items.length) {
    // Keep emails with no homework visible on the dashboard. This is also
    // where Gmail's "confirm forwarding" code shows up when a parent sets up
    // auto-forwarding of Classroom guardian summaries.
    await repo.logMessage({
      studentId: student.id, direction: "in", audience: "parent", channel: "email",
      body: `${subject}: ${text.replace(/\s+/g, " ").slice(0, 600)}`, reason: "email:no_homework",
      rung: null, blockId: null, createdAt: at,
    });
    return NextResponse.json({ ok: true, created: 0, updated: 0, turnedIn: 0 });
  }
  const res = await ingest(student.id, "email", items, at);
  return NextResponse.json({ ok: true, ...res });
}
