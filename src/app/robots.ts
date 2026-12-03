import type { MetadataRoute } from "next";

// alphadental.app is the clinic system itself: only its sign-in face is for search engines.
// The product pages live on home.alphadental.app, so its sitemap is named here too.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/api/" },
    sitemap: "https://home.alphadental.app/sitemap.xml",
  };
}
