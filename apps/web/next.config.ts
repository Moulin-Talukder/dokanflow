import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';
import { securityHeaders } from './src/lib/security-headers';

// The monorepo keeps one .env at the repo root; Next only reads apps/web/.env*.
// Variables already set (CI, deployment builds) take precedence.
const rootEnvFile = resolve(process.cwd(), '../../.env');
if (existsSync(rootEnvFile)) {
  process.loadEnvFile(rootEnvFile);
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  output: 'standalone',
  // The images are small, fixed files. Without the optimizer there is no public endpoint
  // that decodes images, and the server needs no native module (sharp).
  images: { unoptimized: true },
  headers: () =>
    Promise.resolve([
      {
        source: '/:path*',
        headers: securityHeaders({
          apiUrl: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api',
          development: process.env.NODE_ENV === 'development',
        }),
      },
    ]),
};

export default nextConfig;
