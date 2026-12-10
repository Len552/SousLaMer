// Ambiance sonore originale, générée en direct (Web Audio) : aucun fichier, aucun droit d'auteur.
// Nappe grave qui évolue lentement, houle en surface, grondement des profondeurs, bulles spatialisées
// et longs appels lointains. Le son s'assourdit à mesure que l'on descend.
const btn = document.querySelector('.snd');
const lab = btn && btn.querySelector('.snd__t');
const KEY = 'po-sound';
let ctx = null, master, bus, waveG, rumbleG, on = false, nextChord = 0, chordI = 0, nextCall = 0, tick = null;

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const rnd = (a, b) => a + Math.random() * (b - a);

// accords en ré mineur, très étalés (notes MIDI)
const CHORDS = [[38, 50, 57, 62, 65, 69], [34, 46, 53, 57, 62, 65], [41, 48, 55, 60, 64, 69], [36, 48, 55, 57, 62, 67]];

function noiseBuffer(sec, brown) {
  const n = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c); let last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) { last = (last + .02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
    }
  }
  return b;
}
function impulse(sec, decay) {
  const n = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay); }
  return b;
}
function panTo(node, p) {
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
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 3;
  master.connect(comp); comp.connect(ctx.destination);
  // filtre « profondeur » commun et réverbération d'eau
  bus = ctx.createBiquadFilter(); bus.type = 'lowpass'; bus.frequency.value = 2000; bus.Q.value = .3;
  const rev = ctx.createConvolver(); rev.buffer = impulse(6, 2.8);
  const dry = ctx.createGain(); dry.gain.value = .65; const wet = ctx.createGain(); wet.gain.value = .6;
  bus.connect(dry); dry.connect(master); bus.connect(rev); rev.connect(wet); wet.connect(master);
  // grondement des profondeurs
  const br = ctx.createBufferSource(); br.buffer = noiseBuffer(6, true); br.loop = true;
  const brF = ctx.createBiquadFilter(); brF.type = 'lowpass'; brF.frequency.value = 150;
  rumbleG = ctx.createGain(); rumbleG.gain.value = .2;
  br.connect(brF); brF.connect(rumbleG); rumbleG.connect(bus); br.start();
  lfo(.045, .08, rumbleG.gain);
  // houle en surface (bruit filtré qui respire)
  const wv = ctx.createBufferSource(); wv.buffer = noiseBuffer(5, false); wv.loop = true;
  const wF = ctx.createBiquadFilter(); wF.type = 'bandpass'; wF.frequency.value = 520; wF.Q.value = .5;
  const swell = ctx.createGain(); swell.gain.value = .5;
  waveG = ctx.createGain(); waveG.gain.value = 0;
  wv.connect(wF); wF.connect(swell); swell.connect(waveG); waveG.connect(master); wv.start();
  lfo(.11, .45, swell.gain); lfo(.07, 260, wF.frequency);
  nextChord = ctx.currentTime + .1; nextCall = ctx.currentTime + rnd(6, 12);
}

// une nappe : chaque note = deux oscillateurs légèrement désaccordés, attaque et extinction très lentes
function chord(t) {
  const notes = CHORDS[chordI++ % CHORDS.length], life = 13, rel = 9;
  notes.forEach((m, k) => {
    const g = ctx.createGain(), v = (k === 0 ? .05 : .028) * (1 - k * .06);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 6); g.gain.setValueAtTime(v, t + life); g.gain.linearRampToValueAtTime(0, t + life + rel);
    const out = panTo(g, k === 0 ? 0 : rnd(-.5, .5)); out.connect(bus);
    for (const [type, cents] of [['sine', -5], [k < 2 ? 'sine' : 'triangle', 5]]) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = hz(m); o.detune.value = cents + rnd(-2, 2);
      o.connect(g); o.start(t); o.stop(t + life + rel + .1);
    }
  });
}
// long appel lointain qui glisse, comme un chant de cétacé
function call(t, deep) {
  const o = ctx.createOscillator(), g = ctx.createGain(), vib = ctx.createOscillator(), vg = ctx.createGain();
  const f0 = hz(rnd(62, 72)) * (deep ? .5 : 1), dur = rnd(3.5, 6);
  o.type = 'sine'; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f0 * rnd(1.25, 1.6), t + dur * .55); o.frequency.exponentialRampToValueAtTime(f0 * rnd(.8, 1), t + dur);
  vib.frequency.value = rnd(4, 6); vg.gain.value = f0 * .012; vib.connect(vg); vg.connect(o.frequency);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.022, t + 1.4); g.gain.linearRampToValueAtTime(0, t + dur);
  o.connect(g); panTo(g, rnd(-.8, .8)).connect(bus);
  o.start(t); vib.start(t); o.stop(t + dur + .1); vib.stop(t + dur + .1);
}
// bulle : sinus bref dont la hauteur monte d'un coup
function bubble(t) {
  const o = ctx.createOscillator(), g = ctx.createGain(), f = rnd(380, 1100), d = rnd(.05, .11);
  o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * rnd(1.8, 2.8), t + d);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(rnd(.015, .04), t + .006); g.gain.exponentialRampToValueAtTime(.0001, t + d + .04);
  o.connect(g); panTo(g, rnd(-.9, .9)).connect(bus);
  o.start(t); o.stop(t + d + .06);
}

function update() {
  if (!ctx || ctx.state !== 'running') return;
  const now = ctx.currentTime, d = window.__depth || 0, under = window.__under !== false;
  const deep = clamp(Math.log(1 + d) / Math.log(901));
  bus.frequency.setTargetAtTime(under ? lerp(1900, 330, deep) : 2600, now, .9);
  waveG.gain.setTargetAtTime(under ? 0 : .16, now, .6);
  rumbleG.gain.setTargetAtTime(lerp(.12, .32, deep), now, 1.5);
  if (now > nextChord - .2) { chord(Math.max(now, nextChord)); nextChord = Math.max(nextChord + 13, now + 11); }
  if (now > nextCall) { call(now + .05, deep > .5); nextCall = now + rnd(12, 26); }
  // bulles : nombreuses près de la surface, rares dans les abysses
  if (under && Math.random() < lerp(.32, .05, deep)) {
    const n = 1 + Math.floor(Math.random() * (deep > .5 ? 2 : 4));
    for (let i = 0; i < n; i++) bubble(now + .02 + i * rnd(.04, .14));
  }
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
    master.gain.cancelScheduledValues(t); master.gain.setValueAtTime(master.gain.value, t); master.gain.linearRampToValueAtTime(1, t + 2.5);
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
