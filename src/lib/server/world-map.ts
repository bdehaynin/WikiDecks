import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import countries50m from 'world-atlas/countries-50m.json';
import { ringsBBox, type CountryShape, type Polygon } from '@/lib/card-map';

let shapes: CountryShape[] | null = null;

/**
 * Natural Earth 1:50m country outlines (public domain, via the world-atlas package), decoded
 * once per server instance. 1:50m keeps islands and coastlines recognisable at card size
 * while the bundled file stays under 1 MB.
 */
export function worldCountries(): readonly CountryShape[] {
  if (shapes) return shapes;
  const topology = countries50m as unknown as Topology<{
    countries: GeometryCollection<{ name?: string }>;
  }>;
  const collection = feature(topology, topology.objects.countries);
  shapes = collection.features.flatMap((country) => {
    const geometry = country.geometry;
    if (!geometry) return [];
    const polygons: Polygon[] =
      geometry.type === 'Polygon'
        ? [geometry.coordinates as unknown as Polygon]
        : geometry.type === 'MultiPolygon'
          ? (geometry.coordinates as unknown as Polygon[])
          : [];
    if (polygons.length === 0) return [];
    return [
      {
        name: country.properties?.name ?? 'Unknown',
        polygons: polygons.map((rings) => ({ rings, bbox: ringsBBox(rings) })),
      },
    ];
  });
  return shapes;
}
