import { salonByHost } from "@/core/tenancy/resolve";
import { SalonBookingPage } from "@/components/SalonBookingPage";

export const dynamic = "force-dynamic";

/** Target of the proxy rewrite for verified custom domains (book.salon.co.uk → this page). */
export default async function DomainPage({ params }: { params: Promise<{ host: string }> }) {
  const { host } = await params;
  const salon = await salonByHost(decodeURIComponent(host));
  return <SalonBookingPage salon={salon} basePath={salon ? `/${salon.slug}` : "/"} />;
}
