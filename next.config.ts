import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The dictionary is read at runtime by the enrichment API: ship it with the functions.
  outputFileTracingIncludes: {
    "/api/enrich": ["./data/cedict.txt.gz"],
    "/api/quiz": ["./data/cedict.txt.gz"],
  },
  serverExternalPackages: ["@libsql/client"],
  // The handwriting recogniser's stroke table (~660 KB): let phones keep it for a week.
  async headers() {
    return [
      {
        source: "/hanzi-medians.bin",
        headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" }],
      },
    ];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
