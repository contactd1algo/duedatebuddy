import { NextResponse } from "next/server";
import { now } from "@/lib/clock";
import { exchangeCode } from "@/lib/intake/classroom";
import { syncSource } from "@/lib/intake/sync";
import * as repo from "@/lib/repo";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const [sid, token] = (url.searchParams.get("state") ?? "").split(":");
  const student = await repo.getStudent(Number(sid));
  const family = student && (await repo.getFamilyWithToken(student.familyId, token));
  if (!code || !student || !family) return NextResponse.json({ error: "not authorized" }, { status: 403 });

  const tokens = await exchangeCode(code);
  if (tokens.refresh_token) {
    const src = await repo.addSource(student.id, "google_classroom", "Google Classroom", { refreshToken: tokens.refresh_token });
    await syncSource(src, await now());
  }
  return NextResponse.redirect(`${process.env.APP_URL}/family/${family.id}?t=${family.accessToken}&connected=1`);
}
