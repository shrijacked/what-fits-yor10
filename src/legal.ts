import {
  type Multi,
  type Pt,
  type Ring,
  clipHalfPlane,
  inset,
  multiArea,
  ringArea,
  ringMulti,
  selfIntersects,
} from "./geom";

/** Bangkok Comprehensive Plan B.E. 2556, zone ย.10. Ordinance B.E. 2569 did not change these ratios. */
export const YOR10 = {
  code: "ย.10",
  name: "High-density residential",
  far: 8,
  osr: 0.04,
  largestFloorOpen: 0.3,
  permeableOfYard: 0.5,
  sideSetbackM: 3,
  floorHeightM: 3.2,
} as const;

export type BuildingType = "condo" | "house";

export function useRules(type: BuildingType): { over8: boolean; side: number; maxTop: number } {
  if (type === "house") return { over8: false, side: 2, maxTop: 8 };
  return { over8: true, side: 3, maxTop: Number.POSITIVE_INFINITY };
}

export const SIDE_SETBACK_NOTE =
  "Side and rear are 3 m. Clause 50 gives that distance for a building over 9 m and under 23 m. Above 23 m the same 3 m is an assumption: the clause states no larger distance.";

/**
 * Distance from the plot edge to the building face.
 * Tall buildings use Ministerial Regulation 55, clause 41, second paragraph.
 * The centerline is half the road width outside the clicked edge.
 */
export function frontSetbackDetail(type: BuildingType, frontM: number, roadWidthM: number): string {
  const metres = frontM.toFixed(2);
  if (type === "house") {
    const lead = `${metres} m. A house kept at or under 8 m does not use the tall-building front setback.`;
    if (roadWidthM < 6) {
      return `${lead} On a road under 6 m, clause 41's first sentence requires 3 m from the centerline.`;
    }
    return `${lead} On a road of 6 m or more, clause 41's first sentence requires none.`;
  }
  return `${metres} m from the clicked edge. Clause 41, building over 8 m, road ${roadWidthM.toFixed(1)} m.`;
}

export function frontSetbackM(roadWidthM: number, over8m: boolean): number {
  if (!(roadWidthM > 0)) return 0;
  if (!over8m) {
    if (roadWidthM < 6) return Math.max(0, 3 - roadWidthM / 2);
    return 0;
  }
  if (roadWidthM < 10) return Math.max(0, 6 - roadWidthM / 2);
  if (roadWidthM <= 20) return roadWidthM / 10;
  return 2;
}

export type Frontage = {
  origin: Pt;
  outward: Pt;
  edgeDir: Pt;
  roadWidth: number;
};

/** Clause 44: height is at most twice the distance to the far side of the road. */
export function distanceToFarLine(front: Frontage, p: Pt): number {
  const signedOut =
    (p.x - front.origin.x) * front.outward.x + (p.y - front.origin.y) * front.outward.y;
  return front.roadWidth - signedOut;
}

export function heightCapAt(front: Frontage, p: Pt): number {
  return 2 * distanceToFarLine(front, p);
}

export function clipUnderHeight(footprint: Multi, front: Frontage, topM: number): Multi {
  const limit = front.roadWidth - topM / 2;
  return clipHalfPlane(footprint, front.origin, front.outward, limit);
}

export type Storey = {
  geom: Multi;
  area: number;
  base: number;
  top: number;
};

const MAX_STOREYS = 160;

export function stackStoreys(
  footprint: Multi,
  front: Frontage,
  floorHeight: number,
  plotArea: number,
  respectFar: boolean,
  maxTop = Number.POSITIVE_INFINITY,
): Storey[] {
  const uncut = multiArea(footprint);
  if (uncut < 1) return [];
  const storeys: Storey[] = [];
  let gfa = 0;
  for (let i = 0; i < MAX_STOREYS; i++) {
    const top = (i + 1) * floorHeight;
    if (top > maxTop + 1e-6) break;
    const geom = clipUnderHeight(footprint, front, top);
    const area = multiArea(geom);
    if (area < 1) break;
    if (respectFar && gfa + area > YOR10.far * plotArea + 1e-4) break;
    storeys.push({ geom, area, base: i * floorHeight, top });
    gfa += area;
  }
  return storeys;
}

export function builtArea(storeys: Storey[]): number {
  return storeys.reduce((s, fl) => s + fl.area, 0);
}

export function largestPlate(storeys: Storey[]): number {
  return storeys.reduce((m, fl) => Math.max(m, fl.area), 0);
}

export type OpenSpace = {
  yard: number;
  requiredOsr: number;
  requiredClause33: number;
  permeable: number;
  osrPass: boolean;
  clause33Pass: boolean;
};

export function openSpace(plotArea: number, groundArea: number, storeys: Storey[]): OpenSpace {
  const yard = Math.max(0, plotArea - groundArea);
  const gfa = builtArea(storeys);
  const requiredOsr = YOR10.osr * gfa;
  const requiredClause33 = YOR10.largestFloorOpen * largestPlate(storeys);
  return {
    yard,
    requiredOsr,
    requiredClause33,
    permeable: yard * YOR10.permeableOfYard,
    osrPass: yard + 1e-4 >= requiredOsr,
    clause33Pass: yard + 1e-4 >= requiredClause33,
  };
}

export function legalFootprint(
  plot: Ring,
  frontEdge: number,
  roadWidth: number,
  rules = useRules("condo"),
): Multi | null {
  const n = plot.length;
  if (frontEdge < 0 || frontEdge >= n) return null;
  if (selfIntersects(plot)) return null;
  const front = frontSetbackM(roadWidth, rules.over8);
  const distances = plot.map((_, i) => (i === frontEdge ? front : rules.side));
  return inset(plot, distances);
}

export function plotAreaOf(plot: Ring): number {
  return ringArea(plot);
}

export function envelopeStoreys(footprint: Ring, front: Frontage, floorHeight: number): Storey[] {
  return stackStoreys(ringMulti(footprint), front, floorHeight, Number.POSITIVE_INFINITY, false);
}
