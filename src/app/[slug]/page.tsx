import type { Metadata, Viewport } from "next";
import { salonBySlug } from "@/core/tenancy/resolve";
import { SalonBookingPage } from "@/components/SalonBookingPage";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const salon = await salonBySlug((await params).slug);
  if (!salon) return {};
  return {
    title: { absolute: `Book online · ${salon.name}` },
    description: salon.tagline ?? `Book your next appointment at ${salon.name}.`,
    manifest: `/${salon.slug}/manifest.webmanifest`,
    appleWebApp: { capable: true, title: salon.name, statusBarStyle: "default" },
    icons: { apple: `/${salon.slug}/app-icon?size=192` },
  };
}

export async function generateViewport({ params }: { params: Promise<{ slug: string }> }): Promise<Viewport> {
  const salon = await salonBySlug((await params).slug);
  return salon ? { themeColor: salon.brand_color } : {};
}

export default async function SalonPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ from?: string; offer?: string }> }) {
  const { slug } = await params;
  const { from, offer } = await searchParams;
  return <SalonBookingPage salon={await salonBySlug(slug)} basePath={`/${slug}`} referrer={from === "directory" ? "directory" : undefined} offerCode={offer} />;
}
