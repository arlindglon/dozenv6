import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  allowedDevOrigins: [
    "http://21.0.13.116:3000",
    "http://21.0.13.116:81",
    "http://localhost:3000",
    "http://localhost:81",
  ],
};

export default nextConfig;
