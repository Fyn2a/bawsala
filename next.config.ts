import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Both flags are needed to stop `next dev` from writing an AGENTS.md file into the repository.
  agentRules: false,
  experimental: { agentUpgrade: false },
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
