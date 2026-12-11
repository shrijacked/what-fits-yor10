import proj4 from "proj4";
import {
  type Multi,
  type Pt,
  type Ring,
  ensureCCW,
  intersectMulti,
  multiArea,
  ringArea,
  ringMulti,
  unionMulti,
} from "./geom";

proj4.defs("EPSG:32647", "+proj=utm +zone=47 +datum=WGS84 +units=m +no_defs +type=crs");

export type LngLat = [number, number];

export function toMetric(lng: number, lat: number): Pt {
  const [x, y] = proj4("EPSG:4326", "EPSG:32647", [lng, lat]);
  return { x, y };
}

export function toLngLat(p: Pt): LngLat {
  const [lng, lat] = proj4("EPSG:32647", "EPSG:4326", [p.x, p.y]);
  return [lng, lat];
}

export type ZonePoly = {
  lng: LngLat[];
  metric: Ring;
  holes?: Ring[];
  holesLng?: LngLat[][];
};

type GeoJson = {
  type: string;
  features?: Array<{ geometry: { type: string; coordinates: number[][][] | number[][][][] } }>;
  coordinates?: number[][][] | number[][][][];
};

function polygonsOf(geometry: { type: string; coordinates: number[][][] | number[][][][] }): number[][][][] {
  if (geometry.type === "Polygon") return [geometry.coordinates as number[][][]];
  if (geometry.type === "MultiPolygon") return geometry.coordinates as number[][][][];
  return [];
}

function clockwise(ring: Ring): Ring {
  const ccw = ensureCCW(ring);
  return [...ccw].reverse();
}

function asLngLatRing(ring: number[][]): LngLat[] | null {
  if (ring.length < 3) return null;
  const sample = ring[0];
  const looksLikeLng = Math.abs(sample[0]) <= 180 && Math.abs(sample[1]) <= 90;
  const pts: LngLat[] = ring.map(([a, b]) => (looksLikeLng ? [a, b] : toLngLat({ x: a, y: b })));
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) pts.pop();
  return pts.length >= 3 ? pts : null;
}

export function zonesFromGeoJson(raw: GeoJson): ZonePoly[] {
  const geometries =
    raw.type === "FeatureCollection"
      ? (raw.features ?? []).map((f) => f.geometry)
      : raw.type === "Feature"
        ? [raw as unknown as { type: string; coordinates: number[][][] }]
        : [raw as { type: string; coordinates: number[][][] }];

  const zones: ZonePoly[] = [];
  for (const geometry of geometries) {
    if (!geometry || (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon")) continue;
    for (const polygon of polygonsOf(geometry as { type: string; coordinates: number[][][] | number[][][][] })) {
      const lng = asLngLatRing(polygon[0] ?? []);
      if (!lng) continue;
      const metric = ensureCCW(lng.map(([lo, la]) => toMetric(lo, la)));
      if (ringArea(metric) < 10) continue;
      const holesLng: LngLat[][] = [];
      const holes: Ring[] = [];
      for (const hole of polygon.slice(1)) {
        const holeLng = asLngLatRing(hole);
        if (!holeLng) continue;
        const holeMetric = clockwise(holeLng.map(([lo, la]) => toMetric(lo, la)));
        if (ringArea(holeMetric) < 10) continue;
        holesLng.push(holeLng);
        holes.push(holeMetric);
      }
      zones.push({ lng, metric, holes, holesLng });
    }
  }
  return zones;
}

function withHoles(outer: Ring, holes: Ring[]): Multi {
  return [[ensureCCW(outer), ...holes.map(clockwise)]];
}

/** One shape for every ย.10 subzone, so a plot may cross a subzone line. Holes stay open. */
export function zoneCover(zones: ZonePoly[]): Multi {
  return unionMulti(zones.map((zone) => withHoles(zone.metric, zone.holes ?? [])));
}

export function plotInsideZone(plot: Ring, cover: Multi): boolean {
  const area = ringArea(plot);
  if (!(area > 0) || cover.length === 0) return false;
  const hit = intersectMulti(ringMulti(plot), cover);
  return Math.abs(multiArea(hit) - area) <= Math.max(0.25, area * 1e-4);
}
