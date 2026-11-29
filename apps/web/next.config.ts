import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  allowedDevOrigins: ["localhost", "127.0.0.1", "10.120.107.220"],
  async rewrites() {
    const apiInternalUrl = process.env.API_INTERNAL_URL || "http://localhost:8000/api/:path*";
    return [
      {
        source: "/api/:path*",
        destination: apiInternalUrl,
      },
    ];
  },
};

export default nextConfig;
