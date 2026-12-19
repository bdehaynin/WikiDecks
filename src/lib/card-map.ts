/**
 * Locator-map artwork for cards whose article has coordinates but no picture.
 *
 * A card's `imageUrl` points at `/card-map/<lat>,<lon>.svg`, which WikiDecks draws itself from
 * bundled Natural Earth outlines (public domain): no map tiles, no third-party service, and
 * nothing extra to store, because the coordinates travel in the URL. The map frames the land
 * mass that holds the place, like Wikipedia's "Location within …" maps, with a red dot on it.
 */

/** Path prefix of the map route (`src/app/card-map/[point]/route.ts`). */
export const CARD_MAP_PATH = '/card-map/';

/** Same proportions as the card's artwork area (5:7 card, art on the top 45%). */
export const CARD_MAP_WIDTH = 400;
export const CARD_MAP_HEIGHT = 252;

/** Frame heights, in degrees of latitude. */
const MIN_FRAME_DEG = 3;
const MAX_FRAME_DEG = 20;
/** Frame for a point at sea or on land too small for the outlines. */
const OPEN_FRAME_DEG = 30;
/** Room left around the land mass that holds the point. */
const FRAME_PADDING = 1.25;

export interface GeoPoint {
  lat: number;
  lon: number;
}

/** One outer ring and its holes, as [lon, lat] pairs. */
export type Polygon = ReadonlyArray<ReadonlyArray<readonly [number, number]>>;

export interface CountryShape {
  name: string;
  polygons: ReadonlyArray<{ rings: Polygon; bbox: BBox }>;
}

/** [west, south, east, north] in degrees. */
export type BBox = readonly [number, number, number, number];

function roundCoordinate(value: number): string {
  // Three decimals (~100 m) keep one URL, and one cached map, per place.
  const fixed = value.toFixed(3);
  return fixed === '-0.000' ? '0.000' : fixed;
}

export function isValidGeoPoint(point: GeoPoint): boolean {
  return (
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lon) &&
    Math.abs(point.lat) <= 90 &&
    Math.abs(point.lon) <= 180
  );
}

/** The artwork URL for a place, or null for coordinates that are not on Earth's map. */
export function cardMapUrl(point: GeoPoint | null | undefined): string | null {
  if (!point || !isValidGeoPoint(point)) return null;
  return `${CARD_MAP_PATH}${roundCoordinate(point.lat)},${roundCoordinate(point.lon)}.svg`;
}

/** Reads the `<lat>,<lon>.svg` route segment; null for anything else. */
export function parseCardMapPoint(segment: string): GeoPoint | null {
  const match = /^(-?\d{1,2}(?:\.\d{1,3})?),(-?\d{1,3}(?:\.\d{1,3})?)\.svg$/.exec(segment);
  if (!match) return null;
  const point = { lat: Number(match[1]), lon: Number(match[2]) };
  return isValidGeoPoint(point) ? point : null;
}

export function isCardMapUrl(url: string | null | undefined): boolean {
  return Boolean(url && url.startsWith(CARD_MAP_PATH));
}

export function ringsBBox(rings: Polygon): BBox {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const ring of rings)
    for (const [lon, lat] of ring) {
      if (lon < west) west = lon;
      if (lon > east) east = lon;
      if (lat < south) south = lat;
      if (lat > north) north = lat;
    }
  return [west, south, east, north];
}

function inBBox(point: GeoPoint, [west, south, east, north]: BBox): boolean {
  return point.lon >= west && point.lon <= east && point.lat >= south && point.lat <= north;
}

/** Even-odd ray casting; holes count, so a lake is not "in" the country around it. */
function inRings(point: GeoPoint, rings: Polygon): boolean {
  let inside = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]!;
      const [xj, yj] = ring[j]!;
      if (
        yi > point.lat !== yj > point.lat &&
        point.lon < ((xj - xi) * (point.lat - yi)) / (yj - yi) + xi
      )
        inside = !inside;
    }
  return inside;
}

/** The country and the land mass (one polygon of it) that hold the point. */
export function locatePoint(
  point: GeoPoint,
  countries: readonly CountryShape[],
): { country: CountryShape; bbox: BBox } | null {
  for (const country of countries)
    for (const polygon of country.polygons)
      if (polygon.bbox[2] - polygon.bbox[0] > 180) {
        // Spans the antimeridian: test it unwrapped around the point.
        const rings = polygon.rings.map((ring) => placeRing(ring, polygon.bbox, point.lon));
        const bbox = ringsBBox(rings);
        if (inBBox(point, bbox) && inRings(point, rings)) return { country, bbox };
      } else if (inBBox(point, polygon.bbox) && inRings(point, polygon.rings))
        return { country, bbox: polygon.bbox };
  return null;
}

interface Frame {
  /** Centre of the map, degrees. */
  lat0: number;
  lon0: number;
  /** Degrees of latitude shown top to bottom. */
  heightDeg: number;
}

/**
 * Frames the land mass around the point, padded. One too big to fit (India, Russia, a
 * continent) is shown as a fixed window centred on the point instead, so the dot never
 * lands on the edge of a map that is mostly elsewhere.
 */
export function cardMapFrame(point: GeoPoint, land: BBox | null): Frame {
  if (!land) return { lat0: point.lat, lon0: point.lon, heightDeg: OPEN_FRAME_DEG };
  const [west, south, east, north] = land;
  const lat0 = (south + north) / 2;
  const scaleX = Math.cos((lat0 * Math.PI) / 180) || 1e-6;
  const aspect = CARD_MAP_WIDTH / CARD_MAP_HEIGHT;
  const needed = Math.max(north - south, ((east - west) * scaleX) / aspect) * FRAME_PADDING;
  if (needed > MAX_FRAME_DEG) return { lat0: point.lat, lon0: point.lon, heightDeg: MAX_FRAME_DEG };
  return { lat0, lon0: (west + east) / 2, heightDeg: Math.max(needed, MIN_FRAME_DEG) };
}

/**
 * Equirectangular, scaled at the frame's centre latitude: true enough at this size.
 * Longitudes arrive already moved next to the frame (`placeRing`).
 */
function projector(frame: Frame) {
  const scale = CARD_MAP_HEIGHT / frame.heightDeg;
  const scaleX = scale * Math.cos((Math.max(-80, Math.min(80, frame.lat0)) * Math.PI) / 180);
  return (lon: number, lat: number): [number, number] => [
    CARD_MAP_WIDTH / 2 + (lon - frame.lon0) * scaleX,
    CARD_MAP_HEIGHT / 2 - (lat - frame.lat0) * scale,
  ];
}

/** The shift (0 or ±360) that brings a span of longitudes nearest the frame's centre. */
function antimeridianShift(west: number, east: number, lon0: number): number {
  const middle = (west + east) / 2 - lon0;
  return middle > 180 ? -360 : middle < -180 ? 360 : 0;
}

/**
 * A ring that crosses the antimeridian inside itself (Russia reaching Chukotka) jumps from
 * 180 to -180. Unwrapping it point by point keeps it in one piece; it is then moved whole.
 */
function placeRing(
  ring: ReadonlyArray<readonly [number, number]>,
  bbox: BBox,
  lon0: number,
): Array<[number, number]> {
  if (bbox[2] - bbox[0] <= 180) {
    const shift = antimeridianShift(bbox[0], bbox[2], lon0);
    return ring.map(([lon, lat]) => [lon + shift, lat]);
  }
  const unwrapped: Array<[number, number]> = [];
  let previous: number | null = null;
  let west = Infinity;
  let east = -Infinity;
  for (const [lon, lat] of ring) {
    let value = lon;
    if (previous !== null) {
      while (value - previous > 180) value -= 360;
      while (value - previous < -180) value += 360;
    }
    previous = value;
    if (value < west) west = value;
    if (value > east) east = value;
    unwrapped.push([value, lat]);
  }
  const shift = antimeridianShift(west, east, lon0);
  return unwrapped.map(([lon, lat]) => [lon + shift, lat]);
}

/** SVG path data for the polygons that reach the frame; empty when none do. */
function pathData(
  polygons: CountryShape['polygons'],
  project: (lon: number, lat: number) => [number, number],
  lon0: number,
): string {
  const margin = 40;
  let d = '';
  for (const polygon of polygons) {
    const rings = polygon.rings.map((ring) => placeRing(ring, polygon.bbox, lon0));
    const [west, south, east, north] = ringsBBox(rings);
    const [x1, y1] = project(west, north);
    const [x2, y2] = project(east, south);
    if (
      Math.max(x1, x2) < -margin ||
      Math.min(x1, x2) > CARD_MAP_WIDTH + margin ||
      Math.max(y1, y2) < -margin ||
      Math.min(y1, y2) > CARD_MAP_HEIGHT + margin
    )
      continue;
    for (const ring of rings) {
      const clipped = clipToFrame(ring.map(([lon, lat]) => project(lon, lat)));
      let ringPath = '';
      let count = 0;
      let lastX = NaN;
      let lastY = NaN;
      for (const [x, y] of clipped) {
        // Points under a pixel apart add bytes, not shape.
        if (Math.abs(x - lastX) < 0.8 && Math.abs(y - lastY) < 0.8) continue;
        ringPath += `${count === 0 ? 'M' : 'L'}${Math.round(x * 10) / 10} ${Math.round(y * 10) / 10}`;
        lastX = x;
        lastY = y;
        count += 1;
      }
      if (count > 2) d += `${ringPath}Z`;
    }
  }
  return d;
}

/** Just outside the visible map, so clipped edges and their strokes stay out of view. */
const CLIP_MARGIN = 4;

/**
 * Sutherland-Hodgman clipping to the frame. A big country is drawn only where it shows,
 * which keeps a map a few kilobytes instead of the whole coastline of India or Russia.
 */
function clipToFrame(points: ReadonlyArray<[number, number]>): Array<[number, number]> {
  const edges: Array<{
    inside: (p: [number, number]) => boolean;
    cut: (a: [number, number], b: [number, number]) => [number, number];
  }> = [
    { inside: ([x]) => x >= -CLIP_MARGIN, cut: (a, b) => atX(a, b, -CLIP_MARGIN) },
    {
      inside: ([x]) => x <= CARD_MAP_WIDTH + CLIP_MARGIN,
      cut: (a, b) => atX(a, b, CARD_MAP_WIDTH + CLIP_MARGIN),
    },
    { inside: ([, y]) => y >= -CLIP_MARGIN, cut: (a, b) => atY(a, b, -CLIP_MARGIN) },
    {
      inside: ([, y]) => y <= CARD_MAP_HEIGHT + CLIP_MARGIN,
      cut: (a, b) => atY(a, b, CARD_MAP_HEIGHT + CLIP_MARGIN),
    },
  ];
  let output: Array<[number, number]> = [...points];
  for (const edge of edges) {
    const input = output;
    output = [];
    for (let i = 0; i < input.length; i += 1) {
      const current = input[i]!;
      const previous = input[(i + input.length - 1) % input.length]!;
      if (edge.inside(current)) {
        if (!edge.inside(previous)) output.push(edge.cut(previous, current));
        output.push(current);
      } else if (edge.inside(previous)) output.push(edge.cut(previous, current));
    }
    if (output.length === 0) break;
  }
  return output;
}

function atX([x1, y1]: [number, number], [x2, y2]: [number, number], x: number): [number, number] {
  return [x, y1 + ((y2 - y1) * (x - x1)) / (x2 - x1)];
}

function atY([x1, y1]: [number, number], [x2, y2]: [number, number], y: number): [number, number] {
  return [x1 + ((x2 - x1) * (y - y1)) / (y2 - y1), y];
}

function escapeXml(text: string): string {
  return text.replace(/[<>&"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

const COLORS = {
  sea: '#c6e3f0',
  land: '#e4e0d6',
  home: '#fbf8ea',
  border: '#9a9a8e',
  dot: '#d7263d',
};

/** A self-contained SVG locator map, sized like card artwork. */
export function renderCardMapSvg(point: GeoPoint, countries: readonly CountryShape[]): string {
  const located = locatePoint(point, countries);
  const frame = cardMapFrame(point, located?.bbox ?? null);
  const project = projector(frame);

  const others = countries.filter((country) => country !== located?.country);
  const land = others.map((country) => pathData(country.polygons, project, frame.lon0)).join('');
  const home = located ? pathData(located.country.polygons, project, frame.lon0) : '';
  const [x, y] = project(point.lon, point.lat);
  const label = located ? `Location in ${located.country.name}` : 'Location map';

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CARD_MAP_WIDTH} ${CARD_MAP_HEIGHT}" width="${CARD_MAP_WIDTH}" height="${CARD_MAP_HEIGHT}" role="img" aria-label="${escapeXml(label)}">`,
    `<rect width="100%" height="100%" fill="${COLORS.sea}"/>`,
    land
      ? `<path d="${land}" fill="${COLORS.land}" stroke="${COLORS.border}" stroke-width="0.7" stroke-linejoin="round" fill-rule="evenodd"/>`
      : '',
    home
      ? `<path d="${home}" fill="${COLORS.home}" stroke="${COLORS.border}" stroke-width="1" stroke-linejoin="round" fill-rule="evenodd"/>`
      : '',
    `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="24" fill="${COLORS.dot}" fill-opacity="0.2"/>`,
    `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="10" fill="${COLORS.dot}" stroke="#fff" stroke-width="3.5"/>`,
    '</svg>',
  ].join('');
}
