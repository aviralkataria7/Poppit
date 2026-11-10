import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Keep the dev-only indicator away from the sidebar's collapse button (bottom-left).
  devIndicators: { position: "bottom-right" },
  // Office scene bundles are read from disk at runtime; make sure they ship with the server.
  outputFileTracingIncludes: {
    "/dashboard": ["./office-studio/**/*.json"],
    "/api/office-scene/**": ["./office-studio/**/*.json"],
    // The in-sandbox browser helper is uploaded from disk (e.g. when "Login now" focuses a tab).
    "/api/agents/tasks/**": ["./lib/sandbox/assets/**"],
  },
};

export default nextConfig;
