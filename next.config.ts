import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite"],
  async headers() {
    // the consent screen must never be framed (clickjacking)
    return [{ source: "/oauth/authorize", headers: [{ key: "X-Frame-Options", value: "DENY" }, { key: "Content-Security-Policy", value: "frame-ancestors 'none'" }] }];
  },
  experimental: {
    serverActions: { bodySizeLimit: "8mb" },
  },
};

export default config;
