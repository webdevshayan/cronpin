import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site-url";

/**
 * sitemap.xml: the landing page. Status pages are per-monitor opt-in and
 * deliberately carry robots noindex meta, so they are never listed here.
 */
export const dynamic = "force-dynamic";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE_URL}/`, changeFrequency: "weekly", priority: 1 },
  ];
}
