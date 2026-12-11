import {
  selfIntersects,
  type Multi,
  type Pt,
  type Ring,
  clipHalfPlane,
  differenceMulti,
  interiorPoint,
  intersectMulti,
  multiArea,
  norm,
  ringArea,
  ringMulti,
  scaleAbout,
  squareAbout,
  sub,
} from "./geom";
import {
  type Frontage,
  type OpenSpace,
  type Storey,
  YOR10,
  type BuildingType,
  builtArea,
  legalFootprint,
  openSpace,
  stackStoreys,
  useRules,
} from "./legal";

export type SchemeId = "tower" | "court" | "slab";

export type Scheme = {
  id: SchemeId;
  label: string;
  storeys: Storey[];
  footprint: Multi;
  unclippedArea: number;
  builtArea: number;
  requestedFloors: number;
  requestedArea: number;
  open: OpenSpace;
  farPass: boolean;
  note: string;
};

export type Study = {
  plotArea: number;
  footprint: Multi | null;
  front: Frontage;
  tower: Scheme | null;
  second: Scheme | null;
  envelope: Storey[];
  blocked: string | null;
};

function edgeFrame(plot: Ring, edge: number, roadWidth: number): Frontage {
  const a = plot[edge];
  const b = plot[(edge + 1) % plot.length];
  const edgeDir = norm(sub(b, a));
  const outward = { x: edgeDir.y, y: -edgeDir.x };
  return { origin: a, outward, edgeDir, roadWidth };
}

function passes(open: OpenSpace): boolean {
  return open.osrPass && open.clause33Pass;
}

function makeScheme(
  id: SchemeId,
  label: string,
  footprint: Multi,
  storeys: Storey[],
  plotArea: number,
  requestedFloors: number | null,
  note: string,
): Scheme {
  const unclipped = multiArea(footprint);
  const legal = storeys.length;
  let asked = requestedFloors ?? legal;
  if (!Number.isFinite(asked)) asked = legal;
  asked = Math.floor(asked);
  if (asked < 1) asked = 1;
  const drawn = asked < legal ? storeys.slice(0, asked) : storeys;
  const ground = drawn[0]?.area ?? unclipped;
  const built = builtArea(drawn);
  const floors = drawn.length;
  const requestedArea = asked <= legal ? built : asked * unclipped;
  const open = openSpace(plotArea, ground, drawn);
  return {
    id,
    label,
    footprint,
    unclippedArea: unclipped,
    builtArea: built,
    storeys: drawn,
    requestedFloors: asked,
    requestedArea,
    open,
    farPass: requestedArea <= YOR10.far * plotArea + 1e-4,
    note,
  };
}

function dropUntilOpen(storeys: Storey[], plotArea: number): Storey[] {
  const kept = storeys.slice();
  while (kept.length > 0) {
    const ground = kept[0].area;
    if (passes(openSpace(plotArea, ground, kept))) return kept;
    kept.pop();
  }
  return [];
}

function scaleMulti(multi: Multi, origin: Pt, scale: number): Multi {
  return multi.map((poly) => poly.map((ring) => scaleAbout(ring, origin, scale)));
}

function largestOuter(multi: Multi): Ring | null {
  let best: Ring | null = null;
  let bestArea = 0;
  for (const poly of multi) {
    const ring = poly[0];
    if (!ring) continue;
    const area = ringArea(ring);
    if (area > bestArea) {
      bestArea = area;
      best = ring;
    }
  }
  return best;
}

function towerScheme(
  footprint: Multi,
  front: Frontage,
  floorHeight: number,
  plotArea: number,
  requestedFloors: number | null,
  maxTop: number,
): Scheme | null {
  const outer = largestOuter(footprint);
  if (!outer) return null;
  const origin = interiorPoint(outer);
  const plate = intersectMulti(scaleMulti(footprint, origin, 0.45), footprint);
  if (multiArea(plate) < 1) return null;
  const storeys = dropUntilOpen(stackStoreys(plate, front, floorHeight, plotArea, true, maxTop), plotArea);
  if (storeys.length === 0) return null;
  return makeScheme("tower", "Tower", plate, storeys, plotArea, requestedFloors, "Plate is 45% of the legal footprint, about its interior point.");
}

function courtOrSlab(
  footprint: Multi,
  front: Frontage,
  floorHeight: number,
  plotArea: number,
  requestedFloors: number | null,
  maxTop: number,
): Scheme | null {
  const court = findCourt(footprint, front, floorHeight, plotArea, requestedFloors, maxTop);
  if (court) return court;
  return findSlab(footprint, front, floorHeight, plotArea, requestedFloors, maxTop);
}

function offsetIn(multi: Multi, distance: number): Multi | null {
  let region = multi;
  for (const poly of multi) {
    const ring = poly[0];
    if (!ring) continue;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const edge = sub(b, a);
      if (Math.hypot(edge.x, edge.y) < 0.05) continue;
      const dir = norm(edge);
      const outward = { x: dir.y, y: -dir.x };
      region = clipHalfPlane(region, a, outward, -distance);
      if (multiArea(region) < 1) return null;
    }
  }
  return region;
}

function squareFits(side: number, center: Pt, edgeDir: Pt, eroded: Multi): boolean {
  const hole = ringMulti(squareAbout(center, side, edgeDir));
  const holeArea = multiArea(hole);
  const inside = intersectMulti(hole, eroded);
  return Math.abs(multiArea(inside) - holeArea) <= 0.05;
}

function courtAt(
  side: number,
  footprint: Multi,
  front: Frontage,
  center: Pt,
  floorHeight: number,
  plotArea: number,
  requestedFloors: number | null,
  maxTop: number,
): Scheme | null {
  const hole = ringMulti(squareAbout(center, side, front.edgeDir));
  const plate = differenceMulti(footprint, hole);
  if (multiArea(plate) < 1) return null;
  const storeys = stackStoreys(plate, front, floorHeight, plotArea, true, maxTop);
  if (storeys.length === 0) return null;
  const open = openSpace(plotArea, storeys[0].area, storeys);
  if (!passes(open)) return null;
  return makeScheme(
    "court",
    "Court",
    plate,
    storeys,
    plotArea,
    requestedFloors,
    `A ${side.toFixed(1)} m court, the smallest square that leaves a 6 m bar and passes open space.`,
  );
}

function findCourt(
  footprint: Multi,
  front: Frontage,
  floorHeight: number,
  plotArea: number,
  requestedFloors: number | null,
  maxTop: number,
): Scheme | null {
  const eroded = offsetIn(footprint, 6);
  const outer = largestOuter(footprint);
  if (!eroded || !outer) return null;
  const center = interiorPoint(outer);
  if (!squareFits(0.5, center, front.edgeDir, eroded)) return null;

  let low = 0.5;
  let high = 0.5;
  while (high < 240 && squareFits(Math.min(240, high * 2), center, front.edgeDir, eroded)) {
    high = Math.min(240, high * 2);
  }
  for (let i = 0; i < 12; i++) {
    const mid = (low + high) / 2;
    if (squareFits(mid, center, front.edgeDir, eroded)) low = mid;
    else high = mid;
  }
  const maxFit = Math.floor(low * 2) / 2;
  if (maxFit < 0.5) return null;

  let bestSide = maxFit;
  let lo = 0.5;
  let hi = maxFit;
  for (let i = 0; i < 12 && hi - lo > 0.49; i++) {
    const mid = Math.round(((lo + hi) / 2) * 2) / 2;
    if (mid <= lo || mid >= hi) break;
    if (courtAt(mid, footprint, front, center, floorHeight, plotArea, requestedFloors, maxTop)) {
      bestSide = mid;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return courtAt(bestSide, footprint, front, center, floorHeight, plotArea, requestedFloors, maxTop);
}

function findSlab(
  footprint: Multi,
  front: Frontage,
  floorHeight: number,
  plotArea: number,
  requestedFloors: number | null,
  maxTop: number,
): Scheme | null {
  const outer = largestOuter(footprint);
  if (!outer) return null;
  const origin = interiorPoint(outer);
  for (let step = 0; step <= 13; step++) {
    const scale = 1 - step * 0.05;
    const plate = intersectMulti(scaleMulti(footprint, origin, scale), footprint);
    if (multiArea(plate) < 1) continue;
    const storeys = stackStoreys(plate, front, floorHeight, plotArea, true, maxTop);
    if (storeys.length === 0) continue;
    const open = openSpace(plotArea, storeys[0].area, storeys);
    if (!passes(open)) continue;
    return makeScheme(
      "slab",
      "Slab",
      plate,
      storeys,
      plotArea,
      requestedFloors,
      `No 6 m court fits. The slab uses ${(scale * 100).toFixed(0)}% of the legal footprint so the yard can pass the 30% test.`,
    );
  }
  return null;
}

function emptyStudy(plotArea: number, front: Frontage, blocked: string): Study {
  return { plotArea, footprint: null, front, tower: null, second: null, envelope: [], blocked };
}

export function studyPlot(input: {
  plot: Ring;
  frontEdge: number;
  roadWidth: number;
  floorHeight?: number;
  requestedFloors?: number | null;
  buildingType?: BuildingType;
}): Study {
  const plot = input.plot;
  const plotArea = plot.length >= 3 ? multiArea(ringMulti(plot)) : 0;
  const edge = Math.min(Math.max(input.frontEdge, 0), Math.max(plot.length - 1, 0));
  const front = plot.length >= 2 ? edgeFrame(plot, edge, input.roadWidth) : {
    origin: { x: 0, y: 0 },
    outward: { x: 0, y: -1 },
    edgeDir: { x: 1, y: 0 },
    roadWidth: input.roadWidth,
  };
  if (plot.length > 64) return emptyStudy(plotArea, front, "Keep the outline under 64 corners.");
  if (plot.length < 3 || selfIntersects(plot)) {
    return emptyStudy(plotArea, front, "The outline crosses itself. Redraw it so the edges do not cross.");
  }
  for (let i = 0; i < plot.length; i++) {
    const a = plot[i];
    const b = plot[(i + 1) % plot.length];
    if (Math.hypot(a.x - b.x, a.y - b.y) < 0.2) {
      return emptyStudy(plotArea, front, "One edge is shorter than 20 cm. Pull the corners apart.");
    }
  }
  if (plotArea > 100_000) return emptyStudy(plotArea, front, "This plot is larger than 10 hectares. Draw the actual site.");
  if (!Number.isFinite(input.roadWidth) || input.roadWidth <= 0) {
    return emptyStudy(plotArea, front, "Set a road width above zero.");
  }
  const floorHeight = input.floorHeight ?? YOR10.floorHeightM;
  if (!Number.isFinite(floorHeight) || floorHeight < 2.4 || floorHeight > 6) {
    return emptyStudy(plotArea, front, "Floor height has to be between 2.4 m and 6 m.");
  }
  const rules = useRules(input.buildingType === "house" ? "house" : "condo");
  const footprint = legalFootprint(plot, edge, input.roadWidth, rules);
  if (!footprint) return emptyStudy(plotArea, front, "Setbacks consume the plot.");
  const asked = input.requestedFloors ?? null;
  return {
    plotArea,
    footprint,
    front,
    tower: towerScheme(footprint, front, floorHeight, plotArea, asked, rules.maxTop),
    second: courtOrSlab(footprint, front, floorHeight, plotArea, asked, rules.maxTop),
    envelope: stackStoreys(footprint, front, floorHeight, plotArea, true, rules.maxTop),
    blocked: null,
  };
}

/** A crossing outline is reported before the zone test, even if the bowtie also falls outside the zone. */
export function gateOutline(plot: Ring, insideZone: boolean): "cross" | "zone" | "ok" {
  if (plot.length >= 3 && selfIntersects(plot)) return "cross";
  if (!insideZone) return "zone";
  return "ok";
}

export function clampFloorRequest(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed === "") return 1;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 1) return 1;
  return Math.min(160, Math.floor(value));
}

export function farLimit(plotArea: number): number {
  return YOR10.far * plotArea;
}
