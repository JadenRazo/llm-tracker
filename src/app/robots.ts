import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/rss";

/** Everything may be read. The file is there to say where the list of pages is. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", allow: "/" }, sitemap: `${siteUrl()}/sitemap.xml` };
}
