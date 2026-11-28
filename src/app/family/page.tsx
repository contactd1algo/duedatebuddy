import {
  addAssignment,
  addCanvasSource,
  addFeedSource,
  addHomework,
  logoutEverywhere,
  removeSourceAction,
  resendOptIn,
  resumeStudent,
  syncSourceNow,
  updateSettings,
} from "../actions";
import { now } from "@/lib/clock";
import * as repo from "@/lib/repo";
import { formatLocal } from "@/lib/time";
import { requireFamily } from "@/lib/session";
import HomeworkBox from "./HomeworkBox";

export const dynamic = "force-dynamic";

const VERIFIED: Record<string, string> = {
  lms: "turned in (verified on class site)",
  photo: "done (photo checked by AI)",
  link: "done (link to work)",
  photo_unchecked: "done (photo, not checked)",
};
function statusLabel(a: repo.Assignment) {
  if (a.status === "awaiting_proof") return "says done, not verified";
  if (a.status === "done") return VERIFIED[a.verifiedBy ?? ""] ?? "done";
  return a.status;
}

export default async function FamilyPage({
  searchParams,
}: {
  searchParams: Promise<{ welcome?: string; connected?: string; error?: string; added?: string }>;
}) {
  const { welcome, connected, error, added } = await searchParams;
  const aiEnabled = Boolean(process.env.ANTHROPIC_API_KEY);
  const family = await requireFamily();

  const at = await now();
  const tz = family.timezone;
  const students = await repo.studentsInFamily(family.id);

  return (
    <>
      <h1>{family.parentName}&apos;s family</h1>
      <p className="muted">
        Times shown in {tz}. Log in any time with a code texted to your phone.
      </p>
      {error && <p className="card" style={{ color: "var(--bad)" }}>{error}</p>}
      {added && <p className="card" style={{ borderColor: "var(--good, #2a7)" }}>{added} The plan is updated.</p>}
      {welcome && (
        <p className="card">
          You&apos;re set up and your number is confirmed. We texted your student a welcome message: reminders start as
          soon as they reply YES. Meanwhile, connect Google Classroom below or add an assignment by hand.
        </p>
      )}
      {connected && <p className="card">Google Classroom connected and synced.</p>}

      {await Promise.all(
        students.map(async (s) => {
          const assignments = await repo.allAssignments(s.id);
          const blocks = await repo.blocksForStudent(s.id, new Date(at.getTime() - 24 * 3600_000));
          const messages = (await repo.messagesFor(s.id, 60)).reverse();
          const title = new Map(assignments.map((a) => [a.id, a.title]));
          const paused = s.pausedUntil && s.pausedUntil > at;
          const sources = await repo.sourcesFor(s.id);
          const intakeDomain = process.env.INTAKE_EMAIL_DOMAIN;
          const studentFields = (
            <>
              <input type="hidden" name="studentId" value={s.id} />
            </>
          );

          return (
            <section key={s.id}>
              <h2>
                {s.name} <span className="muted" style={{ fontWeight: 400 }}>{s.phone}</span>
              </h2>
              {paused && (
                <form action={resumeStudent} className="card" style={{ borderColor: "var(--bad)" }}>
                  <input type="hidden" name="studentId" value={s.id} />
                  <strong>Reminders are paused</strong> after a safety alert, until {formatLocal(s.pausedUntil!, tz)}. Please
                  check in with {s.name} first.{" "}
                  <button className="secondary" type="submit">Resume now</button>
                </form>
              )}
              {!s.smsOptInAt && !s.smsOptedOutAt && (
                <form action={resendOptIn} className="card" style={{ borderColor: "var(--warn, #c90)" }}>
                  {studentFields}
                  <strong>Waiting for {s.name} to reply YES.</strong> We sent {s.name} a welcome text
                  {s.optInRequestedAt ? ` at ${formatLocal(s.optInRequestedAt, tz)}` : ""}. No reminders go out until{" "}
                  {s.name} agrees by text.{" "}
                  <button className="secondary" type="submit">Resend welcome text</button>
                </form>
              )}
              {s.smsOptedOutAt && <p className="card">{s.name} replied STOP and won&apos;t get texts until they reply START.</p>}

              <div className="grid">
                <div className="card">
                  <strong>Assignments</strong> <span className="muted">from every source</span>
                  <table>
                    <thead><tr><th>Due</th><th>Assignment</th><th>Status</th></tr></thead>
                    <tbody>
                      {assignments.map((a) => (
                        <tr key={a.id}>
                          <td>{formatLocal(a.dueAt, tz)}</td>
                          <td>{a.course ? `${a.course}: ` : ""}{a.title} <span className="muted">· {a.source.replace("_", " ")}</span></td>
                          <td>
                            <span className={`pill ${a.status === "done" && a.verifiedBy !== "photo_unchecked" ? "done" : a.status === "open" ? "" : "pending"}`}>
                              {statusLabel(a)}
                            </span>
                          </td>
                        </tr>
                      ))}
                      {assignments.length === 0 && <tr><td colSpan={3} className="muted">Nothing yet.</td></tr>}
                    </tbody>
                  </table>
                </div>

                <div className="card">
                  <strong>Add homework</strong>{" "}
                  <span className="muted">fastest way when Classroom isn&apos;t connected</span>
                  <HomeworkBox studentId={s.id} studentName={s.name} action={addHomework} aiEnabled={aiEnabled} />
                  <details style={{ marginTop: 12 }}>
                    <summary className="muted">Add one with an exact date and time</summary>
                    <form action={addAssignment}>
                      {studentFields}
                      <label>Title</label>
                      <input name="title" required placeholder="Chapter 5 reading notes" />
                      <label>Class</label>
                      <input name="course" placeholder="History" />
                      <div className="row">
                        <div style={{ flex: 1 }}><label>Due date</label><input name="dueDate" type="date" required /></div>
                        <div style={{ flex: 1 }}><label>Due time</label><input name="dueTime" type="time" defaultValue="08:00" /></div>
                      </div>
                      <label>Estimated minutes</label>
                      <input name="estMinutes" type="number" defaultValue={45} min={10} max={600} />
                      <button type="submit" style={{ marginTop: 12 }}>Add and plan</button>
                    </form>
                  </details>
                  <p className="muted" style={{ marginTop: 12 }}>
                    You can also text homework or a photo of it to the coach number from your phone
                    {students.length > 1 ? ` (start with the name, like "${s.name}: math p.112 due tmrw")` : ""}. {s.name} gets
                    asked for the day&apos;s list every school day{s.checkinEnabled ? "" : " (turned off in Settings)"}.
                  </p>
                </div>
              </div>


              <h2>Where {s.name}&apos;s homework comes from</h2>
              <p className="muted">
                Connect as many as you like. Synced sources are checked every 3 hours. {s.name} can also text the coach a photo
                of a planner, syllabus or whiteboard, or just text the assignment.
              </p>
              <div className="card">
                <table>
                  <thead><tr><th>Source</th><th>Last sync</th><th></th></tr></thead>
                  <tbody>
                    {sources.map((src) => (
                      <tr key={src.id}>
                        <td>{src.label}{src.lastError && <div style={{ color: "var(--bad)" }}>{src.lastError}</div>}</td>
                        <td>{src.lastSyncedAt ? formatLocal(src.lastSyncedAt, tz) : "never"}</td>
                        <td className="row">
                          <form action={syncSourceNow}>{studentFields}<input type="hidden" name="sourceId" value={src.id} /><button className="secondary">Sync now</button></form>
                          <form action={removeSourceAction}>{studentFields}<input type="hidden" name="sourceId" value={src.id} /><button className="secondary">Remove</button></form>
                        </td>
                      </tr>
                    ))}
                    <tr><td>Text messages and photos to the coach</td><td>always on</td><td></td></tr>
                    {intakeDomain && (
                      <tr><td>Forward teacher emails to <code>hw+{s.intakeCode}@{intakeDomain}</code></td><td>always on</td><td></td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="grid" style={{ marginTop: 16 }}>
                <div className="card">
                  <strong>Google Classroom</strong>
                  <p className="muted">Sign in with {s.name}&apos;s school Google account. Read-only; we also see when work is turned in.</p>
                  <a className="button" href={`/api/google/start?student=${s.id}`}>Connect Google Classroom</a>
                </div>
                <div className="card">
                  <strong>Canvas</strong>
                  <p className="muted">In Canvas: Account → Settings → New Access Token. We also see when work is submitted.</p>
                  <form action={addCanvasSource}>
                    {studentFields}
                    <label>School Canvas address</label>
                    <input name="baseUrl" placeholder="https://yourschool.instructure.com" required />
                    <label>Access token</label>
                    <input name="token" type="password" required />
                    <button type="submit" style={{ marginTop: 12 }}>Connect Canvas</button>
                  </form>
                </div>
                <div className="card">
                  <strong>Any school calendar feed</strong>
                  <p className="muted">
                    Schoology, Blackboard, Brightspace, Moodle, PowerSchool, Canvas, a teacher&apos;s Google Calendar: copy the
                    calendar feed link (webcal:// or https://) from its calendar settings.
                  </p>
                  <form action={addFeedSource}>
                    {studentFields}
                    <label>Feed URL</label>
                    <input name="url" placeholder="webcal://..." required />
                    <label>Name (optional)</label>
                    <input name="label" placeholder="Schoology" />
                    <button type="submit" style={{ marginTop: 12 }}>Add feed</button>
                  </form>
                </div>
              </div>

              <h2>Plan</h2>
              <div className="card">
                <table>
                  <thead><tr><th>When</th><th>Work on</th><th>Status</th><th>Ladder</th></tr></thead>
                  <tbody>
                    {blocks.map((b) => (
                      <tr key={b.id}>
                        <td>{formatLocal(b.startAt, tz)} to {formatLocal(b.endAt, tz).replace(/^\w+ /, "")}</td>
                        <td>{title.get(b.assignmentId)}</td>
                        <td><span className={`pill ${b.status}`}>{b.status}</span></td>
                        <td className="muted">{b.rung ? `rung ${b.rung}` : ""}{b.snoozes ? `, ${b.snoozes} snooze` : ""}</td>
                      </tr>
                    ))}
                    {blocks.length === 0 && <tr><td colSpan={4} className="muted">No blocks scheduled.</td></tr>}
                  </tbody>
                </table>
              </div>

              <h2>Message log</h2>
              <p className="muted">Everything the coach sent and received. {s.name} can see the parent messages too.</p>
              <div className="card">
                <table>
                  <thead><tr><th>Time</th><th>Who</th><th>Message</th></tr></thead>
                  <tbody>
                    {messages.map((m) => (
                      <tr key={m.id}>
                        <td style={{ whiteSpace: "nowrap" }}>{formatLocal(m.createdAt, tz)}</td>
                        <td>
                          {m.channel === "email" ? "Email in"
                            : m.direction === "in" ? (m.audience === "parent" ? "You" : s.name)
                            : m.audience === "parent" ? "Coach → you" : "Coach"}
                        </td>
                        <td>{m.body}{m.reason && <span className="muted"> · {m.reason}</span>}</td>
                      </tr>
                    ))}
                    {messages.length === 0 && <tr><td colSpan={3} className="muted">No messages yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            </section>
          );
        }),
      )}

      <h2>Settings</h2>
      <form action={updateSettings} className="card">
        <div className="grid">
          <div><label>School ends (weekdays)</label><input name="schoolEnd" type="time" defaultValue={family.schoolEnd} /></div>
          <div><label>Homework starts</label><input name="kickoffTime" type="time" defaultValue={family.kickoffTime} /></div>
          <div><label>Quiet hours start</label><input name="quietStart" type="time" defaultValue={family.quietStart} /></div>
          <div><label>Quiet hours end</label><input name="quietEnd" type="time" defaultValue={family.quietEnd} /></div>
          <div><label>Daily digest</label><input name="digestTime" type="time" defaultValue={family.digestTime} /></div>
        </div>
        {students.map((s) => (
          <div key={s.id}>
            <input type="hidden" name={`checkinShown_${s.id}`} value="1" />
            <label className="check">
              <input type="checkbox" name={`checkin_${s.id}`} defaultChecked={s.checkinEnabled} />
              Ask {s.name} for the homework list every school day (with up to 2 follow-ups)
            </label>
            <label>Follow-up intensity for {s.name}</label>
            <select name={`intensity_${s.id}`} defaultValue={String(s.intensity)}>
              <option value="0">Light (earned autonomy, slower follow-ups)</option>
              <option value="1">Standard</option>
              <option value="2">Tight (faster follow-ups)</option>
            </select>
          </div>
        ))}
        <button type="submit" style={{ marginTop: 12 }}>Save</button>
      </form>

      <h2>Account</h2>
      <div className="card">
        <p className="muted">Logged in as {family.parentPhone}. Sessions last 30 days on each device.</p>
        <form action={logoutEverywhere}>
          <button className="secondary" type="submit">Log out on all devices</button>
        </form>
      </div>
    </>
  );
}
