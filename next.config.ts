import type { NextConfig } from "next";

// GitHub Codespaces serves the app from *.app.github.dev behind a proxy.
const codespaceOrigins = ["*.app.github.dev", "localhost:3000"];

const nextConfig: NextConfig = {
  // PGlite ships a WASM build of Postgres; keep it out of the server bundle.
  serverExternalPackages: ["@electric-sql/pglite"],
  allowedDevOrigins: ["*.app.github.dev"],
  experimental: {
    serverActions: { allowedOrigins: codespaceOrigins },
  },
};

export default nextConfig;
