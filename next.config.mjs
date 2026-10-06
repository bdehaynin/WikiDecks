/**
 * Next.js configuration.
 *
 * @see https://nextjs.org/docs/app/api-reference/config/next-config-js
 */

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,

  /**
   * Card artwork is hot-linked straight from Wikimedia Commons via the
   * Page Summary API, so `next/image` needs to be allowed to optimise those
   * hosts. Without this every card image silently renders unoptimised.
   */
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'upload.wikimedia.org',
        pathname: '/wikipedia/**',
      },
      /*
       * Wikimedia now serves most Page Summary API thumbnails from
       * thumb.wikimedia.org rather than upload.wikimedia.org. Omitting this
       * host silently breaks card artwork.
       */
      {
        protocol: 'https',
        hostname: 'thumb.wikimedia.org',
        pathname: '/wikipedia/**',
      },
      {
        protocol: 'https',
        hostname: 'en.wikipedia.org',
      },
      {
        protocol: 'https',
        hostname: 'commons.wikimedia.org',
      },
    ],
    // Wikimedia thumbnails are already small and CDN-served; re-encoding them
    // costs a lot of build/runtime time for very little benefit.
    unoptimized: true,
  },

  /**
   * Prisma is a native/Node-only dependency and must not be bundled by the
   * server compiler.
   */
  serverExternalPackages: ['@prisma/client', '.prisma/client'],

  eslint: {
    dirs: ['src', 'scripts', 'prisma'],
  },

  env: {
    NEXT_PUBLIC_APP_NAME: 'Wiki Masters: English',
  },
};

export default nextConfig;
