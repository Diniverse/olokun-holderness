// Olokun · Mappleton: a true-scale WebXR world built only from open, measured data.
// Terrain: Environment Agency LiDAR (1 m, averaged to 2 m). Seabed: EMODnet (~70 × 116 m).
// Projected cliff lines: EA National Coastal Erosion Risk Mapping 2024.
// Nothing is textured from photographs: colours show height, not appearance.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { VRButton } from 'three/addons/webxr/VRButton.js';

const $ = s => document.querySelector(s);
const status = msg => { $('#status').textContent = msg; };

const COLORS = {
  modelled2055: 0xb4651c, modelled2105: 0x8c3a5e, measured: 0x2b5d8a, absence: 0x5b6066, pixel10: 0xffffff, pixel30: 0xffd84d,
};
const WATER_RETURN = -1.5; // below this the laser has hit the sea surface, not ground

async function load() {
  const [meta, ncerm, buf, zbuf] = await Promise.all([
    fetch('data/meta.json').then(r => r.json()),
    fetch('data/ncerm.json').then(r => r.json()),
    fetch('data/terrain.bin').then(r => r.arrayBuffer()),
    fetch('data/zones.bin').then(r => r.arrayBuffer()),
  ]);
  return { meta, ncerm, heights: new Int16Array(buf), zones: new Uint8Array(zbuf) };
}

/* ---------- Height lookup ---------- */
function makeSampler(t, heights) {
  return (x, z) => {
    const c = Math.floor((x - t.x0) / t.cell), r = Math.floor((z - t.z0) / t.cell);
    if (c < 0 || r < 0 || c >= t.cols || r >= t.rows) return null;
    const v = heights[r * t.cols + c];
    return v === t.nodata ? null : v * t.scale;
  };
}

/* ---------- Terrain mesh from LiDAR ---------- */
function terrainMesh(t, heights, zones) {
  const n = t.cols * t.rows;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), colZ = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2); // for draping the aerial photo (image row 0 = north)
  const z55 = new THREE.Color(COLORS.modelled2055), z105 = new THREE.Color(COLORS.modelled2105), tz = new THREE.Color();
  const sand = new THREE.Color(0xd9cba3), clay = new THREE.Color(0x9c7a5b), field = new THREE.Color(0xa9ab84), low = new THREE.Color(0xc9c2a8);
  const tmp = new THREE.Color();
  for (let r = 0; r < t.rows; r++) for (let c = 0; c < t.cols; c++) {
    const i = r * t.cols + c, raw = heights[i];
    const h = raw === t.nodata ? WATER_RETURN - 1 : raw * t.scale;
    pos.set([t.x0 + (c + 0.5) * t.cell, h, t.z0 + (r + 0.5) * t.cell], i * 3);
    uv.set([(c + 0.5) / t.cols, 1 - (r + 0.5) / t.rows], i * 2);
    // Height-based colour ramp (not a photograph): beach → cliff face → field
    if (h < 2) tmp.copy(low).lerp(sand, Math.max(0, (h + 1.5) / 3.5));
    else if (h < 14) tmp.copy(sand).lerp(clay, Math.min(1, (h - 2) / 6));
    else tmp.copy(clay).lerp(field, Math.min(1, (h - 14) / 3));
    col.set([tmp.r, tmp.g, tmp.b], i * 3);
    // Projected loss zones (EA NCERM 2024), tinted over the same relief
    tz.copy(tmp);
    if (zones[i] === 2) tz.lerp(z55, 0.55); else if (zones[i] === 1) tz.lerp(z105, 0.4);
    colZ.set([tz.r, tz.g, tz.b], i * 3);
  }
  const idx = [];
  const ok = i => heights[i] !== t.nodata && heights[i] * t.scale > WATER_RETURN;
  for (let r = 0; r < t.rows - 1; r++) for (let c = 0; c < t.cols - 1; c++) {
    const a = r * t.cols + c, b = a + 1, d = a + t.cols, e = d + 1;
    if (ok(a) && ok(b) && ok(d) && ok(e)) idx.push(a, d, b, b, d, e);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const plain = new THREE.BufferAttribute(col, 3), zoned = new THREE.BufferAttribute(colZ, 3);
  g.setAttribute('color', zoned);
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const colourMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const m = new THREE.Mesh(g, colourMat);
  m.name = 'terrain';
  let zonesOn = true, photoMat = null, photoOn = false;
  // With the photo on, zones are shown by tinting it: white (no tint) outside the zones.
  const white = new Float32Array(n * 3).fill(1), tintOnly = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const k = zones[i] === 2 ? [1, 0.72, 0.45] : zones[i] === 1 ? [0.95, 0.75, 0.85] : [1, 1, 1];
    tintOnly.set(k, i * 3);
  }
  const whiteAttr = new THREE.BufferAttribute(white, 3), tintAttr = new THREE.BufferAttribute(tintOnly, 3);
  const refresh = () => {
    if (photoOn && photoMat) { m.material = photoMat; g.setAttribute('color', zonesOn ? tintAttr : whiteAttr); }
    else { m.material = colourMat; g.setAttribute('color', zonesOn ? zoned : plain); }
  };
  m.userData.showZones = on => { zonesOn = on; refresh(); };
  m.userData.setPhoto = tex => { photoMat = new THREE.MeshLambertMaterial({ map: tex, vertexColors: true }); photoOn = true; refresh(); };
  m.userData.usePhoto = on => { photoOn = on && !!photoMat; refresh(); return photoOn; };
  return m;
}

/* ---------- Seabed: EMODnet cells as visibly coarse tiles ---------- */
function seabedMesh(sb, sample) {
  // Keep only cells offshore of the LiDAR: where the laser saw land or beach, the seabed model is not used.
  const isLand = (x, z) => { const h = sample(x, z); return h !== null && h > WATER_RETURN; };
  const cells = sb.cells.filter(([x, z, d]) => d < 0 && !isLand(x, z) && !isLand(x - 30, z) && !isLand(x, z - 50) && !isLand(x, z + 50));
  const geo = new THREE.BoxGeometry(sb.cell_m_east - 6, 0.8, sb.cell_m_north - 6); // gaps make each coarse cell readable
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const mesh = new THREE.InstancedMesh(geo, mat, cells.length);
  const m4 = new THREE.Matrix4(), c = new THREE.Color();
  cells.forEach(([x, z, d], i) => {
    m4.makeTranslation(x, d, z);
    mesh.setMatrixAt(i, m4);
    mesh.setColorAt(i, c.setHSL(0.1, 0.22, THREE.MathUtils.clamp(0.58 + d * 0.035, 0.22, 0.58))); // sandy, darker with depth
  });
  mesh.name = 'seabed';
  return mesh;
}

/* ---------- Lines draped on the terrain ---------- */
function tube(points, color, radius = 0.7) {
  const path = new THREE.CurvePath();
  for (let i = 1; i < points.length; i++) path.add(new THREE.LineCurve3(points[i - 1], points[i]));
  return new THREE.Mesh(new THREE.TubeGeometry(path, Math.max(8, points.length * 4), radius, 6, false), new THREE.MeshBasicMaterial({ color }));
}
function ncermLines(ncerm, sample) {
  const group = new THREE.Group();
  const spec = { NCERM_SMP_2055_70CC: COLORS.modelled2055, NCERM_SMP_2105_70CC: COLORS.modelled2105 };
  for (const [layer, fronts] of Object.entries(ncerm)) {
    for (const f of fronts) for (const line of f.lines) {
      const pts = line.map(([x, z]) => new THREE.Vector3(x, Math.max(sample(x, z) ?? 0, 0) + 1.2, z));
      if (pts.length > 1) group.add(tube(pts, spec[layer]));
    }
  }
  group.name = 'ncerm';
  return group;
}

/* ---------- Text labels (canvas sprites, constant on-screen size) ---------- */
function label(text, { color = '#1d1f21', border = '#1d1f21', dashed = false, size = 0.075 } = {}) {
  const lines = text.split('\n');
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d');
  const fs = 40, pad = 22;
  ctx.font = `600 ${fs}px system-ui, sans-serif`;
  const w = Math.ceil(Math.max(...lines.map(l => ctx.measureText(l).width))) + pad * 2;
  const h = lines.length * fs * 1.25 + pad * 1.6;
  cv.width = w; cv.height = h;
  ctx.fillStyle = 'rgba(255,255,255,0.93)';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = border; ctx.lineWidth = 5;
  if (dashed) ctx.setLineDash([16, 10]);
  ctx.strokeRect(2.5, 2.5, w - 5, h - 5);
  ctx.fillStyle = color;
  ctx.font = `600 ${fs}px system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  lines.forEach((l, i) => { ctx.font = `${i ? 400 : 600} ${fs}px system-ui, sans-serif`; ctx.fillText(l, pad, pad * 0.8 + i * fs * 1.25); });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, depthTest: false, transparent: true }));
  sp.scale.set(size * w / h, size, 1);
  sp.renderOrder = 10;
  return sp;
}

/* ---------- Pixel frames and a person for scale ---------- */
function pixelFrame(size, color, at, sample) {
  const g = new THREE.Group();
  const h = (x, z) => (sample(x, z) ?? 0) + 0.15;
  const s = size / 2, corners = [[-s, -s], [s, -s], [s, s], [-s, s], [-s, -s]];
  const pts = corners.map(([dx, dz]) => new THREE.Vector3(at.x + dx, h(at.x + dx, at.z + dz), at.z + dz));
  g.add(tube(pts, color, size > 20 ? 0.25 : 0.12));
  // corner posts, 2 m tall, so the square reads in VR
  pts.slice(0, 4).forEach(p => {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2), new THREE.MeshBasicMaterial({ color }));
    post.position.set(p.x, p.y + 1, p.z);
    g.add(post);
  });
  return g;
}
function person(at, sample) {
  const y = sample(at.x, at.z) ?? 0;
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.25, 1.2, 4, 8), new THREE.MeshLambertMaterial({ color: 0x1d1f21 }));
  m.position.set(at.x, y + 0.85, at.z);
  return m;
}

/* ---------- Absence: dashed, hatched, empty volume ---------- */
function absenceVolume(center, size, text) {
  const g = new THREE.Group();
  const box = new THREE.BoxGeometry(...size);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineDashedMaterial({ color: COLORS.absence, dashSize: 4, gapSize: 3 }));
  edges.computeLineDistances();
  const fill = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: COLORS.absence, transparent: true, opacity: 0.08, depthWrite: false }));
  g.add(edges, fill);
  g.position.copy(center);
  const l = label(text, { color: '#3d4146', border: '#5b6066', dashed: true });
  l.position.copy(center).add(new THREE.Vector3(0, size[1] / 2 + 6, 0));
  g.userData.label = l; // lives in the labels layer (off by default)
  return g;
}

async function main() {
  status('Loading measured data…');
  const { meta, ncerm, heights, zones } = await load();
  const t = meta.terrain;
  const sample = makeSampler(t, heights);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.xr.enabled = true;
  $('#world').append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdfe4e6);
  scene.fog = new THREE.Fog(0xdfe4e6, 900, 2600);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8478, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(-300, 400, 250); // light from the south-west, so the east-facing cliff reads
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 6000);
  const rig = new THREE.Group(); // moved between viewpoints; in VR the head moves inside it
  rig.add(camera);
  scene.add(rig);

  // Layers
  const layers = {
    terrain: terrainMesh(t, heights, zones),
    sea: (() => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshLambertMaterial({ color: 0x5f8496, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }));
      m.rotation.x = -Math.PI / 2; m.renderOrder = 2; return m;
    })(),
    seabed: seabedMesh(meta.seabed, sample),
    pixels: new THREE.Group(),
    absences: new THREE.Group(),
    labels: new THREE.Group(),
  };

  // Find the cliff top near the origin (revetment), for placing things
  const cliffTop = (z) => { for (let x = 100; x > -300; x -= 2) { const h = sample(x, z); if (h !== null && h > 12) return new THREE.Vector3(x, h, z); } return new THREE.Vector3(0, 15, z); };
  const top0 = cliffTop(0);
  const zoneEdge = (z, code) => { const r = Math.floor((z - t.z0) / t.cell); for (let c = 0; c < t.cols; c++) if (zones[r * t.cols + c] >= code && zones[r * t.cols + c] > 0) { const x = t.x0 + (c + 0.5) * t.cell; return new THREE.Vector3(x, sample(x, z) ?? 0, z); } return null; };
  const inland = new THREE.Vector3(top0.x - 40, 0, top0.z - 30);
  layers.pixels.add(pixelFrame(10, COLORS.pixel10, inland, sample), pixelFrame(30, COLORS.pixel30, inland, sample), person(inland.clone().add(new THREE.Vector3(6, 0, 4)), sample));

  // Absences
  const sedimentBox = absenceVolume(new THREE.Vector3(350, -6, 220), [260, 14, 300], 'NOT MEASURED HERE\nWhere the cliff goes: eroded clay, sand\nand gravel moving along and offshore');
  layers.absences.add(sedimentBox);
  layers.labels.add(sedimentBox.userData.label);
  const village = new THREE.Vector3(-104, 0, 15); // OSM node for Mappleton (EPSG:27700 522596, 443885)
  village.y = (sample(village.x, village.z) ?? 15) + 30;
  const res = label("NOT GATHERED\nResidents' own accounts of this coast\nTo be gathered with consent. Nothing invented.", { color: '#3d4146', border: '#5b6066', dashed: true });
  res.position.copy(village);
  layers.labels.add(res);

  // Labels, each saying where it comes from
  const L = (text, x, z, dy, opts) => { const s = label(text, opts); s.position.set(x, Math.max(sample(x, z) ?? 0, 0) + dy, z); layers.labels.add(s); };
  const front = f => ncerm.NCERM_SMP_2055_70CC.find(x => x.frontage === f);
  const f2105 = f => ncerm.NCERM_SMP_2105_70CC.find(x => x.frontage === f);
  L('Defended frontage (EA: "Revetment – Permeable")\nProjected loss by 2055 and 2105: 0 m\nSource: EA NCERM 2024', top0.x + 25, 0, 28, { border: '#2b5d8a' });
  const north = front(15500), north2 = f2105(15500), south = front(15573), south2 = f2105(15573);
  const nE = zoneEdge(-400, 1), sE = zoneEdge(420, 1);
  if (north && north2 && nE) L(`North (updrift): projected loss zone\nby 2055: ${north.loss_2055_m} m · by 2105: ${north2.loss_2105_m} m\nModel, not measurement (EA NCERM 2024)`, nE.x, nE.z, 30, { border: '#b4651c' });
  if (south && south2 && sE) L(`South (downdrift): projected loss zone\nby 2055: ${south.loss_2055_m} m · by 2105: ${south2.loss_2105_m} m\nModel, not measurement (EA NCERM 2024)`, sE.x, sE.z, 30, { border: '#8c3a5e' });
  L('Sea surface: mean sea level, about 0 m ODN\nTides are not modelled', 420, -420, 6, { border: '#2b5d8a' });
  L('No LiDAR below about −1.5 m:\nthe laser hit the water, not the ground', 200, -220, 4, { border: '#5b6066', dashed: true });
  L(`Seabed: EMODnet, ${Math.round(meta.seabed.cell_m_east)} × ${Math.round(meta.seabed.cell_m_north)} m cells\nAbout 35–60 times coarser than the land.\nDepths use a different datum (LAT), not reconciled.`, 520, 260, 2, { border: '#2b5d8a' });
  L('10 m: one Sentinel-2 pixel\n30 m: one Landsat pixel\nThe dark figure is 1.7 m tall', inland.x, inland.z, 8, { size: 0.06 });

  // Aerial photo (EA Vertical Aerial Photography, OGL), if it has been generated with tools/make-ortho.ps1
  const PHOTO = meta.ortho;
  if (PHOTO) {
    new THREE.ImageLoader().load('data/' + PHOTO.file, img => {
      // Where the plane did not photograph (black), paint the height colours instead of black.
      const cv = document.createElement('canvas');
      cv.width = img.width; cv.height = img.height;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(0, 0, cv.width, cv.height), d = px.data;
      const sand = new THREE.Color(0xd9cba3), clay = new THREE.Color(0x9c7a5b), field = new THREE.Color(0xa9ab84), low = new THREE.Color(0xc9c2a8), c = new THREE.Color();
      let filled = 0;
      for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
        const k = (y * cv.width + x) * 4;
        if (d[k] + d[k + 1] + d[k + 2] > 12) continue;
        const v = heights[Math.floor(y * t.rows / cv.height) * t.cols + Math.floor(x * t.cols / cv.width)];
        const h = v === t.nodata ? 0 : v * t.scale;
        if (h < 2) c.copy(low).lerp(sand, Math.max(0, (h + 1.5) / 3.5));
        else if (h < 14) c.copy(sand).lerp(clay, Math.min(1, (h - 2) / 6));
        else c.copy(clay).lerp(field, Math.min(1, (h - 14) / 3));
        c.convertLinearToSRGB();
        d[k] = c.r * 255; d[k + 1] = c.g * 255; d[k + 2] = c.b * 255; filled++;
      }
      ctx.putImageData(px, 0, 0);
      const tex = new THREE.CanvasTexture(cv);
      PHOTO.gapShare = filled / (cv.width * cv.height);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      layers.terrain.userData.setPhoto(tex);
      const r = document.querySelector('#surface-photo');
      if (r) { r.disabled = false; r.checked = true; }
      $('#photo-credit').textContent = `Aerial photo: Environment Agency, flown ${PHOTO.date}, ${PHOTO.resolution} (shown at about ${PHOTO.shown}). © Environment Agency, Open Government Licence v3.0.` + (PHOTO.gapShare > 0.001 ? ` About ${Math.round(PHOTO.gapShare * 100)}% of the area was outside the flight strip and shows height colours instead.` : '');
    });
  }
  document.querySelectorAll('input[name="surface"]').forEach(r => r.addEventListener('change', () => layers.terrain.userData.usePhoto(r.value === 'photo')));
  layers.labels.visible = false; // off by default; the panel describes each viewpoint instead
  Object.values(layers).forEach(o => scene.add(o));

  // Viewpoints: position of the viewer's feet (in VR) and a look-at target (desktop)
  const vp = (name, desc, pos, look) => ({ name, desc, pos, look });
  const ground = (x, z, up = 0) => new THREE.Vector3(x, (sample(x, z) ?? 0) + up, z);
  const viewpoints = [
    vp('Overview', 'One kilometre of the Holderness coast at Mappleton, at true scale. The cliffs are about 15 to 22 m high.', new THREE.Vector3(650, 420, 620), new THREE.Vector3(0, 0, 0)),
    vp('Cliff top at the defences', 'Standing on the cliff top beside the rock revetment. Behind the defences, the EA projects no loss. Either side, it projects tens to hundreds of metres.', ground(top0.x - 6, 0), ground(top0.x + 15, 380)),
    vp('Above the defences', 'A low aerial view of the rock revetment and groynes: the Environment Agency photograph of 17 September 2024 laid over the measured ground. Note how the cliff line steps back south of the defences.', new THREE.Vector3(top0.x + 230, 95, 170), new THREE.Vector3(top0.x - 10, 8, 10)),
    vp('Inside one satellite pixel', 'You are inside a 10 m square, the size of one Sentinel-2 pixel. The 30 m square is one Landsat pixel. To the satellite, everything inside each square is a single value.', ground(inland.x, inland.z), ground(inland.x + 40, inland.z + 20)),
    (() => {
      const e = zoneEdge(400, 1) ?? new THREE.Vector3(-300, 0, 400);
      const now = cliffTop(400);
      const d = Math.round(now.x - e.x);
      return vp('Where the cliff top is projected to be in 2105', `Standing on the projected 2105 cliff line, south of the defences. Today the cliff edge is about ${d} m east of here, so the sea is hidden behind it. The EA model projects the sea reaching this spot by 2105. A model scenario, not a measurement.`, ground(e.x + 3, e.z), ground(now.x, now.z, -2));
    })(),
    vp('Below the surface', 'Just above the sea, looking down. The land behind you was measured every metre. The seabed below is known only in blocks of about 70 × 116 m, from a different survey, on a different height datum.', new THREE.Vector3(560, 5, -260), new THREE.Vector3(820, -7, -40)),
  ];
  let current = 0;
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxDistance = 2500;

  function go(i) {
    current = (i + viewpoints.length) % viewpoints.length;
    const v = viewpoints[current];
    if (renderer.xr.isPresenting) {
      rig.position.copy(v.pos);
      rig.lookAt(new THREE.Vector3(v.look.x, v.pos.y, v.look.z));
      rig.rotateY(Math.PI); // camera looks down -z
    } else {
      rig.position.set(0, 0, 0); rig.rotation.set(0, 0, 0);
      const eye = v.pos.clone().add(new THREE.Vector3(0, current === 0 ? 0 : 1.6, 0));
      camera.position.copy(eye);
      controls.target.copy(v.look);
      controls.update();
    }
    $('#vp-name').textContent = v.name;
    $('#vp-desc').textContent = v.desc;
    document.querySelectorAll('#viewpoints button').forEach((b, j) => b.setAttribute('aria-pressed', j === current));
  }
  const list = $('#viewpoints');
  viewpoints.forEach((v, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = v.name;
    b.addEventListener('click', () => go(i));
    list.append(b);
  });
  document.querySelectorAll('[data-layer]').forEach(cb => cb.addEventListener('change', () => {
    if (cb.dataset.layer === 'ncerm') layers.terrain.userData.showZones(cb.checked);
    else layers[cb.dataset.layer].visible = cb.checked;
  }));

  // VR: trigger = next viewpoint, grip = previous. A panel in front of the viewer names the place.
  for (let k = 0; k < 2; k++) {
    const ctrl = renderer.xr.getController(k);
    ctrl.addEventListener('selectstart', () => go(current + 1));
    ctrl.addEventListener('squeezestart', () => go(current - 1));
    rig.add(ctrl);
  }
  renderer.xr.addEventListener('sessionstart', () => go(1));
  renderer.xr.addEventListener('sessionend', () => go(0));
  if ('xr' in navigator) {
    const btn = VRButton.createButton(renderer);
    btn.removeAttribute('style');
    btn.className = 'vr-btn';
    $('#vr-slot').append(btn);
  } else {
    $('#vr-slot').textContent = 'WebXR is not available in this browser. Open this page in the Quest 3 browser to enter VR.';
  }

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });
  go(0);
  renderer.setAnimationLoop(() => { if (!renderer.xr.isPresenting) controls.update(); renderer.render(scene, camera); });
  status('');
}

main().catch(e => { console.error(e); status('The world could not load: ' + e.message); });
