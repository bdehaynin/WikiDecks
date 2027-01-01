import { GUESSED_ADDRESSES } from './src/lib/guessed-addresses.mjs';

/**
 * Next.js configuration.
 *
 * @see https://nextjs.org/docs/app/api-reference/config/next-config-js
 */

/**
 * Real-money sales are off in Production unless PAYMENTS_ENABLED=true, and
 * off anywhere else when PAYMENTS_ENABLED=false. See src/lib/purchases.ts.
 */
const purchasesPaused = process.env.PAYMENTS_ENABLED
  ? process.env.PAYMENTS_ENABLED !== 'true'
  : process.env.VERCEL_ENV === 'production';

/**
 * Sent with every response. No page is meant to be shown inside another
 * site's frame: a hidden frame could trick a signed-in player into clicking
 * "Accept trade". (Vercel adds Strict-Transport-Security itself.)
 */
const securityHeaders = [
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // No need to tell scanners which framework and version to try.
  poweredByHeader: false,

  /**
   * Titles, descriptions and canonical links go in <head> for every visitor. By default
   * Next.js streams them into <body> for most of them, Google included, and a canonical
   * link found there is ignored.
   */
  htmlLimitedBots: /.*/,

  /**
   * Card artwork is hot-linked straight from Wikimedia Commons via the
   * Page Summary API, so `next/image` needs to be allowed to optimise those
   * hosts. Without this every card image silently renders unoptimised.
   */
  // Read from disk while drawing the preview of a shared card, which the build cannot see.
  outputFileTracingIncludes: {
    '/card/*/opengraph-image': ['./src/assets/fonts/*.ttf', './public/icons/icon-512.png'],
  },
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
    NEXT_PUBLIC_APP_NAME: 'WikiDecks',
    NEXT_PUBLIC_PURCHASES_PAUSED: String(purchasesPaused),
  },

  /**
   * The code every page loads (the layout: menu, bell, providers) in one file instead of some
   * fifteen. Each file is a paid request, and a new visitor's first page asked for 47 of them.
   * No page loads more code for it: they all need the layout anyway.
   */
  webpack(config, { isServer, dev }) {
    const split = config.optimization?.splitChunks;
    if (!isServer && !dev && split && split.cacheGroups) {
      split.cacheGroups.shell = {
        name: 'shell',
        chunks: 'all',
        priority: 35,
        enforce: true,
        test: (module, { chunkGraph }) =>
          module.type.startsWith('javascript/') &&
          [...chunkGraph.getModuleChunksIterable(module)].some(({ name }) => name === 'app/layout'),
      };
    }
    return config;
  },

  /**
   * The home page is ready-made, for everyone. Only an address that says something about the
   * sign-in form (`authLandingUrl`) is drawn by the server.
   */
  async rewrites() {
    return {
      beforeFiles: ['auth', 'callbackUrl', 'error'].map((key) => ({
        source: '/',
        has: [{ type: 'query', key }],
        destination: '/welcome',
      })),
    };
  },

  async redirects() {
    return Object.entries(GUESSED_ADDRESSES).map(([guess, destination]) => ({
      source: `/${guess}`,
      destination,
      // A browser remembers a permanent one for good, even if the page exists one day.
      permanent: false,
    }));
  },

  /**
   * Self-hosted fonts and card textures carry a content hash in their names, so
   * they can be cached for good; a changed file gets a new name.
   */
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      {
        source: '/fonts/:file*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/card-backgrounds/:file*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/audio/:file*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      ...['/img/:path*', '/brand/:path*', '/icons/:path*'].map((source) => ({
        source,
        headers: [{ key: 'Cache-Control', value: 'public, max-age=604800' }],
      })),
    ];
  },
};

export default nextConfig;
