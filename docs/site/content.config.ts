import { defineCollection, defineContentConfig } from "@nuxt/content";
import { defineSitemapSchema } from "@nuxtjs/sitemap/content";
import { z } from "zod";

export default defineContentConfig({
  collections: {
    // `defineSitemapSchema` adds a `sitemap` schema field so `@nuxtjs/sitemap`'s
    // `content:file:afterParse` hook registers each page as an explicit sitemap
    // source (`loc: content.path`). Without it, these pages have no entry in
    // Nuxt's static page-route array (the `/docs/[...slug]` catch-all's `:slug`
    // segment gets filtered out of that source) and are only ever discovered
    // by the Nitro prerender crawler re-visiting links found in rendered HTML.
    docs: defineCollection({
      type: "page",
      source: "docs/**/*.md",
      schema: z.object({ sitemap: defineSitemapSchema() }),
    }),
  },
});
