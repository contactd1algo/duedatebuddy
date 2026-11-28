import Link from "next/link";
import { redirect } from "next/navigation";
import { requestLoginCode } from "../actions";
import { currentFamily } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string; out?: string }> }) {
  if (await currentFamily()) redirect("/family");
  const { error, out } = await searchParams;
  return (
    <>
      <h1>Log in</h1>
      <p className="muted">We&apos;ll text a 6-digit code to the parent mobile number on your account. No password needed.</p>
      {out && <p className="card">You&apos;re logged out.</p>}
      {error && <p className="card" style={{ color: "var(--bad)" }}>{error}</p>}
      <form action={requestLoginCode} className="card" style={{ maxWidth: 420, marginTop: 16 }}>
        <label>Parent mobile number</label>
        <input name="phone" type="tel" autoComplete="tel" placeholder="(555) 123-4567" required />
        <button type="submit" style={{ marginTop: 12 }}>Text me a code</button>
      </form>
      <p className="muted" style={{ marginTop: 16 }}>
        New here? <Link href="/signup">Set up your family</Link>.
      </p>
    </>
  );
}
