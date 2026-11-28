import { NextResponse } from "next/server";
import { createOAuthState } from "@/lib/auth";
import { authUrl } from "@/lib/intake/classroom";
import * as repo from "@/lib/repo";
import { currentFamily } from "@/lib/session";

export async function GET(req: Request) {
  const family = await currentFamily();
  if (!family) return NextResponse.redirect(`${process.env.APP_URL}/login`);
  const student = await repo.getStudent(Number(new URL(req.url).searchParams.get("student")));
  if (!student || student.familyId !== family.id) return NextResponse.json({ error: "not authorized" }, { status: 403 });
  return NextResponse.redirect(authUrl(await createOAuthState(family.id, student.id)));
}
