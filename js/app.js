// Olokun v0: map view. Plain ES module, no build step.
import { loadI18n, applyStatic, bi, en } from './i18n.js';
import { loadNotes, saveNotes, isPersistent, newId, exportNotes } from './annotate.js';

const L = window.L;
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter(k => k != null && k !== false));
  return n;
};

/* ---------- Icons (shape carries meaning, not only colour) ---------- */
const ICON_PATHS = {
  'measured': '<rect x="4" y="4" width="16" height="16"/><path d="M4 12h16M12 4v16"/>',
  'modelled': '<path d="M3 18c4-1 6-7 9-7s5 4 9 3" stroke-dasharray="3 2.2"/><circle cx="3" cy="18" r="1.6"/><path d="M18 10l3 4-4 1"/>',
  'bio-indicator': '<path d="M5 19C5 10 10 5 19 5c0 9-5 14-14 14z"/><path d="M5 19l8-8"/>',
  'situated': '<path d="M4 5h16v11H10l-5 4v-4H4z"/>',
  'cosmology': '<circle cx="12" cy="12" r="2.5"/><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12c2.8-2 5.7 2 8.5 0s5.7 2 8.5 0"/>',
  'speculation': '<path d="M12 2.8l9.2 9.2-9.2 9.2L2.8 12z" stroke-dasharray="3 2"/><path d="M10 10.2a2.1 2.1 0 1 1 3 1.9c-.7.4-1 .8-1 1.6"/><path d="M12 16.4v.2"/>',
  'absence': '<circle cx="12" cy="12" r="8" stroke-dasharray="3 2.4"/><path d="M6.6 17.4L17.4 6.6"/>',
  'site': '<path d="M12 3v18M3 12h18"/><circle cx="12" cy="12" r="4"/>',
};
function icon(name, cls = 'tag-icon') {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON_PATHS[name] || ''}</svg>`;
}
const iconEl = name => { const s = document.createElement('span'); s.innerHTML = icon(name); return s.firstChild; };

function markerIcon(tag, extra = '') {
  return L.divIcon({
    className: '',
    html: `<span class="mk t-${tag} ${extra}">${icon(tag, '')}</span>`,
    iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -14],
  });
}

const CERT_LEVEL = { high: 3, medium: 2, low: 1, unknown: 0 };
function certainty(level, note) {
  const n = CERT_LEVEL[level] ?? 0;
  const bars = el('span', { className: 'bars', ariaHidden: 'true' });
  for (let i = 0; i < 3; i++) bars.append(el('i', { className: i < n ? 'on' : '' }));
  const wrap = el('span', { className: 'cert ' + level }, bars, bi('certainty.' + level, level, { inline: true }));
  if (note) wrap.title = note;
  return wrap;
}

/* ---------- Geometry helpers ---------- */
const M_PER_DEG_LAT = 111320;
function offset(lat, lon, dx, dy) { // metres east, north
  return [lat + dy / M_PER_DEG_LAT, lon + dx / (M_PER_DEG_LAT * Math.cos(lat * Math.PI / 180))];
}
function squareBounds(latlng, sizeM) {
  const h = sizeM / 2;
  return L.latLngBounds(offset(latlng.lat, latlng.lng, -h, -h), offset(latlng.lat, latlng.lng, h, h));
}
function ring(site, i, n, r, phase = 0) {
  const a = phase + (2 * Math.PI * i) / Math.max(n, 1);
  return offset(site.lat, site.lon, r * Math.cos(a), r * Math.sin(a));
}

/* ---------- Tabs (WAI-ARIA pattern) ---------- */
function initTabs() {
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const select = t => {
    tabs.forEach(x => {
      const on = x === t;
      x.setAttribute('aria-selected', on);
      x.tabIndex = on ? 0 : -1;
      $('#' + x.getAttribute('aria-controls')).hidden = !on;
    });
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t));
    t.addEventListener('keydown', e => {
      let j = null;
      if (e.key === 'ArrowRight') j = (i + 1) % tabs.length;
      if (e.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length;
      if (e.key === 'Home') j = 0;
      if (e.key === 'End') j = tabs.length - 1;
      if (j !== null) { e.preventDefault(); tabs[j].focus(); select(tabs[j]); }
    });
  });
  return id => select($('#tab-' + id));
}

/* ---------- Main ---------- */
async function main() {
  const [sitesData, obsData, absData, srcData] = await Promise.all(
    ['sites', 'observers', 'absences', 'sources'].map(n => fetch(`data/${n}.json`).then(r => r.json()))
  );
  await loadI18n('');
  applyStatic();
  const showTab = initTabs();

  const site = sitesData.sites[0];
  const sources = Object.fromEntries(srcData.sources.map(s => [s.id, s]));
  const tags = obsData.tags;
  const tagById = Object.fromEntries(tags.map(t => [t.id, t]));

  // Header place names, bilingual
  const sn = $('#site-name');
  sn.replaceChildren(
    bi(site.name_key, site.name, { inline: true }), ' · ',
    ...site.context_keys.flatMap((k, i) => [i ? ', ' : '', bi(k, k.split('.')[1], { inline: true })])
  );

  /* Map + imagery (EOX Sentinel-2 cloudless; licences differ by year) */
  const map = L.map('map', { minZoom: 10, maxZoom: 19, zoomSnap: 0.5 }).setView([site.lat, site.lon], site.zoom);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  map.createPane('imagery').classList.add('imagery-pixelated');
  map.getPane('imagery').style.zIndex = 200;
  map.createPane('labels').style.zIndex = 300;
  map.getPane('labels').style.pointerEvents = 'none';

  const EOX = 'https://tiles.maps.eox.at/wmts/1.0.0/';
  const eoxAttr = year => `EOxCloudless <a href="https://cloudless.eox.at">https://cloudless.eox.at</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data ${year})`;
  const imagery = {
    2016: L.tileLayer(EOX + 's2cloudless_3857/default/g/{z}/{y}/{x}.jpg', {
      pane: 'imagery', maxNativeZoom: 14, maxZoom: 19,
      attribution: eoxAttr(2016) + ', <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>',
    }),
    2024: L.tileLayer(EOX + 's2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg', {
      pane: 'imagery', maxNativeZoom: 14, maxZoom: 19,
      attribution: eoxAttr(2024) + ', <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0</a>',
    }),
  };
  const labels = L.tileLayer(EOX + 'overlay_bright_3857/default/g/{z}/{y}/{x}.png', {
    pane: 'labels', maxNativeZoom: 14, maxZoom: 19,
    attribution: 'Labels: data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, rendering © <a href="https://eox.at">EOX</a> &amp; <a href="https://github.com/mapserver/basemaps">MapServer</a>',
  });
  let currentImagery = imagery[2016].addTo(map);
  labels.addTo(map);
  document.querySelectorAll('input[name="imagery"]').forEach(r => r.addEventListener('change', () => {
    map.removeLayer(currentImagery);
    currentImagery = imagery[r.value].addTo(map);
  }));
  $('#labels-toggle').addEventListener('change', e => e.target.checked ? labels.addTo(map) : map.removeLayer(labels));

  // Other observers' map layers (keyless WMS), configured per site in data/sites.json
  map.createPane('overlays').style.zIndex = 250;
  const ovBox = $('#overlay-list');
  (site.overlays || []).forEach(o => {
    const layer = L.tileLayer.wms(o.url, {
      layers: o.layers, format: 'image/png', transparent: true, version: o.version || '1.3.0',
      opacity: o.opacity ?? 0.7, attribution: o.attribution, pane: 'overlays', maxZoom: 19,
    });
    if (o.default) layer.addTo(map);
    const cb = el('input', { type: 'checkbox', checked: !!o.default });
    cb.addEventListener('change', () => cb.checked ? layer.addTo(map) : map.removeLayer(layer));
    ovBox?.append(el('label', { style: 'display:block' }, cb, ' ', o.label));
  });
  if (ovBox && !(site.overlays || []).length) ovBox.closest('fieldset')?.remove();

  L.control.scale({ metric: true, imperial: false, position: 'topright' }).addTo(map);

  // The site point itself, with where it comes from
  L.marker([site.lat, site.lon], { icon: markerIcon('site'), title: `${site.name}: OpenStreetMap point`, alt: `${site.name}: OpenStreetMap point` })
    .bindPopup(() => el('div', {},
      el('h4', { textContent: `${site.name} (OpenStreetMap point)` }),
      el('p', { textContent: site.coordinate_caveat }),
      el('p', {}, el('a', { href: site.coordinate_source_url, textContent: `${site.lat.toFixed(5)}, ${site.lon.toFixed(5)}` })),
      el('p', { className: 'note', textContent: site.coordinate_source })))
    .addTo(map);

  /* Observers, grouped by kind of knowledge */
  const groups = $('#tag-groups');
  const layerByTag = {};
  const items = obsData.items.filter(i => i.site === site.id);
  items.forEach((it, i) => { it._pos = ring(site, i, items.length, 140, Math.PI / 2); });

  function sourceLink(id) {
    const s = sources[id];
    if (!s) return document.createTextNode('No source: this is a proposal.');
    const label = `${s.authors} (${s.year}). ${s.title}.` + (s.outlet ? ` ${s.outlet}.` : '');
    const frag = el('span', {}, el('a', { href: s.url, textContent: label }));
    if (!s.verified) frag.append(el('em', { textContent: ' (citation not yet verified)' }));
    return frag;
  }

  function card(it) {
    const t = tagById[it.tag];
    return el('article', { className: `card t-${it.tag}`, id: `card-${it.id}` },
      el('h4', { textContent: it.title }),
      el('p', { textContent: it.summary }),
      el('p', { className: 'misses' }, el('strong', { textContent: 'Misses: ' }), it.misses),
      el('dl', { className: 'meta' },
        el('dt', { textContent: 'Kind' }), el('dd', {}, bi(t.label_key, t.label, { inline: true })),
        el('dt', { textContent: 'Source' }), el('dd', {}, sourceLink(it.source)),
        el('dt', { textContent: 'Date' }), el('dd', { textContent: it.date }),
        el('dt', { textContent: 'Resolution' }), el('dd', { textContent: it.resolution }),
        el('dt', { textContent: 'Certainty' }), el('dd', {}, certainty(it.certainty), el('div', { className: 'note', textContent: it.certainty_note || '' })),
      ));
  }

  function flash(node) {
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    node.classList.add('flash');
    node.tabIndex = -1;
    node.focus({ preventScroll: true });
    setTimeout(() => node.classList.remove('flash'), 1600);
  }

  function popupFor(title, tag, cert, cardId, tab) {
    const t = tagById[tag] || { label: en('tag.absence', 'Not measured'), label_key: 'tag.absence' };
    const btn = el('button', { type: 'button', className: 'link', textContent: 'Show details in panel' });
    btn.addEventListener('click', () => { map.closePopup(); showTab(tab); flash($('#' + cardId)); });
    return el('div', { className: `t-${tag}` },
      el('h4', { textContent: title, style: 'color:var(--ink)' }),
      el('p', {}, el('span', { className: 'tag-chip', innerHTML: icon(tag) }, bi(t.label_key, t.label, { inline: true }))),
      cert ? el('p', { style: 'color:var(--ink)' }, certainty(cert)) : null,
      el('p', {}, btn));
  }

  tags.forEach(t => {
    const tagItems = items.filter(i => i.tag === t.id);
    const lg = L.layerGroup().addTo(map);
    layerByTag[t.id] = lg;
    tagItems.forEach(it => {
      L.marker(it._pos, { icon: markerIcon(t.id), title: `${t.label}: ${it.title}`, alt: `${t.label}: ${it.title}` })
        .bindPopup(() => popupFor(it.title, it.tag, it.certainty, `card-${it.id}`, 'layers'))
        .addTo(lg);
    });
    const cb = el('input', { type: 'checkbox', checked: true, disabled: tagItems.length === 0 });
    cb.setAttribute('aria-label', `Show ${t.label} on the map`);
    cb.addEventListener('change', () => cb.checked ? lg.addTo(map) : map.removeLayer(lg));
    const head = el('div', { className: `tag-head t-${t.id}` },
      iconEl(t.id),
      el('h3', {}, bi(t.label_key, t.label)),
      el('span', { className: 'count', textContent: `${tagItems.length} item${tagItems.length === 1 ? '' : 's'}` }),
      cb);
    const body = tagItems.length
      ? tagItems.map(card)
      : [el('div', { className: `empty t-${t.id}` },
          bi('ui.empty_consent', t.empty_text || 'Nothing here yet.'),
          el('p', { className: 'note', style: 'margin:.4rem 0 0', textContent: 'This layer is empty on purpose. Nothing will be invented or paraphrased to fill it.' }))];
    groups.append(el('section', { className: 'tag-group', ariaLabel: t.label },
      head, el('p', { className: 'tag-blurb', textContent: t.blurb }), ...body));
  });

  /* Absences: quiet, dashed, hatched */
  const absences = absData.absences.filter(a => a.site === site.id);
  const absLayer = L.layerGroup().addTo(map);
  const absList = $('#absence-list');
  absences.forEach((a, i) => {
    const id = `abs-${a.id}`;
    L.marker(ring(site, i, absences.length, 330, Math.PI / 5), { icon: markerIcon('absence', 'absence-mk'), title: `Not measured: ${a.title}`, alt: `Not measured: ${a.title}` })
      .bindPopup(() => popupFor(a.title, 'absence', null, id, 'absences'))
      .addTo(absLayer);
    const srcs = (a.sources || []).map(s => el('li', {}, sourceLink(s)));
    absList.append(el('article', { className: 'absence', id },
      el('h4', {}, el('span', { className: 't-absence', innerHTML: icon('absence') }), bi(a.title_key, a.title)),
      el('p', { textContent: a.what }),
      el('p', {}, el('strong', { textContent: 'What we know: ' }), a.status),
      a.scope_note ? el('p', { className: 'scope', textContent: a.scope_note }) : null,
      el('p', { className: 'note' }, el('strong', { textContent: 'Why it is invisible: ' }), a.why_invisible),
      srcs.length ? el('ul', { className: 'sources' }, ...srcs) : el('p', { className: 'note', textContent: 'No source exists yet. That is the point.' })));
  });
  $('#absence-toggle').addEventListener('change', e => e.target.checked ? absLayer.addTo(map) : map.removeLayer(absLayer));

  /* Map click modes: placing scale squares or a pin */
  let mode = null; // 's10' | 's30' | 'pin' | null
  let hint = null;
  const modeButtons = { s10: $('#btn-s10'), s30: $('#btn-s30'), pin: $('#btn-pin') };
  const hints = { s10: 'Tap the map to place the 10 m square', s30: 'Tap the map to place the 30 m square', pin: 'Tap the map to drop your pin' };
  function setMode(m) {
    mode = mode === m ? null : m;
    Object.entries(modeButtons).forEach(([k, b]) => b.setAttribute('aria-pressed', k === mode));
    hint?.remove(); hint = null;
    map.getContainer().style.cursor = mode ? 'crosshair' : '';
    if (mode) {
      hint = el('div', { className: 'map-hint', textContent: hints[mode] + ' (Esc to cancel)' });
      map.getContainer().append(hint);
    }
  }
  Object.entries(modeButtons).forEach(([k, b]) => b.addEventListener('click', () => setMode(k)));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && mode) setMode(mode); });
  map.on('click', e => {
    if (mode === 's10' || mode === 's30') placeSquare(mode, e.latlng);
    else if (mode === 'pin') placePin(e.latlng);
    else return;
    setMode(mode);
  });

  /* Scale squares */
  const squares = {};
  const SQ = { s10: { m: 10, label: '10 m · Sentinel-2 pixel', color: '#ffffff', dash: null }, s30: { m: 30, label: '30 m · Landsat pixel', color: '#ffd84d', dash: '6 4' } };
  function placeSquare(k, latlng) {
    squares[k]?.remove();
    const s = SQ[k];
    squares[k] = L.rectangle(squareBounds(latlng, s.m), { color: s.color, weight: 2, dashArray: s.dash, fillOpacity: 0.12, interactive: false })
      .bindTooltip(s.label, { permanent: true, direction: 'top', className: 'scale-label', offset: [0, -4] })
      .addTo(map);
    updateReadout();
  }
  $('#btn-centre').addEventListener('click', () => {
    const c = map.getCenter();
    placeSquare('s30', c); placeSquare('s10', c);
  });
  $('#btn-clear-scale').addEventListener('click', () => { Object.values(squares).forEach(s => s?.remove()); delete squares.s10; delete squares.s30; updateReadout(); });
  function updateReadout() {
    const lat = map.getCenter().lat;
    const mpp = 40075016.686 * Math.cos(lat * Math.PI / 180) / Math.pow(2, map.getZoom() + 8);
    const px = m => m / mpp;
    const fmt = m => { const p = px(m); return p < 3 ? `${p.toFixed(1)} screen px (smaller than a dot, so zoom in)` : `${Math.round(p)} screen px`; };
    $('#scale-readout').replaceChildren(
      el('div', { textContent: `At this zoom, one screen pixel ≈ ${mpp < 1 ? mpp.toFixed(2) : mpp.toFixed(1)} m on the ground.` }),
      el('div', { textContent: `10 m (Sentinel-2 pixel) = ${fmt(10)}.` }),
      el('div', { textContent: `30 m (Landsat pixel) = ${fmt(30)}. That is 9 Sentinel-2 pixels.` }),
      el('div', { className: 'note', textContent: Object.keys(squares).length ? 'Squares placed. Zoom in and out to compare.' : 'No squares placed yet.' }));
  }
  map.on('zoomend moveend', updateReadout);
  updateReadout();

  /* Annotation (local only) */
  const annTag = $('#ann-tag');
  tags.forEach(t => annTag.append(el('option', { value: t.id, textContent: t.label })));
  annTag.value = 'speculation';
  let notes = loadNotes();
  const notesLayer = L.layerGroup().addTo(map);
  let draft = null; // { latlng, marker }

  function placePin(latlng) {
    draft?.marker.remove();
    const marker = L.marker(latlng, { icon: markerIcon(annTag.value, 'pin-draft'), draggable: true, title: 'Your pin (unsaved)', alt: 'Your pin (unsaved)' }).addTo(map);
    draft = { latlng, marker };
    marker.on('dragend', () => { draft.latlng = marker.getLatLng(); pinStatus(); });
    pinStatus();
    showTab('annotate');
  }
  function pinStatus() {
    $('#pin-status').textContent = draft
      ? `Pin at ${draft.latlng.lat.toFixed(5)}, ${draft.latlng.lng.toFixed(5)}. Drag it to adjust.`
      : 'No location yet.';
  }
  annTag.addEventListener('change', () => draft?.marker.setIcon(markerIcon(annTag.value, 'pin-draft')));
  $('#btn-pin-centre').addEventListener('click', () => placePin(map.getCenter()));

  function renderNotes() {
    notesLayer.clearLayers();
    const list = $('#ann-list');
    list.replaceChildren();
    notes.forEach(n => {
      const t = tagById[n.tag] || tags[0];
      L.marker([n.lat, n.lon], { icon: markerIcon(t.id, 'local-mk'), title: `Your local note: ${t.label}`, alt: `Your local note: ${t.label}` })
        .bindPopup(() => el('div', { className: `t-${t.id}` },
          el('h4', { textContent: 'Your local note', style: 'color:var(--ink)' }),
          el('p', {}, el('span', { className: 'tag-chip', innerHTML: icon(t.id) }, t.label)),
          el('p', { style: 'color:var(--ink)' }, certainty(n.certainty)),
          el('p', { textContent: n.note, style: 'color:var(--ink);white-space:pre-wrap' }),
          el('p', { className: 'note', textContent: 'Local demo, not shared.' })))
        .addTo(notesLayer);
      const del = el('button', { type: 'button', className: 'link', textContent: 'Delete' });
      del.addEventListener('click', () => { notes = notes.filter(x => x.id !== n.id); persist('Note deleted.'); });
      const go = el('button', { type: 'button', className: 'link', textContent: 'Show on map' });
      go.addEventListener('click', () => map.setView([n.lat, n.lon], Math.max(map.getZoom(), 16)));
      list.append(el('li', { className: `t-${t.id}` },
        el('div', { className: 'row', style: 'gap:.5rem;justify-content:space-between' },
          el('span', { className: 'tag-chip', innerHTML: icon(t.id) }, t.label), certainty(n.certainty)),
        el('p', { textContent: n.note }),
        el('p', { className: 'note', textContent: `${n.lat.toFixed(5)}, ${n.lon.toFixed(5)} · ${new Date(n.created).toLocaleString()}` }),
        el('div', { className: 'row' }, go, del)));
    });
    $('#ann-count').textContent = `(${notes.length})`;
  }
  function persist(msg) {
    const ok = saveNotes(notes);
    $('#ann-status').textContent = ok ? msg : `${msg} Storage is unavailable in this browser, so notes will vanish when you close the page. Export them first.`;
    renderNotes();
  }

  $('#ann-form').addEventListener('submit', e => {
    e.preventDefault();
    const text = $('#ann-note').value.trim();
    if (!draft) { $('#ann-status').textContent = 'Choose a location first: drop a pin or use the map centre.'; $('#btn-pin').focus(); return; }
    if (!text) { $('#ann-status').textContent = 'Write a note first.'; $('#ann-note').focus(); return; }
    notes.push({
      id: newId(), site: site.id, created: new Date().toISOString(),
      lat: +draft.latlng.lat.toFixed(6), lon: +draft.latlng.lng.toFixed(6),
      tag: annTag.value, certainty: $('#ann-cert').value, note: text,
      status: 'local-unreviewed',
    });
    draft.marker.remove(); draft = null; pinStatus();
    $('#ann-note').value = '';
    persist('Saved in this browser only.');
  });
  $('#btn-export').addEventListener('click', () => {
    if (!notes.length) { $('#ann-status').textContent = 'No notes to export yet.'; return; }
    exportNotes(notes, site.id);
    $('#ann-status').textContent = `Exported ${notes.length} note${notes.length === 1 ? '' : 's'} as JSON.`;
  });
  $('#btn-clear-ann').addEventListener('click', () => {
    if (!notes.length) return;
    if (window.confirm(`Delete all ${notes.length} local notes from this browser? This cannot be undone. Export first if you want to keep them.`)) {
      notes = []; persist('All local notes deleted.');
    }
  });
  renderNotes();
  if (!isPersistent()) $('#ann-status').textContent = 'Storage is unavailable in this browser. Notes will last only until you close the page.';
}

main().catch(err => {
  console.error(err);
  const m = document.getElementById('map');
  if (m) m.textContent = 'The observatory could not load its data. If you opened this file directly, run a local web server (see README).';
});
