/** @type {import('next').NextConfig} */
const nextConfig = {
  // `next dev` would otherwise write an AGENTS.md; this project uses CLAUDE.md
  agentRules: false,
  experimental: { agentUpgrade: false },
  images: {
    unoptimized: true,
  },
  async rewrites() {
    return [
      // Serve the SVG icon at the legacy favicon.ico path browsers auto-request
      { source: '/favicon.ico', destination: '/icon.svg' },
    ];
  },
};

export default nextConfig;
