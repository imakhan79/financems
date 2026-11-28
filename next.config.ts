import path from "node:path"
import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  // Dev only: let the dev server's scripts load when the app is opened at 127.0.0.1
  // (Next blocks dev assets from origins other than localhost, so the page never hydrates).
  allowedDevOrigins: ["127.0.0.1"],
  // Every page depends on the signed-in user's session, so pages render dynamically.
  // Pin the root: the parent folder has its own package.json/node_modules.
  turbopack: {
    root: path.resolve(__dirname),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
}

export default nextConfig
