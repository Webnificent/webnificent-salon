import type { Metadata } from "next";
import { salonBySlug } from "@/core/tenancy/resolve";
import { SalonBookingPage } from "@/components/SalonBookingPage";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const salon = await salonBySlug((await params).slug);
  return salon ? { title: { absolute: `Book online · ${salon.name}` }, description: salon.tagline ?? `Book your next appointment at ${salon.name}.` } : {};
}

export default async function SalonPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <SalonBookingPage salon={await salonBySlug(slug)} basePath={`/${slug}`} />;
}
