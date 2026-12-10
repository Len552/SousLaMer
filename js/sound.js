// Ambiance sonore originale, générée en direct (Web Audio) : aucun fichier, aucun droit d'auteur.
// Une composition qui ne se répète jamais : nappes qui éclosent note à note sur des harmonies choisies
// au hasard, notes cristallines qui se perdent en échos, courants, appels lointains, bulles.
// L'intensité respire lentement ; chaque écran a sa propre couleur (petits bruitages cohérents)
// et l'harmonie descend d'écran en écran, de plus en plus grave vers les abysses.
// Les bulles ne sonnent que lorsque le pointeur en fait naître, au même instant.
// Chaque animal répond par un petit motif discret quand on le survole.
const btn = document.querySelector('.snd');
const lab = btn && btn.querySelector('.snd__t');
const KEY = 'po-sound';
let ctx = null, master, bus, echo, waveG, rumbleG, droneG, droneO, on = false, tick = null, shift = 0, nextFx = 0, bubT = 0;
let nextChord = 0, chordI = 0, nextPhrase = 0, nextCall = 0, nextCurrent = 0, mood = .5, moodT = 0;
const lastHover = [0, 0, 0, 0, 0];

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

// harmonies (ré mineur modal, voicings ouverts) et gamme des notes cristallines (pentatonique)
const CHORDS = [[38, 57, 62, 65, 69, 74], [34, 53, 58, 62, 65, 72], [41, 57, 60, 64, 67, 72], [36, 55, 60, 62, 67, 74],
  [43, 58, 62, 65, 70, 74], [33, 57, 60, 64, 69, 76], [38, 55, 62, 64, 69, 72]];
const PENTA = [62, 65, 67, 69, 72, 74, 77, 79, 81, 84];
// transposition par écran (surface, anémone, hippocampe, raie, méduse, ticket) : on descend pas à pas
const SHIFT = [0, 0, -2, -5, -7, -12];

function noiseBuffer(sec, brown) {
  const n = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c); let last = 0;
    for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; if (brown) { last = (last + .02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; }
  }
  return b;
}
function impulse(sec, decay) {
  const n = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay); }
  return b;
}
function pan(node, p) {
  if (ctx.createStereoPanner) { const s = ctx.createStereoPanner(); s.pan.value = p; node.connect(s); return s; }
  return node;
}
function lfo(freq, depth, target) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = freq; g.gain.value = depth; o.connect(g); g.connect(target); o.start();
}

function build() {
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  master = ctx.createGain(); master.gain.value = 0;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -20; comp.ratio.value = 3;
  master.connect(comp); comp.connect(ctx.destination);
  // filtre « profondeur » commun + grande réverbération d'eau
  bus = ctx.createBiquadFilter(); bus.type = 'lowpass'; bus.frequency.value = 2400; bus.Q.value = .4;
  const rev = ctx.createConvolver(); rev.buffer = impulse(7, 2.6);
  const dry = ctx.createGain(); dry.gain.value = .6; const wet = ctx.createGain(); wet.gain.value = .75;
  bus.connect(dry); dry.connect(master); bus.connect(rev); rev.connect(wet); wet.connect(master);
  // échos en ping-pong, assombris à chaque rebond, pour les notes cristallines
  echo = ctx.createGain(); echo.gain.value = 1;
  const dl = ctx.createDelay(2), dr = ctx.createDelay(2), fb = ctx.createGain(), damp = ctx.createBiquadFilter();
  dl.delayTime.value = .57; dr.delayTime.value = .86; fb.gain.value = .46; damp.type = 'lowpass'; damp.frequency.value = 2200;
  const merger = ctx.createChannelMerger(2);
  echo.connect(dl); dl.connect(damp); damp.connect(dr); dr.connect(fb); fb.connect(dl);
  dl.connect(merger, 0, 0); dr.connect(merger, 0, 1);
  const eg = ctx.createGain(); eg.gain.value = .55; merger.connect(eg); eg.connect(bus);
  // grondement des profondeurs
  const br = ctx.createBufferSource(); br.buffer = noiseBuffer(6, true); br.loop = true;
  const brF = ctx.createBiquadFilter(); brF.type = 'lowpass'; brF.frequency.value = 140;
  rumbleG = ctx.createGain(); rumbleG.gain.value = .14;
  br.connect(brF); brF.connect(rumbleG); rumbleG.connect(bus); br.start();
  lfo(.037, .06, rumbleG.gain);
  // bourdon des profondeurs : présent seulement en descendant
  droneO = ctx.createOscillator(); droneO.type = 'triangle'; droneO.frequency.value = hz(38);
  const dF = ctx.createBiquadFilter(); dF.type = 'lowpass'; dF.frequency.value = 220;
  droneG = ctx.createGain(); droneG.gain.value = 0;
  droneO.connect(dF); dF.connect(droneG); droneG.connect(bus); droneO.start();
  lfo(.05, 3, droneO.detune);
  // houle en surface
  const wv = ctx.createBufferSource(); wv.buffer = noiseBuffer(5, false); wv.loop = true;
  const wF = ctx.createBiquadFilter(); wF.type = 'bandpass'; wF.frequency.value = 520; wF.Q.value = .5;
  const swell = ctx.createGain(); swell.gain.value = .5;
  waveG = ctx.createGain(); waveG.gain.value = 0;
  wv.connect(wF); wF.connect(swell); swell.connect(waveG); waveG.connect(master); wv.start();
  lfo(.11, .45, swell.gain); lfo(.07, 260, wF.frequency);
  const t = ctx.currentTime;
  nextChord = t + .1; nextPhrase = t + rnd(3, 6); nextCall = t + rnd(14, 24); nextCurrent = t + rnd(8, 14); nextFx = t + rnd(2, 4);
}

// nappe : chaque note éclot à son heure, avec sa propre respiration ; l'harmonie suivante est choisie au hasard
function chord(t) {
  let k = Math.floor(Math.random() * CHORDS.length); if (k === chordI) k = (k + 1) % CHORDS.length; chordI = k;
  const life = rnd(13, 22), rel = rnd(8, 12);
  const sh = shift;
  CHORDS[k].map(m => m + sh).forEach((m, j) => {
    if (j > 1 && Math.random() < .25) return;        // quelques notes manquent : la couleur change à chaque fois
    const st = t + (j === 0 ? 0 : rnd(0, 5)), atk = rnd(4, 8), v = (j === 0 ? .045 : .022) * rnd(.7, 1.1);
    const g = ctx.createGain(), f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = hz(m) * rnd(2.5, 5); f.Q.value = .7;
    f.frequency.setValueAtTime(hz(m) * 1.5, st); f.frequency.linearRampToValueAtTime(hz(m) * rnd(4, 8), st + atk + rnd(2, 6));
    g.gain.setValueAtTime(0, st); g.gain.linearRampToValueAtTime(v, st + atk); g.gain.setValueAtTime(v, t + life); g.gain.linearRampToValueAtTime(0, t + life + rel);
    f.connect(g); pan(g, j === 0 ? 0 : rnd(-.7, .7)).connect(bus);
    for (const [type, cents] of [['sine', -6], [j < 2 ? 'sine' : 'sawtooth', 6]]) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = hz(m); o.detune.value = cents + rnd(-3, 3);
      const vb = ctx.createOscillator(), vg = ctx.createGain(); vb.frequency.value = rnd(.08, .25); vg.gain.value = rnd(2, 6);
      vb.connect(vg); vg.connect(o.detune);
      const og = ctx.createGain(); og.gain.value = type === 'sawtooth' ? .25 : 1;
      o.connect(og); og.connect(f); o.start(st); vb.start(st); o.stop(t + life + rel + .1); vb.stop(t + life + rel + .1);
    }
  });
  return life;
}
// note cristalline : partiels inharmoniques, longue résonance, envoyée dans les échos
function bell(t, m, v = .05, p = rnd(-.8, .8), dur = rnd(2.5, 4.5)) {
  const g = ctx.createGain(), out = pan(g, p);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .012); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  [[1, 1], [2.76, .28], [5.4, .09], [2.01, .12]].forEach(([r, a]) => {
    const o = ctx.createOscillator(), og = ctx.createGain(); o.frequency.value = hz(m) * r; og.gain.value = a;
    if (r > 2.5) { og.gain.setValueAtTime(a, t); og.gain.exponentialRampToValueAtTime(.0001, t + dur * .35); }
    o.connect(og); og.connect(g); o.start(t); o.stop(t + dur + .05);
  });
  out.connect(bus); out.connect(echo);
}
function phrase(t, deep) {
  const n = 2 + Math.floor(Math.random() * (mood > .6 ? 5 : 3));
  let i = Math.floor(Math.random() * PENTA.length), tt = t;
  for (let k = 0; k < n; k++) {
    i = clamp(i + pick([-2, -1, -1, 1, 1, 2, 3]), 0, PENTA.length - 1);
    bell(tt, PENTA[i] + Math.round(shift / 2) - (deep ? 12 : 0), rnd(.025, .05) * (k === 0 ? 1.2 : 1));
    tt += pick([.28, .42, .57, .57, .86, 1.14]) * rnd(.95, 1.05);
  }
  return tt - t;
}
// long appel lointain qui glisse, comme un chant de cétacé
function call(t, deep) {
  const o = ctx.createOscillator(), g = ctx.createGain(), vib = ctx.createOscillator(), vg = ctx.createGain();
  const f0 = hz(rnd(60, 70)) * (deep ? .5 : 1), dur = rnd(4, 7);
  o.type = 'sine'; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f0 * rnd(1.25, 1.6), t + dur * .5); o.frequency.exponentialRampToValueAtTime(f0 * rnd(.75, 1), t + dur);
  vib.frequency.value = rnd(3.5, 5.5); vg.gain.value = f0 * .012; vib.connect(vg); vg.connect(o.frequency);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.02, t + 1.6); g.gain.linearRampToValueAtTime(0, t + dur);
  o.connect(g); const out = pan(g, rnd(-.8, .8)); out.connect(bus); out.connect(echo);
  o.start(t); vib.start(t); o.stop(t + dur + .1); vib.stop(t + dur + .1);
}
// courant : un souffle filtré qui traverse l'espace de gauche à droite
function current(t) {
  const s = ctx.createBufferSource(); s.buffer = noiseBuffer(9, false);
  const f = ctx.createBiquadFilter(), g = ctx.createGain(), dur = rnd(6, 10), dir = Math.random() < .5 ? -1 : 1;
  f.type = 'bandpass'; f.Q.value = 1.4; f.frequency.setValueAtTime(rnd(250, 400), t); f.frequency.exponentialRampToValueAtTime(rnd(900, 1500), t + dur * .5); f.frequency.exponentialRampToValueAtTime(rnd(250, 400), t + dur);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(rnd(.03, .05), t + dur * .45); g.gain.linearRampToValueAtTime(0, t + dur);
  s.connect(f); f.connect(g);
  if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.setValueAtTime(-.8 * dir, t); p.pan.linearRampToValueAtTime(.8 * dir, t + dur); g.connect(p); p.connect(bus); } else g.connect(bus);
  s.start(t); s.stop(t + dur + .1);
}
function bubble(t, v = 1, p = rnd(-.9, .9)) {
  const o = ctx.createOscillator(), g = ctx.createGain(), f = rnd(380, 1100), d = rnd(.05, .11);
  o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * rnd(1.8, 2.8), t + d);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(rnd(.015, .035) * v, t + .006); g.gain.exponentialRampToValueAtTime(.0001, t + d + .04);
  o.connect(g); pan(g, p).connect(bus);
  o.start(t); o.stop(t + d + .06);
}
// bulles nées du geste : jouées à l'instant où elles apparaissent, placées sous le pointeur
function bubbles(n, x = 0, sp = 1000) {
  if (!on || !ctx || ctx.state !== 'running') return;
  const now = ctx.currentTime;
  if (now < bubT) return;
  const k = Math.min(n, 3), v = clamp((sp - 900) / 1600, .25, 1) * (window.__under === false ? 0 : 1);
  if (!v) return;
  for (let j = 0; j < k; j++) bubble(now + .005 + j * rnd(.02, .05), v * 1.2, clamp(x + rnd(-.12, .12), -1, 1));
  bubT = now + rnd(.035, .07);
}
function noiseHit(t, freq, q, v, dur, p) {
  const s = ctx.createBufferSource(); s.buffer = noiseBuffer(dur + .05, false);
  const f = ctx.createBiquadFilter(), g = ctx.createGain(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .002); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  s.connect(f); f.connect(g); pan(g, p).connect(bus); s.start(t); s.stop(t + dur + .05);
}
function swish(t, f0, f1, v, dur) {
  const s = ctx.createBufferSource(); s.buffer = noiseBuffer(dur + .1, false);
  const f = ctx.createBiquadFilter(), g = ctx.createGain(); f.type = 'bandpass'; f.Q.value = 2;
  f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur * .6); f.frequency.exponentialRampToValueAtTime(f0, t + dur);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + dur * .4); g.gain.linearRampToValueAtTime(0, t + dur);
  s.connect(f); f.connect(g); pan(g, rnd(-.6, .6)).connect(bus); s.start(t); s.stop(t + dur + .1);
}
// bruitages propres à chaque écran ; renvoie le délai avant le suivant
function sceneFx(i, t) {
  if (i === 0) {        // récif : crépitement discret de crevettes et de corail
    const n = 2 + Math.floor(Math.random() * 5), p = rnd(-.9, .9);
    for (let k = 0; k < n; k++) noiseHit(t + k * rnd(.03, .12), rnd(2800, 5200), 3, rnd(.012, .03), .025, clamp(p + rnd(-.2, .2), -1, 1));
    return rnd(.6, 2.2);
  }
  if (i === 1) {        // herbier : feuilles qui ondulent dans le courant, cliquetis de l'hippocampe
    if (Math.random() < .6) swish(t, rnd(500, 700), rnd(1100, 1600), rnd(.018, .03), rnd(2.5, 4));
    else for (let k = 0; k < 3; k++) noiseHit(t + k * rnd(.12, .2), rnd(1600, 2200), 6, .02, .04, rnd(-.5, .5));
    return rnd(3, 6);
  }
  if (i === 2) {        // grand large : battement d'ailes de la raie, chant lointain
    if (Math.random() < .55) swish(t, 160, rnd(320, 420), .05, rnd(3, 4.5));
    else call(t, true);
    return rnd(5, 9);
  }
  if (i === 3) {        // méduses : scintillement vitreux et lent
    const base = pick([79, 81, 84, 86]) + Math.round(shift / 2);
    [0, 7, 12, 16].forEach((d, k) => bell(t + k * rnd(.25, .5), base + d, .012, rnd(-.8, .8), rnd(4, 6)));
    return rnd(5, 9);
  }
  if (i === 4) {        // abysses : sonar lointain et craquements de la pression
    if (Math.random() < .55) { bell(t, 69, .028, rnd(-.3, .3), 5); bell(t + .9, 69, .012, rnd(-.6, .6), 4); }
    else for (let k = 0; k < 2; k++) noiseHit(t + k * rnd(.3, .7), rnd(120, 220), 4, .05, rnd(.3, .6), rnd(-.7, .7));
    return rnd(6, 11);
  }
  return rnd(2, 4);
}
function pluck(t, m, v = .05, p = 0) {
  const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  o.type = 'triangle'; o.frequency.value = hz(m);
  f.type = 'lowpass'; f.frequency.setValueAtTime(hz(m) * 6, t); f.frequency.exponentialRampToValueAtTime(hz(m) * 1.5, t + .6);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .008); g.gain.exponentialRampToValueAtTime(.0001, t + 2.2);
  o.connect(f); f.connect(g); const out = pan(g, p); out.connect(bus); out.connect(echo);
  o.start(t); o.stop(t + 2.3);
}
function swellTone(t, ms, v = .04) {
  ms.forEach((m, k) => {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = hz(m); o.detune.value = rnd(-5, 5);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v / (k + 1), t + 1.1); g.gain.linearRampToValueAtTime(0, t + 4);
    o.connect(g); pan(g, rnd(-.4, .4)).connect(bus); o.start(t); o.stop(t + 4.1);
  });
}

// petits motifs discrets au survol de chaque animal
function hover(i) {
  if (!on || !ctx || ctx.state !== 'running') return;
  const now = ctx.currentTime;
  if (now - lastHover[i] < 2.2) return;
  lastHover[i] = now;
  const t = now + .02;
  if (i === 0) { bell(t, 79, .03, .3, 2); bell(t + .14, 86, .022, .45, 2); }
  else if (i === 1) [67, 72, 74, 79].forEach((m, k) => pluck(t + k * .16, m, .04 - k * .006, -.4 + k * .1));
  else if (i === 2) swellTone(t, [50, 57, 62], .045);
  else if (i === 3) [84, 88, 91, 86, 93].forEach((m, k) => bell(t + k * rnd(.06, .12), m, .016, rnd(-.7, .7), 3));
  else [74, 79, 81, 86].forEach((m, k) => bell(t + k * .09, m, .025, -.3 + k * .2, 1.8));
}
window.__oceanSound = { hover, bubbles };

function update() {
  if (!ctx || ctx.state !== 'running') return;
  const now = ctx.currentTime, d = window.__depth || 0, under = window.__under !== false;
  const deep = clamp(Math.log(1 + d) / Math.log(901));
  // l'intensité dérive lentement (marche aléatoire) : moments plus denses, moments presque silencieux
  if (now > moodT) { mood = clamp(mood + rnd(-.25, .25), .1, .95); moodT = now + rnd(5, 9); }
  bus.frequency.setTargetAtTime(under ? lerp(2400, 520, deep) * (.8 + mood * .4) : 3200, now, 1.2);
  waveG.gain.setTargetAtTime(under ? 0 : .16, now, .6);
  rumbleG.gain.setTargetAtTime(lerp(.08, .26, deep), now, 1.5);
  const sc = under ? (window.__scene ?? -1) : -1;
  shift = SHIFT[clamp(sc + 1, 0, 5)];
  droneG.gain.setTargetAtTime(under ? lerp(0, .07, deep) : 0, now, 2);
  droneO.frequency.setTargetAtTime(hz(38 + Math.min(shift, 0) * .5), now, 3);
  if (now > nextChord - .2) { const life = chord(Math.max(now, nextChord)); nextChord = Math.max(nextChord, now) + life * rnd(.75, .95); }
  if (now > nextPhrase) { const len = Math.random() < .2 + mood * .6 ? phrase(now + .05, deep > .55) : 0; nextPhrase = now + len + rnd(4, 14) * (1.3 - mood); }
  if (now > nextCall) { call(now + .05, deep > .5); nextCall = now + rnd(16, 34); }
  if (now > nextCurrent) { current(now + .05); nextCurrent = now + rnd(14, 30); }
  if (now > nextFx) nextFx = now + (sc >= 0 ? sceneFx(sc, now + .05) : rnd(2, 4));
}

function setLabel() {
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  btn.setAttribute('aria-label', on ? 'Couper le son' : 'Activer le son');
  lab.textContent = on ? 'Son activé' : 'Activer le son';
  btn.classList.toggle('on', on);
}
async function start() {
  try {
    if (!ctx) build();
    await ctx.resume();
    const t = ctx.currentTime;
    master.gain.cancelScheduledValues(t); master.gain.setValueAtTime(master.gain.value, t); master.gain.linearRampToValueAtTime(1, t + 3);
    if (!tick) tick = setInterval(update, 200);
    on = true;
  } catch (e) { on = false; }
  setLabel(); save();
}
function stop() {
  on = false; setLabel(); save();
  if (!ctx) return;
  const t = ctx.currentTime;
  master.gain.cancelScheduledValues(t); master.gain.setValueAtTime(master.gain.value, t); master.gain.linearRampToValueAtTime(0, t + 1.2);
  setTimeout(() => { if (!on && ctx.state === 'running') ctx.suspend(); }, 1300);
}
function save() { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (e) {} }

if (btn && (window.AudioContext || window.webkitAudioContext)) {
  setLabel();
  btn.addEventListener('click', () => { (on ? stop : start)(); });
  // préférence mémorisée : le navigateur exige un geste, on relance donc au premier clic ou à la première touche
  let wanted = false; try { wanted = localStorage.getItem(KEY) === '1'; } catch (e) {}
  if (wanted) {
    const go = (e) => { if (e.target.closest && e.target.closest('.snd')) return; removeEventListener('pointerdown', go); removeEventListener('keydown', go); if (!on) start(); };
    addEventListener('pointerdown', go); addEventListener('keydown', go);
  }
  // onglet en arrière-plan : silence ; retour : reprise
  document.addEventListener('visibilitychange', () => {
    if (!ctx || !on) return;
    if (document.hidden) ctx.suspend(); else ctx.resume();
  });
} else if (btn) btn.hidden = true;
