import type { MetadataRoute } from "next";
import { listedSlugs, directoryCities } from "@/salon/directory";
import { appUrl } from "@/salon/notifications";

export const dynamic = "force-dynamic";

/** Public pages for search engines: home, the salon directory, its towns, and every listed salon. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = appUrl();
  const [salons, cities] = await Promise.all([listedSlugs(), directoryCities()]);
  return [
    { url: `${base}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${base}/salons`, changeFrequency: "daily", priority: 0.9 },
    ...cities.map((c) => ({ url: `${base}/salons?city=${encodeURIComponent(c.city)}`, changeFrequency: "daily" as const, priority: 0.7 })),
    ...salons.map((s) => ({ url: `${base}/${s.slug}`, lastModified: s.updated_at, changeFrequency: "weekly" as const, priority: 0.8 })),
  ];
}
