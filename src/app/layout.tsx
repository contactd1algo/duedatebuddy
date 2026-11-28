import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { logout } from "./actions";
import { currentFamily } from "@/lib/session";

export const metadata: Metadata = {
  title: "DueDateBuddy",
  description: "A persistent AI homework coach that follows up until the work is done.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const family = await currentFamily();
  return (
    <html lang="en">
      <body>
        <header className="top">
          <Link href="/" className="brand">DueDateBuddy</Link>
          <nav>
            {family ? (
              <>
                <Link href="/family">Dashboard</Link>
                <form action={logout} style={{ display: "inline" }}>
                  <button type="submit" className="link">Log out</button>
                </form>
              </>
            ) : (
              <>
                <Link href="/login">Log in</Link>
                <Link href="/signup">Sign up</Link>
              </>
            )}
            {process.env.SIM_MODE === "1" && <Link href="/simulator">Simulator</Link>}
          </nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
