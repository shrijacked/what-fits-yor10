import { describe, expect, it } from "vitest";
import yor10Raw from "../public/yor10.geojson?raw";
import { coveredBy, interiorPoint, multiArea, ringArea } from "../src/geom";
import { YOR10, frontSetbackDetail, frontSetbackM, heightCapAt, legalFootprint } from "../src/legal";
import { plotInsideZone, zoneCover, zonesFromGeoJson, type ZonePoly } from "../src/project";
import { gateOutline, studyPlot } from "../src/schemes";

const rect = [
  { x: 0, y: 0 },
  { x: 40, y: 0 },
  { x: 40, y: 50 },
  { x: 0, y: 50 },
];

describe("clause 41 front setback", () => {
  it("uses the tall-building distances at 8, 16 and 30 metres", () => {
    expect(frontSetbackM(8, true)).toBeCloseTo(2, 6);
    expect(frontSetbackM(16, true)).toBeCloseTo(1.6, 6);
    expect(frontSetbackM(30, true)).toBeCloseTo(2, 6);
  });

  it("includes the 10 metre and 20 metre boundaries in the one-tenth band", () => {
    expect(frontSetbackM(10, true)).toBeCloseTo(1, 6);
    expect(frontSetbackM(20, true)).toBeCloseTo(2, 6);
    expect(frontSetbackM(20.01, true)).toBeCloseTo(2, 6);
  });

  it("uses only the short-building sentence at or under 8 metres", () => {
    expect(frontSetbackM(5, false)).toBeCloseTo(0.5, 6);
    expect(frontSetbackM(8, false)).toBe(0);
  });
});

describe("clause 44 height plane", () => {
  it("is twice the distance to the far side of the road, at two depths", () => {
    const study = studyPlot({ plot: rect, frontEdge: 0, roadWidth: 16 });
    const onEdge = heightCapAt(study.front, { x: 20, y: 0 });
    const back10 = heightCapAt(study.front, { x: 20, y: 10 });
    expect(onEdge).toBeCloseTo(32, 6);
    expect(back10).toBeCloseTo(52, 6);
  });
});

describe("metric footprint", () => {
  it("measures an L-shaped plot as 500 square metres", () => {
    const l = [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 30, y: 10 },
      { x: 10, y: 10 },
      { x: 10, y: 30 },
      { x: 0, y: 30 },
    ];
    expect(ringArea(l)).toBeCloseTo(500, 6);
  });

  it("insets the front by clause 41 and the other edges by 3 metres", () => {
    const footprint = legalFootprint(rect, 0, 16);
    expect(footprint).not.toBeNull();
    expect(multiArea(footprint!)).toBeCloseTo(34 * 45.4, 2);
  });

  it("keeps an L-shaped plot, with the footprint inside the L", () => {
    const l = [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 15 },
      { x: 15, y: 15 },
      { x: 15, y: 40 },
      { x: 0, y: 40 },
    ];
    const footprint = legalFootprint(l, 0, 16);
    expect(footprint).not.toBeNull();
    expect(multiArea(footprint!)).toBeGreaterThan(400);
    expect(multiArea(footprint!)).toBeLessThan(ringArea(l));
    for (const poly of footprint!) expect(coveredBy(poly[0], l)).toBe(true);
    const study = studyPlot({ plot: l, frontEdge: 0, roadWidth: 16 });
    expect(study.blocked).toBeNull();
    expect(study.tower).not.toBeNull();
    expect(study.tower!.farPass).toBe(true);
  });

  it("keeps the south setback when the same edge is drawn clockwise", () => {
    const clockwise = [
      { x: 0, y: 0 },
      { x: 0, y: 50 },
      { x: 40, y: 50 },
      { x: 40, y: 0 },
    ];
    const footprint = legalFootprint(clockwise, 3, 16);
    expect(footprint).not.toBeNull();
    const ys = footprint![0][0].map((p) => p.y);
    expect(Math.min(...ys)).toBeCloseTo(1.6, 1);
    expect(Math.max(...ys)).toBeCloseTo(47, 1);
  });

  it("refuses an outline that crosses itself", () => {
    const bowtie = [
      { x: 0, y: 0 },
      { x: 30, y: 30 },
      { x: 30, y: 0 },
      { x: 0, y: 30 },
    ];
    const study = studyPlot({ plot: bowtie, frontEdge: 0, roadWidth: 16 });
    expect(study.tower).toBeNull();
    expect(study.blocked).toMatch(/crosses itself/);
  });

  it("allows a plot that crosses two ย.10 subzones and refuses one that leaves them", () => {
    const left: ZonePoly = {
      lng: [],
      metric: [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 20 },
        { x: 0, y: 20 },
      ],
    };
    const right: ZonePoly = {
      lng: [],
      metric: [
        { x: 20, y: 0 },
        { x: 40, y: 0 },
        { x: 40, y: 20 },
        { x: 20, y: 20 },
      ],
    };
    const cover = zoneCover([left, right]);
    const across = [
      { x: 10, y: 5 },
      { x: 30, y: 5 },
      { x: 30, y: 15 },
      { x: 10, y: 15 },
    ];
    const leaving = [
      { x: 10, y: 5 },
      { x: 50, y: 5 },
      { x: 50, y: 15 },
      { x: 10, y: 15 },
    ];
    expect(plotInsideZone(across, cover)).toBe(true);
    expect(plotInsideZone(leaving, cover)).toBe(false);
  });

  it("refuses a plot the setbacks consume", () => {
    const tiny = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 4, y: 4 },
      { x: 0, y: 4 },
    ];
    const study = studyPlot({ plot: tiny, frontEdge: 0, roadWidth: 16 });
    expect(study.blocked).toBe("Setbacks consume the plot.");
    expect(study.tower).toBeNull();
  });

  it("names the under-6 m house setback instead of the none-required sentence", () => {
    expect(frontSetbackDetail("house", 1, 4)).toContain("under 6 m");
    expect(frontSetbackDetail("house", 1, 4)).not.toContain("requires none");
    expect(frontSetbackDetail("house", 0, 16)).toContain("requires none");
  });

  it("reports a crossing outline before the zone test", () => {
    const bowtie = [
      { x: 0, y: 0 },
      { x: 30, y: 30 },
      { x: 30, y: 0 },
      { x: 0, y: 30 },
    ];
    expect(gateOutline(bowtie, false)).toBe("cross");
    expect(gateOutline(bowtie, true)).toBe("cross");
    expect(gateOutline(rect, false)).toBe("zone");
    expect(gateOutline(rect, true)).toBe("ok");
  });

  it("keeps a plot out of a zone hole and inside the rest of the ring", () => {
    const outer = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    const hole = [
      { x: 40, y: 40 },
      { x: 40, y: 60 },
      { x: 60, y: 60 },
      { x: 60, y: 40 },
    ];
    const zone: ZonePoly = { lng: [], metric: outer, holes: [hole] };
    const cover = zoneCover([zone]);
    const inHole = [
      { x: 45, y: 45 },
      { x: 55, y: 45 },
      { x: 55, y: 55 },
      { x: 45, y: 55 },
    ];
    const inRing = [
      { x: 10, y: 10 },
      { x: 20, y: 10 },
      { x: 20, y: 20 },
      { x: 10, y: 20 },
    ];
    expect(plotInsideZone(inHole, cover)).toBe(false);
    expect(plotInsideZone(inRing, cover)).toBe(true);
  });

  it("refuses a plot inside a real Yor.10 interior ring", () => {
    const zones = zonesFromGeoJson(JSON.parse(yor10Raw));
    const holed = zones.find((zone) => (zone.holes?.length ?? 0) > 0);
    expect(holed?.holes?.[0]).toBeTruthy();
    const cover = zoneCover(zones);
    const c = interiorPoint(holed!.holes![0]);
    const plot = [
      { x: c.x - 8, y: c.y - 8 },
      { x: c.x + 8, y: c.y - 8 },
      { x: c.x + 8, y: c.y + 8 },
      { x: c.x - 8, y: c.y + 8 },
    ];
    expect(plotInsideZone(plot, cover)).toBe(false);
  });

  it("requires the whole plot to sit inside the zone", () => {
    const zone = [
      { x: -10, y: -10 },
      { x: 80, y: -10 },
      { x: 80, y: 80 },
      { x: -10, y: 80 },
    ];
    const partial = [
      { x: 70, y: 0 },
      { x: 90, y: 0 },
      { x: 90, y: 20 },
      { x: 70, y: 20 },
    ];
    expect(coveredBy(rect, zone)).toBe(true);
    expect(coveredBy(partial, zone)).toBe(false);
  });
});

describe("two schemes", () => {
  const study = studyPlot({ plot: rect, frontEdge: 0, roadWidth: 16 });

  it("keeps a passing tower whose plates sum to the built area and stay under FAR", () => {
    const tower = study.tower;
    expect(tower).not.toBeNull();
    const sum = tower!.storeys.reduce((s, fl) => s + fl.area, 0);
    expect(tower!.builtArea).toBeCloseTo(sum, 4);
    expect(tower!.builtArea).toBeLessThanOrEqual(YOR10.far * study.plotArea + 1e-4);
    expect(tower!.farPass).toBe(true);
    expect(tower!.open.osrPass).toBe(true);
    expect(tower!.open.clause33Pass).toBe(true);
    expect(tower!.open.permeable).toBeCloseTo(tower!.open.yard * 0.5, 6);
    expect(tower!.storeys.length).toBeGreaterThan(10);
  });

  it("offers a second scheme that also passes", () => {
    expect(study.second).not.toBeNull();
    expect(study.second!.id === "court" || study.second!.id === "slab").toBe(true);
    expect(study.second!.farPass).toBe(true);
    expect(study.second!.open.osrPass).toBe(true);
    expect(study.second!.open.clause33Pass).toBe(true);
  });

  it("draws fewer floors when the request is below the legal stack", () => {
    const full = studyPlot({ plot: rect, frontEdge: 0, roadWidth: 16 });
    const cut = studyPlot({ plot: rect, frontEdge: 0, roadWidth: 16, requestedFloors: 5 });
    const firstFive = full.tower!.storeys.slice(0, 5).reduce((sum, storey) => sum + storey.area, 0);
    expect(cut.tower!.storeys).toHaveLength(5);
    expect(cut.tower!.builtArea).toBeCloseTo(firstFive, 2);
    expect(cut.tower!.requestedFloors).toBe(5);
  });

  it("a house stays at or under 8 m and does not use the tall-building front setback", () => {
    const house = studyPlot({ plot: rect, frontEdge: 0, roadWidth: 16, buildingType: "house" });
    const condo = studyPlot({ plot: rect, frontEdge: 0, roadWidth: 16, buildingType: "condo" });
    expect(house.tower).not.toBeNull();
    expect(house.tower!.storeys.length).toBeLessThanOrEqual(2);
    expect(house.tower!.storeys[house.tower!.storeys.length - 1].top).toBeLessThanOrEqual(8);
    const ys = house.footprint!.flatMap((poly) => poly[0].map((p) => p.y));
    expect(Math.min(...ys)).toBeCloseTo(0, 1);
    expect(multiArea(house.footprint!)).toBeGreaterThan(multiArea(condo.footprint!));
  });

  it("keeps the allowed envelope inside the floor-area cap", () => {
    const env = study.envelope.reduce((sum, storey) => sum + storey.area, 0);
    expect(env).toBeLessThanOrEqual(YOR10.far * study.plotArea + 1);
    expect(env).toBeGreaterThan(0);
  });

  it("draws one floor when the request is below 1", () => {
    const zero = studyPlot({ plot: rect, frontEdge: 0, roadWidth: 16, requestedFloors: 0 });
    const negative = studyPlot({ plot: rect, frontEdge: 0, roadWidth: 16, requestedFloors: -3 });
    expect(zero.tower!.storeys).toHaveLength(1);
    expect(negative.tower!.storeys).toHaveLength(1);
    expect(zero.tower!.requestedFloors).toBe(1);
  });

  it("fails FAR when the requested floors exceed the cap, without growing the drawn mass", () => {
    const calm = study.tower!;
    const pushed = studyPlot({
      plot: rect,
      frontEdge: 0,
      roadWidth: 16,
      requestedFloors: 80,
    }).tower!;
    expect(pushed.storeys.length).toBe(calm.storeys.length);
    expect(pushed.builtArea).toBeCloseTo(calm.builtArea, 4);
    expect(pushed.farPass).toBe(false);
    expect(pushed.requestedArea).toBeGreaterThan(YOR10.far * 40 * 50);
  });
});
