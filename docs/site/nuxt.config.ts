import { useNuxt } from "@nuxt/kit";
import { fileURLToPath } from "node:url";

// Shared with `app.baseURL` below and with the `routeRules` redirect targets,
// so the two can never drift out of sync.
//
// The repo was renamed to `insta360-luna-ultra-desktop` (the old
// `luna-ultra-desktop` name now only resolves via a GitHub 301), so this is
// the actual path segment GitHub Pages serves the project site under:
// https://ripwords.github.io/insta360-luna-ultra-desktop/.
const baseURL = "/insta360-luna-ultra-desktop/";

export default defineNuxtConfig({
  // The desktop app at the repo root is the layer: its components,
  // composables, utils and pages are all available here, with no files moved.
  //
  // Note the trailing slash: `pathe`'s `extname()` (used by c12/Nuxt to
  // decide whether an `extends` entry is a directory or a config file)
  // returns "." for a path whose last segment is exactly "..", so a bare
  // `"../.."` gets misclassified as a file and fails to resolve at all
  // ("Cannot find module '../..'"). `"../../"` doesn't hit that code path
  // and resolves correctly. Verified in isolation with plain `pathe`, so
  // this is an upstream `pathe`/`c12` bug, not anything specific to this
  // repo — see task-1-report.md for the full trace.
  extends: ["../../"],

  alias: {
    // Cross-layer `~/...` imports don't work: `~` always resolves against
    // *this app's own* srcDir (docs/site/app), never the layer's, for both
    // types and values. `#layer` points at the layer's srcDir directly, and
    // Nuxt writes it into the generated tsconfig `paths`, so
    // `import { setCameraTransport } from "#layer/utils/transport"` and
    // `import type { CameraTransport } from "#layer/utils/transport"` both
    // resolve and typecheck. Auto-import still covers plain, unqualified
    // references; this alias is for the cases — like an explicit type
    // import in the mock transport — that auto-import doesn't reach.
    "#layer": fileURLToPath(new URL("../../app", import.meta.url)),
  },

  // Nuxt's `css` config array is not layer-aware: the layer's own
  // `css: ["~/assets/css/main.css"]` entry merges verbatim into this app's
  // css list (`@nuxt/schema`'s `$resolve` for `css` only filters to
  // strings, it never absolutizes them), and the generated aggregator
  // template (`css.mjs`) imports each entry as-is. `~` for that virtual
  // module resolves against *this app's* srcDir (docs/site/app), not the
  // layer's (repo root's app/) — so it 404s. Rewrite just that one entry to
  // the real absolute path instead of copying the file.
  hooks: {
    "modules:done"() {
      const nuxt = useNuxt();
      nuxt.options.css = nuxt.options.css.map((entry) =>
        entry === "~/assets/css/main.css"
          ? fileURLToPath(new URL("../../app/assets/css/main.css", import.meta.url))
          : entry,
      );
    },

    // Routes inherited from the desktop-app layer live under /demo/* so they
    // cannot collide with docs routes. Identified by file path: the layer's
    // pages resolve to the repo root's app/pages, not this app's.
    //
    // This only walks the flat top-level array, never `page.children`. That
    // is safe today because all five layer pages (index, camera, gallery,
    // downloads, settings) are flat top-level routes with no nesting — but a
    // future nested layer route would silently stay unprefixed. Revisit with
    // a recursive walk if the layer ever grows nested pages.
    "pages:extend"(pages) {
      const isFromLayer = (file?: string) =>
        !!file && file.includes("/app/pages/") && !file.includes("/docs/site/");

      for (const page of pages) {
        if (!isFromLayer(page.file)) continue;
        page.path = page.path === "/" ? "/demo" : `/demo${page.path}`;
        page.name = page.name ? `demo-${page.name}` : undefined;
        page.meta = { ...page.meta, layout: "demo", robots: "noindex, nofollow" };
      }

      // Nuxt's layer-merge page scan deduplicates the `/` collision between
      // the layer's `app/pages/index.vue` and this app's own
      // `app/pages/index.vue` *before* this hook runs — only this app's
      // index survives into `pages`, so the loop above never sees the
      // layer's index, which only redirects to the camera page. `/demo` is
      // that page itself, so it is added here pointing at the layer's file.
      //
      // No `robots` here unlike the loop above: `layout: "demo"` alone is
      // enough, since it's `app/layouts/demo.vue`'s own `useSeoMeta({ robots:
      // "noindex, nofollow" })` that actually emits the tag (verified there —
      // `nuxt-seo-utils` does not read `page.meta.robots` despite being
      // documented to).
      pages.push({
        name: "demo",
        path: "/demo",
        file: fileURLToPath(new URL("../../app/pages/camera.vue", import.meta.url)),
        meta: { layout: "demo" },
      });
    },
  },

  // The layer's pages hardcode absolute links (`to="/gallery"` etc.) that
  // assume the desktop app's root-level routing. Rather than editing the
  // desktop app (an explicit project decision — the app must not be modified
  // for the docs site's benefit), redirect the unprefixed paths to their
  // /demo equivalents. `/` is deliberately absent: it must stay the landing
  // page, not redirect anywhere.
  //
  // The targets MUST carry the base path. `nuxt generate` bakes these into
  // static meta-refresh stubs and emits the target verbatim — there is no
  // server on GitHub Pages to correct a root-relative one, so `/demo/camera`
  // would 404 while `/insta360-luna-ultra-desktop/demo/camera` resolves. (A root-
  // relative target only "works" under `nuxt preview`'s Nitro server, which
  // silently issues its own corrective redirect — that server doesn't exist
  // in the static-hosting production topology, so it can't be trusted as a
  // verification target here.)
  routeRules: {
    "/camera": { redirect: `${baseURL}demo/camera` },
    "/gallery": { redirect: `${baseURL}demo/gallery` },
    "/downloads": { redirect: `${baseURL}demo/downloads` },
    "/settings": { redirect: `${baseURL}demo/settings` },
  },

  modules: ["@nuxt/content", "@nuxtjs/seo"],

  // The homepage ships its own `SoftwareApplication` graph through
  // `app/components/JsonLd.vue`, so the bundled `nuxt-schema-org` module stays
  // off: it would add a second `<script type="application/ld+json">` tag.
  schemaOrg: false,

  // Both joined the `@nuxtjs/seo` bundle in v6 and are on by default. AI Ready
  // would publish `llms.txt` and a Markdown copy of every page; Skew Protection
  // would make every open tab poll for new deploys.
  aiReady: false,
  skewProtection: false,

  sitemap: {
    // /demo/* is client-rendered app chrome inherited from the desktop-app
    // layer, not prose — keep it out of search results. There is no
    // robots.txt for a project-page baseURL (see the `robots` config below),
    // so this exclusion plus `app/layouts/demo.vue`'s own noindex
    // `useSeoMeta()` call is what actually keeps /demo/* out (not the
    // `robots` field set on layer pages in the `pages:extend` hook above —
    // see that hook's comment on the pushed `/demo` entry: `nuxt-seo-utils`
    // does not read `page.meta.robots`, despite being documented to).
    //
    // Patterns are matched after `@nuxtjs/sitemap` strips `app.baseURL` from
    // each URL, so they are written without it.
    exclude: ["/demo/**"],
  },

  // Every page sets one static `og:image` through `useSeoMeta()` (see
  // `app/pages/index.vue` and `app/pages/docs/[...slug].vue`) pointing at
  // `public/og.png`, so the bundled image generator is off. Left on, it warns
  // that no renderer is installed and copies unused fonts into the output.
  ogImage: false,

  // Without this, @nuxt/content's build-time database probes for a driver
  // and — since `nuxt dev` runs under a Node subprocess even when launched
  // via `bun run`, so `process.versions.bun` is unset there — falls back to
  // an interactive "install better-sqlite3?" prompt that hangs non-TTY runs.
  // Node 24 ships `node:sqlite` natively, so use that instead of adding a
  // native-compiled dependency.
  content: {
    experimental: {
      sqliteConnector: "native",
    },
  },

  // The layer sets `ssr: false` for Tauri. The docs site is the opposite:
  // prose must prerender to static HTML or it cannot rank.
  ssr: true,

  app: {
    baseURL,
    // Every icon here is derived from the desktop app's own `app-icon.png` by
    // `scripts/make-icons.mjs`, so the site's mark can never drift from the
    // app it documents.
    //
    // All hrefs go through `baseURL`: without an explicit tag a browser
    // requests the origin-root `/favicon.ico`, which 404s on a GitHub Pages
    // project site where the file only exists under the base path.
    head: {
      link: [
        { rel: "icon", type: "image/png", sizes: "32x32", href: `${baseURL}favicon-32.png` },
        { rel: "icon", type: "image/png", sizes: "64x64", href: `${baseURL}favicon-64.png` },
        { rel: "apple-touch-icon", sizes: "180x180", href: `${baseURL}apple-touch-icon.png` },
      ],
    },
  },

  // Nitro is supposed to auto-detect GitHub Actions (via the `GITHUB_ACTIONS`
  // env var) and apply the `github_pages` preset itself, which is what
  // actually writes `.nojekyll` into the output — without it, GitHub Pages
  // silently drops any `_`-prefixed directory, which breaks Nuxt's `_nuxt/`
  // asset folder and yields a completely unstyled site. That auto-detection
  // did not fire in this repo's build (confirmed: `.nojekyll` was absent
  // from `.output/public` after a plain `nuxt generate`), so the preset is
  // pinned explicitly instead of relying on it.
  nitro: {
    preset: "github_pages",
    prerender: {
      // Every page's logo links to "/", which renders as `href={baseURL}`. The
      // prerender crawler takes that href for a second route beside "/", and
      // `@nuxtjs/sitemap` then lists it with the base path doubled. Skipping it
      // here is the only place it can still be told apart from the home page:
      // the sitemap's own `exclude` sees both as "/".
      ignore: [(route: string) => route === baseURL],
    },
  },

  // Origin only — no path. `@nuxtjs/seo` combines `site.url` with
  // `app.baseURL` itself; including the path in both produces a
  // doubled-up prefix (`https://ripwords.github.io/insta360-luna-ultra-desktop/insta360-luna-ultra-desktop`)
  // in sitemap.xml and the canonical link tag. Origin-only + baseURL
  // produces the correct single-prefixed URLs.
  site: {
    url: "https://ripwords.github.io",
    name: "Luna Ultra Desktop",
    // GitHub Pages serves every generated route as `<path>/index.html`, so
    // the canonical, non-redirecting URL for e.g. `/docs/install` always
    // carries a trailing slash — a bare `/docs/install` 301s there. Without
    // this, both the canonical `<link>` tag and every sitemap `<loc>` were
    // emitted without the slash, pointing crawlers at a redirect instead of
    // the final URL. This flag (consumed by `site-config-stack`'s URL
    // builder, shared by `@nuxtjs/seo`'s canonical resolver and
    // `@nuxtjs/sitemap`) appends it consistently. `app/pages/docs/[...slug].vue`
    // separately strips the trailing slash before its content-collection
    // lookup — that normalisation is unaffected by this flag (it runs on
    // the incoming request path, not on generated canonical/sitemap URLs),
    // so pages keep resolving correctly.
    trailingSlash: true,
  },

  // @nuxt/robots (bundled by @nuxtjs/seo) refuses to emit a robots.txt for
  // any non-root `app.baseURL` (the trigger is baseURL, not site.url) — a
  // build-time `logger.error` that self-disables robots.txt, not a runtime
  // throw. This is a permanent decision, not a workaround: a GitHub Pages
  // project site can only ever serve `/insta360-luna-ultra-desktop/robots.txt`,
  // which crawlers ignore — only `https://ripwords.github.io/robots.txt`
  // (repo root) is authoritative, and this site doesn't own that path.
  // robots.txt is out of scope for this site.
  robots: {
    robotsTxt: false,
  },

  compatibilityDate: "2026-06-30",
});
