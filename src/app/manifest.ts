import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Webnificent",
    short_name: "Webnificent",
    description: "Run your salon: diary, bookings, clients and payments.",
    start_url: "/app",
    display: "standalone",
    background_color: "#f7f6f9",
    theme_color: "#0e6b6b",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
