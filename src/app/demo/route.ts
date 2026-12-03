import { redirect } from "next/navigation";
import { system } from "@/core/db";
import { createSession } from "@/core/auth/session";

/**
 * One-click demo: signs the visitor in, view-only, as the seeded Demo Hair Studio owner. Only enabled when
 * DEMO_MODE=1 (the public demo deployment). Never enable on a deployment with real salons' data
 * in the same account: the demo owner can only see the demo salon, but anyone can use it.
 */
export async function GET() {
  if (process.env.DEMO_MODE !== "1") redirect("/login");
  const u = await system.maybe<{ id: string; salon_id: string }>(
    `SELECT u.id, m.salon_id FROM users u JOIN memberships m ON m.user_id = u.id JOIN salons s ON s.id = m.salon_id
      WHERE u.email = 'owner@demo.test' AND s.slug = 'demo-studio' LIMIT 1`);
  if (!u) redirect("/login");
  await createSession(u.id, { mfaPending: false, activeSalonId: u.salon_id, readOnly: true });
  redirect("/app");
}
