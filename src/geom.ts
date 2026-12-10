import polygonClipping from "polygon-clipping";

export type Pt = { x: number; y: number };
export type Ring = Pt[];
/** Outer ring, then holes. */
export type Poly = Ring[];
export type Multi = Poly[];

type Pair = [number, number];
type PcMulti = Pair[][][];

const EPS = 1e-8;

export function sub(a: Pt, b: Pt): Pt {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function add(a: Pt, b: Pt): Pt {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function mul(a: Pt, s: number): Pt {
  return { x: a.x * s, y: a.y * s };
}

export function dot(a: Pt, b: Pt): number {
  return a.x * b.x + a.y * b.y;
}

export function len(a: Pt): number {
  return Math.hypot(a.x, a.y);
}

export function norm(a: Pt): Pt {
  const l = len(a);
  if (l < EPS) return { x: 0, y: 0 };
  return { x: a.x / l, y: a.y / l };
}

export function left(a: Pt): Pt {
  return { x: -a.y, y: a.x };
}

export function signedArea(ring: Ring): number {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

export function ringArea(ring: Ring): number {
  return Math.abs(signedArea(ring));
}

export function ensureCCW(ring: Ring): Ring {
  return signedArea(ring) < 0 ? [...ring].reverse() : ring.slice();
}

export function cleanRing(ring: Ring): Ring {
  const out: Ring = [];
  for (const p of ring) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p.x - q.x, p.y - q.y) > 1e-6) out.push(p);
  }
  if (out.length > 1) {
    const a = out[0];
    const b = out[out.length - 1];
    if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) out.pop();
  }
  return out;
}

export function centroid(ring: Ring): Pt {
  const a = signedArea(ring);
  if (Math.abs(a) < EPS) {
    const n = ring.length || 1;
    const s = ring.reduce((acc, p) => add(acc, p), { x: 0, y: 0 });
    return { x: s.x / n, y: s.y / n };
  }
  let x = 0;
  let y = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    const cross = p.x * q.y - q.x * p.y;
    x += (p.x + q.x) * cross;
    y += (p.y + q.y) * cross;
  }
  return { x: x / (6 * a), y: y / (6 * a) };
}

export function pointInRing(p: Pt, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    const hit =
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y + 0) + a.x;
    if (hit) inside = !inside;
  }
  return inside;
}

function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 < EPS) return len(sub(p, a));
  let t = dot(sub(p, a), ab) / l2;
  t = Math.max(0, Math.min(1, t));
  return len(sub(p, add(a, mul(ab, t))));
}

/** Grid search for a point inside the ring, far from the boundary. */
export function poleOfInaccessibility(ring: Ring): Pt {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of ring) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const steps = 24;
  let best: Pt | null = null;
  let bestD = -1;
  for (let iy = 0; iy <= steps; iy++) {
    for (let ix = 0; ix <= steps; ix++) {
      const p = {
        x: minX + ((maxX - minX) * ix) / steps,
        y: minY + ((maxY - minY) * iy) / steps,
      };
      if (!pointInRing(p, ring)) continue;
      let d = Infinity;
      for (let i = 0; i < ring.length; i++) {
        d = Math.min(d, distToSegment(p, ring[i], ring[(i + 1) % ring.length]));
      }
      if (d > bestD) {
        bestD = d;
        best = p;
      }
    }
  }
  return best ?? centroid(ring);
}

export function interiorPoint(ring: Ring): Pt {
  const c = centroid(ring);
  return pointInRing(c, ring) ? c : poleOfInaccessibility(ring);
}

function lineIntersect(o1: Pt, d1: Pt, o2: Pt, d2: Pt): Pt | null {
  const det = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(det) < 1e-9) return null;
  const diff = sub(o2, o1);
  const t = (diff.x * d2.y - diff.y * d2.x) / det;
  return add(o1, mul(d1, t));
}

function isConvex(ring: Ring): boolean {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const prev = sub(ring[i], ring[(i + n - 1) % n]);
    const next = sub(ring[(i + 1) % n], ring[i]);
    const cross = prev.x * next.y - prev.y * next.x;
    if (cross < -1e-6) return false;
  }
  return true;
}

function properHit(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const cross = (p: Pt, q: Pt, r: Pt) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const o1 = cross(a, b, c);
  const o2 = cross(a, b, d);
  const o3 = cross(c, d, a);
  const o4 = cross(c, d, b);
  return o1 * o2 < -1e-10 && o3 * o4 < -1e-10;
}

export function selfIntersects(ring: Ring): boolean {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(i - j) <= 1 || (i === 0 && j === n - 1)) continue;
      if (properHit(ring[i], ring[(i + 1) % n], ring[j], ring[(j + 1) % n])) return true;
    }
  }
  return false;
}

function nearPt(a: Pt, b: Pt): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) < 1e-4;
}

/** Keep edge distances attached to the same corners after forcing CCW order. */
export function alignDistances(ringIn: Ring, distances: number[]): { ring: Ring; distances: number[] } {
  const ring = ensureCCW(ringIn);
  const aligned = ring.map((_, i) => {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    for (let j = 0; j < ringIn.length; j++) {
      const p = ringIn[j];
      const q = ringIn[(j + 1) % ringIn.length];
      if ((nearPt(a, p) && nearPt(b, q)) || (nearPt(a, q) && nearPt(b, p))) return distances[j] ?? 0;
    }
    return 0;
  });
  return { ring, distances: aligned };
}

/**
 * Points inside the ring and at least distances[i] metres inside edge i.
 * This holds for concave outlines. A collapsed result is null.
 */
export function inset(ringIn: Ring, distancesIn: number[]): Multi | null {
  if (ringIn.length < 3 || distancesIn.length !== ringIn.length) return null;
  if (distancesIn.some((d) => !Number.isFinite(d) || d < -EPS)) return null;
  if (selfIntersects(ringIn)) return null;
  const { ring, distances } = alignDistances(ringIn, distancesIn);
  for (let i = 0; i < ring.length; i++) {
    if (len(sub(ring[(i + 1) % ring.length], ring[i])) < 0.05) return null;
  }
  return isConvex(ring) ? insetConvex(ring, distances) : insetConcave(ring, distances);
}

function edgeOutward(a: Pt, b: Pt): Pt {
  const dir = norm(sub(b, a));
  return { x: dir.y, y: -dir.x };
}

function insetConvex(ring: Ring, distances: number[]): Multi | null {
  let region = ringMulti(ring);
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    region = clipHalfPlane(region, a, edgeOutward(a, b), -distances[i]);
    if (multiArea(region) < 1) return null;
  }
  return region;
}

/** Offset each edge, then keep only what is still inside the original outline. */
function insetConcave(ring: Ring, distances: number[]): Multi | null {
  const n = ring.length;
  const lines = ring.map((a, i) => {
    const b = ring[(i + 1) % n];
    const dir = norm(sub(b, a));
    const inward = left(dir);
    return { origin: add(a, mul(inward, distances[i])), dir };
  });
  const out: Ring = [];
  for (let i = 0; i < n; i++) {
    const prev = lines[(i + n - 1) % n];
    const curr = lines[i];
    const hit = lineIntersect(prev.origin, prev.dir, curr.origin, curr.dir);
    if (!hit) return null;
    out.push(hit);
  }
  if (signedArea(out) <= 0 || selfIntersects(out)) return null;
  const kept = intersectMulti(ringMulti(out), ringMulti(ring));
  if (multiArea(kept) < 1) return null;
  return kept;
}

export function scaleAbout(ring: Ring, origin: Pt, s: number): Ring {
  return ring.map((p) => ({
    x: origin.x + (p.x - origin.x) * s,
    y: origin.y + (p.y - origin.y) * s,
  }));
}

export function toPairs(ring: Ring): Pair[] {
  const pairs = ring.map((p) => [p.x, p.y] as Pair);
  const first = pairs[0];
  const last = pairs[pairs.length - 1];
  if (!last || first[0] !== last[0] || first[1] !== last[1]) pairs.push([first[0], first[1]]);
  return pairs;
}

export function fromPairs(ring: Pair[]): Ring {
  const pts = ring.map(([x, y]) => ({ x, y }));
  if (pts.length > 1) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-8) pts.pop();
  }
  return pts;
}

export function multiFromPc(multi: PcMulti): Multi {
  return multi.map((poly) => poly.map(fromPairs)).filter((poly) => poly[0] && poly[0].length >= 3);
}

export function multiArea(multi: Multi): number {
  let sum = 0;
  for (const poly of multi) {
    if (!poly[0]) continue;
    sum += ringArea(poly[0]);
    for (let i = 1; i < poly.length; i++) sum -= ringArea(poly[i]);
  }
  return sum;
}

function asPc(multi: Multi): PcMulti {
  return multi
    .filter((poly) => poly[0] && poly[0].length >= 3)
    .map((poly) => poly.map(toPairs));
}

export function ringMulti(ring: Ring): Multi {
  return [[ensureCCW(ring)]];
}

export function intersectMulti(a: Multi, b: Multi): Multi {
  if (a.length === 0 || b.length === 0) return [];
  return multiFromPc(polygonClipping.intersection(asPc(a), asPc(b)));
}

export function differenceMulti(a: Multi, b: Multi): Multi {
  if (a.length === 0) return [];
  if (b.length === 0) return a;
  return multiFromPc(polygonClipping.difference(asPc(a), asPc(b)));
}

export function unionMulti(parts: Multi[]): Multi {
  let acc: Multi = [];
  for (const part of parts) {
    if (part.length === 0) continue;
    if (acc.length === 0) {
      acc = part;
      continue;
    }
    acc = multiFromPc(polygonClipping.union(asPc(acc), asPc(part)));
  }
  return acc;
}

export function coveredBy(inner: Ring, outer: Ring): boolean {
  const a = ringArea(inner);
  if (a < EPS) return false;
  const hit = intersectMulti(ringMulti(inner), ringMulti(outer));
  return Math.abs(multiArea(hit) - a) <= Math.max(0.05, a * 1e-6);
}

/** Keep the side where dot(p - origin, axis) <= limit. */
export function clipHalfPlane(multi: Multi, origin: Pt, axis: Pt, limit: number): Multi {
  const tangent = left(axis);
  const span = 20000;
  const depth = 20000;
  const boundary = add(origin, mul(axis, limit));
  const inward = mul(axis, -1);
  const rect: Ring = [
    add(boundary, mul(tangent, -span)),
    add(boundary, mul(tangent, span)),
    add(add(boundary, mul(tangent, span)), mul(inward, depth)),
    add(add(boundary, mul(tangent, -span)), mul(inward, depth)),
  ];
  return intersectMulti(multi, ringMulti(rect));
}

export function squareAbout(center: Pt, side: number, edgeDir: Pt): Ring {
  const u = norm(edgeDir);
  const v = left(u);
  const h = side / 2;
  return [
    add(center, add(mul(u, -h), mul(v, -h))),
    add(center, add(mul(u, h), mul(v, -h))),
    add(center, add(mul(u, h), mul(v, h))),
    add(center, add(mul(u, -h), mul(v, h))),
  ];
}
