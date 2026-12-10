import { World, SCREENS } from './world.js?v=43';

const $ = (s) => document.querySelector(s);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const Q = new URLSearchParams(location.search);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mobile = matchMedia('(max-width: 820px), (pointer: coarse)').matches;
const root = document.documentElement;

// ---------- Chronologie du défilement (en hauteurs d'écran) ----------
const S0 = 0.4;          // fin de la plongée : le premier animal commence à entrer
const L = 2.0;           // longueur d'un écran (entrée, lévitation, sortie)
const LT = 2.8;          // le dernier écran (billet) s'accorde une pause plus longue
const D = 1.55;          // écart entre deux écrans : l'écran suivant entre pendant que le précédent sort
const N = SCREENS.length;
const LEN = (i) => i === N - 1 ? LT : L;
const START = (i) => S0 + i * D;
// les infos pratiques n'entrent qu'au moment où le titre du billet commence à sortir : jamais de chevauchement
const END = START(N - 1) + LT * (SCREENS[N - 1].B ?? .66) + .78;
const holdMid = (i) => START(i) + LEN(i) * (((SCREENS[i].A ?? .34) + (SCREENS[i].B ?? .66)) / 2);
const anchors = [[0, 0], [0.6, 2], ...SCREENS.map((s, i) => [holdMid(i), s.depth]), [END + 1, 1200]];
function depthAt(s) {
  if (s <= 0) return 0;
  for (let i = 0; i < anchors.length - 1; i++) {
    const [s0, d0] = anchors[i], [s1, d1] = anchors[i + 1];
    if (s <= s1) { const t = (s - s0) / (s1 - s0); return Math.exp(lerp(Math.log(1 + d0), Math.log(1 + d1), t)) - 1; }
  }
  return anchors[anchors.length - 1][1];
}

// ---------- Démarrage ----------
const load = window.__load || { to() {}, done: () => Promise.resolve() };
load.to(30, 'Préparation de la plongée');
await Promise.all([
  document.fonts.load('700 96px Inter'), document.fonts.load('300 48px Inter'), document.fonts.load('500 24px Inter'),
]).catch(() => {});

load.to(40, 'Modélisation des espèces');
// laisse le navigateur afficher la progression avant la construction (bloquante) de la scène
await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
let world;
try {
  world = new World({ canvas: $('#world'), mobile });
  load.to(58, 'Mise en lumière');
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
let lastW = innerWidth, lastH = innerHeight;
addEventListener('resize', () => {
  // sur mobile, la barre d'adresse change la hauteur pendant le défilement : on l'ignore
  if (innerWidth === lastW && Math.abs(innerHeight - lastH) < 160) return;
  lastW = innerWidth; lastH = innerHeight;
  clearTimeout(layout.t); layout.t = setTimeout(layout, 150);
});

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
  if (!world || e.target.closest('a, .top, .infos, .panel, .rail')) return;
  const t = world.screens[N - 1];
  if (t.root.visible && t.hover > .4) infos.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
});
new IntersectionObserver((es) => es.forEach(en => en.isIntersecting && infos.classList.add('in')), { threshold: .2 }).observe(infos);

// ---------- Interface des chapitres ----------
const chaps = [...document.querySelectorAll('.chap')];
const chapState = chaps.map(() => ({ x: -1, y: -1, th: -1, vis: false, in: false }));
// ---------- Notes scientifiques : à côté de l'animal avec lequel on interagit ----------
const notes = chaps.map((_, i) => {
  const el = document.querySelector(`.note[data-i="${i}"]`);
  return el && { el, txt: el.querySelector('.note__v'), on: false, last: 0, k: 0, x: 0, y: 0, W: 334, H: 90, side: 1, lift: 0, t: [] };
});
const RM = innerWidth > 1100 ? 110 : 24;   // marge droite : le rail de profondeur
function showNote(n, c) {
  n.on = true; n.t.forEach(clearTimeout); n.t = [];
  // point d'ancrage : l'élément le plus proche du pointeur ; l'encart se place du côté où il a la place
  let best = 1e9; c.pts.forEach((p, k) => { const d = Math.hypot(p.x - ptr.x, p.y - ptr.y); if (d < best) { best = d; n.k = k; } });
  const p = c.pts[n.k];
  n.H = Math.max(56, 41 + n.txt.offsetHeight + 16);
  if (c.anchors && c.anchors[n.k]) n.side = 1;
  n.el.style.setProperty('--w', n.W + 'px'); n.el.style.setProperty('--h', n.H + 'px');
  // de préférence du côté opposé au texte du chapitre, sinon là où il y a la place
  const pref = chaps[+n.el.dataset.i].dataset.align === 'right' ? -1 : 1, room = (sd) => sd > 0 ? p.x + 110 + n.W < innerWidth - RM : p.x - 110 - n.W > 24;
  // pas la place de ce côté : on reste du même côté mais au-dessus du sujet (jamais sur le texte)
  if (!(c.anchors && c.anchors[n.k])) { n.side = pref; n.lift = room(pref) ? 0 : 1; }
  n.el.classList.toggle('right', n.side < 0);
  n.fresh = true; placeNote(n, c);
  void n.el.offsetWidth;
  n.el.classList.add('on');
  n.t.push(setTimeout(() => n.el.classList.add('open'), 380));
}
function hideNote(n) {
  n.on = false; n.t.forEach(clearTimeout); n.t = [];
  n.el.classList.remove('open');
  n.t.push(setTimeout(() => n.el.classList.remove('on'), 300));
}
// l'encart suit doucement l'animal
function placeNote(n, c) {
  const a = c.anchors && (c.anchors[n.k] || c.anchors[0]);
  const p = c.pts[n.k] || c.pts[0]; if (!p) return;
  let tx, ty;
  if (a) {   // encart posé sur une partie précise de l'animal
    const [ox, oy, ax, ay] = a.place;
    tx = clamp(a.x - ax * n.W + ox, 24, innerWidth - n.W - RM); ty = a.y - ay * n.H + oy;
  } else {
    tx = p.x + n.side * 110; ty = p.y - 130 - n.lift * 100;
    tx = n.side > 0 ? Math.min(tx, innerWidth - n.W - RM) : Math.max(tx, n.W + 24);
  }
  ty = clamp(ty, 84, innerHeight - n.H - 72);
  if (n.fresh) { n.x = tx; n.y = ty; n.fresh = false; } else { n.x = lerp(n.x, tx, .12); n.y = lerp(n.y, ty, .12); }
  n.el.style.transform = `translate3d(${Math.round(n.x)}px,${Math.round(n.y)}px,0)`;
}
const cueEls = [...document.querySelectorAll('.cue')];
let lastAct = 0;
const prevAct = chaps.map(() => false);

const railLinks = [...document.querySelectorAll('.rail a')];
const rail = $('.rail');
const goTo = (sv, smooth = true) => scrollTo({ top: sv * vh, behavior: smooth && !reduced ? 'smooth' : 'auto' });
railLinks.forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); goTo(holdMid(+a.dataset.i)); }));
// curseur de profondeur : position continue entre les chapitres, glissable
const MIDS = SCREENS.map((_, i) => holdMid(i));
const railT = (sv) => { if (sv <= MIDS[0]) return 0; for (let i = 0; i < N - 1; i++) if (sv <= MIDS[i + 1]) return (i + (sv - MIDS[i]) / (MIDS[i + 1] - MIDS[i])) / (N - 1); return 1; };
const railS = (t) => { const f = clamp(t) * (N - 1), i = Math.min(N - 2, Math.floor(f)); return lerp(MIDS[i], MIDS[i + 1], f - i); };
const track = $('.rail__track'), thumb = $('.rail__thumb'), thumbV = $('.rail__v');
let drag = false;
function railFrom(e) {
  const r = track.getBoundingClientRect();
  let t = clamp((e.clientY - r.top) / r.height);
  // aimantation douce sur les chapitres
  const k = Math.round(t * (N - 1)) / (N - 1); if (Math.abs(t - k) < .04) t = k;
  goTo(railS(t), false);
}
const hit = $('.rail__hit');
hit.addEventListener('pointerdown', (e) => { drag = true; hit.setPointerCapture(e.pointerId); rail.classList.add('drag'); railFrom(e); e.preventDefault(); });
hit.addEventListener('pointermove', (e) => { if (drag) railFrom(e); });
const endDrag = () => { if (!drag) return; drag = false; rail.classList.remove('drag');
  // on termine sur le chapitre le plus proche
  const t = railT(scrollY / vh), i = Math.round(t * (N - 1)); goTo(MIDS[i]); };
hit.addEventListener('pointerup', endDrag); hit.addEventListener('pointercancel', endDrag);
rail.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return; e.preventDefault();
  const i = Math.round(railT(scrollY / vh) * (N - 1)) + (e.key === 'ArrowDown' ? 1 : -1);
  goTo(MIDS[Math.max(0, Math.min(N - 1, i))]);
});
let railLast = -1;
function placeRail(sv) {
  const t = railT(sv);
  if (Math.abs(t - railLast) > .0005) { rail.style.setProperty('--t', t.toFixed(4)); railLast = t; }
}
function placeChapters() {
  let active = -1, best = 9;
  for (let i = 0; i < chaps.length; i++) {
    const sc = world.screens[i], r = sc.rect, el = chaps[i], st = chapState[i];
    const vis = !!(r && sc.root.visible && r.p > -.02 && r.p < 1.02);
    if (vis !== st.vis) { el.classList.toggle('vis', vis); st.vis = vis; }
    if (!vis) { if (st.in) { el.classList.remove('in'); st.in = false; } continue; }
    const w = el.offsetWidth;
    const x = Math.round(el.dataset.align === 'right' ? r.r - w : r.l), y = Math.round(r.t);
    if (x !== st.x || y !== st.y) { el.style.transform = `translate3d(${x}px,${y}px,0)`; st.x = x; st.y = y; }
    const th = Math.round(r.b - r.t + 2);   // même écart que surtitre → titre
    if (th !== st.th) { el.style.setProperty('--th', th + 'px'); st.th = th; }
    // l'encart apparaît pendant la lévitation du titre
    const on = r.p > r.A - .1 && r.p < r.B + .08;
    if (on !== st.in) { el.classList.toggle('in', on); st.in = on; }
    const dmid = Math.abs(r.p - (r.A + r.B) / 2);
    if (dmid < best) { best = dmid; active = i; }
  }
  railLinks.forEach((a, i) => a.classList.toggle('on', i === active));
  window.__scene = active;   // lu par l'ambiance sonore
  // note : apparaît à l'interaction, disparaît dès que le pointeur quitte l'élément
  const now = performance.now();
  let cue = null;
  for (let i = 0; i < chaps.length; i++) {
    const n = notes[i], st = chapState[i];
    if (!st.in) { if (n && n.on) hideNote(n); prevAct[i] = false; continue; }
    const c = world.cues(i);
    if (i === active) cue = c;
    // petit motif sonore au début de chaque interaction
    if (c.act && !prevAct[i] && window.__oceanSound) window.__oceanSound.hover(i);
    prevAct[i] = c.act;
    if (c.act) lastAct = now;
    if (!n) continue;
    if (c.act) { n.last = now; lastAct = now; if (!n.on) showNote(n, c); }
    else if (n.on && now - n.last > 120) hideNote(n);   // se referme dès que le pointeur quitte l'animal
    if (n.on || n.el.classList.contains('on')) placeNote(n, c);
  }
  // halos : seulement quand l'écran est posé et que l'on n'interagit pas
  const showCue = cue && active >= 0 && chapState[active].in && !(notes[active] && notes[active].on) && now - lastAct > 2500;
  cueEls.forEach((e, k) => {
    const p = showCue && cue.pts[k % cue.pts.length];
    const want = !!p && (k < cue.pts.length || cue.pts.length === 1 && k === 0);
    if (want) e.style.transform = `translate3d(${Math.round(p.x)}px,${Math.round(p.y)}px,0)`;
    if (want !== !!e.on) { e.classList.toggle('on', want); e.on = want; }
  });
}

// ---------- Boucle ----------
const fixedS = Q.has('s') ? parseFloat(Q.get('s')) : null;
const fixedT = Q.has('t') ? parseFloat(Q.get('t')) : null;
if (fixedS != null) requestAnimationFrame(() => scrollTo(0, fixedS * vh));
let scrollS = (fixedS ?? scrollY / vh) * vh, last = performance.now(), t0 = last;
const frameTimes = []; let calm = 0, settle = 1.2, ceiling = 99, retryAt = 0, retries = 0;
const screens = new Array(N).fill(0);

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  const time = fixedT ?? (now - t0) / 1000;
  const y = fixedS != null ? fixedS * vh : scrollY;
  // défilement lissé (inertie douce), sans retard perceptible
  scrollS = (reduced || fixedS != null) ? y : lerp(scrollS, y, 1 - Math.exp(-dt * 8));
  if (Math.abs(scrollS - y) < .5) scrollS = y;
  const s = scrollS / vh;
  const depth = depthAt(s);
  window.__depth = depth;   // lu par l'ambiance sonore

  // ---- plongée depuis la surface (identique à la première version) ----
  const dive = clamp(s / 0.6);
  const e = smooth(0.18, 0.95, dive);
  const camH = lerp(1.55, -1.8, e) + (reduced ? 0 : Math.sin(time * 0.6) * 0.04 * (1 - e));
  const lookUp = smooth(0.5, 1, dive) * (1 - smooth(0.62, 1.05, s));
  const pitch = lerp(-0.035, 0.62, lookUp);
  window.__under = camH < -0.35;
  root.style.setProperty('--hero', (1 - smooth(0.05, 0.4, dive)).toFixed(3));
  // ouverture après l'écran de chargement : la scène se rapproche, les bandes cinéma se posent
  const ra = window.__revealAt;
  const rv = ra == null ? 0 : reduced ? 1 : smooth(0, 1, (now - ra) / 2400);
  if (rv !== frame.rv) { root.style.setProperty('--rv', rv.toFixed(4)); frame.rv = rv; }

  // ---- progression de chaque écran ----
  for (let i = 0; i < N; i++) screens[i] = (s - START(i)) / LEN(i);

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
    placeChapters();
    const tk = world.screens[N - 1];
    document.body.classList.toggle('hover-ticket', tk.root.visible && tk.hover > .4);
  }

  // ---- profondeur ----
  rail.classList.toggle('on', s > S0 + .3 && s < END - .4);
  placeRail(s);
  if (thumbV) thumbV.textContent = '−' + Math.round(depth).toLocaleString('fr-FR') + ' m';
  // menu : réduit dès le passage sous l'eau, rétabli en remontant à la surface
  const compact = document.body.classList.contains('compact') ? s > .3 : s > .42;
  document.body.classList.toggle('compact', compact);

  // ---- qualité adaptative ----
  // On ne baisse la définition que si la lenteur dure (pas pour un à-coup isolé),
  // et on retente le niveau supérieur après un moment de calme : la netteté revient d'elle-même.
  if (world && fixedS == null && !document.hidden) {
    if (settle > 0) settle -= dt;
    else {
      frameTimes.push(dt); if (frameTimes.length > 40) frameTimes.shift();
      const n = frameTimes.length, med = (w) => [...w].sort((a, b) => a - b)[w.length >> 1];
      const veryslow = n >= 12 && med(frameTimes.slice(-12)) > 1 / 10;
      if (veryslow || n === 40) {
        const m = veryslow ? 1 : med(frameTimes);
        if ((veryslow || m > 1 / 26) && world.level > 0) {
          world.setLevel(world.level - 1);
          ceiling = world.level; retryAt = now + (retries++ < 3 ? 8000 : 30000);
          frameTimes.length = 0; settle = .6; calm = 0;
        } else if (m < 1 / 48) {
          if (world.level >= ceiling && now > retryAt) ceiling = world.level + 1;
          if (world.level < ceiling && ++calm > 90) { world.setLevel(world.level + 1); frameTimes.length = 0; settle = .6; calm = 0; }
        } else calm = 0;
      }
    }
  }
  requestAnimationFrame(frame);
}
if (world) {
  try { await world.precompile((k) => load.to(k ? 88 : 74, k ? 'Mise en eau' : 'Mise en lumière')); } catch (e) { console.warn(e); }
}
last = performance.now();
requestAnimationFrame(frame);
// quelques images rendues derrière l'écran de chargement : la scène apparaît sans à-coup
await new Promise((r) => { let n = 0; const f = () => (++n >= 4 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });
load.done();
window.__ocean = { world, depthAt, END };
