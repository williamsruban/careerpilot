import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // Vercel builds its own serverless bundle; standalone is only for Docker.
  output: process.env.VERCEL ? undefined : 'standalone',
  // The extension zip is assembled from source at request time.
  outputFileTracingIncludes: {
    '/api/extension/download': ['./extension/**/*'],
    '/extension': ['./extension/**/*'],
  },
  serverExternalPackages: [
    'better-sqlite3',
    '@prisma/adapter-better-sqlite3',
    '@prisma/adapter-libsql',
    '@libsql/client',
  ],
  // The floating dev badge sits on top of the rail; keep the console clean.
  devIndicators: false,
  experimental: {
    // The generated Prisma client lives outside `app/`; it is plain TypeScript.
    optimizePackageImports: [],
  },
}

export default nextConfig
