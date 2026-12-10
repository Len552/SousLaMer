import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { LIB } from './shaders.js?v=44';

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
  uAmbTop: { value: new THREE.Color('#86ACFF') }, uAmbBot: { value: new THREE.Color('#081675') },
  uFogCol: { value: new THREE.Color('#081675') }, uRimCol: { value: new THREE.Color('#86ACFF') },
  uPointer: { value: V3(0, 0, -1) },
};

const VHEAD = /* glsl */`
varying vec3 vW, vN, vO; varying vec2 vUv;
`;
function material({ vs, fs, uniforms = {}, transparent = false, side = THREE.FrontSide, blending = THREE.NormalBlending, depthWrite = true, defines = {}, blendSrc, blendDst }) {
  const m = new THREE.ShaderMaterial({
    uniforms: { ...LU, ...uniforms }, defines,
    vertexShader: 'uniform float uTime;\n' + VHEAD + vs,
    fragmentShader: LIB + VHEAD + fs,
    transparent, side, blending, depthWrite,
  });
  if (blendSrc !== undefined) { m.blendSrc = blendSrc; m.blendDst = blendDst; }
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
  // poisson de verre : chair bleue translucide, bandes lumineuses, nageoires à liseré lime
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN); if(!gl_FrontFacing) N = -N;
  float f = 1. - abs(dot(N, V));
  float hv = 1. + uHover * 1.8;
  float pulse = .75 + .25 * sin(uTime * 1.3);
  vec3 body, glow = vec3(0.); float alpha;
#ifdef FINS
  float s = vUv.x, r = vUv.y;
  float nr = vPart > 2.5 ? 9. : (vPart > 1.5 ? 13. : 11.);
  float ray = pow(abs(cos(s * 3.14159 * nr)), 3.);
  float edge = 1. - .07 * (1. - abs(cos(s * 3.14159 * nr)));
  float m = smoothstep(edge, edge - .035, r);
  float marg = vPart > 2.5 ? .82 : .7;
  float rim = smoothstep(marg, marg + .12, r);
  body = mix(C_NAVY, C_BLUE, .35);
  glow = C_MIST * (.06 + ray * .35) * smoothstep(0., .3, r) + mix(C_MIST, C_LIME, .75) * rim * (.5 + .3 * ray);
  alpha = m * (.18 + .3 * ray + .4 * rim);
  if(alpha < .01) discard;
#else
  if(vPart > 3.5){
    // œil : anneau lime, pupille profonde, reflet
    float v = vUv.y;
    body = C_INK;
    glow = C_LIME * smoothstep(.8, .86, v) * smoothstep(.93, .9, v) * 1.2 + C_MIST * pow(f, 2.) * .4;
    glow += vec3(1.) * pow(max(dot(reflect(-V, N), normalize(uKeyDir + vec3(0., 0., .5))), 0.), 300.) * 2.;
    alpha = 1.;
  } else {
    float x = vO.x, u = clamp(x + .5, 0., 1.);
    float H = max(fh(u), .02);
    float yn = clamp((vO.y + .012 * sin(3.14159 * u)) / H, -1.2, 1.2);
    // les trois bandes, devenues lumineuses, liserées de magenta
    float c1 = .245 + .035 * yn - .035 * yn * yn, w1 = .052;
    float c2 = -.035 + .06 * (1. - yn * yn), w2 = .046;
    float c3 = -.385, w3 = .022;
    float d = min(min(abs(x - c1) - w1, abs(x - c2) - w2), abs(x - c3) - w3);
    d += (n3(vO * 60.) - .5) * .006;
    float fw = fwidth(d) * 1.2;
    float band = smoothstep(fw, -fw, d);
    float line = smoothstep(.016 + fw, .016 - fw, d) - band;
    // écailles : réseau fin qui scintille
    vec2 sc = cell2(vec2(vO.x * 52., vO.y * 64. + sign(vO.z) * 3.));
    float scale = smoothstep(.12, .0, sc.y);
    float spark = smoothstep(.14, .04, sc.x) * step(.8, h21(floor(vec2(vO.x * 52., vO.y * 64.))));
    body = mix(C_NAVY, C_BLUE, .25 + smoothstep(.8, -.6, yn) * .5) * (.8 + .2 * n3(vO * 30.));
    N = bumpN(N, vW, scale * .3, .003);
    float wave = .5 + .5 * sin(x * 30. - uTime * 2.);
    glow = mix(C_MIST, vec3(1.), .35) * band * (.8 + .3 * wave);
    glow += C_MAG * line * .9;
    glow += C_MIST * scale * .05 + mix(C_MIST, vec3(1.), .4) * spark * .5 * pulse;
    glow += C_MIST * pow(f, 2.2) * .7;
    alpha = mix(.82, .95, band) + .05 * f;
  }
#endif
  body = fogW(shade(body, N, V, vW, .35, 1.4, C_MIST, .8), vW);
  vec3 col = body * alpha + glow * hv * pulse;
  if(any(isnan(col))) col = vec3(0.);
  gl_FragColor = vec4(max(col, 0.), alpha);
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
    const pm = { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
    const bodyMesh = new THREE.Mesh(mergeGeometries([body, ...eyes], false), this.matBody = material({ vs: FISH_VS, fs: FISH_FS, ...pm, uniforms: this.U = { uFreq: { value: 6 }, uAmp: { value: .02 }, uFlap: { value: 7 }, uTurn: { value: 0 }, uHover: { value: 0 } } }));
    bodyMesh.renderOrder = 3;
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
    const finMat = material({ vs: FISH_VS, fs: FISH_FS, uniforms: this.U, ...pm, side: THREE.DoubleSide, depthWrite: false, defines: { FINS: 1 } });
    const finMesh = new THREE.Mesh(fins, finMat);
    finMesh.renderOrder = 4;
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
//  ANÉMONE ROSE (Heteractis magnifica) — tentacules instanciés,
//  translucidité, occlusion au cœur du buisson, réaction au pointeur
// ======================================================================
const TENT_VS = /* glsl */`
attribute vec3 aBase, aDir, aOff; attribute float aLen, aPh, aRad, aAO;
uniform float uSway, uPush; uniform vec3 uFish; uniform mat3 uNM;
varying float vT, vPh, vAO;
void main(){
  float t = position.y; vT = t; vPh = aPh; vUv = uv;
  vec3 d = normalize(aDir);
  vec3 side = normalize(cross(d, vec3(0., 0., 1.)) + vec3(1e-4, 0., 0.));
  vec3 up2 = normalize(cross(side, d));
  float L = aLen;
  vec3 outw = normalize(aBase - vec3(0., .32, 0.) + vec3(1e-4, 0., 0.));
  // le courant fait onduler les tentacules ; leur poids les fait retomber vers l'extérieur
  float w1 = sin(uTime * .95 + aPh + t * 2.4) * .2, w2 = sin(uTime * .6 + aPh * 1.7 - t * 1.5) * .15;
  vec3 bend = side * (w1 + .06) + up2 * w2 + vec3(.14, -.06, 0.) * uSway + outw * .22 - vec3(0., .1, 0.);
  vec3 c = aBase + d * L * t + bend * L * t * t;
  // le poisson-clown écarte doucement les tentacules
  vec3 toF = c - uFish; float df = length(toF);
  c += toF / max(df, .001) * uPush * .12 * t * exp(-df * df * 10.);
  // le pointeur écarte les tentacules : décalage amorti calculé par tentacule (ressort côté CPU),
  // appliqué selon une courbe douce de la base à la pointe : aucune cassure, aucun à-coup
  c += aOff * t * t * (3. - 2. * t);
  vec3 tang = normalize(d * L + bend * L * 2. * t);
  vec3 nx = normalize(cross(tang, up2)), ny = normalize(cross(nx, tang));
  float r = aRad * (1. - .45 * t) * (1. + .5 * smoothstep(.84, .96, t)) * smoothstep(1.02, .93, t);
  vec3 p = c + (nx * position.x + ny * position.z) * r * 2.;
  vec3 n = normalize(nx * position.x + ny * position.z);
  if(t > .985) n = tang;
  vO = p;
  vAO = aAO;
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz; vN = normalize(uNM * n);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const TENT_FS = /* glsl */`
varying float vT, vPh, vAO;
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN);
  // dégradé naturel : base laiteuse, corps rose vif, bulbe magenta à la pointe
  vec3 base = mix(C_MAG, C_MIST, .6), mid = mix(C_MAG, C_MIST, .15), tip = C_MAG;
  vec3 a = mix(base, mid, smoothstep(.05, .55, vT));
  a = mix(a, tip, smoothstep(.7, .95, vT));
  // stries longitudinales, zooxanthelles (points bruns), petites rides
  float stri = .5 + .5 * sin(vUv.x * 6.2832 * 6. + vPh);
  float ring = .5 + .5 * sin(vT * 46. + vPh * 3.);
  float zoo = smoothstep(.72, .8, n3(vO * 190. + vPh));
  a *= .86 + .1 * stri + .06 * ring;
  // chaque tentacule a sa nuance (plus lilas, plus corail)
  float hv = fract(vPh * 7.31);
  a = mix(a, a * vec3(.85, 1.05, 1.15), smoothstep(.6, 1., hv) * .6);
  a = mix(a, mix(a, C_MIST, .3), smoothstep(.35, 0., hv) * .5);
  a = mix(a, mix(C_NAVY, C_MAG, .35), zoo * .35 * (1. - smoothstep(.75, .9, vT)));
  N = bumpN(N, vW, ring * .3 + stri * .2 + zoo * .25 + n3(vO * 400.) * .15, .003);
  // occlusion : le cœur du buisson et le pied des tentacules reçoivent peu de lumière
  float ao = mix(.22, 1., smoothstep(0., .6, vT)) * mix(.55, 1., vAO);
  vec3 col = shade(a * .85, N, V, vW, .42, 2.1, mix(C_MAG, C_MIST, .3), .5) * ao;
  // la pointe s'illumine doucement
  float glow = smoothstep(.85, .98, vT) * (.55 + .45 * sin(uTime * 1.6 + vPh * 5.));
  col += tip * glow * (.35 + 1.4 * uGlow);
  col += rimGlow(N, V, C_MAG, 2.5) * .35 * ao;
  gl_FragColor = vec4(fogW(col, vW), 1.);
}`;
const CORE_FS = /* glsl */`
void main(){
  // cœur de la boule, presque invisible entre les ramifications : chair sombre et veloutée
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN);
  float v = n3(vO * 22.);
  vec3 c = mix(mix(C_INK, C_MAG, .2), mix(C_NAVY, C_MAG, .4), v) * (.55 + .45 * smoothstep(-.3, .3, vO.y));
  N = bumpN(N, vW, v * .5, .003);
  vec3 col = shade(c, N, V, vW, .5, .8, C_MAG, .3) * .55;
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
  constructor({ count = 1700, seed = 4 } = {}) {
    const rnd = seeded(seed);
    const g = new THREE.Group();
    const base = new THREE.CylinderGeometry(.5, .5, 1, 7, 16, true);
    base.translate(0, .5, 0);
    const ig = new THREE.InstancedBufferGeometry();
    ig.index = base.index; ig.setAttribute('position', base.attributes.position); ig.setAttribute('normal', base.attributes.normal); ig.setAttribute('uv', base.attributes.uv);
    const aBase = [], aDir = [], aLen = [], aPh = [], aRad = [], aAO = [];
    // boule : un cœur sphérique d'où partent des ramifications sur toute la circonférence
    const RC = .3, CY = .32;
    for (let i = 0; i < count; i++) {
      // répartition uniforme sur la sphère (légèrement plus dense vers le haut)
      const u = rnd() * 2 - 1, cy = Math.sign(u) * Math.pow(Math.abs(u), .9), a = rnd() * TAU;
      const sr = Math.sqrt(Math.max(0, 1 - cy * cy));
      const nrmv = V3(Math.cos(a) * sr, cy, Math.sin(a) * sr);
      const rr = RC * (.88 + rnd() * .14);
      aBase.push(nrmv.x * rr, CY + nrmv.y * rr, nrmv.z * rr);
      const dir = nrmv.clone().add(V3((rnd() - .5) * .5, (rnd() - .5) * .5 + .12, (rnd() - .5) * .5)).normalize();
      aDir.push(dir.x, dir.y, dir.z);
      aLen.push(lerp(.5, .82, rnd()) * (.92 + .12 * (cy * .5 + .5))); aPh.push(rnd() * TAU); aRad.push(lerp(.013, .02, rnd()));
      // ombre portée : le dessous de la boule reçoit moins de lumière
      aAO.push((.45 + .55 * (cy * .5 + .5)) * (.75 + .25 * rnd()));
    }
    const A = (arr, n) => new THREE.InstancedBufferAttribute(new Float32Array(arr), n);
    ig.setAttribute('aBase', A(aBase, 3)); ig.setAttribute('aDir', A(aDir, 3)); ig.setAttribute('aLen', A(aLen, 1));
    ig.setAttribute('aPh', A(aPh, 1)); ig.setAttribute('aRad', A(aRad, 1)); ig.setAttribute('aAO', A(aAO, 1));
    // point de référence de chaque tentacule (aux 2/3 de sa longueur) et décalage amorti
    this.n = count; this.ref = new Float32Array(count * 3); this.off = new Float32Array(count * 3); this.vel = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const L = aLen[i] * .68;
      this.ref[i * 3] = aBase[i * 3] + aDir[i * 3] * L;
      this.ref[i * 3 + 1] = aBase[i * 3 + 1] + aDir[i * 3 + 1] * L - .03;
      this.ref[i * 3 + 2] = aBase[i * 3 + 2] + aDir[i * 3 + 2] * L;
    }
    this.aOff = new THREE.InstancedBufferAttribute(this.off, 3); this.aOff.setUsage(THREE.DynamicDrawUsage);
    ig.setAttribute('aOff', this.aOff); this.moving = false;
    ig.instanceCount = count;
    this.U = { uSway: { value: 0 }, uPush: { value: 1 }, uFish: { value: V3(0, .3, 0) }, uNM: { value: new THREE.Matrix3() } };
    const tents = new THREE.Mesh(ig, material({ vs: TENT_VS, fs: TENT_FS, uniforms: this.U })); tents.frustumCulled = false;
    const dm = new THREE.Mesh(new THREE.SphereGeometry(RC * .97, 48, 32), material({ vs: PLAIN_VS, fs: CORE_FS }));
    dm.position.y = CY;
    g.add(dm, tents);
    this.group = g;
    this.inv = new THREE.Matrix4();
  }
  // rayon du pointeur (monde) → repère de l'anémone ; renvoie le point d'entrée dans la touffe (monde) ou null
  // ray : rayon du pointeur (ou null), amt : présence lissée, dt : pas de temps
  pointer(ray, amt, dt = .016) {
    this.group.updateMatrixWorld();
    this.inv.copy(this.group.matrixWorld).invert();
    dt = Math.min(dt, .05);
    let o = null, d = null, hit = null;
    if (ray) {
      o = ray.origin.clone().applyMatrix4(this.inv);
      d = ray.direction.clone().transformDirection(this.inv);
      // touffe approchée par une sphère
      const c = V3(0, .32, 0), rad = 1.02;
      const oc = o.clone().sub(c), b = oc.dot(d), q = oc.lengthSq() - rad * rad, h = b * b - q;
      if (h >= 0) { const t = -b - Math.sqrt(h); if (t >= 0) hit = o.clone().addScaledVector(d, t + .12); }
    }
    if (!this.moving && !hit) return null;
    // ressort amorti par tentacule : poussée franche mais progressive, retour lent sans rebond
    const R = this.ref, F = this.off, Vv = this.vel, A = .3, S2 = .11;
    const kIn = 38, cIn = 2 * Math.sqrt(kIn), kOut = 2.2, cOut = 2.2 * Math.sqrt(kOut);
    let mx = 0;
    for (let i = 0; i < this.n * 3; i += 3) {
      let tx = 0, ty = 0, tz = 0;
      if (hit && amt > .001) {
        const vx = R[i] - o.x, vy = R[i + 1] - o.y, vz = R[i + 2] - o.z;
        const dd = vx * d.x + vy * d.y + vz * d.z;
        const px = vx - dd * d.x, py = vy - dd * d.y, pz = vz - dd * d.z;
        const dl2 = px * px + py * py + pz * pz;
        if (dl2 < S2 * 5) {
          const dl = Math.sqrt(dl2) + 1e-4, k = amt * A * Math.exp(-dl2 / S2) / dl;
          // un peu vers l'extérieur de la boule, pour un écartement naturel
          tx = px * k + R[i] * k * dl * .25; ty = py * k + (R[i + 1] - .32) * k * dl * .25; tz = pz * k + R[i + 2] * k * dl * .25;
        }
      }
      const push = tx * tx + ty * ty + tz * tz > F[i] * F[i] + F[i + 1] * F[i + 1] + F[i + 2] * F[i + 2];
      const K = push ? kIn : kOut, C = push ? cIn : cOut;
      for (let j = 0; j < 3; j++) {
        const tg = j === 0 ? tx : j === 1 ? ty : tz;
        Vv[i + j] += ((tg - F[i + j]) * K - Vv[i + j] * C) * dt;
        F[i + j] += Vv[i + j] * dt;
        const m = Math.abs(F[i + j]) + Math.abs(Vv[i + j]); if (m > mx) mx = m;
      }
    }
    this.moving = mx > 1e-4;
    this.aOff.needsUpdate = true;
    return hit ? hit.applyMatrix4(this.group.matrixWorld) : null;
  }
  update(time, { sway = 0, fishLocal }) {
    this.U.uSway.value = sway;
    this.group.updateMatrixWorld();
    this.U.uNM.value.getNormalMatrix(this.group.matrixWorld);
    if (fishLocal) this.U.uFish.value.copy(fishLocal);
  }
}

// ======================================================================
//  BULLES : sphères d'air réfléchissantes, montée accélérée et oscillante
// ======================================================================
export class Bubbles {
  constructor({ max = 360 } = {}) {
    this.max = max;
    this.pos = new Float32Array(max * 3); this.size = new Float32Array(max); this.alpha = new Float32Array(max);
    this.vel = new Float32Array(max); this.ph = new Float32Array(max); this.life = new Float32Array(max).fill(-1);
    this.base = new Float32Array(max * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.U = { uScale: { value: 500 }, uTint: { value: new THREE.Color('#86ACFF') }, uFogCol: LU.uFogCol, uOff: { value: new THREE.Vector3() } };
    const m = new THREE.ShaderMaterial({
      uniforms: this.U, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: /* glsl */`
        attribute float aSize, aAlpha; uniform float uScale; uniform vec3 uOff; varying float vA, vD;
        void main(){
          vec4 mv = viewMatrix * vec4(position + uOff, 1.);
          gl_Position = projectionMatrix * mv;
          vA = aAlpha; vD = -mv.z;
          gl_PointSize = aAlpha > 0. ? max(aSize * uScale / -mv.z, 1.5) : 0.;
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uTint; varying float vA, vD;
        void main(){
          vec2 d = (gl_PointCoord - .5) * 2.;
          float r = length(d);
          if(r > 1.) discard;
          float nz = sqrt(max(1. - r * r, 0.));
          vec3 n = vec3(d.x, -d.y, nz);
          // bord réfléchissant (Fresnel), plus clair vers le haut (lumière de la surface)
          float fr = pow(1. - nz, 2.6);
          float env = .45 + .55 * smoothstep(-.3, .9, n.y);
          // reflet du soleil et caustique interne en croissant
          float spec = pow(max(dot(n, normalize(vec3(-.35, .7, .62))), 0.), 70.) * 1.6;
          float spec2 = pow(max(dot(n, normalize(vec3(.4, .3, .86))), 0.), 30.) * .25;
          float cau = exp(-pow((r - .72) / .12, 2.)) * smoothstep(.1, .7, -n.y) * .55;
          float edge = smoothstep(1., .94, r);
          vec3 col = uTint * (fr * env * 1.25 + cau) + vec3(spec + spec2);
          float a = clamp(fr * .85 + cau * .5 + spec + .03, 0., 1.) * edge * vA;
          gl_FragColor = vec4(col * edge * vA, a);
        }`,
    });
    this.points = new THREE.Points(g, m); this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    this.next = 0;
  }
  emit(p, n, spread = .2, sz = 1) {
    for (let k = 0; k < n; k++) {
      const i = this.next; this.next = (this.next + 1) % this.max;
      const r = Math.random();
      this.size[i] = (.012 + Math.pow(r, 3) * .12) * sz;   // beaucoup de petites, quelques grosses
      this.base[i * 3] = p.x + (Math.random() - .5) * spread; this.base[i * 3 + 1] = p.y + (Math.random() - .5) * spread * .6; this.base[i * 3 + 2] = p.z + (Math.random() - .5) * spread;
      this.pos.set([this.base[i * 3], this.base[i * 3 + 1], this.base[i * 3 + 2]], i * 3);
      this.vel[i] = .05 + Math.random() * .1; this.ph[i] = Math.random() * TAU; this.life[i] = 0;
    }
  }
  update(dt, time) {
    let any = false;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] < 0) { this.alpha[i] = 0; continue; }
      any = true;
      const s = this.size[i];
      const vt = .45 + s * 14;                // vitesse limite : les grosses montent plus vite
      this.vel[i] += (vt - this.vel[i]) * (1 - Math.exp(-dt * 1.8));
      this.life[i] += dt;
      this.base[i * 3 + 1] += this.vel[i] * dt;
      // trajectoire en zigzag / hélice, plus marquée pour les bulles moyennes
      const w = Math.min(1, s * 40) * .05 * Math.min(1, this.life[i] * 2);
      this.pos[i * 3] = this.base[i * 3] + Math.sin(time * (6 + s * 30) + this.ph[i]) * w;
      this.pos[i * 3 + 1] = this.base[i * 3 + 1];
      this.pos[i * 3 + 2] = this.base[i * 3 + 2] + Math.cos(time * (5 + s * 24) + this.ph[i]) * w * .6;
      this.alpha[i] = Math.min(1, this.life[i] * 6) * (1 - smooth(4.5, 6, this.life[i]));
      if (this.life[i] > 6) this.life[i] = -1;
    }
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = a.aAlpha.needsUpdate = a.aSize.needsUpdate = true;
    this.points.visible = any;
  }
}

// ======================================================================
//  PETITS POISSONS (Chromis viridis) qui s'échappent de l'anémone
// ======================================================================
const CHROMIS_VS = /* glsl */`
attribute vec3 aP, aF; attribute float aS, aPh, aSw;
attribute float aPart;
uniform vec3 uOff;
varying float vPart;
void main(){
  vec3 p = position; vec3 n = normal; vO = p; vUv = uv; vPart = aPart;
  float u = clamp(p.x + .5, 0., 1.), k = 1. - u;
  float ph = uTime * (9. + aSw * 14.) + aPh - u * 5.;
  float amp = .03 + aSw * .05;
  p.z += sin(ph) * amp * (k * k * 1.2 + .03);
  n.x -= (-5. * cos(ph) * amp * (k * k * 1.2 + .03)) * n.z;
  vec3 f = normalize(aF + vec3(1e-4, 0., 0.));
  vec3 up = normalize(vec3(0., 1., 0.) - f * f.y);
  vec3 sd = cross(f, up);
  vec3 wp = aP + uOff + (f * p.x + up * p.y + sd * p.z) * aS;
  vec3 wn = normalize(f * n.x + up * n.y + sd * n.z);
  vW = wp; vN = wn;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.);
}`;
const CHROMIS_FS = /* glsl */`
varying float vPart;
void main(){
  // petits poissons de verre : corps bleu translucide, liseré lumineux, nageoires lime
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN); if(!gl_FrontFacing) N = -N;
  float f = 1. - abs(dot(N, V));
  float yn = clamp(vO.y / .12, -1., 1.);
  vec3 body = mix(C_NAVY, C_BLUE, smoothstep(-.6, .6, yn) * .6);
  vec3 col = shade(body, N, V, vW, .3, 1.2, C_MIST, 1.) * .6;
  col += C_MIST * pow(f, 2.) * .9;
  col += C_MIST * smoothstep(.03, .0, abs(vO.y - .01)) * .5;
  if(vPart > .5) col = C_MIST * .25 + C_LIME * smoothstep(.0, .5, f) * .4;
  float eye = smoothstep(.022, .016, length(vO.xy - vec2(.33, .025)));
  col = mix(col, C_LIME * .8, eye);
  gl_FragColor = vec4(fogW(col, vW), 1.);
}`;
export class ReefFish {
  constructor({ max = 30 } = {}) {
    this.max = max;
    // corps fuselé + caudale fourchue + dorsale
    const H = (u) => (.035 + .095 * smooth(0, .5, u)) * Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, (u - .62) / .38), 2))) * Math.sqrt(clamp(u / .05));
    const body = grid(36, 16, (s, r, p) => { const a = r * TAU; const h = H(s); p.set(s - .5, Math.sin(a) * h, Math.cos(a) * h * .42); });
    { const idx = body.index.array; for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } body.computeVertexNormals(); }
    const tail = grid(16, 6, (s, r, p) => { const phi = lerp(-.8, .8, s); const fork = 1 - .45 * Math.exp(-phi * phi * 18); p.set(-.48 - r * .26 * fork * Math.cos(phi), r * .3 * fork * Math.sin(phi) * 1.1, 0); });
    const dors = grid(16, 5, (s, r, p) => { const u = lerp(.7, .25, s); p.set(u - .5 - r * .05, H(u) - .01 + r * .08 * Math.sin(Math.PI * Math.min(1, s * 1.1)), 0); });
    const geo = mergeGeometries([setPart(body, 0), setPart(tail, 1), setPart(dors, 1)], false);
    const ig = new THREE.InstancedBufferGeometry();
    ig.index = geo.index; for (const k of ['position', 'normal', 'uv', 'aPart']) ig.setAttribute(k, geo.attributes[k]);
    this.P = new Float32Array(max * 3); this.F = new Float32Array(max * 3).fill(1); this.S = new Float32Array(max); this.Ph = new Float32Array(max); this.Sw = new Float32Array(max);
    const IA = (a, n) => new THREE.InstancedBufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    ig.setAttribute('aP', IA(this.P, 3)); ig.setAttribute('aF', IA(this.F, 3)); ig.setAttribute('aS', IA(this.S, 1)); ig.setAttribute('aPh', IA(this.Ph, 1)); ig.setAttribute('aSw', IA(this.Sw, 1));
    ig.instanceCount = max;
    this.U = { uOff: { value: new THREE.Vector3() } };
    this.mesh = new THREE.Mesh(ig, material({ vs: CHROMIS_VS, fs: CHROMIS_FS, side: THREE.DoubleSide, uniforms: this.U }));
    this.mesh.frustumCulled = false;
    this.fish = Array.from({ length: max }, (_, i) => ({ on: false, p: V3(), v: V3(), age: 0, size: 0, ph: Math.random() * TAU, turn: 0 }));
    this.next = 0;
  }
  // un groupe s'échappe du point p, en fuyant dans la direction away
  burst(p, away, n) {
    for (let k = 0; k < n; k++) {
      const f = this.fish[this.next]; this.next = (this.next + 1) % this.max;
      f.on = true; f.age = 0; f.size = lerp(.3, .46, Math.random());
      f.p.set(p.x + (Math.random() - .5) * .25, p.y + (Math.random() - .5) * .25, p.z + (Math.random() - .5) * .2);
      f.v.set(away.x + (Math.random() - .5) * 1.1, away.y + (Math.random() - .2) * .9, away.z + (Math.random() - .5) * .6).normalize().multiplyScalar(lerp(2.4, 3.6, Math.random()));
      f.turn = (Math.random() - .5) * 1.6;
    }
  }
  update(dt, time) {
    let any = false;
    this.fish.forEach((f, i) => {
      if (!f.on) { this.S[i] = 0; return; }
      any = true;
      f.age += dt;
      // sprint de fuite puis nage de croisière qui s'éloigne en courbe
      const sp = f.v.length(), cruise = .9;
      f.v.multiplyScalar(1 + (cruise / Math.max(sp, .01) - 1) * (1 - Math.exp(-dt * 1.4)));
      const a = f.turn * dt * .6; const c = Math.cos(a), s = Math.sin(a);
      f.v.set(f.v.x * c - f.v.z * s, f.v.y * .995 + Math.sin(time * 2 + f.ph) * .01, f.v.x * s + f.v.z * c);
      f.p.addScaledVector(f.v, dt);
      this.P.set([f.p.x, f.p.y, f.p.z], i * 3);
      this.F.set([f.v.x, f.v.y, f.v.z], i * 3);
      this.S[i] = f.size * smooth(0, .12, f.age) * (1 - smooth(5, 6, f.age));
      this.Ph[i] = f.ph; this.Sw[i] = clamp((f.v.length() - .8) / 2.5);
      if (f.age > 6) f.on = false;
    });
    const a = this.mesh.geometry.attributes;
    a.aP.needsUpdate = a.aF.needsUpdate = a.aS.needsUpdate = a.aSw.needsUpdate = a.aPh.needsUpdate = true;
    this.mesh.visible = any;
  }
}

// ======================================================================
//  HIPPOCAMPE (Hippocampus) enroulé sur une branche de gorgone
// ======================================================================
const HORSE_VS = /* glsl */`
attribute float aPart;
uniform float uFlut, uBreath, uSeed;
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
  // la queue spiralée se déroule et s'enroule doucement
  float tl = smoothstep(.12, -.1, p.y);
  p.x += tl * sin(uTime * .8 + uSeed) * .012 * (.12 - p.y) * 4.;
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz; vN = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const HORSE_FS = /* glsl */`
varying float vPart;
uniform float uHover, uSeed, uLum;
uniform vec3 uC1, uC2, uC3;
void main(){
  // même matière que la méduse : gélatine translucide, lumière émise, transparence additive
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN);
  float f = 1. - abs(dot(N, V));
  float back = gl_FrontFacing ? 1. : .55;
  float wave = .5 + .5 * sin(vUv.x * 36. - uTime * 1.7 + uSeed);
  vec3 col = vec3(0.);
  if(vPart > .5 && vPart < 2.5){
    // nageoires : voile à rayons lumineux qui vibre
    float ray = pow(abs(cos(vUv.x * 3.14159 * (vPart < 1.5 ? 18. : 9.))), 4.);
    float edge = smoothstep(.75, 1., vUv.y);
    col = uC1 * (.06 + ray * .5 + edge * .35) * smoothstep(0., .15, vUv.y);
    col += uC3 * ray * edge * .5;
  } else if(vPart > 2.5){
    // œil : anneau néon et pupille brillante
    float v = vUv.y;
    col = uC3 * smoothstep(.8, .9, v) * smoothstep(.97, .9, v) * 1.4 + vec3(1.) * smoothstep(.96, .99, v) * .8 + uC1 * pow(f, 2.) * .4;
  } else {
    float t = vUv.x, a = vUv.y;
    // voile : bord brillant (fresnel), cœur presque invisible
    col += uC1 * (pow(f, 2.2) * .8 + .01);
    // anneaux osseux et crêtes, comme les canaux de la méduse
    float ring = smoothstep(.12, .0, abs(fract(t * 170.) - .5) - .38);
    float ridge = smoothstep(.06, .0, abs(fract(a * 4.) - .5) - .44);
    col += uC1 * (ring * .06 + ridge * .03) * f;
    // mouchetures : taches lumineuses qui pulsent (gonades de la méduse)
    vec2 c1 = cell2(vec2(t * 150., a * 9.) + uSeed * 7.);
    float spot = smoothstep(.26, .1, c1.x) * step(.42, h21(floor(vec2(t * 150., a * 9.) + uSeed * 7.)));
    col += uC2 * spot * (.55 + .8 * wave);
    // granules scintillants
    vec2 c2 = cell2(vec2(t * 380., a * 22.) + 3.1 + uSeed);
    float gr = smoothstep(.16, .04, c2.x) * step(.55, h21(floor(vec2(t * 380., a * 22.) + 3.1 + uSeed)));
    col += mix(uC1, vec3(1.), .45) * gr * .6 * (.6 + .4 * sin(uTime * 3. + vO.y * 40. + uSeed));
    // pointe de la queue, museau, couronne : accents néon
    col += uC3 * (smoothstep(.08, .0, t) * .9 + smoothstep(.97, 1., t) * .6) ;
  }
  col *= back * uLum * (1. + uHover * 2.2);
  if(any(isnan(col))) col = vec3(0.);
  gl_FragColor = vec4(max(col, 0.), 1.);
}`;

export class Seahorse {
  constructor({ seed = 0, variant = 0, pal: palIn = null, lum = 1 } = {}) {
    const g = new THREE.Group();
    Seahorse.cache ??= {};
    const cached = Seahorse.cache[variant];
    let geo, finGeo;
    if (cached) [geo, finGeo] = cached; else {
    // variante : la seconde est plus élancée (museau long, ventre fin, queue plus enroulée)
    const vb = variant ? .78 : 1, vs = variant ? 1.18 : 1, vt = variant ? 2.7 : 2.25;
    // colonne vertébrale : queue libre enroulée en spirale vers l'avant, puis corps, cou, tête
    const pts = [], rads = [], bel = [];
    const coilN = 26, C = V3(.045 + .095, -.07, .05);
    for (let i = 0; i < coilN; i++) {
      const k = i / (coilN - 1), ph = lerp(vt * Math.PI, 0, k);   // de la pointe (centre) vers l'extérieur
      const r = .095 * (1 - ph / ((vt + .45) * Math.PI));
      pts.push(V3(C.x - r * Math.cos(ph), C.y - r * Math.sin(ph), C.z + .012 * Math.sin(ph * .5)));
      rads.push(lerp(.007, .019, Math.pow(k, .7))); bel.push(0);
    }
    const body = [
      [.045, .09, .055, .021, 0], [.04, .19, .045, .024, 0], [.012, .29, .035, .028, 0], [-.03, .38, .025, .04, .2],
      [-.05, .47, .02, .062, .7], [-.05, .56, .02, .07, .8], [-.06, .645, .02, .055, .4], [-.068, .71, .02, .04, .1],
      [-.05, .775, .02, .046, 0], [-.01, .815, .02, .052, 0], [.045, .815, .02, .04, 0], [.1, .795, .02, .022, 0],
      [.16, .78, .02, .019, 0], [.205, .772, .02, .023, 0], [.214, .771, .02, .006, 0],
    ];
    for (const [x, y, z, r, b] of body) {
      // museau allongé pour la variante
      const sx = x > .04 && y > .76 ? .045 + (x - .045) * vs : x;
      pts.push(V3(sx, y, z)); rads.push(r * (variant && y > .4 && y < .7 ? .9 : 1)); bel.push(b * vb);
    }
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
    const crown = new THREE.ConeGeometry(.018, variant ? .075 : .05, 10, 4); crown.rotateZ(.35); crown.translate(-.035, .86, .02); setPart(crown, 0);
    const dorsal = grid(30, 8, (s, r, p) => {
      const y = lerp(.43, .58, s), bx = -.05 - .062 * (1 + .7 * .0) - .002;
      p.set(bx - r * .06 * Math.sin(Math.PI * Math.min(1, s * 1.05)) ** .5, y + r * .015, .02);
    });
    setPart(dorsal, 1);
    const pect = grid(14, 6, (s, r, p) => {
      p.set(-.045 - r * .03, lerp(.715, .745, s) + r * .01, .02 + .042 + r * .012);
    });
    setPart(pect, 2);
    geo = mergeGeometries([tube, eye, eye2, crown], false);
    finGeo = mergeGeometries([dorsal, pect], false);
    Seahorse.cache[variant] = [geo, finGeo];
    }
    // couleurs de la méduse ; la variante inverse les rôles (corps magenta, taches cyan)
    const pal = palIn ? palIn.map(c => new THREE.Color(c)) : variant
      ? [new THREE.Color('#FF00F6'), new THREE.Color('#86ACFF'), new THREE.Color('#B2FF00')]
      : [new THREE.Color('#86ACFF'), new THREE.Color('#FF00F6'), new THREE.Color('#B2FF00')];
    this.U = { uFlut: { value: variant ? 30 : 24 }, uBreath: { value: 0 }, uHover: { value: 0 }, uSeed: { value: seed }, uLum: { value: lum },
      uC1: { value: pal[0] }, uC2: { value: pal[1] }, uC3: { value: pal[2] } };
    const add = { blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide };
    const opaque = new THREE.Mesh(geo, material({ vs: HORSE_VS, fs: HORSE_FS, uniforms: this.U, ...add }));
    const fins = new THREE.Mesh(finGeo, material({ vs: HORSE_VS, fs: HORSE_FS, uniforms: this.U, ...add }));
    opaque.frustumCulled = fins.frustumCulled = false;
    fins.renderOrder = 2;
    g.add(opaque, fins);
    this.meshes = [opaque, fins]; this.lum = lum;
    this.group = g;
  }
  update(time, { hover = 0 }) {
    this.U.uBreath.value = Math.sin(time * 1.6 + this.U.uSeed.value * 2.);
    this.U.uHover.value = hover;
    this.U.uLum.value = this.lum * (.9 + .1 * Math.sin(time * 1.2 + this.U.uSeed.value * 3.));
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
uniform float uHover, uLum, uAM;
uniform vec3 uC1, uC2, uC3;
void main(){
  // matière des hippocampes et de la méduse : chair sombre légèrement translucide, motifs qui émettent la lumière
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN);
  float f = 1. - abs(dot(N, V));
  float x = vO.x, z = vO.z, ax = abs(x);
  float skin = fbm3(vO * 14.);
  float wave = .5 + .5 * sin(ax * 9. + z * 6. - uTime * 1.6);
  vec3 body, glow = vec3(0.);
  float alpha = .72;
  if(vPart > 2.5){
    // œil
    body = vec3(.01); glow = uC3 * pow(f, 1.5) * 1.2; alpha = 1.;
  } else if(vPart > 1.5){
    // queue : filament lumineux
    body = mix(C_INK, C_NAVY, .5); glow = uC1 * (.35 + .5 * pow(f, 1.5));
  } else if(vPart > .5){
    // nageoires céphaliques : bords néon, pointes lime
    body = mix(C_INK, C_NAVY, .7) * (.8 + .4 * skin);
    glow = uC1 * pow(f, 2.) * .8 + uC3 * smoothstep(.37, .41, z) * .6;
  } else {
    float zl = .34 - .62 * pow(ax, 1.6), zt = -.36 + .3 * ax - .22 * x * x;
    float tt = (z - zt) / max(zl - zt, .001);
    // veines des ailes (canaux, comme l'ombrelle de la méduse)
    float vein = smoothstep(.06, .0, abs(fract(ax * 22. + tt * .6) - .5) - .44) * smoothstep(.15, .5, ax);
    // contour des ailes
    float edge = smoothstep(.82, 1., ax) + smoothstep(.1, .0, tt) * smoothstep(.12, .5, ax) + smoothstep(.92, 1., tt) * smoothstep(.2, .6, ax);
    edge = clamp(edge, 0., 1.);
    // granules scintillants
    vec2 cg = cell2(vO.xz * 90. + 7.);
    float gr = smoothstep(.16, .04, cg.x) * step(.7, h21(floor(vO.xz * 90. + 7.)));
    if(vSideY > 0.){
      // dos : bleu nuit, taches d'épaules en chevron devenues lumineuses
      body = mix(C_INK, C_NAVY, .45) * (.8 + .5 * skin);
      float sh = smoothstep(.02, -.04, abs(ax - .34 + (z - .12) * .9) - .13 + (z - .12) * .25) * smoothstep(-.05, .05, z) * smoothstep(.36, .22, z) * smoothstep(.12, .22, ax);
      sh *= smoothstep(.35, .6, fbm3(vO * 9.)) * .6 + .55;
      glow += uC1 * clamp(sh, 0., 1.) * .45 * (.6 + .4 * wave);
    } else {
      // ventre : nacre bleutée translucide, taches uniques magenta, fentes branchiales cyan
      body = mix(C_NAVY, C_MIST, .25) * (.85 + .3 * skin) * (1. - .45 * smoothstep(.2, .9, ax));
      vec2 sc = cell2(vO.xz * 34. + 2.);
      float sp = smoothstep(.2, .1, sc.x) * step(.55, h21(floor(vO.xz * 34. + 2.))) * smoothstep(.3, .12, ax) * smoothstep(-.32, -.12, z) * smoothstep(.16, .02, z);
      glow += uC2 * sp * (.6 + .9 * wave);
      float gs = smoothstep(.09, .11, ax) * smoothstep(.21, .19, ax) * smoothstep(.0, .02, z) * smoothstep(.24, .2, z);
      float slit = gs * smoothstep(.006, .0, abs(fract(z / .045) - .5) * .045 - .002);
      glow += uC1 * slit * 1.1;
      float mouth = smoothstep(.12, .1, ax) * smoothstep(.003, .0, abs(z - (.318 - ax * ax * .6)) - .004);
      glow += uC3 * mouth * .8;
    }
    glow += uC1 * (vein * .14 + edge * .55) * (.7 + .3 * wave);
    glow += mix(uC1, vec3(1.), .45) * gr * .5 * (.6 + .4 * sin(uTime * 3. + x * 30.));
    alpha = mix(.62, .9, smoothstep(.0, .3, -ax + .35)) * (1. - edge * .35);
  }
  // voile : bord brillant (fresnel)
  glow += uC1 * pow(f, 2.4) * .55;
  body = shade(body, N, V, vW, .5, .6, uC1, .5);
  body = fogW(body, vW);
  float hv = 1. + uHover * 1.8;
  vec3 col = body * alpha + glow * uLum * hv;
  if(any(isnan(col))) col = vec3(0.);
  gl_FragColor = vec4(max(col, 0.) * uAM, alpha * uAM);
}`;

export class Manta {
  constructor({ pal = ['#86ACFF', '#FF00F6', '#B2FF00'], am = 1, lum = 1 } = {}) {
    const g = new THREE.Group();
    let geo = Manta.geo;
    if (!geo) {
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
    geo = Manta.geo = mergeGeometries([top, bot, ...cephs, tail, ...eyes], false);
    }
    this.U = { uFlap: { value: 0 }, uAmpW: { value: .2 }, uHover: { value: 0 }, uLum: { value: lum }, uAM: { value: am },
      uC1: { value: new THREE.Color(pal[0]) }, uC2: { value: new THREE.Color(pal[1]) }, uC3: { value: new THREE.Color(pal[2]) } };
    this.lum = lum;
    // légèrement translucide, toujours dessinée après le texte : elle reste entièrement au premier plan
    const m = new THREE.Mesh(geo, material({ vs: MANTA_VS, fs: MANTA_FS, uniforms: this.U, side: THREE.DoubleSide,
      transparent: true, depthWrite: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
    m.frustumCulled = false; m.renderOrder = 5;
    g.add(m);
    this.mesh = m;
    this.group = g;
    this.phase = 0;
  }
  update(time, { flap = .5, dt = .016, hover = 0 }) {
    this.phase += dt * lerp(.9, 2.2, flap);
    this.U.uFlap.value = this.phase;
    this.U.uAmpW.value = lerp(.12, .26, flap);
    this.U.uHover.value = hover;
    this.U.uLum.value = this.lum * (.9 + .1 * Math.sin(time * 1.1));
  }
}

// ======================================================================
//  MÉDUSE bioluminescente — ombrelle translucide, canaux radiaires,
//  gonades, bras oraux en dentelle et tentacules filamenteux
// ======================================================================
const JELLY_COMMON = /* glsl */`
uniform float uPulse, uPush, uPushR;
uniform vec3 uPtr;
// décalage amorti de chaque filament (ressort calculé côté CPU), en repère local
uniform vec3 uOff[76]; uniform float uNT;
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
uniform float uInner, uHover, uLum, uMono;
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN);
  float f = 1. - abs(dot(N, V));
  vec3 cyan = C_MIST, mag = C_MAG, lime = C_LIME;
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
  col = mix(col, vec3(dot(col, vec3(.3, .5, .2))) * vec3(.12, .32, 1.) * 1.5, uMono);
  if(any(isnan(col))) col = vec3(0.);
  gl_FragColor = vec4(max(col, 0.), 1.);
}`;
const ARM_VS = JELLY_COMMON + /* glsl */`
attribute float aK;
uniform float uR, uLen, uH;
varying float vT, vE;
void main(){
  float t = uv.y, e = uv.x * 2. - 1.;
  vT = t; vE = e; vUv = uv;
  float ang = aK * 1.5708 + .78;
  vec3 dir = vec3(cos(ang), 0., sin(ang));
  vec3 sd = vec3(-dir.z, 0., dir.x);
  // les bras naissent sous la tête (au creux de l'ombrelle) et descendent sans coupure
  float top = uH * .62, L = uLen + top;
  vec3 c = vec3(0., top, 0.) + dir * (.02 + t * .12 * uR) - vec3(0., t * L, 0.);
  c += dir * sin(t * 4. - uTime * .9 + aK) * .12 * t * uR + sd * sin(t * 3. - uTime * .7 + aK * 2.) * .1 * t * uR;
  c.y += pulse() * .04 * t;
  float w = mix(.16, .02, t) * uR * (1. + .25 * sin(t * 50. + aK)) * smoothstep(0., .14, t);
  float pk = smoothstep(.12, .75, t); c += uOff[int(uNT + aK + .5)] * pk * pk * (3. - 2. * pk);
  vec3 frill = dir * sin(t * 70. + e * 3. + aK) * .035 * abs(e) * uR;
  vec3 p = c + sd * e * w + frill;
  vO = p;
  vec4 wp = modelMatrix * vec4(p, 1.);
  vW = wp.xyz; vN = normalize(mat3(modelMatrix) * dir);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const ARM_FS = /* glsl */`
varying float vT, vE;
uniform float uHover, uLum, uMono;
void main(){
  vec3 mag = C_MAG, cyan = C_MIST;
  float edge = pow(abs(vE), 3.);
  float fr = .5 + .5 * sin(vT * 70. + vE * 3.);
  vec3 col = mix(cyan * .25, mag * .9, edge) * (1. - vT * .75);
  col += mag * edge * fr * .5 * (1. - vT);
  // naissance progressive sous la tête : aucune découpe nette
  col *= smoothstep(0., .2, vT);
  col *= uLum * (1. + uHover * .35);
  col = mix(col, vec3(dot(col, vec3(.3, .5, .2))) * vec3(.12, .32, 1.) * 1.5, uMono);
  gl_FragColor = vec4(col * .7, 1.);
}`;
const TENTJ_VS = JELLY_COMMON + /* glsl */`
attribute float aK, aT;
uniform float uR, uH, uLen;
varying float vT, vIn;
void main(){
  float a = aK * 6.28318;
  // ancrage sous le dôme (la tête), visible par transparence, puis descente jusqu'au bord
  float t0 = .2;
  vec3 anc = bellPos(.18 + .5 * fract(aK * 13.7), a + .2 * sin(aK * 91.), uR * .8, uH * .8);
  vec3 rim = bellPos(1., a, uR, uH); rim.xz *= .94;
  float t = max(aT - t0, 0.) / (1. - t0);
  vT = t; vIn = 1. - smoothstep(0., t0, aT);
  vec3 p;
  if(aT < t0){
    float u = aT / t0;
    p = mix(anc, rim, u);
    p.xz *= 1. - .1 * sin(u * 3.14159);
  } else {
    float L = uLen * (.8 + .5 * fract(aK * 37.17));
    p = rim - vec3(0., t * L, 0.);
    p.xz *= 1. - t * .15;
    p.x += sin(t * 5.5 - uTime * 1.1 + aK * 40.) * .16 * t * uR;
    p.z += cos(t * 4.6 - uTime * .9 + aK * 23.) * .16 * t * uR;
    p.y += pulse() * .12 * t * uR;
  }
  float pk = smoothstep(0., .85, t); p += uOff[int(aK * uNT + .5)] * pk * pk * (3. - 2. * pk);
  vO = p;
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz; vN = vec3(0., 1., 0.);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const TENTJ_FS = /* glsl */`
varying float vT, vIn;
uniform float uLum, uMono;
void main(){
  vec3 c = mix(C_MIST, C_MAG, smoothstep(.2, 1., vT));
  float beads = .6 + .4 * sin(vT * 120. - uTime * 3.);
  vec3 col = c * (1. - vT) * .55 * beads * uLum * mix(1., .45, vIn);
  col = mix(col, vec3(dot(col, vec3(.3, .5, .2))) * vec3(.12, .32, 1.) * 1.5, uMono);
  gl_FragColor = vec4(col, 1.);
}`;

export class Jellyfish {
  constructor({ tentacles = 72, lite = false, mono = 0, lum = 1 } = {}) {
    const g = new THREE.Group();
    this.U = { uPulse: { value: 0 }, uR: { value: 1 }, uH: { value: .62 }, uLen: { value: 3.3 }, uHover: { value: 0 }, uLum: { value: lum }, uMono: { value: mono },
      uPtr: { value: new THREE.Vector3(0, 99, 0) }, uPush: { value: 0 }, uPushR: { value: .9 },
      uOff: { value: Array.from({ length: 76 }, () => new THREE.Vector3()) }, uNT: { value: Math.min(tentacles, 72) } };
    this.lum = lum; tentacles = Math.min(tentacles, 72); this.nt = tentacles; this.vel = Array.from({ length: tentacles + 4 }, () => new THREE.Vector3());
    const add = { blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide };
    const bellG = lite ? new THREE.PlaneGeometry(1, 1, 40, 20) : new THREE.PlaneGeometry(1, 1, 96, 48);
    // uv suffisent : la forme est calculée dans le shader
    const outer = new THREE.Mesh(bellG, material({ vs: BELL_VS, fs: BELL_FS, uniforms: { ...this.U, uInner: { value: 0 } }, ...add }));
    const inner = new THREE.Mesh(bellG, material({ vs: BELL_VS, fs: BELL_FS, uniforms: { ...this.U, uInner: { value: 1 } }, ...add }));
    // bras oraux (4 rubans)
    const arms = [];
    for (let k = 0; k < 4; k++) { const a = lite ? new THREE.PlaneGeometry(1, 1, 3, 40) : new THREE.PlaneGeometry(1, 1, 8, 120); const n = a.attributes.position.count; a.setAttribute('aK', new THREE.BufferAttribute(new Float32Array(n).fill(k), 1)); arms.push(a); }
    const armM = new THREE.Mesh(mergeGeometries(arms, false), material({ vs: ARM_VS, fs: ARM_FS, uniforms: { ...this.U, uLen: { value: 1.7 } }, ...add }));
    // tentacules marginaux (lignes fines)
    const segs = lite ? 24 : 56, pos = [], aK = [], aT = [];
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
    this.meshes = [outer, inner, armM, tl];
    this.group = g;
  }
  // ressort amorti par filament : les filaments proches du pointeur s'écartent ensemble,
  // en éventail, puis reviennent lentement. ptr : point du pointeur (monde) ou null.
  pointer(ptr, amt, dt) {
    dt = Math.min(dt, .05);
    const U = this.U, O = U.uOff.value, n = this.nt, g = this.group, Hh = U.uH.value;
    g.updateMatrixWorld();
    const M = g.matrixWorld, sc = g.scale.x;
    if (!this.m3) { this.m3 = new THREE.Matrix3(); this.tmp = new THREE.Vector3(); this.tg = new THREE.Vector3(); this.inv4 = new THREE.Matrix4(); }
    this.inv4.copy(M).invert(); this.m3.setFromMatrix4(this.inv4);
    const R = .75 * sc, A = .7 * sc;
    const kIn = 9, cIn = 2 * Math.sqrt(kIn), kOut = 1.6, cOut = 2.1 * Math.sqrt(kOut);
    let mx = 0;
    for (let i = 0; i < n + 4; i++) {
      const tg = this.tg.set(0, 0, 0);
      if (ptr && amt > .001) {
        let L, rx, rz;
        if (i < n) { const a = i / n * Math.PI * 2; L = U.uLen.value * (.8 + .5 * ((i / n * 37.17) % 1)); rx = Math.cos(a) * .94; rz = Math.sin(a) * .94; }
        else { const a = (i - n) * 1.5708 + .78; L = 1.7; rx = Math.cos(a) * .15; rz = Math.sin(a) * .15; }
        // milieu du filament, en monde
        const w = this.tmp.set(rx, -L * .5, rz).applyMatrix4(M);
        const dx = w.x - ptr.x, dy = ptr.y - w.y, hl = L * .5 * sc;
        const fx = Math.exp(-dx * dx / (R * R * 2.2));
        const fy = 1 - smooth(hl * .9, hl * 1.5, Math.abs(dy));
        const f = amt * fx * fy;
        if (f > 1e-3) {
          const side = dx / (Math.abs(dx) + R * .35), hh = ((i * 0.618) % 1) - .5;
          tg.set(side * f * A, f * A * .12, hh * f * A * .8).applyMatrix3(this.m3);
        }
      }
      const off = O[i], v = this.vel[i];
      const push = tg.lengthSq() > off.lengthSq();
      const K = push ? kIn : kOut, C = push ? cIn : cOut;
      v.x += ((tg.x - off.x) * K - v.x * C) * dt; v.y += ((tg.y - off.y) * K - v.y * C) * dt; v.z += ((tg.z - off.z) * K - v.z * C) * dt;
      off.addScaledVector(v, dt);
      mx = Math.max(mx, off.lengthSq() + v.lengthSq());
    }
    return mx;
  }
  update(time, { hover = 0, lum = 1 }) {
    const ph = (time * .42) % 1;
    const c = ph < .28 ? smooth(0, .28, ph) : 1 - smooth(.28, 1, ph);
    this.U.uPulse.value = c;
    this.U.uHover.value = hover;
    this.U.uLum.value = lum * this.lum;
    this.pulse = c;
  }
}

// ======================================================================
//  BILLET coincé sous un rocher
// ======================================================================
const TICKET_VS = /* glsl */`
uniform float uWave, uPhase, uSway;
void main(){
  vec3 p = position; vUv = uv; vO = p;
  // le billet ondule comme un ruban qui nage ; l'onde court de l'avant vers l'arrière
  float k = 2.4, ph = p.x * k - uPhase;
  float env = .35 + .65 * smoothstep(-1.6, 1.6, p.x);
  p.z += sin(ph) * uWave * env + sin(p.y * 2. + uPhase * .5) * uWave * .15;
  float dz = cos(ph) * uWave * env * k;
  p.z += p.x * p.x * .03 + uSway * p.x * .05;
  vec3 n = normalize(vec3(-dz - p.x * .06, 0., 1.));
  vec4 w = modelMatrix * vec4(p, 1.);
  vW = w.xyz; vN = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const TICKET_FS = /* glsl */`
uniform sampler2D uMap; uniform float uHover, uTkI;
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = nrm(vN); if(!gl_FrontFacing) N = -N;
  // recto : le billet imprimé ; verso (visible quand le billet se tord) : le même papier, sans texte
  // (aucune écriture en miroir ne peut apparaître sur un pli)
  vec4 t = texture2D(uMap, vUv);
  if(t.a < .5) discard;
  vec3 a = gl_FrontFacing ? t.rgb : texture2D(uMap, vUv, 7.).rgb * .8;
  vec3 col = shade(a * .7, N, V, vW, .3, .2, a, 1.2);
  // reflet holographique selon l'angle de vue
  float ang = dot(N, V) * 6. + vUv.x * 4. - vUv.y * 2. + uTime * .2;
  vec3 holo = mix(mix(C_MIST, C_MAG, .5 + .5 * cos(ang)), C_LIME, smoothstep(.7, 1., .5 + .5 * cos(ang * .7 + 2.)));
  col += holo * .2 * pow(1. - abs(dot(N, V)), 1.5);
  // le billet émet sa propre lueur (encre phosphorescente)
  // (plafonnée : le texte ne doit jamais baver hors du billet par halo lumineux)
  col += a * (.26 + uHover * .22) * uTkI;
  gl_FragColor = vec4(min(col, vec3(.95)), 1.);
}`;

function ticketTexture() {
  const W = 1536, H = 576;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const R = 36, stub = 1140, notch = 34;
  // silhouette du billet (coins arrondis, encoches de la ligne prédécoupée), décalée vers l'intérieur de i px
  const shape = (i) => {
    const r = R - i * .5, n = notch + i, as = Math.asin(i / n), dx = Math.sqrt(n * n - i * i);
    g.beginPath();
    g.moveTo(i + r, i); g.lineTo(stub - dx, i); g.arc(stub, 0, n, Math.PI - as, as, true); g.lineTo(W - i - r, i);
    g.quadraticCurveTo(W - i, i, W - i, i + r); g.lineTo(W - i, H - i - r); g.quadraticCurveTo(W - i, H - i, W - i - r, H - i);
    g.lineTo(stub + dx, H - i); g.arc(stub, H, n, -as, as - Math.PI, true); g.lineTo(i + r, H - i);
    g.quadraticCurveTo(i, H - i, i, H - i - r); g.lineTo(i, i + r); g.quadraticCurveTo(i, i, i + r, i); g.closePath();
  };
  shape(0);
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
  shape(16); g.stroke();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
export class Ticket {
  constructor() {
    this.U = { uMap: { value: ticketTexture() }, uHover: { value: 0 }, uTkI: { value: 1 }, uWave: { value: 0 }, uPhase: { value: 0 }, uSway: { value: 0 } };
    const geo = new THREE.PlaneGeometry(3.2, 1.2, 96, 6);
    this.mesh = new THREE.Mesh(geo, material({ vs: TICKET_VS, fs: TICKET_FS, uniforms: this.U, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
    this.group = new THREE.Group(); this.group.add(this.mesh);
    this.lift = 0; this.phase = 0;
  }
  update(time, { hover = 0, wave = 0, speed = 0, dt = .016 }) {
    this.lift = lerp(this.lift, hover, 1 - Math.exp(-dt * 4));
    this.phase += dt * (1.4 + speed * 6);
    this.U.uPhase.value = this.phase;
    this.U.uWave.value = wave;
    this.U.uSway.value = Math.sin(time * .8);
    this.U.uHover.value = this.lift;
    this.U.uTkI.value = .85 + this.lift * .8 + Math.sin(time * 2) * .05;
  }
}

// ======================================================================
//  ÉLÉMENTS SECONDAIRES : vie bioluminescente floue (arrière-plan ou bords)
//  un simple plan par élément, dessiné en 2D dans le shader (très léger)
// ======================================================================
const AMB_VS = /* glsl */`
varying vec2 vQ; varying float vFog;
uniform float uFogD;
void main(){
  vQ = uv * 2. - 1.;
  vec4 w = modelMatrix * vec4(position, 1.);
  vFog = exp(-length(w.xyz - cameraPosition) * uFogD * .55);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const AMB_FS = /* glsl */`
uniform float uTime, uKind, uBlur, uSeed, uAlpha, uGlow;
uniform vec3 uCol1, uCol2;
varying vec2 vQ; varying float vFog;
float hh(float n){ return fract(sin(n * 127.1 + uSeed * 31.7) * 43758.5453); }
vec2 cel(vec2 p){
  vec2 i = floor(p), f = fract(p); float d1 = 8.; vec2 id = vec2(0.);
  for(int y = -1; y <= 1; y++) for(int x = -1; x <= 1; x++){
    vec2 g = vec2(x, y); vec2 c = i + g;
    vec2 o = vec2(fract(sin(dot(c, vec2(127.1, 311.7))) * 43758.5), fract(sin(dot(c, vec2(269.5, 183.3))) * 43758.5));
    o = .5 + .38 * sin(uTime * .3 + 6.2831 * o);
    float d = length(g + o - f); if(d < d1){ d1 = d; id = c; }
  }
  return vec2(d1, fract(sin(dot(id, vec2(41.3, 289.1))) * 43758.5));
}
// trait doux : la largeur grandit avec le flou
float soft(float d, float w){ float b = w * (1. + uBlur * 2.5); return exp(-d * d / (b * b)); }
void main(){
  vec2 q = vQ; float t = uTime;
  vec3 col = vec3(0.);
  float edge = uKind > 3.5 ? smoothstep(1., .45, length(q)) : smoothstep(1., .82, max(abs(q.x), abs(q.y)));
  if(uKind < .5){
    // anémone tubulaire : tentacules lumineux en éventail, cœur rose
    vec2 o = vec2(0., -.78); vec2 d = q - o; float r = length(d); float ang = atan(d.x, d.y);
    for(int k = 0; k < 26; k++){
      float fk = float(k);
      float b = (hh(fk) - .5) * 2.7;
      float L = .75 + .35 * hh(fk + 9.);
      float a = b + sign(b) * .5 * r * r + sin(t * .7 + fk) * .06 * r;
      float dd = abs(ang - a) * r;
      float along = smoothstep(L, L * .7, r) * smoothstep(.02, .12, r);
      col += mix(uCol1, uCol2, smoothstep(.0, .5, r) ) * soft(dd, .006) * along * (.35 + .65 * (1. - r / L));
      col += uCol1 * soft(length(q - o - vec2(sin(a), cos(a)) * L * .92), .012) * .5;
    }
    col *= .55;
    col += mix(uCol2, vec3(1.), .5) * exp(-r * r / (.02 + uBlur * .03)) * 1.2;
  } else if(uKind < 1.5){
    // petite méduse à longs filaments (essaim)
    vec2 c = vec2(sin(t * .4 + uSeed) * .04, .5);
    vec2 d = (q - c) / vec2(.32, .26);
    float dome = length(vec2(d.x, max(d.y, 0.)));
    float cutb = smoothstep(-.3, .05, d.y);
    float bell = soft(dome - 1., .03) * cutb + smoothstep(1., .3, dome) * cutb * .25;
    col += uCol1 * bell;
    for(int k = 0; k < 9; k++){
      float fk = float(k);
      float x0 = c.x + (fk / 8. - .5) * .5;
      float y = q.y;
      float xc = x0 + sin(y * 3. + t * 1.1 + fk) * .04 * (c.y - y) + (c.y - y) * (fk / 8. - .5) * .15;
      float on = step(y, c.y - .02) * smoothstep(-1., -.2, y);
      col += uCol2 * soft(q.x - xc, .0035) * on * .45;
    }
  } else if(uKind < 2.5){
    // méduse lune vue de biais : disque, canaux radiaires, quatre anneaux
    vec2 d = q / vec2(.85, .5); d = vec2(d.x * cos(.3) - d.y * sin(.3), d.x * sin(.3) + d.y * cos(.3));
    float r = length(d); float a = atan(d.y, d.x);
    float pulse = 1. + .05 * sin(t * 1.4 + uSeed);
    r /= pulse;
    float rim = soft(r - 1., .04) * .8;
    float body = smoothstep(1., .2, r) * .22;
    float canals = soft(abs(fract(a * 64. / 6.2831) - .5) * r, .01) * smoothstep(1., .5, r) * smoothstep(.15, .4, r) * .5;
    vec2 g = vec2(cos(a), sin(a)); float ga = fract(a * 4. / 6.2831) - .5;
    float gon = soft(length(vec2(ga * 1.4, r - .35)) - .16, .03) * .45;
    col += uCol1 * (rim + body + canals) + uCol2 * gon;
  } else if(uKind < 3.5){
    // méduse tachetée : dôme lumineux semé de points
    vec2 c = vec2(0., .2);
    vec2 d = (q - c) / vec2(.7, .6);
    float r = length(d);
    float cut = smoothstep(-.45, -.15, d.y);
    float dome = smoothstep(1. + uBlur * .2, .85 - uBlur * .2, r) * cut;
    vec2 cc = cel(d * 9.);
    float spots = smoothstep(.22 + uBlur * .1, .05, cc.x) * step(.35, cc.y);
    col += uCol1 * dome * (.28 + .3 * (1. - r)) + mix(uCol2, vec3(1.), .1) * spots * dome * .38;
    col += uCol1 * soft(r - 1., .03) * cut * .6;
    // bras oraux sous l'ombrelle
    float arms = smoothstep(.4, .0, abs(q.x + sin(q.y * 6. + t) * .05)) * smoothstep(-.9, -.35, q.y) * step(q.y, c.y - .15);
    col += uCol2 * arms * .45 * (.6 + .4 * cel(q * 14.).y);
  } else {
    // nuage de plancton : gouttes translucides cyan, violettes, vertes
    vec2 p = q * 9. + vec2(t * .05, -t * .03);
    vec2 cc = cel(p);
    float dens = smoothstep(.0, .8, 1. - length(q * vec2(.9, 1.1) + vec2(.2, -.1)) + .3 * sin(q.x * 3. + q.y * 2.));
    float sz = .12 + .16 * fract(cc.y * 7.);
    float on = step(1. - dens, cc.y);
    float blob = smoothstep(sz + .05 + uBlur * .12, sz * .3, cc.x) * on;
    float core = smoothstep(sz, 0., cc.x) * on;
    vec3 tint = cc.y < .45 ? uCol1 : (cc.y < .75 ? mix(uCol1, uCol2, .55) : mix(uCol1, vec3(.445, 1., 0.), .6));
    col += tint * (blob * .35 + core * .25);
  }
  col *= edge * uAlpha * vFog * (.6 + .4 * uGlow);
  gl_FragColor = vec4(max(col, 0.), 1.);
}`;
export class Ambient {
  constructor({ kind = 0, col1 = '#86ACFF', col2 = '#FF00F6', blur = .5, alpha = 1, seed = 0, aspect = 1 } = {}) {
    this.U = { uTime: LU.uTime, uGlow: LU.uGlow, uFogD: LU.uFogD, uKind: { value: kind }, uBlur: { value: blur }, uSeed: { value: seed }, uAlpha: { value: alpha },
      uCol1: { value: new THREE.Color(col1) }, uCol2: { value: new THREE.Color(col2) } };
    const geo = new THREE.PlaneGeometry(aspect, 1);
    this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: this.U, vertexShader: AMB_VS, fragmentShader: AMB_FS,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.mesh.frustumCulled = false;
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
    this.U = { uTime: LU.uTime, uRise: { value: 0 }, uPR: { value: 1 }, uTanF: { value: .466 }, uAsp: { value: 1.6 }, uCol: { value: new THREE.Color('#86ACFF') }, uBright: { value: 1 }, uGlow: LU.uGlow, uFogCol: LU.uFogCol };
    const m = new THREE.ShaderMaterial({
      uniforms: this.U, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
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
          vB = (.45 + rnd * .55) * exp(-d * .04) * (1. + vBok * .5);
          vR = rnd;
          float sz = .8 + pow(fract(sin(rnd * 77.7) * 4375.85), 2.6) * 6.;
          gl_PointSize = uPR * (sz * 16. / d + vBok * 22. * rnd);
          gl_PointSize = max(gl_PointSize, 1.);
        }`,
      fragmentShader: /* glsl */`
        uniform float uBright; varying float vB, vR, vBok;
        float h1(float n){ return fract(sin(n * 91.345) * 43758.5453); }
        void main(){
          // particules organiques : formes irrégulières, orientées et étirées au hasard
          vec2 d = gl_PointCoord - .5;
          float an = h1(vR * 7.1) * 6.2832; d = mat2(cos(an), -sin(an), sin(an), cos(an)) * d;
          d.y /= .38 + h1(vR * 3.3) * .62;
          float th = atan(d.y, d.x);
          float rr = .26 * (1. + .3 * sin(3. * th + vR * 40.) * h1(vR * 5.7) + .16 * sin(5. * th + vR * 17.) + .1 * sin(2. * th + vR * 9.));
          float soft = mix(.04, .16, h1(vR * 2.9)) + vBok * .14;
          float a = smoothstep(rr, rr - soft, length(d));
          // trois bleus seulement : #010310, #081675, #0021FF
          float c = h1(vR * 13.7);
          vec3 col = c < .28 ? vec3(.0003, .001, .0052) : c < .62 ? vec3(.0024, .008, .178) : vec3(0., .0152, 1.);
          a *= clamp(vB * mix(.2, 1., h1(vR * 21.1)) * uBright, 0., 1.) * mix(1., .4, vBok);
          gl_FragColor = vec4(col * a, a);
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
uniform sampler2D uMap; uniform float uOpacity, uWater; uniform vec3 uTint, uFogCol;
varying vec2 vUv2;
void main(){
  // texte rigide (aucune déformation), immergé : absorbé par l'eau et éclairé par le haut
  float a = texture2D(uMap, vUv2).a;
  vec3 col = uTint * (.84 + .16 * vUv2.y);
  col = mix(col, uFogCol * 1.6 + vec3(.02, .04, .1), uWater);
  gl_FragColor = vec4(col * a * uOpacity, a * uOpacity);
}`;
export class TextPlane {
  // lines : [[texte, poids, taille px]], align 'left' | 'right'
  constructor({ lines, align = 'left', lh = 1.04, maxW }) {
    this.lines = lines; this.align = align; this.lh = lh; this.maxW = maxW;
    this.cv = document.createElement('canvas');
    this.tex = new THREE.CanvasTexture(this.cv);
    this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 8;
    this.tex.generateMipmaps = true; this.tex.minFilter = THREE.LinearMipmapLinearFilter;
    this.U = { uMap: { value: this.tex }, uOpacity: { value: 1 }, uWater: { value: .2 }, uFogCol: LU.uFogCol, uTint: { value: new THREE.Color(1, 1, 1) } };
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      uniforms: this.U, vertexShader: TEXT_VS, fragmentShader: TEXT_FS, transparent: true, depthWrite: false, depthTest: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
    // dessiné par-dessus les animaux : un titre n'est jamais masqué par la raie ou l'anémone
    this.mesh.renderOrder = 8;
    this.mesh.frustumCulled = false;
  }
  // dessine pour une échelle (px CSS) et un ratio de pixels donnés ; renvoie la taille CSS
  draw(scale, dpr, wrapPx) {
    const K = dpr * 1.5, k = scale * K;
    const g = this.cv.getContext('2d');
    // découpe en lignes selon la largeur disponible
    // l'approche est réglée avant chaque mesure : une valeur restée d'un tracé précédent (autre échelle)
    // fausserait la largeur et couperait le début ou la fin du titre
    const ls = (w, px) => `${(w >= 700 ? -0.03 : -0.01) * px * k}px`;
    const out = [];
    for (const [txt, w, px] of this.lines) {
      g.font = `${w} ${px * k}px Inter, sans-serif`; g.letterSpacing = ls(w, px);
      const words = txt.split(' '); let cur = '';
      for (const wd of words) {
        const test = cur ? cur + ' ' + wd : wd;
        if (wrapPx && g.measureText(test).width > wrapPx * K && cur) { out.push([cur, w, px]); cur = wd; } else cur = test;
      }
      out.push([cur, w, px]);
    }
    let Wd = 0, Hd = 0;
    for (const [t, w, px] of out) { g.font = `${w} ${px * k}px Inter, sans-serif`; g.letterSpacing = ls(w, px); Wd = Math.max(Wd, g.measureText(t).width); Hd += px * k * this.lh; }
    const pad = 8 * k;
    this.cv.width = Math.ceil(Wd + pad * 2); this.cv.height = Math.ceil(Hd + pad * 2);
    g.clearRect(0, 0, this.cv.width, this.cv.height);
    g.fillStyle = '#fff'; g.textBaseline = 'alphabetic';
    let y = pad;
    for (const [t, w, px] of out) {
      g.font = `${w} ${px * k}px Inter, sans-serif`;
      g.letterSpacing = ls(w, px);
      y += px * k * this.lh;
      const x = this.align === 'right' ? this.cv.width - pad : pad;
      g.textAlign = this.align;
      g.fillText(t, x, y - px * k * (this.lh - 1) - px * k * .2);
    }
    this.tex.needsUpdate = true;
    this.cssW = this.cv.width / K; this.cssH = this.cv.height / K; this.pad = pad / K;
    return { w: this.cssW, h: this.cssH };
  }
}
