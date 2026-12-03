import { salonBySlug } from "@/core/tenancy/resolve";
import { SalonBookingPage } from "@/components/SalonBookingPage";

export const dynamic = "force-dynamic";

export default async function Embed({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <SalonBookingPage salon={await salonBySlug(slug)} embed basePath={`/${slug}`} />;
}
