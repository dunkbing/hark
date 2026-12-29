// `build.py` writes the pages into public/, and `cf deploy ./public` puts them up.
// A push to main does both (Cloudflare Workers Builds).
export default {
  accountId: "1d0cd88f6dd90d85f9c51317dff386e7",
  worker: {
    name: "hark",
    compatibilityDate: "2026-12-15",
    assets: { htmlHandling: "auto-trailing-slash", notFoundHandling: "404-page" },
    domains: ["hark.dunkbing.dev"],
  },
};
