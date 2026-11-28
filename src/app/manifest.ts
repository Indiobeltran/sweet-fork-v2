import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Sweet Fork Studio",
    short_name: "Sweet Fork",
    description: "Private atelier workspace for The Sweet Fork custom bakery.",
    start_url: "/admin",
    display: "standalone",
    background_color: "#FCFBF9",
    theme_color: "#1F1914",
    icons: [
      {
        src: "/brand/mark-gold.png",
        sizes: "160x134",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/brand/logo-dark.png",
        sizes: "1024x582",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
