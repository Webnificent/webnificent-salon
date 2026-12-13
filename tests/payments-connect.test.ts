import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { closePools, system, withTenant } from "@/core/db";
import { canTakeCards, completeTestConnect, connectState, disconnectAccount, resetTestConnect, syncConnectAccount, type ConnectFields } from "@/salon/connect";
import { availableSlots, createOnlineBooking } from "@/salon/booking";
import { appointmentBalance, completeOnlinePayment, startOnlinePayment } from "@/salon/payments";
import { makeSalon, nextWeekday, resetDb } from "./helpers";

let S: Awaited<ReturnType<typeof makeSalon>>;
beforeAll(async () => {
  await resetDb();
  S = await makeSalon("Connect");
});
afterAll(closePools);

const fields = (id: string) => system.one<ConnectFields & { payments_enabled: boolean; stripe_connected_at: Date | null }>(
  `SELECT stripe_account_id, stripe_charges_enabled, stripe_payouts_enabled, stripe_details_submitted, stripe_requirements_due,
          payments_enabled, stripe_connected_at FROM salons WHERE id = $1`, [id]);

describe("self-serve card payments (Stripe Connect)", () => {
  it("states follow the Stripe account", () => {
    const base: ConnectFields = { stripe_account_id: null, stripe_charges_enabled: false, stripe_payouts_enabled: false, stripe_details_submitted: false, stripe_requirements_due: [] };
    expect(connectState(base)).toBe("not_started");
    expect(connectState({ ...base, stripe_account_id: "acct_1" })).toBe("in_progress");
    expect(connectState({ ...base, stripe_account_id: "acct_1", stripe_details_submitted: true })).toBe("action_needed");
    expect(connectState({ ...base, stripe_account_id: "acct_1", stripe_charges_enabled: true, stripe_payouts_enabled: true, stripe_requirements_due: ["external_account"] })).toBe("action_needed");
    expect(connectState({ ...base, stripe_account_id: "acct_1", stripe_charges_enabled: true, stripe_payouts_enabled: true })).toBe("ready");
    // in test mode (no Stripe keys) card payments always work through the test checkout
    expect(canTakeCards(base)).toBe(true);
  });

  it("test-mode setup connects the salon and switches deposits on, and can be reset", async () => {
    await completeTestConnect(S.salonId);
    let f = await fields(S.salonId);
    expect(f.stripe_account_id).toMatch(/^acct_test_/);
    expect(connectState(f)).toBe("ready");
    expect(f.payments_enabled).toBe(true);
    await resetTestConnect(S.salonId);
    f = await fields(S.salonId);
    expect(f.stripe_account_id).toBeNull();
    expect(connectState(f)).toBe("not_started");
  });

  it("account.updated webhooks keep the salon in step, and disconnecting turns payments off", async () => {
    const acct = `acct_live_${Date.now()}`;
    await system.query(`UPDATE salons SET stripe_account_id = $2, payments_enabled = false WHERE id = $1`, [S.salonId, acct]);
    const account = (over: Partial<Stripe.Account>) => ({ id: acct, object: "account", charges_enabled: false, payouts_enabled: false, details_submitted: false, requirements: { currently_due: [], past_due: [] }, ...over }) as unknown as Stripe.Account;

    await syncConnectAccount(account({ details_submitted: true, requirements: { currently_due: ["external_account"], past_due: [] } as unknown as Stripe.Account.Requirements }));
    let f = await fields(S.salonId);
    expect(connectState(f)).toBe("action_needed");
    expect(f.payments_enabled).toBe(false);

    await syncConnectAccount(account({ details_submitted: true, charges_enabled: true, payouts_enabled: true }));
    f = await fields(S.salonId);
    expect(connectState(f)).toBe("ready");
    expect(f.payments_enabled).toBe(true); // switched on automatically the first time
    expect(f.stripe_connected_at).not.toBeNull();

    // the owner later turns deposits off: a later webhook must not turn them back on
    await system.query(`UPDATE salons SET payments_enabled = false WHERE id = $1`, [S.salonId]);
    await syncConnectAccount(account({ details_submitted: true, charges_enabled: true, payouts_enabled: true }));
    expect((await fields(S.salonId)).payments_enabled).toBe(false);

    await disconnectAccount(acct);
    f = await fields(S.salonId);
    expect(f.stripe_account_id).toBeNull();
    expect(f.payments_enabled).toBe(false);
  });

  it("payment links let a client pay the balance by card", async () => {
    const day = nextWeekday(12);
    const svc = S.svc("Cut & finish");
    const slots = await availableSlots(S.salonId, { date: day.toISODate()!, serviceIds: [svc], staffId: null });
    const res = await createOnlineBooking(S.salonId, {
      serviceIds: [svc], staffId: null, start: slots[0].start, firstName: "Pat", lastName: "Payer", email: "pat@example.com",
      phone: "07700 900456", acceptPolicy: true,
    }, { returnBase: "" });
    await withTenant(S.salonId, null, async (db) => {
      const a = await db.one<{ id: string }>(`SELECT id FROM appointments WHERE ref = $1`, [res.ref]);
      const before = await appointmentBalance(db, a.id);
      expect(before.outstanding).toBeGreaterThan(0);
      const url = await startOnlinePayment(db, {
        appointmentId: a.id, amountPence: before.outstanding, kind: "payment", salonName: "Connect", currency: "GBP",
        stripeAccountId: null, customerEmail: "pat@example.com", returnPath: "/manage/x",
      });
      expect(url).toMatch(/\/pay\/test\//);
    });
    const p = await system.one<{ id: string; appointment_id: string }>(
      `SELECT p.id, p.appointment_id FROM payments p JOIN appointments a ON a.id = p.appointment_id WHERE a.ref = $1 AND p.kind = 'payment'`, [res.ref]);
    await completeOnlinePayment(p.id, "pi_test_link");
    const after = await withTenant(S.salonId, null, (db) => appointmentBalance(db, p.appointment_id));
    expect(after.outstanding).toBe(0);
  });
});
