import * as THREE from 'three';
const TAU = Math.PI * 2;
const TURN_SIGN = 1;
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { worldVert, worldFrag, wmOverlayVert, wmOverlayFrag } from './shaders.js?v=41';
import { LU, Ambient, Clownfish, Anemone, Bubbles, ReefFish, Seahorse, Manta, Jellyfish, Ticket, Snow, TextPlane, smooth, clamp, lerp } from './species.js?v=41';

const C = (h) => new THREE.Color(h);
// palette imposée et dégradés entre ses couleurs
const INK = C('#010310'), NAVY = C('#081675'), BLUE = C('#0021FF'), MIST = C('#86ACFF');
const mixC = (a, b, t) => a.clone().lerp(b, t);
const P = {
  abyss: INK.clone(), night: mixC(INK, NAVY, .45), navy: NAVY.clone(), deep: mixC(NAVY, BLUE, .12), marine: mixC(NAVY, BLUE, .6),
  electric: BLUE.clone(), blue: mixC(BLUE, MIST, .08), azure: mixC(BLUE, MIST, .35), sky: mixC(BLUE, MIST, .55), glow: MIST.clone(), white: C('#ffffff'),
};
// Couleur de l'eau selon la profondeur (reprise de la première version)
const WATER = [
  [0, P.sky.clone().multiplyScalar(1.3), P.blue.clone().multiplyScalar(.7), P.deep.clone().multiplyScalar(.5)],
  [25, P.azure.clone().multiplyScalar(.9), P.electric.clone().multiplyScalar(.45), P.deep.clone().multiplyScalar(.35)],
  [90, P.blue.clone().multiplyScalar(.55), P.marine.clone().multiplyScalar(.36), P.navy.clone().multiplyScalar(.4)],
  [250, P.marine.clone().multiplyScalar(.22), P.deep.clone().multiplyScalar(.16), P.night.clone().multiplyScalar(.6)],
  [600, P.deep.clone().multiplyScalar(.07), P.navy.clone().multiplyScalar(.05), P.night.clone().multiplyScalar(.2)],
  [1000, P.navy.clone().multiplyScalar(.012), P.night.clone().multiplyScalar(.05), P.abyss.clone().multiplyScalar(.1)],
  [4200, P.abyss.clone().multiplyScalar(0), P.abyss.clone().multiplyScalar(0), P.abyss.clone().multiplyScalar(0)],
];
function waterAt(d, out) {
  let i = 0; while (i < WATER.length - 2 && d > WATER[i + 1][0]) i++;
  const a = WATER[i], b = WATER[i + 1];
  const t = clamp((Math.log(1 + d) - Math.log(1 + a[0])) / (Math.log(1 + b[0]) - Math.log(1 + a[0])));
  for (let k = 0; k < 3; k++) out[k].copy(a[k + 1]).lerp(b[k + 1], t);
  return out;
}

// éléments secondaires bioluminescents par écran : sur les bords (gros, flous, rapides)
// ou en arrière-plan (petits, flous, lents). kind : 0 anémone tubulaire, 1 méduse filamenteuse,
// 2 méduse lune, 3 méduse tachetée, 4 nuage de plancton
const AMB = {
  clown: [
    { kind: 0, nx: -.9, ny: -.62, z: -3.2, size: 2.6, sp: 1.4, blur: .9, a: .8, seed: 1 },
    { kind: 4, nx: -.45, ny: .62, z: -17, size: 12, sp: .8, blur: .8, a: .22, seed: 2, asp: 1.5 },
  ],
  horse: [
    { kind: 4, nx: .6, ny: .55, z: -18, size: 12, sp: .8, blur: .8, a: .18, seed: 3, asp: 1.5 },
  ],
  manta: [
    { kind: 4, nx: .55, ny: .45, z: -19, size: 16, sp: .75, blur: .8, a: .3, seed: 7, asp: 1.5 },
  ],
  jelly: [
    { kind: 3, nx: 1.0, ny: -.98, z: -3.2, size: 2.4, sp: 1.45, blur: .9, a: .36, seed: 12, c2: '#86ACFF' },
  ],
  ticket: [
    { kind: 0, nx: .62, ny: -.75, z: -12, size: 3, sp: .95, blur: .6, a: .6, seed: 13 },
    { kind: 0, nx: 1.0, ny: -.72, z: -15, size: 2.6, sp: .9, blur: .7, a: .5, seed: 14 },
    { kind: 4, nx: -.98, ny: -.98, z: -3.4, size: 3.4, sp: 1.45, blur: 1., a: .35, seed: 15, asp: 1.4 },
  ],
};

// Étalonnage « cinéma » (en lumière linéaire, avant le tone mapping) :
// distorsion d'objectif, aberration chromatique, traînées anamorphiques et reflets internes sur les hautes lumières,
// courbe de contraste, virage des ombres et des hautes lumières, vignettage ovale, grain de pellicule à 24 i/s.
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null }, uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) },
    uVig: { value: .35 }, uGrain: { value: .035 }, uCA: { value: .0012 }, uWarp: { value: 0 }, uDistort: { value: .04 },
    uStreak: { value: 0 }, uFlare: { value: 0 }, uExpo: { value: 1 }, uContrast: { value: 1.1 },
    uShadow: { value: new THREE.Color('#081675') }, uHigh: { value: new THREE.Color(1, 1, 1) }, uSat: { value: 1 }, uPx: { value: 1 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 uRes;
    uniform float uTime, uVig, uGrain, uCA, uWarp, uDistort, uStreak, uFlare, uExpo, uContrast, uSat, uPx;
    uniform vec3 uShadow, uHigh; varying vec2 vUv;
    float h(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    float luma(vec3 c){ return dot(c, vec3(.2126, .7152, .0722)); }
    // ne retient que les sources très lumineuses (soleil, bioluminescence)
    vec3 hot(vec2 uv, float lo, float hi){ vec3 c = texture2D(tDiffuse, clamp(uv, .001, .999)).rgb; return c * smoothstep(lo, hi, luma(c)); }
    void main(){
      vec2 uv = vUv;
      // eau devant l'objectif (faible profondeur)
      uv += uWarp * vec2(sin(uv.y * 18. + uTime * 1.3), cos(uv.x * 14. + uTime * 1.1)) * .0018;
      // distorsion en barillet légère
      vec2 cu = uv - .5;
      uv = .5 + cu * (1. - uDistort * dot(cu, cu)) / (1. - uDistort * .25);
      vec2 c = uv - .5; float asp = uRes.x / uRes.y;
      float r2 = dot(c * vec2(asp, 1.), c * vec2(asp, 1.)) / (asp * asp * .25 + .25);
      // aucune séparation des couches RVB : l'image reste nette sur tous les éléments
      vec3 col = texture2D(tDiffuse, uv).rgb;
      // traînées anamorphiques horizontales
      if(uStreak > 0.){
        vec3 s = vec3(0.);
        for(int i = 1; i <= 4; i++){ float o = float(i * i) * .0075; s += (hot(uv + vec2(o, 0.), 4., 12.) + hot(uv - vec2(o, 0.), 4., 12.)) / float(i + 1); }
        col += s * uStreak * vec3(.5, .66, 1.);
      }
      // reflets internes de l'objectif (fantômes symétriques par rapport au centre)
      if(uFlare > 0.){
        vec2 g = .5 - uv; vec3 f = vec3(0.);
        for(int i = 1; i <= 3; i++){
          vec2 gu = uv + g * (float(i) * .58 + .1);
          float w = pow(max(1. - length(.5 - gu) / .72, 0.), 5.);
          f += hot(gu, 3., 9.) * w * (i == 2 ? vec3(1., .45, .95) : vec3(.55, .7, 1.));
        }
        vec2 hv = normalize(g + 1e-5) * .38;
        f += hot(uv + hv, 3., 9.) * pow(max(1. - length(.5 - (uv + hv)) / .72, 0.), 3.) * vec3(.6, .75, 1.) * .5;
        col += f * uFlare * .3;
      }
      // exposition, courbe de contraste autour du gris moyen
      col *= uExpo;
      col = .18 * pow(max(col, 0.) / .18, vec3(uContrast));
      float l = luma(col);
      col = mix(vec3(l), col, uSat);
      // virage : ombres vers le bleu nuit, hautes lumières légèrement adoucies
      col += uShadow * .022 * (1. - smoothstep(0., .08, l));
      col = mix(col, col * uHigh, smoothstep(.35, 2., l) * .35);
      // vignettage ovale (l'image se resserre vers les bords, comme un objectif ouvert)
      float v = smoothstep(.3, 1.25, r2);
      col *= 1. - uVig * v;
      col = mix(col, vec3(luma(col)), v * uVig * .35);
      // grain argentique : 24 i/s, grain plus visible dans les tons moyens
      float fr = floor(uTime * 24.);
      vec2 gp = floor(gl_FragCoord.xy);
      float g = (h(gp + fr * 17.13) + h(gp * 1.37 + fr * 5.71) - 1.);
      col += g * uGrain * (.08 + sqrt(max(l, 0.)) * .9);
      gl_FragColor = vec4(max(col, 0.), 1.);
    }`,
};

// Titre flottant de l'écran 1 : composé en Inter (aucune image extérieure)
function titleCanvas() {
  // Bloc de titre justifié sur deux lignes de même largeur, lettres serrées et étirées en hauteur :
  // le bas de « OCÉAN » plonge sous la ligne d'eau, comme dans la première version.
  const W = 1600, sy = 1.24;
  const g0 = document.createElement('canvas').getContext('2d');
  let px = 300; g0.font = `700 ${px}px Inter, sans-serif`;
  const wide = (w) => [...w].reduce((a, ch) => a + g0.measureText(ch).width, 0);
  px = Math.floor(px * W * 1.02 / wide('PLANÈTE'));
  g0.font = `700 ${px}px Inter, sans-serif`;
  const asc = g0.measureText('È').actualBoundingBoxAscent || px * .93;
  const cap = g0.measureText('P').actualBoundingBoxAscent || px * .73;
  const b1 = asc * sy + 6, b2 = b1 + (cap + px * .2) * sy, H = Math.ceil(b2 + 4);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.font = `700 ${px}px Inter, sans-serif`;
  // chaque ligne est mise à la largeur du bloc : lettres serrées, élargies au besoin, graisse renforcée
  g.lineJoin = 'round'; g.strokeStyle = '#fff'; g.lineWidth = px * .045;
  const line = (word, y) => {
    const track = -px * .015;
    const ws = [...word].map(ch => g.measureText(ch).width);
    const nat = ws.reduce((a, b) => a + b, 0) + track * (ws.length - 1);
    const sx = (W - px * .05) / nat;
    let x = px * .025 / sx;
    g.save(); g.translate(0, y); g.scale(sx, sy);
    [...word].forEach((ch, k) => { g.fillText(ch, x, 0); g.strokeText(ch, x, 0); x += ws[k] + track; });
    g.restore();
  };
  line('PLANÈTE', b1); line('OCÉAN', b2);
  cv.water = (cap * sy * .24) / H;   // part immergée
  return cv;
}

// Écrans : un animal, un texte, la même mécanique (entrée → lévitation → sortie)
// A–B : phase de lévitation (part de la progression de l'écran) ; le billet s'offre une pause plus longue
export const SCREENS = [
  { key: 'clown', depth: 6, align: 'left', lines: [['Vivez l’océan', 700, 80], ['de l’intérieur', 700, 80]] },
  { key: 'horse', depth: 22, align: 'right', lines: [['Émerveillement', 700, 80], ['et découverte', 700, 80]] },
  { key: 'manta', depth: 70, align: 'left', lines: [['Les géants des mers,', 700, 80], ['grandeur nature', 700, 80]] },
  { key: 'jelly', depth: 280, align: 'right', lines: [['Des effets', 700, 80], ['scénographiques', 700, 80]] },
  { key: 'ticket', depth: 820, align: 'left', A: .26, B: .84, lines: [['Un voyage', 700, 80], ['spectaculaire à 360°', 700, 80]] },
];

export class World {
  constructor({ canvas, mobile }) {
    this.mobile = mobile;
    // Niveaux de qualité : on démarre prudemment, puis on monte si la machine suit
    this.levels = [
      { dpr: .5, bgA: .4, bgU: .3, bloom: false },
      { dpr: .75, bgA: .5, bgU: .32, bloom: true },
      { dpr: 1, bgA: .6, bgU: .36, bloom: true },
      { dpr: 1.25, bgA: .75, bgU: .4, bloom: true },
      { dpr: 1.5, bgA: .9, bgU: .45, bloom: true },
      { dpr: 1.75, bgA: 1, bgU: .45, bloom: true },
    ];
    this.maxLevel = mobile ? 3 : 5;
    this.level = mobile ? 2 : 3;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    r.toneMapping = THREE.NeutralToneMapping;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.setClearColor(0x010310, 1);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.05, 200);
    this.scene = new THREE.Scene();

    // ---------- Fond : océan, ciel, rayons ----------
    const tc = titleCanvas();
    const wmTex = new THREE.CanvasTexture(tc);
    wmTex.colorSpace = THREE.SRGBColorSpace; wmTex.anisotropy = 8;
    wmTex.minFilter = THREE.LinearMipmapLinearFilter;
    this.wmAspect = tc.width / tc.height;
    this.waterCols = [new THREE.Color(), new THREE.Color(), new THREE.Color()];
    this.WU = {
      uRes: { value: new THREE.Vector2() }, uTime: { value: 0 }, uCamH: { value: 1.6 }, uPitch: { value: 0 },
      uTanF: { value: Math.tan(THREE.MathUtils.degToRad(25)) }, uAspect: { value: 1 },
      uDepth: { value: 0 }, uSurf: { value: 1 }, uRays: { value: 1 }, uLight: { value: 1 }, uUnder: { value: 0 },
      uColTop: { value: this.waterCols[0] }, uColMid: { value: this.waterCols[1] }, uColBot: { value: this.waterCols[2] },
      uSkyZen: { value: P.electric.clone().multiplyScalar(.62) }, uSkyMid: { value: P.blue.clone().lerp(P.azure, .5).multiplyScalar(.95) },
      uSkyHor: { value: P.glow.clone().lerp(P.white, .12) }, uSunCol: { value: mixC(MIST, C('#ffffff'), .85) },
      uSunDir: { value: new THREE.Vector3(0.52, 0.36, -0.78).normalize() },
      uSunDirU: { value: new THREE.Vector3(0.22, 1.0, -0.42).normalize() },
      uWM: { value: wmTex }, uWMAmt: { value: 1 }, uWMDirect: { value: 0 }, uWMDist: { value: 16 }, uWMWater: { value: tc.water },
      uWMSize: { value: new THREE.Vector2(8, 8 / this.wmAspect) }, uWMOff: { value: new THREE.Vector3() },
      uTorchO: { value: new THREE.Vector3() }, uTorchD: { value: new THREE.Vector3(0, 0, -1) },
      uTorch: { value: 0 }, uTorchCos: { value: Math.cos(0.3) }, uTorchCol: { value: C('#c9d6fc') },
      uFinal: { value: 0 },
    };
    this.bgMat = new THREE.ShaderMaterial({ uniforms: this.WU, vertexShader: worldVert, fragmentShader: worldFrag, depthWrite: false, depthTest: false });
    this.bgScene = new THREE.Scene();
    this.bgCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.bgScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.bgMat));
    this.bgRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
    this.bgScale = 1;
    this.scene.background = this.bgRT.texture;
    // titre de la surface : pleine résolution, indépendant de la résolution réduite de la mer
    this.wmOv = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: this.WU, vertexShader: wmOverlayVert, fragmentShader: wmOverlayFrag, transparent: true, depthWrite: false, depthTest: false }));
    this.wmOv.frustumCulled = false; this.wmOv.renderOrder = -100; this.scene.add(this.wmOv);

    // ---------- Espèces ----------
    this.clown = new Clownfish();
    this.anemone = new Anemone({ count: mobile ? 900 : 1400 });
    this.bubbles = new Bubbles({ max: mobile ? 200 : 360 });
    this.reef = new ReefFish({ max: 30 }); this.fxOff = new THREE.Vector3(); this.clownSeen = false;
    this.mag = { x: 0, y: 0, vx: 0, vy: 0, t: 0, cd: 0, gx: 0, gy: 0 };
    this.trail = new Bubbles({ max: mobile ? 80 : 240 }); this.trailAcc = 0; this.trailPrev = null;
    this.ray = new THREE.Raycaster(); this.ndc = new THREE.Vector2(); this.ptrPrev = null; this.ptrSpeed = 0; this.mouseAmt = 0; this.bubAcc = 0; this.fishCD = 0;
    this.horse = new Seahorse({ seed: 0 }); this.horse2 = new Seahorse({ seed: 1.7, variant: 1 }); this.h2hover = 0;
    this.manta = new Manta();
    this.jelly = new Jellyfish({ tentacles: mobile ? 48 : 72 });
    this.ticket = new Ticket();
    // figurants bleus, petits et fondus dans le décor (arrière-plan, brouillard)
    const BLUES = ['#86ACFF', '#0021FF', '#081675'];
    // trois petits hippocampes d'arrière-plan : tailles, netteté (distance, luminosité), orientations et trajets différents
    this.extraH = [
      { x0: .12, x1: .42, z: -9, sc: 1.35, lum: .7, d: .6, dur: 17, yaw: .9, tilt: .22, ph: 0 },
      { x0: .9, x1: .58, z: -16, sc: .75, lum: .32, d: 4.2, dur: 22, yaw: -1.3, tilt: -.18, ph: 2.1 },
      { x0: -.02, x1: .26, z: -12.5, sc: 1.0, lum: .45, d: 9, dur: 19, yaw: 2.5, tilt: .08, ph: 4.3 },
    ].map((e, k) => ({ ...e, o: new Seahorse({ seed: 3 + k * 1.7, variant: k % 2, pal: ['#86ACFF', '#0021FF', '#86ACFF'], lum: e.lum }) }));
    this.extraM = [0, 1, 2].map((k) => ({ o: new Manta({ pal: BLUES, am: .55, lum: .45 }),
      ny: [.62, -.35, .2][k], z: [-14, -18, -11][k], sc: [1.2, .9, .65][k], dir: [-1, 1, -1][k], d: [.6, 3.4, 6.2][k], dur: [12, 15, 10][k] }));
    this.extraJ = [0, 1, 2, 3].map((k) => ({ o: new Jellyfish({ tentacles: 18, lite: true, mono: 1, lum: .38 }),
      nx: [.15, .55, .85, .4][k], ny: [.55, -.45, .25, .05][k], z: [-11, -15, -13, -18][k], sc: [.32, .26, .22, .2][k], ph: k * 1.9 }));
    for (const e of [...this.extraH, ...this.extraJ]) for (const m of e.o.meshes) m.renderOrder = -3;
    for (const e of this.extraM) e.o.mesh.renderOrder = -3;
    this.hs = [{ spin: 0, lift: 0 }, { spin: 0, lift: 0 }];
    this.jPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0); this.jPt = new THREE.Vector3(); this.jPush = 0;
    this.snow = new Snow({ count: mobile ? 900 : 1800 });
    this.scene.add(this.snow.points, this.bubbles.points, this.trail.points, this.reef.mesh);

    // groupes par écran : [texte, animal, décor]
    const mk = () => { const g = new THREE.Group(); this.scene.add(g); return g; };
    this.screens = SCREENS.map((d) => ({ ...d, text: new TextPlane({ lines: d.lines, align: d.align, lh: d.lines[0][1] === 300 ? 1.25 : 1.04 }), root: mk(), animal: new THREE.Group(), deco: new THREE.Group(), hover: 0 }));
    // sur écran étroit, chaque texte est recomposé comme un seul paragraphe
    for (const s of this.screens) s.text.linesWide = s.lines, s.text.linesNarrow = [[s.lines.map(l => l[0]).join(' '), s.lines[0][1], s.lines[0][2]]];
    for (const s of this.screens) { s.root.add(s.text.mesh, s.animal, s.deco); }
    for (const s of this.screens) {
      s.amb = (AMB[s.key] || []).map((d) => {
        const a = new Ambient({ kind: d.kind, col1: d.c1 || '#86ACFF', col2: d.c2 || '#FF00F6', blur: d.blur, alpha: d.a, seed: d.seed, aspect: d.asp || 1 });
        a.mesh.renderOrder = d.z < -8 ? -2 : 7;
        s.root.add(a.mesh);
        return { ...d, mesh: a.mesh };
      });
    }
    const [sc, sh, sm, sj, st] = this.screens;
    // poisson-clown dans son anémone
    this.clownPivot = new THREE.Group(); this.clownPivot.add(this.clown.group); sc.animal.add(this.clownPivot);
    sc.deco.add(this.anemone.group);
    // hippocampe sur sa branche
    sh.animal.add(this.horse.group, this.horse2.group);
    for (const e of this.extraH) sh.deco.add(e.o.group);
    for (const e of this.extraM) sm.deco.add(e.o.group);
    for (const e of this.extraJ) sj.deco.add(e.o.group);
    // raie manta : cap → inclinaison → roulis
    this.mantaHead = new THREE.Group(); this.mantaTilt = new THREE.Group(); this.mantaRoll = new THREE.Group();
    this.mantaHead.add(this.mantaTilt); this.mantaTilt.add(this.mantaRoll); this.mantaRoll.add(this.manta.group);
    sm.animal.add(this.mantaHead);
    sj.animal.add(this.jelly.group);
    st.animal.add(this.ticket.group);

    // ---------- Post-production ----------
    this.composer = new EffectComposer(r);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.6, 0.9);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());
    this.v = new THREE.Vector3();
    this.resize();
  }

  // compilation des shaders en amont, sans bloquer la page quand le navigateur le permet
  async precompile(onStep) {
    const r = this.renderer;
    await (r.compileAsync ? r.compileAsync(this.bgScene, this.bgCam) : r.compile(this.bgScene, this.bgCam)); onStep?.(0);
    // tout est rendu visible le temps de la compilation (écrans et figurants) : aucun shader compilé en pleine plongée
    const hidden = []; this.scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
    try { await (r.compileAsync ? r.compileAsync(this.scene, this.camera) : r.compile(this.scene, this.camera)); }
    finally { for (const o of hidden) o.visible = false; }
    onStep?.(1);
  }
  // changement de qualité : appliqué au début de l'image suivante, juste avant le rendu
  // (sinon le canvas vidé par le redimensionnement s'affiche en noir)
  setLevel(l) {
    l = Math.max(0, Math.min(this.maxLevel, l));
    if (l === this.level) return false;
    this.level = l; this.pendingLevel = true; return true;
  }
  resize(full = true) {
    const w = window.innerWidth, h = window.innerHeight;
    this.w = w; this.h = h;
    const L = this.levels[this.level];
    // pas plus de ~3 millions de pixels rendus, quel que soit l'écran
    const dpr = Math.max(.4, Math.min(L.dpr, window.devicePixelRatio || 1, Math.sqrt(3.2e6 / (w * h))));
    this.bloom.enabled = L.bloom;
    this.renderer.setPixelRatio(dpr); this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(dpr); this.composer.setSize(w, h);
    this.bloom.resolution.set(w / 2, h / 2);
    this.grade.uniforms.uRes.value.set(w, h); this.grade.uniforms.uPx.value = dpr;
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.WU.uAspect.value = w / h;
    this.tanF = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    this.WU.uTanF.value = this.tanF;
    const visW = 2 * this.WU.uWMDist.value * this.tanF * (w / h);
    const W = Math.min(7.6, visW * (w < 700 ? 0.86 : 0.57));
    this.WU.uWMSize.value.set(W, W / this.wmAspect);
    this.setBgScale(this.bgScale, true);
    this.snow.U.uPR.value = dpr * (h / 900);
    this.bubbles.U.uScale.value = dpr * h / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    this.snow.U.uTanF.value = this.tanF; this.snow.U.uAsp.value = w / h;
    // textes : redessinés seulement quand la fenêtre change, à la résolution de l'écran
    if (!full) return;
    const tdpr = Math.min(window.devicePixelRatio || 1, 2);
    this.portrait = w / h < .9;
    const scale = w < 560 ? .5 : w < 900 ? .66 : w < 1280 ? .84 : 1;
    for (const s of this.screens) {
      s.text.lines = this.portrait ? s.text.linesNarrow : s.text.linesWide;
      const wrap = s.wrap ? Math.min(s.wrap * scale, w * .84) : w * .9;
      s.text.draw(scale, tdpr, wrap);
    }
  }
  setBgScale(s, force) {
    if (!force && s === this.bgScale) return;
    this.bgScale = s;
    const dpr = this.renderer.getPixelRatio();
    this.bgRT.setSize(Math.max(2, Math.round(this.w * dpr * s)), Math.max(2, Math.round(this.h * dpr * s)));
    this.WU.uRes.value.set(this.bgRT.width, this.bgRT.height);
  }

  wordmarkScreen() {
    const U = this.WU, H = U.uWMSize.value.y;
    const proj = (y) => {
      const v = new THREE.Vector3(0, y - U.uCamH.value, -U.uWMDist.value);
      const cp = Math.cos(-U.uPitch.value), sp = Math.sin(-U.uPitch.value);
      const yy = v.y * cp - v.z * sp, zz = v.y * sp + v.z * cp;
      return (0.5 - (yy / -zz) / U.uTanF.value * 0.5) * this.h;
    };
    const base = U.uWMOff.value.y - U.uWMWater.value * H;
    return { top: proj(base + H), water: proj(U.uWMOff.value.y), bottom: proj(base) };
  }

  // coordonnées normalisées d'écran (horizon à pitch nul) → monde
  wx(nx, z) { return nx * -z * this.tanF * this.camera.aspect; }
  wy(ny, z) { return ny * -z * this.tanF; }
  pxW(z) { return 2 * -z * this.tanF / this.h; }   // taille d'un pixel CSS à la distance z

  // place le texte : bord gauche/droit à nx, centre vertical à ny
  placeText(s, nx, ny, z, dy) {
    const k = this.pxW(z), m = s.text.mesh;
    const W = s.text.cssW * k, H = s.text.cssH * k;
    m.scale.set(W, H, 1);
    const x = this.wx(nx, z) + (s.align === 'left' ? W / 2 : -W / 2);
    m.position.set(x, this.wy(ny + dy, z), z);
    return { W, H, x0: x - W / 2, x1: x + W / 2, y: m.position.y };
  }

  project(obj, out = this.v) {
    obj.getWorldPosition(out); out.project(this.camera);
    return { x: (out.x * .5 + .5) * this.w, y: (-out.y * .5 + .5) * this.h, z: out.z };
  }

  update(st) {
    const { depth, time, dt } = st;
    const U = this.WU;
    if (this.pendingLevel) { this.pendingLevel = false; this.resize(false); }
    U.uTime.value = time; LU.uTime.value = time;
    U.uDepth.value = depth; U.uCamH.value = st.camH; U.uPitch.value = st.pitch;
    const under = st.camH < -0.35;
    U.uUnder.value = under ? 1 : 0;
    // le raymarching de la mer est limité à ~1 million de pixels
    const Lq = this.levels[this.level], px = this.w * this.h * this.renderer.getPixelRatio() ** 2;
    const above = st.camH > -0.6;
    this.setBgScale(Math.min(above ? Lq.bgA : Lq.bgU, Math.sqrt((above ? 1.1e6 : .45e6) / px)));
    waterAt(depth, this.waterCols);
    U.uSurf.value = 1 - smooth(8, 70, depth);
    U.uRays.value = (1 - smooth(25, 420, depth)) * (0.65 + 0.35 * smooth(0, 15, depth));
    U.uWMAmt.value = 1 - smooth(-0.2, -1.4, st.camH);
    this.wmOv.visible = U.uWMAmt.value > 0 && !under;
    U.uWMOff.value.set(Math.sin(time * 0.31) * 0.05, Math.sin(time * 0.72) * 0.045 + Math.sin(time * 1.13 + 1) * 0.02, Math.sin(time * 0.55) * 0.012);

    // ---------- Lumière de l'eau (de plus en plus sombre) ----------
    const [top, mid, bot] = this.waterCols;
    const key = 1.7 * Math.exp(-depth / 40) + .04 * Math.exp(-depth / 400);
    LU.uKeyCol.value.copy(top).lerp(P.white, .55).multiplyScalar(key);
    LU.uAmbTop.value.copy(top).multiplyScalar(.75).addScalar(.004);
    LU.uAmbBot.value.copy(bot).multiplyScalar(.6).addScalar(.002);
    LU.uFogCol.value.copy(mid).lerp(bot, .35);
    LU.uFogD.value = lerp(.02, .045, smooth(10, 400, depth));
    LU.uCaust.value = 1 - smooth(4, 40, depth);
    LU.uGlow.value = .3 + .7 * smooth(20, 260, depth);
    LU.uFill.value = .5 * Math.exp(-depth / 260) + .1;
    LU.uRimCol.value.set('#86ACFF').multiplyScalar(.5 + .6 * smooth(20, 260, depth));

    // ---------- Caméra (parallaxe au pointeur) ----------
    const cam = this.camera;
    const inWater = smooth(.6, 1.2, st.s);
    cam.position.set(st.px * .16 * inWater, -st.py * .1 * inWater, 0);
    cam.rotation.set(st.pitch, 0, 0);
    cam.updateMatrixWorld();
    this.snow.U.uRise.value = st.s * 2.2;
    this.snow.points.visible = st.camH < 0;
    this.snow.U.uBright.value = .6 + .6 * smooth(30, 300, depth);

    // vitesse du pointeur (px/s)
    if (st.pointer.active) {
      if (this.ptrPrev) { const v = Math.hypot(st.pointer.x - this.ptrPrev.x, st.pointer.y - this.ptrPrev.y) / Math.max(dt, .001); this.ptrSpeed = lerp(this.ptrSpeed, v, 1 - Math.exp(-dt * 12)); }
      this.ptrPrev = { x: st.pointer.x, y: st.pointer.y };
    } else { this.ptrPrev = null; this.ptrSpeed = 0; }
    this.bubbles.U.uTint.value.copy(this.waterCols[0]).lerp(P.white, .55);
    this.bubbles.update(dt, time);
    // sillage de bulles derrière le pointeur (sous l'eau uniquement)
    const wet = st.camH < -0.35;
    if (wet && st.pointer.active && !this.portrait) {
      const q = this.trailPrev, P0 = st.pointer;
      if (q) {
        this.trailAcc += Math.hypot(P0.x - q.x, P0.y - q.y) / 26;
        const n = Math.min(Math.floor(this.trailAcc), 6); this.trailAcc -= Math.floor(this.trailAcc);
        // le son des bulles ne suit que les gerbes nées d'un geste rapide
        if (n && this.ptrSpeed > 900) window.__oceanSound?.bubbles(n, P0.x / this.w * 2 - 1, this.ptrSpeed);
        for (let k = 1; k <= n; k++) {
          const f = k / n, x = lerp(q.x, P0.x, f), y = lerp(q.y, P0.y, f);
          this.ndc.set(x / this.w * 2 - 1, -(y / this.h) * 2 + 1);
          this.ray.setFromCamera(this.ndc, this.camera);
          this.trail.emit(this.ray.ray.at(2.6 + Math.random() * 1.4, this.v), 1, .04, .55);
        }
      }
      this.trailPrev = { x: P0.x, y: P0.y };
    } else this.trailPrev = null;
    this.trail.U.uTint.value.copy(this.waterCols[0]).lerp(P.white, .6);
    this.trail.update(dt, time);
    if (!wet) this.trail.points.visible = false;
    this.reef.update(dt, time);
    this.clownSeen = false;

    // ---------- Écrans ----------
    // part de « pause » de l'écran courant : 1 quand un titre est posé, 0 en transition
    let hold = 0;
    for (let i = 0; i < this.screens.length; i++) {
      const sc = this.screens[i], p = st.screens[i], A = sc.A ?? .34, B = sc.B ?? .66;
      hold = Math.max(hold, smooth(A - .08, A, p) * (1 - smooth(B, B + .08, p)));
    }
    this.holdAmt = hold;
    for (let i = 0; i < this.screens.length; i++) this.layoutScreen(this.screens[i], st.screens[i], st, i);
    this.cull();
    this.bubbles.U.uOff.value.copy(this.fxOff); this.reef.U.uOff.value.copy(this.fxOff);
    // hors de l'écran de l'algue ou hors de l'eau : ni poissons ni bulles
    const fxOn = this.clownSeen && st.camH < -0.35;
    this.bubbles.points.visible = fxOn; this.reef.mesh.visible = this.reef.mesh.visible && fxOn;

    // ---------- Post ----------
    this.bloom.strength = under ? lerp(.45, .9, smooth(20, 300, depth)) : .22;
    this.bloom.threshold = under ? 1.0 : 1.05;
    this.bloom.radius = .6;
    const G = this.grade.uniforms, rich = this.level >= 2;
    const deep = smooth(20, 600, depth);
    G.uTime.value = time;
    G.uVig.value = under ? lerp(.34, .58, smooth(0, 900, depth)) : .26;
    // l'eau devant l'objectif ne trouble l'image que pendant les transitions : un titre posé reste immobile et net
    G.uWarp.value = under ? (1 - smooth(4, 40, depth)) * .7 * (1 - this.holdAmt) : 0;
    G.uDistort.value = under ? 0 : .02;           // très légère : une forte distorsion rééchantillonne et floute l'image
    G.uStreak.value = rich && !under ? .1 : 0;   // traînées : seulement l'éclat du soleil en surface (jamais sur les textes)
    G.uFlare.value = rich && !under ? 1 : 0;
    G.uExpo.value = under ? lerp(.9, 1.05, deep) : .95;
    G.uContrast.value = under ? lerp(1.14, 1.22, deep) : 1.12;
    G.uSat.value = under ? lerp(.9, 1, deep) : .94;
    G.uGrain.value = lerp(.005, .009, deep) * (this.level >= 2 ? 1 : .5);
    G.uHigh.value.setRGB(.96, .97, 1);
  }

  // n'envoie au GPU que ce qui est réellement dans le champ (sphères englobantes approximatives)
  cull() {
    if (!this.cullList) {
      this.frustum = new THREE.Frustum(); this.pm = new THREE.Matrix4(); this.cs = new THREE.Sphere();
      this.cullList = [[this.anemone.group, new THREE.Vector3(0, .32, 0), 1.25], [this.horse.group, new THREE.Vector3(.05, .4, 0), .62], [this.horse2.group, new THREE.Vector3(.05, .4, 0), .62]];
    }
    this.camera.updateMatrixWorld();
    this.pm.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.pm);
    for (const [o, c, r] of this.cullList) {
      o.visible = true;
      o.updateMatrixWorld();
      this.cs.center.copy(c).applyMatrix4(o.matrixWorld);
      this.cs.radius = r * o.matrixWorld.getMaxScaleOnAxis();
      o.visible = this.frustum.intersectsSphere(this.cs);
    }
  }

  layoutScreen(s, p, st, i) {
    // l'écran reste actif un peu après sa sortie : les grands éléments (l'algue) sont encore dans le champ
    const vis = p > -0.02 && p < 1.22;
    s.root.visible = vis;
    if (!vis) { s.hover = 0; return; }
    const { time, dt } = st;
    // g : -1 (sous l'écran) → 0 (lévitation) → +1 (au-dessus)
    const A = s.A ?? .34, B = s.B ?? .66;
    const g = p < A ? -Math.pow(1 - p / A, 2) : p > B ? Math.pow((p - B) / (1 - B), 2) : 0;
    // dérive continue pendant la lévitation : le défilement produit toujours un mouvement
    const drift = (p - .5) * (s.key === 'ticket' ? .06 : .16);
    const ent = p < A ? Math.pow(1 - p / A, 2) : 0;       // 1 → 0 pendant l'entrée
    const ext = p > B ? Math.pow((p - B) / (1 - B), 2) : 0; // 0 → 1 pendant la sortie
    const T = 1.75;           // course verticale (en hauteurs d'écran normalisées)
    const port = this.portrait;
    const zT = -8;
    // le texte : couche la plus lointaine, vitesse de référence
    const tny = port ? .4 : .22;
    const tnx = s.align === 'left' ? (port ? -.86 : -.8) : (port ? .86 : .8);
    // le titre ne dérive pas pendant la pause : il reste parfaitement fixe tant que l'écran l'est
    const tr = this.placeText(s, tnx, tny, zT, g * T);
    // rectangle du titre à l'écran (px CSS) : l'interface HTML s'y accroche
    const m = s.text.mesh, hw = m.scale.x / 2, hh = m.scale.y / 2;
    const a1 = this.v.set(m.position.x - hw, m.position.y + hh, m.position.z).project(this.camera);
    const l = (a1.x * .5 + .5) * this.w, t = (-a1.y * .5 + .5) * this.h;
    const a2 = this.v.set(m.position.x + hw, m.position.y - hh, m.position.z).project(this.camera);
    const pd = s.text.pad || 0;
    s.rect = { l: l + pd, t: t + pd, r: (a2.x * .5 + .5) * this.w - pd, b: (-a2.y * .5 + .5) * this.h - pd, p, A, B };
    s.text.U.uOpacity.value = 1;
    s.text.U.uTint.value.setScalar(.98);   // sous le seuil du halo lumineux : contours nets
    s.text.U.uWater.value = .22;
    // hover : proximité du pointeur avec l'animal
    const hv = st.pointer.active ? this.hoverOf(s, st.pointer) : 0;
    s.hover = lerp(s.hover, hv, 1 - Math.exp(-dt * 4));
    const H = s.hover;
    const bob = Math.sin(time * .9 + i) * .012;
    for (const d of s.amb) {
      const nx = this.portrait ? d.nx * .92 : d.nx;
      d.mesh.position.set(this.wx(nx, d.z), this.wy(d.ny + (g + drift) * T * d.sp, d.z) + Math.sin(time * .3 + d.seed) * .05 * -d.z * .05, d.z);
      d.mesh.scale.setScalar(d.size * (d.z < -8 ? 1 : (this.portrait ? .75 : 1)));
    }
    const look = { x: st.px, y: st.py };
    const seen = p > -.05 && p < 1.2;
    if (seen && s.t0 == null) s.t0 = time; else if (!seen) s.t0 = null;
    const el = s.t0 == null ? -1 : time - s.t0;

    if (s.key === 'clown') {
      const z = -4.3, zD = -7;
      // anémone géante : déborde à droite, occupe toute la hauteur et la moitié de la largeur
      const S = port ? 3.4 : 6.4;
      const ax = port ? 1.1 : 1.12, ay = port ? -1.25 : -1.06;
      this.anemone.group.position.set(this.wx(ax, zD), this.wy(ay + (g + drift) * T * 1.12, zD), zD);
      // poissons et bulles suivent le décor de l'algue au défilement (jamais dans le ciel)
      this.fxOff.set(0, this.wy((g + drift) * T * 1.12, zD), 0);
      this.clownSeen = true;
      this.anemone.group.rotation.set(.16, -.3, .14);
      this.anemone.group.scale.set(S, S, S * .42);
      // poisson : arrive à la nage par la droite, plane au bord de l'anémone, puis file vers le haut à gauche
      const fx = (port ? .05 : .16) + ent * .9 - ext * .5, fy = (port ? -.25 : -.06) + (g + drift) * T * 1.22 + ext * .25 + bob * 3;
      // survol du poisson : il s'écarte un peu du pointeur (haut, bas, côtés) et se tourne vers nous
      const F = this.fishFx || (this.fishFx = { x: 0, y: 0, turn: 0 });
      const bx = this.wx(fx, z), by = this.wy(fy, z);
      let tx = 0, ty = 0, tt = 0;
      if (st.pointer.active) {
        const sp = this.v.set(bx, by, z).project(this.camera);
        const sx = (sp.x * .5 + .5) * this.w, sy = (-sp.y * .5 + .5) * this.h, R = Math.min(this.w, this.h) * .22;
        const ddx = (st.pointer.x - sx) / R, ddy = (st.pointer.y - sy) / R, dd = Math.hypot(ddx, ddy);
        if (dd < 1.4) {
          const k = 1 - smooth(.6, 1.4, dd);
          tx = -ddx / Math.max(dd, .3) * .32 * k; ty = ddy / Math.max(dd, .3) * .24 * k; tt = k;
        }
      }
      const kf = 1 - Math.exp(-dt * 1.8);
      F.x = lerp(F.x, tx, kf); F.y = lerp(F.y, ty, kf); F.turn = lerp(F.turn, tt, kf);
      this.clownPivot.position.set(bx + F.x, by + F.y, z);
      this.clownPivot.scale.setScalar(port ? .85 : 1.25);
      this.clownPivot.rotation.set(-.04 + look.y * .08 - F.y * .3, Math.PI - .3 + look.x * .3 + ext * .3 + F.turn * TURN_SIGN * .75, -ext * .35 + Math.sin(time * .6) * .03 + F.y * .25);
      this.clown.update(time, { swim: Math.max(ent, ext) + H * .2, turn: Math.sin(time * .4) * .15 + look.x * .2, hover: H });
      const fl = this.clownPivot.getWorldPosition(new THREE.Vector3());
      this.anemone.update(time, { sway: Math.sin(time * .3) * .6, fishLocal: this.anemone.group.worldToLocal(fl) });
      this.anemoneInteract(st, dt);
    } else if (s.key === 'horse') {
      // deux hippocampes en suspension : un grand au premier plan, un moyen plus loin
      const yy = (g + drift) * T * 1.2;
      const z = -4.6, hx = port ? -.3 : -.36, hy = port ? -.34 : -.06, sc = port ? 2.0 : 3.1;
      const f1 = Math.sin(time * .55) * .05 + Math.sin(time * .23) * .03;
      // dérive lente en boucle (Lissajous) dans la moitié gauche de l'écran
      const L1x = port ? 0 : Math.sin(time * .12) * .14 + Math.sin(time * .05 + 1.3) * .05, L1y = Math.sin(time * .19 + .7) * .09;
      const L2x = port ? 0 : Math.sin(time * .1 + 2.2) * .13 + Math.sin(time * .043) * .05, L2y = Math.sin(time * .16 + 2.9) * .11;
      // survol prolongé : l'hippocampe pivote sur lui-même et s'élève un peu
      const spinUpd = (h, hov) => {
        if (hov > .55) h.spin += dt * 2.6 * hov;
        else { const tgt = Math.ceil(h.spin / TAU - .02) * TAU; h.spin += (tgt - h.spin) * (1 - Math.exp(-dt * 2.2)); }
        h.lift = lerp(h.lift, hov > .55 ? 1 : 0, 1 - Math.exp(-dt * 2.5));
      };
      spinUpd(this.hs[0], H);
      this.horse.group.position.set(this.wx(hx + L1x, z), this.wy(hy + yy + L1y, z) - .45 * sc + f1 + this.hs[0].lift * .22, z);
      this.horse.group.scale.setScalar(sc);
      this.horse.group.rotation.set(.05 + look.y * .05, -.25 + look.x * .25 + ent * .6 - ext * .4 + this.hs[0].spin + Math.cos(time * .12) * .35, .12 + Math.sin(time * .4) * .04 - ent * .3 + ext * .25);
      this.horse.update(time, { hover: H });
      const z2 = -6.2, hx2 = port ? .3 : -.76, hy2 = port ? -.6 : -.3, sc2 = sc * .72;
      const yy2 = (g + drift) * T * 1.08;
      const f2 = Math.sin(time * .47 + 2.1) * .06 + Math.sin(time * .19 + 1.) * .03;
      spinUpd(this.hs[1], this.h2hover);
      this.horse2.group.position.set(this.wx(hx2 + L2x, z2), this.wy(hy2 + yy2 + L2y, z2) - .45 * sc2 + f2 + this.hs[1].lift * .18, z2);
      this.horse2.group.scale.setScalar(sc2);
      this.horse2.group.rotation.set(.04 + look.y * .04, -.55 + look.x * .2 + ent * .5 - ext * .3 + this.hs[1].spin + Math.cos(time * .1 + 2.2) * .35, .08 + Math.sin(time * .33 + 1.) * .05 - ent * .25 + ext * .2);
      const r2 = this.horseHit(this.horse2), R2 = Math.min(this.w, this.h) * .17;
      const d2 = st.pointer.active ? Math.hypot(st.pointer.x - r2.x, st.pointer.y - r2.y) : 1e9;
      this.h2hover = lerp(this.h2hover, d2 < R2 ? 1 - smooth(R2 * .6, R2, d2) : 0, 1 - Math.exp(-dt * 4));
      this.horse2.update(time, { hover: this.h2hover });
      // petits hippocampes d'arrière-plan : montée lente et sinueuse, une seule fois par passage
      for (const e of this.extraH) {
        const u = el < 0 ? -1 : (el - e.d) / e.dur, G = e.o.group;
        G.visible = u > 0 && u < 1;
        if (!G.visible) continue;
        const ue = u * u * (3 - 2 * u) * .5 + u * .5;
        const nx = lerp(e.x0, e.x1, ue) + Math.sin(time * .23 + e.ph) * .05 + Math.sin(time * .61 + e.ph * 2) * .015;
        const ny = lerp(-1.3, 1.25, ue) + Math.sin(time * .4 + e.ph) * .04 + (g + drift) * T * .9;
        G.position.set(this.wx(port ? nx * .8 : nx, e.z), this.wy(ny, e.z) - .45 * e.sc, e.z);
        G.scale.setScalar(e.sc * (port ? .7 : 1));
        G.rotation.set(.08 + Math.sin(time * .37 + e.ph) * .08, e.yaw + Math.sin(time * .17 + e.ph) * .45, e.tilt + Math.sin(time * .53 + e.ph) * .07);
        e.o.update(time + e.d, { hover: 0 });
      }
    } else if (s.key === 'manta') {
      const z = -6.4;
      const mx = port ? .1 : .44, my = port ? -.12 : .14;
      const yy = (g + drift) * T * 1.28;
      // glisse en diagonale : entre par le bas à droite, sort en haut à gauche
      this.mantaHead.position.set(this.wx(mx + ent * .55 - ext * .6, z), this.wy(my + yy + ext * .4, z) + bob * 6, z);
      this.mantaHead.rotation.set(0, 0, .5 + look.x * .1);
      this.mantaTilt.rotation.set(-.82 + look.y * .1, 0, 0);
      this.mantaRoll.rotation.set(0, Math.sin(time * .35) * .04, Math.sin(time * .45) * .1 - .38);
      this.manta.group.scale.setScalar(port ? 2.8 : 4.3);
      this.manta.update(time, { flap: .35 + Math.max(ent, ext) * .5 + H * .3, dt, hover: H });
      // trois petites raies bleues traversent l'écran dans sa longueur, une seule fois
      for (const e of this.extraM) {
        const u = el < 0 ? -1 : (el - e.d) / e.dur, G = e.o.group;
        G.visible = u > 0 && u < 1;
        if (!G.visible) continue;
        const nx = e.dir * lerp(-1.4, 1.4, u);
        const ny = e.ny + Math.sin(u * 3.1 + e.d) * .08 + (g + drift) * T * .9;
        G.position.set(this.wx(nx, e.z), this.wy(ny, e.z), e.z);
        G.scale.setScalar(e.sc * (port ? .6 : 1));
        // cap dans le sens de la marche, vue de dessous, léger roulis
        G.rotation.order = 'ZXY';
        G.rotation.set(-1.2 + Math.sin(time * .5 + e.d) * .06, Math.sin(time * .7 + e.d) * .12, -e.dir * Math.PI / 2 + .1 * e.dir);
        e.o.update(time + e.d, { flap: .45, dt, hover: 0 });
      }
    } else if (s.key === 'jelly') {
      const z = -5.2;
      const jx = port ? -.05 : -.46, jy = port ? -.05 : .3;
      const yy = (g + drift) * T * 1.25;
      // la méduse se propulse par à-coups : elle monte un peu à chaque contraction
      const pulseLift = (this.jelly.pulse || 0) * .03;
      this.jelly.group.position.set(this.wx(jx, z), this.wy(jy + yy + pulseLift, z) + bob * 3, z);
      this.jelly.group.rotation.set(.34 + look.y * .1, time * .05, -.12 + look.x * .1 + Math.sin(time * .5) * .04);
      this.jelly.group.scale.setScalar(port ? .75 : 1.0);
      this.jelly.update(time, { hover: H, lum: 1 });
      // les filaments s'écartent sous le pointeur, comme les tentacules de l'anémone
      const JU = this.jelly.U, jz = this.jelly.group.position.z, sJ = this.jelly.group.scale.x;
      let near = 0, ptrW = null;
      if (st.pointer.active) {
        this.ndc.set(st.pointer.x / this.w * 2 - 1, -(st.pointer.y / this.h) * 2 + 1);
        this.ray.setFromCamera(this.ndc, this.camera);
        this.jPlane.constant = -jz;
        if (this.ray.ray.intersectPlane(this.jPlane, this.jPt)) {
          const jp = this.jelly.group.position, dx = this.jPt.x - jp.x, dy = this.jPt.y - jp.y;
          near = Math.abs(dx) < 1.5 * sJ && dy < .4 * sJ && dy > -4.4 * sJ ? 1 : 0;
          if (near) { JU.uPtr.value.lerp(this.jPt, JU.uPush.value < .05 ? 1 : 1 - Math.exp(-dt * 6)); ptrW = JU.uPtr.value; }
        }
      }
      this.jPush = lerp(this.jPush, near, 1 - Math.exp(-dt * (near ? 5 : 1.6)));
      JU.uPush.value = 0;
      this.jelly.pointer(ptrW, this.jPush, dt);
      // petites méduses bleues qui se promènent en arrière-plan
      for (const e of this.extraJ) {
        const tt = time * .06 + e.ph, G = e.o.group;
        const nx = e.nx + Math.sin(tt * 1.3) * .22 + Math.sin(tt * 2.9 + 1.) * .06;
        const ny = e.ny + Math.sin(tt * .9 + 2.) * .18 + (g + drift) * T * .85;
        const vx = Math.cos(tt * 1.3) * 1.3 * .22, vy = Math.cos(tt * .9 + 2.) * .9 * .18;
        G.position.set(this.wx(port ? e.nx * .7 + (nx - e.nx) : nx, e.z), this.wy(ny, e.z) + (e.o.pulse || 0) * .05, e.z);
        G.scale.setScalar(e.sc * (port ? .7 : 1) * 3);
        G.rotation.set(.25, time * .04 + e.ph, clamp(-Math.atan2(vx, Math.abs(vy) + .05) * .5, -.5, .5));
        e.o.update(time * (.9 + e.ph * .05) + e.ph * 3., { hover: 0, lum: 1 });
      }
    } else if (s.key === 'ticket') {
      // le billet arrive par la droite en ondulant, se fige derrière le titre puis se balance
      const z = -9.6;
      const kx = port ? .1 : .38, ky = port ? -.66 : -.24;
      const enter = p < A ? Math.pow(1 - p / A, 1.6) : 0;
      const xx = kx + enter * 1.9;
      const yy = (p > B ? g : 0) * T * 1.05 + drift * T;
      const sc = port ? .78 : 1.85;
      const bx = this.wx(xx, z), by = this.wy(ky + yy, z) + Math.sin(time * .7) * .06;
      // aimant : au survol, le billet s'accroche au pointeur quelques instants puis revient (ressort)
      const M = this.mag;
      M.cd -= dt;
      const ptr = st.pointer;
      const canGrab = ptr.active && p > A - .04 && p < B && !this.portrait;
      if (M.t > 0) {
        M.t -= dt;
        if (!canGrab) M.t = 0;
        if (M.t <= 0) M.cd = 1.4;
      } else if (canGrab && hv > .45 && M.cd <= 0) {
        M.t = 1.7;
        M.gx = this.wx(ptr.x / this.w * 2 - 1, z) - bx - M.x; M.gy = this.wy(1 - ptr.y / this.h * 2, z) - by - M.y;
      }
      let tx = 0, ty = 0;
      if (M.t > 0) {
        // le point saisi suit le pointeur, en se recentrant doucement
        tx = this.wx(ptr.x / this.w * 2 - 1, z) - bx - M.gx * .5;
        ty = this.wy(1 - ptr.y / this.h * 2, z) - by - M.gy * .5;
        const lim = 3.4, L = Math.hypot(tx, ty); if (L > lim) { tx *= lim / L; ty *= lim / L; }
      }
      const kk = M.t > 0 ? 34 : 14, cc = M.t > 0 ? 8.5 : 3.2;   // retour élastique, légèrement rebondissant
      for (let n = 0, h = dt / 4; n < 4; n++) {
        M.vx += ((tx - M.x) * kk - M.vx * cc) * h; M.vy += ((ty - M.y) * kk - M.vy * cc) * h;
        M.x += M.vx * h; M.y += M.vy * h;
      }
      if (p < -.02 || p > 1.1) { M.x = M.y = M.vx = M.vy = 0; M.t = 0; }
      const mv = Math.hypot(M.vx, M.vy);
      this.ticket.group.position.set(bx + M.x, by + M.y, z);
      this.ticket.group.rotation.set(-.12 + look.y * .05 + Math.sin(time * .5) * .03 + M.vy * .04, -.28 + look.x * .1 + enter * .4 - M.vx * .05, .07 + Math.sin(time * .8) * .045 - enter * .1 - M.vx * .025);
      this.ticket.group.scale.setScalar(sc);
      const spd = Math.abs((enter - (this.tkEnterPrev ?? enter)) / Math.max(dt, 1e-3)); this.tkEnterPrev = enter;
      this.ticket.update(time, { hover: Math.max(H > .5 ? 1 : H * 1.4, M.t > 0 ? 1 : 0), wave: .14 + enter * .5 + Math.min(spd, 2) * .16 + Math.min(mv, 6) * .05, speed: Math.min(spd, 2) + Math.min(mv, 6) * .15, dt });
  }
  }

  // Main dans le buisson : les tentacules s'écartent, des bulles s'échappent,
  // et un passage rapide fait fuir un petit banc de poissons.
  anemoneInteract(st, dt) {
    const ptr = st.pointer;
    let hit = null;
    if (ptr.active) {
      this.ndc.set(ptr.x / this.w * 2 - 1, -(ptr.y / this.h) * 2 + 1);
      this.ray.setFromCamera(this.ndc, this.camera);
      hit = this.anemone.pointer(this.ray.ray, this.mouseAmt, dt);
    } else this.anemone.pointer(null, this.mouseAmt, dt);
    // les tentacules s'écartent sans brusquerie et reviennent lentement
    this.mouseAmt = lerp(this.mouseAmt, hit ? 1 : 0, 1 - Math.exp(-dt * (hit ? 3.5 : .9)));
    this.anHit = !!hit;
    const sp = this.ptrSpeed;
    if (hit) {
      // bulles : un filet au repos, une gerbe quand on remue
      this.bubAcc += dt * (1.2 + Math.min(sp, 3000) * .03);
      const n = Math.floor(this.bubAcc); this.bubAcc -= n;
      const hl = hit.clone().sub(this.fxOff);
      if (n) this.bubbles.emit(hl, Math.min(n, 30), .25 + Math.min(sp, 2000) / 4000);
      if (n && sp > 900) window.__oceanSound?.bubbles(Math.min(n, 6), ptr.x / this.w * 2 - 1, sp);
      this.fishCD -= dt;
      if (sp > 1100 && this.fishCD <= 0) {
        const away = hit.clone().sub(this.anemone.group.getWorldPosition(new THREE.Vector3())).setY(0).normalize();
        away.x = Math.min(away.x, -.3); away.y = .35; away.z = Math.max(away.z, .25);
        this.reef.burst(hl, away.normalize(), 3 + Math.floor(Math.random() * 4));
        this.bubbles.emit(hl, 18, .4);
        window.__oceanSound?.bubbles(8, ptr.x / this.w * 2 - 1, sp);
        this.fishCD = .45;
      }
    }
  }

  // centre du corps de l'hippocampe à l'écran (milieu du tronc, pas l'origine de la queue)
  horseHit(hs) {
    const v = this.v.set(-.02, .5, .02);
    hs.group.updateMatrixWorld(); v.applyMatrix4(hs.group.matrixWorld).project(this.camera);
    return { x: (v.x * .5 + .5) * this.w, y: (-v.y * .5 + .5) * this.h };
  }

  hoverOf(s, ptr) {
    const o = s.key === 'clown' ? this.clownPivot : s.key === 'horse' ? this.horse.group : s.key === 'manta' ? this.mantaHead : s.key === 'jelly' ? this.jelly.group : this.ticket.group;
    const r = this.project(o);
    const R = s.key === 'manta' ? this.w * .28 : s.key === 'ticket' ? (this.portrait ? .3 * this.w : .2 * this.w) : Math.min(this.w, this.h) * .2;
    let cy = r.y;
    if (s.key === 'horse') { const c = this.horseHit(this.horse); r.x = c.x; cy = c.y; }
    const d = Math.hypot(ptr.x - r.x, ptr.y - cy);
    return d < R ? 1 - smooth(R * .6, R, d) : 0;
  }

  // éléments interactifs d'un écran : points à l'écran (halos) et interaction en cours (note scientifique)
  cues(i) {
    const s = this.screens[i], pts = [], anchors = [], v = this.v2 || (this.v2 = new THREE.Vector3());
    const proj = (o, x, y, z) => { o.updateMatrixWorld(); v.set(x, y, z).applyMatrix4(o.matrixWorld).project(this.camera); return { x: (v.x * .5 + .5) * this.w, y: (-v.y * .5 + .5) * this.h }; };
    const at = (o, x = 0, y = 0, z = 0) => pts.push(proj(o, x, y, z));
    // ancrage de la légende : point du corps + placement de l'encart [décalage x, décalage y, part de largeur, part de hauteur]
    const anchor = (o, x, y, z, place) => anchors.push(Object.assign(proj(o, x, y, z), { place }));
    let act = s.hover > .45;
    if (s.key === 'clown') { at(this.clownPivot); at(this.anemone.group, -.6, .4, .3); act = act || this.anHit; }
    else if (s.key === 'horse') {
      pts.push(this.horseHit(this.horse), this.horseHit(this.horse2)); act = act || this.h2hover > .45;
      // à droite du milieu de la queue, en la chevauchant
      for (const h of [this.horse, this.horse2]) anchor(h.group, .06, .2, 0, [-18, 0, 0, .5]);
    }
    else if (s.key === 'manta') { at(this.mantaHead); anchor(this.manta.group, -.8, 0, -.2, [0, -18, .35, 0]); }   // sous l'aile gauche
    else if (s.key === 'jelly') { at(this.jelly.group, 0, -1.6, 0); act = act || this.jPush > .4; anchor(this.jelly.group, .9, -3.4, 0, [-40, 0, 0, .4]); }   // bout des tentacules, en bas à droite
    else at(this.ticket.group);
    return { pts, act, anchors };
  }

  render() {
    this.renderer.setRenderTarget(this.bgRT);
    this.renderer.render(this.bgScene, this.bgCam);
    this.renderer.setRenderTarget(null);
    this.composer.render();
  }
}
