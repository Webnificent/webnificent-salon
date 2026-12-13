import Link from "next/link";
import { ActionForm, Submit } from "@/components/ActionForm";
import { Badge, Card, Input, PageHeader } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { assertCan } from "@/core/rbac";
import { appUrl } from "@/salon/notifications";
import { addDomainAction, removeDomainAction, saveBrandingAction, saveListingAction, verifyDomainAction } from "../settings/actions";
import { Checkbox, Textarea } from "@/components/ui";

export const metadata = { title: "Booking site" };

export default async function BookingSite() {
  const ctx = await requireSalon();
  assertCan(ctx.role, "settings.manage");
  const s = ctx.salon;
  const url = `${appUrl()}/${s.slug}`;
  const domains = await ctx.db((db) => db.query<{ id: string; hostname: string; verify_token: string; verified_at: Date | null }>(`SELECT id, hostname, verify_token, verified_at FROM salon_domains ORDER BY created_at`));
  const platformHost = new URL(appUrl()).hostname;
  const fromDirectory = await ctx.db((db) => db.one<{ n: number; newc: number }>(
    `SELECT count(*)::int AS n,
            count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM appointments b WHERE b.customer_id = a.customer_id AND b.created_at < a.created_at))::int AS newc
       FROM appointments a WHERE a.referrer = 'directory' AND a.created_at > now() - interval '30 days'`));
  const iframe = `<iframe src="${appUrl()}/embed/${s.slug}" style="width:100%;min-height:720px;border:0" title="Book with ${s.name}"></iframe>`;
  const button = `<script src="${appUrl()}/widget.js" data-salon="${s.slug}" data-label="Book now" data-color="${s.brand_color}" async></script>`;
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader title="Booking site" subtitle="Your own booking page, widget for your website, and custom domain." actions={<Link href={url} target="_blank" className="btn-secondary">Open booking page ↗</Link>} />
      <Card title="Your booking link">
        <input readOnly value={url} className="input font-mono" aria-label="Booking link" />
        <p className="mt-2 text-xs text-muted">Add it to Instagram, Facebook, TikTok, WhatsApp and your Google Business Profile. Bookings made here are commission-free.</p>
      </Card>
      <Card title={<span className="flex items-center gap-2">Webnificent salon directory {s.listed ? <Badge tone="green">Listed</Badge> : <Badge>Not listed</Badge>}</span>}>
        <p className="mb-3 text-sm text-muted">
          Get found by new clients searching for a salon near them on <Link href="/salons" target="_blank" className="link">{platformHost}/salons</Link>.
          It&apos;s free, and bookings from the directory are commission-free too.
        </p>
        {s.listed && <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Last 30 days: {fromDirectory.n} booking{fromDirectory.n === 1 ? "" : "s"} from the directory, {fromDirectory.newc} from new clients.</p>}
        <ActionForm action={saveListingAction} className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><Checkbox name="listed" defaultChecked={s.listed} label="List my salon in the directory" hint="Only salons taking online bookings are shown." /></div>
          <Input label="Town or city" name="city" defaultValue={s.city ?? ""} placeholder="e.g. Leeds" />
          <div className="sm:col-span-2"><Textarea label="About your salon" name="listing_about" defaultValue={s.listing_about ?? ""} maxLength={600} hint="A few lines for the directory: what you're known for, parking, accessibility." /></div>
          <div className="sm:col-span-2"><Submit>Save listing</Submit></div>
        </ActionForm>
      </Card>
      <Card title="Branding">
        <ActionForm action={saveBrandingAction} className="grid gap-4 sm:grid-cols-2">
          <div><label className="label" htmlFor="brand_color">Brand colour</label><input id="brand_color" type="color" name="brand_color" defaultValue={s.brand_color} className="h-10 w-20 rounded border border-line" /></div>
          <Input label="Logo URL" name="logo_url" defaultValue={s.logo_url ?? ""} placeholder="https://…/logo.png" hint="Square image works best." />
          <div className="sm:col-span-2"><Input label="Tagline" name="tagline" defaultValue={s.tagline ?? ""} placeholder="e.g. Colour specialists in the heart of Leeds" /></div>
          <div className="sm:col-span-2"><Submit>Save branding</Submit></div>
        </ActionForm>
      </Card>
      {ctx.features.has("booking_widget") && (
        <Card title="Add booking to your existing website">
          <p className="mb-2 text-sm font-medium">Option 1: a "Book now" button that opens your booking calendar</p>
          <textarea readOnly className="input h-20 font-mono text-xs" value={button} aria-label="Button code" />
          <p className="mb-2 mt-4 text-sm font-medium">Option 2: embed the full booking calendar on a page</p>
          <textarea readOnly className="input h-20 font-mono text-xs" value={iframe} aria-label="Embed code" />
          <p className="mt-2 text-xs text-muted">Works with WordPress (paste into a Custom HTML block), Wix, Squarespace and any website.</p>
        </Card>
      )}
      <Card title="Custom domain">
        {!ctx.features.has("custom_domain") ? (
          <p className="text-sm">Use your own address, e.g. <span className="font-mono">book.yoursalon.co.uk</span>. Available on Professional and Enterprise. <Link href="/app/billing" className="link">Upgrade</Link></p>
        ) : (
          <div className="space-y-4">
            {domains.map((d) => (
              <div key={d.id} className="rounded-lg border border-line p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold">{d.hostname}</span>
                  {d.verified_at ? <Badge tone="green">Live</Badge> : <Badge tone="amber">Waiting for DNS</Badge>}
                </div>
                {!d.verified_at && (
                  <div className="mt-2 space-y-1 text-xs">
                    <p>Add these DNS records at your domain provider:</p>
                    <p className="font-mono">CNAME &nbsp; {d.hostname} → {platformHost}</p>
                    <p className="font-mono break-all">TXT &nbsp; _webnificent.{d.hostname} → webnificent-verify={d.verify_token}</p>
                  </div>
                )}
                <div className="mt-2 flex gap-2">
                  {!d.verified_at && <ActionForm action={verifyDomainAction}><input type="hidden" name="id" value={d.id} /><Submit className="btn-secondary btn-sm" pendingText="Checking…">Check DNS</Submit></ActionForm>}
                  <ActionForm action={removeDomainAction} confirm="Disconnect this domain?"><input type="hidden" name="id" value={d.id} /><Submit className="btn-ghost btn-sm">Remove</Submit></ActionForm>
                </div>
              </div>
            ))}
            <ActionForm action={addDomainAction} resetOnSuccess className="flex gap-2">
              <input name="hostname" className="input" placeholder="book.yoursalon.co.uk" />
              <Submit className="btn-secondary">Connect</Submit>
            </ActionForm>
          </div>
        )}
      </Card>
    </div>
  );
}
