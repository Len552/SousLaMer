import { World, SCREENS } from './world.js?v=7';

const $ = (s) => document.querySelector(s);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const Q = new URLSearchParams(location.search);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mobile = matchMedia('(max-width: 820px), (pointer: coarse)').matches;
const root = document.documentElement;

// ---------- Chronologie du défilement (en hauteurs d'écran) ----------
const S0 = 0.7;          // fin de la plongée : le premier animal commence à entrer
const L = 2.4;           // longueur d'un écran (entrée, lévitation, sortie)
const D = 2.0;           // écart entre deux écrans : l'animal suivant entre pendant que le précédent sort
const N = SCREENS.length;
const END = S0 + (N - 1) * D + L;  // les infos pratiques arrivent ensuite
const anchors = [[0, 0], [0.6, 2], ...SCREENS.map((s, i) => [S0 + i * D + L / 2, s.depth]), [END + 1, 1200]];
function depthAt(s) {
  if (s <= 0) return 0;
  for (let i = 0; i < anchors.length - 1; i++) {
    const [s0, d0] = anchors[i], [s1, d1] = anchors[i + 1];
    if (s <= s1) { const t = (s - s0) / (s1 - s0); return Math.exp(lerp(Math.log(1 + d0), Math.log(1 + d1), t)) - 1; }
  }
  return anchors[anchors.length - 1][1];
}

// ---------- Démarrage ----------
await Promise.all([
  document.fonts.load('700 96px Inter'), document.fonts.load('300 48px Inter'), document.fonts.load('500 24px Inter'),
]).catch(() => {});

let world;
try {
  world = new World({ canvas: $('#world'), mobile });
} catch (e) {
  console.error(e);
  document.body.classList.add('no-gl');
  window.__poShow?.('WebGL indisponible : ' + (e && e.message || e));
}
$('#world').addEventListener('webglcontextlost', (e) => { e.preventDefault(); window.__poShow?.('Le contexte WebGL a été perdu (carte graphique saturée). Rechargez la page.'); });

const spacer = $('#spacer');
let vh = innerHeight;
function layout() {
  vh = innerHeight;
  spacer.style.height = `${END * vh}px`;
  world?.resize();
}
layout();
addEventListener('resize', () => { clearTimeout(layout.t); layout.t = setTimeout(layout, 120); });

// ---------- Pointeur ----------
const ptr = { x: innerWidth / 2, y: innerHeight / 2, active: false };
let px = 0, py = 0;
addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch') return;
  ptr.x = e.clientX; ptr.y = e.clientY; ptr.active = true;
}, { passive: true });
document.addEventListener('pointerleave', () => { ptr.active = false; });
// reflet du menu qui suit la souris
const pill = $('.pill');
pill.addEventListener('pointermove', (e) => { const r = pill.getBoundingClientRect(); pill.style.setProperty('--gx', `${((e.clientX - r.left) / r.width * 100).toFixed(1)}%`); });

// billet : un clic mène aux infos pratiques
const infos = $('#infos');
addEventListener('click', (e) => {
  if (!world || e.target.closest('a, .pill, .infos')) return;
  const t = world.screens[N - 1];
  if (t.root.visible && t.hover > .4) infos.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
});
new IntersectionObserver((es) => es.forEach(en => en.isIntersecting && infos.classList.add('in')), { threshold: .2 }).observe(infos);

// ---------- Boucle ----------
const gauge = $('.gauge'), depthVal = $('#depth-val');
const fixedS = Q.has('s') ? parseFloat(Q.get('s')) : null;
const fixedT = Q.has('t') ? parseFloat(Q.get('t')) : null;
if (fixedS != null) requestAnimationFrame(() => scrollTo(0, fixedS * vh));
let scrollS = (fixedS ?? scrollY / vh) * vh, last = performance.now(), t0 = last;
const frameTimes = []; let calm = 0;
const screens = new Array(N).fill(0);

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  const time = fixedT ?? (now - t0) / 1000;
  const y = fixedS != null ? fixedS * vh : scrollY;
  scrollS = (reduced || fixedS != null) ? y : lerp(scrollS, y, 1 - Math.exp(-dt * 7));
  const s = scrollS / vh;
  const depth = depthAt(s);

  // ---- plongée depuis la surface (identique à la première version) ----
  const dive = clamp(s / 0.6);
  const e = smooth(0.18, 0.95, dive);
  const camH = lerp(1.55, -1.8, e) + (reduced ? 0 : Math.sin(time * 0.6) * 0.04 * (1 - e));
  const lookUp = smooth(0.5, 1, dive) * (1 - smooth(0.85, 1.55, s));
  const pitch = lerp(-0.035, 0.62, lookUp);
  root.style.setProperty('--hero', (1 - smooth(0.05, 0.4, dive)).toFixed(3));

  // ---- progression de chaque écran ----
  for (let i = 0; i < N; i++) screens[i] = (s - (S0 + i * D)) / L;

  // pointeur lissé (parallaxe)
  const k = 1 - Math.exp(-dt * 3);
  px = lerp(px, ptr.active ? (ptr.x / innerWidth) * 2 - 1 : 0, k);
  py = lerp(py, ptr.active ? (ptr.y / innerHeight) * 2 - 1 : 0, k);

  if (world) {
    world.update({ s, depth, time, dt, camH, pitch, px, py, pointer: ptr, screens });
    world.render();
    if (dive < 0.6) {
      const r = world.wordmarkScreen();
      root.style.setProperty('--wm-top', `${r.top}px`);
      root.style.setProperty('--wm-bottom', `${r.bottom + 14}px`);
    }
    const tk = world.screens[N - 1];
    document.body.classList.toggle('hover-ticket', tk.root.visible && tk.hover > .4);
  }

  // ---- profondeur ----
  gauge.classList.toggle('on', s > 0.8 && s < END - 0.3);
  depthVal.textContent = Math.round(depth).toLocaleString('fr-FR');

  // ---- qualité adaptative (réaction en quelques images) ----
  if (world && fixedS == null) {
    frameTimes.push(dt);
    if (frameTimes.length >= 12) {
      const med = [...frameTimes].sort((a, b) => a - b)[frameTimes.length >> 1];
      if (med > 1 / 30 && world.level > 0) { world.setLevel(world.level - (med > 1 / 12 ? 2 : 1)); frameTimes.length = 0; calm = 0; }
      else if (med < 1 / 55) { if (++calm > 40 && world.setLevel(world.level + 1)) { frameTimes.length = 0; calm = 0; } }
      else calm = 0;
      if (frameTimes.length > 12) frameTimes.shift();
    }
  }
  requestAnimationFrame(frame);
}
if (world) {
  try { await world.precompile(); } catch (e) { console.warn(e); }
}
document.body.classList.remove('is-loading');
last = performance.now();
requestAnimationFrame(frame);
window.__ocean = { world, depthAt, END };
