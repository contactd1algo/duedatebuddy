import { NextResponse } from "next/server";
import { now } from "@/lib/clock";
import { syncDue } from "@/lib/intake/sync";
import { tick } from "@/lib/engine";

export const dynamic = "force-dynamic";

/** Runs every minute (Vercel Cron or scripts/worker.ts). */
async function handle(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const at = await now();
  await syncDue(at);
  const result = await tick(at);
  return NextResponse.json({ at: at.toISOString(), ...result });
}

export const GET = handle;
export const POST = handle;
