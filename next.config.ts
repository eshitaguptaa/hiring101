import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Single-user, always-fresh dashboard: every page reads live data from SQLite.
  serverExternalPackages: ["better-sqlite3"],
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
