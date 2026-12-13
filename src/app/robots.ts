import type { MetadataRoute } from "next";
import { appUrl } from "@/salon/notifications";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/app", "/admin", "/manage/", "/pay/", "/api/", "/account", "/demo"] },
    sitemap: `${appUrl()}/sitemap.xml`,
  };
}
