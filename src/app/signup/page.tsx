import Link from "next/link";
import { signUp } from "../actions";

export const dynamic = "force-dynamic";

export default async function SignUp({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <>
      <h1>Set up your family</h1>
      <p className="muted">
        A parent creates the account. We&apos;ll text you a code to confirm your number, then text your student a welcome
        message. Reminders start only after your student replies YES. Already signed up? <Link href="/login">Log in</Link>.
      </p>
      {error && <p className="card" style={{ color: "var(--bad)" }}>{error}</p>}
      <form action={signUp} className="grid" style={{ marginTop: 16 }}>
        <div className="card">
          <strong>Parent</strong>
          <label>Your name</label>
          <input name="parentName" required />
          <label>Mobile number</label>
          <input name="parentPhone" type="tel" autoComplete="tel" placeholder="(555) 123-4567" required />
          <label>Email (optional, for the daily digest)</label>
          <input name="parentEmail" type="email" />
          <label>Time zone</label>
          <select name="timezone" defaultValue="America/Los_Angeles">
            <option>America/Los_Angeles</option>
            <option>America/Denver</option>
            <option>America/Chicago</option>
            <option>America/New_York</option>
          </select>
        </div>
        <div className="card">
          <strong>Student</strong>
          <label>Name</label>
          <input name="studentName" required />
          <label>Mobile number</label>
          <input name="studentPhone" type="tel" placeholder="(555) 765-4321" required />
          <label>Birth year</label>
          <input name="birthYear" type="number" min="1990" max="2030" />
          <label>Coach style</label>
          <select name="coachStyle" defaultValue="friendly">
            <option value="friendly">Friendly</option>
            <option value="brief">Brief and to the point</option>
            <option value="funny">A little funny</option>
          </select>
        </div>
        <div className="card">
          <strong>Schedule</strong>
          <label>School ends (no texts before this on weekdays)</label>
          <input name="schoolEnd" type="time" defaultValue="15:00" />
          <label>Homework starts (after school)</label>
          <input name="kickoffTime" type="time" defaultValue="15:30" />
          <label>Quiet hours start</label>
          <input name="quietStart" type="time" defaultValue="21:30" />
          <label>Quiet hours end</label>
          <input name="quietEnd" type="time" defaultValue="07:00" />
        </div>
        <div className="card">
          <strong>Consent</strong>
          <label className="check"><input type="checkbox" name="parentConsent" />I&apos;m the parent or guardian and agree to the Terms and Privacy Policy. Student data is used only for coaching, never sold, and never used to train AI models.</label>
          <label className="check"><input type="checkbox" name="smsConsent" />I agree that DueDateBuddy may send automated texts to both numbers above, including a sign-in code to mine. My student will be asked to reply YES before any reminders. Msg &amp; data rates may apply. Reply STOP to opt out anytime.</label>
          <label className="check"><input type="checkbox" name="studentAgrees" />My student has read how DueDateBuddy works and agrees to use it.</label>
          <button type="submit" style={{ marginTop: 12 }}>Text me a code</button>
        </div>
      </form>
    </>
  );
}
