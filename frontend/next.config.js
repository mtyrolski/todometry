process.env.NEXT_TELEMETRY_DISABLED = "1";

const androidExport = process.env.TODOIST_ANDROID_EXPORT === "1";
// A live dev server rewrites its route manifest when a page is opened.
// Keep it separate from production builds and installer assets.
const defaultDist = process.env.NODE_ENV === "development" ? ".next-dev" : ".next";
/** @type {import('next').NextConfig} */
module.exports = {
  output: androidExport ? "export" : "standalone",
  distDir: process.env.TODOIST_NEXT_DIST_DIR || defaultDist,
  // TypeScript checking runs through npm run lint; no ESLint toolchain is used.
  eslint: { ignoreDuringBuilds: true },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${process.env.API_URL || "http://127.0.0.1:8000"}/api/:path*`
      }
    ];
  }
};
if (androidExport) delete module.exports.rewrites;
