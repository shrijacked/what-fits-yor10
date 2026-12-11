import type { Feature, FeatureCollection } from "geojson";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import {
  type Multi,
  type Pt,
  type Ring,
  clipHalfPlane,
  differenceMulti,
  ensureCCW,
  interiorPoint,
  multiArea,
  ringMulti,
  scaleAbout,
} from "./geom";
import { type BuildingType, type Frontage, type Storey, SIDE_SETBACK_NOTE, YOR10, frontSetbackDetail, frontSetbackM, useRules } from "./legal";
import { type Scheme, clampFloorRequest, gateOutline, studyPlot } from "./schemes";
import { type LngLat, type ZonePoly, plotInsideZone, toLngLat, toMetric, zoneCover, zonesFromGeoJson } from "./project";

type Mode = "tower" | "second";

const map = new maplibregl.Map({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/liberty",
  center: [100.54, 13.73],
  zoom: 15,
  pitch: 58,
  bearing: -18,
});

map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-left");
map.doubleClickZoom.disable();

let zones: ZonePoly[] = [];
let cover: Multi = [];
let points: LngLat[] = [];
let closed = false;
let drawing = false;
let frontEdge = 0;
let active: Mode = "tower";
let floorsTouched = false;
let dragAt: number | null = null;

const statusEl = document.querySelector<HTMLElement>("#status")!;
const rulesEl = document.querySelector<HTMLElement>("#rules")!;
const checksEl = document.querySelector<HTMLElement>("#checks")!;
const noteEl = document.querySelector<HTMLElement>("#note")!;
const sourcesEl = document.querySelector<HTMLElement>("#sources")!;
const use = document.querySelector<HTMLSelectElement>("#use")!;
const road = document.querySelector<HTMLInputElement>("#road")!;
const roadOut = document.querySelector<HTMLOutputElement>("#roadOut")!;
const floorH = document.querySelector<HTMLInputElement>("#floorH")!;
const floorOut = document.querySelector<HTMLOutputElement>("#floorOut")!;
const floors = document.querySelector<HTMLInputElement>("#floors")!;
const showTower = document.querySelector<HTMLButtonElement>("#showTower")!;
const showSecond = document.querySelector<HTMLButtonElement>("#showSecond")!;

sourcesEl.textContent =
  "Rules: Bangkok Comprehensive Plan B.E. 2556, zone ย.10, FAR 8 and open space 4%. Ordinance B.E. 2569 changed factory permissions, not these ratios. Ministerial Regulation 55, clauses 33, 41, 44 and 50. The city-plan layer records no extra setback for this zone. Boundaries: Bangkok City Planning Department, comprehensive plan 2556, the 13 subzones coded ย.10. Buildings: OpenStreetMap via OpenFreeMap.";

function emptyCollection(): FeatureCollection {
  return { type: "FeatureCollection", features: [] };
}

function closeRing(coords: LngLat[]): LngLat[] {
  if (coords.length === 0) return coords;
  const a = coords[0];
  const b = coords[coords.length - 1];
  if (a[0] !== b[0] || a[1] !== b[1]) return [...coords, a];
  return coords;
}

function near(a: Pt, b: Pt): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) < 1e-4;
}

function orient(input: LngLat[], edge: number): { metric: Ring; edge: number } {
  const raw = input.map(([lng, lat]) => toMetric(lng, lat));
  const metric = ensureCCW(raw);
  const a = raw[Math.min(edge, raw.length - 1)];
  const b = raw[(Math.min(edge, raw.length - 1) + 1) % raw.length];
  let found = 0;
  for (let i = 0; i < metric.length; i++) {
    const p = metric[i];
    const q = metric[(i + 1) % metric.length];
    if ((near(p, a) && near(q, b)) || (near(p, b) && near(q, a))) found = i;
  }
  return { metric, edge: found };
}

function multiToFeature(multi: Multi, props: Record<string, number | string>): Feature[] {
  const features: Feature[] = [];
  for (const poly of multi) {
    if (!poly[0] || poly[0].length < 3) continue;
    features.push({
      type: "Feature",
      properties: props,
      geometry: {
        type: "Polygon",
        coordinates: poly.map((ring) => closeRing(ring.map(toLngLat))),
      },
    });
  }
  return features;
}

function storeyFeatures(storeys: Storey[], color: string): FeatureCollection {
  const features = storeys.flatMap((storey) =>
    multiToFeature(storey.geom, { height: storey.top, base: storey.base, color }),
  );
  return { type: "FeatureCollection", features };
}

function hatch(plot: Ring, ground: Multi, front: Frontage): Multi {
  const yard = differenceMulti(ringMulti(plot), ground);
  const total = multiArea(yard);
  if (total < 1) return [];
  const target = total * YOR10.permeableOfYard;
  let lo = -400;
  let hi = 400;
  let best: Multi = yard;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    const cut = clipHalfPlane(yard, front.origin, front.outward, mid);
    best = cut;
    if (multiArea(cut) > target) hi = mid;
    else lo = mid;
  }
  return best;
}

function fillRules(rows: { label: string; value: string }[]): void {
  rulesEl.replaceChildren();
  for (const row of rows) {
    const div = document.createElement("div");
    const label = document.createElement("span");
    label.textContent = row.label;
    const value = document.createElement("strong");
    value.textContent = row.value;
    div.append(label, value);
    rulesEl.append(div);
  }
}

function fillChecks(items: { pass: boolean; name: string; detail: string }[]): void {
  checksEl.replaceChildren();
  for (const item of items) {
    const li = document.createElement("li");
    li.className = item.pass ? "pass" : "fail";
    const mark = document.createElement("span");
    mark.textContent = item.pass ? "Pass" : "Fail";
    const body = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = item.name;
    const detail = document.createElement("em");
    detail.textContent = item.detail;
    body.append(name, detail);
    li.append(mark, body);
    checksEl.append(li);
  }
}

function render(): void {
  const width = Number(road.value);
  const height = Number(floorH.value);
  const buildingType: BuildingType = use.value === "house" ? "house" : "condo";
  const rules = useRules(buildingType);
  roadOut.textContent = `${width.toFixed(1)} m`;
  floorOut.textContent = `${height.toFixed(1)} m`;
  const frontM = frontSetbackM(width, rules.over8);

  let inside = false;
  let gate: "cross" | "zone" | "ok" | "none" = "none";
  let study = null as ReturnType<typeof studyPlot> | null;
  let metric: Ring = [];
  if (closed && points.length >= 3 && zones.length > 0) {
    const oriented = orient(points, frontEdge);
    metric = oriented.metric;
    gate = gateOutline(metric, plotInsideZone(metric, cover));
    inside = gate === "ok";
    if (inside) {
      if (floorsTouched) {
        const clamped = String(clampFloorRequest(floors.value));
        if (floors.value !== clamped) floors.value = clamped;
      }
      const asked = floorsTouched ? Number(floors.value) : null;
      study = studyPlot({
        plot: metric,
        frontEdge: oriented.edge,
        roadWidth: width,
        floorHeight: height,
        requestedFloors: asked,
        buildingType,
      });
    }
  }

  const scheme: Scheme | null = study ? (active === "tower" ? study.tower : study.second) : null;
  if (scheme && !floorsTouched) floors.value = String(scheme.storeys.length);

  if (!zones.length) statusEl.textContent = "The Yor.10 boundary has not loaded. Designs stay off until it does.";
  else if (!closed) statusEl.textContent = drawing ? "Click corners. Close the plot when the outline is done." : "Draw a plot inside the brown zone, then click the edge that faces the road.";
  else if (gate === "cross") statusEl.textContent = "The outline crosses itself. Redraw it so the edges do not cross.";
  else if (!inside) statusEl.textContent = "This plot is not entirely inside ย.10. Move it into the brown zone.";
  else if (study?.blocked) statusEl.textContent = study.blocked;
  else statusEl.textContent = "Drag a corner, or the road width. Both schemes update together.";

  const plotArea = metric.length ? multiArea(ringMulti(metric)) : 0;
  const built = scheme?.builtArea ?? 0;
  const metres = (n: number) => (Number.isFinite(n) ? n.toFixed(0) + " m²" : "—");
  fillRules([
    { label: "Plot", value: plotArea ? metres(plotArea) : "—" },
    { label: "FAR cap 8:1", value: plotArea ? metres(YOR10.far * plotArea) : "—" },
    { label: "Front setback", value: Number.isFinite(frontM) ? frontM.toFixed(2) + " m" : "—" },
    { label: "Side and rear", value: rules.side.toFixed(2) + " m" },
    { label: "Built area", value: scheme ? metres(built) : "—" },
    { label: "Open space", value: scheme ? metres(scheme.open.yard) : "—" },
  ]);

  showTower.classList.toggle("on", active === "tower");
  showSecond.classList.toggle("on", active === "second");
  if (study?.second) {
    showSecond.textContent = study.second.label;
  } else {
    showSecond.textContent = "Second scheme";
  }
  if (study?.tower) showTower.textContent = `Tower · ${study.tower.storeys.length} fl`;
  else showTower.textContent = "Tower";
  if (study?.second) showSecond.textContent = `${study.second.label} · ${study.second.storeys.length} fl`;

  const items: { pass: boolean; name: string; detail: string }[] = [];
  if (!closed || !zones.length) {
    items.push({ pass: false, name: "Plot", detail: "Draw a closed plot inside ย.10." });
  } else if (gate === "cross") {
    items.push({ pass: false, name: "Outline", detail: "The outline crosses itself. Redraw it so the edges do not cross." });
  } else if (!inside) {
    items.push({ pass: false, name: "Zone", detail: "The whole plot has to sit inside ย.10. Crossing from one ย.10 subzone into another is allowed." });
  } else if (study?.blocked) {
    items.push({ pass: false, name: "Outline", detail: study.blocked });
  } else if (scheme) {
    const gfa = scheme.builtArea;
    items.push(
      { pass: true, name: "Zone", detail: "The whole plot is inside ย.10." },
      { pass: true, name: "Front setback", detail: frontSetbackDetail(buildingType, frontM, width) },
      { pass: true, name: "Side and rear", detail: buildingType === "house"
        ? "Side and rear are 2 m. Clause 50, for a building at or under 9 m with windows."
        : SIDE_SETBACK_NOTE },
      { pass: true, name: "Height plane", detail: "Each floor is cut where its top would pass twice the distance to the far side of the road. Clause 44." },
      { pass: scheme.farPass, name: "Floor area", detail: `Requested ${scheme.requestedArea.toFixed(0)} m². Built ${gfa.toFixed(0)} m². Cap ${(YOR10.far * plotArea).toFixed(0)} m².` },
      { pass: scheme.open.osrPass, name: "Open space 4%", detail: `Yard ${scheme.open.yard.toFixed(0)} m². Need ${scheme.open.requiredOsr.toFixed(0)} m², which is 4% of the built area.` },
      { pass: scheme.open.clause33Pass, name: "Largest floor", detail: `Yard must also be 30% of the largest plate. Need ${scheme.open.requiredClause33.toFixed(0)} m². Clause 33.` },
      { pass: true, name: "Permeable yard", detail: `${scheme.open.permeable.toFixed(0)} m², half the uncovered yard, hatched on the ground.` },
    );
  } else {
    items.push({ pass: false, name: "Scheme", detail: "No design fits these setbacks and the height plane." });
  }
  fillChecks(items);
  noteEl.textContent = scheme?.note ?? "Floor-to-floor height is an assumption, not a rule in the city plan.";

  paint(metric, study, scheme);
}

function paint(metric: Ring, study: ReturnType<typeof studyPlot> | null, scheme: Scheme | null): void {
  const plotSrc = map.getSource("plot") as maplibregl.GeoJSONSource | undefined;
  if (!plotSrc) return;

  const line = points.map(([lng, lat]) => [lng, lat] as LngLat);
  const plotFeatures: Feature[] = [];
  if (line.length >= 2) {
    const ring = closed ? closeRing(line) : line;
    plotFeatures.push({
      type: "Feature",
      properties: {},
      geometry: closed
        ? { type: "Polygon", coordinates: [ring] }
        : { type: "LineString", coordinates: ring },
    });
  }
  plotSrc.setData({ type: "FeatureCollection", features: plotFeatures });

  const frontCoords: LngLat[] = [];
  if (closed && points.length >= 3) {
    const a = points[frontEdge];
    const b = points[(frontEdge + 1) % points.length];
    if (a && b) frontCoords.push(a, b);
  }
  (map.getSource("frontage") as maplibregl.GeoJSONSource).setData({
    type: "FeatureCollection",
    features: frontCoords.length === 2
      ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: frontCoords } }]
      : [],
  });

  const verts = points.map((p, i) => ({
    type: "Feature" as const,
    properties: { i },
    geometry: { type: "Point" as const, coordinates: p },
  }));
  (map.getSource("verts") as maplibregl.GeoJSONSource).setData({ type: "FeatureCollection", features: verts });

  const envelope = study?.envelope ?? [];
  (map.getSource("envelope") as maplibregl.GeoJSONSource).setData(storeyFeatures(envelope, "#c4a574"));
  if (map.getLayer("scheme-3d")) {
    map.setPaintProperty("scheme-3d", "fill-extrusion-color", active === "tower" ? "#1f3a5f" : "#8c4a2f");
  }
  (map.getSource("scheme") as maplibregl.GeoJSONSource).setData(
    storeyFeatures(scheme?.storeys ?? [], active === "tower" ? "#1f3a5f" : "#8c4a2f"),
  );

  const ground = scheme?.storeys[0]?.geom ?? scheme?.footprint ?? [];
  const hatched = study && scheme && metric.length ? hatch(metric, ground, study.front) : [];
  (map.getSource("hatch") as maplibregl.GeoJSONSource).setData({
    type: "FeatureCollection",
    features: multiToFeature(hatched, {}),
  });
}

function addLayers(): void {
  map.addSource("zones", { type: "geojson", data: emptyCollection() });
  map.addSource("plot", { type: "geojson", data: emptyCollection() });
  map.addSource("frontage", { type: "geojson", data: emptyCollection() });
  map.addSource("verts", { type: "geojson", data: emptyCollection() });
  map.addSource("envelope", { type: "geojson", data: emptyCollection() });
  map.addSource("scheme", { type: "geojson", data: emptyCollection() });
  map.addSource("hatch", { type: "geojson", data: emptyCollection() });

  map.addLayer({
    id: "zones-fill",
    type: "fill",
    source: "zones",
    paint: { "fill-color": "#8c4a2f", "fill-opacity": 0.16 },
  });
  map.addLayer({
    id: "zones-line",
    type: "line",
    source: "zones",
    paint: { "line-color": "#8c4a2f", "line-width": 1.2 },
  });
  map.addLayer({
    id: "hatch-fill",
    type: "fill",
    source: "hatch",
    paint: { "fill-color": "#2f6b45", "fill-opacity": 0.35 },
  });
  // OpenFreeMap's building-3d layer ramps height with zoom. A bare ["get","height"]
  // stays on the ground under WebKit, which is what Safari did. A constant color
  // matches that layer too: a data-driven color on the same extrusion drops the height.
  const extrude = (property: "height" | "base"): maplibregl.ExpressionSpecification => [
    "interpolate",
    ["linear"],
    ["zoom"],
    14,
    0,
    14.05,
    ["coalesce", ["to-number", ["get", property]], 0],
  ];
  map.addLayer({
    id: "envelope-3d",
    type: "fill-extrusion",
    source: "envelope",
    paint: {
      "fill-extrusion-color": "#c4a574",
      "fill-extrusion-height": extrude("height"),
      "fill-extrusion-base": extrude("base"),
      "fill-extrusion-opacity": 0.35,
    },
  });
  map.addLayer({
    id: "scheme-3d",
    type: "fill-extrusion",
    source: "scheme",
    paint: {
      "fill-extrusion-color": "#1f3a5f",
      "fill-extrusion-height": extrude("height"),
      "fill-extrusion-base": extrude("base"),
      "fill-extrusion-opacity": 1,
    },
  });
  map.addLayer({
    id: "plot-fill",
    type: "fill",
    source: "plot",
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "fill-color": "#1c1915", "fill-opacity": 0.08 },
  });
  map.addLayer({
    id: "plot-line",
    type: "line",
    source: "plot",
    paint: { "line-color": "#1c1915", "line-width": 2 },
  });
  map.addLayer({
    id: "front-line",
    type: "line",
    source: "frontage",
    paint: { "line-color": "#8c2f2f", "line-width": 5 },
  });
  map.addLayer({
    id: "vert-dots",
    type: "circle",
    source: "verts",
    paint: { "circle-radius": 5, "circle-color": "#f7f4ee", "circle-stroke-color": "#1c1915", "circle-stroke-width": 2 },
  });
}

function pixelDist(a: maplibregl.Point, b: maplibregl.Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function hitVertex(point: maplibregl.Point): number {
  let best = -1;
  let bestD = 14;
  points.forEach((lnglat, i) => {
    const p = map.project(lnglat);
    const d = pixelDist(point, p);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

function hitEdge(point: maplibregl.Point): number {
  if (!closed) return -1;
  let best = -1;
  let bestD = 12;
  for (let i = 0; i < points.length; i++) {
    const a = map.project(points[i]);
    const b = map.project(points[(i + 1) % points.length]);
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const l2 = abx * abx + aby * aby || 1;
    let t = ((point.x - a.x) * abx + (point.y - a.y) * aby) / l2;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(point.x - (a.x + abx * t), point.y - (a.y + aby * t));
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

map.on("load", () => {
  addLayers();
  void loadZones();
  render();
});

async function loadZones(): Promise<void> {
  try {
    const response = await fetch("/yor10.geojson");
    if (!response.ok) throw new Error(String(response.status));
    zones = zonesFromGeoJson(await response.json());
    cover = zoneCover(zones);
    const features: Feature[] = zones.map((zone) => ({
      type: "Feature",
      properties: {},
      geometry: {
        type: "Polygon",
        coordinates: [closeRing(zone.lng), ...(zone.holesLng ?? []).map((ring) => closeRing(ring))],
      },
    }));
    (map.getSource("zones") as maplibregl.GeoJSONSource).setData({
      type: "FeatureCollection",
      features,
    });
    if (zones.length) flyToLargest();
  } catch {
    zones = [];
    cover = [];
  }
  render();
}

function flyToLargest(): void {
  let best = zones[0];
  let bestArea = 0;
  for (const zone of zones) {
    const area = multiArea(ringMulti(zone.metric));
    if (area > bestArea) {
      bestArea = area;
      best = zone;
    }
  }
  const at = toLngLat(interiorPoint(best.metric));
  map.flyTo({ center: at, zoom: 16, pitch: 58, duration: 800 });
}

document.querySelector("#panelToggle")!.addEventListener("click", () => {
  const panel = document.querySelector("#panel")!;
  const hidden = panel.classList.toggle("collapsed");
  const button = document.querySelector("#panelToggle")!;
  button.textContent = hidden ? "Show panel" : "Hide panel";
  map.resize();
});

document.querySelector("#draw")!.addEventListener("click", () => {
  drawing = true;
  closed = false;
  points = [];
  frontEdge = 0;
  floorsTouched = false;
  render();
});

document.querySelector("#closePlot")!.addEventListener("click", () => {
  if (points.length >= 3) {
    drawing = false;
    closed = true;
    floorsTouched = false;
    render();
  }
});

document.querySelector("#clear")!.addEventListener("click", () => {
  drawing = false;
  closed = false;
  points = [];
  floorsTouched = false;
  render();
});

document.querySelector("#sample")!.addEventListener("click", () => {
  if (!zones.length) return;
  let best = zones[0];
  let bestArea = 0;
  for (const zone of zones) {
    const area = multiArea(ringMulti(zone.metric));
    if (area > bestArea) {
      bestArea = area;
      best = zone;
    }
  }
  const center = interiorPoint(best.metric);
  let ring: Ring = [
    { x: center.x - 18, y: center.y - 24 },
    { x: center.x + 18, y: center.y - 24 },
    { x: center.x + 18, y: center.y + 24 },
    { x: center.x - 18, y: center.y + 24 },
  ];
  for (let i = 0; i < 6 && !plotInsideZone(ring, cover); i++) ring = scaleAbout(ring, center, 0.7);
  if (!plotInsideZone(ring, cover)) {
    map.flyTo({ center: toLngLat(center), zoom: 16, pitch: 58 });
    statusEl.textContent = "The sample rectangle did not fit this part of the zone. Draw inside the brown area.";
    return;
  }
  points = ring.map(toLngLat);
  closed = true;
  drawing = false;
  frontEdge = 0;
  floorsTouched = false;
  map.flyTo({ center: toLngLat(center), zoom: 17, pitch: 60 });
  render();
});

use.addEventListener("change", () => {
  floorsTouched = false;
  render();
});
road.addEventListener("input", () => {
  floorsTouched = false;
  render();
});
floorH.addEventListener("input", () => {
  floorsTouched = false;
  render();
});
floors.addEventListener("input", () => {
  floorsTouched = true;
  render();
});
showTower.addEventListener("click", () => {
  active = "tower";
  floorsTouched = false;
  render();
});
showSecond.addEventListener("click", () => {
  active = "second";
  floorsTouched = false;
  render();
});

map.on("click", (event) => {
  if (dragAt !== null) return;
  const mouse = event.point;
  if (drawing) {
    if (points.length >= 3 && pixelDist(mouse, map.project(points[0])) < 12) {
      drawing = false;
      closed = true;
      floorsTouched = false;
    } else if (points.length < 64) {
      const last = points[points.length - 1];
      const next: LngLat = [event.lngLat.lng, event.lngLat.lat];
      if (!last || pixelDist(mouse, map.project(last)) > 4) points.push(next);
    }
    render();
    return;
  }
  if (closed) {
    const edge = hitEdge(mouse);
    if (edge >= 0) {
      frontEdge = edge;
      floorsTouched = false;
      render();
    }
  }
});

map.on("mousedown", (event) => {
  if (!closed) return;
  const index = hitVertex(event.point);
  if (index < 0) return;
  dragAt = index;
  map.dragPan.disable();
  event.preventDefault();
});

let dragFrame = 0;
map.on("mousemove", (event) => {
  if (dragAt === null) return;
  points[dragAt] = [event.lngLat.lng, event.lngLat.lat];
  floorsTouched = false;
  if (dragFrame) return;
  dragFrame = requestAnimationFrame(() => {
    dragFrame = 0;
    render();
  });
});

function endDrag(): void {
  if (dragAt === null) return;
  dragAt = null;
  if (dragFrame) {
    cancelAnimationFrame(dragFrame);
    dragFrame = 0;
  }
  map.dragPan.enable();
  render();
}

map.on("mouseup", endDrag);
window.addEventListener("mouseup", endDrag);
window.addEventListener("pointerup", endDrag);
window.addEventListener("pointercancel", endDrag);

map.on("dblclick", (event) => {
  if (!drawing) return;
  event.preventDefault();
  if (points.length > 0) points.pop();
  if (points.length >= 3) {
    drawing = false;
    closed = true;
    floorsTouched = false;
  }
  render();
});
