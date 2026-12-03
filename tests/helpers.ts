import { DateTime } from "luxon";
import { system, withTenant } from "@/core/db";
import { createSalonWithOwner } from "@/salon/signup";

let n = 0;
export async function resetDb() {
  await system.query(`TRUNCATE users, salons, sessions, auth_tokens, audit_log CASCADE`);
}

export async function makeSalon(name = "Salon", plan = "business") {
  n++;
  const slug = `${name.toLowerCase().replace(/[^a-z0-9]/g, "")}-${n}-${Date.now() % 100000}`;
  const r = await createSalonWithOwner({
    salonName: name, slug, ownerName: `${name} Owner`, email: `${slug}@example.com`, password: "correct-horse-1", planCode: plan,
  });
  const staff = await withTenant(r.salonId, null, (db) => db.one<{ id: string }>(`SELECT id FROM staff LIMIT 1`));
  const services = await withTenant(r.salonId, null, (db) =>
    db.query<{ id: string; name: string }>(`SELECT id, name FROM services ORDER BY name`),
  );
  const svc = (nm: string) => services.find((s) => s.name === nm)!.id;
  return { ...r, slug, staffId: staff.id, svc };
}

/** Next local weekday (Tue-Fri) at least `daysAhead` days out, in Europe/London. */
export function nextWeekday(daysAhead = 3) {
  let d = DateTime.now().setZone("Europe/London").startOf("day").plus({ days: daysAhead });
  while (d.weekday < 2 || d.weekday > 5) d = d.plus({ days: 1 });
  return d;
}

export function at(day: DateTime, hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return day.set({ hour: h, minute: m }).toMillis();
}
