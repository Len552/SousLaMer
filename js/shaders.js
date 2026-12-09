// Shader plein écran (repris de la première version) : surface de l'océan, titre flottant avec reflet,
// passage sous la surface, fenêtre de Snell, rayons volumétriques.
export const worldVert = /* glsl */`
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export const worldFrag = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform vec2  uRes;
uniform float uTime, uCamH, uPitch, uTanF, uAspect;
uniform float uDepth, uSurf, uRays, uLight, uUnder;
uniform vec3  uColTop, uColMid, uColBot, uSkyZen, uSkyMid, uSkyHor, uSunCol;
uniform vec3  uSunDir, uSunDirU;
uniform sampler2D uWM; uniform float uWMAmt, uWMDist, uWMWater, uWMDirect; uniform vec2 uWMSize; uniform vec3 uWMOff;
uniform vec3  uTorchO, uTorchD; uniform float uTorch, uTorchCos;
uniform vec3  uTorchCol;
uniform float uFinal;

#define PI 3.14159265

float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3){ p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.-2.*f);
  return mix(mix(hash12(i), hash12(i+vec2(1,0)), u.x), mix(hash12(i+vec2(0,1)), hash12(i+vec2(1,1)), u.x), u.y); }
float vnoise3(vec3 p){ vec3 i = floor(p), f = fract(p); vec3 u = f*f*(3.-2.*f);
  float a = mix(mix(hash13(i), hash13(i+vec3(1,0,0)), u.x), mix(hash13(i+vec3(0,1,0)), hash13(i+vec3(1,1,0)), u.x), u.y);
  float b = mix(mix(hash13(i+vec3(0,0,1)), hash13(i+vec3(1,0,1)), u.x), mix(hash13(i+vec3(0,1,1)), hash13(i+vec3(1,1,1)), u.x), u.y);
  return mix(a, b, u.z); }

// ---------- Houle : somme d'ondes directionnelles à crêtes aiguës + relation de dispersion ----------
float waves(vec2 p, int oct){
  float h = 0., a = .30, f = .19, ang = .6, w = 0.;
  for(int i = 0; i < 12; i++){
    if(i >= oct) break;
    vec2 d = vec2(cos(ang), sin(ang));
    float x = dot(d, p) * f + uTime * sqrt(9.81 * f) * .62 + float(i) * 1.7;
    float s = exp(sin(x) - 1.);
    h += a * s; w += a;
    p -= d * s * cos(x) * a * .9;           // léger couplage : crêtes plus réalistes
    ang += 2.3999; f *= 1.64; a *= .62;
  }
  return h - w * .38;
}
vec3 waterNormal(vec2 p, float dist){
  int oct = dist < 30. ? 10 : (dist < 90. ? 8 : 5);
  float e = .012 + dist * .0018;
  float hx = waves(p + vec2(e, 0.), oct) - waves(p - vec2(e, 0.), oct);
  float hz = waves(p + vec2(0., e), oct) - waves(p - vec2(0., e), oct);
  vec3 n = normalize(vec3(-hx, 2. * e, -hz));
  return normalize(mix(n, vec3(0,1,0), smoothstep(60., 600., dist) * .65));
}

float fbm2(vec2 p){ float a = .5, s = 0.; for(int i = 0; i < 5; i++){ s += a * vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= .5; } return s; }
vec3 sky(vec3 rd){
  float e = max(rd.y, 0.);
  vec3 c = mix(uSkyHor, uSkyMid, smoothstep(0., .16, e));
  c = mix(c, uSkyZen, smoothstep(.12, .75, e));
  float sd = max(dot(rd, uSunDir), 0.);
  // couche de nuages d'altitude : projetée sur un plan, éclairée par le soleil (diffusion vers l'avant)
  if(rd.y > .015){
    vec2 cp = rd.xz / (rd.y + .06) * .55 + vec2(uTime * .006, uTime * .002);
    float n = fbm2(cp * 1.4);
    float cov = smoothstep(.46, .78, n) * smoothstep(.015, .2, rd.y);
    float thick = smoothstep(.5, .95, n);
    vec3 cc = mix(uSkyHor * 1.25, vec3(1.), .55) * (1. - thick * .35) + uSunCol * pow(sd, 8.) * .8 * (1. - thick * .6);
    c = mix(c, cc, cov * .85);
  }
  c += uSunCol * (pow(sd, 6.) * .25 + pow(sd, 90.) * 1.2 + pow(sd, 2400.) * 30.);
  // voile de brume au ras de l'horizon
  c = mix(c, uSkyHor * 1.05, exp(-e * 60.) * .55);
  return c;
}

// ---------- Titre : plan vertical posé sur l'eau ----------
vec4 wmHit(vec3 ro, vec3 rd, out float t){
  t = 1e9;
  if(uWMAmt <= 0.) return vec4(0);
  if(rd.z >= -1e-4) return vec4(0);
  float tt = (-uWMDist - ro.z) / rd.z;
  if(tt <= 0.) return vec4(0);
  vec3 p = ro + rd * tt;
  float H = uWMSize.y, W = uWMSize.x;
  vec2 uv = vec2((p.x - uWMOff.x) / W + .5, (p.y - (uWMOff.y - uWMWater * H)) / H);
  // légère torsion (roulis) : on cisaille l'uv selon la hauteur
  uv.x += (uv.y - uWMWater) * uWMOff.z;
  if(uv.x < 0. || uv.x > 1. || uv.y < 0. || uv.y > 1.) return vec4(0);
  vec4 s = texture2D(uWM, uv);
  t = tt;
  return vec4(s.rgb, s.a * uWMAmt);
}

vec3 waterBody(vec3 rd){
  float up = rd.y;
  // dégradé vertical plus marqué : la lumière vient d'en haut, le fond se perd dans le noir
  vec3 c = mix(uColBot * .7, uColMid, smoothstep(-.85, .1, up));
  c = mix(c, uColTop * 1.08, pow(smoothstep(-.05, .95, up), .8));
  // turbidité : nuages de particules en suspension qui dérivent lentement
  vec3 q = rd * 2.6 + vec3(uTime * .018, uTime * .006, -uTime * .012);
  float m = vnoise3(q) * .62 + vnoise3(q * 2.3 + 7.) * .38;
  c *= .86 + .3 * m;
  // halo du soleil vu à travers l'eau
  float sg = max(dot(rd, uSunDirU), 0.);
  c += uColTop * (pow(sg, 6.) * .35 + pow(sg, 40.) * .5) * uRays;
  return c;
}

// ---------- Vue depuis la surface ----------
vec3 renderAbove(vec3 ro, vec3 rd){
  vec3 col;
  float tw; vec4 wm = wmHit(ro, rd, tw);
  if(rd.y >= -1e-4){
    col = sky(rd);
    if(wm.a > 0.) col = mix(col, vec3(1.) * 1.5, wm.a * uWMDirect);
    return col;
  }
  // intersection avec la houle : marche entre deux plans + dichotomie
  float yTop = .55, yBot = -.45;
  float t0 = (yTop - ro.y) / rd.y, t1 = (yBot - ro.y) / rd.y;
  t0 = max(t0, 0.); t1 = min(t1, 2200.);
  float t = t0, dt = (t1 - t0) / 40.;
  float tPrev = t0;
  for(int i = 0; i < 40; i++){
    vec3 p = ro + rd * t;
    int oct = t < 40. ? 7 : 4;
    if(p.y < waves(p.xz, oct)) break;
    tPrev = t; t += dt;
  }
  float a = tPrev, b = t;
  for(int i = 0; i < 5; i++){
    float m = .5 * (a + b); vec3 p = ro + rd * m;
    if(p.y < waves(p.xz, 8)) b = m; else a = m;
  }
  t = .5 * (a + b);
  vec3 p = ro + rd * t;

  // le titre est-il devant la mer à ce pixel ?
  vec3 txtCol = vec3(0.); float txtA = 0.;
  if(wm.a > 0. && tw < t){
    vec3 pw = ro + rd * tw;
    float hw = waves(pw.xz, 10);
    float above = pw.y - hw;
    if(above > 0.){
      float wet = smoothstep(0., .22, above);
      txtCol = vec3(1.) * mix(1.05, 1.5, wet);
      float foam = smoothstep(.06, 0., above) * .4;
      txtCol = mix(txtCol, uSkyHor * 2.2, foam);
      txtA = wm.a * smoothstep(0., .012, above) * uWMDirect;
    }
  }

  vec3 n = waterNormal(p.xz, t);
  vec3 rf = reflect(rd, n); rf.y = abs(rf.y);
  float fres = .02 + .98 * pow(1. - max(dot(n, -rd), 0.), 5.);
  vec3 refl = sky(rf);
  // reflet réel du titre dans l'eau
  float trf; vec4 wr = wmHit(p, rf, trf);
  if(wr.a > 0.) refl = mix(refl, vec3(1.) * 1.3, wr.a * .92);

  // couleur propre de l'eau + diffusion sous les crêtes
  float h = p.y;
  vec3 body = uColBot * .5 + uColMid * .12;
  vec3 sss = uColTop * 1.25 * smoothstep(-.1, .45, h) * pow(max(dot(normalize(vec3(rd.x, 0., rd.z)), normalize(vec3(uSunDir.x, 0., uSunDir.z))), 0.), 2.) ;
  vec3 refr = body + sss * .55;

  // partie immergée du titre vue par réfraction
  vec3 rr = refract(rd, n, 1. / 1.333);
  float trr; vec4 ws = wmHit(p, rr, trr);
  if(ws.a > 0.){
    vec3 q = p + rr * trr;
    float under = max(-q.y, 0.);
    refr = mix(refr, uColTop * 2.2 + vec3(.25), ws.a * .62 * exp(-under * 1.6));
  }

  col = mix(refr, refl, fres);
  // éclats du soleil (glitter)
  vec3 hv = normalize(uSunDir - rd);
  float spec = pow(max(dot(n, hv), 0.), 1400.) * 14. + pow(max(dot(n, hv), 0.), 160.) * .25;
  col += uSunCol * spec * (1. - smoothstep(200., 1500., t));
  // écume sur les crêtes : filaments qui se forment au sommet des vagues et se défont
  float fn = vnoise(p.xz * 2.2 + vec2(uTime * .15, -uTime * .1)) * .6 + vnoise(p.xz * 6.5 - uTime * .2) * .4;
  float crest = smoothstep(.16, .42, h) * smoothstep(.42, .75, fn);
  float foam = crest * (1. - smoothstep(25., 160., t));
  col = mix(col, mix(uSkyHor, vec3(1.), .6) * (.75 + .35 * max(n.y, 0.)), foam * .55);
  // perspective aérienne vers l'horizon
  col = mix(col, uSkyHor * .95, 1. - exp(-t * .0016));
  return mix(col, txtCol, txtA);
}

// ---------- Vue sous-marine ----------
float shaft(vec2 q){
  // réseau de caustiques projeté : crêtes de bruit
  float n1 = vnoise(q * .55 + vec2(uTime * .06, uTime * .025));
  float n2 = vnoise(q * 1.25 - vec2(uTime * .045, -uTime * .07));
  float c = 1. - abs(n1 * 2. - 1.);
  float d = 1. - abs(n2 * 2. - 1.);
  // rais plus nets et plus contrastés (lumière de film)
  return pow(c, 9.) * 1.05 + pow(d, 12.) * .7;
}

vec3 renderUnder(vec3 rd, float lensDepth){
  vec3 col = waterBody(rd);

  // surface vue d'en dessous : fenêtre de Snell + réflexion totale
  float D = lensDepth;
  if(rd.y > 0. && uSurf > 0.){
    float t = D / rd.y;
    vec3 p = vec3(0., -D, 0.) + rd * t;
    // normale adoucie (on voit la surface à travers l'eau : pas de détails fins)
    float e = .05 + t * .004;
    vec2 q = p.xz * .9;
    float hx = waves(q + vec2(e, 0.), 9) - waves(q - vec2(e, 0.), 9);
    float hz = waves(q + vec2(0., e), 9) - waves(q - vec2(0., e), 9);
    vec3 n = normalize(vec3(-hx, 2. * e * 1.25, -hz));
    vec3 tr = refract(rd, -n, 1.333);
    float win = dot(tr, tr);
    vec3 sc;
    // hors fenêtre : la surface agit comme un miroir de l'eau sombre
    vec3 mirror = uColBot * .9 + uColMid * .25;
    if(win < 1e-4){
      sc = mirror;
    } else {
      vec3 tn = normalize(tr);
      sc = sky(tn) * 1.15;
      float sd = max(dot(tn, uSunDir), 0.);
      sc += uSunCol * (pow(sd, 18.) * 2.5 + pow(sd, 300.) * 14.);
      // bord de la fenêtre : transition douce + liseré lumineux
      float edge = smoothstep(.0, .35, tn.y);
      sc = mix(mirror + uColTop * .6, sc, edge);
      // liseré brillant du cône de Snell (lumière rasante concentrée au bord de la fenêtre)
      sc += uSkyHor * .4 * (1. - smoothstep(.0, .16, tn.y));
    }
    float fade = exp(-t * (.05 + D * .002)) * uSurf;
    col = mix(col, sc, fade * smoothstep(0., .1, rd.y));
  }

  // rayons de lumière volumétriques (projection des caustiques le long du soleil réfracté)
  if(uRays > 0.){
    float acc = 0.;
    // échantillonnage régulier, sans tirage aléatoire par pixel : ni fourmillement ni motif de bruit
    float jit = .5;
    float stepL = (.9 + D * .002) * 1.3 * 20. / 26.;
    for(int i = 0; i < 26; i++){
      float s = (float(i) + jit) * stepL;
      vec3 p = rd * s; p.y -= D;
      float k = (-p.y) / uSunDirU.y;      // distance jusqu'à la surface le long du rayon solaire
      vec2 q = p.xz + uSunDirU.xz * k;
      float sh = shaft(q * .34);
      acc += sh * exp(-s * .06) * exp(-k * .028);
    }
    acc *= stepL / 1.3 / 20.;
    // les rais sont plus présents quand on regarde vers la lumière (diffusion vers l'avant)
    float fw = .55 + .9 * pow(max(dot(rd, uSunDirU), 0.), 3.);
    col += mix(uColTop, vec3(.85, .9, 1.), .5) * acc * uRays * 3.6 * fw;
  }

  // retour vers la lumière (écran final)
  col += uColTop * uFinal * .05 * smoothstep(-.2, .8, rd.y);
  return col;
}

void main(){
  vec2 uv = vUv * 2. - 1.;
  vec3 rd = normalize(vec3(uv.x * uTanF * uAspect, uv.y * uTanF, -1.));
  float cp = cos(uPitch), sp = sin(uPitch);
  rd = vec3(rd.x, rd.y * cp - rd.z * sp, rd.y * sp + rd.z * cp);
  vec3 ro = vec3(0., uCamH, 0.);

  vec3 col;
  // ligne d'eau sur l'objectif pendant l'immersion
  float lensY = uCamH + uv.y * .35;
  float lensW = waves(vec2(uv.x * 1.4, -.6), 6) * .55;
  float split = lensY - lensW;
  if(uUnder < .5 && split > 0.){
    col = renderAbove(ro, rd);
  } else {
    col = renderUnder(rd, max(-uCamH, .4) + uDepth * .55);
  }
  // ménisque : bande sombre + flou lumineux sur la ligne de flottaison
  if(uUnder < .5){
    float m = exp(-abs(split) * 38.);
    col = mix(col, uColMid * .6, m * .65);
    col += uSkyHor * exp(-abs(split - .02) * 90.) * .4;
  }
  gl_FragColor = vec4(col, 1.);
}
`;


// Titre net : dessiné à pleine résolution par-dessus la mer (rendue, elle, en résolution réduite)
export const wmOverlayVert = worldVert;
export const wmOverlayFrag = worldFrag.replace(/void main\(\)\{[\s\S]*$/, `void main(){
  vec2 uv = vUv * 2. - 1.;
  vec3 rd = normalize(vec3(uv.x * uTanF * uAspect, uv.y * uTanF, -1.));
  float cp = cos(uPitch), sp = sin(uPitch);
  rd = vec3(rd.x, rd.y * cp - rd.z * sp, rd.y * sp + rd.z * cp);
  vec3 ro = vec3(0., uCamH, 0.);
  float lensY = uCamH + uv.y * .35;
  float split = lensY - waves(vec2(uv.x * 1.4, -.6), 6) * .55;
  if(uUnder > .5 || split <= 0.) discard;
  float tw; vec4 wm = wmHit(ro, rd, tw);
  if(wm.a <= 0.) discard;
  vec3 pw = ro + rd * tw;
  float above = pw.y - waves(pw.xz, 10);
  if(above <= 0.) discard;
  vec3 c = vec3(1.) * mix(1.05, 1.5, smoothstep(0., .22, above));
  c = mix(c, uSkyHor * 2.2, smoothstep(.06, 0., above) * .4);
  c = mix(c, uColMid * .6, exp(-abs(split) * 38.) * .65);
  gl_FragColor = vec4(c, wm.a * smoothstep(0., .012, above));
}
`);

// ======================================================================
//  Bibliothèque commune aux créatures : lumière sous-marine, caustiques,
//  translucidité, reflets, brouillard d'eau. Tout est calculé en espace monde.
// ======================================================================
export const LIB = /* glsl */`
uniform float uTime, uCaust, uGlow, uFogD, uAmb, uFill;
uniform vec3 uKeyDir, uKeyCol, uAmbTop, uAmbBot, uFogCol, uRimCol;
uniform vec3 uPointer;   // direction du pointeur (espace monde)
// palette (valeurs linéaires) : #010310 #081675 #0021FF #86ACFF #FF00F6 #B2FF00
const vec3 C_INK = vec3(.0003, .001, .0052), C_NAVY = vec3(.0024, .008, .178), C_BLUE = vec3(0., .0152, 1.);
const vec3 C_MIST = vec3(.235, .412, 1.), C_MAG = vec3(1., 0., .922), C_LIME = vec3(.445, 1., 0.);

float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float h31(vec3 p3){ p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.-2.*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), u.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), u.x), u.y); }
float n3(vec3 p){ vec3 i = floor(p), f = fract(p); vec3 u = f*f*(3.-2.*f);
  float a = mix(mix(h31(i), h31(i+vec3(1,0,0)), u.x), mix(h31(i+vec3(0,1,0)), h31(i+vec3(1,1,0)), u.x), u.y);
  float b = mix(mix(h31(i+vec3(0,0,1)), h31(i+vec3(1,0,1)), u.x), mix(h31(i+vec3(0,1,1)), h31(i+vec3(1,1,1)), u.x), u.y);
  return mix(a, b, u.z); }
float fbm3(vec3 p){ return n3(p) * .5 + n3(p * 2.07) * .25 + n3(p * 4.11) * .125 + n3(p * 8.3) * .0625; }
// Cellules (écailles, plaques) : distance au bord de cellule
vec2 cell2(vec2 p){
  vec2 i = floor(p), f = fract(p); float d1 = 8., d2 = 8.;
  for(int y = -1; y <= 1; y++) for(int x = -1; x <= 1; x++){
    vec2 g = vec2(x, y); vec2 o = vec2(h21(i + g), h21(i + g + 17.3)) * .8 + .1;
    float d = length(g + o - f);
    if(d < d1){ d2 = d1; d1 = d; } else if(d < d2) d2 = d;
  }
  return vec2(d1, d2 - d1);
}
// Caustiques projetées depuis la surface : réseau lumineux net, comme au fond d'une piscine
float causticNet(vec2 p){
  p = mod(p * 6.2832, 6.2832) - 250.;
  vec2 i = p; float c = 1.;
  for(int n = 0; n < 4; n++){
    float t = uTime * .42 * (1. - 3.5 / float(n + 1));
    i = p + vec2(cos(t - i.x) + sin(t + i.y), sin(t - i.y) + cos(t + i.x));
    c += 1. / length(vec2(p.x / (sin(i.x + t) / .005), p.y / (cos(i.y + t) / .005)));
  }
  c /= 4.; c = 1.17 - pow(c, 1.4);
  return clamp(pow(abs(c), 8.), 0., 2.);
}
float caustic(vec3 p){
  vec2 q = (p.xz + p.y * .35) * .42;
  return causticNet(q) * 1.3;
}
vec3 nrm(vec3 v){ float l = length(v); return l > 1e-6 ? v / l : vec3(0., 1., 0.); }
// Relief procédural : normale perturbée à partir d'un champ de hauteur
vec3 bumpN(vec3 n, vec3 pos, float h, float s){
  vec3 dpx = dFdx(pos), dpy = dFdy(pos);
  float dhx = dFdx(h), dhy = dFdy(h);
  vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
  float det = dot(dpx, r1);
  vec3 g = sign(det) * (dhx * r1 + dhy * r2);
  return nrm(abs(det) * n - s * g);
}
// Éclairage sous-marin : diffus enveloppant, translucidité, spéculaire, réflexion de l'eau, liseré
vec3 shade(vec3 alb, vec3 N, vec3 V, vec3 P, float rough, float sss, vec3 sssCol, float specAmt){
  vec3 L = uKeyDir;
  float ndl = dot(N, L);
  float wrap = max((ndl + .45) / 1.45, 0.);
  // caustiques : réseau de lumière projeté par la surface
  vec3 ca = vec3(1.);
  if(uCaust > .01){
    ca = vec3(max(1. + uCaust * (caustic(P) * 4.6 - .78) * smoothstep(-.2, .6, ndl), .2));
  }
  // lumière zénithale : le dessous des animaux reste dans l'ombre (contre-ombrage naturel)
  float topLit = mix(.45, 1., smoothstep(-.7, .5, N.y));
  vec3 amb = mix(uAmbBot, uAmbTop, N.y * .5 + .5);
  vec3 col = alb * (uKeyCol * wrap * ca * topLit + amb);
  // lumière douce de mise en valeur (diffusion de l'eau vers l'observateur)
  col += alb * uFill * (.35 + .65 * max(dot(N, V), 0.)) * vec3(.85, .9, 1.);
  // lumière qui traverse les parties fines (nageoires, tentacules)
  float tr = pow(clamp(dot(V, -L) * .5 + .5, 0., 1.), 2.) * (1. - abs(ndl) * .5);
  col += sssCol * sss * tr * (uKeyCol * ca + amb * 1.5);
  // spéculaire humide
  vec3 H = normalize(L + V);
  float sh = mix(220., 16., rough);
  col += uKeyCol * specAmt * pow(max(dot(N, H), 0.), sh) * (sh + 8.) / 40. * ca;
  // film d'eau sur la peau : second reflet très net
  col += uKeyCol * specAmt * pow(max(dot(N, H), 0.), 900.) * 4. * ca * (1. - rough * .7);
  // réflexion de l'eau environnante (fresnel de Schlick, peau mouillée)
  float fr = .03 + .97 * pow(1. - max(dot(N, V), 0.), 5.);
  vec3 R = reflect(-V, N);
  vec3 env = mix(uAmbBot * 1.2, uAmbTop * 2.2 + uKeyCol * .25 * smoothstep(.6, 1., R.y), smoothstep(-.4, .8, R.y));
  col += env * fr * mix(.6, .15, rough) * specAmt;
  return col;
}
vec3 rimGlow(vec3 N, vec3 V, vec3 c, float p){ return c * pow(1. - max(dot(N, V), 0.), p) * uGlow; }
// Eau entre l'objet et la caméra : absorption (le rouge disparaît en premier), puis diffusion
// (le voile s'éclaire quand on regarde vers la lumière)
vec3 fogW(vec3 col, vec3 P){
  if(any(isnan(col)) || any(isinf(col))) col = vec3(0.); col = max(col, 0.);
  vec3 D = P - cameraPosition; float d = length(D);
  col *= exp(-d * vec3(.065, .03, .014));
  float sc = pow(max(dot(D / max(d, 1e-4), uKeyDir), 0.), 5.);
  vec3 fc = uFogCol * (1. + sc * (1.4 * uFill + .2));
  return mix(fc, col, exp(-d * uFogD));
}
`;
