// Sports grounds as part of the map: football pitches (real outlines from OpenStreetMap) with full
// markings, and running tracks.
import * as THREE from 'three';
import earcut from 'earcut';

const NOISE = `
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }
`;
const PITCH_Y = 0.3, TRACK_Y = 0.27;

/** minimum-area oriented rectangle of a flat [x,z,...] ring */
function obb(r) {
  const n = r.length / 2;
  let best = null;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    let dx = r[j * 2] - r[i * 2], dz = r[j * 2 + 1] - r[i * 2 + 1];
    const len = Math.hypot(dx, dz);
    if (len < 0.5) continue;
    dx /= len; dz /= len;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (let k = 0; k < n; k++) {
      const a = r[k * 2] * dx + r[k * 2 + 1] * dz, b = -r[k * 2] * dz + r[k * 2 + 1] * dx;
      a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
    }
    const ar = (a1 - a0) * (b1 - b0);
    if (!best || ar < best.ar) best = { ar, dx, dz, a0, a1, b0, b1 };
  }
  const ca = (best.a0 + best.a1) / 2, cb = (best.b0 + best.b1) / 2;
  const o = { cx: ca * best.dx - cb * best.dz, cz: ca * best.dz + cb * best.dx, ux: best.dx, uz: best.dz, L: best.a1 - best.a0, W: best.b1 - best.b0 };
  if (o.W > o.L) { [o.L, o.W] = [o.W, o.L]; [o.ux, o.uz] = [-o.uz, o.ux]; }
  return o;
}
const inBox = (b, x, z, m = 0) => { const dx = x - b.cx, dz = z - b.cz; return Math.abs(dx * b.ux + dz * b.uz) <= b.L / 2 + m && Math.abs(-dx * b.uz + dz * b.ux) <= b.W / 2 + m; };

/** flat quad in the box's own frame; shader gets local metres in vLocal */
function boxQuad(b, margin, y) {
  const hl = b.L / 2 + margin, hw = b.W / 2 + margin, pos = [], loc = [];
  for (const [u, v] of [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]]) {
    pos.push(b.cx + b.ux * u - b.uz * v, y, b.cz + b.uz * u + b.ux * v); loc.push(u, v);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aLocal', new THREE.Float32BufferAttribute(loc, 2));
  g.setIndex([0, 2, 1, 0, 3, 2]);
  g.computeVertexNormals();
  return g;
}
function shaded(mat, uniforms, body) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = 'attribute vec2 aLocal; varying vec2 vLocal; varying vec3 vWPos;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvLocal = aLocal; vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'varying vec2 vLocal; varying vec3 vWPos;\n' + Object.keys(uniforms).map((k) => `uniform ${typeof uniforms[k].value === 'number' ? 'float' : 'vec3'} ${k};`).join('\n') + '\n' + NOISE
      + sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n' + body);
  };
  // three.js caches programs by the hook's source text, which is identical for every material made here
  const key = Object.keys(uniforms).join(',') + body.length;
  mat.customProgramCacheKey = () => key;
  return mat;
}

function pitchMaterial(L, W, s, turf, snow) {
  return shaded(new THREE.MeshStandardMaterial({ roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8 }), { uL: { value: L }, uW: { value: W }, uS: { value: s }, uTurf: { value: turf }, uSnow: snow }, `
  {
    vec2 p = vLocal; float hl = uL * 0.5, hw = uW * 0.5, s = uS;
    float d = length(vWPos - cameraPosition), fd = 1.0 - smoothstep(150.0, 900.0, d);
    vec3 g1 = mix(vec3(0.20, 0.42, 0.15), vec3(0.16, 0.45, 0.2), uTurf), g2 = g1 * 1.16;
    float stripe = mod(floor((p.x + hl) / (uL / 14.0)), 2.0);
    vec3 col = mix(g1, g2, stripe * (0.4 + 0.6 * fd));
    col *= 0.9 + 0.2 * vn(p * 1.7) * (1.0 - uTurf * 0.6);
    // wear in the goalmouths and centre circle
    float wear = exp(-pow(length(vec2(abs(p.x) - (hl - 5.0 * s), p.y * 0.7)) / (5.0 * s), 2.0)) * 0.5 + exp(-pow(length(p) / 6.0, 2.0)) * 0.25;
    col = mix(col, vec3(0.42, 0.36, 0.25), wear * (1.0 - uTurf) * (0.6 + 0.4 * vn(p * 3.0)));
    float lw = 0.06, ax = abs(p.x), ay = abs(p.y);
    float aa = max(fwidth(p.x), 0.015);
    #define LINE(dist) (1.0 - smoothstep(lw, lw + aa, dist))
    float m = 0.0;
    m = max(m, LINE(abs(ax - hl)) * step(ay, hw + lw));
    m = max(m, LINE(abs(ay - hw)) * step(ax, hl + lw));
    m = max(m, LINE(ax));
    m = max(m, LINE(abs(length(p) - 9.15 * s)));
    m = max(m, step(length(p), 0.2));
    float pd = 16.5 * s, pw = 20.16 * s, gd = 5.5 * s, gw = 9.16 * s;
    m = max(m, LINE(abs(ax - (hl - pd))) * step(ay, pw + lw));
    m = max(m, LINE(abs(ay - pw)) * step(hl - pd - lw, ax) * step(ax, hl));
    m = max(m, LINE(abs(ax - (hl - gd))) * step(ay, gw + lw));
    m = max(m, LINE(abs(ay - gw)) * step(hl - gd - lw, ax) * step(ax, hl));
    vec2 spot = vec2(hl - 11.0 * s, 0.0);
    m = max(m, step(length(vec2(ax, p.y) - spot), 0.18));
    m = max(m, LINE(abs(length(vec2(ax, p.y) - spot) - 9.15 * s)) * step(ax, hl - pd));
    m = max(m, LINE(abs(length(vec2(hl - ax, hw - ay)) - 1.0)) * step(ax, hl) * step(ay, hw));
    m *= step(ax, hl + 0.2) * step(ay, hw + 0.2);
    col = mix(col, vec3(0.93), m * (0.35 + 0.65 * fd));
    col = mix(col, vec3(0.9, 0.92, 0.95), uSnow * (0.75 - 0.3 * m));
    diffuseColor.rgb = col;
  }`);
}

function trackMaterial(S, Rin, laneW, lanes, snow) {
  return shaded(new THREE.MeshStandardMaterial({ roughness: 0.8, transparent: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }), { uS: { value: S }, uR: { value: Rin }, uLane: { value: laneW }, uN: { value: lanes }, uSnow: snow }, `
  {
    vec2 p = vLocal; float ax = abs(p.x);
    float dist = ax <= uS * 0.5 ? abs(p.y) - uR : length(vec2(ax - uS * 0.5, p.y)) - uR;
    float total = uLane * uN;
    if (dist > total + 0.35) discard;
    vec3 col;
    float aa = max(fwidth(dist), 0.015);
    if (dist < -0.15) {
      col = vec3(0.21, 0.43, 0.17) * (0.9 + 0.2 * vn(p * 1.5));
    } else {
      col = vec3(0.66, 0.24, 0.17) * (0.9 + 0.18 * vn(p * 4.0));
      float k = dist / uLane, line = 1.0 - smoothstep(0.025, 0.025 + aa / uLane, abs(k - floor(k + 0.5)));
      line *= step(-0.1, dist) * step(dist, total + 0.1) * clamp(0.035 / aa, 0.0, 1.0);
      float kerb = 1.0 - smoothstep(0.08, 0.08 + aa, abs(dist + 0.08));
      col = mix(col, vec3(0.94), max(line * 0.9, kerb));
      // finish line on the home straight
      col = mix(col, vec3(0.94), (1.0 - smoothstep(0.05, 0.05 + aa, abs(p.x - uS * 0.5 + 0.5))) * step(0.0, p.y) * step(0.0, dist));
    }
    col = mix(col, vec3(0.9, 0.92, 0.95), uSnow * 0.8);
    diffuseColor.rgb = col;
  }`);
}

// ---------------------------------------------------------------------------
export function buildSports(sports, world) {
  const group = new THREE.Group();
  const snow = world.U.uSnow;
  const boxes = [];
  const stadiums = [];
  const sketched = [];
  for (const t of sports.tracks) {
    if (!t.outer) { sketched.push(t.bbox); continue; }
    const b = obb(t.outer);
    const ratio = b.L / b.W;
    if (b.W > 55 && b.W < 110 && ratio > 1.4 && ratio < 2.4) {
      // oval athletics track: fit a standard track (straights + bends, 1.22 m lanes) to the mapped outline
      const lanes = b.W > 80 ? 6 : 4, laneW = 1.22, Rout = b.W / 2, Rin = Rout - lanes * laneW, S = b.L - b.W;
      const m = new THREE.Mesh(boxQuad(b, 0.5, TRACK_Y), trackMaterial(S, Rin, laneW, lanes, snow));
      m.receiveShadow = true; group.add(m);
      stadiums.push(b); boxes.push(b);
    } else {
      // other tracks (sprint straights etc.): fill the mapped shape with tartan
      const fl = [...t.outer], holes = [];
      for (const h of t.holes) { holes.push(fl.length / 2); fl.push(...h); }
      const pos = []; for (let i = 0; i < fl.length; i += 2) pos.push(fl[i], TRACK_Y, fl[i + 1]);
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(earcut(fl, holes.length ? holes : null).reverse()); g.computeVertexNormals();
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#a8402c', roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
      m.receiveShadow = true; group.add(m);
    }
  }
  for (const p of sports.pitches) {
    const b = obb(p.outer);
    if (b.L < 18 || b.W < 10) continue;
    const s = Math.max(0.42, Math.min(1, b.L / 105, b.W / 68));
    const turf = /artificial|tartan|rubber/.test(p.surface) ? 1 : 0;
    const mesh = new THREE.Mesh(boxQuad(b, 0.4, PITCH_Y), pitchMaterial(b.L, b.W, s, turf, snow));
    mesh.receiveShadow = true;
    // a sketched track around a full-size pitch: standard 400 m oval aligned with the pitch
    if (b.L > 60 && !stadiums.some((st) => inBox(st, b.cx, b.cz)) && sketched.some((q) => b.cx > q[0] && b.cx < q[2] && b.cz > q[1] && b.cz < q[3])) {
      const lanes = 6, laneW = 1.22, Rin = 36.5, S = 84.39, st = { ...b, L: S + 2 * (Rin + lanes * laneW), W: 2 * (Rin + lanes * laneW) };
      const tm = new THREE.Mesh(boxQuad(st, 0.5, TRACK_Y), trackMaterial(S, Rin, laneW, lanes, snow));
      tm.receiveShadow = true; group.add(tm);
      stadiums.push(st); boxes.push(st);
    }
    group.add(mesh);
    boxes.push(b);
  }
  // no trees on pitches or tracks
  const M = new THREE.Matrix4(), v = new THREE.Vector3(), zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (const im of world.treeGroup.children) {
    let changed = false;
    for (let i = 0; i < im.count; i++) {
      im.getMatrixAt(i, M); v.setFromMatrixPosition(M);
      if (boxes.some((b) => inBox(b, v.x, v.z, 1.5))) { im.setMatrixAt(i, zero); changed = true; }
    }
    if (changed) im.instanceMatrix.needsUpdate = true;
  }
  return group;
}
