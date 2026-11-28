import Link from "next/link";
import { redirect } from "next/navigation";
import { resendCode, verifyCodeAction } from "../actions";
import { challengeInfo } from "@/lib/auth";
import { maskPhone } from "@/lib/phone";
import { getChallenge } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function Verify({ searchParams }: { searchParams: Promise<{ error?: string; resent?: string }> }) {
  const challenge = await getChallenge();
  const info = challenge ? await challengeInfo(challenge) : undefined;
  if (!info) redirect("/login?error=" + encodeURIComponent("That code has expired. Start again."));
  const { error, resent } = await searchParams;
  return (
    <>
      <h1>Enter your code</h1>
      <p className="muted">
        {info.purpose === "signup"
          ? `We texted a code to ${maskPhone(info.phone)} to confirm it's your number.`
          : `If ${maskPhone(info.phone)} has an account, we just texted it a code.`}{" "}
        It expires in 10 minutes.
      </p>
      {info.simCode && (
        <p className="card">
          Simulator mode: no real text was sent. Your code is <strong>{info.simCode}</strong>.
        </p>
      )}
      {resent && <p className="card">New code sent.</p>}
      {error && <p className="card" style={{ color: "var(--bad)" }}>{error}</p>}
      <form action={verifyCodeAction} className="card" style={{ maxWidth: 420, marginTop: 16 }}>
        <label>6-digit code</label>
        <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required autoFocus />
        <button type="submit" style={{ marginTop: 12 }}>{info.purpose === "signup" ? "Confirm and create account" : "Log in"}</button>
      </form>
      <div className="row" style={{ marginTop: 16 }}>
        <form action={resendCode}><button className="secondary" type="submit">Send a new code</button></form>
        <Link href={info.purpose === "signup" ? "/signup" : "/login"}>Use a different number</Link>
      </div>
    </>
  );
}
