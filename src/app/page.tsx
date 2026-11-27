import Link from "next/link";

export default function Home() {
  return (
    <>
      <h1>The homework coach that doesn&apos;t wait to be asked.</h1>
      <p className="muted" style={{ maxWidth: 640 }}>
        DueDateBuddy pulls assignments from Google Classroom, plans work blocks, and texts your teen when each block starts.
        If they go quiet, it keeps following up, kindly and persistently, and only loops you in when a deadline is at risk.
      </p>
      <div className="row" style={{ marginTop: 16 }}>
        <Link href="/signup" className="button">Set up your family</Link>
        {process.env.SIM_MODE === "1" && <Link href="/simulator">Try the simulator</Link>}
      </div>

      <div className="grid" style={{ marginTop: 32 }}>
        <div className="card">
          <strong>1. It starts every conversation</strong>
          <p className="muted">After-school kickoff, then a text at the start of every block. No app to open.</p>
        </div>
        <div className="card">
          <strong>2. It follows up until it&apos;s done</strong>
          <p className="muted">Reminder, follow-up, firmer nudges, and a parent heads-up only when the deadline is close. Any reply resets it.</p>
        </div>
        <div className="card">
          <strong>3. Done means turned in</strong>
          <p className="muted">Completion comes from Classroom&apos;s &quot;turned in&quot; status or a photo of the work.</p>
        </div>
        <div className="card">
          <strong>Built for teens</strong>
          <p className="muted">Quiet hours, message caps, no shaming, crisis resources, and your teen sees everything you see.</p>
        </div>
      </div>
    </>
  );
}
