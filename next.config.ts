import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Keep the dev-only indicator away from the sidebar's collapse button (bottom-left).
  devIndicators: { position: "bottom-right" },
};

export default nextConfig;
