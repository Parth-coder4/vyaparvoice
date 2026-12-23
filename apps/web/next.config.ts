import type { NextConfig } from "next";

const isMobileBuild = process.env.BUILD_TARGET === "mobile";

const nextConfig: NextConfig = {
  output: isMobileBuild ? "export" : "standalone",
  reactStrictMode: true,
  allowedDevOrigins: ["localhost", "127.0.0.1", "10.120.107.220"],
  ...(isMobileBuild
    ? {
        images: { unoptimized: true },
        trailingSlash: true,
      }
    : {
        async rewrites() {
          const apiInternalUrl =
            process.env.API_INTERNAL_URL || "http://localhost:8000/api/:path*";
          return [
            {
              source: "/api/:path*",
              destination: apiInternalUrl,
            },
          ];
        },
      }),
};

export default nextConfig;
