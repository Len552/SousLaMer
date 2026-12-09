import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { LIB } from './shaders.js?v=6';

// ======================================================================
//  Espèces modélisées en code : géométries procédurales + shaders sur mesure.
//  Aucune image, aucune vidéo : tout (motifs, écailles, reliefs) est calculé.
// ======================================================================
const TAU = Math.PI * 2;
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const lerp = (a, b, t) => a + (b - a) * t;
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// Uniformes partagés (lumière de l'eau, mis à jour à chaque image par le monde)
export const LU = {
  uTime: { value: 0 }, uCaust: { value: 1 }, uGlow: { value: .5 }, uFogD: { value: .02 }, uAmb: { value: 1 }, uFill: { value: .5 },
  uKeyDir: { value: V3(.22, 1, .3).normalize() }, uKeyCol: { value: new THREE.Color(1, 1, 1) },
  uAmbTop: { value: new THREE.Color(.3, .4, .8) }, uAmbBot: { value: new THREE.Color(.02, .04, .2) },
  uFogCol: { value: new THREE.Color(.05, .1, .5) }, uRimCol: { value: new THREE.Color('#86ACFF') },
  uPointer: { value: V3(0, 0, -1) },
};

const VHEAD = /* glsl */`
varying vec3 vW, vN, vO; varying vec2 vUv;
`;
function material({ vs, fs, uniforms = {}, transparent = false, side = THREE.FrontSide, blending = THREE.NormalBlending, depthWrite = true, defines = {} }) {
  const m = new THREE.ShaderMaterial({
    uniforms: { ...LU, ...uniforms }, defines,
    vertexShader: 'uniform float uTime;\n' + VHEAD + vs,
    fragmentShader: LIB + VHEAD + fs,
    transparent, side, blending, depthWrite,
  });
  return m;
}

// ---------- Géométries ----------
function setPart(g, part, extra = {}) {
  const n = g.attributes.position.count;
  g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(n).fill(part), 1));
  for (const [k, v] of Object.entries(extra)) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n).fill(v), 1));
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return g;
}
function mergeAll(list) {
  return mergeGeometries(list.map(g => (g.index ? g : g)), false);
}
// grille paramétrique (s, r) → position
function grid(segS, segR, fn, { closeS = false } = {}) {
  const pos = [], uv = [], idx = [];
  const p = V3();
  for (let j = 0; j <= segR; j++) for (let i = 0; i <= segS; i++) {
    const s = i / segS, r = j / segR;
    fn(s, r, p); pos.push(p.x, p.y, p.z); uv.push(s, r);
  }
  const W = segS + 1;
  for (let j = 0; j < segR; j++) for (let i = 0; i < segS; i++) {
    const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
// tube le long d'une courbe, section variable : rad(t, dir) renvoie le rayon dans la direction dir
function sweep(curve, segs, radial, rad, { param = 'u' } = {}) {
  const fr = curve.computeFrenetFrames(segs, false);
  const pos = [], uv = [], idx = [];
  const P = V3(), D = V3();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    param === 'u' ? curve.getPoint(t, P) : curve.getPointAt(t, P);
    const N = fr.normals[i], B = fr.binormals[i];
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * TAU;
      D.copy(N).multiplyScalar(Math.cos(a)).addScaledVector(B, Math.sin(a));
      const r = rad(t, D);
      pos.push(P.x + D.x * r[0], P.y + D.y * r[1], P.z + D.z * r[2]);
      uv.push(t, j / radial);
    }
  }
  const W = radial + 1;
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
    const a = i * W + j, b = a + W;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
// bruit de valeur 3D (relief des roches)
function hash3(x, y, z) { let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177; h = h ^ (h >>> 16); return (h & 0xffff) / 0xffff; }
function vnoise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const L = (a, b, t) => a + (b - a) * t, c = (i, j, k) => hash3(xi + i, yi + j, zi + k);
  return L(L(L(c(0,0,0), c(1,0,0), u), L(c(0,1,0), c(1,1,0), u), v), L(L(c(0,0,1), c(1,0,1), u), L(c(0,1,1), c(1,1,1), u), v), w);
}
function fbm(x, y, z, o = 5) { let a = .5, s = 0; for (let i = 0; i < o; i++) { s += a * vnoise3(x, y, z); x *= 2.03; y *= 2.03; z *= 2.03; a *= .5; } return s; }
function seeded(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

// ======================================================================
//  POISSON-CLOWN (Amphiprion ocellaris)
// ======================================================================
const fishH = (u) => {
  const base = .072 + .158 * smooth(0, .5, u);
  const t = Math.max(0, (u - .6) / .4);
  const nose = Math.pow(Math.max(0, 1 - Math.pow(t, 2.2)), .5);
  return base * nose * Math.sqrt(clamp(u / .04));
};
const fishY = (u) => -.012 * Math.sin(Math.PI * u) + .01 * smooth(.6, 1, u);
const fishW = (u) => fishH(u) * lerp(.46, .58, smooth(.45, .85, u));

const FISH_VS = /* glsl */`
attribute float aPart, aSide;
uniform float uFreq, uAmp, uFlap, uTurn;
varying float vPart;
void main(){
  vec3 p = position; vec3 n = normal;
  vO = p; vUv = uv; vPart = aPart;
  float u = clamp(p.x + .5, 0., 1.), k = 1. - u;
  float env = k * k * 1.15 + .035;
  float ph = uTime * uFreq - u * 5.2;
  float sw = sin(ph) * uAmp * env;
  float dsw = -5.2 * cos(ph) * uAmp * env + sin(ph) * uAmp * (-2.3 * k);
  // virage : le corps se courbe en arc
  sw += uTurn * k * k * .12; dsw += uTurn * -.24 * k;
  p.z += sw; n.x -= dsw * n.z;
  if(aPart > 1.5 && aPart < 2.5) p.z += sin(uTime * uFreq * 1.2 - uv.x * 2.5) * uAmp * .9 * uv.y;
  if(aPart > 2.5 && aPart < 3.5){
    float f = sin(uTime * uFlap + aSide * .8 + uv.x * 1.6);
    p.z += aSide * uv.y * (.035 + .045 * f);
    p.x -= uv.y * .02 * f;
  }
  if(aPart > .5 && aPart < 1.5) p.z += sin(uTime * 3.1 + uv.x * 6.) * .006 * uv.y;
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz; vN = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FISH_FS = /* glsl */`
varying float vPart;
uniform float uHover;
float fh(float u){ float base = .072 + .158 * smoothstep(0., .5, u); float t = max(0., (u - .6) / .4); return base * sqrt(max(0., 1. - pow(t, 2.2))); }
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN); if(!gl_FrontFacing) N = -N;
  vec3 orange = vec3(1., .24, .012), orangeL = vec3(1., .46, .1), black = vec3(.012, .01, .012), white = vec3(.92, .93, .95);
  vec3 col; float alpha = 1.;
#ifdef FINS
  float s = vUv.x, r = vUv.y;
  float nr = vPart > 2.5 ? 9. : (vPart > 1.5 ? 13. : 11.);
  float ray = abs(cos(s * 3.14159 * nr));
  float edge = 1. - .07 * (1. - ray);
  float m = smoothstep(edge, edge - .035, r);
  vec3 a = mix(orangeL, orange, .4);
  float marg = vPart > 2.5 ? .9 : .74;
  a = mix(a, black, smoothstep(marg, marg + .05, r));
  if(vPart > 1.5 && vPart < 2.5) a = mix(a, white * .9, smoothstep(.93, .97, r) * .7);
  a *= .82 + .3 * smoothstep(.7, 1., ray);
  float th = vPart > 2.5 ? .55 : .8;
  col = shade(a, N, V, vW, .45, 1.2, orangeL, .5);
  col += rimGlow(N, V, uRimCol, 3.) * .25;
  alpha = m * mix(th, .96, smoothstep(marg - .05, marg + .05, r)) * (.75 + .25 * ray);
  if(alpha < .01) discard;
#else
  if(vPart > 3.5){
    // œil : pupille, iris doré cerclé de noir, cornée brillante
    float v = vUv.y;
    vec3 iris = mix(vec3(.9, .45, .05), vec3(1., .75, .2), smoothstep(.86, .8, v));
    col = mix(black, iris, smoothstep(.93, .915, v));
    col = mix(col, black, smoothstep(.79, .775, v) * .9);
    col = mix(col, orange, smoothstep(.72, .68, v));
    col = shade(col, N, V, vW, .02, .0, vec3(0.), 2.2);
    col += pow(max(dot(reflect(-V, N), normalize(uKeyDir + vec3(0., 0., .5))), 0.), 300.) * 3.;
  } else {
    float x = vO.x, u = clamp(x + .5, 0., 1.);
    float H = max(fh(u), .02);
    float yn = clamp((vO.y + .012 * sin(3.14159 * u)) / H, -1.2, 1.2);
    // les trois bandes blanches liserées de noir
    float c1 = .245 + .035 * yn - .035 * yn * yn, w1 = .052;
    float c2 = -.035 + .06 * (1. - yn * yn), w2 = .046;
    float c3 = -.385, w3 = .022;
    float d = min(min(abs(x - c1) - w1, abs(x - c2) - w2), abs(x - c3) - w3);
    d += (n3(vO * 60.) - .5) * .006;
    float fw = fwidth(d) * 1.2;
    float wht = smoothstep(fw, -fw, d);
    float blk = smoothstep(.016 + fw, .016 - fw, d) - wht;
    // écailles
    vec2 sc = cell2(vec2(vO.x * 52., vO.y * 64. + sign(vO.z) * 3.));
    float scale = smoothstep(.0, .14, sc.y);
    vec3 a = mix(orange * .78, orangeL, smoothstep(.8, -.7, yn));
    a *= .9 + .1 * scale;
    a = mix(a, white * (.92 + .08 * scale), wht);
    a = mix(a, black, blk);
    a = mix(a, a * .55, smoothstep(.93, 1., u) * .5);
    N = bumpN(N, vW, (1. - scale) * .4 + n3(vO * 140.) * .15, .0035);
    col = shade(a, N, V, vW, mix(.35, .55, blk), .35, orangeL * .6, .7 + .5 * wht);
    // fluorescence douce des bandes et liseré bioluminescent
    col += white * wht * .08 * (.4 + uGlow);
    col += rimGlow(N, V, uRimCol, 3.5) * .55;
  }
#endif
  col *= 1. + uHover * .12;
  gl_FragColor = vec4(fogW(col, vW), alpha);
}`;

export class Clownfish {
  constructor() {
    const g = new THREE.Group();
    // corps
    const segs = 90, rad = 44, pos = [], uv = [], idx = [];
    for (let i = 0; i <= segs; i++) {
      const u = i / segs, x = u - .5, h = fishH(u), w = fishW(u), yo = fishY(u);
      for (let j = 0; j <= rad; j++) {
        const a = (j / rad) * TAU;
        const ca = Math.cos(a), sa = Math.sin(a);
        const se = (v) => Math.sign(v) * Math.pow(Math.abs(v), .85);
        pos.push(x, yo + se(sa) * h, se(ca) * w); uv.push(u, j / rad);
      }
    }
    for (let i = 0; i < segs; i++) for (let j = 0; j < rad; j++) { const a = i * (rad + 1) + j, b = a + rad + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    const body = new THREE.BufferGeometry();
    body.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    body.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    body.setIndex(idx); body.computeVertexNormals();
    setPart(body, 0, { aSide: 0 });
    // yeux
    const eyes = [1, -1].map(sd => {
      const e = new THREE.SphereGeometry(.043, 28, 20);
      e.rotateX(sd * Math.PI / 2);
      e.scale(1, 1, .7);
      const u = .845;
      e.translate(u - .5, fishY(u) + fishH(u) * .34, sd * fishW(u) * .8);
      return setPart(e, 4, { aSide: sd });
    });
    const bodyMesh = new THREE.Mesh(mergeGeometries([body, ...eyes], false), this.matBody = material({ vs: FISH_VS, fs: FISH_FS, uniforms: this.U = { uFreq: { value: 6 }, uAmp: { value: .02 }, uFlap: { value: 7 }, uTurn: { value: 0 }, uHover: { value: 0 } } }));
    // nageoires (grilles paramétriques s = le long de la base, r = vers le bord)
    const top = (u) => fishY(u) + fishH(u);
    const bot = (u) => fishY(u) - fishH(u);
    const dorsal = grid(48, 14, (s, r, p) => {
      const u = lerp(.74, .2, s);
      const spiny = smooth(.1, .45, s);
      let H = lerp(.085, .15, spiny) * Math.sin(Math.min(1, s * 1.15 + .08) * Math.PI) ** .55;
      H *= 1 - .45 * Math.exp(-Math.pow((s - .42) / .06, 2));
      p.set(u - .5 - .05 * r * r - .02 * r, top(u) - .012 + r * H, 0);
    });
    const anal = grid(26, 10, (s, r, p) => {
      const u = lerp(.36, .14, s);
      const H = .12 * Math.sin(Math.min(1, s * 1.1 + .05) * Math.PI) ** .6;
      p.set(u - .5 - .05 * r * r, bot(u) + .012 - r * H, 0);
    });
    const pelv = [1, -1].map(sd => grid(14, 8, (s, r, p) => {
      const u = lerp(.66, .6, s);
      p.set(u - .5 - .07 * r - .02 * s * r, bot(u) + .02 - r * .1 * (.6 + .4 * Math.sin(s * Math.PI)), sd * (.03 + .02 * r));
    }));
    const caudal = grid(36, 14, (s, r, p) => {
      const phi = lerp(-.78, .78, s);
      const bx = -.49, by = fishY(.02) + lerp(-.06, .06, s);
      const tipR = .2 * (1 + .06 * Math.cos(phi * 2));
      const tx = bx - tipR * Math.cos(phi) * .95, ty = fishY(.02) + tipR * Math.sin(phi) * 1.12;
      p.set(lerp(bx, tx, r), lerp(by, ty, r), 0);
    });
    const pects = [1, -1].map(sd => grid(18, 10, (s, r, p) => {
      const u = .7, phi = lerp(-.9, .5, s);
      const bx = u - .5, by = fishY(u) - fishH(u) * .2 + lerp(-.03, .03, s);
      const L = .13 * (1 + .15 * Math.cos(phi * 1.3));
      p.set(bx - L * r * Math.cos(phi) * .95, by + L * r * Math.sin(phi) * .8, sd * (fishW(u) * .92 + r * .035));
    }));
    const fins = mergeGeometries([
      setPart(dorsal, 1, { aSide: 0 }), setPart(anal, 1, { aSide: 0 }),
      ...pelv.map((p, i) => setPart(p, 1, { aSide: i ? -1 : 1 })),
      setPart(caudal, 2, { aSide: 0 }),
      ...pects.map((p, i) => setPart(p, 3, { aSide: i ? -1 : 1 })),
    ], false);
    const finMat = material({ vs: FISH_VS, fs: FISH_FS, uniforms: this.U, transparent: true, side: THREE.DoubleSide, depthWrite: false, defines: { FINS: 1 } });
    const finMesh = new THREE.Mesh(fins, finMat);
    finMesh.renderOrder = 2;
    bodyMesh.frustumCulled = finMesh.frustumCulled = false;
    g.add(bodyMesh, finMesh);
    this.group = g;
  }
  update(time, { swim = 0, turn = 0, hover = 0 }) {
    this.U.uFreq.value = lerp(5.5, 11, swim);
    this.U.uAmp.value = lerp(.018, .05, swim);
    this.U.uFlap.value = lerp(8, 12, swim);
    this.U.uTurn.value = turn;
    this.U.uHover.value = hover;
  }
}

// ======================================================================
//  ANÉMONE ROSE (Heteractis) — tentacules instanciés, pointes luminescentes
// ======================================================================
const TENT_VS = /* glsl */`
attribute vec3 aBase, aDir; attribute float aLen, aPh, aRad;
uniform float uSway, uPush; uniform vec3 uFish;
varying float vT, vPh;
void main(){
  float t = position.y; vT = t; vPh = aPh; vUv = uv;
  vec3 d = normalize(aDir);
  vec3 side = normalize(cross(d, vec3(0., 0., 1.) + d.yzx * .01));
  vec3 up2 = normalize(cross(side, d));
  // courbure : les tentacules ondulent dans le courant
  float L = aLen;
  vec3 c = aBase + d * L * t;
  float w1 = sin(uTime * 1.05 + aPh + t * 2.2) * .22, w2 = sin(uTime * .63 + aPh * 1.7 - t * 1.4) * .16;
  vec3 bend = side * (w1 + .1) + up2 * w2 + vec3(.12, -.18, 0.) * uSway;
  c += bend * L * t * t;
  // le poisson écarte doucement les tentacules
  vec3 toF = c - uFish; float df = length(toF);
  c += toF / max(df, .001) * uPush * .14 * t * exp(-df * df * 9.);
  vec3 tang = normalize(d * L + bend * L * 2. * t);
  vec3 nx = normalize(cross(tang, up2)), ny = normalize(cross(nx, tang));
  float r = aRad * (1. - .5 * t) * (1. + .55 * smoothstep(.86, .97, t)) * smoothstep(1.02, .93, t) ;
  r = max(r, aRad * .2 * (1. - step(.999, t)));
  vec3 p = c + (nx * position.x + ny * position.z) * r * 2.;
  vec3 n = normalize(nx * position.x + ny * position.z);
  if(t > .985) n = tang;
  vO = p;
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz; vN = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const TENT_FS = /* glsl */`
varying float vT, vPh;
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN);
  vec3 base = vec3(.95, .38, .62), mid = vec3(1., .16, .55), tip = vec3(1., .02, .96);
  vec3 a = mix(base, mid, smoothstep(.1, .7, vT));
  float stripe = .5 + .5 * sin(vT * 38. + vPh * 3.);
  a *= .82 + .18 * stripe;
  a = mix(a, tip, smoothstep(.75, .95, vT));
  N = bumpN(N, vW, stripe * .3, .002);
  vec3 col = shade(a * .85, N, V, vW, .4, 1.6, mid, .6);
  float glow = smoothstep(.82, .98, vT) * (.55 + .45 * sin(uTime * 1.7 + vPh * 5.));
  col += tip * glow * (.6 + 1.6 * uGlow);
  col += rimGlow(N, V, vec3(1., .3, .9), 2.5) * .5;
  gl_FragColor = vec4(fogW(col, vW), 1.);
}`;
const DISC_FS = /* glsl */`
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN);
  float r = length(vO.xz), a = atan(vO.z, vO.x);
  float rad = .5 + .5 * cos(a * 48.);
  vec3 c = mix(vec3(.75, .22, .55), vec3(.45, .08, .38), smoothstep(.0, .5, r));
  c = mix(c, vec3(1., .5, .75), rad * .25 * smoothstep(.08, .3, r));
  c = mix(c, vec3(.08, .01, .06), smoothstep(.08, .02, r));
  if(vO.y < -.03){ float v = n3(vO * 18.); c = mix(vec3(.22, .04, .2), vec3(.4, .1, .32), v) * (.5 + .5 * smoothstep(-.2, -.03, vO.y)); }
  N = bumpN(N, vW, rad * .3 + n3(vO * 40.) * .4, .003);
  vec3 col = shade(c, N, V, vW, .5, .8, vec3(1., .3, .6), .5);
  col += rimGlow(N, V, vec3(1., .3, .9), 3.) * .35;
  gl_FragColor = vec4(fogW(col, vW), 1.);
}`;
const PLAIN_VS = /* glsl */`
void main(){
  vO = position; vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.);
  vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export class Anemone {
  constructor({ count = 520, seed = 4 } = {}) {
    const rnd = seeded(seed);
    const g = new THREE.Group();
    // tentacule de base : tube effilé t ∈ [0,1]
    const base = new THREE.CylinderGeometry(.5, .5, 1, 7, 14, true);
    base.translate(0, .5, 0);
    const ig = new THREE.InstancedBufferGeometry();
    ig.index = base.index; ig.setAttribute('position', base.attributes.position); ig.setAttribute('normal', base.attributes.normal); ig.setAttribute('uv', base.attributes.uv);
    const aBase = [], aDir = [], aLen = [], aPh = [], aRad = [];
    const R = .62;
    for (let i = 0; i < count; i++) {
      const rr = Math.sqrt(.06 + rnd() * .94) * R, a = rnd() * TAU;
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      const y = .06 * (1 - (rr / R) ** 2) - .02;
      const out = rr / R;
      const dir = V3(Math.cos(a) * out * .75 + (rnd() - .5) * .35, 1.25 - out * .5 + rnd() * .25, Math.sin(a) * out * .75 + (rnd() - .5) * .35).normalize();
      aBase.push(x, y, z); aDir.push(dir.x, dir.y, dir.z);
      aLen.push(lerp(.42, .78, rnd()) * (1.15 - out * .35)); aPh.push(rnd() * TAU); aRad.push(lerp(.022, .032, rnd()));
    }
    ig.setAttribute('aBase', new THREE.InstancedBufferAttribute(new Float32Array(aBase), 3));
    ig.setAttribute('aDir', new THREE.InstancedBufferAttribute(new Float32Array(aDir), 3));
    ig.setAttribute('aLen', new THREE.InstancedBufferAttribute(new Float32Array(aLen), 1));
    ig.setAttribute('aPh', new THREE.InstancedBufferAttribute(new Float32Array(aPh), 1));
    ig.setAttribute('aRad', new THREE.InstancedBufferAttribute(new Float32Array(aRad), 1));
    ig.instanceCount = count;
    this.U = { uSway: { value: 0 }, uPush: { value: 1 }, uFish: { value: V3(0, .3, 0) } };
    const tm = material({ vs: TENT_VS, fs: TENT_FS, uniforms: this.U });
    const tents = new THREE.Mesh(ig, tm); tents.frustumCulled = false;
    // disque oral + colonne
    const prof = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      prof.push(new THREE.Vector2(t < .55 ? lerp(0, R * 1.02, Math.sin(t / .55 * Math.PI / 2)) : lerp(R * 1.0, R * .62, smooth(.55, 1, t)), t < .55 ? .06 * Math.cos(t / .55 * Math.PI / 2) - .02 + .02 * Math.sin(t / .55 * Math.PI) : lerp(-.02, -.2, smooth(.55, 1, t))));
    }
    const disc = new THREE.LatheGeometry(prof, 64);
    const dm = new THREE.Mesh(disc, material({ vs: PLAIN_VS, fs: DISC_FS }));
    g.add(dm, tents);
    this.group = g;
  }
  update(time, { sway = 0, fishLocal }) {
    this.U.uSway.value = sway;
    if (fishLocal) this.U.uFish.value.copy(fishLocal);
  }
}

// ======================================================================
//  HIPPOCAMPE (Hippocampus) enroulé sur une branche de gorgone
// ======================================================================
const HORSE_VS = /* glsl */`
attribute float aPart;
uniform float uFlut, uBreath;
varying float vPart;
void main(){
  vec3 p = position; vec3 n = normal;
  vO = p; vUv = uv; vPart = aPart;
  // nageoire dorsale : ondulation rapide caractéristique
  if(aPart > .5 && aPart < 1.5) p.z += sin(uTime * uFlut - uv.x * 9.) * .012 * uv.y;
  if(aPart > 1.5 && aPart < 2.5) p.z += sin(uTime * uFlut * .9 - uv.x * 5.) * .008 * uv.y;
  // le corps respire et la tête bouge un peu
  float head = smoothstep(.68, .8, p.y);
  p.x += head * sin(uTime * .7) * .006 * (p.y - .68) * 10.;
  p.xz *= 1. + uBreath * .02 * smoothstep(.3, .5, p.y) * smoothstep(.72, .55, p.y);
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz; vN = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const HORSE_FS = /* glsl */`
varying float vPart;
uniform float uHover;
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN); if(!gl_FrontFacing) N = -N;
  vec3 gold = vec3(1., .62, .12), pale = vec3(1., .86, .45), deep = vec3(.62, .22, .03), lime = vec3(.7, 1., .0);
  vec3 col; float alpha = 1.;
  if(vPart > .5 && vPart < 2.5){
    float ray = abs(cos(vUv.x * 3.14159 * 14.));
    vec3 a = mix(pale, gold, .3) * (.75 + .35 * ray);
    col = shade(a, N, V, vW, .4, 1.6, pale, .4) + rimGlow(N, V, lime, 2.) * .3;
    alpha = (.35 + .45 * ray) * smoothstep(1., .94, vUv.y) * smoothstep(0., .06, vUv.y);
  } else if(vPart > 2.5){
    float v = vUv.y;
    col = mix(vec3(.01), mix(vec3(.7, .5, .1), vec3(.9, .8, .3), smoothstep(.86, .8, v)), smoothstep(.93, .91, v));
    col = mix(col, gold * .8, smoothstep(.76, .7, v));
    col = shade(col, N, V, vW, .03, 0., vec3(0.), 2.);
    col += pow(max(dot(reflect(-V, N), uKeyDir), 0.), 200.) * 2.5;
  } else {
    float t = vUv.x, a = vUv.y;
    // anneaux osseux + crêtes longitudinales + tubercules
    float rings = t * 150.;
    float ring = pow(abs(sin(rings * 3.14159)), .6);
    float ridge = pow(abs(cos(a * 3.14159 * 4.)), 6.);
    float tub = smoothstep(.75, 1., ring) * smoothstep(.6, 1., ridge);
    float grain = n3(vO * 160.);
    float h = (1. - ring) * .45 + ridge * .3 + tub * .8 + grain * .15;
    N = bumpN(N, vW, h, .0028);
    float spots = smoothstep(.8, .84, n3(vO * 150. + 3.)) * .8;
    vec3 c = mix(gold, pale, smoothstep(.4, 1., ridge) * .5 + tub * .4);
    c = mix(c, deep, (1. - ring) * .55);
    c = mix(c, deep * .6, smoothstep(.55, .3, n3(vO * 9.)) * .45);
    c = mix(c, deep * .8, smoothstep(.5, .7, n3(vec3(t * 40., a * 3., 0.))) * .3);
    c = mix(c, vec3(1.), spots * .6);
    col = shade(c, N, V, vW, .5 - tub * .3, .7, gold, .55 + tub * .5);
    col += lime * spots * .35 * (.3 + uGlow);
    col += rimGlow(N, V, mix(lime, uRimCol, .4), 3.) * .7;
  }
  col *= 1. + uHover * .15;
  gl_FragColor = vec4(fogW(col, vW), alpha);
}`;
const BRANCH_FS = /* glsl */`
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN);
  // écorce de gorgone : polypes en relief, teinte pourpre
  vec2 c = cell2(vec2(vUv.x * 420., vUv.y * 7.));
  float pol = smoothstep(.26, .1, c.x);
  float h = pol * .8 + n3(vO * 60.) * .3;
  N = bumpN(N, vW, h, .004);
  vec3 a = mix(vec3(.30, .03, .12), vec3(.55, .08, .22), n3(vO * 6.));
  a = mix(a, vec3(1., .45, .7), pol * .6);
  vec3 col = shade(a, N, V, vW, .7, .6, vec3(.9, .2, .4), .25);
  float tw = .5 + .5 * sin(uTime * 1.3 + h31(floor(vec3(vUv.x * 420., vUv.y * 7., 0.))) * 30.);
  col += vec3(1., .05, .9) * pol * tw * (.15 + .9 * uGlow) * smoothstep(.2, .05, c.x);
  col += rimGlow(N, V, vec3(1., .2, .8), 3.) * .25;
  gl_FragColor = vec4(fogW(col, vW), 1.);
}`;

export class Seahorse {
  constructor() {
    const g = new THREE.Group();
    // colonne vertébrale : queue enroulée autour de la branche (axe X, rayon .045), puis corps, cou, tête
    const R = .06, pts = [], rads = [], bel = [];
    const coilN = 12;
    for (let i = 0; i < coilN; i++) {
      const k = i / (coilN - 1), th = lerp(-2.4 * Math.PI, 0, k);
      pts.push(V3(lerp(-.07, .035, k), R * Math.sin(th), R * Math.cos(th)));
      rads.push(lerp(.006, .015, k)); bel.push(0);
    }
    const body = [
      [.045, .09, .055, .017, 0], [.04, .19, .045, .021, 0], [.012, .29, .035, .028, 0], [-.03, .38, .025, .04, .2],
      [-.05, .47, .02, .062, .7], [-.05, .56, .02, .07, .8], [-.06, .645, .02, .055, .4], [-.068, .71, .02, .04, .1],
      [-.05, .775, .02, .046, 0], [-.01, .815, .02, .052, 0], [.045, .815, .02, .04, 0], [.1, .795, .02, .022, 0],
      [.16, .78, .02, .019, 0], [.205, .772, .02, .023, 0], [.214, .771, .02, .006, 0],
    ];
    for (const [x, y, z, r, b] of body) { pts.push(V3(x, y, z)); rads.push(r); bel.push(b); }
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const nP = pts.length;
    const interp = (arr, t) => { const f = t * (nP - 1), i = Math.min(nP - 2, Math.floor(f)), k = f - i; const s = k * k * (3 - 2 * k); return lerp(arr[i], arr[i + 1], s); };
    const front = V3(1, 0, 0);
    const tube = sweep(curve, 340, 24, (t, D) => {
      const r = interp(rads, t), b = interp(bel, t);
      const f = Math.max(0, D.dot(front));
      const k = r * (1 + b * f * f * 1.1);
      return [k, k, r * .8];
    });
    setPart(tube, 0);
    // œil, couronne, nageoires
    const eye = new THREE.SphereGeometry(.017, 20, 14); eye.rotateX(Math.PI / 2); eye.translate(.012, .822, .02 + .046); setPart(eye, 3);
    const eye2 = new THREE.SphereGeometry(.017, 20, 14); eye2.rotateX(-Math.PI / 2); eye2.translate(.012, .822, .02 - .046); setPart(eye2, 3);
    const crown = new THREE.ConeGeometry(.018, .05, 10, 4); crown.rotateZ(.35); crown.translate(-.035, .86, .02); setPart(crown, 0);
    const dorsal = grid(30, 8, (s, r, p) => {
      const y = lerp(.43, .58, s), bx = -.05 - .062 * (1 + .7 * .0) - .002;
      p.set(bx - r * .06 * Math.sin(Math.PI * Math.min(1, s * 1.05)) ** .5, y + r * .015, .02);
    });
    setPart(dorsal, 1);
    const pect = grid(14, 6, (s, r, p) => {
      p.set(-.045 - r * .03, lerp(.715, .745, s) + r * .01, .02 + .042 + r * .012);
    });
    setPart(pect, 2);
    const geo = mergeGeometries([tube, eye, eye2, crown], false);
    this.U = { uFlut: { value: 24 }, uBreath: { value: 0 }, uHover: { value: 0 } };
    const opaque = new THREE.Mesh(geo, material({ vs: HORSE_VS, fs: HORSE_FS, uniforms: this.U }));
    const fins = new THREE.Mesh(mergeGeometries([dorsal, pect], false), material({ vs: HORSE_VS, fs: HORSE_FS, uniforms: this.U, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
    opaque.frustumCulled = fins.frustumCulled = false;
    fins.renderOrder = 2;
    g.add(opaque, fins);

    // branche : axe principal + rameaux
    const rnd = seeded(9);
    const bPts = [];
    for (let i = 0; i <= 10; i++) { const x = lerp(-3.4, .9, i / 10); bPts.push(V3(x, .06 * Math.sin(x * 1.3) + .03 * Math.sin(x * 3.1) - (x < 0 ? 0 : .0) - .02 * x, .03 * Math.sin(x * 2.2))); }
    // la portion sous la queue doit passer par l'origine
    const main = new THREE.CatmullRomCurve3(bPts.map(p => { const k = Math.exp(-p.x * p.x * 6); return p.multiplyScalar(1).setY(p.y * (1 - k)).setZ(p.z * (1 - k)); }));
    const branchGeos = [sweep(main, 260, 14, (t) => { const r = (lerp(.07, .04, t) * (1 + .08 * Math.sin(t * 40))) * (1 - smooth(.8, 1, t) * .85); return [r, r, r]; }, { param: 'at' })];
    const twigs = [[.25, 1], [.55, -1], [.8, -1], [.12, -1]];
    for (const [t0, sd] of twigs) {
      const p0 = main.getPointAt(t0);
      const len = .7 + rnd() * .8, ang = sd * (.6 + rnd() * .5);
      const tw = [];
      for (let k = 0; k <= 5; k++) { const s = k / 5; tw.push(V3(p0.x + Math.sin(ang * .3) * s * len * .6 + .1 * s * s, p0.y + sd * s * len * Math.cos(ang * .3) * .9, p0.z + (rnd() - .5) * .3 * s)); }
      branchGeos.push(sweep(new THREE.CatmullRomCurve3(tw), 60, 9, (t) => { const r = .026 * Math.pow(1 - t, .7) + .002; return [r, r, r]; }, { param: 'at' }));
    }
    const bm = new THREE.Mesh(mergeGeometries(branchGeos, false), material({ vs: PLAIN_VS, fs: BRANCH_FS }));
    g.add(bm);
    this.group = g;
  }
  update(time, { hover = 0 }) {
    this.U.uBreath.value = Math.sin(time * 1.6);
    this.U.uHover.value = hover;
  }
}

// ======================================================================
//  RAIE MANTA (Mobula birostris) — vue de dessous, ventre blanc moucheté
// ======================================================================
const zle = (x) => .34 - .62 * Math.pow(Math.abs(x), 1.6);
const zte = (x) => -.36 + .30 * Math.abs(x) - .22 * x * x;
const thick = (x, t) => (.1 * Math.exp(-Math.pow(x / .2, 2)) + .022 * Math.exp(-Math.pow(x / .5, 2)) + .006) * Math.pow(Math.sin(Math.PI * t), .6);
const camber = (x, t) => .04 * Math.sin(Math.PI * t) * (1 - Math.abs(x) * .5) - .13 * x * x + .05 * Math.pow(Math.abs(x), 3);

const MANTA_VS = /* glsl */`
attribute float aPart, aSideY;
uniform float uFlap, uAmpW;
varying float vPart, vSideY;
float disp(vec3 p){
  float ax = abs(p.x);
  return uAmpW * sin(uFlap - ax * 1.7 + p.z * .9) * pow(smoothstep(.1, 1., ax), 1.35);
}
void main(){
  vec3 p = position; vec3 n = normal;
  vO = p; vUv = uv; vPart = aPart; vSideY = aSideY;
  float d = disp(p);
  float e = .01;
  float dx = (disp(p + vec3(e, 0., 0.)) - disp(p - vec3(e, 0., 0.))) / (2. * e);
  float dz = (disp(p + vec3(0., 0., e)) - disp(p - vec3(0., 0., e))) / (2. * e);
  p.y += d;
  // la pointe des ailes recule légèrement à chaque battement
  p.z -= abs(d) * .15 * smoothstep(.5, 1., abs(p.x));
  if(aPart < .5){ vec3 nn = n / max(abs(n.y), .2); nn -= sign(n.y) * vec3(dx, 0., dz); n = normalize(nn); }
  if(aPart > 1.5 && aPart < 2.5) p.x += sin(uTime * 1.7 + p.z * 4.) * .03 * smoothstep(-.4, -1., p.z);
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz; vN = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const MANTA_FS = /* glsl */`
varying float vPart, vSideY;
uniform float uHover;
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN);
  float x = vO.x, z = vO.z, ax = abs(x);
  vec3 col;
  float skin = fbm3(vO * vec3(14., 14., 14.));
  float pores = n3(vO * 220.);
  if(vPart > 2.5){
    col = shade(vec3(.01), N, V, vW, .05, 0., vec3(0.), 1.6);
  } else if(vPart > .5 && vPart < 1.5){
    // nageoires céphaliques : sombres dessus, claires dessous
    vec3 a = mix(vec3(.02, .022, .03), vec3(.3, .31, .34), smoothstep(-.3, .3, -N.y));
    col = shade(a * (.85 + .3 * skin), N, V, vW, .4, .3, vec3(.4, .5, .8), .6);
  } else if(vSideY > 0.){
    // dos : noir bleuté, taches d'épaules blanches en chevron
    vec3 a = vec3(.018, .022, .035) * (.8 + .5 * skin);
    float sh = smoothstep(.02, -.04, abs(ax - .34 + (z - .12) * .9) - .13 + (z - .12) * .25) * smoothstep(-.05, .05, z) * smoothstep(.36, .22, z);
    sh *= smoothstep(.12, .22, ax);
    sh *= smoothstep(.35, .6, fbm3(vO * 9.)) * .6 + .55;
    a = mix(a, vec3(.62, .66, .7), clamp(sh, 0., 1.) * .85);
    N = bumpN(N, vW, skin * .7 + pores * .25, .006);
    col = shade(a, N, V, vW, .5, .2, vec3(.3, .4, .6), .7);
  } else {
    // ventre : blanc, bord des ailes sombre, taches uniques, fentes branchiales
    vec3 a = vec3(.86, .88, .9) * (.9 + .15 * skin) * (1. - .28 * smoothstep(.15, .8, ax));
    float zl = .34 - .62 * pow(ax, 1.6), zt = -.36 + .3 * ax - .22 * x * x;
    float tt = (z - zt) / max(zl - zt, .001);
    float margin = smoothstep(.55, 1., ax) * .85 + smoothstep(.22, 0., tt) * smoothstep(.12, .45, ax) * .7 + smoothstep(.8, 1., tt) * smoothstep(.25, .6, ax) * .65;
    a = mix(a, vec3(.05, .06, .09), clamp(margin * (.6 + .5 * fbm3(vO * 8.)), 0., 1.));
    vec2 sc = cell2(vO.xz * 34. + 2.);
    float sp = smoothstep(.2, .12, sc.x) * step(.62, h21(floor(vO.xz * 34. + 2.))) * smoothstep(.26, .12, ax) * smoothstep(-.3, -.12, z) * smoothstep(.14, .02, z);
    a = mix(a, vec3(.04, .05, .08), sp);
    float gs = smoothstep(.09, .11, ax) * smoothstep(.21, .19, ax) * smoothstep(.0, .02, z) * smoothstep(.24, .2, z);
    float slit = gs * smoothstep(.005, .0, abs(fract((z - .0) / .045) - .5) * .045 - .002);
    a = mix(a, vec3(.25, .22, .26), slit * .8);
    float mouth = smoothstep(.12, .1, ax) * smoothstep(.003, .0, abs(z - (.318 - ax * ax * .6)) - .004);
    a = mix(a, vec3(.05, .03, .04), mouth);
    N = bumpN(N, vW, skin * .6 + pores * .3 - slit, .005);
    col = shade(a, N, V, vW, .45, .5, vec3(.5, .6, .9), .6);
    // la lumière traverse le bord des ailes
    col += vec3(.5, .65, 1.) * smoothstep(.55, 1., ax) * .18 * (uFill + uKeyCol.b * .3);
  }
  // liseré bioluminescent le long du contour des ailes
  col += rimGlow(N, V, uRimCol, 3.) * .9;
  col *= 1. + uHover * .1;
  gl_FragColor = vec4(fogW(col, vW), 1.);
}`;

export class Manta {
  constructor() {
    const g = new THREE.Group();
    const surf = (sideY) => {
      const geo = grid(96, 34, (s, t, p) => {
        // densifier au centre
        const xs = (s * 2 - 1); const x = Math.sign(xs) * Math.pow(Math.abs(xs), 1.25);
        const tt = sideY > 0 ? t : 1 - t;
        const z = lerp(zte(x), zle(x), tt);
        const y = camber(x, tt) + sideY * thick(x, tt) * (sideY > 0 ? 1 : .75);
        p.set(x, y, z);
      });
      return setPart(geo, 0, { aSideY: sideY });
    };
    const top = surf(1), bot = surf(-1);
    // le maillage du dessous doit regarder vers le bas
    { const idx = bot.index.array; for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } bot.computeVertexNormals(); }
    { const idx = top.index.array; for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } top.computeVertexNormals(); }
    // test d'orientation : la normale du dessus doit pointer vers +Y
    const nTop = top.attributes.normal.getY(Math.floor(top.attributes.normal.count / 2));
    if (nTop < 0) { for (const gg of [top, bot]) { const idx = gg.index.array; for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } gg.computeVertexNormals(); } }
    // nageoires céphaliques enroulées
    const cephs = [1, -1].map(sd => {
      const c = new THREE.CatmullRomCurve3([V3(sd * .15, .0, .26), V3(sd * .16, -.012, .33), V3(sd * .15, -.035, .39), V3(sd * .125, -.05, .41)]);
      return setPart(sweep(c, 24, 14, (t, D) => { const r = lerp(.034, .014, t); return [r * 1.1, r * .32, r * 1.1]; }), 1, { aSideY: -1 });
    });
    const tail = setPart(sweep(new THREE.CatmullRomCurve3([V3(0, .005, -.33), V3(0, .0, -.55), V3(.02, -.01, -.8), V3(.05, -.02, -1.05)]), 40, 8, (t) => { const r = lerp(.016, .002, t); return [r, r, r]; }), 2, { aSideY: 1 });
    const eyes = [1, -1].map(sd => { const e = new THREE.SphereGeometry(.016, 14, 10); e.translate(sd * .185, .02, .22); return setPart(e, 3, { aSideY: 1 }); });
    const geo = mergeGeometries([top, bot, ...cephs, tail, ...eyes], false);
    this.U = { uFlap: { value: 0 }, uAmpW: { value: .2 }, uHover: { value: 0 } };
    const m = new THREE.Mesh(geo, material({ vs: MANTA_VS, fs: MANTA_FS, uniforms: this.U, side: THREE.DoubleSide }));
    m.frustumCulled = false;
    g.add(m);
    this.group = g;
    this.phase = 0;
  }
  update(time, { flap = .5, dt = .016, hover = 0 }) {
    this.phase += dt * lerp(.9, 2.2, flap);
    this.U.uFlap.value = this.phase;
    this.U.uAmpW.value = lerp(.12, .26, flap);
    this.U.uHover.value = hover;
  }
}

// ======================================================================
//  MÉDUSE bioluminescente — ombrelle translucide, canaux radiaires,
//  gonades, bras oraux en dentelle et tentacules filamenteux
// ======================================================================
const JELLY_COMMON = /* glsl */`
uniform float uPulse;
float pulse(){ return uPulse; }
vec3 bellPos(float s, float a, float R, float H){
  float c = pulse();
  float rho = R * pow(sin(s * 1.5708), .85) * (1. - .16 * c * pow(s, 1.3));
  float y = H * (1. - pow(s, 1.9)) * (1. + .12 * c) - .08 * R * smoothstep(.8, 1., s) * (1. - .7 * c);
  rho += .06 * R * smoothstep(.86, 1., s) * (1. - c);
  return vec3(cos(a) * rho, y, sin(a) * rho);
}
`;
const BELL_VS = JELLY_COMMON + /* glsl */`
uniform float uR, uH, uInner;
varying float vS, vA;
void main(){
  float s = uv.y, a = uv.x * 6.28318;
  vS = s; vA = a; vUv = uv;
  float wob = 1. + .015 * sin(a * 8. + uTime * 1.3) * s;
  vec3 p = bellPos(s, a, uR * wob * (1. - uInner * .08), uH * (1. - uInner * .2));
  p.y -= uInner * .03;
  vec3 p1 = bellPos(min(s + .01, 1.), a, uR, uH), p2 = bellPos(s, a + .01, uR, uH);
  vec3 n = normalize(cross(p2 - p, p1 - p));
  if(s < .005) n = vec3(0., 1., 0.);
  vO = p;
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz; vN = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const BELL_FS = /* glsl */`
varying float vS, vA;
uniform float uInner, uHover, uLum;
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN);
  float f = 1. - abs(dot(N, V));
  vec3 cyan = vec3(.35, .62, 1.), mag = vec3(1., .0, .96), lime = vec3(.7, 1., .0);
  vec3 col = vec3(0.);
  // voile gélatineux : bord brillant (fresnel), cœur presque invisible
  col += cyan * (pow(f, 2.6) * .55 + .01);
  // canaux radiaires ramifiés
  float k = vA / 6.28318 * 16.;
  float can = smoothstep(.06, .0, abs(fract(k) - .5) - .0) * smoothstep(.15, .5, vS);
  float k2 = vA / 6.28318 * 32. + sin(vS * 14.) * .15;
  can += smoothstep(.05, .0, abs(fract(k2) - .5)) * smoothstep(.55, .9, vS) * .6;
  col += cyan * can * .4;
  // gonades en fer à cheval
  float g4 = vA / 6.28318 * 4.;
  float ga = (fract(g4) - .5) * 1.4;
  float gd = length(vec2(ga, (vS - .3) * 2.4));
  float gon = smoothstep(.1, .0, abs(gd - .28)) * smoothstep(.6, .2, vS);
  col += mag * gon * (.8 + .4 * sin(uTime * 2. + g4 * 1.6));
  // granules lumineux
  float sp = smoothstep(.86, .95, n3(vO * 26. + floor(uTime * .5) * .0));
  col += mix(cyan, vec3(1.), .4) * sp * .5 * (.6 + .4 * sin(uTime * 3. + vO.x * 20.));
  // bordure de l'ombrelle et rhopalies
  float rim = smoothstep(.9, 1., vS);
  col += cyan * rim * .55;
  float rh = smoothstep(.05, .0, abs(fract(vA / 6.28318 * 8.) - .5)) * smoothstep(.965, 1., vS);
  col += lime * rh * 1.4;
  col *= mix(1., .55, uInner);
  col *= uLum * (1. + uHover * .35);
  if(any(isnan(col))) col = vec3(0.);
  gl_FragColor = vec4(max(col, 0.), 1.);
}`;
const ARM_VS = JELLY_COMMON + /* glsl */`
attribute float aK;
uniform float uR, uLen;
varying float vT, vE;
void main(){
  float t = uv.y, e = uv.x * 2. - 1.;
  vT = t; vE = e; vUv = uv;
  float ang = aK * 1.5708 + .78;
  vec3 dir = vec3(cos(ang), 0., sin(ang));
  vec3 sd = vec3(-dir.z, 0., dir.x);
  float L = uLen;
  vec3 c = vec3(0., -.05, 0.) + dir * (.05 + t * .12 * uR) - vec3(0., t * L, 0.);
  c += dir * sin(t * 4. - uTime * .9 + aK) * .12 * t * uR + sd * sin(t * 3. - uTime * .7 + aK * 2.) * .1 * t * uR;
  c.y += pulse() * .04 * t;
  float w = mix(.16, .02, t) * uR * (1. + .25 * sin(t * 50. + aK));
  vec3 frill = dir * sin(t * 70. + e * 3. + aK) * .035 * abs(e) * uR;
  vec3 p = c + sd * e * w + frill;
  vO = p;
  vec4 wp = modelMatrix * vec4(p, 1.);
  vW = wp.xyz; vN = normalize(mat3(modelMatrix) * dir);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const ARM_FS = /* glsl */`
varying float vT, vE;
uniform float uHover, uLum;
void main(){
  vec3 mag = vec3(1., .05, .9), cyan = vec3(.35, .62, 1.);
  float edge = pow(abs(vE), 3.);
  float fr = .5 + .5 * sin(vT * 70. + vE * 3.);
  vec3 col = mix(cyan * .25, mag * .9, edge) * (1. - vT * .75);
  col += mag * edge * fr * .5 * (1. - vT);
  col *= uLum * (1. + uHover * .35);
  gl_FragColor = vec4(col * .7, 1.);
}`;
const TENTJ_VS = JELLY_COMMON + /* glsl */`
attribute float aK, aT;
uniform float uR, uH, uLen;
varying float vT;
void main(){
  float a = aK * 6.28318;
  vec3 b = bellPos(1., a, uR, uH);
  float t = aT; vT = t;
  float L = uLen * (.75 + .5 * fract(aK * 37.17));
  vec3 p = b - vec3(0., t * L, 0.);
  p.xz *= 1. - t * .15;
  p.x += sin(t * 5.5 - uTime * 1.1 + aK * 40.) * .16 * t * uR;
  p.z += cos(t * 4.6 - uTime * .9 + aK * 23.) * .16 * t * uR;
  p.y += pulse() * .12 * t * uR;
  vO = p;
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz; vN = vec3(0., 1., 0.);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const TENTJ_FS = /* glsl */`
varying float vT;
uniform float uLum;
void main(){
  vec3 c = mix(vec3(.5, .75, 1.), vec3(1., .1, .9), smoothstep(.2, 1., vT));
  float beads = .6 + .4 * sin(vT * 120. - uTime * 3.);
  gl_FragColor = vec4(c * (1. - vT) * .55 * beads * uLum, 1.);
}`;

export class Jellyfish {
  constructor({ tentacles = 72 } = {}) {
    const g = new THREE.Group();
    this.U = { uPulse: { value: 0 }, uR: { value: 1 }, uH: { value: .62 }, uLen: { value: 2.6 }, uHover: { value: 0 }, uLum: { value: 1 } };
    const add = { blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide };
    const bellG = new THREE.PlaneGeometry(1, 1, 96, 48);
    // uv suffisent : la forme est calculée dans le shader
    const outer = new THREE.Mesh(bellG, material({ vs: BELL_VS, fs: BELL_FS, uniforms: { ...this.U, uInner: { value: 0 } }, ...add }));
    const inner = new THREE.Mesh(bellG, material({ vs: BELL_VS, fs: BELL_FS, uniforms: { ...this.U, uInner: { value: 1 } }, ...add }));
    // bras oraux (4 rubans)
    const arms = [];
    for (let k = 0; k < 4; k++) { const a = new THREE.PlaneGeometry(1, 1, 8, 120); const n = a.attributes.position.count; a.setAttribute('aK', new THREE.BufferAttribute(new Float32Array(n).fill(k), 1)); arms.push(a); }
    const armM = new THREE.Mesh(mergeGeometries(arms, false), material({ vs: ARM_VS, fs: ARM_FS, uniforms: { ...this.U, uLen: { value: 1.7 } }, ...add }));
    // tentacules marginaux (lignes fines)
    const segs = 40, pos = [], aK = [], aT = [];
    for (let i = 0; i < tentacles; i++) for (let j = 0; j < segs; j++) {
      for (const jj of [j, j + 1]) { pos.push(0, 0, 0); aK.push(i / tentacles); aT.push(jj / segs); }
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    tg.setAttribute('aK', new THREE.Float32BufferAttribute(aK, 1));
    tg.setAttribute('aT', new THREE.Float32BufferAttribute(aT, 1));
    const tl = new THREE.LineSegments(tg, material({ vs: TENTJ_VS, fs: TENTJ_FS, uniforms: this.U, ...add }));
    for (const o of [outer, inner, armM, tl]) { o.frustumCulled = false; g.add(o); }
    outer.renderOrder = 5; inner.renderOrder = 4; armM.renderOrder = 3; tl.renderOrder = 3;
    this.group = g;
  }
  update(time, { hover = 0, lum = 1 }) {
    const ph = (time * .42) % 1;
    const c = ph < .28 ? smooth(0, .28, ph) : 1 - smooth(.28, 1, ph);
    this.U.uPulse.value = c;
    this.U.uHover.value = hover;
    this.U.uLum.value = lum;
    this.pulse = c;
  }
}

// ======================================================================
//  BILLET coincé sous un rocher
// ======================================================================
const ROCK_VS = /* glsl */`
void main(){
  vO = position; vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.);
  vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const ROCK_FS = /* glsl */`
uniform vec3 uTkPos, uTkCol; uniform float uTkI, uSeed;
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN);
  vec3 q = vO * 3. + uSeed;
  float h = fbm3(q * 2.) * .7 + n3(q * 9.) * .25 + n3(q * 31.) * .12;
  float pits = smoothstep(.62, .7, n3(q * 6. + 3.));
  h -= pits * .3;
  N = bumpN(N, vW, h, .012);
  vec3 a = mix(vec3(.07, .075, .09), vec3(.2, .21, .24), fbm3(q * .8));
  a *= .8 + .4 * n3(q * 31.);
  a = mix(a, vec3(.02, .022, .03), pits * .6);
  vec3 col = shade(a, N, V, vW, .9, .0, vec3(0.), .12);
  // lumière du billet sur la pierre
  vec3 L = uTkPos - vW; float d = length(L); L /= d;
  col += a * uTkCol * uTkI * max(dot(N, L) * .7 + .3, 0.) / (1. + d * d * 2.5) * 5.;
  // points bioluminescents incrustés
  vec3 cp = floor(vO * 26. + uSeed);
  float st = h31(cp);
  float dot_ = smoothstep(.2, .0, length(fract(vO * 26. + uSeed) - .5)) * step(.965, st);
  float tw = .5 + .5 * sin(uTime * (1. + st * 2.) + st * 50.);
  col += mix(vec3(.4, 1., 0.), vec3(.35, .6, 1.), step(.985, st)) * dot_ * tw * 2.2 * (.4 + uGlow);
  col += rimGlow(N, V, uRimCol, 4.) * .08;
  gl_FragColor = vec4(fogW(col, vW), 1.);
}`;
const TICKET_VS = /* glsl */`
uniform float uCurl;
void main(){
  vec3 p = position; vUv = uv; vO = p;
  p.z += uCurl * (p.x * p.x * .12 + sin(p.x * 2.4 + 1.) * .02);
  vec3 n = normalize(vec3(-uCurl * p.x * .24, 0., 1.));
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz; vN = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const TICKET_FS = /* glsl */`
uniform sampler2D uMap; uniform float uHover, uTkI;
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN); if(!gl_FrontFacing) N = -N;
  vec4 t = texture2D(uMap, gl_FrontFacing ? vUv : vec2(1. - vUv.x, vUv.y));
  if(t.a < .5) discard;
  vec3 a = t.rgb;
  vec3 col = shade(a * .7, N, V, vW, .3, .2, a, 1.2);
  // reflet holographique selon l'angle de vue
  float ang = dot(N, V) * 6. + vUv.x * 4. - vUv.y * 2. + uTime * .2;
  vec3 holo = .5 + .5 * cos(ang + vec3(0., 2.1, 4.2));
  col += holo * vec3(.4, .6, 1.) * .18 * pow(1. - abs(dot(N, V)), 1.5);
  // le billet émet sa propre lueur (encre phosphorescente)
  col += a * (.32 + uHover * .5) * uTkI;
  gl_FragColor = vec4(col, 1.);
}`;

function ticketTexture() {
  const W = 1536, H = 576;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const R = 36, stub = 1140, notch = 34;
  g.beginPath();
  g.moveTo(R, 0); g.lineTo(stub - notch, 0); g.arc(stub, 0, notch, Math.PI, 0, true); g.lineTo(W - R, 0);
  g.quadraticCurveTo(W, 0, W, R); g.lineTo(W, H - R); g.quadraticCurveTo(W, H, W - R, H);
  g.lineTo(stub + notch, H); g.arc(stub, H, notch, 0, Math.PI, true); g.lineTo(R, H);
  g.quadraticCurveTo(0, H, 0, H - R); g.lineTo(0, R); g.quadraticCurveTo(0, 0, R, 0); g.closePath();
  g.save(); g.clip();
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#0021FF'); bg.addColorStop(.55, '#081675'); bg.addColorStop(1, '#010310');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  // ondes imprimées
  g.globalAlpha = .14; g.strokeStyle = '#86ACFF'; g.lineWidth = 2;
  for (let i = 0; i < 26; i++) { g.beginPath(); const y = 40 + i * 20; g.moveTo(0, y); for (let x = 0; x <= stub; x += 24) g.lineTo(x, y + Math.sin(x * .008 + i * .5) * 14); g.stroke(); }
  g.globalAlpha = 1;
  g.fillStyle = '#B2FF00'; g.font = '500 24px Inter, sans-serif'; g.textAlign = 'left';
  g.fillText('BILLET D’ENTRÉE', 88, 120);
  g.fillStyle = '#ffffff'; g.font = '700 112px Inter, sans-serif';
  g.fillText('PLANÈTE', 80, 268); g.fillText('OCÉAN', 80, 380);
  g.font = '300 32px Inter, sans-serif'; g.fillStyle = 'rgba(255,255,255,.86)';
  g.fillText('Plongez dans l’expérience', 88, 468);
  g.setLineDash([12, 14]); g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(stub, notch + 14); g.lineTo(stub, H - notch - 14); g.stroke(); g.setLineDash([]);
  g.save(); g.translate(stub + (W - stub) / 2, H / 2); g.rotate(-Math.PI / 2);
  g.textAlign = 'center'; g.fillStyle = '#ffffff'; g.font = '700 40px Inter, sans-serif'; g.fillText('ADMIS', 0, -24);
  g.font = '500 24px Inter, sans-serif'; g.fillStyle = '#86ACFF'; g.fillText('N° 000 001', 0, 24);
  g.restore();
  g.restore();
  g.strokeStyle = '#B2FF00'; g.lineWidth = 4; g.globalAlpha = .9;
  g.strokeRect(16, 16, W - 32, H - 32);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function rockGeo(seed, scale, flat) {
  const g0 = new THREE.IcosahedronGeometry(1, 24); g0.deleteAttribute('normal'); g0.deleteAttribute('uv');
  const geo = mergeVertices(g0);
  const p = geo.attributes.position, v = V3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = fbm(v.x * 1.3 + seed, v.y * 1.3, v.z * 1.3, 5);
    const rd = 1 - Math.abs(fbm(v.x * 2.6 + seed, v.y * 2.6, v.z * 2.6, 4) * 2 - 1);
    const r = .74 + n * .5 + rd * rd * .16 + .05 * fbm(v.x * 7 + seed, v.y * 7, v.z * 7, 3);
    v.multiplyScalar(r);
    v.set(v.x * scale[0], v.y * scale[1] * (v.y < 0 ? flat : 1), v.z * scale[2]);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

export class TicketRocks {
  constructor({ detail = 1 } = {}) {
    const g = new THREE.Group();
    this.tkU = { uTkPos: { value: V3() }, uTkCol: { value: new THREE.Color('#86ACFF').lerp(new THREE.Color('#ffffff'), .35) }, uTkI: { value: 1 } };
    const rockMat = (seed) => material({ vs: ROCK_VS, fs: ROCK_FS, uniforms: { ...this.tkU, uSeed: { value: seed } } });
    this.rockTop = new THREE.Mesh(rockGeo(1.7, [1.25, .62, .95], .55), rockMat(1.7));
    this.rockBot = new THREE.Mesh(rockGeo(5.3, [1.05, .5, .8], 1), rockMat(5.3));
    this.rockTop.position.set(0, .42, 0);
    this.rockBot.position.set(.25, -.42, -.1);
    this.pebbles = [];
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(rockGeo(9 + i * 3, [.16, .13, .15], 1), rockMat(9 + i));
      this.pebbles.push(m); g.add(m);
    }
    this.U = { uMap: { value: ticketTexture() }, uHover: { value: 0 }, uCurl: { value: 1 }, uTkI: this.tkU.uTkI };
    const tg = new THREE.PlaneGeometry(1.92, .72, 32, 4);
    this.ticket = new THREE.Mesh(tg, material({ vs: TICKET_VS, fs: TICKET_FS, uniforms: this.U, side: THREE.DoubleSide }));
    this.ticketBase = { pos: V3(.32, .07, .86), rot: new THREE.Euler(-.5, .3, -.1) };
    this.ticket.position.copy(this.ticketBase.pos); this.ticket.rotation.copy(this.ticketBase.rot);
    g.add(this.rockTop, this.rockBot, this.ticket);
    for (const o of g.children) o.frustumCulled = false;
    this.group = g;
    this.lift = 0;
  }
  update(time, { hover = 0, dt = .016 }) {
    this.lift = lerp(this.lift, hover, 1 - Math.exp(-dt * 5));
    const L = this.lift;
    this.rockTop.position.set(-.05 * L, .42 + .22 * L + Math.sin(time * .8) * .01, 0);
    this.rockTop.rotation.set(.05 + Math.sin(time * .5) * .015, .12, -.2 * L + .04);
    this.rockBot.rotation.set(-.04, -.3 + Math.sin(time * .4) * .02, .05);
    this.ticket.position.set(this.ticketBase.pos.x + .2 * L, this.ticketBase.pos.y + .12 * L, this.ticketBase.pos.z + .1 * L);
    this.ticket.rotation.set(this.ticketBase.rot.x + .35 * L, this.ticketBase.rot.y, this.ticketBase.rot.z + .1 * L);
    this.U.uHover.value = L;
    this.tkU.uTkI.value = .8 + L * .9 + Math.sin(time * 2) * .05;
    this.ticket.updateMatrixWorld();
    this.tkU.uTkPos.value.set(0, 0, .05).applyMatrix4(this.ticket.matrixWorld);
    this.pebbles.forEach((p, i) => {
      const a = time * (.12 + i * .03) + i * 2.1;
      p.position.set(Math.cos(a) * (1.5 + i * .2), -.1 + Math.sin(a * 1.3 + i) * .35, Math.sin(a) * (.9 + i * .2));
      p.rotation.set(a * .7, a * 1.1, a * .3);
    });
  }
}

// ======================================================================
//  Neige marine (particules en suspension) — parallaxe par profondeur
// ======================================================================
export class Snow {
  constructor({ count = 1800 } = {}) {
    const pos = new Float32Array(count * 3), rnd = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const z = -2.2 - Math.pow(Math.random(), .9) * 26;
      pos.set([(Math.random() - .5), (Math.random() - .5), z], i * 3);
      rnd[i] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('rnd', new THREE.BufferAttribute(rnd, 1));
    this.U = { uTime: LU.uTime, uRise: { value: 0 }, uPR: { value: 1 }, uTanF: { value: .466 }, uAsp: { value: 1.6 }, uCol: { value: new THREE.Color('#c9d6fc') }, uBright: { value: 1 }, uGlow: LU.uGlow, uFogCol: LU.uFogCol };
    const m = new THREE.ShaderMaterial({
      uniforms: this.U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`
        attribute float rnd; uniform float uTime, uRise, uPR, uTanF, uAsp, uGlow;
        varying float vB, vR, vBok;
        void main(){
          vec3 p = position;
          float d = -p.z;
          float hh = d * uTanF * 1.25, hw = hh * uAsp + .6;
          p.x = p.x * hw * 2. + sin(uTime * .21 + rnd * 40.) * .12;
          // défilement : les particules proches montent plus vite que les lointaines (parallaxe)
          float y = p.y * hh * 2. + uRise * (1.8 / max(d, .6)) * 4. - uTime * .03 * (1. + rnd);
          p.y = mod(y + hh, hh * 2.) - hh;
          vec4 mv = viewMatrix * vec4(p, 1.);
          gl_Position = projectionMatrix * mv;
          vBok = smoothstep(3.3, 2.3, d);
          vB = (.35 + rnd * .65) * exp(-d * .055) * (1. + vBok * 1.5);
          vR = rnd;
          gl_PointSize = uPR * ((1.2 + rnd * 2.4) * 16. / d + vBok * 24. * rnd);
          gl_PointSize = max(gl_PointSize, 1.);
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uCol; uniform float uBright, uGlow; varying float vB, vR, vBok;
        void main(){
          vec2 d = gl_PointCoord - .5; float r = length(d);
          float a = mix(exp(-r * r * 22.), smoothstep(.5, .38, r) * .1, vBok);
          vec3 c = mix(uCol, vec3(.7, 1., .1), step(.95, vR) * uGlow * .8 * (1. - vBok));
          gl_FragColor = vec4(c * vB * a * uBright, 1.);
        }`,
    });
    this.points = new THREE.Points(g, m); this.points.frustumCulled = false;
  }
}

// ======================================================================
//  Textes : plans 3D (Inter), pour que les animaux passent réellement devant
// ======================================================================
const TEXT_VS = /* glsl */`
varying vec2 vUv2;
void main(){ vUv2 = uv; vec4 w = modelMatrix * vec4(position, 1.); gl_Position = projectionMatrix * viewMatrix * w; }`;
const TEXT_FS = /* glsl */`
uniform sampler2D uMap; uniform float uOpacity, uTime, uWob; uniform vec3 uTint;
varying vec2 vUv2;
void main(){
  vec2 uv = vUv2;
  // légère réfraction de l'eau sur les contours
  uv.x += sin(uv.y * 26. + uTime * 1.1) * .0012 * uWob;
  uv.y += sin(uv.x * 19. - uTime * .9) * .002 * uWob;
  float a = texture2D(uMap, uv).a;
  gl_FragColor = vec4(uTint * a * uOpacity, a * uOpacity);
}`;
export class TextPlane {
  // lines : [[texte, poids, taille px]], align 'left' | 'right'
  constructor({ lines, align = 'left', lh = 1.04, maxW }) {
    this.lines = lines; this.align = align; this.lh = lh; this.maxW = maxW;
    this.cv = document.createElement('canvas');
    this.tex = new THREE.CanvasTexture(this.cv);
    this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 8;
    this.tex.generateMipmaps = true; this.tex.minFilter = THREE.LinearMipmapLinearFilter;
    this.U = { uMap: { value: this.tex }, uOpacity: { value: 1 }, uTime: LU.uTime, uWob: { value: 1 }, uTint: { value: new THREE.Color(1, 1, 1) } };
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      uniforms: this.U, vertexShader: TEXT_VS, fragmentShader: TEXT_FS, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
    this.mesh.renderOrder = -1;
    this.mesh.frustumCulled = false;
  }
  // dessine pour une échelle (px CSS) et un ratio de pixels donnés ; renvoie la taille CSS
  draw(scale, dpr, wrapPx) {
    const K = dpr * 1.5, k = scale * K;
    const g = this.cv.getContext('2d');
    // découpe en lignes selon la largeur disponible
    const out = [];
    for (const [txt, w, px] of this.lines) {
      g.font = `${w} ${px * k}px Inter, sans-serif`;
      const words = txt.split(' '); let cur = '';
      for (const wd of words) {
        const test = cur ? cur + ' ' + wd : wd;
        if (wrapPx && g.measureText(test).width > wrapPx * K && cur) { out.push([cur, w, px]); cur = wd; } else cur = test;
      }
      out.push([cur, w, px]);
    }
    let Wd = 0, Hd = 0;
    for (const [t, w, px] of out) { g.font = `${w} ${px * k}px Inter, sans-serif`; Wd = Math.max(Wd, g.measureText(t).width); Hd += px * k * this.lh; }
    const pad = 8 * k;
    this.cv.width = Math.ceil(Wd + pad * 2); this.cv.height = Math.ceil(Hd + pad * 2);
    g.clearRect(0, 0, this.cv.width, this.cv.height);
    g.fillStyle = '#fff'; g.textBaseline = 'alphabetic';
    let y = pad;
    for (const [t, w, px] of out) {
      g.font = `${w} ${px * k}px Inter, sans-serif`;
      g.letterSpacing = `${(w >= 700 ? -0.03 : -0.01) * px * k}px`;
      y += px * k * this.lh;
      const x = this.align === 'right' ? this.cv.width - pad : pad;
      g.textAlign = this.align;
      g.fillText(t, x, y - px * k * (this.lh - 1) - px * k * .2);
    }
    this.tex.needsUpdate = true;
    this.cssW = this.cv.width / K; this.cssH = this.cv.height / K;
    return { w: this.cssW, h: this.cssH };
  }
}
