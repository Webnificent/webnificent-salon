import { Checkbox, Input, Select, Textarea } from "./ui";

export type CustomerFormValues = {
  first_name?: string; last_name?: string; email?: string | null; phone?: string | null; birthday?: string | null; notes?: string | null;
  allergies?: string | null; tags?: string[]; preferred_staff_id?: string | null; accepts_email_marketing?: boolean; accepts_sms_marketing?: boolean;
  accepts_reminders?: boolean; blocked?: boolean;
};

export function CustomerFields({ c = {}, staff, showBlock }: { c?: CustomerFormValues; staff: { id: string; display_name: string }[]; showBlock?: boolean }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Input label="First name" name="first_name" defaultValue={c.first_name} required />
      <Input label="Last name" name="last_name" defaultValue={c.last_name} />
      <Input label="Email" name="email" type="email" defaultValue={c.email ?? ""} />
      <Input label="Mobile" name="phone" type="tel" defaultValue={c.phone ?? ""} />
      <Input label="Birthday" name="birthday" type="date" defaultValue={c.birthday ?? ""} />
      <Select label="Preferred team member" name="preferred_staff_id" defaultValue={c.preferred_staff_id ?? ""}
        options={[{ value: "", label: "No preference" }, ...staff.map((s) => ({ value: s.id, label: s.display_name }))]} />
      <div className="sm:col-span-2"><Textarea label="Allergies & sensitivities" name="allergies" defaultValue={c.allergies ?? ""} hint="Shown prominently on every appointment." /></div>
      <div className="sm:col-span-2"><Textarea label="Notes & preferences" name="notes" defaultValue={c.notes ?? ""} /></div>
      <div className="sm:col-span-2"><Input label="Tags" name="tags" defaultValue={(c.tags ?? []).join(", ")} hint="Comma separated, e.g. vip, colour, student" /></div>
      <div className="space-y-2 sm:col-span-2">
        <p className="label">Communication consent</p>
        <Checkbox name="accepts_reminders" defaultChecked={c.accepts_reminders ?? true} label="Appointment reminders" />
        <Checkbox name="accepts_email_marketing" defaultChecked={c.accepts_email_marketing} label="Marketing emails" />
        <Checkbox name="accepts_sms_marketing" defaultChecked={c.accepts_sms_marketing} label="Marketing texts" />
        {showBlock && <Checkbox name="blocked" defaultChecked={c.blocked} label="Block online booking" hint="They'll be asked to contact the salon instead." />}
      </div>
    </div>
  );
}
