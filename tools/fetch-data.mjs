// Fetch the real datasets behind the Mappleton world and write compact files
// into xr/data/. Run with:  node tools/fetch-data.mjs
// No dependencies. Every source is open and keyless; see data/sources.json.
//
// Coordinates: the world uses British National Grid metres (EPSG:27700),
// shifted so the origin is at the Mappleton revetment.

import { writeFileSync, mkdirSync } from 'node:fs';
import { fromBNG, toBNG } from './osgb.mjs';

const OUT = new URL('../xr/data/', import.meta.url);
mkdirSync(OUT, { recursive: true });

// 1 km x 1 km box centred on the Mappleton revetment (EA NCERM frontages 15510–15540).
const ORIGIN = { E: 522700, N: 443900 };
const BOX = { E0: 522200, E1: 523200, N0: 443400, N1: 444400 };
const CELL = 2; // the LiDAR is 1 m; averaged to 2 m to stay light on headsets and phones

const local = (E, N) => [+(E - ORIGIN.E).toFixed(2), +(-(N - ORIGIN.N)).toFixed(2)]; // x east, z south (three.js)

function parseAsciiGrid(text) {
  // GeoServer/MapServer "text/plain" coverage: affine header, then rows of numbers.
  // WKT omits affine parameters equal to their defaults (scale 1, offset 0).
  const DEFAULTS = { elt_0_0: 1, elt_1_1: 1, elt_0_2: 0, elt_1_2: 0 };
  const p = name => { const m = text.match(new RegExp(`PARAMETER\\["${name}", ([-0-9.Ee]+)\\]`)); return m ? +m[1] : DEFAULTS[name]; };
  const g = { dx: p('elt_0_0'), x0: p('elt_0_2'), dy: p('elt_1_1'), y0: p('elt_1_2') };
  const body = text.slice(text.indexOf('Band 0:') + 7).trim().split(/\r?\n/);
  g.rows = body.map(r => r.trim().split(/\s+/).map(Number));
  return g;
}

async function get(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r;
}

/* ---- 1. Environment Agency LiDAR composite DTM, 1 m (OGL) ---- */
async function lidar() {
  const C = '13787b9a-26a4-4775-8523-806d13af58fc__Lidar_Composite_Elevation_DTM_1m';
  const url = 'https://environment.data.gov.uk/spatialdata/lidar-composite-digital-terrain-model-dtm-1m/wcs'
    + `?service=WCS&version=2.0.1&request=GetCoverage&CoverageId=${C}&format=text/plain`
    + `&subset=E(${BOX.E0},${BOX.E1})&subset=N(${BOX.N0},${BOX.N1})`;
  const g = parseAsciiGrid(await (await get(url)).text());
  const cols = Math.round((BOX.E1 - BOX.E0) / CELL), rows = Math.round((BOX.N1 - BOX.N0) / CELL);
  const out = new Int16Array(cols * rows).fill(-32768);
  let valid = 0, min = Infinity, max = -Infinity;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let sum = 0, n = 0;
    for (let dr = 0; dr < CELL; dr++) for (let dc = 0; dc < CELL; dc++) {
      const E = BOX.E0 + c * CELL + dc + 0.5, N = BOX.N1 - r * CELL - dr - 0.5;
      const gc = Math.floor((E - g.x0) / g.dx), gr = Math.floor((N - g.y0) / g.dy);
      const v = g.rows[gr]?.[gc];
      if (v !== undefined && v > -1000 && v < 1000) { sum += v; n++; }
    }
    if (n) { const h = sum / n; out[r * cols + c] = Math.round(h * 100); valid++; min = Math.min(min, h); max = Math.max(max, h); }
  }
  writeFileSync(new URL('terrain.bin', OUT), Buffer.from(out.buffer));
  return { cols, rows, cell: CELL, x0: BOX.E0 - ORIGIN.E, z0: -(BOX.N1 - ORIGIN.N), scale: 0.01, nodata: -32768,
    valid_fraction: +(valid / (cols * rows)).toFixed(3), min_m: +min.toFixed(2), max_m: +max.toFixed(2), source_url: url };
}

/* ---- 2. EMODnet Digital Bathymetry, ~115 m (CC BY 4.0) ---- */
async function seabed() {
  const [la0, lo0] = fromBNG(BOX.E0 - 400, BOX.N0 - 400), [la1, lo1] = fromBNG(BOX.E1 + 800, BOX.N1 + 400);
  const url = 'https://ows.emodnet-bathymetry.eu/wcs?service=WCS&version=2.0.1&request=GetCoverage'
    + `&CoverageId=emodnet__mean&format=text/plain&subset=Lat(${Math.min(la0, la1)},${Math.max(la0, la1)})&subset=Long(${Math.min(lo0, lo1)},${Math.max(lo0, lo1)})`;
  const g = parseAsciiGrid(await (await get(url)).text());
  const cells = [];
  g.rows.forEach((row, r) => row.forEach((v, c) => {
    if (!(v > -1000 && v < 1000)) return;
    const lon = g.x0 + (c + 0.5) * g.dx, lat = g.y0 + (r + 0.5) * g.dy;
    const [E, N] = toBNG(lat, lon);
    if (E < BOX.E0 - 300 || E > BOX.E1 + 700 || N < BOX.N0 - 300 || N > BOX.N1 + 300) return;
    cells.push([...local(E, N), +v.toFixed(2)]);
  }));
  const [aE] = toBNG(g.y0, g.x0), [bE] = toBNG(g.y0, g.x0 + g.dx);
  return { cells, cell_m_east: +Math.abs(bE - aE).toFixed(1), cell_m_north: +(Math.abs(g.dy) * 111320).toFixed(1), source_url: url };
}

/* ---- 3. EA National Coastal Erosion Risk Mapping 2024 (OGL) ---- */
async function ncerm() {
  const layers = ['NCERM_SMP_2055_70CC', 'NCERM_SMP_2105_70CC'];
  const out = {};
  for (const L of layers) {
    const url = 'https://environment.data.gov.uk/spatialdata/ncern-national-2024/wfs?service=WFS&version=2.0.0&request=GetFeature'
      + `&typeNames=dataset-9fede91f-5acd-4fd2-9bd8-98153fa3c2ff:${L}&outputFormat=application/json&srsName=EPSG:27700`
      + `&bbox=${BOX.E0 - 200},${BOX.N0 - 200},${BOX.E1 + 200},${BOX.N1 + 200},EPSG:27700`;
    const j = await (await get(url)).json();
    out[L] = j.features.map(f => {
      // Each feature is a (Multi)Polygon: the land between today's cliff and the projected cliff position.
      const g = f.geometry;
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      const rings = polys.map(p => p[0]); // outer rings only
      return {
        frontage: f.properties.frontageid,
        defence: (f.properties.def_type || '').trim() || null,
        policy_to_2055: f.properties.mt_smp, policy_to_2105: f.properties.lt_smp,
        loss_2055_m: f.properties.smp2055_70 ?? null, loss_2105_m: f.properties.smp2105_70 ?? null,
        rings: rings.map(r => r.map(([E, N]) => local(E, N))),
        rings_ll: rings.map(r => r.map(([E, N]) => fromBNG(E, N).map(v => +v.toFixed(6)))),
      };
    });
  }
  return out;
}

const [terrain, bed, lines] = await Promise.all([lidar(), seabed(), ncerm()]);

function inRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
const zones = new Uint8Array(terrain.cols * terrain.rows);
const ringsOf = L => lines[L].flatMap(f => f.rings);
for (const [L, code] of [['NCERM_SMP_2105_70CC', 1], ['NCERM_SMP_2055_70CC', 2]]) {
  for (const ring of ringsOf(L)) {
    const xs = ring.map(p => p[0]), zs = ring.map(p => p[1]);
    const [xa, xb, za, zb] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    for (let r = 0; r < terrain.rows; r++) {
      const z = terrain.z0 + (r + 0.5) * terrain.cell; if (z < za || z > zb) continue;
      for (let c = 0; c < terrain.cols; c++) {
        const x = terrain.x0 + (c + 0.5) * terrain.cell; if (x < xa || x > xb) continue;
        if (inRing(x, z, ring)) zones[r * terrain.cols + c] = code;
      }
    }
  }
}
writeFileSync(new URL('zones.bin', OUT), Buffer.from(zones.buffer));
terrain.zones = { file: 'zones.bin', codes: { 0: 'not in a projected loss zone', 1: 'projected lost by 2105', 2: 'projected lost by 2055' } };
const meta = {
  generated: new Date().toISOString(),
  origin_bng: ORIGIN, origin_wgs84: fromBNG(ORIGIN.E, ORIGIN.N).map(v => +v.toFixed(6)),
  box_bng: BOX, axes: 'x = metres east of origin, z = metres south of origin, y = metres up',
  terrain, seabed: bed,
};
writeFileSync(new URL('meta.json', OUT), JSON.stringify(meta, null, 1));
writeFileSync(new URL('ncerm.json', OUT), JSON.stringify(lines));
console.log('terrain', terrain.cols, 'x', terrain.rows, 'valid', terrain.valid_fraction, 'height', terrain.min_m, '→', terrain.max_m, 'm');
console.log('seabed cells', bed.cells.length, 'cell size', bed.cell_m_east, 'x', bed.cell_m_north, 'm; depths', Math.min(...bed.cells.map(c => c[2])), '→', Math.max(...bed.cells.map(c => c[2])));
for (const [k, v] of Object.entries(lines)) console.log(k, v.length, 'frontages', v.map(f => `${f.frontage}:${f.loss_2055_m ?? f.loss_2105_m}m/${f.rings.reduce((n, r) => n + r.length, 0)}pts`).join(' '));
console.log('zone cells: 2055', zones.filter(v => v === 2).length, ' 2105-only', zones.filter(v => v === 1).length);
