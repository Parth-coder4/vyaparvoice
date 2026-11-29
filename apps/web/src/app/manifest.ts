import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "VyaparVoice Retail ERP",
    short_name: "VyaparVoice",
    description: "Voice-first tactile retail POS for Kirana, Medical, and Electrical stores",
    start_url: "/",
    display: "standalone",
    background_color: "rgb(249, 249, 255)",
    theme_color: "rgb(26, 20, 107)",
    orientation: "portrait",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
