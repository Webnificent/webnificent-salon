import { cache } from "react";
import { system } from "../db";

export type PublicSalon = {
  id: string; name: string; slug: string; timezone: string; currency: string; brand_color: string;
  logo_url: string | null; tagline: string | null; address: string | null; phone: string | null; email: string | null;
  booking_enabled: boolean; subscription_status: string; trial_ends_at: Date | null; plan_code: string;
  listing_about: string | null; city: string | null;
};

const COLS = `s.id, s.name, s.slug, s.timezone, s.currency, s.brand_color, s.logo_url, s.tagline, s.address, s.phone, s.email,
  s.booking_enabled, s.subscription_status, s.trial_ends_at, s.plan_code, s.listing_about, s.city`;

/** Tenant resolution for public pages: path slug, e.g. /sarahshair */
export const salonBySlug = cache(async (slug: string) => {
  if (!/^[a-z0-9-]{3,48}$/i.test(slug)) return null;
  return system.maybe<PublicSalon>(`SELECT ${COLS} FROM salons s WHERE s.slug = $1`, [slug]);
});

/** Tenant resolution for custom domains, e.g. book.sarahshair.co.uk (must be verified). */
export const salonByHost = cache(async (host: string) => {
  const h = host.toLowerCase().split(":")[0];
  return system.maybe<PublicSalon>(
    `SELECT ${COLS} FROM salon_domains d JOIN salons s ON s.id = d.salon_id WHERE d.hostname = $1 AND d.verified_at IS NOT NULL`, [h],
  );
});

export function isPlatformHost(host: string | null) {
  if (!host) return true;
  const h = host.toLowerCase().split(":")[0];
  const list = (process.env.PLATFORM_HOSTS ?? "localhost").split(",").map((x) => x.trim().toLowerCase());
  const app = process.env.APP_URL ? new URL(process.env.APP_URL).hostname : null;
  return list.includes(h) || h === app || h.endsWith(".vercel.app");
}

export const RESERVED_SLUGS = new Set([
  "app", "admin", "api", "login", "logout", "signup", "register", "account", "book", "embed", "pricing", "about",
  "help", "support", "terms", "privacy", "reset-password", "forgot-password", "static", "assets", "_next", "pay",
  "manage", "widget", "demo", "www", "mail", "blog", "status", "webnificent", "dashboard", "portal", "salons", "unsubscribe", "offline.html", "sw.js", "sitemap.xml", "robots.txt", "favicon.ico",
]);
