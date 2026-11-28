import path from "node:path"
import type { NextConfig } from "next"

const nextConfig: NextConfig = {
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
