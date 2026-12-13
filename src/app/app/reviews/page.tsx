import Link from "next/link";
import { ActionForm, Submit } from "@/components/ActionForm";
import { Badge, Card, Checkbox, Empty, PageHeader, Stat } from "@/components/ui";
import { Stars } from "@/components/Stars";
import { requireSalon } from "@/salon/context";
import { assertCan } from "@/core/rbac";
import { fmtDate } from "@/salon/time";
import { hideAction, replyAction, reviewSettingsAction } from "./actions";

export const metadata = { title: "Reviews" };

export default async function Reviews() {
  const ctx = await requireSalon();
  assertCan(ctx.role, "settings.manage");
  const tz = ctx.salon.timezone;
  const { reviews, sum } = await ctx.db(async (db) => ({
    reviews: await db.query<{ id: string; rating: number; comment: string | null; author_name: string; reply: string | null; hidden: boolean; created_at: Date; staff: string | null; customer_id: string | null }>(
      `SELECT r.id, r.rating, r.comment, r.author_name, r.reply, r.hidden, r.created_at, st.display_name AS staff, r.customer_id
         FROM reviews r LEFT JOIN staff st ON st.id = r.staff_id ORDER BY r.created_at DESC LIMIT 200`),
    sum: await db.one<{ rating: number | null; n: number; recent: number; asked: number }>(
      `SELECT round(avg(rating)::numeric, 1)::float AS rating, count(*)::int AS n,
              count(*) FILTER (WHERE created_at > now() - interval '30 days')::int AS recent,
              (SELECT count(*)::int FROM notifications WHERE key = 'review_request' AND status = 'sent' AND created_at > now() - interval '30 days') AS asked
         FROM reviews`),
  }));
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader title="Reviews" subtitle="Verified reviews from clients who completed a visit. They appear on your booking page and in the salon directory." actions={<Link href={`/${ctx.salon.slug}#reviews`} target="_blank" className="btn-secondary">See them on your page ↗</Link>} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Average rating" value={sum.rating ? <span className="flex items-center gap-2">{sum.rating.toFixed(1)} <Stars rating={sum.rating} /></span> : "No reviews yet"} />
        <Stat label="Reviews" value={sum.n} sub={`${sum.recent} in the last 30 days`} />
        <Stat label="Review requests sent" value={sum.asked} sub="last 30 days" />
      </div>
      <Card title="Ask for reviews automatically">
        <ActionForm action={reviewSettingsAction} className="flex flex-wrap items-center gap-3">
          <Checkbox name="review_requests" defaultChecked={ctx.salon.review_requests} label="Email clients a review link 2 hours after their appointment is completed" />
          <Submit className="btn-secondary btn-sm">Save</Submit>
        </ActionForm>
      </Card>
      {reviews.length === 0 ? (
        <Empty title="No reviews yet">When you mark appointments as completed, clients are asked how it went. Their reviews show up here.</Empty>
      ) : (
        <div className="space-y-3">
          {reviews.map((r) => (
            <Card key={r.id}>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Stars rating={r.rating} />
                <span className="font-medium">{r.customer_id ? <Link href={`/app/customers/${r.customer_id}`} className="link">{r.author_name}</Link> : r.author_name}</span>
                {r.staff && <span className="text-muted">with {r.staff}</span>}
                <span className="ml-auto text-xs text-muted">{fmtDate(r.created_at, tz)}</span>
                {r.hidden && <Badge tone="gray">Hidden</Badge>}
              </div>
              {r.comment ? <p className="mt-2 text-sm">{r.comment}</p> : <p className="mt-2 text-sm text-muted">No comment, rating only.</p>}
              <ActionForm action={replyAction} className="mt-3 flex flex-wrap gap-2">
                <input type="hidden" name="id" value={r.id} />
                <input name="reply" defaultValue={r.reply ?? ""} maxLength={1000} placeholder="Write a public reply (optional)" className="input flex-1" aria-label="Reply" />
                <Submit className="btn-secondary btn-sm">{r.reply ? "Update reply" : "Reply"}</Submit>
              </ActionForm>
              <ActionForm action={hideAction} className="mt-2">
                <input type="hidden" name="id" value={r.id} /><input type="hidden" name="hidden" value={r.hidden ? "false" : "true"} />
                <Submit className="btn-ghost btn-sm">{r.hidden ? "Show on my page" : "Hide from my page"}</Submit>
              </ActionForm>
            </Card>
          ))}
          <p className="text-xs text-muted">Hidden reviews still count towards your average, so ratings stay fair for clients.</p>
        </div>
      )}
    </div>
  );
}
