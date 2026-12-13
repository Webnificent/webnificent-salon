import Link from "next/link";
import { ActionForm, Submit } from "@/components/ActionForm";
import { Badge, Card, Checkbox, Empty, PageHeader, Stat } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { assertCan } from "@/core/rbac";
import { appUrl } from "@/salon/notifications";
import { fmtDate, money } from "@/salon/time";
import { AUDIENCE_LABEL, audienceCount, describeOffer, type Audience, type Offer } from "@/salon/marketing";
import { saveAutomationsAction, saveOfferAction, sendCampaignAction, toggleOfferAction } from "./actions";

export const metadata = { title: "Marketing" };

export default async function Marketing() {
  const ctx = await requireSalon();
  assertCan(ctx.role, "settings.manage");
  if (!ctx.features.has("marketing")) {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Marketing" />
        <Empty title="Marketing tools are on Business and above" action={ctx.can("billing.manage") ? <Link href="/app/billing" className="btn-primary">See plans</Link> : undefined}>
          Offer codes, email and text campaigns, and automatic &quot;we miss you&quot; and birthday messages that bring clients back.
        </Empty>
      </div>
    );
  }
  const s = ctx.salon;
  const tz = s.timezone;
  const data = await ctx.db(async (db) => {
    const counts = Object.fromEntries(await Promise.all((["all", "lapsed", "recent", "never_booked_online"] as Audience[]).map(async (a) => [a, await audienceCount(db, "email", a, 8)])));
    return {
      offers: await db.query<Offer & { bookings: number; discount: number }>(
        `SELECT o.*, (SELECT count(*) FROM appointments a WHERE a.offer_id = o.id)::int AS bookings,
                (SELECT COALESCE(sum(a.total_pence), 0) FROM appointments a WHERE a.offer_id = o.id AND a.status <> 'cancelled')::int AS discount
           FROM offers o ORDER BY o.active DESC, o.created_at DESC`),
      campaigns: await db.query<{ id: string; name: string; channel: string; audience: Audience; recipients: number; sent_at: Date | null; offer_code: string | null; bookings: number }>(
        `SELECT c.id, c.name, c.channel, c.audience, c.recipients, c.sent_at, o.code AS offer_code,
                (SELECT count(*) FROM appointments a WHERE a.offer_id = c.offer_id AND c.offer_id IS NOT NULL AND a.created_at > c.sent_at)::int AS bookings
           FROM campaigns c LEFT JOIN offers o ON o.id = c.offer_id ORDER BY c.created_at DESC LIMIT 20`),
      counts: counts as Record<Audience, number>,
      sms: await audienceCount(db, "sms", "all"),
      auto: await db.one<{ winback: number; birthday: number }>(
        `SELECT count(*) FILTER (WHERE key = 'winback')::int AS winback, count(*) FILTER (WHERE key = 'birthday')::int AS birthday
           FROM notifications WHERE key IN ('winback','birthday') AND status = 'sent' AND created_at > now() - interval '30 days'`),
    };
  });
  const active = data.offers.filter((o) => o.active);
  const offerSelect = (name: string, value: string | null) => (
    <select name={name} defaultValue={value ?? ""} className="input">
      <option value="">No offer</option>
      {active.map((o) => <option key={o.id} value={o.id}>{o.code}: {describeOffer(o)}</option>)}
    </select>
  );
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader title="Marketing" subtitle="Bring clients back with offers, campaigns and automatic messages. Only clients who said yes to marketing are contacted." />
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Can be emailed" value={data.counts.all} sub="said yes to email offers" />
        <Stat label="Can be texted" value={data.sms} sub={`${s.sms_credits} SMS credits left`} />
        <Stat label="Haven't visited in 8+ weeks" value={data.counts.lapsed} sub="and nothing booked" />
        <Stat label="Automatic messages sent" value={data.auto.winback + data.auto.birthday} sub="last 30 days" />
      </div>

      <Card title="Automatic messages">
        <ActionForm action={saveAutomationsAction} className="space-y-4">
          <div className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-3">
            <div className="sm:col-span-3"><Checkbox name="winback_enabled" defaultChecked={s.winback_enabled} label={<><strong>We miss you</strong>: email clients who haven&apos;t been back for a while and have nothing booked</>} /></div>
            <div><label className="label">After this many weeks</label><input name="winback_weeks" type="number" min={3} max={52} defaultValue={s.winback_weeks} className="input" /></div>
            <div className="sm:col-span-2"><label className="label">Include an offer</label>{offerSelect("winback_offer_id", s.winback_offer_id)}</div>
          </div>
          <div className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-3">
            <div className="sm:col-span-3"><Checkbox name="birthday_enabled" defaultChecked={s.birthday_enabled} label={<><strong>Happy birthday</strong>: email clients on their birthday (when you have it on their record)</>} /></div>
            <div className="sm:col-span-2"><label className="label">Include an offer</label>{offerSelect("birthday_offer_id", s.birthday_offer_id)}</div>
          </div>
          <p className="text-xs text-muted">Sent between 9am and 7pm. Each client gets a &quot;we miss you&quot; email at most once per period and one birthday email a year.</p>
          <Submit>Save automatic messages</Submit>
        </ActionForm>
      </Card>

      <Card title="Offer codes">
        {data.offers.length > 0 && (
          <div className="mb-4 overflow-x-auto"><table className="dtable">
            <thead><tr><th>Code</th><th>Offer</th><th>Valid</th><th className="text-right">Used</th><th /></tr></thead>
            <tbody>{data.offers.map((o) => (
              <tr key={o.id} className={o.active ? "" : "opacity-60"}>
                <td className="font-mono font-semibold">{o.code}</td>
                <td>{describeOffer(o)}{o.new_clients_only && <Badge tone="blue">new clients</Badge>}{o.description && <span className="block text-xs text-muted">{o.description}</span>}</td>
                <td className="whitespace-nowrap text-xs">{o.starts_on || o.ends_on ? `${o.starts_on ? fmtDate(o.starts_on, tz) : "now"} – ${o.ends_on ? fmtDate(o.ends_on, tz) : "no end"}` : "Any time"}</td>
                <td className="text-right">{o.uses}{o.max_uses ? ` / ${o.max_uses}` : ""}{o.bookings > 0 && <span className="block text-xs text-muted">{money(o.discount)} booked</span>}</td>
                <td className="text-right"><ActionForm action={toggleOfferAction}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="active" value={o.active ? "false" : "true"} /><Submit className="btn-ghost btn-sm">{o.active ? "End offer" : "Restart"}</Submit></ActionForm></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <details open={data.offers.length === 0}>
          <summary className="cursor-pointer text-sm font-semibold">+ Create an offer code</summary>
          <ActionForm action={saveOfferAction} resetOnSuccess className="mt-3 grid gap-3 sm:grid-cols-4">
            <div><label className="label">Code</label><input name="code" required className="input uppercase" placeholder="SPRING20" maxLength={24} /></div>
            <div><label className="label">Type</label><select name="kind" className="input"><option value="percent">% off</option><option value="fixed">£ off</option></select></div>
            <div><label className="label">% off</label><input name="percent" type="number" min={1} max={100} className="input" placeholder="20" /></div>
            <div><label className="label">or £ off</label><input name="amount" inputMode="decimal" className="input" placeholder="10.00" /></div>
            <div><label className="label">Minimum spend (£)</label><input name="min_spend" inputMode="decimal" className="input" placeholder="0.00" /></div>
            <div><label className="label">Starts</label><input name="starts_on" type="date" className="input" /></div>
            <div><label className="label">Ends</label><input name="ends_on" type="date" className="input" /></div>
            <div><label className="label">Max uses</label><input name="max_uses" type="number" min={0} className="input" placeholder="Unlimited" /></div>
            <div className="sm:col-span-3"><label className="label">Note (optional)</label><input name="description" className="input" maxLength={200} placeholder="e.g. Spring newsletter" /></div>
            <div className="flex items-end"><Checkbox name="new_clients_only" label="New clients only" /></div>
            <div className="sm:col-span-4"><Submit>Create offer</Submit></div>
          </ActionForm>
          <p className="mt-2 text-xs text-muted">Clients enter the code when booking online. Share a link that fills it in for them: <span className="font-mono">{appUrl()}/{s.slug}?offer=CODE</span></p>
        </details>
      </Card>

      <Card title="Send a campaign">
        <ActionForm action={sendCampaignAction} resetOnSuccess confirm="Send this campaign now? It can't be unsent." className="grid gap-3 sm:grid-cols-4">
          <div className="sm:col-span-2"><label className="label">Campaign name (just for you)</label><input name="name" required className="input" placeholder="e.g. Quiet Tuesdays in March" /></div>
          <div><label className="label">Send by</label><select name="channel" className="input"><option value="email">Email (free)</option><option value="sms">Text (1 credit each)</option></select></div>
          <div><label className="label">Offer</label>{offerSelect("offer_id", null)}</div>
          <div className="sm:col-span-3"><label className="label">Who to</label>
            <select name="audience" className="input">
              {(Object.keys(AUDIENCE_LABEL) as Audience[]).map((a) => <option key={a} value={a}>{AUDIENCE_LABEL[a]} ({data.counts[a]} by email)</option>)}
            </select></div>
          <div><label className="label">&quot;Haven&apos;t visited&quot; weeks</label><input name="lapsed_weeks" type="number" min={3} max={52} defaultValue={8} className="input" /></div>
          <div className="sm:col-span-4"><label className="label">Email subject</label><input name="subject" className="input" maxLength={150} placeholder="A little treat from {{salon}}" /></div>
          <div className="sm:col-span-4"><label className="label">Message</label>
            <textarea name="body" required rows={6} maxLength={3000} className="input" defaultValue={"Hi {{first_name}},\n\nWe've got some free spaces coming up and would love to see you.\n\nUse code {{offer_code}} for {{offer}} when you book: {{booking_url}}\n\n{{salon}}"} /></div>
          <p className="text-xs text-muted sm:col-span-4">You can use {"{{first_name}}"}, {"{{salon}}"}, {"{{booking_url}}"}, {"{{offer_code}}"} and {"{{offer}}"}. An unsubscribe link is added automatically.</p>
          <div className="sm:col-span-4"><Submit pendingText="Sending…">Send now</Submit></div>
        </ActionForm>
      </Card>

      <Card title="Past campaigns">
        {data.campaigns.length === 0 ? <p className="text-sm text-muted">No campaigns sent yet.</p> : (
          <div className="overflow-x-auto"><table className="dtable">
            <thead><tr><th>Sent</th><th>Campaign</th><th>To</th><th className="text-right">Sent to</th><th className="text-right">Bookings with offer</th></tr></thead>
            <tbody>{data.campaigns.map((c) => (
              <tr key={c.id}>
                <td className="whitespace-nowrap">{c.sent_at ? fmtDate(c.sent_at, tz) : "Draft"}</td>
                <td>{c.name} <Badge>{c.channel}</Badge></td>
                <td className="text-xs">{AUDIENCE_LABEL[c.audience]}</td>
                <td className="text-right">{c.recipients}</td>
                <td className="text-right">{c.offer_code ? c.bookings : "—"}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </div>
  );
}
