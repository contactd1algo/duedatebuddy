import { NextResponse } from "next/server";
import { consumeOAuthState } from "@/lib/auth";
import { now } from "@/lib/clock";
import { exchangeCode } from "@/lib/intake/classroom";
import { syncSource } from "@/lib/intake/sync";
import * as repo from "@/lib/repo";
import { currentFamily } from "@/lib/session";

/**
 * Google sends the parent back here. The one-time state must match a state we
 * issued in the last 15 minutes, and the browser must still be logged in to
 * the same family.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const family = await currentFamily();
  const issued = state ? await consumeOAuthState(state) : undefined;
  if (!code || !family || !issued || issued.familyId !== family.id) {
    return NextResponse.json({ error: "not authorized" }, { status: 403 });
  }
  const student = await repo.getStudent(issued.studentId);
  if (!student || student.familyId !== family.id) return NextResponse.json({ error: "not authorized" }, { status: 403 });

  const tokens = await exchangeCode(code);
  if (tokens.refresh_token) {
    const src = await repo.addSource(student.id, "google_classroom", "Google Classroom", { refreshToken: tokens.refresh_token });
    await syncSource(src, await now());
  }
  return NextResponse.redirect(`${process.env.APP_URL}/family?connected=1`);
}
