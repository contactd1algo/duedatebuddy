import { NextResponse } from "next/server";
import { authUrl } from "@/lib/intake/classroom";
import * as repo from "@/lib/repo";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const student = await repo.getStudent(Number(url.searchParams.get("student")));
  const family = student && (await repo.getFamilyWithToken(student.familyId, url.searchParams.get("t")));
  if (!student || !family) return NextResponse.json({ error: "not authorized" }, { status: 403 });
  return NextResponse.redirect(authUrl(student.id, family.accessToken));
}
