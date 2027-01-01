import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site-url";

/**
 * robots.txt: the landing page and owner-published /status/[slug] pages are
 * for crawlers (status pages carry their own robots noindex meta when the
 * owner disables them); the dashboard, auth, ping ingest and cron API are
 * machine or account surfaces.
 */
export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api", "/ping", "/monitors", "/login", "/signup"],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
