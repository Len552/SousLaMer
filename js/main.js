// Planète Océan — V2
// Un seul canvas WebGL2. Les vidéos (licence Pexels) sont décodées en niveaux de gris puis
// recolorées dans la palette par les shaders. Le scroll natif pilote une timeline de 7 écrans.
import * as S from './shaders.js?v=3';

const $ = (q) => document.querySelector(q);
const canvas = $('#gl');
const params = new URLSearchParams(location.search);
const SNAP = params.has('s');              // captures : ?s=3.5
const FIXED_T = params.has('t') ? parseFloat(params.get('t')) : null;
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: true, powerPreference: 'high-performance' });
if (!gl) { document.documentElement.classList.add('no-gl'); throw new Error('WebGL2 indisponible'); }

// ------------------------------------------------------------------ outils
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ramp = (a, b, x) => clamp((x - a) / (b - a));
const ss = (a, b, x) => { const t = ramp(a, b, x); return t * t * (3 - 2 * t); };
const win = (a, b, c, d, x) => ss(a, b, x) * (1 - ss(c, d, x));
const lerp = (a, b, t) => a + (b - a) * t;
const hex = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
const C = { ink: hex('#010310'), navy: hex('#081675'), blue: hex('#0021FF'), mist: hex('#86ACFF'), mag: hex('#FF00F6'), lime: hex('#B2FF00'), white: [1, 1, 1] };
const mixc = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const grad = (...stops) => { const f = new Float32Array(15), p = new Float32Array(5); stops.forEach(([c, t], i) => { f.set(c, i * 3); p[i] = t; }); return { f, p }; };

function shader(type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.error(src.split('\n').map((l, i) => (i + 1) + ': ' + l).join('\n')); throw new Error(gl.getShaderInfoLog(s)); }
  return s;
}
function program(vs, fs, attribs = ['aPos']) {
  const p = gl.createProgram();
  gl.attachShader(p, shader(gl.VERTEX_SHADER, vs)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
  attribs.forEach((a, i) => gl.bindAttribLocation(p, i, a));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const cache = {};
  const L = (n) => (n in cache ? cache[n] : (cache[n] = gl.getUniformLocation(p, n)));
  return {
    p, L,
    use() { gl.useProgram(p); return this; },
    f(n, ...v) { const l = L(n); if (l) gl['uniform' + v.length + 'f'](l, ...v); return this; },
    v3(n, a) { const l = L(n); if (l) gl.uniform3fv(l, a); return this; },
    v1(n, a) { const l = L(n); if (l) gl.uniform1fv(l, a); return this; },
    i(n, v) { const l = L(n); if (l) gl.uniform1i(l, v); return this; },
    tex(n, unit, t) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); return this.i(n, unit); },
  };
}

// géométrie : quad unité
const quadBuf = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW);
const quadVao = gl.createVertexArray();
gl.bindVertexArray(quadVao); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

const prg = {
  bg: program(S.quadVS, S.bgFS), layer: program(S.quadVS, S.layerFS), surface: program(S.quadVS, S.surfaceFS),
  ripple: program(S.quadVS, S.rippleFS), text: program(S.quadVS, S.textFS), manta: program(S.quadVS, S.mantaFS),
  rock: program(S.quadVS, S.rockFS), ticket: program(S.ticketVS, S.ticketFS), glint: program(S.quadVS, S.glintFS),
  final: program(S.quadVS, S.finalFS), ocean: program(S.quadVS, S.oceanFS),
  fish: program(S.fishVS, S.fishFS, ['aPos', 'aFish', 'aFish2']),
  dust: program(S.dustVS, S.dustFS, ['aP']),
};

function makeTex(filter = gl.LINEAR, wrap = gl.CLAMP_TO_EDGE) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  return t;
}
const blackTex = makeTex(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));

// ------------------------------------------------------------------ dimensions
let W = 0, H = 0, DPR = 1, RS = 1, CW = 0, CH = 0; // css, ratio, échelle de rendu, canvas px
let sceneTex = null, sceneFbo = null;
let rsAuto = 1;
function resize() {
  W = innerWidth; H = innerHeight; DPR = Math.min(devicePixelRatio || 1, 1.5);
  RS = DPR * rsAuto;
  const maxPx = 2.6e6; if (W * H * RS * RS > maxPx) RS = Math.sqrt(maxPx / (W * H));
  CW = Math.round(W * RS); CH = Math.round(H * RS);
  canvas.width = CW; canvas.height = CH;
  if (!sceneTex) { sceneTex = makeTex(); sceneFbo = gl.createFramebuffer(); }
  gl.bindTexture(gl.TEXTURE_2D, sceneTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, CW, CH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sceneTex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  initOcean();
  initRipple();
  if (fontsReady) buildTexts();
  measurePill();
}

// ------------------------------------------------------------------ océan de l'écran 1 : rendu en sous-résolution (couleur + données)
let oc = null;
function initOcean() {
  const k = 0.62;
  const w = Math.max(2, Math.round(CW * k)), h = Math.max(2, Math.round(CH * k));
  if (!oc) { oc = { col: makeTex(), dat: makeTex(), f: gl.createFramebuffer() }; }
  oc.w = w; oc.h = h;
  gl.bindTexture(gl.TEXTURE_2D, oc.dat); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  for (const t of [oc.col, oc.dat]) { gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); }
  gl.bindTexture(gl.TEXTURE_2D, oc.dat); gl.generateMipmap(gl.TEXTURE_2D);
  gl.bindFramebuffer(gl.FRAMEBUFFER, oc.f);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, oc.col, 0);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, oc.dat, 0);
  gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}
const lin = (c) => c.map((v) => Math.pow(v, 2.2));
const linMix = (a, b, t) => lin(a).map((v, i) => v + (lin(b)[i] - v) * t);
const scl = (c, k) => c.map((v) => v * k);
const OC = {
  zen: scl(lin(hex('#0920f5')), 0.62), mid: scl(linMix(hex('#172ef5'), hex('#445ef6'), 0.5), 0.95),
  hor: linMix(hex('#8eabf9'), [1, 1, 1], 0.12), sun: lin(hex('#f2f5ff')),
  sunDir: (() => { const v = [0.52, 0.36, -0.78], l = Math.hypot(...v); return v.map((x) => x / l); })(),
  top: scl(lin(hex('#6782f7')), 1.3), wmid: scl(lin(hex('#172ef5')), 0.7), bot: scl(lin(hex('#0b1670')), 0.5),
};
const CAM = { h: 1.55, pitch: -0.075, tanF: Math.tan(25 * Math.PI / 180) };
function renderOcean() {
  gl.bindFramebuffer(gl.FRAMEBUFFER, oc.f);
  gl.viewport(0, 0, oc.w, oc.h); gl.disable(gl.BLEND);
  const p = prg.ocean.use();
  p.f('uRect', 0, 0, 1, 1).f('uRot', 0, 0, 0).f('uRes', oc.w, oc.h).f('uTime', time)
    .f('uCamH', CAM.h).f('uPitch', CAM.pitch).f('uTanF', CAM.tanF).f('uAsp', W / H)
    .f('uSkyZen', ...OC.zen).f('uSkyMid', ...OC.mid).f('uSkyHor', ...OC.hor).f('uSunCol', ...OC.sun).f('uSunDir', ...OC.sunDir)
    .f('uColTop', ...OC.top).f('uColMid', ...OC.wmid).f('uColBot', ...OC.bot);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
  gl.bindTexture(gl.TEXTURE_2D, oc.dat); gl.generateMipmap(gl.TEXTURE_2D);
}
// point de la mer sous un pixel de l'écran (pour les ondulations en perspective)
function seaPoint(sx, sy) {
  const nx = sx * 2 - 1, ny = sy * 2 - 1;
  let x = nx * CAM.tanF * (W / H), y = ny * CAM.tanF, z = -1;
  const cp = Math.cos(CAM.pitch), sp = Math.sin(CAM.pitch);
  const ry = y * cp - z * sp, rz = y * sp + z * cp;
  if (ry > -0.004) return null;
  const t = CAM.h / -ry;
  const u = (x * t) / 24 + 0.5, v = (-(rz * t) - 1) / 24;
  return u > 0 && u < 1 && v > 0 && v < 1 ? [u, v, t] : null;
}

// ------------------------------------------------------------------ ondulations (écran 1)
let rip = null;
const hasFloat = !!gl.getExtension('EXT_color_buffer_float');
gl.getExtension('OES_texture_float_linear');
function initRipple() {
  if (!hasFloat) { rip = null; return; }
  const rw = 256, rh = 256;
  if (rip && rip.w === rw && rip.h === rh) return;
  const mk = () => {
    const t = makeTex(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, rw, rh, 0, gl.RGBA, gl.HALF_FLOAT, null);
    const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    return { t, f };
  };
  rip = { w: rw, h: rh, a: mk(), b: mk() };
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) rip = null;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}
const drops = [];
function stepRipple() {
  if (!rip) return;
  gl.viewport(0, 0, rip.w, rip.h); gl.disable(gl.BLEND);
  const p = prg.ripple.use();
  p.f('uRect', 0, 0, 1, 1).f('uRot', 0, 0, 0).f('uRes', rip.w, rip.h).f('uTexel', 1 / rip.w, 1 / rip.h).f('uAsp', 1, 1);
  for (let k = 0; k < 2; k++) {
    const d = drops.shift();
    p.f('uDrop', d ? d[0] : 0, d ? d[1] : 0, d ? d[2] : 0, d ? d[3] : 0);
    p.tex('uPrev', 0, rip.a.t);
    gl.bindFramebuffer(gl.FRAMEBUFFER, rip.b.f);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    [rip.a, rip.b] = [rip.b, rip.a];
  }
  drops.length = Math.min(drops.length, 6);
}

// ------------------------------------------------------------------ vidéos
const VIDS = {
  reef: { range: [0, 2.9], mip: true },
  anemone: { range: [0.9, 3.8], mip: true },
  seahorse: { range: [2.9, 4.8] },
  ray: { range: [4.2, 6.4] },
  jelly: { range: [5.8, 7.8], mip: true },
  rocks: { range: [7.2, 10.5] },
};
const probe = document.createElement('video');
const EXT = probe.canPlayType('video/mp4; codecs="avc1.4D401F"') ? 'mp4' : 'webm';
for (const [name, v] of Object.entries(VIDS)) {
  v.name = name; v.ready = false; v.fresh = false; v.loaded = false; v.w = 16; v.h = 9;
  v.tex = makeTex(v.mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(1));
  const el = document.createElement('video');
  el.muted = true; el.loop = true; el.playsInline = true; el.preload = 'auto'; el.crossOrigin = 'anonymous';
  el.setAttribute('muted', ''); el.setAttribute('playsinline', '');
  v.el = el;
  const onFrame = () => { v.fresh = true; v.ready = true; if (el.requestVideoFrameCallback) el.requestVideoFrameCallback(onFrame); };
  el.addEventListener('loadeddata', () => { v.w = el.videoWidth; v.h = el.videoHeight; v.fresh = true; v.ready = true; if (el.requestVideoFrameCallback) el.requestVideoFrameCallback(onFrame); });
  v.load = () => { if (v.loaded) return; v.loaded = true; el.src = `assets/video/${name}.${EXT}`; el.load(); };
}
function manageVideos(s) {
  for (const v of Object.values(VIDS)) {
    const [a, b] = v.range;
    if (s > a - 1.6 && s < b + 1) v.load();
    const on = s > a - 0.35 && s < b + 0.35 && !document.hidden;
    if (on && v.el.paused && v.loaded) { const p = v.el.play(); if (p) p.catch(() => {}); }
    else if (!on && !v.el.paused) v.el.pause();
    v.on = on;
    if (on && v.ready && (v.fresh || !v.el.requestVideoFrameCallback) && v.el.readyState >= 2) {
      gl.bindTexture(gl.TEXTURE_2D, v.tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, v.el);
      if (v.mip) gl.generateMipmap(gl.TEXTURE_2D);
      v.fresh = false;
    }
  }
}

// ------------------------------------------------------------------ textes rendus en texture
let fontsReady = false;
const TX = {};
function fitSize(table) { for (const [minW, sz] of table) if (W >= minW) return sz; return table[table.length - 1][1]; }
function texFromCanvas(cv) {
  const t = makeTex(gl.LINEAR_MIPMAP_LINEAR);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
  gl.generateMipmap(gl.TEXTURE_2D);
  return t;
}
function textBlock({ text, weight = 700, size = 64, lh = 1.05, maxW = 800, align = 'left', ls = -0.02 }) {
  const sc = Math.min(devicePixelRatio || 1, 2);
  const m = document.createElement('canvas').getContext('2d');
  const font = `${weight} ${size}px Inter`;
  m.font = font; if ('letterSpacing' in m) m.letterSpacing = `${ls * size}px`;
  const words = text.split(' '); const lines = []; let cur = '';
  for (const w of words) { const t = cur ? cur + ' ' + w : w; if (m.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
  lines.push(cur);
  const lw = Math.max(...lines.map((l) => m.measureText(l).width));
  const pad = Math.ceil(size * 0.5);
  const w = Math.ceil(lw + pad * 2), h = Math.ceil(lines.length * size * lh + pad * 2);
  const cv = document.createElement('canvas'); cv.width = Math.ceil(w * sc); cv.height = Math.ceil(h * sc);
  const c = cv.getContext('2d'); c.scale(sc, sc);
  c.font = font; if ('letterSpacing' in c) c.letterSpacing = `${ls * size}px`;
  c.fillStyle = '#fff'; c.textBaseline = 'middle'; c.textAlign = align;
  lines.forEach((l, i) => c.fillText(l, align === 'right' ? w - pad : pad, pad + (i + 0.5) * size * lh + size * 0.02));
  if (TX._old) TX._old.push(cv);
  return { tex: texFromCanvas(cv), w, h, pad, lines: lines.length };
}
function titleTexture() {
  // titre plein écran, sous la surface de l'eau (écran 1)
  const sc = Math.min(devicePixelRatio || 1, 1.5);
  const cv = document.createElement('canvas'); cv.width = Math.round(W * sc); cv.height = Math.round(H * sc);
  const c = cv.getContext('2d'); c.scale(sc, sc);
  const size = fitSize([[1600, 160], [1200, 128], [900, 96], [600, 72], [0, 48]]);
  const sub = fitSize([[1200, 24], [600, 20], [0, 16]]);
  c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = `700 ${size}px Inter`; if ('letterSpacing' in c) c.letterSpacing = `${-0.03 * size}px`;
  let tw = c.measureText('PLANÈTE OCÉAN').width;
  if (tw > W * 0.9) { const k = (W * 0.9) / tw; c.font = `700 ${Math.floor(size * k / 4) * 4}px Inter`; }
  const cy = H * 0.64;
  c.fillText('PLANÈTE OCÉAN', W / 2, cy - sub * 0.6);
  c.font = `300 ${sub}px Inter`; if ('letterSpacing' in c) c.letterSpacing = `${0.02 * sub}px`;
  c.fillText("plongez dans l'expérience", W / 2, cy + size * 0.5 + sub * 0.9);
  return texFromCanvas(cv);
}
function ticketTexture() {
  const sc = 2, w = 560, h = 248, pad = 24;
  const cv = document.createElement('canvas'); cv.width = (w + pad * 2) * sc; cv.height = (h + pad * 2) * sc;
  const c = cv.getContext('2d'); c.scale(sc, sc); c.translate(pad, pad);
  const path = () => { c.beginPath(); c.roundRect(0, 0, w, h, 16); };
  // halo bioluminescent
  c.save(); c.shadowColor = 'rgba(134,172,255,.55)'; c.shadowBlur = 22; path(); c.fillStyle = 'rgba(8,22,117,1)'; c.fill(); c.restore();
  const g = c.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#081675'); g.addColorStop(0.55, '#0b1fb8'); g.addColorStop(1, '#0021FF');
  path(); c.fillStyle = g; c.fill();
  // texture fine (lignes de garde)
  c.save(); path(); c.clip(); c.globalAlpha = 0.07; c.strokeStyle = '#86ACFF'; c.lineWidth = 1;
  for (let i = -h; i < w; i += 7) { c.beginPath(); c.moveTo(i, h); c.bezierCurveTo(i + 40, h * 0.6, i + 10, h * 0.3, i + 60, 0); c.stroke(); }
  c.restore();
  path(); c.strokeStyle = 'rgba(134,172,255,.55)'; c.lineWidth = 1; c.stroke();
  // talon détachable
  const sx = w * 0.72;
  c.save(); c.setLineDash([4, 6]); c.strokeStyle = 'rgba(134,172,255,.7)'; c.beginPath(); c.moveTo(sx, 18); c.lineTo(sx, h - 18); c.stroke(); c.restore();
  c.save(); c.globalCompositeOperation = 'destination-out';
  c.beginPath(); c.arc(sx, 0, 12, 0, Math.PI * 2); c.arc(sx, h, 12, 0, Math.PI * 2); c.fill(); c.restore();
  const ls = (px, k) => { if ('letterSpacing' in c) c.letterSpacing = `${k * px}px`; };
  c.fillStyle = '#86ACFF'; c.font = '500 12px Inter'; ls(12, 0.16); c.textBaseline = 'alphabetic';
  c.fillText("BILLET D'ENTRÉE", 28, 40);
  c.fillStyle = '#fff'; c.font = '700 48px Inter'; ls(48, -0.03); c.fillText('PLANÈTE', 26, 100); c.fillText('OCÉAN', 26, 148);
  c.font = '300 16px Inter'; ls(16, 0); c.fillStyle = 'rgba(255,255,255,.8)'; c.fillText('Exposition immersive', 28, 184);
  c.fillStyle = '#B2FF00'; c.beginPath(); c.roundRect(28, 204, 112, 24, 12); c.fill();
  c.fillStyle = '#010310'; c.font = '500 12px Inter'; ls(12, 0.08); c.fillText('RÉSERVER', 46, 220);
  c.save(); c.translate(sx + (w - sx) / 2 + 6, h / 2); c.rotate(-Math.PI / 2); c.textAlign = 'center';
  c.fillStyle = '#fff'; c.font = '700 24px Inter'; ls(24, 0.04); c.fillText('ENTRÉE', 0, -8);
  c.fillStyle = '#86ACFF'; c.font = '500 12px Inter'; ls(12, 0.16); c.fillText('N° 000 360', 0, 18);
  c.restore();
  c.fillStyle = '#B2FF00'; c.fillRect(sx + 20, h - 6, w - sx - 40, 2);
  return { tex: texFromCanvas(cv), aspect: (w + pad * 2) / (h + pad * 2), padX: pad / (w + pad * 2), padY: pad / (h + pad * 2) };
}
function buildTexts() {
  for (const k of Object.keys(TX)) { const t = TX[k]; if (t && t.tex) gl.deleteTexture(t.tex); else if (t instanceof WebGLTexture) gl.deleteTexture(t); }
  const narrow = W < 700;
  TX.title = titleTexture();
  TX.t2 = textBlock({ text: "Vivez l'océan de l'intérieur", weight: 700, size: fitSize([[1400, 96], [900, 80], [600, 64], [0, 40]]), maxW: fitSize([[1400, 640], [900, 540], [600, 440], [0, W * 0.8]]) });
  TX.t3 = textBlock({ text: 'Un voyage entre émerveillement et découverte, qui révèle toute la richesse des océans et invite aussi à prendre conscience de leur fragilité.', weight: 500, size: fitSize([[1400, 40], [900, 32], [600, 24], [0, 20]]), lh: 1.25, ls: -0.01, maxW: narrow ? W * 0.82 : W * 0.4 });
  const s4 = fitSize([[1400, 80], [900, 64], [600, 48], [0, 32]]);
  const m4 = narrow ? W * 0.84 : W * 0.46;
  TX.t4a = textBlock({ text: 'Les géants des mers, grandeur nature', weight: 700, size: s4, maxW: m4 });
  TX.t4b = textBlock({ text: 'Un voyage spectaculaire à 360°', weight: 700, size: s4, maxW: m4 });
  TX.t5 = textBlock({ text: 'Des effets scénographiques renforçant l’immersion', weight: 700, size: fitSize([[1400, 64], [900, 56], [600, 40], [0, 32]]), maxW: narrow ? W * 0.8 : Math.min(W * 0.5, 720) });
  TX.ticket = ticketTexture();
}

// ------------------------------------------------------------------ poissons lumineux
const NF = 44;
const fishData = new Float32Array(NF * 8);
const fish = [];
for (let i = 0; i < NF; i++) fish.push({ x: Math.random(), y: Math.random() * 0.4, vx: 0, vy: 0, tx: 0, ty: 0, sz: 9 + Math.random() * 9, ph: Math.random() * 6.28, col: Math.random() < 0.6 ? 0 : (Math.random() < 0.7 ? 1 : 2), sp: 70 + Math.random() * 70, t: 0, init: false });
const fishBuf = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, fishBuf); gl.bufferData(gl.ARRAY_BUFFER, fishData.byteLength, gl.DYNAMIC_DRAW);
function fishVao(offset) {
  const v = gl.createVertexArray(); gl.bindVertexArray(v);
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, fishBuf);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, offset); gl.vertexAttribDivisor(1, 1);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, offset + 16); gl.vertexAttribDivisor(2, 1);
  return v;
}
const fishVaoBack = fishVao(0), fishVaoFront = fishVao((NF / 2) * 32);
function pickTarget(f) {
  // zones d'algues : bas et côtés de l'écran
  const r = Math.random();
  if (r < 0.5) { f.tx = Math.random() * W; f.ty = H * (0.04 + Math.random() * 0.3); }
  else if (r < 0.75) { f.tx = W * (0.02 + Math.random() * 0.2); f.ty = H * (0.1 + Math.random() * 0.75); }
  else { f.tx = W * (0.78 + Math.random() * 0.2); f.ty = H * (0.1 + Math.random() * 0.75); }
}
function updateFish(dt, time, camDy, flee, mouse) {
  for (let i = 0; i < NF; i++) {
    const f = fish[i];
    if (!f.init) { f.init = true; pickTarget(f); f.x = f.tx; f.y = f.ty - H * 0.5; }
    f.y += camDy; f.ty += camDy;
    let ax = f.tx - f.x, ay = f.ty - f.y; const d = Math.hypot(ax, ay) + 1e-3;
    if (d < 40 || f.ty > H * 1.4 || Math.random() < dt * 0.08) pickTarget(f);
    ax /= d; ay /= d;
    // nage frétillante
    ax += Math.sin(time * 2.3 + f.ph) * 0.6; ay += Math.cos(time * 1.7 + f.ph * 1.3) * 0.6;
    let spd = f.sp;
    if (flee.w > 0) {  // fuite vers l'extérieur
      const dx = f.x - flee.x, dy = f.y - flee.y, dd = Math.hypot(dx, dy) + 1e-3;
      ax += (dx / dd) * 6 * flee.w; ay += (dy / dd) * 6 * flee.w; spd *= 1 + 3 * flee.w;
    }
    if (mouse.on) {
      const dx = f.x - mouse.x, dy = f.y - mouse.y, dd = Math.hypot(dx, dy) + 1e-3;
      if (dd < 140) { const k = (1 - dd / 140) * 8; ax += (dx / dd) * k; ay += (dy / dd) * k; spd *= 1 + (1 - dd / 140) * 2; }
    }
    const al = Math.hypot(ax, ay) + 1e-3;
    const k = 1 - Math.exp(-dt * 3);
    f.vx = lerp(f.vx, (ax / al) * spd, k); f.vy = lerp(f.vy, (ay / al) * spd, k);
    f.x += f.vx * dt; f.y += f.vy * dt;
    const o = i * 8;
    fishData[o] = f.x * RS; fishData[o + 1] = f.y * RS; fishData[o + 2] = f.vx; fishData[o + 3] = f.vy;
    fishData[o + 4] = f.sz * RS; fishData[o + 5] = f.ph; fishData[o + 6] = f.col; fishData[o + 7] = 1;
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, fishBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, fishData);
}

// ------------------------------------------------------------------ particules (neige marine, plancton)
const ND = 700;
const dustArr = new Float32Array(ND * 4);
for (let i = 0; i < ND; i++) { dustArr[i * 4] = Math.random(); dustArr[i * 4 + 1] = Math.random(); dustArr[i * 4 + 2] = Math.pow(Math.random(), 1.6); dustArr[i * 4 + 3] = Math.random(); }
const dustVao = gl.createVertexArray(); gl.bindVertexArray(dustVao);
const dustBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, dustBuf); gl.bufferData(gl.ARRAY_BUFFER, dustArr, gl.STATIC_DRAW);
gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
gl.bindVertexArray(quadVao);

// ------------------------------------------------------------------ interactions
const mouse = { x: -1e4, y: -1e4, on: false, px: -1e4, py: -1e4, ux: 0.5, uy: 0.5 };
addEventListener('pointermove', (e) => {
  mouse.x = e.clientX; mouse.y = H - e.clientY; mouse.on = true;
  const dx = mouse.x - mouse.px, dy = mouse.y - mouse.py, d = Math.hypot(dx, dy);
  if (d > 6 && curS < 1.2) {
    const q = seaPoint(mouse.x / W, mouse.y / H);
    if (q && mouse.px > -1e3) drops.push([q[0], q[1], clamp(0.012 + q[2] * 0.0012, 0.012, 0.03), clamp(d / 260, 0.05, 0.35)]);
    mouse.px = mouse.x; mouse.py = mouse.y;
  }
}, { passive: true });
addEventListener('pointerdown', (e) => { const q = curS < 1.2 && seaPoint(e.clientX / W, 1 - e.clientY / H); if (q) drops.push([q[0], q[1], 0.03, 0.9]); }, { passive: true });
document.addEventListener('pointerleave', () => { mouse.on = false; });
let ticketHit = false;
addEventListener('click', () => { if (ticketHit) $('#infos').scrollIntoView({ behavior: 'smooth' }); });

let pill = [0, 0, 0, 0];
function measurePill() {
  const r = $('.pill').getBoundingClientRect();
  pill = [r.left * RS, (H - r.bottom) * RS, r.width * RS, r.height * RS];
}

// ------------------------------------------------------------------ scroll
let targetS = 0, curS = SNAP ? parseFloat(params.get('s')) : 0;
const spacer = $('#spacer');
function readScroll() { targetS = scrollY / H; }
addEventListener('scroll', readScroll, { passive: true });
if (SNAP) { targetS = curS; }

// ------------------------------------------------------------------ rendu d'un calque
const vidAspect = (v) => v.w / v.h;
function cover(va, w, h, zoom = 1, fx = 0.5, fy = 0.5) {
  const qa = w / h; let sx, sy;
  if (qa > va) { sx = 1; sy = va / qa; } else { sx = qa / va; sy = 1; }
  sx /= zoom; sy /= zoom;
  return [fx - sx * 0.5 + (0.5 - fx) * 0, fy - sy * 0.5, sx, sy].map((v, i) => (i < 2 ? v : v));
}
const DEF = { rot: 0, pivot: [0.5, 0.5], lv: [0, 1, 1], key: [0, 0], edge: [0, 0, 0, 0], opacity: 1, lod: 0, warp: 0, glow: 0, mouse: 0, mouseR: 0.12, echo: [0, 0, 0, 0], hole: [0, 0, 0, 0], add: [0, 0, 0] };
function drawLayer(tex, g, o) {
  o = Object.assign({}, DEF, o);
  if (o.opacity <= 0.003) return;
  const p = prg.layer.use();
  const rx = (o.cx - o.w / 2) / W, ry = (o.cy - o.h / 2) / H;
  p.f('uRect', rx, ry, o.w / W, o.h / H).f('uRot', o.pivot[0], o.pivot[1], o.rot).f('uRes', CW, CH).f('uTime', time);
  p.f('uUV', ...o.uv).v3('uC', g.f).v1('uPos', g.p).f('uLv', ...o.lv).f('uKey', ...o.key).f('uEdge', ...o.edge);
  p.f('uOpacity', o.opacity).f('uLod', o.lod).f('uWarp', o.warp).f('uGlow', o.glow);
  p.f('uMouse', mouse.x / W, mouse.y / H, o.mouseR, mouse.on ? o.mouse : 0).f('uEcho', ...o.echo).f('uHole', ...o.hole).f('uAdd', ...o.add);
  p.tex('uTex', 0, tex);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
}
function drawText(t, o) {
  if (!t || o.opacity <= 0.003) return;
  const p = prg.text.use();
  // o.x, o.y : coin haut-gauche du bloc de texte (css px, y vers le bas depuis le haut) ; le padding est compensé
  const x = o.x - t.pad, yTop = o.y - t.pad;
  p.f('uRect', x / W, (H - yTop - t.h) / H, t.w / W, t.h / H).f('uRot', 0, 0, 0).f('uRes', CW, CH).f('uTime', time);
  p.f('uOpacity', o.opacity).f('uReveal', o.reveal ?? 1).f('uWarp', o.warp ?? 0.15).f('uSplit', o.split ?? 0).f('uSplitDir', o.splitDir ?? 0);
  p.f('uMouse', mouse.x / W, mouse.y / H, 0.08, mouse.on ? 1 : 0).f('uGlowCol', ...(o.glowCol || C.mist)).f('uGlow', o.glow ?? 0.25);
  p.tex('uTex', 0, t.tex);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
}

// gradients de palette par matière
const G = {
  reef: grad([C.ink, 0], [C.navy, 0.28], [C.blue, 0.55], [C.mist, 0.82], [mixc(C.mist, C.white, 0.5), 1]),
  anemone: grad([C.ink, 0], [mixc(C.ink, C.mag, 0.25), 0.25], [C.mag, 0.6], [mixc(C.mag, C.white, 0.35), 0.85], [mixc(C.mist, C.white, 0.5), 1]),
  forestBack: grad([C.ink, 0], [C.navy, 0.3], [mixc(C.navy, C.mag, 0.5), 0.6], [C.mag, 0.85], [C.mag, 1]),
  seahorse: grad([C.ink, 0], [C.navy, 0.2], [C.blue, 0.45], [mixc(C.blue, C.lime, 0.55), 0.72], [C.lime, 1]),
  ray: grad([C.ink, 0], [C.ink, 0.15], [C.navy, 0.42], [C.blue, 0.72], [C.mist, 1]),
  jelly: grad([C.ink, 0], [mixc(C.ink, C.navy, 0.6), 0.1], [C.blue, 0.35], [C.mist, 0.72], [mixc(C.mist, C.white, 0.7), 1]),
  rocks: grad([C.ink, 0], [C.ink, 0.12], [C.navy, 0.45], [mixc(C.navy, C.blue, 0.5), 0.75], [C.mist, 1]),
};

// ------------------------------------------------------------------ boucle
let time = 0, last = performance.now(), frames = 0, slowAcc = 0;
let echoT = -10, echoArmed = true, lastEchoCheck = 0;
let hoverTicket = 0, swingV = 0, swing = 0, prevS = curS;
const hint = $('#hint'), infos = $('#infos');

function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (now - last) / 1000); last = now;
  time = FIXED_T !== null ? FIXED_T : time + dt;
  // adaptation de la résolution si la machine peine
  if (!SNAP) { slowAcc = dt > 0.026 ? slowAcc + dt : Math.max(0, slowAcc - dt * 0.5); if (slowAcc > 2 && rsAuto > 0.6) { rsAuto -= 0.15; slowAcc = 0; resize(); } }
  curS = SNAP ? targetS : lerp(curS, targetS, 1 - Math.exp(-dt * (REDUCED ? 30 : 9)));
  if (Math.abs(curS - targetS) < 1e-4) curS = targetS;
  const s = curS;
  const ds = s - prevS; prevS = s;
  manageVideos(s);
  hint.classList.toggle('off', s > 0.08);
  infos.classList.toggle('in', s > 9.25);

  // écran 1 : la caméra s'approche de l'eau, puis la ligne d'eau traverse l'objectif
  const descend = ss(0.08, 0.8, s);
  CAM.h = lerp(1.55, 0.16, descend) + (REDUCED ? 0 : Math.sin(time * 0.6) * 0.035 * (1 - descend));
  CAM.pitch = lerp(-0.075, -0.03, descend);
  if (s < 1.35) { stepRipple(); renderOcean(); }
  gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
  gl.viewport(0, 0, CW, CH);
  gl.disable(gl.BLEND);
  gl.bindVertexArray(quadVao);

  const depth = clamp(s / 9.4);
  const light = 1 - ss(0.05, 0.95, depth) * 0.93;
  prg.bg.use().f('uRect', 0, 0, 1, 1).f('uRot', 0, 0, 0).f('uRes', CW, CH).f('uTime', time).f('uDepth', depth).f('uLight', light).f('uCam', s);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const V = VIDS;
  const mx = mouse.x / W, my = mouse.y / H;

  // ---------------- récif (sous la ligne d'eau, puis fond lointain de l'écran 2)
  if (V.reef.ready) {
    const op = win(0.15, 0.4, 2.2, 2.9, s);
    const sink = ss(0.25, 2.6, s);
    drawLayer(V.reef.tex, G.reef, {
      cx: W / 2, cy: H / 2 + sink * H * 0.35, w: W * 1.1, h: H * (1.12 + sink * 0.75),
      uv: cover(vidAspect(V.reef), W * 1.1, H * (1.12 + sink * 0.75), 1.0, 0.5, 0.62),
      lv: [0.05 + sink * 0.1, lerp(0.7, 1.45, sink), lerp(0.85, 1.6, sink)], opacity: op, lod: sink * 3.2, warp: 1.2,
      glow: 0.22 * (1 - sink),
    });
  }

  // ---------------- forêt d'algues (transition 2/3) — 3 profondeurs en défilement vertical
  const forest = win(2.15, 2.6, 3.3, 3.75, s);
  if (V.anemone.ready && forest > 0) {
    const va = vidAspect(V.anemone);
    const layers = [
      { z: 0.35, op: 0.55, lod: 2.2, g: G.forestBack, lv: [0.1, 1.2, 1.4], k: 0.9 },
      { z: 0.7, op: 0.85, lod: 0.8, g: G.anemone, lv: [0.08, 1.05, 1.2], k: 1.5 },
    ];
    for (const [li, L] of layers.entries()) {
      const th = H * (li ? 1.25 : 0.95), tw = W * (li ? 1.15 : 0.9);
      const off = ((s - 2.15) * L.k * H * 0.85) % (th * 0.7 * 2);
      for (let k = -1; k < 3; k++) {
        const flip = (k + 2) % 2;
        const uv = cover(va, tw, th, 1.05, li ? 0.35 : 0.65, 0.5);
        if (flip) { uv[0] += uv[2]; uv[2] = -uv[2]; }
        drawLayer(V.anemone.tex, L.g, { cx: W / 2 + (flip ? 1 : -1) * W * 0.04, cy: -th * 0.5 + k * th * 0.7 + off, w: tw, h: th, uv, lv: L.lv, key: [0.12, 0.42], edge: [0.12, 0.12, 0.32, 0.32], opacity: forest * L.op, lod: L.lod, warp: 0.6, mouse: 1, mouseR: 0.1 });
      }
    }
  }

  // ---------------- poissons (derrière les algues)
  const fishVis = win(1.1, 1.55, 3.3, 3.9, s);
  const echoAge = time - echoT;
  const flee = { x: W * 0.5, y: H * 0.5, w: echoAge < 2.6 ? Math.sin(Math.PI * clamp(echoAge / 2.6)) : 0 };
  if (fishVis > 0) updateFish(dt, time, ds * H * 0.9, flee, mouse);
  const drawFish = (vao) => {
    if (fishVis <= 0) return;
    prg.fish.use().f('uRes', CW, CH).f('uTime', time).f('uOpacity', fishVis);
    gl.bindVertexArray(vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, NF / 2); gl.bindVertexArray(quadVao);
  };
  drawFish(fishVaoBack);

  // ---------------- algues magenta (écran 2) : entrent par le bas et par les côtés
  const enter = ss(1.0, 1.75, s);
  const algae = enter * (1 - ss(3.2, 3.7, s));
  if (V.anemone.ready && algae > 0) {
    const va = vidAspect(V.anemone);
    const rise = ss(2.3, 3.6, s) * H * 1.3;                     // la descente reprend : les algues remontent
    const echo = [0.5, 0.5, echoAge * 0.55, echoAge < 3 ? (1 - echoAge / 3) * 1.4 : 0];
    const base = { key: [0.1, 0.38], lv: [0.06, 0.95, 1.15], warp: 0.7, mouse: 1, mouseR: 0.13, echo, glow: 0.05 };
    // bas
    const bh = H * 0.62;
    let uv = cover(va, W * 1.2, bh, 1, 0.5, 0.25);
    drawLayer(V.anemone.tex, G.anemone, Object.assign({}, base, { cx: W / 2, cy: -bh / 2 + enter * bh * 0.98 + rise, w: W * 1.2, h: bh, uv, edge: [0.06, 0.06, ss(2.25, 2.6, s) * 0.45, 0.55], opacity: algae }));
    // côtés : le même champ d'anémones, pivoté, pousse vers le centre
    const sw = Math.max(W * 0.3, 260), sh = H * 1.25;
    for (const side of [-1, 1]) {
      uv = cover(va, sh, sw, 1.2, side < 0 ? 0.3 : 0.7, 0.3);
      const cx = side < 0 ? -sw / 2 + enter * sw * 0.92 : W + sw / 2 - enter * sw * 0.92;
      drawLayer(V.anemone.tex, G.anemone, Object.assign({}, base, {
        cx, cy: H * 0.5 + rise * 1.1, w: sh, h: sw, rot: side < 0 ? -Math.PI / 2 : Math.PI / 2,
        uv, edge: [0.3, 0.3, 0.0, 0.6], opacity: algae * 0.95,
      }));
    }
  }

  // ---------------- texte écran 2 — au milieu des algues
  if (TX.t2) {
    const rv = ramp(1.45, 1.85, s);
    const op = win(1.4, 1.6, 2.45, 2.75, s);
    if (rv >= 1 && echoArmed && op > 0.9) { echoT = time; echoArmed = false; }
    if (s < 1.35) echoArmed = true;
    if (!echoArmed && echoAge > 4.2 && op > 0.9) echoT = time;     // l'écho se répète doucement
    const t = TX.t2;
    const y = H * 0.5 - (t.h - t.pad * 2) / 2 - ss(2.3, 2.9, s) * H * 0.5;
    drawText(t, { x: W / 2 - (t.w - t.pad * 2) / 2, y, opacity: op, reveal: rv, glow: 0.35 + (echoAge < 1.5 ? (1 - echoAge / 1.5) : 0), glowCol: C.mag });
  }
  drawFish(fishVaoFront);

  // ---------------- écran 3 : branche et hippocampe à droite, texte en parallaxe à gauche
  const sea = win(3.05, 3.6, 4.45, 4.95, s);
  if (V.seahorse.ready && sea > 0) {
    const hh = H * 1.08, ww = hh * (vidAspect(V.seahorse) / 0.78);
    const narrow = W < 700;
    const cy = H * 0.5 - (1 - ss(3.0, 3.75, s)) * H * 0.9 + ss(4.35, 5.0, s) * H * 1.1 + (s - 3.9) * H * 0.08;
    drawLayer(V.seahorse.tex, G.seahorse, {
      cx: narrow ? W * 0.62 : W * 0.74, cy, w: ww, h: hh, rot: Math.sin(time * 0.55) * 0.022 + Math.sin(time * 0.31) * 0.012, pivot: [0.5, 0.0],
      uv: [0, 0.22, 1, 0.78], key: [0.1, 0.32], lv: [0.05, 0.92, 1.05], edge: [0.35, 0.3, 0.32, 0.18],
      opacity: sea * (narrow ? 0.55 : 1), warp: 0.5, mouse: 0.8, mouseR: 0.1, glow: 0.12 * light + 0.04,
    });
  }
  if (TX.t3) {
    const t = TX.t3, narrow = W < 700;
    const prog = ramp(3.25, 4.8, s);
    const y = lerp(H * 0.95, H * 0.05 - (t.h - 2 * t.pad) * 0.6, prog);
    drawText(t, { x: narrow ? W * 0.08 : W * 0.08, y, opacity: win(3.3, 3.55, 4.4, 4.75, s), reveal: ramp(3.3, 3.7, s), glow: 0.18 });
  }

  // ---------------- écran 4 : raies manta, plancton, derniers rayons
  const rayVis = win(4.35, 4.85, 5.95, 6.4, s);
  if (V.ray.ready && rayVis > 0) {
    drawLayer(V.ray.tex, G.ray, {
      cx: W / 2, cy: H / 2 + (1 - ss(4.3, 5.0, s)) * -H * 0.4, w: W * 1.08, h: H * 1.08, uv: cover(vidAspect(V.ray), W, H, 1.0, 0.5, 0.55),
      lv: [0.04, 1.0 + ss(4.8, 6.2, s) * 0.5, 1.15 + ss(4.8, 6.2, s) * 0.6], opacity: rayVis * 0.95, warp: 0.4, glow: 0.05,
    });
  }
  const mantaVis = win(4.35, 4.75, 5.95, 6.35, s);
  const fogCol = mixc(mixc(C.navy, C.blue, 0.25), C.ink, ss(0.4, 0.75, depth));
  const textRayX = { split: 2, done: false };
  if (mantaVis > 0) {
    const approach = ss(4.35, 5.05, s);
    const school = [
      [0.18, 0.72, 0.15, 0.2, 0.1], [0.62, 0.82, 0.3, -0.1, 1.7], [0.82, 0.58, 0.2, 0.25, 2.9],
      [0.36, 0.9, 0.08, 0.05, 4.1], [0.5, 0.64, 0.45, 0.1, 0.6], [0.92, 0.86, 0.1, -0.2, 3.3],
    ];
    const p = prg.manta.use();
    p.f('uRes', CW, CH).f('uTime', time).f('uLight', light).f('uFogCol', ...fogCol).f('uSoft', 0.0);
    for (const [bx, by, z, hd, ph] of school) {
      const sc = H * (0.16 + z * 0.55) * lerp(0.15, 1, approach);
      const drift = (s - 4.35) * 0.08 + time * 0.006;
      const cx = (bx + Math.sin(hd + 1.57) * drift * -0.4) * W;
      const cy = (lerp(0.55, by, approach) + drift * 0.35) * H;
      p.f('uRect', (cx - sc / 2) / W, (cy - sc / 2) / H, sc / W, sc / H).f('uRot', 0.5, 0.5, hd).f('uPhase', ph)
        .f('uFog', clamp(0.85 - z * 1.1 + (1 - approach) * 0.4, 0, 0.95)).f('uOpacity', mantaVis);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
  }
  // textes de l'écran 4, puis la grande raie qui passe devant et les échange
  const hero = ramp(5.15, 5.85, s);
  const heroX = lerp(1.7, -0.9, hero) * W;
  if (TX.t4a) {
    const op = win(4.85, 5.05, 5.95, 6.2, s);
    const t = TX.t4a, tb = TX.t4b, narrow = W < 700;
    const x = narrow ? W * 0.08 : W * 0.07, y = H * 0.5 - (t.h - t.pad * 2) / 2;
    const split = heroX / W;
    drawText(t, { x, y, opacity: op, reveal: ramp(4.85, 5.15, s), split, splitDir: -1 });
    drawText(tb, { x, y: H * 0.5 - (tb.h - tb.pad * 2) / 2, opacity: op, reveal: 1, split, splitDir: 1, glow: 0.3, glowCol: C.lime });
  }
  if (hero > 0 && hero < 1) {
    const sc = H * 2.1;
    const p = prg.manta.use();
    p.f('uRes', CW, CH).f('uTime', time * 0.8).f('uLight', light * 1.3).f('uFogCol', ...fogCol).f('uFog', 0.0).f('uOpacity', 1).f('uPhase', 0.3).f('uSoft', 0.05)
      .f('uRect', (heroX - sc / 2) / W, (H * 0.52 - sc / 2) / H, sc / W, sc / H).f('uRot', 0.5, 0.5, Math.PI / 2 + 0.12);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  // ---------------- transition 4/5 et écran 5 : banc de méduses bleu électrique
  const jVis = win(5.95, 6.15, 7.45, 7.8, s);
  if (V.jelly.ready && jVis > 0) {
    const va = vidAspect(V.jelly);
    const dash = ramp(5.95, 6.45, s);
    // traversée : une couche très proche passe en zoom rapide
    if (dash < 1) {
      const z = lerp(0.9, 4.5, dash * dash);
      drawLayer(V.jelly.tex, G.jelly, { cx: W / 2, cy: H / 2, w: W, h: H, uv: cover(va, W, H, z, 0.55, 0.45), lv: [0.06, 0.8, 0.9], opacity: jVis * (1 - dash) * 1.2, lod: dash * 3, glow: 0.15 });
    }
    // banc serré puis écartement soudain
    const part = ss(6.7, 6.95, s);
    const hole = [0.5, 0.5, part * (W < 700 ? 0.3 : 0.36), 1];
    const jop = jVis * ss(6.05, 6.4, s);
    const tight = ss(6.15, 6.7, s);
    // second banc, plus lointain, inversé : les méduses se resserrent
    let uv2 = cover(va, W, H, 1.6, 0.35, 0.55); uv2[0] += uv2[2]; uv2[2] = -uv2[2]; uv2[1] += Math.sin(time * 0.05) * 0.02;
    drawLayer(V.jelly.tex, G.jelly, { cx: W / 2, cy: H / 2, w: W, h: H, uv: uv2, lv: [0.08, 1.1, 1.1], opacity: jop * 0.6 * tight, lod: 1.6, glow: 0.05, hole, warp: 0.3 });
    const uv = cover(va, W, H, 1.0, 0.5, 0.5);
    drawLayer(V.jelly.tex, G.jelly, {
      cx: W / 2, cy: H / 2, w: W, h: H, uv, lv: [0.07, 0.78, 0.95], opacity: jop, lod: 0.3, glow: 0.12,
      hole, mouse: 0.6, mouseR: 0.1, warp: 0.3,
    });
  }
  if (TX.t5) {
    const t = TX.t5;
    const op = win(6.75, 6.95, 7.45, 7.7, s);
    drawText(t, { x: W / 2 - (t.w - t.pad * 2) / 2, y: H * 0.5 - (t.h - t.pad * 2) / 2 - ss(7.3, 7.8, s) * H * 0.3, opacity: op, reveal: ramp(6.8, 7.05, s), glow: 0.5, glowCol: C.blue });
  }

  // ---------------- écrans 6 et 7 : rochers, lueur, billet
  const rockVis = ss(7.35, 7.75, s);
  let tk = null;
  if (V.rocks.ready && rockVis > 0) {
    const adv = ss(7.6, 8.7, s);
    const end = ss(9.0, 10.0, s);
    const z = 1 + adv * 0.75 + end * 0.9;
    drawLayer(V.rocks.tex, G.rocks, {
      cx: W / 2, cy: H / 2 + end * H * 0.35, w: W * 1.05, h: H * 1.05, uv: cover(vidAspect(V.rocks), W, H, z, 0.5, 0.55),
      lv: [0.02, lerp(0.75, 2.2, end), lerp(0.95, 1.9, end)], opacity: rockVis, glow: 0.04 * (1 - end), warp: 0.25, lod: 0,
    });
  }
  if (rockVis > 0) {
    const adv = ss(7.6, 8.7, s);
    const end = ss(9.0, 10.0, s);
    const gx = W * 0.5, gy = H * 0.47;
    // lueur lointaine
    const gOp = win(7.55, 7.85, 8.25, 8.6, s);
    if (gOp > 0) {
      const gs = lerp(90, 420, adv) * (W < 700 ? 0.7 : 1);
      prg.glint.use().f('uRect', (gx - gs / 2) / W, (gy - gs / 2) / H, gs / W, gs / H).f('uRot', 0, 0, 0).f('uRes', CW, CH).f('uTime', time).f('uOpacity', gOp);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
    // billet coincé sous un rocher
    const tOp = ss(8.1, 8.55, s) * (1 - ss(9.6, 10.0, s));
    if (tOp > 0 && TX.ticket) {
      const grow = lerp(0.25, 1, ss(8.05, 8.75, s));
      const tw = Math.min(W * (W < 700 ? 0.82 : 0.4), 600) * grow;
      const th = tw / TX.ticket.aspect;
      const tcx = gx, tcy = gy - th * 0.18 + end * H * 1.1;
      // survol
      const inside = mouse.on && Math.abs(mouse.x - tcx) < tw * 0.5 && Math.abs(mouse.y - tcy) < th * 0.5 && tOp > 0.6;
      ticketHit = inside; document.body.classList.toggle('hover-ticket', inside);
      hoverTicket = lerp(hoverTicket, inside ? 1 : 0, 1 - Math.exp(-dt * 6));
      // balancement : petit pendule amorti relancé par le courant et le survol
      const force = Math.sin(time * 0.9) * 0.6 + Math.sin(time * 0.37) * 0.4;
      swingV += (-swing * 6 + force * 0.08 - swingV * 1.2) * dt + (inside ? (mouse.x - tcx) / tw * 0.02 * dt * 60 * 0.05 : 0);
      swing += swingV * dt * 4;
      const lx = inside ? (mouse.x - tcx) / tw : 0, ly = inside ? (mouse.y - tcy) / th : 0;
      tk = { tcx, tcy, tw, th };
      const p = prg.ticket.use();
      p.f('uRect', (tcx - tw / 2) / W, (tcy - th / 2) / H, tw / W, th / H).f('uRes', CW, CH).f('uPivot', 0.5, 0.92)
        .f('uTilt', -ly * 0.35 * hoverTicket, lx * 0.45 * hoverTicket, swing * 0.06 + 0.015 + hoverTicket * lx * -0.04)
        .f('uTime', time).f('uOpacity', tOp).f('uHover', hoverTicket).f('uLight', 0.6 + light).f('uM', lx * 0.5 + 0.5, ly * 0.5 + 0.5);
      p.tex('uTex', 0, TX.ticket.tex);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      // rochers qui le coincent
      const rp = prg.rock.use();
      rp.f('uRes', CW, CH).f('uTime', time).f('uLight', 0.55 + light * 2).f('uOpacity', tOp);
      const rocks = [[-0.18, 0.48, 1.25, 0.62, 3.1], [0.36, 0.44, 0.8, 0.5, 7.7]];
      for (const [ox, oy, rw, rh, seed] of rocks) {
        const w2 = tw * rw, h2 = tw * rh;
        rp.f('uRect', (tcx + ox * tw - w2 / 2) / W, (tcy + th * oy + h2 * 0.32 - h2 / 2) / H, w2 / W, h2 / H).f('uRot', 0, 0, 0).f('uSeed', seed);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
    }
  }
  if (!tk) { ticketHit = false; document.body.classList.remove('hover-ticket'); }

  // ---------------- neige marine et plancton (le mouvement vertical traduit la descente)
  {
    const p = prg.dust.use();
    p.f('uRes', CW, CH).f('uTime', time).f('uCam', s).f('uSize', RS).f('uOpacity', ss(0.6, 1.2, s) * (0.5 + 0.5 * light) * (1 - ss(9.2, 10, s) * 0.7)).f('uLime', 0.04 + win(4.5, 5, 6, 6.4, s) * 0.3);
    gl.bindVertexArray(dustVao); gl.drawArrays(gl.POINTS, 0, ND); gl.bindVertexArray(quadVao);
  }

  // ---------------- surface de l'eau (écran 1) et ligne d'eau (transition 1/2)
  const dive = ss(0.5, 1.3, s);
  if (s < 1.35 && TX.title) {
    const line = lerp(-0.12, 1.15, dive);
    const p = prg.surface.use();
    p.f('uRect', 0, 0, 1, 1).f('uRot', 0, 0, 0).f('uRes', CW, CH).f('uTime', time).f('uLine', line)
      .f('uCam', CAM.h, CAM.pitch, CAM.tanF, W / H).f('uRippleTexel', rip ? 1 / rip.w : 0, rip ? 1 / rip.h : 0);
    p.tex('uOcean', 0, oc.col).tex('uData', 1, oc.dat).tex('uText', 2, TX.title).tex('uRipple', 3, rip ? rip.a.t : blackTex);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  // ---------------- composition finale
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, CW, CH); gl.disable(gl.BLEND);
  const f = prg.final.use();
  f.f('uRect', 0, 0, 1, 1).f('uRot', 0, 0, 0).f('uRes', CW, CH).f('uTime', time).f('uPill', ...pill).f('uPill2', 0, 0, 0, 0).f('uVig', lerp(0.12, 0.35, ss(0.6, 1.3, s)) + depth * 0.5);
  f.tex('uScene', 0, sceneTex);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
  frames++;
}

// ------------------------------------------------------------------ démarrage
addEventListener('resize', () => { clearTimeout(resize.t); resize.t = setTimeout(resize, 120); });
document.addEventListener('visibilitychange', () => { last = performance.now(); });
resize();
Promise.all([300, 500, 700].map((w) => document.fonts.load(`${w} 32px Inter`))).finally(() => { fontsReady = true; buildTexts(); });
VIDS.reef.load(); VIDS.anemone.load();
readScroll();
if (SNAP) { scrollTo(0, curS * H); targetS = curS; }
requestAnimationFrame(frame);
window.__po = { get s() { return curS; }, VIDS };
