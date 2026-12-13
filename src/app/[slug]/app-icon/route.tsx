import { ImageResponse } from "next/og";
import { salonBySlug } from "@/core/tenancy/resolve";

/** Home-screen icon for a salon's client app: the salon's initial on its brand colour. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const salon = await salonBySlug((await params).slug);
  if (!salon) return new Response("Not found", { status: 404 });
  const size = new URL(req.url).searchParams.get("size") === "512" ? 512 : 192;
  const initials = salon.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: salon.brand_color, color: "white", fontSize: size * 0.42, fontWeight: 700 }}>
        {initials}
      </div>
    ),
    { width: size, height: size, headers: { "Cache-Control": "public, max-age=86400" } },
  );
}
