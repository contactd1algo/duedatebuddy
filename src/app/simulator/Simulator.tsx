"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface Msg { id: number; direction: "in" | "out"; audience: "student" | "parent"; body: string; reason: string | null; createdAt: string }
interface Blk { id: number; assignmentId: number; startAt: string; endAt: string; status: string; rung: number }
interface Asg { id: number; title: string; course: string | null; dueAt: string; status: string; verifiedBy: string | null }

const VERIFIED: Record<string, string> = {
  lms: "turned in (class site)",
  photo: "done (photo checked)",
  link: "done (link sent)",
  photo_unchecked: "done (photo, not checked)",
};
function statusLabel(a: Pick<Asg, "status" | "verifiedBy">) {
  if (a.status === "awaiting_proof") return "says done, needs proof";
  if (a.status === "done") return VERIFIED[a.verifiedBy ?? ""] ?? "done";
  return a.status;
}
interface State {
  now: string;
  aiEnabled?: boolean;
  timezone?: string;
  studentId?: number;
  students: { id: number; name: string }[];
  messages: Msg[];
  blocks: Blk[];
  assignments: Asg[];
}

export default function Simulator() {
  const [state, setState] = useState<State | null>(null);
  const [studentId, setStudentId] = useState<number | undefined>();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/sim${studentId ? `?student=${studentId}` : ""}`);
    const data = (await res.json()) as State;
    setState(data);
    if (!studentId && data.studentId) setStudentId(data.studentId);
  }, [studentId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { threadRef.current?.scrollTo(0, threadRef.current.scrollHeight); }, [state?.messages.length]);

  async function post(body: object) {
    setBusy(true);
    try {
      await fetch("/api/sim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      await load();
    } finally {
      setBusy(false);
    }
  }

  const fileRef = useRef<HTMLInputElement>(null);

  /** Downscale on the device (max 1600px JPEG) so phone photos stay small. */
  async function sendPhoto(file: File) {
    if (!studentId) return;
    const img = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
    const caption = text;
    setText("");
    await post({ action: "photo", studentId, data, mediaType: "image/jpeg", text: caption });
  }

  const send = (t: string) => {
    if (!t.trim() || !studentId) return;
    setText("");
    void post({ action: "reply", studentId, text: t });
  };

  if (!state) return <p>Loading…</p>;
  if (state.students.length === 0) return <p className="card">No students yet. Run <code>npm run seed</code> or sign up a family.</p>;

  const tz = state.timezone ?? "America/Los_Angeles";
  const fmt = (iso: string) =>
    new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const titles = new Map(state.assignments.map((a) => [a.id, a.title]));

  return (
    <div className="row" style={{ alignItems: "flex-start", gap: 24, marginTop: 16 }}>
      <div className="phone">
        <div className="thread" ref={threadRef}>
          {state.messages.map((m) => {
            const cls = m.audience === "parent" ? "parent" : m.direction;
            return (
              <div key={m.id} style={{ display: "contents" }}>
                <div className={`bubble ${cls}`}>{m.audience === "parent" ? `To parent: ${m.body}` : m.body}</div>
                <div className={`meta ${cls}`}>{fmt(m.createdAt)}{m.reason ? ` · ${m.reason}` : ""}</div>
              </div>
            );
          })}
        </div>
        <div className="quick">
          <button className="secondary" disabled={busy} onClick={() => send("1")}>1 started</button>
          <button className="secondary" disabled={busy} onClick={() => send("2")}>2 later</button>
          <button className="secondary" disabled={busy} onClick={() => send("3")}>3 stuck</button>
          <button className="secondary" disabled={busy} onClick={() => send("done")}>done</button>
        </div>
        <form className="compose" onSubmit={(e) => { e.preventDefault(); send(text); }}>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void sendPhoto(f);
              e.target.value = "";
            }}
          />
          <button type="button" className="secondary" disabled={busy} onClick={() => fileRef.current?.click()} aria-label="Send a photo">
            Photo
          </button>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Text the coach…" />
          <button disabled={busy}>Send</button>
        </form>
      </div>

      <div style={{ flex: 1, minWidth: 300 }}>
        {!state.aiEnabled && (
          <div className="card" style={{ borderColor: "var(--warn)", marginBottom: 16 }}>
            <strong>AI coach is off.</strong> No Claude API key is set, so the coach uses basic templates: it can&apos;t
            really tutor, and photos aren&apos;t checked. Add an <code>ANTHROPIC_API_KEY</code> to turn it on (see README).
          </div>
        )}
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div>
              <div className="muted">Simulated time</div>
              <strong style={{ fontSize: 20 }}>{fmt(state.now)}</strong>
            </div>
            <select value={studentId} onChange={(e) => setStudentId(Number(e.target.value))} style={{ width: "auto" }}>
              {state.students.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            {[5, 15, 60, 240].map((m) => (
              <button key={m} className="secondary" disabled={busy} onClick={() => post({ action: "advance", minutes: m })}>
                +{m >= 60 ? `${m / 60}h` : `${m}m`}
              </button>
            ))}
            <button className="secondary" disabled={busy} onClick={() => post({ action: "reset_clock" })}>Reset clock</button>
          </div>
          {busy && <p className="muted">Running the coach…</p>}
        </div>

        <h2>Plan</h2>
        <div className="card">
          <table>
            <thead><tr><th>When</th><th>Work on</th><th>Status</th></tr></thead>
            <tbody>
              {state.blocks.map((b) => (
                <tr key={b.id}>
                  <td>{fmt(b.startAt)}</td>
                  <td>{titles.get(b.assignmentId)}</td>
                  <td><span className={`pill ${b.status}`}>{b.status}</span>{b.rung ? <span className="muted"> rung {b.rung}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h2>Assignments</h2>
        <div className="card">
          <table>
            <tbody>
              {state.assignments.map((a) => (
                <tr key={a.id}>
                  <td>{fmt(a.dueAt)}</td>
                  <td>{a.course ? `${a.course}: ` : ""}{a.title}</td>
                  <td><span className={`pill ${a.status === "done" ? "done" : a.status === "awaiting_proof" ? "pending" : ""}`}>{statusLabel(a)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
