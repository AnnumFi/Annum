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
  experimental: { agentUpgrade: false, ...(process.env.BUILD_CPUS ? { cpus: Number(process.env.BUILD_CPUS) } : {}) },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default config;
