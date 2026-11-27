"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface Msg { id: number; direction: "in" | "out"; audience: "student" | "parent"; body: string; reason: string | null; createdAt: string }
interface Blk { id: number; assignmentId: number; startAt: string; endAt: string; status: string; rung: number }
interface Asg { id: number; title: string; course: string | null; dueAt: string; status: string }
interface State {
  now: string;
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
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Text the coach…" />
          <button disabled={busy}>Send</button>
        </form>
      </div>

      <div style={{ flex: 1, minWidth: 300 }}>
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
                  <td><span className={`pill ${a.status === "done" ? "done" : ""}`}>{a.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
