import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { makeBoundary, keepInside } from './boundary.js';
import { Leaves } from './leaves.js';
import { styleCampus } from './campusstyle.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { project, unproject } from './proj.js';
import { buildWorld } from './world.js';
import { Environment } from './env.js';
import { Labels } from './labels.js';
import { buildSports } from './sports.js';
import { People } from './people.js';
import { Campus } from './campus.js';
import { FloorStack } from './floors.js';
import { IndoorView } from './indoor.js';
import { Route } from './route.js';
import { Spotlight } from './spotlight.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);
// the pixel font is also used on canvas labels (floors, rooms): start loading it right away
try { document.fonts.load('48px VT323'); } catch { /* labels fall back to a monospace font */ }
const progress = (pct, msg) => { $('#bar i').style.width = pct + '%'; if (msg) $('#loadMsg').textContent = msg; };
const nextFrame = () => new Promise((r) => setTimeout(r, 30));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ---------- load ----------
const names = ['meta', 'buildings', 'roads', 'land', 'labels', 'trees'];
let done = 0;
const loaded = await Promise.all(names.map((n) => fetch(`./data/${n}.json`).then((r) => {
  if (!r.ok) throw new Error(`data/${n}.json missing - run "npm run data" first`);
  return r.json();
}).then((j) => { progress(10 + (++done / names.length) * 40); return j; }))).catch((e) => { $('#loadMsg').textContent = e.message; throw e; });
const data = Object.fromEntries(names.map((n, i) => [n, loaded[i]]));
// optional extras: official 3D building models and sports grounds
const opt = (u, t) => fetch(u).then((r) => (r.ok ? r[t]() : null)).catch(() => null);
const [lodJson, lodBin, sports, campusData, indoorData, roomIndex] = await Promise.all([opt('./data/lod2.json', 'json'), opt('./data/lod2.bin', 'arrayBuffer'), opt('./data/sports.json', 'json'), opt('./data/campus.json', 'json'), opt('./data/indoor.json', 'json'), opt('./data/rooms/index.json', 'json')]);
data.lod2 = lodJson && lodBin ? { ...lodJson, bin: lodBin } : null;
const { meta } = data;
const { minX, maxX, minZ, maxZ } = meta.ext;

// ---------- renderer ----------
const canvas = $('#c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
const PR = Math.min(devicePixelRatio, 1.5);
renderer.setPixelRatio(PR);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1.6, 2, 70000);
scene.add(camera);

progress(55, 'Building the city…');
await nextFrame();
const world = buildWorld(data, renderer);
scene.add(world.group);
// the digital wall around the map: you can see past it, not go past it
const boundary = makeBoundary(meta.ext);
scene.add(boundary.mesh);
if (sports) scene.add(buildSports(sports, world));
const people = new People(scene, data.roads.ways, { world });
const leaves = new Leaves(scene, world); // fallen + wind-blown leaves near the camera
const spot = new Spotlight(scene, world); // makes a searched TU building pop
progress(90, 'Lighting…');
await nextFrame();
const env = new Environment(scene, camera, world, meta);

// post-processing: bloom for sun glints, lit windows and street lights
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
// guard: a single NaN/Inf pixel (e.g. from a paper-thin building triangle) would be smeared over the whole screen by
// the bloom blur and turn the view black, so replace any such pixel before the bloom
composer.addPass(new ShaderPass({
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main() { vec4 c = texture2D(tDiffuse, vUv); if (any(isnan(c)) || any(isinf(c))) c = vec4(0.0, 0.0, 0.0, 1.0); gl_FragColor = clamp(c, 0.0, 100.0); }',
}));
const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.3, 0.7, 1.4);
composer.addPass(bloom);
composer.addPass(new OutputPass());
let effects = true;

// ---------- controls ----------
const controls = new MapControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = 0.07;
controls.rotateSpeed = 0.6; controls.panSpeed = 0.7; controls.zoomSpeed = 0.7; // a little slower and calmer than the defaults
controls.minDistance = 30; controls.maxDistance = 12000; controls.maxPolarAngle = 1.5; controls.zoomToCursor = true;
let hintTimer;
function showHint() {
  const h = $('#hint'); h.innerHTML = 'Drag to move · scroll to zoom · right-drag to turn · click a building for details · <kbd>/</kbd> search'; h.style.opacity = 0.95;
  clearTimeout(hintTimer); hintTimer = setTimeout(() => (h.style.opacity = 0), 10000);
}

addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === '/') { e.preventDefault(); $('#search').focus(); return; }
  if (e.code === 'KeyM') { setMenu(!$('#drawer').classList.contains('open')); return; }
  if (e.code === 'KeyU') { toggleUI(); return; }
  if (e.code === 'Escape') {
    if (closePops()) return;
    if (route && route.picking) { route.setPicking(false); return; }
    if (route && route.stopPlay()) return;
    if (campus && campus.isOpen) { campus.close(); return; }
    if (route && route.isOpen) { route.close(); return; }
    cancelSearch();
  }
});

// click (without dragging) to inspect a building, or to pick the start of a route
let down = null;
canvas.addEventListener('pointerdown', () => { closePops(); down = { moved: 0 }; if (route) route.stopPlay(); });
addEventListener('pointermove', (e) => { if (down) down.moved += Math.abs(e.movementX) + Math.abs(e.movementY); });
addEventListener('pointerup', (e) => {
  if (down && down.moved < 6 && e.target === canvas) { if (route && route.picking) pickStart(e.clientX, e.clientY); else pick(e.clientX, e.clientY); }
  down = null;
});

// ---------- camera tween ----------
let tween = null;
function flyTo(x, z, dist = 520) {
  const off = camera.position.clone().sub(controls.target);
  const sph = new THREE.Spherical().setFromVector3(off);
  sph.radius = dist; sph.phi = clamp(sph.phi, 0.75, 1.2);
  tween = { t: 0, fromT: controls.target.clone(), toT: new THREE.Vector3(x, 0, z), fromO: off, toO: new THREE.Vector3().setFromSpherical(sph) };
}
function stepTween(dt) {
  if (!tween) return;
  tween.t = Math.min(1, tween.t + dt / 2.1);
  const k = tween.t < 0.5 ? 4 * tween.t ** 3 : 1 - (-2 * tween.t + 2) ** 3 / 2;
  controls.target.lerpVectors(tween.fromT, tween.toT, k);
  camera.position.copy(controls.target).add(tween.fromO.clone().lerp(tween.toO, k));
  if (tween.t >= 1) tween = null;
}

// ---------- labels, search, presets ----------
let campus = null, floorStack = new FloorStack(scene), indoorView = new IndoorView(scene), lastCampus = null, route = null, lastRoom = null, shownRoom = null; // shownRoom: the room on the info card, for Share
if (campusData) for (const b of campusData.buildings) { const [x, z] = project(b.points[0][0], b.points[0][1]); data.labels.push({ n: b.name.length > 30 ? b.name.slice(0, 29) + '…' : b.name, k: 'campus', id: b.id, x, z, p: 0 }); }
const labels = new Labels($('#labels'), data.labels, camera, (l) => { if (l.k === 'campus' && campus) campus.open(l.id); else flyTo(l.x, l.z, l.k === 'district' ? 900 : 380); });
const pipFlat = (x, z, r) => { let ins = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) { const ax = r[i], az = r[i + 1], bx = r[j], bz = r[j + 1]; if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) ins = !ins; } return ins; };
/** the 3D model(s) of a campus building: official LoD2 models first, then simple OpenStreetMap footprints */
function campusRows(b) {
  const rows = [], seen = new Set();
  const probes = b.points.map(([la, lo]) => project(la, lo));
  // a building made of several parts: also probe where its mapped rooms are, so every part is found
  const lv = indoorData && indoorData.levels[b.id];
  if (lv) { const all = Object.values(lv).flat(), step = Math.max(1, Math.floor(all.length / 70)); for (let i = 0; i < all.length; i += step) { const r = all[i][3]; let cx = 0, cz = 0; for (let k = 0; k < r.length; k += 2) { cx += r[k]; cz += r[k + 1]; } probes.push([cx / (r.length / 2), cz / (r.length / 2)]); } }
  for (const [px, pz] of probes) {
    let hit = null;
    for (const m of world.bGroup.children) {
      const lod = m.userData.src === 'lod2', ids = m.userData.idxs;
      for (let li = 0; li < ids.length && !hit; li++) {
        const ring = lod ? data.lod2.rows[ids[li]][10] : data.buildings[ids[li]][11][0];
        if (ring && ring.length >= 6 && pipFlat(px, pz, ring)) hit = { m, li, ring, h: m.userData.totalH[li], lod };
      }
      if (hit) break;
    }
    if (hit && !seen.has(hit.m.id + ':' + hit.li)) { seen.add(hit.m.id + ':' + hit.li); rows.push(hit); }
  }
  return rows;
}
/** fly to a TU Dresden building and highlight its 3D model; returns its height */
function showCampusBuilding(b) {
  clearSelection();
  const rows = campusRows(b);
  const pts = b.points.map(([la, lo]) => project(la, lo));
  const cx = pts.reduce((q, p) => q + p[0], 0) / pts.length, cz = pts.reduce((q, p) => q + p[1], 0) / pts.length;
  const span = Math.max(...pts.map((p) => Math.hypot(p[0] - cx, p[1] - cz)), 20);
  flyTo(cx, cz, Math.max(190, Math.min(520, span * 2.6 + 150)));
  if (!rows.length) { lastCampus = null; return { height: 0 }; }
  // merged highlight of all parts of the building
  const parts = rows.map((r) => {
    const ts = r.m.userData.triStart, idx = r.m.geometry.index.array, pos = r.m.geometry.attributes.position.array, n = (ts[r.li + 1] - ts[r.li]) * 3, hp = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const v = idx[ts[r.li] * 3 + i] * 3; hp[i * 3] = pos[v]; hp[i * 3 + 1] = pos[v + 1]; hp[i * 3 + 2] = pos[v + 2]; }
    return hp;
  });
  const all = new Float32Array(parts.reduce((q, p) => q + p.length, 0)); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  const H = Math.max(...rows.map((r) => r.h));
  spot.show(all, rows.map((r) => r.ring), H); focusLabel(b.id); selected = true; setSearch(b.name);
  lastCampus = { b, rings: rows.map((r) => r.ring), H };
  $('#info').innerHTML = '<h3>' + esc(b.name) + ' (' + b.code + ')</h3><div class="sub">TU Dresden' + (b.address ? ' · ' + esc(b.address) : '') + '</div>'
    + '<div class="row"><span>Height</span><b>' + H.toFixed(1) + ' m</b></div><div class="row"><span>Parts</span><b>' + rows.length + '</b></div>';
  return { height: H };
}
/** show the chosen floor of a campus building as a box in 3D */
const roomFiles = new Map();
let floorTok = 0;
/** room outlines imported from the Campus Navigator plans, loaded once per building */
function loadRooms(id) {
  if (!roomIndex || !roomIndex.buildings[id]) return Promise.resolve(null);
  if (!roomFiles.has(id)) roomFiles.set(id, fetch('./data/rooms/' + id + '.json').then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return roomFiles.get(id);
}
// buildings whose outline is symmetric: rooms are stored in plan coordinates with several orientation candidates;
// the chosen one (default: best overlap) is remembered per browser
const orientKey = (id) => 'campus-orient-' + id;
function getOrient(id) { try { return +localStorage.getItem(orientKey(id)) || 0; } catch { return 0; } }
function setOrient(id, k) { try { localStorage.setItem(orientKey(id), String(k)); } catch { /* private mode: not remembered */ } }
function worldRooms(data) {
  const k = getOrient(data.id) % data.cands.length;
  data._w ||= {};
  if (data._w[k]) return data._w[k];
  const C = data.cands[k].A, out = {};
  for (const [lv, recs] of Object.entries(data.levels)) {
    const Bm = data.base[lv]; if (!Bm) continue;
    const M = [C[0] * Bm[0] + C[1] * Bm[3], C[0] * Bm[1] + C[1] * Bm[4], C[0] * Bm[2] + C[1] * Bm[5] + C[2], C[3] * Bm[0] + C[4] * Bm[3], C[3] * Bm[1] + C[4] * Bm[4], C[3] * Bm[2] + C[4] * Bm[5] + C[5]];
    out[lv] = recs.map((r) => { const q = r[3], o = new Array(q.length); for (let i = 0; i < q.length; i += 2) { o[i] = +(M[0] * q[i] + M[1] * q[i + 1] + M[2]).toFixed(2); o[i + 1] = +(M[3] * q[i] + M[4] * q[i + 1] + M[5]).toFixed(2); } return [r[0], r[1], r[2], o, r[4]]; });
  }
  return (data._w[k] = out);
}
async function orientCampus(b, step) {
  const d = await loadRooms(b.id);
  if (!d || !d.uncertain) return null;
  const n = d.cands.length, k = (((getOrient(b.id) + step) % n) + n) % n;
  setOrient(b.id, k);
  if (step && campus && campus.floor != null) await showCampusFloor(b, campus.floor);
  return { k, n };
}
async function showCampusFloor(b, floorId) {
  if (!lastCampus || lastCampus.b !== b) return;
  const tok = ++floorTok;
  const nav = await loadRooms(b.id);
  if (tok !== floorTok || !lastCampus || lastCampus.b !== b) return;
  const levels = (b.floors || []).map((f) => parseInt(f.id, 10)).sort((p, q) => p - q);
  const sel = parseInt(floorId, 10), recs = (nav && (nav.uncertain ? worldRooms(nav) : nav.levels)[sel]) || (indoorData && indoorData.levels[b.id] && indoorData.levels[b.id][sel]);
  const r = floorStack.show(lastCampus.rings, lastCampus.H, levels.length ? levels : [0], sel, !(recs && recs.length));
  if (recs && recs.length && r) indoorView.show(recs, sel * r.floorHeight, r.floorHeight); else indoorView.clear();
  lastCampus.level = sel;
  // back on the floor of the searched room: light it up again
  if (shownRoom && shownRoom.id === b.id && shownRoom.level === sel) lastRoom = indoorView.focus(shownRoom.ref);
}
/** a room was chosen (search or click): highlight it and fly close */
function focusRoom(ref) {
  const p = indoorView.focus(ref);
  if (p) lastRoom = p;
  if (p) { flyTo(p.x, p.z, 75); showRoomInfo(p.rec); }
  return p;
}
/** a room that is not in the 3D data: say so, give its floor, and keep the official plan one click away */
function noRoomInfo(b, lvl, ref, why = 'estimated') {
  const fid = lvl < 0 ? String(lvl) : String(lvl).padStart(2, '0');
  selected = true;
  $('#info').innerHTML = '<h3>Room ' + esc(ref) + '</h3><div class="sub">' + esc(b.name) + ' (' + b.code + ') · Etage ' + lvl + '</div><div class="row"><span style="color:#e8c45a">' + (why === 'unplaced' ? 'Etage ' + lvl + ' is certain (from the TU floor plan), but the plan of this floor could not be lined up with the 3D building yet, so the room is not drawn. Find it on the official plan:' : 'Floor estimated from the room number. This room is not mapped in 3D yet; find it on the official plan.') + '</span></div>';
  const r = document.createElement('div'); r.className = 'row'; r.innerHTML = '<button class="chip on">Open floor plan (Etage ' + lvl + ')</button>'; r.firstChild.onclick = () => campus.openFloor(b.id, fid); $('#info').appendChild(r);
  shownRoom = { id: b.id, level: lvl, ref, unplaced: why === 'unplaced', estimated: why !== 'unplaced' };
  setSearch(b.code + ' ' + ref);
  addDirections(shownRoom);
}
function showRoomInfo(rec) {
  if (!lastCampus) return;
  const b = lastCampus.b, lvl = lastCampus.level, fid = lvl < 0 ? String(lvl) : String(lvl).padStart(2, '0'), nb = indoorView.neighbours(rec);
  $('#info').innerHTML = '<h3>Room ' + esc(rec[1] || rec[2] || '(unnamed)') + '</h3><div class="sub">' + esc(b.name) + ' (' + b.code + ') · Etage ' + lvl + (rec[2] && rec[1] ? ' · ' + esc(rec[2]) : '') + '</div>'
    + (nb.length ? '<div class="row"><span>Next to</span><b>' + nb.map(esc).join(', ') + '</b></div>' : '')
    + '<div class="row"><span style="color:var(--dim)">' + (b.navRooms ? 'Room outline: TU Dresden Campus Navigator (© TU Dresden)' : 'Mapped in OpenStreetMap') + '</span></div>';
  const r = document.createElement('div'); r.className = 'row'; r.innerHTML = '<button class="chip on">Open floor plan (Etage ' + lvl + ')</button>';
  r.firstChild.onclick = () => campus.openFloor(b.id, fid); $('#info').appendChild(r);
  shownRoom = rec[1] || rec[2] ? { id: b.id, level: lvl, ref: rec[1] || rec[2] } : null;
  if (shownRoom) { setSearch(b.code + ' ' + shownRoom.ref); addDirections(shownRoom); }
}
/** a "Directions" chip under the room card */
function addDirections(r) {
  if (!route) return;
  const row = $('#info').lastElementChild, x = document.createElement('button'); x.className = 'chip'; x.textContent = 'Directions'; x.title = 'Walking route to this room';
  x.onclick = () => route.toRoom(r); row.appendChild(x);
}
function addCampusButton(ring) {
  const cb = campus && campus.byRing(ring);
  if (!cb) return;
  const r = document.createElement('div'); r.className = 'row';
  r.innerHTML = '<button class="chip on">Rooms &amp; floor plans (' + cb.code + ')</button>';
  r.firstChild.onclick = () => campus.open(cb.id);
  $('#info').appendChild(r);
}
// TU Dresden buildings: navy roofs + neon underglow
const campusStyle = campusData ? styleCampus(scene, world, data, campusData, indoorData) : null;
if (campusData) {
  campus = new Campus(campusData, { show3D: showCampusBuilding, floor: showCampusFloor, room: (b, lvl, ref) => focusRoom(ref), noRoom: noRoomInfo, orient: orientCampus, look: (b) => (lastRoom ? flyTo(lastRoom.x, lastRoom.z, 75) : flyTo(...b.pts[0], 260)), directions: (b) => route && route.toBuilding(b) }, indoorData, roomIndex);
  $('#campusBtn').onclick = () => campus.toggle();
  // walking directions to any room or TU building
  route = new Route(scene, world, data, {
    campus, labels: data.labels, camera, controls, flyTo, here: () => [controls.target.x, controls.target.z], stopTween: () => (tween = null),
    rowsOf: (b) => campusRows(b).map((r) => r.ring),
    showRoom: (r) => campus.selectRoom(r),
    showBuilding: (b) => Promise.resolve(campus.select(b)),
    roomState: () => {
      if (!indoorView.active || !lastRoom || !lastCampus) return null;
      const cen = (q) => { let x = 0, z = 0; for (let i = 0; i < q.length; i += 2) { x += q[i]; z += q[i + 1]; } return [x / (q.length / 2), z / (q.length / 2)]; };
      return { x: lastRoom.x, z: lastRoom.z, y0: indoorView.y0, fh: indoorView.fh, stairs: indoorView.recs.filter((q) => q[0] === 's').map((q) => cen(q[3])) };
    },
  });
} else $('#campusBtn').style.display = 'none';
const CAMPUS = [51.0285, 13.73]; // the main campus around the lecture hall centre
const findLabel = (q) => data.labels.find((l) => l.k !== 'street' && l.n === q) || data.labels.find((l) => l.k !== 'street' && l.n.includes(q));
const PRESETS = [
  ['TU campus', ...CAMPUS, 900],
  ['Frauenkirche', 51.0519, 13.7416, 330], ['Zwinger', 51.053, 13.7339, 420], ['Semperoper', 51.0545, 13.7354, 360], ['Residenzschloss', 51.0527, 13.7368, 360],
  ['Brühlsche Terrasse', 51.0537, 13.742, 420], ['Augustusbrücke', 51.0556, 13.7397, 480], ['Goldener Reiter', 51.0584, 13.7414, 380], ['Hauptbahnhof', 51.0404, 13.7323, 600],
  ['Großer Garten', 51.0378, 13.7628, 1100], ['Altmarkt', 51.0496, 13.7381, 450], ['Neustadt', 51.0655, 13.7505, 900], ['Whole map', 51.052, 13.745, 6500],
];
for (const [name, lat, lon, dist] of PRESETS) {
  const b = document.createElement('button');
  b.className = 'chip'; b.textContent = name;
  b.onclick = () => {
    const l = ['TU campus', 'Whole map', 'Neustadt', 'Großer Garten'].includes(name) ? null : findLabel(name);
    const [x, z] = l ? [l.x, l.z] : project(lat, lon);
    flyTo(x, z, dist);
  };
  $('#presets').appendChild(b);
}
const KIND_NAME = { poi: 'Landmark', district: 'District', station: 'Station', stop: 'Tram stop', street: 'Street', campus: 'TU Dresden building', room: 'Room' };
const search = $('#search'), results = $('#results');
/** the search box says what is shown on the map; its ✕ cancels the search */
function setSearch(text) { search.value = text; $('#searchX').style.display = text ? 'block' : 'none'; }
/** the only way back to the normal map: closing the building window just minimises it */
function cancelSearch() {
  if (route) route.close();
  if (campus) campus.reset();
  clearSelection(); lastCampus = null; setSearch(''); hits = []; renderHits();
}
$('#searchX').onclick = () => { cancelSearch(); search.focus(); };
let hits = [], sel = 0;
function renderHits() {
  results.innerHTML = '';
  hits.forEach((h, i) => {
    const d = document.createElement('div');
    if (i === sel) d.className = 'sel';
    d.innerHTML = `<span></span><small>${h.room ? 'Etage ' + h.room.level : KIND_NAME[h.k]}</small>`;
    d.firstChild.textContent = h.n;
    d.onmousedown = (e) => { e.preventDefault(); go(h); };
    results.appendChild(d);
  });
  results.style.display = hits.length ? 'block' : 'none';
  if (hits.length) results.children[sel].scrollIntoView({ block: 'nearest' });
}
function go(h) {
  search.blur(); results.style.display = 'none';
  if (h.k === 'room') campus.selectRoom(h.room);
  else if (h.k === 'campus') { campus.open(h.id); campus.close(); }
  else { cancelSearch(); setSearch(h.n); flyTo(h.x, h.z, h.k === 'district' ? 900 : h.k === 'street' ? 420 : 340); setInfoPlace(h); }
}
search.addEventListener('focus', () => search.select()); // typing starts a new search
results.addEventListener('mousedown', (e) => e.preventDefault()); // scrolling the list keeps it open
search.addEventListener('input', () => {
  const q = search.value.trim().toLowerCase();
  if (!q) { cancelSearch(); return; }
  $('#searchX').style.display = 'block';
  const rank = (a, b) => a.p - b.p || a.n.length - b.n.length;
  const byCode = q.length < 2 || !campus ? [] : data.labels.filter((l) => l.k === 'campus' && l.id.startsWith(q)).map((l) => ({ ...l, n: campus.byId(l.id).name + ' (' + campus.byId(l.id).code + ')' }));
  const starts = [], has = [];
  for (const l of data.labels) { const n = l.n.toLowerCase(); if (byCode.some((b) => b.id === l.id && l.k === 'campus')) continue; if (n.startsWith(q)) starts.push(l); else if (n.includes(q)) has.push(l); }
  const roomHits = campus ? campus.searchRooms(q, null, 60).map((r) => ({ n: campus.byId(r.id).code + ' ' + r.ref, k: 'room', room: r })) : [];
  hits = byCode.concat(roomHits, starts.sort(rank).concat(has.sort(rank)).slice(0, 8)); sel = 0; renderHits();
});
search.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { sel = Math.min(hits.length - 1, sel + 1); renderHits(); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); renderHits(); e.preventDefault(); }
  else if (e.key === 'Enter' && hits[sel]) go(hits[sel]);
  else if (e.key === 'Escape') search.blur();
});
search.addEventListener('blur', () => setTimeout(() => (results.style.display = 'none'), 120));

// ---------- inspector ----------
const ray = new THREE.Raycaster();
let highlight = null, selected = false;
function clearSelection() { if (highlight) { scene.remove(highlight); highlight.geometry.dispose(); highlight = null; } selected = false; floorStack.clear(); indoorView.clear(); spot.clear(); focusLabel(null); lastRoom = shownRoom = null; }
/** while a building is in the spotlight, the other labels fade and its own label glows */
function focusLabel(id) {
  document.body.classList.toggle('spot', !!id);
  for (const it of labels.items) it.el.classList.toggle('focus', !!id && it.k === 'campus' && it.id === id);
}
/** directions: the start point picked on the map (a building or the ground) */
function pickStart(cx, cy) {
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), camera);
  const hit = world.bGroup.visible ? ray.intersectObjects(world.bGroup.children, false)[0] : null;
  const p = hit ? hit.point : ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
  if (p) route.pickAt(p.x, p.z);
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const hex6 = (n) => '#' + n.toString(16).padStart(6, '0');
function pick(cx, cy) {
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), camera);
  const hit = world.bGroup.visible ? ray.intersectObjects(world.bGroup.children, false)[0] : null;
  if (indoorView.active) { const rec = indoorView.pick(ray); if (rec) { lastRoom = indoorView.focus(rec[1] || rec[2]); showRoomInfo(rec); return; } }
  if (campus && campus.b) return; // a searched building or room stays until the search is cancelled
  clearSelection();
  if (!hit) return;
  const { idxs, triStart: ts, totalH, src: hitSrc } = hit.object.userData;
  if (hitSrc === 'lod2') { const li = pickIndex(ts, hit.faceIndex); highlightTris(hit.object, ts, hit.faceIndex); showLod2(data.lod2.rows[idxs[li]], totalH[li], hit.point); return; }
  let lo = 0, hi = ts.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ts[mid] <= hit.faceIndex) lo = mid; else hi = mid; }
  const b = data.buildings[idxs[lo]], idx = hit.object.geometry.index.array, pos = hit.object.geometry.attributes.position.array;
  const n = (ts[lo + 1] - ts[lo]) * 3, hp = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const v = idx[ts[lo] * 3 + i] * 3; hp[i * 3] = pos[v]; hp[i * 3 + 1] = pos[v + 1]; hp[i * 3 + 2] = pos[v + 2]; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(hp, 3));
  highlight = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#e9b44c', transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide }));
  highlight.renderOrder = 8; scene.add(highlight);
  selected = true;
  const [id, name, kind, , minH, , , flags, levels, wc, rc] = b;
  const h = totalH[lo];
  const official = flags & 128;
  const src = flags & 1 ? ['ok', 'surveyed height tag'] : flags & 2 ? ['ok', official ? 'official storey count' : 'from floor count'] : ['est', 'estimated'];
  const source = official
    ? '<span style="color:var(--dim)">Official register (GeoSN)</span>'
    : `<a href="https://www.openstreetmap.org/${flags & 32 ? 'relation' : 'way'}/${id}" target="_blank" rel="noopener">OpenStreetMap ↗</a>`;
  const [lat, lon] = unproject(hit.point.x, hit.point.z);
  const sw = (c) => `<i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${hex6(c)};border:1px solid rgba(255,255,255,.4);vertical-align:-1px"></i>`;
  $('#info').innerHTML = `<h3>${esc(name || (kind === 'yes' || kind === 'part' ? 'Building' : kind.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())))}</h3>
    <div class="sub">${esc(kind.replace(/_/g, ' '))}${flags & 4 ? ' · 3D part' : ''}</div>
    <div class="row"><span>Height</span><b>${h.toFixed(1)} m <span class="tag ${src[0]}">${src[1]}</span></b></div>
    ${levels ? `<div class="row"><span>Floors</span><b>${levels}</b></div>` : ''}
    ${minH > 0 ? `<div class="row"><span>Starts at</span><b>${minH.toFixed(1)} m</b></div>` : ''}
    <div class="row"><span>Roof</span><b>${sw(rc)} ${['flat', 'gabled', 'hipped', 'pyramidal', 'dome', 'onion', 'skillion'][b[6]]} <span class="tag ${flags & 64 ? 'ok">colour from aerial photo' : 'ok">colour from map tag'}</span></b></div>
    <div class="row"><span>Walls</span><b>${sw(wc)}</b></div>
    <div class="row"><span>${lat.toFixed(5)}° N ${lon.toFixed(5)}° E</span>${source}</div>`;
  addCampusButton(b[11][0]);
}
function pickIndex(ts, face) { let lo = 0, hi = ts.length - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ts[mid] <= face) lo = mid; else hi = mid; } return lo; }
function highlightTris(obj, ts, face) {
  const lo = pickIndex(ts, face), idx = obj.geometry.index.array, pos = obj.geometry.attributes.position.array;
  const n = (ts[lo + 1] - ts[lo]) * 3, hp = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const v = idx[ts[lo] * 3 + i] * 3; hp[i * 3] = pos[v]; hp[i * 3 + 1] = pos[v + 1]; hp[i * 3 + 2] = pos[v + 2]; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(hp, 3));
  highlight = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#e9b44c', transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide }));
  highlight.renderOrder = 8; scene.add(highlight);
  selected = true;
}
function showLod2(row, h, point) {
  const [, name, kind, , roof, wc, rc, addr, , flags] = row;
  const [lat, lon] = unproject(point.x, point.z);
  const sw = (c) => '<i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:' + hex6(c) + ';border:1px solid rgba(255,255,255,.4);vertical-align:-1px"></i>';
  const nice = kind === 'yes' ? '' : kind.replace(/_/g, ' ');
  const title = name || addr || (nice ? nice.replace(/^./, (c) => c.toUpperCase()) : 'Building');
  const sub = [name && addr, nice].filter(Boolean).join(' · ') || 'Official 3D model';
  $('#info').innerHTML = '<h3>' + esc(title) + '</h3><div class="sub">' + esc(sub) + '</div>'
    + '<div class="row"><span>Height</span><b>' + h.toFixed(1) + ' m <span class="tag ok">measured</span></b></div>'
    + '<div class="row"><span>Roof</span><b>' + sw(rc) + ' ' + esc(roof) + ' <span class="tag ok">' + (flags & 64 ? 'colour from aerial photo' : 'real shape') + '</span></b></div>'
    + '<div class="row"><span>Walls</span><b>' + sw(wc) + '</b></div>'
    + '<div class="row"><span>' + lat.toFixed(5) + '° N ' + lon.toFixed(5) + '° E</span><span style="color:var(--dim)">Official 3D model (GeoSN)</span></div>';
  addCampusButton(row[10]);
}
function setInfoPlace(l) {
  const [lat, lon] = unproject(l.x, l.z);
  selected = true;
  $('#info').innerHTML = `<h3>${esc(l.n)}</h3><div class="sub">${KIND_NAME[l.k]} · Dresden</div><div class="row"><span>${lat.toFixed(5)}° N ${lon.toFixed(5)}° E</span></div>`;
}
const districts = data.labels.filter((l) => l.k === 'district');
let infoTick = 0;
function updateInfo() {
  if (selected || infoTick++ % 12) return;
  const p = controls.target;
  const [lat, lon] = unproject(p.x, p.z);
  let near = null, nd = Infinity;
  for (const d of districts) { const dd = Math.hypot(d.x - p.x, d.z - p.z); if (dd < nd) { nd = dd; near = d; } }
  const dist = camera.position.distanceTo(controls.target);
  $('#info').innerHTML = `<h3>${esc(near ? near.n : 'Dresden')}</h3><div class="sub">Dresden · Saxony</div>
    <div class="row"><span>${lat.toFixed(4)}° N ${lon.toFixed(4)}° E</span><span>${dist > 1000 ? (dist / 1000).toFixed(1) + ' km out' : Math.round(dist) + ' m out'}</span></div>`;
}

// ---------- seasons & weather ----------
let season = 'autumn';
// always midday: the sun stands where it does around noon on a typical day of the season
const SEASON_DATE = { spring: [4, 20], summer: [7, 15], autumn: [10, 25], winter: [1, 15] };
function setSeason(s) {
  season = s;
  $$('[data-s]').forEach((x) => x.classList.toggle('on', x.dataset.s === s));
  $('[data-w=rain]').textContent = s === 'winter' ? 'Snow' : 'Rain';
  const [m, d] = SEASON_DATE[s];
  env.setTime(Date.UTC(new Date().getFullYear(), m - 1, d, 11, 5));
  env.setSeason(s);
  people.setSeason(s);
  leaves.setSeason(s);
}
$$('[data-s]').forEach((b) => (b.onclick = () => setSeason(b.dataset.s)));
$$('[data-w]').forEach((b) => (b.onclick = () => {
  $$('[data-w]').forEach((x) => x.classList.toggle('on', x === b));
  env.setWeather(b.dataset.w);
  leaves.setWeather(b.dataset.w);
}));

// ---------- layers / share ----------
// everything that is not navigation lives in the slide-in menu on the right
function setMenu(on) { $('#drawer').classList.toggle('open', on); $('#menuBtn').classList.toggle('on', on); }
/** close the menu; true if it was open */
function closePops() { const was = $('#drawer').classList.contains('open'); setMenu(false); return was; }
$('#menuBtn').onclick = () => setMenu(!$('#drawer').classList.contains('open'));
$('.dr-x').onclick = () => setMenu(false);
// picking a place closes the menu so you see the result; season and layers keep it open
$('#presets').addEventListener('click', (e) => { if (e.target.closest('button')) setMenu(false); });
function toggleUI() { closePops(); document.body.classList.toggle('noui'); }
$('#uiBtn').onclick = toggleUI; $('#uiRestore').onclick = toggleUI;
$$('[data-layer]').forEach((c) => c.addEventListener('change', () => {
  const on = c.checked;
  switch (c.dataset.layer) {
    case 'buildings': world.bGroup.visible = on; if (!on) cancelSearch(); break;
    case 'roads': Object.values(world.roadMeshes).forEach((m) => (m.visible = on)); world.bridges.visible = on; break;
    case 'trees': world.treeGroup.visible = on; break;
    case 'labels': labels.setEnabled(on); break;
    case 'shadows': env.shadows = on; env.apply(); break;
    case 'effects': effects = on; break;
    case 'aerial': world.setAerial(on); break;
    case 'people': people.setEnabled(on); break;
    case 'leaves': leaves.setEnabled(on); break;
  }
}));
function viewHash() {
  if (shownRoom) return '#' + new URLSearchParams({ room: shownRoom.id.toUpperCase() + '-' + shownRoom.ref, floor: shownRoom.level });
  const [lat, lon] = unproject(controls.target.x, controls.target.z);
  const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
  return `#c=${lat.toFixed(5)},${lon.toFixed(5)},${Math.round(s.radius)},${Math.round(s.phi * 57.2958)},${Math.round(s.theta * 57.2958)}&s=${season}`;
}
$('#shareBtn').onclick = async () => {
  history.replaceState(null, '', viewHash());
  try { await navigator.clipboard.writeText(location.href); $('#shareBtn').textContent = 'Link copied'; } catch { $('#shareBtn').textContent = 'Link in address bar'; }
  setTimeout(() => ($('#shareBtn').textContent = 'Share'), 1800);
};
(function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  const c = (h.get('c') || '').split(',').map(Number);
  const start = project(...CAMPUS);
  controls.target.set(start[0], 0, start[1]);
  let sph = new THREE.Spherical(900, 0.95, 0.5);
  if (c.length === 5 && c.every(isFinite)) {
    const [x, z] = project(c[0], c[1]);
    if (x > minX && x < maxX && z > minZ && z < maxZ) { controls.target.set(x, 0, z); sph = new THREE.Spherical(clamp(c[2], 30, 12000), c[3] / 57.2958, c[4] / 57.2958); }
  }
  camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(sph));
  if (SEASON_DATE[h.get('s')]) season = h.get('s');
})();

/** a room link, e.g. #room=APB-2031 or #room=APB-2031&floor=2: show that room */
async function openRoomLink() {
  const h = new URLSearchParams(location.hash.slice(1)), link = h.get('room');
  if (!link || !campus) return;
  const [, code, ref] = link.trim().match(/^([^\s-]+)[\s-]+(.+)$/) || [];
  const room = code && campus.findRoom(code, ref, h.get('floor'));
  if (route) route.close();
  if (room) { await campus.selectRoom(room); return; }
  cancelSearch(); selected = true;
  $('#info').innerHTML = '<h3>Room not found</h3><div class="sub">There is no room “' + esc(link) + '” on this map. Check the link, or search for the room at the top.</div>';
}
addEventListener('hashchange', openRoomLink); // a link pasted into an open tab

// ---------- loop ----------
let vw = 0, vh = 0;
function fitViewport() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h || (w === vw && h === vh)) return;
  vw = w; vh = h;
  renderer.setSize(w, h, false); composer.setPixelRatio(PR); composer.setSize(w, h); camera.aspect = w / h;
}
setSeason(season);
$('#stats').textContent = `${meta.counts.buildings.toLocaleString()} buildings · ${((maxX - minX) / 1000).toFixed(1)} × ${((maxZ - minZ) / 1000).toFixed(1)} km · ${meta.photoRoofs ? meta.photoRoofs.toLocaleString() + ' real roof colours' : meta.heightTaggedPct + '% surveyed heights'}`;
const clock = new THREE.Timer();
const focus = new THREE.Vector3();
function frame() {
  clock.update();
  const dt = Math.min(0.05, clock.getDelta()), time = clock.getElapsed();
  if (!(route && route.update(dt, time, env.nightF))) stepTween(dt); // "Walk it" drives the camera itself
  controls.target.x = clamp(controls.target.x, minX, maxX);
  controls.target.z = clamp(controls.target.z, minZ, maxZ);
  controls.target.y = 0;
  controls.update();
  if (camera.position.y < 4) camera.position.y = 4;
  if (keepInside(camera.position, meta.ext, 25)) { camera.lookAt(controls.target); if (camera.position.y < 700) boundary.hit(camera.position.x, camera.position.y, camera.position.z); }
  focus.copy(controls.target);
  const range = camera.position.distanceTo(controls.target) * 0.9;
  fitViewport();
  people.update(dt, focus.x, focus.z, camera.position.y);
  leaves.update(dt, focus.x, focus.z, camera.position.y);
  camera.near = clamp(camera.position.y * 0.03, 1, 30);
  camera.updateProjectionMatrix();
  boundary.update(time, dt, camera.position);
  if (campusStyle) campusStyle.update(time, env.nightF, spot.k);
  spot.update(dt, time, env.nightF, !!indoorView.focusG); indoorView.update(time, env.nightF);
  env.update(time, focus, range, vh);
  labels.update();
  updateInfo();
  if (effects) {
    bloom.threshold = 1.45 - 0.7 * env.nightF; bloom.strength = 0.22 + 0.4 * env.nightF;
    composer.render();
  } else renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
progress(100, 'Ready');
openRoomLink();
requestAnimationFrame(frame);
setTimeout(() => { $('#load').style.opacity = 0; setTimeout(() => $('#load').remove(), 700); showHint(); }, 150);
window.__app = { scene, camera, controls, renderer, world, env, people, leaves, labels, spot, indoorView, campus, route, flyTo, setSeason }; // for debugging in the console
