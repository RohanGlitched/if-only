import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "If Only",
    short_name: "If Only",
    description: "Perps that only exist if it happens. Trade the world you believe in.",
    start_url: "/",
    display: "standalone",
    background_color: "#0C1124",
    theme_color: "#0C1124",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
