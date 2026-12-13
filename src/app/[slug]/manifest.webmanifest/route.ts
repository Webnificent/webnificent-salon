import { salonBySlug } from "@/core/tenancy/resolve";

/**
 * Each salon's booking page installs as its own app on a client's phone ("Add to home screen"),
 * with the salon's name, colour and icon. It opens straight to booking; "My bookings" is one tap away.
 */
export async function GET(_: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const salon = await salonBySlug(slug);
  if (!salon) return new Response("Not found", { status: 404 });
  // home-screen label: as much of the name as fits in about 14 characters
  let short = "";
  for (const w of salon.name.split(/\s+/)) { if ((short ? `${short} ${w}` : w).length > 14) break; short = short ? `${short} ${w}` : w; }
  short ||= salon.name.slice(0, 14);
  const icon = (size: number) => `/${salon.slug}/app-icon?size=${size}`;
  const body = {
    id: `/${salon.slug}`,
    name: salon.name,
    short_name: short,
    description: salon.tagline ?? `Book at ${salon.name}`,
    start_url: `/${salon.slug}?source=app`,
    scope: "/",
    display: "standalone",
    background_color: "#f9fafb",
    theme_color: salon.brand_color,
    icons: [
      { src: icon(192), sizes: "192x192", type: "image/png" },
      { src: icon(512), sizes: "512x512", type: "image/png" },
      { src: icon(512), sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Book an appointment", url: `/${salon.slug}?source=app` },
      { name: "My bookings", url: `/${salon.slug}/account` },
    ],
  };
  return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=3600" } });
}
