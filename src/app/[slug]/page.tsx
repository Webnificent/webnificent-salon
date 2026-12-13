import type { Metadata } from "next";
import { salonBySlug } from "@/core/tenancy/resolve";
import { SalonBookingPage } from "@/components/SalonBookingPage";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const salon = await salonBySlug((await params).slug);
  return salon ? { title: { absolute: `Book online · ${salon.name}` }, description: salon.tagline ?? `Book your next appointment at ${salon.name}.` } : {};
}

export default async function SalonPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ from?: string }> }) {
  const { slug } = await params;
  const { from } = await searchParams;
  return <SalonBookingPage salon={await salonBySlug(slug)} basePath={`/${slug}`} referrer={from === "directory" ? "directory" : undefined} />;
}
