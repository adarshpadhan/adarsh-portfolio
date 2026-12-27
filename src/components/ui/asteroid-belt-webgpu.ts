/// <reference types="@webgpu/types" />
import * as THREE from "three"
import {
  type BeltPlanetParams,
  type StippleMode,
  ORBIT_K,
  beltDensity,
  cameraDistance,
  frameCenter,
  hexToRgb,
  rng,
  rockSize,
} from "./asteroid-belt-planet"

export type PlanetScene = {
  render: (o: {
    time: number
    width: number
    height: number
    dpr: number
    par: [number, number]
    quality: number
    tiltOffset: number
  }) => void
  dispose: () => void
  grab: (x: number, y: number, w: number, h: number) => boolean
  drag: (x: number, y: number, w: number, h: number, dt: number) => void
  release: () => void
  step: (dt: number, w: number, h: number) => void
  rockCircle: (w: number, h: number) => { x: number; y: number; r: number } | null
  burstScreen: (pts: number[], hitX: number, hitY: number, w: number, h: number) => void
}

const FOV = 28
const BAKE_W = 1536
const BAKE_H = 768
const STIPPLES: StippleMode[] = ["dither", "halftone", "none"]

// Map OpenGL clip-space Z [-1, 1] → WebGPU clip-space Z [0, 1]
const Z_TO_WGPU = new THREE.Matrix4().set(
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 0.5, 0.5,
  0, 0, 0, 1,
)

// ---------------------------------------------------------------------------
// Rock geometry (identical to the WebGL path so both backends match exactly)

function icosphere(detail: number) {
  const t = (1 + Math.sqrt(5)) / 2
  const verts: number[][] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map(([x, y, z]) => {
    const l = Math.hypot(x, y, z)
    return [x / l, y / l, z / l]
  })
  let faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ]
  for (let d = 0; d < detail; d++) {
    const cache = new Map<string, number>()
    const mid = (a: number, b: number) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`
      const hit = cache.get(key)
      if (hit !== undefined) return hit
      const [x, y, z] = [0, 1, 2].map((i) => (verts[a][i] + verts[b][i]) / 2)
      const l = Math.hypot(x, y, z)
      verts.push([x / l, y / l, z / l])
      cache.set(key, verts.length - 1)
      return verts.length - 1
    }
    const next: number[][] = []
    for (const [a, b, c] of faces) {
      const ab = mid(a, b)
      const bc = mid(b, c)
      const ca = mid(c, a)
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca])
    }
    faces = next
  }
  return { verts, faces }
}

function valueNoise3(seed: number) {
  const h = (x: number, y: number, z: number) => {
    let n = (x * 374761393 + y * 668265263 + z * 1274126177 + seed * 69069) | 0
    n = Math.imul(n ^ (n >>> 13), 1274126177)
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296
  }
  const s = (u: number) => u * u * (3 - 2 * u)
  return (x: number, y: number, z: number) => {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z)
    const u = s(x - X), v = s(y - Y), w = s(z - Z)
    const l = (a: number, b: number, k: number) => a + (b - a) * k
    return l(
      l(l(h(X, Y, Z), h(X + 1, Y, Z), u), l(h(X, Y + 1, Z), h(X + 1, Y + 1, Z), u), v),
      l(l(h(X, Y, Z + 1), h(X + 1, Y, Z + 1), u), l(h(X, Y + 1, Z + 1), h(X + 1, Y + 1, Z + 1), u), v),
      w,
    )
  }
}

function rockGeometry(detail: number, shapeSeed: number) {
  const { verts, faces } = icosphere(detail)
  const noise = valueNoise3(shapeSeed * 131 + 17)
  const rand = rng(shapeSeed * 7.31 + 3)
  const planes: [number, number, number, number][] = []
  const chips = 4 + Math.floor(rand() * 4)
  for (let i = 0; i < chips; i++) {
    const z = rand() * 2 - 1
    const a = rand() * Math.PI * 2
    const r = Math.sqrt(1 - z * z)
    planes.push([r * Math.cos(a), r * Math.sin(a), z, 0.62 + rand() * 0.28])
  }
  const pos = new Float32Array(verts.length * 3)
  verts.forEach(([x, y, z], i) => {
    const f = (k: number, o: number) => noise(x * k + o, y * k + o * 1.7, z * k - o)
    const d = 1 + 0.42 * (f(1.1, 3) - 0.5) + 0.2 * (f(2.6, 9) - 0.5) + 0.08 * (f(6, 21) - 0.5)
    let px = x * d, py = y * d, pz = z * d
    for (const [nx, ny, nz, off] of planes) {
      const s = px * nx + py * ny + pz * nz
      if (s > off) {
        const k = (s - off) * 0.92
        px -= nx * k
        py -= ny * k
        pz -= nz * k
      }
    }
    pos[i * 3] = px
    pos[i * 3 + 1] = py
    pos[i * 3 + 2] = pz
  })
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3))
  g.setIndex(faces.flat())
  g.computeVertexNormals()
  const norm = g.getAttribute("normal").array as Float32Array
  const idx = new Uint32Array(g.index!.array)
  g.dispose()
  return { pos, norm, idx }
}

// ---------------------------------------------------------------------------
// WGSL shaders (1:1 port of the GLSL shaders)

const WGSL_COMMON = /* wgsl */ `
struct Frame {
  viewProj: mat4x4f,
  beltMat: mat4x4f,
  planetMat: mat4x4f,
  light: vec4f,      // xyz = light dir, w = inRadius
  params: vec4f,     // x = outRadius, y = time, z = omega, w = px
  camPos: vec4f,     // xyz = cameraPos, w = relief
  beltN: vec4f,      // xyz = belt normal, w = beltShadow
  sceneInfo: vec4f,  // x = sceneW, y = sceneH, z = dprScale, w = haze
};

@group(0) @binding(0) var<uniform> uFrame: Frame;

fn hash13(p_in: vec3f) -> f32 {
  var p3 = fract(p_in * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

fn noise3(p: vec3f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = mix(
    mix(hash13(i), hash13(i + vec3f(1.0, 0.0, 0.0)), u.x),
    mix(hash13(i + vec3f(0.0, 1.0, 0.0)), hash13(i + vec3f(1.0, 1.0, 0.0)), u.x),
    u.y,
  );
  let b = mix(
    mix(hash13(i + vec3f(0.0, 0.0, 1.0)), hash13(i + vec3f(1.0, 0.0, 1.0)), u.x),
    mix(hash13(i + vec3f(0.0, 1.0, 1.0)), hash13(i + vec3f(1.0, 1.0, 1.0)), u.x),
    u.y,
  );
  return mix(a, b, u.z);
}

fn beltDensity(r: f32) -> f32 {
  let t = (r - uFrame.light.w) / (uFrame.params.x - uFrame.light.w);
  if (t < 0.0 || t > 1.0) { return 0.0; }
  var e = smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.72, 1.0, t));
  let g1 = (t - 0.38) / 0.035;
  let g2 = (t - 0.63) / 0.02;
  e *= 1.0 - 0.45 * exp(-(g1 * g1));
  e *= 1.0 - 0.3 * exp(-(g2 * g2));
  return e;
}

fn planetShadow(p: vec3f) -> f32 {
  let b = dot(p, uFrame.light.xyz);
  if (b > 0.0) { return 1.0; }
  let d = sqrt(max(dot(p, p) - b * b, 0.0));
  return smoothstep(0.96, 1.04, d);
}

fn axisAngle(a: vec3f, t: f32) -> mat3x3f {
  let c = cos(t);
  let s = sin(t);
  let k = 1.0 - c;
  return mat3x3f(
    vec3f(c + a.x * a.x * k, a.y * a.x * k + a.z * s, a.z * a.x * k - a.y * s),
    vec3f(a.x * a.y * k - a.z * s, c + a.y * a.y * k, a.z * a.y * k + a.x * s),
    vec3f(a.x * a.z * k + a.y * s, a.y * a.z * k - a.x * s, c + a.z * a.z * k),
  );
}

fn inverseMat3(m: mat3x3f) -> mat3x3f {
  let a = m[0]; let b = m[1]; let c = m[2];
  let r0 = cross(b, c);
  let r1 = cross(c, a);
  let r2 = cross(a, b);
  let det = dot(a, r0);
  if (abs(det) < 1e-8) { return m; }
  let invDet = 1.0 / det;
  return mat3x3f(
    vec3f(r0.x, r1.x, r2.x) * invDet,
    vec3f(r0.y, r1.y, r2.y) * invDet,
    vec3f(r0.z, r1.z, r2.z) * invDet,
  );
}
`

const WGSL_FULLSCREEN_VERT = /* wgsl */ `
@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> @builtin(position) vec4f {
  var pos = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(pos[vid], 0.0, 1.0);
}
`

const WGSL_BAKE = /* wgsl */ `
struct BakeUniforms {
  size: vec2f,
  seed: f32,
  craters: f32,
  maria: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};
@group(0) @binding(0) var<uniform> uBake: BakeUniforms;

const PI: f32 = 3.14159265;

fn hash13b(p_in: vec3f) -> f32 {
  var p3 = fract(p_in * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

fn noise3b(p: vec3f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = mix(
    mix(hash13b(i), hash13b(i + vec3f(1.0, 0.0, 0.0)), u.x),
    mix(hash13b(i + vec3f(0.0, 1.0, 0.0)), hash13b(i + vec3f(1.0, 1.0, 0.0)), u.x),
    u.y,
  );
  let b = mix(
    mix(hash13b(i + vec3f(0.0, 0.0, 1.0)), hash13b(i + vec3f(1.0, 0.0, 1.0)), u.x),
    mix(hash13b(i + vec3f(0.0, 1.0, 1.0)), hash13b(i + vec3f(1.0, 1.0, 1.0)), u.x),
    u.y,
  );
  return mix(a, b, u.z);
}

fn hash43(p: vec3f) -> vec4f {
  var p4 = fract(vec4f(p.x, p.y, p.z, p.x) * vec4f(0.1031, 0.1030, 0.0973, 0.1099));
  p4 += dot(p4, p4.wzxy + 33.33);
  return fract((p4.xxyz + p4.yzzw) * p4.zywx);
}

fn smin(a: f32, b: f32, k: f32) -> f32 {
  let h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

fn smax(a: f32, b: f32, k: f32) -> f32 {
  return -smin(-a, -b, k);
}

fn craterLayer(p: vec3f, scale: f32, dens: f32, seed: f32) -> f32 {
  let g = p * scale + seed;
  let i = floor(g);
  let f = g - i;
  var h = 0.0;
  for (var z = -1; z <= 1; z++) {
    for (var y = -1; y <= 1; y++) {
      for (var x = -1; x <= 1; x++) {
        let o = vec3f(f32(x), f32(y), f32(z));
        let rnd = hash43(i + o + seed * 1.37);
        if (rnd.w > dens) { continue; }
        let rad = 0.16 + 0.3 * fract(rnd.w * 91.7 + rnd.x * 3.1);
        let c = o + 0.15 + rnd.xyz * 0.7;
        let q = length(f - c) / rad;
        if (q > 1.9) { continue; }
        let cav = q * q - 1.0;
        let rimX = min(q - 1.75, 0.0);
        let age = fract(rnd.x * 17.3 + rnd.y * 5.1);
        let rim = (0.18 + 0.3 * age) * rimX * rimX;
        var s = smax(cav, -0.3 - 0.2 * age, 0.3);
        s = smin(s, rim, 0.32);
        h += s * rad * (0.35 + 0.65 * age);
      }
    }
  }
  return h / scale;
}

fn fbm(p_in: vec3f) -> f32 {
  var p = p_in;
  var s = 0.0;
  var a = 0.5;
  for (var i = 0; i < 5; i++) {
    s += a * noise3b(p);
    p = p * 2.03 + 11.7;
    a *= 0.5;
  }
  return s;
}

@fragment
fn fs_main(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let uv = fc.xy / uBake.size;
  let lon = (uv.x - 0.5) * 2.0 * PI;
  let lat = (uv.y - 0.5) * PI;
  let d = vec3f(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
  let p = d + uBake.seed * 0.731;
  let mare = smoothstep(0.47, 0.6, fbm(p * 1.4 + 3.0)) * uBake.maria;
  let ridge = 1.0 - abs(fbm(p * 2.2 + 7.0) * 2.0 - 1.0);
  let terrain = (fbm(p * 4.0) - 0.5) * 0.07 + ridge * ridge * 0.035 + (fbm(p * 16.0) - 0.5) * 0.012;
  let k = uBake.craters;
  let cr = craterLayer(d, 2.6, 0.22 * k, uBake.seed) * 1.3
         + craterLayer(d, 6.0, 0.36 * k, uBake.seed + 7.0)
         + craterLayer(d, 13.0, 0.45 * k, uBake.seed + 13.0)
         + craterLayer(d, 29.0, 0.5 * k, uBake.seed + 29.0) * 0.9;
  let h = terrain * (1.0 - 0.7 * mare) + cr * (1.0 - 0.45 * mare) * 0.5;
  let albedo = 0.86 - 0.32 * mare + 0.1 * (fbm(p * 9.0) - 0.5) + 0.6 * clamp(-cr, 0.0, 0.05);
  return vec4f(h, clamp(albedo, 0.2, 1.0), 0.0, 1.0);
}
`

const WGSL_PLANET = /* wgsl */ `
${WGSL_COMMON}

@group(0) @binding(1) var uSurf: texture_2d<f32>;
@group(0) @binding(2) var uSurfSamp: sampler;

const PI: f32 = 3.14159265;

struct PlanetOut {
  @builtin(position) pos: vec4f,
  @location(0) obj: vec3f,
  @location(1) world: vec3f,
};

@vertex
fn vs_main(@location(0) position: vec3f) -> PlanetOut {
  var out: PlanetOut;
  let w = uFrame.planetMat * vec4f(position, 1.0);
  out.obj = position;
  out.world = w.xyz;
  out.pos = uFrame.viewProj * w;
  return out;
}

fn surf(d: vec3f) -> vec4f {
  let uv = vec2f(atan2(d.z, d.x) / (2.0 * PI) + 0.5, asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5);
  return textureSampleLevel(uSurf, uSurfSamp, uv, 0.0);
}

@fragment
fn fs_main(in: PlanetOut) -> @location(0) vec4f {
  let d = normalize(in.obj);
  let a = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(d.y) < 0.9);
  let t1 = normalize(cross(a, d));
  let t2 = cross(d, t1);
  let e = 0.0024;
  let s0 = surf(d);
  let h1 = surf(normalize(d + t1 * e)).r;
  let h2 = surf(normalize(d + t2 * e)).r;
  let g = ((h1 - s0.r) * t1 + (h2 - s0.r) * t2) / e;
  let M = mat3x3f(uFrame.planetMat[0].xyz, uFrame.planetMat[1].xyz, uFrame.planetMat[2].xyz);
  let n = normalize(M * normalize(d - uFrame.camPos.w * g));
  let ng = normalize(M * d);
  let V = normalize(uFrame.camPos.xyz - in.world);
  let uL = uFrame.light.xyz;
  var cosi = max(dot(n, uL), 0.0);
  let cosg = dot(ng, uL);
  cosi *= smoothstep(-0.06, 0.16, cosg);
  let coso = max(dot(ng, V), 0.0);
  let ls = 2.0 * cosi / (cosi + coso + 0.05);
  let lit = mix(cosi, 0.5 * ls, 0.3);

  var shade = 1.0;
  let uBN = uFrame.beltN.xyz;
  let den = dot(uL, uBN);
  if (abs(den) > 1e-3) {
    let t = -dot(in.world, uBN) / den;
    if (t > 0.0) {
      let q = in.world + uL * t;
      let rr = length(q);
      let grit = 0.55 + 0.45 * noise3(q * 9.0);
      shade = 1.0 - uFrame.beltN.w * beltDensity(rr) * grit;
    }
  }
  let lum = s0.g * (1.45 * lit * shade + 0.012);
  return vec4f(vec3f(lum), 1.0);
}
`

const WGSL_ROCK = /* wgsl */ `
${WGSL_COMMON}

struct RockOut {
  @builtin(position) pos: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) local: vec3f,
  @location(3) tone: f32,
  @location(4) size: f32,
};

@vertex
fn vs_main(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) aOrbit: vec4f,
  @location(3) aSpin: vec4f,
  @location(4) aShape: vec4f,
) -> RockOut {
  var out: RockOut;
  let r = aOrbit.x;
  let ang = aOrbit.y + uFrame.params.y * uFrame.params.z * pow(max(r, 1e-4), -1.5);
  let c = vec3f(cos(ang) * r, aOrbit.z, -sin(ang) * r);
  let R = axisAngle(normalize(aSpin.xyz), aSpin.w * uFrame.params.y + aOrbit.y * 7.0);
  let lp = R * (position * aShape.xyz) * aOrbit.w;
  let ln = normalize(R * (normal / aShape.xyz));
  let world = uFrame.beltMat * vec4f(c + lp, 1.0);
  let belt3 = mat3x3f(uFrame.beltMat[0].xyz, uFrame.beltMat[1].xyz, uFrame.beltMat[2].xyz);
  out.world = world.xyz;
  out.normal = normalize(belt3 * ln);
  out.local = position * aShape.xyz * 2.2 + aOrbit.y * 13.0;
  out.tone = aShape.w;
  out.size = aOrbit.w;
  out.pos = uFrame.viewProj * world;
  return out;
}

@fragment
fn fs_main(in: RockOut) -> @location(0) vec4f {
  var n = normalize(in.normal);
  let h = (noise3(in.local * 3.0) * 0.6 + noise3(in.local * 8.0) * 0.4) * in.size * 0.14;
  let dpx = dpdx(in.world);
  let dpy = dpdy(in.world);
  let r1 = cross(dpy, n);
  let r2 = cross(n, dpx);
  let det = dot(dpx, r1);
  let grad = sign(det) * (dpdx(h) * r1 + dpdy(h) * r2);
  n = normalize(abs(det) * n - grad);
  let uL = uFrame.light.xyz;
  let ndl = dot(n, uL);
  let sun = planetShadow(in.world);
  let lit = max(ndl, 0.0) * sun;
  let toPlanet = normalize(-in.world);
  let shine = max(dot(n, toPlanet), 0.0) * max(dot(-toPlanet, uL), 0.0) * 0.06;
  let lum = in.tone * (1.7 * lit + 0.02 + shine);
  return vec4f(vec3f(lum), 1.0);
}
`

const WGSL_DEBRIS = /* wgsl */ `
${WGSL_COMMON}

struct DebrisOut {
  @builtin(position) pos: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) local: vec3f,
  @location(3) tone: f32,
  @location(4) size: f32,
};

@vertex
fn vs_main(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) m0: vec4f,
  @location(3) m1: vec4f,
  @location(4) m2: vec4f,
  @location(5) m3: vec4f,
  @location(6) aShape: vec4f,
  @location(7) aPh: vec2f,
) -> DebrisOut {
  var out: DebrisOut;
  let M = mat4x4f(m0, m1, m2, m3);
  let world = M * vec4f(position, 1.0);
  let m3x3 = mat3x3f(M[0].xyz, M[1].xyz, M[2].xyz);
  let nMat = transpose(inverseMat3(m3x3));
  out.world = world.xyz;
  out.normal = normalize(nMat * normal);
  out.local = position * aShape.xyz * 2.2 + aPh.x * 13.0;
  out.tone = aShape.w;
  out.size = aPh.y;
  out.pos = uFrame.viewProj * world;
  return out;
}

@fragment
fn fs_main(in: DebrisOut) -> @location(0) vec4f {
  var n = normalize(in.normal);
  let h = (noise3(in.local * 3.0) * 0.6 + noise3(in.local * 8.0) * 0.4) * in.size * 0.14;
  let dpx = dpdx(in.world);
  let dpy = dpdy(in.world);
  let r1 = cross(dpy, n);
  let r2 = cross(n, dpx);
  let det = dot(dpx, r1);
  let grad = sign(det) * (dpdx(h) * r1 + dpdy(h) * r2);
  n = normalize(abs(det) * n - grad);
  let uL = uFrame.light.xyz;
  let ndl = dot(n, uL);
  let sun = planetShadow(in.world);
  let lit = max(ndl, 0.0) * sun;
  let toPlanet = normalize(-in.world);
  let shine = max(dot(n, toPlanet), 0.0) * max(dot(-toPlanet, uL), 0.0) * 0.06;
  let lum = in.tone * (1.7 * lit + 0.02 + shine);
  return vec4f(vec3f(lum), 1.0);
}
`

const WGSL_DUST = /* wgsl */ `
${WGSL_COMMON}

struct PtOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) lum: f32,
};

@vertex
fn vs_main(
  @builtin(vertex_index) vid: u32,
  @location(0) aOrbit: vec4f,
  @location(1) aTone: f32,
) -> PtOut {
  var corners = array<vec2f, 6>(
    vec2f(-0.5, -0.5), vec2f(0.5, -0.5), vec2f(0.5, 0.5),
    vec2f(-0.5, -0.5), vec2f(0.5, 0.5), vec2f(-0.5, 0.5),
  );
  let q = corners[vid];
  let r = aOrbit.x;
  let ang = aOrbit.y + uFrame.params.y * uFrame.params.z * pow(max(r, 1e-4), -1.5);
  let world = uFrame.beltMat * vec4f(cos(ang) * r, aOrbit.z, -sin(ang) * r, 1.0);
  var clip = uFrame.viewProj * world;
  let depth = max(clip.w, 1e-4);
  let px = aOrbit.w * uFrame.params.w / depth;
  let sizePx = max(px, 1.0);
  clip.x += q.x * (sizePx / max(uFrame.sceneInfo.x, 1.0)) * 2.0 * clip.w;
  clip.y += q.y * (sizePx / max(uFrame.sceneInfo.y, 1.0)) * 2.0 * clip.w;

  var out: PtOut;
  out.pos = clip;
  out.uv = q;
  out.lum = aTone * planetShadow(world.xyz) * min(px * px, 1.0);
  return out;
}

@fragment
fn fs_main(in: PtOut) -> @location(0) vec4f {
  let a = smoothstep(0.5, 0.2, length(in.uv));
  return vec4f(vec3f(in.lum * a), 1.0);
}
`

const WGSL_SHARD = /* wgsl */ `
${WGSL_COMMON}

struct PtOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) lum: f32,
};

@vertex
fn vs_main(
  @builtin(vertex_index) vid: u32,
  @location(0) position: vec3f,
  @location(1) aSize: f32,
  @location(2) aTone: f32,
) -> PtOut {
  var corners = array<vec2f, 6>(
    vec2f(-0.5, -0.5), vec2f(0.5, -0.5), vec2f(0.5, 0.5),
    vec2f(-0.5, -0.5), vec2f(0.5, 0.5), vec2f(-0.5, 0.5),
  );
  let q = corners[vid];
  var clip = uFrame.viewProj * vec4f(position, 1.0);
  let depth = max(clip.w, 1e-4);
  let px = aSize * uFrame.params.w / depth;
  let sizePx = max(px, 1.0);
  clip.x += q.x * (sizePx / max(uFrame.sceneInfo.x, 1.0)) * 2.0 * clip.w;
  clip.y += q.y * (sizePx / max(uFrame.sceneInfo.y, 1.0)) * 2.0 * clip.w;

  var out: PtOut;
  out.pos = clip;
  out.uv = q;
  out.lum = aTone * planetShadow(position) * min(px * px, 1.0) * 1.3;
  return out;
}

@fragment
fn fs_main(in: PtOut) -> @location(0) vec4f {
  let a = smoothstep(0.5, 0.2, length(in.uv));
  return vec4f(vec3f(in.lum * a), 1.0);
}
`

const WGSL_STAR = /* wgsl */ `
${WGSL_COMMON}

struct PtOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) lum: f32,
};

@vertex
fn vs_main(
  @builtin(vertex_index) vid: u32,
  @location(0) position: vec3f,
  @location(1) aStar: vec2f,
) -> PtOut {
  var corners = array<vec2f, 6>(
    vec2f(-0.5, -0.5), vec2f(0.5, -0.5), vec2f(0.5, 0.5),
    vec2f(-0.5, -0.5), vec2f(0.5, 0.5), vec2f(-0.5, 0.5),
  );
  let q = corners[vid];
  var clip = uFrame.viewProj * vec4f(position, 1.0);
  let sizePx = max(aStar.x * uFrame.sceneInfo.z, 1.0);
  clip.x += q.x * (sizePx / max(uFrame.sceneInfo.x, 1.0)) * 2.0 * clip.w;
  clip.y += q.y * (sizePx / max(uFrame.sceneInfo.y, 1.0)) * 2.0 * clip.w;

  var out: PtOut;
  out.pos = clip;
  out.uv = q;
  out.lum = aStar.y;
  return out;
}

@fragment
fn fs_main(in: PtOut) -> @location(0) vec4f {
  let a = smoothstep(0.5, 0.1, length(in.uv));
  return vec4f(vec3f(in.lum * a), 1.0);
}
`

const WGSL_HAZE = /* wgsl */ `
${WGSL_COMMON}

struct HazeOut {
  @builtin(position) pos: vec4f,
  @location(0) local: vec3f,
  @location(1) world: vec3f,
  @location(2) layer: f32,
};

@vertex
fn vs_main(@location(0) position: vec3f, @location(1) layerOffset: vec2f) -> HazeOut {
  var out: HazeOut;
  let shifted = vec3f(position.x, position.y + layerOffset.x, position.z);
  let w = uFrame.beltMat * vec4f(shifted, 1.0);
  out.local = position;
  out.world = w.xyz;
  out.layer = layerOffset.y;
  out.pos = uFrame.viewProj * w;
  return out;
}

@fragment
fn fs_main(in: HazeOut) -> @location(0) vec4f {
  let r = length(in.local.xz);
  let ang = atan2(-in.local.z, in.local.x) - uFrame.params.y * uFrame.params.z * 0.3;
  let q = vec3f(cos(ang) * r, sin(ang) * r, in.layer) * 2.2;
  let n = noise3(q) * 0.6 + noise3(q * 2.7 + 5.0) * 0.4;
  let d = beltDensity(r) * smoothstep(0.22, 0.85, n);
  let lum = d * uFrame.sceneInfo.w * 0.13 * (0.12 + 0.88 * planetShadow(in.world));
  return vec4f(vec3f(lum), 1.0);
}
`

const WGSL_POST = /* wgsl */ `
struct PostUniforms {
  res: vec2f,
  cell: f32,
  mode: f32,
  levels: f32,
  exposure: f32,
  grain: f32,
  _pad: f32,
  ink: vec4f,
  bg: vec4f,
};

@group(0) @binding(0) var<uniform> uPost: PostUniforms;
@group(0) @binding(1) var uScene: texture_2d<f32>;
@group(0) @binding(2) var uSamp: sampler;

fn hash12(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn ign(p: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))));
}

fn tone(uv: vec2f) -> f32 {
  let x = textureSampleLevel(uScene, uSamp, clamp(uv, vec2f(0.0), vec2f(1.0)), 0.0).r;
  let l = 1.0 - exp(-x * uPost.exposure * 2.6);
  return pow(clamp(l, 0.0, 1.0), 1.2);
}

@fragment
fn fs_main(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  var v: f32;
  if (uPost.mode < 0.5) {
    let cell = floor(fc.xy / uPost.cell);
    var L = tone((cell + 0.5) * uPost.cell / uPost.res);
    L += uPost.grain * 0.012 * step(0.985, hash12(cell + 3.1));
    let thr = mix(ign(cell), hash12(cell), 0.45);
    let n = uPost.levels - 1.0;
    v = clamp(floor(L * n + thr) / n, 0.0, 1.0);
  } else if (uPost.mode < 1.5) {
    let p = uPost.cell * 2.4;
    let R = mat2x2f(vec2f(0.7071, 0.7071), vec2f(-0.7071, 0.7071));
    let g = R * fc.xy / p;
    let id = floor(g) + 0.5;
    let ctr = transpose(R) * (id * p);
    let L = tone(ctr / uPost.res);
    let rad = sqrt(L) * 0.72;
    let dist = length(g - id);
    let aa = 0.7 / p;
    v = smoothstep(rad + aa, rad - aa, dist);
  } else {
    let L = tone(fc.xy / uPost.res);
    v = clamp(L + uPost.grain * 0.03 * (hash12(fc.xy) - 0.5), 0.0, 1.0);
  }
  return vec4f(mix(uPost.bg.rgb, uPost.ink.rgb, v), 1.0);
}
`

// ---------------------------------------------------------------------------
// Factory: returns null if WebGPU is unavailable or validation fails so the
// caller seamlessly falls back to the WebGL path.

export async function createWebGPUScene(
  canvas: HTMLCanvasElement,
  P: BeltPlanetParams,
  paramsRef: { current: BeltPlanetParams },
  onDeviceLost: () => void,
): Promise<PlanetScene | null> {
  if (typeof navigator === "undefined" || !("gpu" in navigator) || !navigator.gpu) {
    return null
  }

  let device: GPUDevice | null = null
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" })
    if (!adapter) return null

    device = await adapter.requestDevice()
    const context = canvas.getContext("webgpu")
    if (!context) {
      device.destroy()
      return null
    }

    const format = navigator.gpu.getPreferredCanvasFormat()
    context.configure({ device, format, alphaMode: "opaque" })

    const dev = device
    let disposed = false
    const buffers: GPUBuffer[] = []
    const textures: GPUTexture[] = []

    const makeBuffer = (data: Float32Array | Uint32Array, usage: GPUBufferUsageFlags) => {
      const buf = dev.createBuffer({
        size: Math.max(16, (data.byteLength + 3) & ~3),
        usage: usage | GPUBufferUsage.COPY_DST,
      })
      dev.queue.writeBuffer(buf, 0, data.buffer, data.byteOffset, data.byteLength)
      buffers.push(buf)
      return buf
    }

    const makeEmptyBuffer = (size: number, usage: GPUBufferUsageFlags) => {
      const buf = dev.createBuffer({ size: Math.max(16, (size + 3) & ~3), usage })
      buffers.push(buf)
      return buf
    }

    dev.pushErrorScope("validation")

    // Monitor unexpected device loss (e.g. driver reset) to fall back to WebGL
    dev.lost.then(() => {
      if (!disposed) onDeviceLost()
    })

    // ---- Shared frame uniform buffer & bind group layout --------------------
    // 3 mat4 (48 floats) + 5 vec4 (20 floats) = 68 floats = 272 bytes (16-byte aligned)
    const frameData = new Float32Array(68)
    const frameBuf = makeEmptyBuffer(frameData.byteLength, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST)

    const frameLayout = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
      ],
    })
    const frameBindGroup = dev.createBindGroup({
      layout: frameLayout,
      entries: [{ binding: 0, resource: { buffer: frameBuf } }],
    })

    // ---- Bake planet height & albedo once into rgba16float ------------------
    const bakeTex = dev.createTexture({
      size: [BAKE_W, BAKE_H],
      format: "rgba16float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    })
    textures.push(bakeTex)
    const bakeSampler = dev.createSampler({
      addressModeU: "repeat",
      addressModeV: "clamp-to-edge",
      minFilter: "linear",
      magFilter: "linear",
    })
    const bakeData = new Float32Array([BAKE_W, BAKE_H, (P.seed % 97) * 1.618, P.craters, P.maria, 0, 0, 0])
    const bakeBuf = makeBuffer(bakeData, GPUBufferUsage.UNIFORM)
    const bakeModule = dev.createShaderModule({ code: WGSL_FULLSCREEN_VERT + WGSL_BAKE })
    const bakePipeline = dev.createRenderPipeline({
      layout: "auto",
      vertex: { module: bakeModule, entryPoint: "vs_main" },
      fragment: { module: bakeModule, entryPoint: "fs_main", targets: [{ format: "rgba16float" }] },
      primitive: { topology: "triangle-list" },
    })
    const bakeBindGroup = dev.createBindGroup({
      layout: bakePipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: bakeBuf } }],
    })
    {
      const enc = dev.createCommandEncoder()
      const pass = enc.beginRenderPass({
        colorAttachments: [
          { view: bakeTex.createView(), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } },
        ],
      })
      pass.setPipeline(bakePipeline)
      pass.setBindGroup(0, bakeBindGroup)
      pass.draw(3)
      pass.end()
      dev.queue.submit([enc.finish()])
    }

    // ---- Planet geometry & pipeline -----------------------------------------
    const planetLayout = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
      ],
    })
    const planetBindGroup = dev.createBindGroup({
      layout: planetLayout,
      entries: [
        { binding: 0, resource: { buffer: frameBuf } },
        { binding: 1, resource: bakeTex.createView() },
        { binding: 2, resource: bakeSampler },
      ],
    })
    const planetMod = dev.createShaderModule({ code: WGSL_PLANET })
    const sampleCount = 4
    const planetPipeline = dev.createRenderPipeline({
      layout: dev.createPipelineLayout({ bindGroupLayouts: [planetLayout] }),
      vertex: {
        module: planetMod,
        entryPoint: "vs_main",
        buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }] }],
      },
      fragment: { module: planetMod, entryPoint: "fs_main", targets: [{ format: "rgba16float" }] },
      primitive: { topology: "triangle-list", cullMode: "back" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" },
      multisample: { count: sampleCount },
    })

    const planetGeo = new THREE.SphereGeometry(1, 192, 128)
    const planetPosBuf = makeBuffer(new Float32Array(planetGeo.getAttribute("position").array), GPUBufferUsage.VERTEX)
    const planetIdxArr = new Uint32Array(planetGeo.index!.array)
    const planetIdxBuf = makeBuffer(planetIdxArr, GPUBufferUsage.INDEX)
    const planetIdxCount = planetIdxArr.length
    planetGeo.dispose()

    // ---- Rocks --------------------------------------------------------------
    const rand = rng(P.seed)
    const gauss = () => {
      const u = Math.max(rand(), 1e-6)
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand())
    }
    type Rock = { r: number; ph: number; y: number; s: number }
    const rocks: Rock[] = []
    const clumps = Array.from({ length: 26 }, () => {
      let r = 0
      for (let k = 0; k < 40; k++) {
        r = P.beltInner + rand() * (P.beltOuter - P.beltInner)
        if (rand() < beltDensity(r, P.beltInner, P.beltOuter)) break
      }
      return { r, ph: rand() * Math.PI * 2 }
    })
    for (let i = 0; i < P.rocks; i++) {
      let r = 0
      let ph = rand() * Math.PI * 2
      if (rand() < 0.3) {
        const c = clumps[Math.floor(rand() * clumps.length)]
        r = c.r + gauss() * 0.08
        ph = c.ph + gauss() * 0.22
      } else {
        for (let k = 0; k < 40; k++) {
          r = P.beltInner + rand() * (P.beltOuter - P.beltInner)
          if (rand() < beltDensity(r, P.beltInner, P.beltOuter)) break
        }
      }
      const t = (r - P.beltInner) / (P.beltOuter - P.beltInner)
      const s = rockSize(rand()) * P.rockSize
      const y = gauss() * P.thickness * (0.55 + 0.8 * t) * (s > 0.05 ? 0.5 : 1)
      rocks.push({ r, ph, y, s })
    }

    const rockMod = dev.createShaderModule({ code: WGSL_ROCK })
    const rockPipeline = dev.createRenderPipeline({
      layout: dev.createPipelineLayout({ bindGroupLayouts: [frameLayout] }),
      vertex: {
        module: rockMod,
        entryPoint: "vs_main",
        buffers: [
          { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }] },
          { arrayStride: 12, attributes: [{ shaderLocation: 1, offset: 0, format: "float32x3" }] },
          { arrayStride: 16, stepMode: "instance", attributes: [{ shaderLocation: 2, offset: 0, format: "float32x4" }] },
          { arrayStride: 16, stepMode: "instance", attributes: [{ shaderLocation: 3, offset: 0, format: "float32x4" }] },
          { arrayStride: 16, stepMode: "instance", attributes: [{ shaderLocation: 4, offset: 0, format: "float32x4" }] },
        ],
      },
      fragment: { module: rockMod, entryPoint: "fs_main", targets: [{ format: "rgba16float" }] },
      primitive: { topology: "triangle-list", cullMode: "back" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" },
      multisample: { count: sampleCount },
    })

    type RockBatch = {
      posBuf: GPUBuffer
      normBuf: GPUBuffer
      idxBuf: GPUBuffer
      idxCount: number
      orbitBuf: GPUBuffer
      spinBuf: GPUBuffer
      formBuf: GPUBuffer
      instanceCount: number
    }
    type BaseMesh = { posBuf: GPUBuffer; normBuf: GPUBuffer; idxBuf: GPUBuffer; idxCount: number }
    type Pick = {
      orbitArr: Float32Array
      orbitBuf: GPUBuffer
      i: number
      r: number
      ph: number
      y: number
      s: number
      form: number[]
      spin: number[]
      base: BaseMesh
    }

    const rockBatches: RockBatch[] = []
    const pickables: Pick[] = []
    const baseMeshes: BaseMesh[] = []
    const SHAPES = 6
    const classes = [
      { detail: 1, test: (s: number) => s < 0.016 },
      { detail: 2, test: (s: number) => s >= 0.016 && s < 0.045 },
      { detail: 3, test: (s: number) => s >= 0.045 },
    ]
    for (const cls of classes) {
      const members = rocks.filter((k) => cls.test(k.s))
      for (let shape = 0; shape < SHAPES; shape++) {
        const list = members.filter((_, i) => i % SHAPES === shape)
        if (!list.length) continue
        const geom = rockGeometry(cls.detail, P.seed * 10 + shape)
        const base: BaseMesh = {
          posBuf: makeBuffer(geom.pos, GPUBufferUsage.VERTEX),
          normBuf: makeBuffer(geom.norm, GPUBufferUsage.VERTEX),
          idxBuf: makeBuffer(geom.idx, GPUBufferUsage.INDEX),
          idxCount: geom.idx.length,
        }
        if (cls.detail === 1) baseMeshes.push(base)
        const orbit = new Float32Array(list.length * 4)
        const spin = new Float32Array(list.length * 4)
        const form = new Float32Array(list.length * 4)
        list.forEach((k, i) => {
          orbit.set([k.r, k.ph, k.y, k.s], i * 4)
          const z = rand() * 2 - 1
          const a = rand() * Math.PI * 2
          const q = Math.sqrt(1 - z * z)
          const rate = (0.15 + rand() * 0.9) * (k.s > 0.05 ? 0.35 : 1) * (rand() < 0.5 ? -1 : 1)
          spin.set([q * Math.cos(a), q * Math.sin(a), z, rate], i * 4)
          const flat = 0.55 + rand() * 0.45
          form.set([1 + rand() * 0.6, flat, 0.75 + rand() * 0.35, 0.5 + rand() * 0.5], i * 4)
        })
        const orbitBuf = makeBuffer(orbit, GPUBufferUsage.VERTEX)
        const spinBuf = makeBuffer(spin, GPUBufferUsage.VERTEX)
        const formBuf = makeBuffer(form, GPUBufferUsage.VERTEX)
        if (cls.detail > 1) {
          list.forEach((k, i) => {
            pickables.push({
              orbitArr: orbit,
              orbitBuf,
              i,
              r: k.r,
              ph: k.ph,
              y: k.y,
              s: k.s,
              form: Array.from(form.subarray(i * 4, i * 4 + 4)),
              spin: Array.from(spin.subarray(i * 4, i * 4 + 4)),
              base,
            })
          })
        }
        rockBatches.push({
          ...base,
          orbitBuf,
          spinBuf,
          formBuf,
          instanceCount: list.length,
        })
      }
    }

    // ---- Debris pipeline (grabbed rock & shattered chunks) ------------------
    const debrisMod = dev.createShaderModule({ code: WGSL_DEBRIS })
    const debrisPipeline = dev.createRenderPipeline({
      layout: dev.createPipelineLayout({ bindGroupLayouts: [frameLayout] }),
      vertex: {
        module: debrisMod,
        entryPoint: "vs_main",
        buffers: [
          { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }] },
          { arrayStride: 12, attributes: [{ shaderLocation: 1, offset: 0, format: "float32x3" }] },
          {
            arrayStride: 64,
            stepMode: "instance",
            attributes: [
              { shaderLocation: 2, offset: 0, format: "float32x4" },
              { shaderLocation: 3, offset: 16, format: "float32x4" },
              { shaderLocation: 4, offset: 32, format: "float32x4" },
              { shaderLocation: 5, offset: 48, format: "float32x4" },
            ],
          },
          { arrayStride: 16, stepMode: "instance", attributes: [{ shaderLocation: 6, offset: 0, format: "float32x4" }] },
          { arrayStride: 8, stepMode: "instance", attributes: [{ shaderLocation: 7, offset: 0, format: "float32x2" }] },
        ],
      },
      fragment: { module: debrisMod, entryPoint: "fs_main", targets: [{ format: "rgba16float" }] },
      primitive: { topology: "triangle-list", cullMode: "back" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" },
      multisample: { count: sampleCount },
    })

    // ---- Additive blend target for dust / haze / stars / shards -------------
    const additiveTarget: GPUColorTargetState = {
      format: "rgba16float",
      blend: {
        color: { srcFactor: "one", dstFactor: "one", operation: "add" },
        alpha: { srcFactor: "one", dstFactor: "one", operation: "add" },
      },
    }

    // ---- Dust ---------------------------------------------------------------
    const dustCount = Math.round(42000 * P.dust)
    let dustOrbitBuf: GPUBuffer | null = null
    let dustToneBuf: GPUBuffer | null = null
    const dustMod = dev.createShaderModule({ code: WGSL_DUST })
    const dustPipeline = dev.createRenderPipeline({
      layout: dev.createPipelineLayout({ bindGroupLayouts: [frameLayout] }),
      vertex: {
        module: dustMod,
        entryPoint: "vs_main",
        buffers: [
          { arrayStride: 16, stepMode: "instance", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x4" }] },
          { arrayStride: 4, stepMode: "instance", attributes: [{ shaderLocation: 1, offset: 0, format: "float32" }] },
        ],
      },
      fragment: { module: dustMod, entryPoint: "fs_main", targets: [additiveTarget] },
      primitive: { topology: "triangle-list" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: false, depthCompare: "less" },
      multisample: { count: sampleCount },
    })
    if (dustCount > 0) {
      const orbit = new Float32Array(dustCount * 4)
      const toneArr = new Float32Array(dustCount)
      for (let i = 0; i < dustCount; i++) {
        let r = 0
        for (let k = 0; k < 40; k++) {
          r = P.beltInner * 0.97 + rand() * (P.beltOuter * 1.06 - P.beltInner * 0.97)
          if (rand() < Math.max(beltDensity(r, P.beltInner, P.beltOuter), 0.04)) break
        }
        const t = (r - P.beltInner) / (P.beltOuter - P.beltInner)
        orbit.set([r, rand() * Math.PI * 2, gauss() * P.thickness * (0.7 + 0.9 * t), 0.003 + rand() * rand() * 0.012], i * 4)
        toneArr[i] = 0.35 + rand() * 0.65
      }
      dustOrbitBuf = makeBuffer(orbit, GPUBufferUsage.VERTEX)
      dustToneBuf = makeBuffer(toneArr, GPUBufferUsage.VERTEX)
    }

    // ---- Haze (3 thin rings) ------------------------------------------------
    const hazeGeo = new THREE.RingGeometry(P.beltInner * 0.95, P.beltOuter * 1.04, 256, 16)
    hazeGeo.rotateX(-Math.PI / 2)
    const hazePosBuf = makeBuffer(new Float32Array(hazeGeo.getAttribute("position").array), GPUBufferUsage.VERTEX)
    const hazeIdxArr = new Uint32Array(hazeGeo.index!.array)
    const hazeIdxBuf = makeBuffer(hazeIdxArr, GPUBufferUsage.INDEX)
    const hazeIdxCount = hazeIdxArr.length
    hazeGeo.dispose()
    const hazeLayerBuf = makeBuffer(
      new Float32Array([-0.55 * P.thickness, 0, 0, 3.7, 0.55 * P.thickness, 7.4]),
      GPUBufferUsage.VERTEX,
    )
    const hazeMod = dev.createShaderModule({ code: WGSL_HAZE })
    const hazePipeline = dev.createRenderPipeline({
      layout: dev.createPipelineLayout({ bindGroupLayouts: [frameLayout] }),
      vertex: {
        module: hazeMod,
        entryPoint: "vs_main",
        buffers: [
          { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }] },
          { arrayStride: 8, stepMode: "instance", attributes: [{ shaderLocation: 1, offset: 0, format: "float32x2" }] },
        ],
      },
      fragment: { module: hazeMod, entryPoint: "fs_main", targets: [additiveTarget] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: false, depthCompare: "less" },
      multisample: { count: sampleCount },
    })

    // ---- Stars --------------------------------------------------------------
    const starCount = Math.round(700 * P.stars)
    let starPosBuf: GPUBuffer | null = null
    let starAttrBuf: GPUBuffer | null = null
    const starMod = dev.createShaderModule({ code: WGSL_STAR })
    const starPipeline = dev.createRenderPipeline({
      layout: dev.createPipelineLayout({ bindGroupLayouts: [frameLayout] }),
      vertex: {
        module: starMod,
        entryPoint: "vs_main",
        buffers: [
          { arrayStride: 12, stepMode: "instance", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }] },
          { arrayStride: 8, stepMode: "instance", attributes: [{ shaderLocation: 1, offset: 0, format: "float32x2" }] },
        ],
      },
      fragment: { module: starMod, entryPoint: "fs_main", targets: [additiveTarget] },
      primitive: { topology: "triangle-list" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: false, depthCompare: "less" },
      multisample: { count: sampleCount },
    })
    if (starCount > 0) {
      const pos = new Float32Array(starCount * 3)
      const st = new Float32Array(starCount * 2)
      for (let i = 0; i < starCount; i++) {
        const z = rand() * 2 - 1
        const a = rand() * Math.PI * 2
        const q = Math.sqrt(1 - z * z)
        pos.set([q * Math.cos(a) * 150, z * 150, q * Math.sin(a) * 150], i * 3)
        const b = Math.pow(rand(), 3)
        st.set([1 + b * 1.6, 0.12 + 0.75 * b], i * 2)
      }
      starPosBuf = makeBuffer(pos, GPUBufferUsage.VERTEX)
      starAttrBuf = makeBuffer(st, GPUBufferUsage.VERTEX)
    }

    // ---- Shards (text burst grains) & chunks --------------------------------
    const CAP = 12000
    const sPos = new Float32Array(CAP * 3)
    const sVel = new Float32Array(CAP * 3)
    const sSize = new Float32Array(CAP)
    const sTone = new Float32Array(CAP)
    const sAge = new Float32Array(CAP)
    const sOrbit = new Float32Array(CAP * 3)
    let sHead = 0
    let sUsed = 0
    const sPosBuf = makeEmptyBuffer(sPos.byteLength, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST)
    const sSizeBuf = makeEmptyBuffer(sSize.byteLength, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST)
    const sToneBuf = makeEmptyBuffer(sTone.byteLength, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST)
    const shardMod = dev.createShaderModule({ code: WGSL_SHARD })
    const shardPipeline = dev.createRenderPipeline({
      layout: dev.createPipelineLayout({ bindGroupLayouts: [frameLayout] }),
      vertex: {
        module: shardMod,
        entryPoint: "vs_main",
        buffers: [
          { arrayStride: 12, stepMode: "instance", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }] },
          { arrayStride: 4, stepMode: "instance", attributes: [{ shaderLocation: 1, offset: 0, format: "float32" }] },
          { arrayStride: 4, stepMode: "instance", attributes: [{ shaderLocation: 2, offset: 0, format: "float32" }] },
        ],
      },
      fragment: { module: shardMod, entryPoint: "fs_main", targets: [additiveTarget] },
      primitive: { topology: "triangle-list" },
      depthStencil: { format: "depth24plus", depthWriteEnabled: false, depthCompare: "less" },
      multisample: { count: sampleCount },
    })

    const CHUNKS = 160
    const chunkGeomFallback = baseMeshes[0] ?? (() => {
      const g = rockGeometry(1, P.seed * 10)
      return {
        posBuf: makeBuffer(g.pos, GPUBufferUsage.VERTEX),
        normBuf: makeBuffer(g.norm, GPUBufferUsage.VERTEX),
        idxBuf: makeBuffer(g.idx, GPUBufferUsage.INDEX),
        idxCount: g.idx.length,
      }
    })()
    const cMatData = new Float32Array(CHUNKS * 16)
    const cForm = new Float32Array(CHUNKS * 4)
    const cPh = new Float32Array(CHUNKS * 2)
    for (let i = 0; i < CHUNKS; i++) {
      cForm.set([1 + rand() * 0.6, 0.55 + rand() * 0.45, 0.75 + rand() * 0.35, 0.6 + rand() * 0.4], i * 4)
      cPh.set([rand() * 9, 0.02], i * 2)
    }
    const cMatBuf = makeEmptyBuffer(cMatData.byteLength, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST)
    const cFormBuf = makeBuffer(cForm, GPUBufferUsage.VERTEX)
    const cPhBuf = makeBuffer(cPh, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST)
    const cState = Array.from({ length: CHUNKS }, () => ({
      slot: -1,
      q: new THREE.Quaternion(),
      axis: new THREE.Vector3(0, 1, 0),
      rate: 0,
      s: 0.02,
    }))
    let cHead = 0
    let cCount = 0

    // Grabbed free rock buffers
    const freeMatData = new Float32Array(16)
    const freeMatBuf = makeEmptyBuffer(64, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST)
    const freeFormBuf = makeEmptyBuffer(16, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST)
    const freePhBuf = makeEmptyBuffer(8, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST)

    // ---- Post pass ----------------------------------------------------------
    const postMod = dev.createShaderModule({ code: WGSL_FULLSCREEN_VERT + WGSL_POST })
    const postPipeline = dev.createRenderPipeline({
      layout: "auto",
      vertex: { module: postMod, entryPoint: "vs_main" },
      fragment: { module: postMod, entryPoint: "fs_main", targets: [{ format }] },
      primitive: { topology: "triangle-list" },
    })
    const postSampler = dev.createSampler({ minFilter: "linear", magFilter: "linear" })
    const postData = new Float32Array(16)
    const postBuf = makeEmptyBuffer(postData.byteLength, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST)

    // Check for any WGSL / pipeline validation errors before committing!
    const validationErr = await dev.popErrorScope()
    if (validationErr) {
      for (const b of buffers) b.destroy()
      for (const t of textures) t.destroy()
      dev.destroy()
      return null
    }

    // ---- Scene render targets (resized dynamically) -------------------------
    let sceneW = 0
    let sceneH = 0
    let msaaColor: GPUTexture | null = null
    let resolveColor: GPUTexture | null = null
    let depthTex: GPUTexture | null = null
    let postBindGroup: GPUBindGroup | null = null

    const ensureTargets = (w: number, h: number) => {
      if (w === sceneW && h === sceneH && msaaColor && resolveColor && depthTex && postBindGroup) return
      msaaColor?.destroy()
      resolveColor?.destroy()
      depthTex?.destroy()
      sceneW = w
      sceneH = h
      msaaColor = dev.createTexture({
        size: [w, h],
        sampleCount,
        format: "rgba16float",
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      })
      resolveColor = dev.createTexture({
        size: [w, h],
        format: "rgba16float",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      })
      depthTex = dev.createTexture({
        size: [w, h],
        sampleCount,
        format: "depth24plus",
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      })
      postBindGroup = dev.createBindGroup({
        layout: postPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: postBuf } },
          { binding: 1, resource: resolveColor.createView() },
          { binding: 2, resource: postSampler },
        ],
      })
    }

    // ---- CPU transform / interaction state ----------------------------------
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 400)
    const axis = new THREE.Group()
    axis.rotation.set(-0.25, 0, 0.38)
    const planetObj = new THREE.Object3D()
    axis.add(planetObj)
    const beltObj = new THREE.Object3D()
    const beltN = new THREE.Vector3()
    const lightVec = new THREE.Vector3()
    const viewProj = new THREE.Matrix4()
    const tmpM = new THREE.Matrix4()
    const tmpV = new THREE.Vector3()
    const tmpW = new THREE.Vector3()
    const tmpQ = new THREE.Quaternion()
    const fwd = new THREE.Vector3()
    const goal = new THREE.Vector3()
    const inv = new THREE.Matrix4()
    const tanHalf = Math.tan((FOV * Math.PI) / 360)
    const omega = (r: number) => ORBIT_K * Math.pow(r, -1.5)
    let simTime = 18

    const planeHit = (x: number, y: number, w: number, h: number, through: THREE.Vector3, out: THREE.Vector3) => {
      camera.getWorldDirection(fwd)
      out.set((x / w) * 2 - 1, 1 - (y / h) * 2, 0.5).unproject(camera).sub(camera.position).normalize()
      const den = out.dot(fwd)
      const t = Math.abs(den) < 1e-6 ? 0 : tmpV.copy(through).sub(camera.position).dot(fwd) / den
      return out.multiplyScalar(t).add(camera.position)
    }

    const toScreen = (p: THREE.Vector3, w: number, h: number) => {
      camera.getWorldDirection(fwd)
      const depth = tmpV.copy(p).sub(camera.position).dot(fwd)
      tmpV.copy(p).project(camera)
      return {
        x: ((tmpV.x + 1) / 2) * w,
        y: ((1 - tmpV.y) / 2) * h,
        ppu: h / (2 * Math.max(depth, 1e-3) * tanHalf),
        front: depth > 0,
      }
    }

    const hiddenByPlanet = (p: THREE.Vector3, s: number) => {
      const d = tmpV.copy(p).sub(camera.position)
      const len = d.length()
      d.divideScalar(len)
      const b = camera.position.dot(d)
      const disc = b * b - (camera.position.lengthSq() - 1)
      if (disc < 0) return false
      return -b - Math.sqrt(disc) < len - s
    }

    type Free = {
      pick: Pick
      pos: THREE.Vector3
      vel: THREE.Vector3
      quat: THREE.Quaternion
      scale: THREE.Vector3
      axis: THREE.Vector3
      rate: number
      held: boolean
      age: number
      goal: THREE.Vector3
      offset: THREE.Vector3
    }
    let free: Free | null = null
    const regrow: { pick: Pick; t: number }[] = []

    const retire = () => {
      if (!free) return
      regrow.push({ pick: free.pick, t: 0 })
      free = null
    }

    const writeOrbitW = (pick: Pick, value: number) => {
      pick.orbitArr[pick.i * 4 + 3] = value
      dev.queue.writeBuffer(pick.orbitBuf, (pick.i * 4 + 3) * 4, pick.orbitArr.buffer, (pick.i * 4 + 3) * 4, 4)
    }

    const grab: PlanetScene["grab"] = (x, y, w, h) => {
      if (free) {
        const c = toScreen(free.pos, w, h)
        if (Math.hypot(c.x - x, c.y - y) < Math.max(free.pick.s * 1.6 * c.ppu, 22)) {
          free.held = true
          free.offset.copy(free.pos).sub(planeHit(x, y, w, h, free.pos, new THREE.Vector3()))
          free.goal.copy(free.pos)
          free.vel.set(0, 0, 0)
          return true
        }
        retire()
      }
      let best: Pick | null = null
      let bestScore = Infinity
      const at = new THREE.Vector3()
      for (const k of pickables) {
        if (k.orbitArr[k.i * 4 + 3] < k.s * 0.99) continue
        const a = k.ph + simTime * omega(k.r)
        at.set(Math.cos(a) * k.r, k.y, -Math.sin(a) * k.r).applyMatrix4(beltObj.matrixWorld)
        const c = toScreen(at, w, h)
        if (!c.front) continue
        const rpx = k.s * 1.3 * c.ppu
        const d = Math.hypot(c.x - x, c.y - y)
        if (d > Math.max(rpx * 1.4, 14)) continue
        if (hiddenByPlanet(at, k.s)) continue
        const score = d / Math.max(rpx, 4) - k.s * 4
        if (score < bestScore) {
          bestScore = score
          best = k
        }
      }
      if (!best) return false
      const k = best
      const a = k.ph + simTime * omega(k.r)
      const pos = new THREE.Vector3(Math.cos(a) * k.r, k.y, -Math.sin(a) * k.r).applyMatrix4(beltObj.matrixWorld)
      const ax = new THREE.Vector3(k.spin[0], k.spin[1], k.spin[2]).normalize()
      const quat = new THREE.Quaternion().setFromAxisAngle(ax, -(k.spin[3] * simTime + k.ph * 7)).premultiply(beltObj.quaternion)
      const scale = new THREE.Vector3(k.form[0], k.form[1], k.form[2]).multiplyScalar(k.s)
      writeOrbitW(k, 0)
      dev.queue.writeBuffer(freeFormBuf, 0, new Float32Array(k.form))
      dev.queue.writeBuffer(freePhBuf, 0, new Float32Array([k.ph, k.s]))
      const offset = pos.clone().sub(planeHit(x, y, w, h, pos, new THREE.Vector3()))
      free = {
        pick: k,
        pos,
        vel: new THREE.Vector3(),
        quat,
        scale,
        axis: ax.applyQuaternion(beltObj.quaternion),
        rate: k.spin[3] * 2.5,
        held: true,
        age: 0,
        goal: pos.clone(),
        offset,
      }
      return true
    }

    const drag: PlanetScene["drag"] = (x, y, w, h, dt) => {
      if (!free || !free.held) return
      const before = free.goal.clone()
      planeHit(x, y, w, h, free.pos, free.goal).add(free.offset)
      if (dt > 1e-4) free.vel.lerp(before.sub(free.goal).multiplyScalar(-1 / dt), 0.45)
    }

    const release: PlanetScene["release"] = () => {
      if (!free || !free.held) return
      free.held = false
      free.age = 0
      if (free.vel.length() > 30) free.vel.setLength(30)
    }

    const orbitPoint = (r: number, ph: number, y: number, t: number, out: THREE.Vector3) => {
      const a = ph + t * omega(r)
      return out.set(Math.cos(a) * r, y, -Math.sin(a) * r).applyMatrix4(beltObj.matrixWorld)
    }

    const burstWorld = (pts: number[], origin: THREE.Vector3, push: THREE.Vector3) => {
      const p = paramsRef.current
      inv.copy(beltObj.matrixWorld).invert()
      const n = pts.length / 3
      const chunkEvery = Math.max(18, Math.floor(n / 50))
      for (let j = 0; j < n; j++) {
        const i = sHead
        sHead = (sHead + 1) % CAP
        sUsed = Math.min(CAP, sUsed + 1)
        const x = pts[j * 3], y = pts[j * 3 + 1], z = pts[j * 3 + 2]
        sPos[i * 3] = x; sPos[i * 3 + 1] = y; sPos[i * 3 + 2] = z
        tmpV.set(x - origin.x, y - origin.y, z - origin.z)
        const dist = tmpV.length()
        tmpV.normalize()
        const sp = (0.35 + rand() * 1.1) * Math.exp(-dist * 0.45) + 0.12
        sVel[i * 3] = tmpV.x * sp + push.x * 0.22 + (rand() - 0.5) * 0.2
        sVel[i * 3 + 1] = tmpV.y * sp + push.y * 0.22 + (rand() - 0.5) * 0.2
        sVel[i * 3 + 2] = tmpV.z * sp + push.z * 0.22 + (rand() - 0.5) * 0.2
        sSize[i] = 0.004 + rand() * rand() * 0.016
        sTone[i] = 0.55 + rand() * 0.45
        sAge[i] = 0
        tmpW.set(x, y, z).applyMatrix4(inv)
        let r = p.beltInner
        for (let k = 0; k < 30; k++) {
          r = p.beltInner + rand() * (p.beltOuter - p.beltInner)
          if (rand() < beltDensity(r, p.beltInner, p.beltOuter)) break
        }
        sOrbit[i * 3] = r
        sOrbit[i * 3 + 1] = Math.atan2(-tmpW.z, tmpW.x) - simTime * omega(r) + gauss() * 0.12
        sOrbit[i * 3 + 2] = gauss() * p.thickness * 0.8
        if (j % chunkEvery === chunkEvery - 1) {
          for (const other of cState) if (other.slot === i) other.slot = -1
          const c = cState[cHead]
          c.slot = i
          c.s = 0.008 + rand() * 0.02
          c.axis.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize()
          c.rate = (rand() - 0.5) * 6
          c.q.setFromAxisAngle(c.axis, rand() * 6)
          cPh[cHead * 2 + 1] = c.s
          sSize[i] = 0
          cHead = (cHead + 1) % CHUNKS
          cCount = Math.min(CHUNKS, cCount + 1)
        }
      }
      dev.queue.writeBuffer(cPhBuf, 0, cPh)
      dev.queue.writeBuffer(sSizeBuf, 0, sSize.subarray(0, sUsed))
      dev.queue.writeBuffer(sToneBuf, 0, sTone.subarray(0, sUsed))
    }

    const burstScreen: PlanetScene["burstScreen"] = (pts, hitX, hitY, w, h) => {
      const origin = planeHit(hitX, hitY, w, h, new THREE.Vector3(), new THREE.Vector3())
      const world: number[] = []
      const o = new THREE.Vector3()
      for (let i = 0; i < pts.length; i += 2) {
        planeHit(pts[i], pts[i + 1], w, h, origin, o)
        world.push(o.x, o.y, o.z)
      }
      burstWorld(world, origin, free ? free.vel.clone() : new THREE.Vector3())
    }

    const step: PlanetScene["step"] = (dt, w, h) => {
      if (free) {
        free.age += dt
        free.quat.premultiply(tmpQ.setFromAxisAngle(free.axis, free.rate * dt))
        if (free.held) {
          free.pos.lerp(free.goal, 1 - Math.exp(-dt * 22))
        } else {
          const r2 = Math.max(free.pos.lengthSq(), 0.3)
          free.vel.addScaledVector(free.pos, (-1.2 / (r2 * Math.sqrt(r2))) * dt)
          free.pos.addScaledVector(free.vel, dt)
          const c = toScreen(free.pos, w, h)
          const out = !c.front || c.x < -200 || c.y < -200 || c.x > w + 200 || c.y > h + 200
          if (free.pos.length() < 1 + free.pick.s * 0.6) {
            const pts: number[] = []
            for (let i = 0; i < 260; i++) {
              tmpW.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize().multiplyScalar(free.pick.s * 1.4 * rand())
              pts.push(free.pos.x + tmpW.x, free.pos.y + tmpW.y, free.pos.z + tmpW.z)
            }
            const bounce = free.vel.clone().reflect(free.pos.clone().normalize()).multiplyScalar(0.3)
            burstWorld(pts, free.pos.clone().multiplyScalar(0.98), bounce)
            retire()
          } else if (out || free.age > 16) retire()
        }
      }
      for (let i = regrow.length - 1; i >= 0; i--) {
        const g = regrow[i]
        g.t += dt
        const u = Math.max(0, Math.min(1, (g.t - 0.6) / 1.4))
        writeOrbitW(g.pick, g.pick.s * u * u * (3 - 2 * u))
        if (u >= 1) regrow.splice(i, 1)
      }
      if (!sUsed) return
      for (let i = 0; i < sUsed; i++) {
        const o = i * 3
        orbitPoint(sOrbit[o], sOrbit[o + 1], sOrbit[o + 2], simTime, goal)
        const age = (sAge[i] += dt)
        if (age > 30) {
          sPos[o] = goal.x; sPos[o + 1] = goal.y; sPos[o + 2] = goal.z
          continue
        }
        const u = Math.max(0, Math.min(1, (age - 0.4) / 4))
        const k = u * u * 0.55
        const damp = 0.5 + 1.0 * u
        sVel[o] += ((goal.x - sPos[o]) * k - sVel[o] * damp) * dt
        sVel[o + 1] += ((goal.y - sPos[o + 1]) * k - sVel[o + 1] * damp) * dt
        sVel[o + 2] += ((goal.z - sPos[o + 2]) * k - sVel[o + 2] * damp) * dt
        sPos[o] += sVel[o] * dt; sPos[o + 1] += sVel[o + 1] * dt; sPos[o + 2] += sVel[o + 2] * dt
      }
      dev.queue.writeBuffer(sPosBuf, 0, sPos.subarray(0, sUsed * 3))
      for (let c = 0; c < cCount; c++) {
        const st = cState[c]
        if (st.slot < 0) {
          tmpM.makeScale(0, 0, 0).toArray(cMatData, c * 16)
          continue
        }
        st.q.premultiply(tmpQ.setFromAxisAngle(st.axis, st.rate * dt * Math.max(0.15, 1 - sAge[st.slot] / 10)))
        tmpV.set(sPos[st.slot * 3], sPos[st.slot * 3 + 1], sPos[st.slot * 3 + 2])
        tmpW.set(cForm[c * 4], cForm[c * 4 + 1], cForm[c * 4 + 2]).multiplyScalar(st.s)
        tmpM.compose(tmpV, st.q, tmpW).toArray(cMatData, c * 16)
      }
      if (cCount > 0) dev.queue.writeBuffer(cMatBuf, 0, cMatData.subarray(0, cCount * 16))
    }

    const rockCircle: PlanetScene["rockCircle"] = (w, h) => {
      if (!free) return null
      const c = toScreen(free.pos, w, h)
      if (!c.front) return null
      return { x: c.x, y: c.y, r: free.pick.s * 1.25 * c.ppu }
    }

    const render: PlanetScene["render"] = ({ time, width, height, dpr, par, quality, tiltOffset }) => {
      if (disposed) return
      const p = paramsRef.current
      simTime = time

      const sceneScale = (Math.min(dpr, 1.5) / dpr) * quality
      const sw = Math.max(1, Math.round(width * sceneScale))
      const sh = Math.max(1, Math.round(height * sceneScale))
      ensureTargets(sw, sh)

      const la = (p.lightAngle * Math.PI) / 180
      lightVec.set(Math.cos(la) * 0.9, Math.sin(la) * 0.9, p.lightFront).normalize()

      const tilt = Math.max(2, Math.min(80, p.tilt + tiltOffset))
      beltObj.rotation.set((tilt * Math.PI) / 180, 0, (p.roll * Math.PI) / 180, "ZXY")
      beltObj.updateMatrixWorld()
      beltN.set(0, 1, 0).applyQuaternion(beltObj.quaternion)

      planetObj.rotation.y = time * 0.018 * p.spin
      axis.updateMatrixWorld(true)

      const dist = cameraDistance(width, height, p.size, P.beltOuter, FOV)
      const yaw = par[0] * 0.13
      const pitch = par[1] * 0.08
      camera.position.set(
        Math.sin(yaw) * Math.cos(pitch) * dist,
        Math.sin(pitch) * dist,
        Math.cos(yaw) * Math.cos(pitch) * dist,
      )
      camera.lookAt(0, 0, 0)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      const [cx, cy] = frameCenter(p.center, width, height, p.size)
      camera.projectionMatrix.elements[8] = -(cx - 0.5) * 2
      camera.projectionMatrix.elements[9] = -(0.5 - cy) * 2
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
      camera.updateMatrixWorld()

      // WebGPU clip-space Z [0, 1]
      viewProj.copy(Z_TO_WGPU).multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse)
      const px = sh / (2 * Math.tan((FOV * Math.PI) / 360))

      viewProj.toArray(frameData, 0)
      beltObj.matrixWorld.toArray(frameData, 16)
      planetObj.matrixWorld.toArray(frameData, 32)
      frameData[48] = lightVec.x; frameData[49] = lightVec.y; frameData[50] = lightVec.z; frameData[51] = P.beltInner
      frameData[52] = P.beltOuter; frameData[53] = time; frameData[54] = ORBIT_K; frameData[55] = px
      frameData[56] = camera.position.x; frameData[57] = camera.position.y; frameData[58] = camera.position.z; frameData[59] = p.relief
      frameData[60] = beltN.x; frameData[61] = beltN.y; frameData[62] = beltN.z; frameData[63] = p.beltShadow
      frameData[64] = sw; frameData[65] = sh; frameData[66] = dpr * sceneScale; frameData[67] = p.haze
      dev.queue.writeBuffer(frameBuf, 0, frameData)

      if (free) {
        tmpM.compose(free.pos, free.quat, free.scale).toArray(freeMatData, 0)
        dev.queue.writeBuffer(freeMatBuf, 0, freeMatData)
      }

      const [ir, ig, ib] = hexToRgb(p.ink)
      const [br, bg, bb] = hexToRgb(p.background)
      postData[0] = width; postData[1] = height
      postData[2] = Math.max(1, Math.round(p.stippleSize * dpr))
      postData[3] = STIPPLES.indexOf(p.stipple)
      postData[4] = p.levels; postData[5] = p.exposure; postData[6] = p.grain; postData[7] = 0
      postData[8] = ir; postData[9] = ig; postData[10] = ib; postData[11] = 1
      postData[12] = br; postData[13] = bg; postData[14] = bb; postData[15] = 1
      dev.queue.writeBuffer(postBuf, 0, postData)

      const encoder = dev.createCommandEncoder()
      const scenePass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: msaaColor!.createView(),
            resolveTarget: resolveColor!.createView(),
            loadOp: "clear",
            storeOp: "discard",
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
          },
        ],
        depthStencilAttachment: {
          view: depthTex!.createView(),
          depthClearValue: 1.0,
          depthLoadOp: "clear",
          depthStoreOp: "discard",
        },
      })

      // 1. Opaque planet
      scenePass.setPipeline(planetPipeline)
      scenePass.setBindGroup(0, planetBindGroup)
      scenePass.setVertexBuffer(0, planetPosBuf)
      scenePass.setIndexBuffer(planetIdxBuf, "uint32")
      scenePass.drawIndexed(planetIdxCount)

      // 2. Opaque instanced asteroid rocks
      scenePass.setPipeline(rockPipeline)
      scenePass.setBindGroup(0, frameBindGroup)
      for (const b of rockBatches) {
        scenePass.setVertexBuffer(0, b.posBuf)
        scenePass.setVertexBuffer(1, b.normBuf)
        scenePass.setVertexBuffer(2, b.orbitBuf)
        scenePass.setVertexBuffer(3, b.spinBuf)
        scenePass.setVertexBuffer(4, b.formBuf)
        scenePass.setIndexBuffer(b.idxBuf, "uint32")
        scenePass.drawIndexed(b.idxCount, b.instanceCount)
      }

      // 3. Opaque debris (grabbed rock + shattered text chunks)
      if (free || cCount > 0) {
        scenePass.setPipeline(debrisPipeline)
        scenePass.setBindGroup(0, frameBindGroup)
        if (free) {
          scenePass.setVertexBuffer(0, free.pick.base.posBuf)
          scenePass.setVertexBuffer(1, free.pick.base.normBuf)
          scenePass.setVertexBuffer(2, freeMatBuf)
          scenePass.setVertexBuffer(3, freeFormBuf)
          scenePass.setVertexBuffer(4, freePhBuf)
          scenePass.setIndexBuffer(free.pick.base.idxBuf, "uint32")
          scenePass.drawIndexed(free.pick.base.idxCount, 1)
        }
        if (cCount > 0) {
          scenePass.setVertexBuffer(0, chunkGeomFallback.posBuf)
          scenePass.setVertexBuffer(1, chunkGeomFallback.normBuf)
          scenePass.setVertexBuffer(2, cMatBuf)
          scenePass.setVertexBuffer(3, cFormBuf)
          scenePass.setVertexBuffer(4, cPhBuf)
          scenePass.setIndexBuffer(chunkGeomFallback.idxBuf, "uint32")
          scenePass.drawIndexed(chunkGeomFallback.idxCount, cCount)
        }
      }

      // 4. Additive stars
      if (starCount > 0 && starPosBuf && starAttrBuf) {
        scenePass.setPipeline(starPipeline)
        scenePass.setBindGroup(0, frameBindGroup)
        scenePass.setVertexBuffer(0, starPosBuf)
        scenePass.setVertexBuffer(1, starAttrBuf)
        scenePass.draw(6, starCount)
      }

      // 5. Additive dust
      if (dustCount > 0 && dustOrbitBuf && dustToneBuf) {
        scenePass.setPipeline(dustPipeline)
        scenePass.setBindGroup(0, frameBindGroup)
        scenePass.setVertexBuffer(0, dustOrbitBuf)
        scenePass.setVertexBuffer(1, dustToneBuf)
        scenePass.draw(6, dustCount)
      }

      // 6. Additive haze rings (3 sheets)
      if (p.haze > 0) {
        scenePass.setPipeline(hazePipeline)
        scenePass.setBindGroup(0, frameBindGroup)
        scenePass.setVertexBuffer(0, hazePosBuf)
        scenePass.setVertexBuffer(1, hazeLayerBuf)
        scenePass.setIndexBuffer(hazeIdxBuf, "uint32")
        scenePass.drawIndexed(hazeIdxCount, 3)
      }

      // 7. Additive shattered text grains
      if (sUsed > 0) {
        scenePass.setPipeline(shardPipeline)
        scenePass.setBindGroup(0, frameBindGroup)
        scenePass.setVertexBuffer(0, sPosBuf)
        scenePass.setVertexBuffer(1, sSizeBuf)
        scenePass.setVertexBuffer(2, sToneBuf)
        scenePass.draw(6, sUsed)
      }

      scenePass.end()

      // 8. Stipple post pass to swapchain texture
      const swapView = context.getCurrentTexture().createView()
      const postPass = encoder.beginRenderPass({
        colorAttachments: [
          { view: swapView, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } },
        ],
      })
      postPass.setPipeline(postPipeline)
      postPass.setBindGroup(0, postBindGroup!)
      postPass.draw(3)
      postPass.end()

      dev.queue.submit([encoder.finish()])
    }

    return {
      render,
      grab,
      drag,
      release,
      step,
      rockCircle,
      burstScreen,
      dispose: () => {
        disposed = true
        msaaColor?.destroy()
        resolveColor?.destroy()
        depthTex?.destroy()
        for (const t of textures) t.destroy()
        for (const b of buffers) b.destroy()
        dev.destroy()
      },
    }
  } catch {
    device?.destroy()
    return null
  }
}
