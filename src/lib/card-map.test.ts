import { describe, expect, it } from 'vitest';
import {
  cardMapFrame,
  cardMapUrl,
  isCardMapUrl,
  locatePoint,
  parseCardMapPoint,
  renderCardMapSvg,
  ringsBBox,
  type CountryShape,
  type Polygon,
} from '@/lib/card-map';

function square(name: string, west: number, south: number, east: number, north: number) {
  const rings: Polygon = [
    [
      [west, south],
      [east, south],
      [east, north],
      [west, north],
      [west, south],
    ],
  ];
  return { name, polygons: [{ rings, bbox: ringsBBox(rings) }] } satisfies CountryShape;
}

describe('cardMapUrl', () => {
  it('rounds to three decimals so one place has one URL', () => {
    expect(cardMapUrl({ lat: 13.616611, lon: 79.275689 })).toBe('/card-map/13.617,79.276.svg');
    expect(cardMapUrl({ lat: -0.0001, lon: -122.4194 })).toBe('/card-map/0.000,-122.419.svg');
  });

  it('refuses points that are not on the map', () => {
    expect(cardMapUrl(null)).toBeNull();
    expect(cardMapUrl({ lat: 91, lon: 0 })).toBeNull();
    expect(cardMapUrl({ lat: 0, lon: Number.NaN })).toBeNull();
  });

  it('round-trips through the route segment', () => {
    const url = cardMapUrl({ lat: -33.8688, lon: 151.2093 })!;
    expect(isCardMapUrl(url)).toBe(true);
    expect(parseCardMapPoint(url.replace('/card-map/', ''))).toEqual({
      lat: -33.869,
      lon: 151.209,
    });
  });

  it('rejects malformed segments', () => {
    for (const segment of ['1,2', '1,2.png', 'a,b.svg', '95,0.svg', '0,181.svg', '1.23456,2.svg'])
      expect(parseCardMapPoint(segment)).toBeNull();
  });
});

describe('locatePoint', () => {
  const shapes = [square('Westland', 0, 0, 10, 10), square('Eastland', 10, 0, 20, 10)];

  it('finds the country and land mass that hold the point', () => {
    expect(locatePoint({ lat: 5, lon: 15 }, shapes)?.country.name).toBe('Eastland');
  });

  it('returns null at sea', () => {
    expect(locatePoint({ lat: 30, lon: 15 }, shapes)).toBeNull();
  });

  it('finds land that wraps across the antimeridian', () => {
    const rings: Polygon = [
      [
        [170, 60],
        [180, 60],
        [-170, 60],
        [-170, 70],
        [180, 70],
        [170, 70],
        [170, 60],
      ],
    ];
    const wrap = { name: 'Farland', polygons: [{ rings, bbox: ringsBBox(rings) }] };
    expect(locatePoint({ lat: 65, lon: -175 }, [wrap])?.country.name).toBe('Farland');
    expect(locatePoint({ lat: 65, lon: 175 }, [wrap])?.country.name).toBe('Farland');
  });
});

describe('cardMapFrame', () => {
  it('frames a small land mass around its centre, padded', () => {
    const frame = cardMapFrame({ lat: 35.1, lon: 25.9 }, [23.5, 34.9, 26.3, 35.7]);
    expect(frame.lon0).toBeCloseTo(24.9);
    expect(frame.heightDeg).toBeGreaterThanOrEqual(3);
  });

  it('centres on the point when the land is too big to show whole', () => {
    expect(cardMapFrame({ lat: 13.6, lon: 79.3 }, [68, 6, 97, 37])).toEqual({
      lat0: 13.6,
      lon0: 79.3,
      heightDeg: 20,
    });
  });
});

describe('renderCardMapSvg', () => {
  it('draws the home country, its neighbours and a dot on the point', () => {
    const svg = renderCardMapSvg({ lat: 5, lon: 5 }, [
      square('Westland', 0, 0, 10, 10),
      square('Eastland', 10, 0, 20, 10),
    ]);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain('aria-label="Location in Westland"');
    expect(svg.match(/<path /g)).toHaveLength(2);
    expect(svg).toContain('<circle');
    expect(svg).not.toMatch(/<script|href=/);
  });

  it('escapes country names', () => {
    const svg = renderCardMapSvg({ lat: 5, lon: 5 }, [square('A<b>"', 0, 0, 10, 10)]);
    expect(svg).toContain('Location in A&#60;b&#62;&#34;');
  });

  it('still draws open sea with a dot', () => {
    const svg = renderCardMapSvg({ lat: 30, lon: -40 }, [square('Far', 100, 0, 110, 10)]);
    expect(svg).not.toContain('<path');
    expect(svg).toContain('<circle');
  });
});
