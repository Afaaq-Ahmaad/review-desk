import type { NextConfig } from 'next';

const config: NextConfig = {
  serverExternalPackages: ['@electric-sql/pglite', 'pg'],
  poweredByHeader: false,
  // `next dev` would write an AGENTS.md into the repository.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
