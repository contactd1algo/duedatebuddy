import { NextResponse } from "next/server";
import { advanceSimClock, now, resetSimClock } from "@/lib/clock";
import { handleInbound, handlePhoto, tick } from "@/lib/engine";
import * as repo from "@/lib/repo";

export const dynamic = "force-dynamic";

/** Simulator controls. Only available when SIM_MODE=1. */
export async function GET(req: Request) {
  if (process.env.SIM_MODE !== "1") return NextResponse.json({ error: "SIM_MODE off" }, { status: 404 });
  const studentId = Number(new URL(req.url).searchParams.get("student"));
  const at = await now();
  const students = await repo.listStudents();
  const s = students.find((x) => x.id === studentId) ?? students[0];
  if (!s) return NextResponse.json({ now: at, students: [], messages: [], blocks: [], assignments: [] });
  const f = await repo.getFamily(s.familyId);
  return NextResponse.json({
    now: at,
    aiEnabled: Boolean(process.env.ANTHROPIC_API_KEY),
    timezone: f.timezone,
    studentId: s.id,
    students: students.map((x) => ({ id: x.id, name: x.name })),
    messages: await repo.messagesFor(s.id),
    blocks: await repo.blocksForStudent(s.id, new Date(at.getTime() - 24 * 3600_000)),
    assignments: await repo.allAssignments(s.id),
  });
}

export async function POST(req: Request) {
  if (process.env.SIM_MODE !== "1") return NextResponse.json({ error: "SIM_MODE off" }, { status: 404 });
  const body = (await req.json()) as {
    action: string;
    studentId?: number;
    text?: string;
    minutes?: number;
    data?: string;
    mediaType?: "image/jpeg" | "image/png" | "image/gif" | "image/webp";
  };

  if (body.action === "photo" && body.studentId && body.data && body.mediaType) {
    const s = await repo.getStudent(body.studentId);
    return NextResponse.json(await handlePhoto(s.phone, { data: body.data, mediaType: body.mediaType }, body.text ?? "", await now()));
  }

  if (body.action === "reply" && body.studentId && body.text) {
    const s = await repo.getStudent(body.studentId);
    const result = await handleInbound(s.phone, body.text, await now());
    return NextResponse.json(result);
  }
  if (body.action === "advance") {
    // Step minute by minute so every check fires in order, like real cron.
    const steps = Math.min(Math.max(body.minutes ?? 15, 1), 24 * 60);
    let sent = 0;
    for (let i = 0; i < steps; i++) {
      await advanceSimClock(60_000);
      sent += (await tick(await now())).sent;
    }
    return NextResponse.json({ sent, now: await now() });
  }
  if (body.action === "tick") return NextResponse.json(await tick(await now()));
  if (body.action === "reset_clock") {
    await resetSimClock();
    return NextResponse.json({ now: await now() });
  }
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
