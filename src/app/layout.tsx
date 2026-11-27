import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "DueDateBuddy",
  description: "A persistent AI homework coach that follows up until the work is done.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="top">
          <Link href="/" className="brand">DueDateBuddy</Link>
          <nav>
            <Link href="/signup">Sign up</Link>
            {process.env.SIM_MODE === "1" && <Link href="/simulator">Simulator</Link>}
          </nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
