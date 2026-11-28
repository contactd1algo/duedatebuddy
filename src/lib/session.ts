import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createSession, endSession, familyForSession, SESSION_TTL_MS, CODE_TTL_MS } from "./auth";

/** Cookie plumbing for auth.ts. Server components can read; server actions can write. */

const SESSION_COOKIE = "ddb_session";
const CHALLENGE_COOKIE = "ddb_verify";

function secure() {
  return process.env.NODE_ENV === "production" || (process.env.APP_URL ?? "").startsWith("https://");
}

const base = () => ({ httpOnly: true, sameSite: "lax" as const, secure: secure(), path: "/" });

export async function currentFamily() {
  return familyForSession((await cookies()).get(SESSION_COOKIE)?.value);
}

/** For pages and actions that need a signed-in parent. */
export async function requireFamily() {
  const f = await currentFamily();
  if (!f) redirect("/login");
  return f;
}

export async function signIn(familyId: number) {
  const token = await createSession(familyId);
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, { ...base(), maxAge: SESSION_TTL_MS / 1000 });
  jar.delete(CHALLENGE_COOKIE);
}

export async function signOut() {
  const jar = await cookies();
  await endSession(jar.get(SESSION_COOKIE)?.value);
  jar.delete(SESSION_COOKIE);
}

export async function setChallenge(challenge: string) {
  (await cookies()).set(CHALLENGE_COOKIE, challenge, { ...base(), maxAge: CODE_TTL_MS / 1000 });
}

export async function getChallenge() {
  return (await cookies()).get(CHALLENGE_COOKIE)?.value;
}

/** Client IP as reported by Caddy or the hosting proxy, for rate limiting. */
export async function clientIp() {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}
