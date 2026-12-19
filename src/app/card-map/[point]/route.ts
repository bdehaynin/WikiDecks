import { parseCardMapPoint, renderCardMapSvg } from '@/lib/card-map';
import { worldCountries } from '@/lib/server/world-map';

/**
 * GET /card-map/<lat>,<lon>.svg: the locator map used as artwork by cards whose article has
 * coordinates but no picture. A URL always draws the same map, so the CDN keeps it for a year
 * and the function runs about once per place.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ point: string }> }) {
  const point = parseCardMapPoint((await params).point);
  if (!point) return new Response('Not found', { status: 404 });
  return new Response(renderCardMapSvg(point, worldCountries()), {
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable',
      // Drawn here from fixed outlines: no scripts, no outside resources.
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
