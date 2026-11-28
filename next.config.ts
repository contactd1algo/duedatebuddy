import type { NextConfig } from "next";

// GitHub Codespaces serves the app from *.app.github.dev behind a proxy.
const codespaceOrigins = ["*.app.github.dev", "localhost:3000"];

const nextConfig: NextConfig = {
  // PGlite ships a WASM build of Postgres; keep it out of the server bundle.
  serverExternalPackages: ["@electric-sql/pglite"],
  allowedDevOrigins: ["*.app.github.dev"],
  experimental: {
    // Photos are downscaled in the browser, but leave room for a large screenshot.
    serverActions: { allowedOrigins: codespaceOrigins, bodySizeLimit: "6mb" },
  },
  // Basic hardening on every page, wherever the app is hosted.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
