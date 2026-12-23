import type { MetadataRoute } from "next";

export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "VyaparVoice Retail ERP",
    short_name: "VyaparVoice",
    description: "Voice-first tactile retail POS for Kirana, Medical, and Electrical stores",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f9f9ff",
    theme_color: "#1a146b",
    orientation: "portrait",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
