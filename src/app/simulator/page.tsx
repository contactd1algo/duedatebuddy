import { notFound } from "next/navigation";
import Simulator from "./Simulator";

export const dynamic = "force-dynamic";

export default function SimulatorPage() {
  if (process.env.SIM_MODE !== "1") notFound();
  return (
    <>
      <h1>Simulator</h1>
      <p className="muted">
        Be the student. No real texts are sent. Fast-forward the clock to watch the coach follow up when you go quiet, or
        reply to see the ladder reset. Run <code>npm run seed</code> first for a demo family.
      </p>
      <Simulator />
    </>
  );
}
