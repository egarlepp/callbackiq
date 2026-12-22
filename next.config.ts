import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Native modules must be loaded by Node at runtime, not bundled.
  serverExternalPackages: ["better-sqlite3", "@node-rs/argon2", "transcribe-cpp", "koffi", "sharp", "sherpa-onnx-node"],
  // Local single-user app: never send telemetry or expose source maps.
  productionBrowserSourceMaps: false,
  // CV PDFs and LinkedIn exports are uploaded through server actions (default limit 1 MB).
  experimental: { serverActions: { bodySizeLimit: "21mb" } },
  // Stop another site from framing the app to trick clicks (clickjacking).
  // SAMEORIGIN still lets the app frame its own stored sheets and documents; a
  // file route that must never be framed sets its own stricter frame-ancestors.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }],
      },
    ];
  },
};

export default nextConfig;
