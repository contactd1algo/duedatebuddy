/**
 * Creates a demo family with a few assignments and sets the simulator clock to
 * 3:00pm today (family time zone), just before the after-school kickoff.
 *   npm run seed
 */
import { getDb } from "../src/lib/db";
import { replan } from "../src/lib/engine";
import * as repo from "../src/lib/repo";
import { localParts, zonedTime } from "../src/lib/time";

const TZ = "America/Los_Angeles";

async function main() {
  process.env.SIM_MODE = "1";
  const db = await getDb();
  await db.query("TRUNCATE families, students, assignments, work_blocks, messages, risk_events, kv, sessions, auth_codes, oauth_states RESTART IDENTITY CASCADE");

  const today = localParts(new Date(), TZ).date;
  const threePm = zonedTime(today, "15:00", TZ);
  await db.query("INSERT INTO kv (key, value) VALUES ('sim_offset_ms', $1)", [String(threePm.getTime() - Date.now())]);

  const f = await repo.createFamily({
    parentName: "Sam Rivera", parentPhone: "+15550002222", parentEmail: null, timezone: TZ,
    quietStart: "21:30", quietEnd: "07:00", kickoffTime: "15:30", digestTime: "20:00", parentConsentAt: threePm,
    phoneVerifiedAt: threePm,
  });
  const s = await repo.createStudent({
    familyId: f.id, name: "Maya", phone: "+15550001111", birthYear: 2010, studentAgreedAt: threePm, smsOptInAt: threePm,
  });
  const day = 24 * 3600_000;
  const tomorrow8 = zonedTime(localParts(new Date(threePm.getTime() + day), TZ).date, "08:00", TZ);
  await repo.upsertAssignment({ studentId: s.id, source: "manual", course: "Biology", title: "Enzyme lab write-up", dueAt: tomorrow8, estMinutes: 60 });
  await repo.upsertAssignment({ studentId: s.id, source: "manual", course: "Algebra II", title: "Problem set 4.3", dueAt: new Date(tomorrow8.getTime() + day), estMinutes: 40 });
  await repo.upsertAssignment({ studentId: s.id, source: "manual", course: "English", title: "Gatsby chapter 6 response", dueAt: new Date(tomorrow8.getTime() + 3 * day), estMinutes: 90 });
  await replan(s.id, threePm);

  console.log(`Seeded demo family ${f.id}. Parent dashboard: open /login and enter ${f.parentPhone}.`);
  console.log("  In simulator mode no text is sent: the code is shown on the screen.");
  console.log("Simulator: /simulator (clock set to 3:00pm, kickoff at 3:15pm, first block 3:30pm)");
  await db.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
