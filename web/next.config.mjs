/** @type {import('next').NextConfig} */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const config = {
  poweredByHeader: false,
  reactStrictMode: true,
  // no generated agent notes in the workspace
  agentRules: false,
  // BUILD_CPUS caps the build's worker count on a shared machine; unset, Next picks its own
  // a page visited in the last minute opens from memory instead of waiting on the server again; live figures keep
  // updating on the page through the stream
  experimental: { agentUpgrade: false, staleTimes: { dynamic: 60, static: 300 }, ...(process.env.BUILD_CPUS ? { cpus: Number(process.env.BUILD_CPUS) } : {}) },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default config;
