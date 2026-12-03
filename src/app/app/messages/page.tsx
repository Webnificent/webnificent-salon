import { ActionForm, Submit } from "@/components/ActionForm";
import { Badge, Card, Checkbox, Input, PageHeader } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { assertCan } from "@/core/rbac";
import { DEFAULT_TEMPLATES, type TemplateKey } from "@/salon/notifications";
import { fmtDateTime } from "@/salon/time";
import { saveNotificationSettingsAction, saveTemplateAction } from "../settings/actions";

export const metadata = { title: "Messages" };

export default async function Messages() {
  const ctx = await requireSalon();
  assertCan(ctx.role, "settings.manage");
  const s = ctx.salon;
  const { log, custom } = await ctx.db(async (db) => ({
    log: await db.query<{ id: string; key: string; channel: string; to_address: string; status: string; scheduled_for: Date; sent_at: Date | null; error: string | null }>(
      `SELECT id, key, channel, to_address, status, scheduled_for, sent_at, error FROM notifications ORDER BY created_at DESC LIMIT 60`),
    custom: await db.query<{ key: string; channel: string; subject: string | null; body: string; enabled: boolean }>(`SELECT key, channel, subject, body, enabled FROM notification_templates`),
  }));
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader title="Messages" subtitle="Automatic confirmations and reminders to your clients." />
      <Card title="Reminders">
        <ActionForm action={saveNotificationSettingsAction} className="space-y-3">
          <Checkbox name="email_reminders" defaultChecked={s.email_reminders} label="Email reminders" />
          <Checkbox name="sms_reminders" defaultChecked={s.sms_reminders} label={<>Text message reminders <span className="text-muted">({s.sms_credits} credits left)</span></>} hint="One credit per text. Clients who opted out of reminders won't receive them." />
          <div className="max-w-xs"><Input label="Send reminders this many hours before" name="reminder_hours" type="number" min={1} max={168} defaultValue={s.reminder_hours} /></div>
          <Submit>Save</Submit>
        </ActionForm>
      </Card>
      <Card title="Message wording">
        <p className="mb-3 text-xs text-muted">Placeholders: {"{{first_name}} {{salon}} {{date}} {{time}} {{services}} {{ref}} {{manage_url}} {{booking_url}} {{policy}} {{deposit}}"}</p>
        <div className="space-y-2">
          {(Object.keys(DEFAULT_TEMPLATES) as TemplateKey[]).flatMap((key) => (["email", "sms"] as const).filter((ch) => ch === "email" || DEFAULT_TEMPLATES[key].sms).map((ch) => {
            const def = ch === "email" ? DEFAULT_TEMPLATES[key].email : DEFAULT_TEMPLATES[key].sms!;
            const c = custom.find((x) => x.key === key && x.channel === ch);
            return (
              <details key={key + ch} className="rounded-lg border border-line">
                <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm"><span className="font-medium">{DEFAULT_TEMPLATES[key].label}</span><Badge>{ch}</Badge>{c && <Badge tone="brand">customised</Badge>}{c && !c.enabled && <Badge tone="red">off</Badge>}</summary>
                <ActionForm action={saveTemplateAction} className="space-y-2 border-t border-line p-3">
                  <input type="hidden" name="key" value={key} /><input type="hidden" name="channel" value={ch} />
                  {ch === "email" && <input name="subject" className="input" defaultValue={c?.subject ?? def.subject} aria-label="Subject" />}
                  <textarea name="body" className="input min-h-32 font-mono text-xs" defaultValue={c?.body ?? def.body} aria-label="Message" />
                  <Checkbox name="enabled" defaultChecked={c?.enabled ?? true} label="Send this message" />
                  <div className="flex gap-2"><Submit className="btn-secondary btn-sm">Save</Submit>{c && <button name="reset" value="on" className="btn-ghost btn-sm">Reset to default</button>}</div>
                </ActionForm>
              </details>
            );
          }))}
        </div>
      </Card>
      <Card title="Recent messages">
        {log.length === 0 ? <p className="text-sm text-muted">Nothing sent yet.</p> : (
          <div className="overflow-x-auto"><table className="dtable">
            <thead><tr><th>Message</th><th>To</th><th>When</th><th>Status</th></tr></thead>
            <tbody>{log.map((n) => (
              <tr key={n.id}><td>{n.key.replace(/_/g, " ")} <Badge>{n.channel}</Badge></td><td className="text-muted">{n.to_address}</td>
                <td className="whitespace-nowrap text-muted">{fmtDateTime(n.sent_at ?? n.scheduled_for, s.timezone)}</td>
                <td><Badge tone={n.status === "sent" ? "green" : n.status === "queued" ? "blue" : n.status === "failed" ? "red" : "gray"}>{n.status}</Badge>{n.error && <span className="block text-xs text-red-700">{n.error}</span>}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </div>
  );
}
