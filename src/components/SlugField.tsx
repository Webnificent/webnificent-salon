"use client";

import { useState } from "react";

export function SalonNameAndSlug({ host }: { host: string }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [touched, setTouched] = useState(false);
  const auto = (v: string) => v.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").replace(/[\s_]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return (
    <>
      <div>
        <label className="label" htmlFor="salonName">Salon name</label>
        <input id="salonName" name="salonName" className="input" required value={name}
          onChange={(e) => { setName(e.target.value); if (!touched) setSlug(auto(e.target.value)); }} />
      </div>
      <div>
        <label className="label" htmlFor="slug">Your booking address</label>
        <div className="flex items-center rounded-lg border border-line bg-white focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20">
          <span className="pl-3 text-sm text-muted">{host}/</span>
          <input id="slug" name="slug" className="w-full rounded-r-lg bg-transparent px-1 py-2 text-sm outline-none" required pattern="[a-z0-9][a-z0-9\-]{1,46}[a-z0-9]"
            value={slug} onChange={(e) => { setTouched(true); setSlug(auto(e.target.value)); }} />
        </div>
        <p className="mt-1 text-xs text-muted">Clients book here. You can also connect your own domain later.</p>
      </div>
    </>
  );
}
