// Shaders GLSL ES 3.00 — Planète Océan V2
// Toute la matière vidéo est réinterprétée : luminance -> dégradé de palette (gradient map).

export const P = {
  ink: [1, 3, 16], navy: [8, 22, 117], blue: [0, 33, 255],
  mist: [134, 172, 255], magenta: [255, 0, 246], lime: [178, 255, 0], white: [255, 255, 255],
};

const common = /* glsl */`
precision highp float;
const vec3 INK = vec3(0.004,0.012,0.063);
const vec3 NAVY = vec3(0.031,0.086,0.459);
const vec3 BLUE = vec3(0.0,0.129,1.0);
const vec3 MIST = vec3(0.525,0.675,1.0);
const vec3 MAG = vec3(1.0,0.0,0.965);
const vec3 LIME = vec3(0.698,1.0,0.0);
float hash(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),u.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),u.x), u.y); }
float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<4;i++){ s+=a*noise(p); p=p*2.03+vec2(1.7,9.2); a*=0.5; } return s; }
`;

// ---------------------------------------------------------------- quad générique
export const quadVS = /* glsl */`#version 300 es
in vec2 aPos;               // 0..1
uniform vec4 uRect;         // x,y,w,h en coordonnées écran 0..1 (y vers le haut)
uniform vec3 uRot;          // pivot.xy (local 0..1), angle
uniform vec2 uRes;
out vec2 vUv; out vec2 vScr;
void main(){
  vUv = aPos;
  vec2 px = (aPos - uRot.xy) * uRect.zw * uRes;     // en pixels autour du pivot
  float c = cos(uRot.z), s = sin(uRot.z);
  px = mat2(c,s,-s,c) * px;
  vec2 p = (uRect.xy + uRot.xy*uRect.zw) + px / uRes;
  vScr = p;
  gl_Position = vec4(p*2.0-1.0, 0.0, 1.0);
}`;

// ---------------------------------------------------------------- fond : colonne d'eau
export const bgFS = /* glsl */`#version 300 es
${common}
in vec2 vUv; in vec2 vScr; out vec4 o;
uniform vec2 uRes; uniform float uTime, uDepth, uLight, uCam;
void main(){
  vec2 uv = vScr; float asp = uRes.x/uRes.y;
  // dégradé vertical : plus clair vers la surface (haut), s'assombrit avec la profondeur
  float d = clamp(uDepth,0.0,1.0);
  vec3 top = mix(mix(BLUE, MIST, 0.35), NAVY, smoothstep(0.15,0.55,d));
  top = mix(top, INK, smoothstep(0.55,0.95,d));
  vec3 bot = mix(NAVY, INK, smoothstep(0.1,0.6,d));
  vec3 col = mix(bot, top, smoothstep(-0.2,1.1,uv.y));
  // rayons de lumière (god rays) qui s'éteignent en profondeur
  vec2 q = vec2((uv.x-0.5)*asp, uv.y);
  float ang = q.x/(1.6-q.y*0.6);
  float rays = 0.0;
  rays += pow(noise(vec2(ang*7.0+uTime*0.05, uTime*0.08)),3.0);
  rays += 0.6*pow(noise(vec2(ang*13.0-uTime*0.04, 3.0+uTime*0.06)),3.0);
  rays *= smoothstep(-0.1,1.0,uv.y) * uLight;
  col += mix(MIST, BLUE, 0.3) * rays * 0.35;
  // particules en suspension, voile
  col += MIST * 0.03 * uLight * fbm(q*3.0 + vec2(0.0, uCam*1.5 + uTime*0.02));
  o = vec4(col, 1.0);
}`;

// ---------------------------------------------------------------- calque vidéo / texture réinterprété
export const layerFS = /* glsl */`#version 300 es
${common}
in vec2 vUv; in vec2 vScr; out vec4 o;
uniform sampler2D uTex;
uniform vec2 uRes; uniform float uTime;
uniform vec4 uUV;            // offset.xy, scale.xy dans la texture
uniform vec3 uC[5]; uniform float uPos[5];
uniform vec3 uLv;            // noir, blanc, gamma
uniform vec2 uKey;           // détourage par luminance (bas, haut) ; y<=0 : désactivé
uniform vec4 uEdge;          // fondu des bords gauche, droite, bas, haut
uniform float uOpacity, uLod, uWarp, uGlow;
uniform vec4 uMouse;         // xy écran, rayon, force (survol : les ramifications s'écartent)
uniform vec4 uEcho;          // centre xy, rayon courant, intensité
uniform vec4 uHole;          // centre xy, rayon, compactage
uniform vec3 uAdd;           // teinte ajoutée
uniform vec4 uRect;
vec3 gmap(float l){
  vec3 c = uC[0];
  for(int i=1;i<5;i++) c = mix(c, uC[i], smoothstep(uPos[i-1], uPos[i], l));
  return c;
}
void main(){
  float asp = uRes.x/uRes.y;
  vec2 uv = vUv;
  vec2 s = vScr;
  float hole = 1.0;
  if(uHole.z > 0.0){
    vec2 d = (s - uHole.xy) * vec2(asp,1.0);
    float r = length(d);
    float R = uHole.z;
    float rs = r - R*(1.0 - smoothstep(0.0, R*2.4, r)) ;
    hole = smoothstep(0.0, 0.03, rs);
    vec2 ns = uHole.xy + (rs/max(r,1e-4)) * d / vec2(asp,1.0);
    uv = vUv + (ns - s) / uRect.zw;
  }
  // ondulation de l'eau
  uv += uWarp * vec2(sin(uv.y*9.0 + uTime*0.9), cos(uv.x*7.0 + uTime*0.7)) * 0.004;
  uv += uWarp * (noise(uv*4.0+uTime*0.15)-0.5) * 0.01;
  // survol : légère poussée autour du curseur
  vec2 md = (s - uMouse.xy) * vec2(asp,1.0);
  float mr = length(md);
  float mf = uMouse.w * exp(-mr*mr/(uMouse.z*uMouse.z));
  uv -= (md/max(mr,1e-3)) * mf * 0.035 * vec2(1.0/asp,1.0);
  vec2 tuv = uUV.xy + uv * uUV.zw;
  // miroir pour les répétitions (forêt)
  tuv = abs(mod(tuv + 1.0, 2.0) - 1.0);
  float l = textureLod(uTex, vec2(tuv.x, 1.0-tuv.y), uLod).r;
  float lr = clamp((l - uLv.x)/(uLv.y - uLv.x), 0.0, 1.0);
  lr = pow(lr, uLv.z);
  vec3 col = gmap(lr);
  // écho : anneau lumineux qui parcourt les ramifications
  if(uEcho.w > 0.0){
    float er = length((s - uEcho.xy)*vec2(asp,1.0));
    float band = exp(-pow((er - uEcho.z)/0.06, 2.0));
    col += mix(MAG, vec3(1.0), 0.35) * band * uEcho.w * smoothstep(0.25,0.8,lr) * 1.4;
  }
  col += uGlow * lr * lr * mix(MIST, vec3(1.0), 0.4);
  col += uAdd * lr;
  float a = uOpacity * hole;
  if(uKey.y > 0.0) a *= smoothstep(uKey.x, uKey.y, l);
  vec2 e = smoothstep(vec2(0.0), max(uEdge.xz,vec2(1e-4)), vUv) * smoothstep(vec2(0.0), max(uEdge.yw,vec2(1e-4)), 1.0-vUv);
  a *= e.x*e.y;
  o = vec4(col*a, a);
}`;

// ---------------------------------------------------------------- océan vu de la surface (écran 1)
// Houle physique (somme d'ondes à crêtes aiguës + dispersion), ciel, soleil, horizon.
// Rendu en sous-résolution dans deux cibles : couleur (déjà tonemappée) + données (normale, transparence de l'eau).
export const oceanFS = /* glsl */`#version 300 es
precision highp float;
in vec2 vUv; in vec2 vScr;
layout(location=0) out vec4 o0;
layout(location=1) out vec4 o1;
uniform vec2 uRes; uniform float uTime, uCamH, uPitch, uTanF, uAsp;
uniform vec3 uSkyZen, uSkyMid, uSkyHor, uSunCol, uSunDir, uColTop, uColMid, uColBot;
float waves(vec2 p, int oct){
  float h = 0., a = .30, f = .19, ang = .6, w = 0.;
  for(int i = 0; i < 12; i++){
    if(i >= oct) break;
    vec2 d = vec2(cos(ang), sin(ang));
    float x = dot(d, p) * f + uTime * sqrt(9.81 * f) * .62 + float(i) * 1.7;
    float s = exp(sin(x) - 1.);
    h += a * s; w += a;
    p -= d * s * cos(x) * a * .9;
    ang += 2.3999; f *= 1.64; a *= .62;
  }
  return h - w * .38;
}
vec3 waterNormal(vec2 p, float dist){
  int oct = dist < 30. ? 11 : (dist < 90. ? 8 : 6);
  float e = .012 + dist * .0018;
  float hx = waves(p + vec2(e, 0.), oct) - waves(p - vec2(e, 0.), oct);
  float hz = waves(p + vec2(0., e), oct) - waves(p - vec2(0., e), oct);
  vec3 n = normalize(vec3(-hx, 2. * e, -hz));
  return normalize(mix(n, vec3(0,1,0), smoothstep(60., 600., dist) * .65));
}
vec3 sky(vec3 rd){
  float e = max(rd.y, 0.);
  vec3 c = mix(uSkyHor, uSkyMid, smoothstep(0., .16, e));
  c = mix(c, uSkyZen, smoothstep(.12, .75, e));
  float sd = max(dot(rd, uSunDir), 0.);
  c += uSunCol * (pow(sd, 6.) * .25 + pow(sd, 90.) * 1.2 + pow(sd, 2400.) * 30.);
  c = mix(c, uSkyHor * 1.05, exp(-e * 60.) * .55);
  return c;
}
vec3 neutral(vec3 color){
  const float sc = 0.76; const float desat = 0.15;
  float x = min(color.r, min(color.g, color.b));
  float off = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= off;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < sc) return color;
  const float d = 1. - sc;
  float np = 1. - d * d / (peak + d - sc);
  color *= np / peak;
  float g = 1. - 1. / (desat * (peak - np) + 1.);
  return mix(color, np * vec3(1.), g);
}
void main(){
  vec2 uv = vUv * 2. - 1.;
  vec3 rd = normalize(vec3(uv.x * uTanF * uAsp, uv.y * uTanF, -1.));
  float cp = cos(uPitch), sp = sin(uPitch);
  rd = vec3(rd.x, rd.y * cp - rd.z * sp, rd.y * sp + rd.z * cp);
  vec3 ro = vec3(0., uCamH, 0.);
  vec3 col; vec4 data = vec4(.5, .5, 0., 0.);
  if(rd.y >= -1e-4){
    col = sky(rd);
  } else {
    float yTop = .55, yBot = -.45;
    float t0 = max((yTop - ro.y) / rd.y, 0.), t1 = min((yBot - ro.y) / rd.y, 2200.);
    float t = t0, dt = (t1 - t0) / 44., tPrev = t0;
    for(int i = 0; i < 44; i++){
      vec3 p = ro + rd * t;
      if(p.y < waves(p.xz, t < 40. ? 7 : 5)) break;
      tPrev = t; t += dt;
    }
    float a = tPrev, b = t;
    for(int i = 0; i < 6; i++){
      float m = .5 * (a + b); vec3 p = ro + rd * m;
      if(p.y < waves(p.xz, 7)) b = m; else a = m;
    }
    t = .5 * (a + b);
    vec3 p = ro + rd * t;
    vec3 n = waterNormal(p.xz, t);
    vec3 rf = reflect(rd, n); rf.y = abs(rf.y);
    float fres = .02 + .98 * pow(1. - max(dot(n, -rd), 0.), 5.);
    vec3 refl = sky(rf);
    float h = p.y;
    vec3 body = uColBot * .5 + uColMid * .12;
    vec3 sss = uColTop * 1.25 * smoothstep(-.1, .45, h) * pow(max(dot(normalize(vec3(rd.x, 0., rd.z)), normalize(vec3(uSunDir.x, 0., uSunDir.z))), 0.), 2.);
    vec3 refr = body + sss * .55;
    col = mix(refr, refl, fres);
    vec3 hv = normalize(uSunDir - rd);
    float spec = pow(max(dot(n, hv), 0.), 1400.) * 14. + pow(max(dot(n, hv), 0.), 160.) * .25;
    col += uSunCol * spec * (1. - smoothstep(200., 1500., t));
    float haze = 1. - exp(-t * .0016);
    col = mix(col, uSkyHor * .95, haze);
    // données pour le texte immergé : normale de surface, transparence (1 - Fresnel), atténuation par la distance
    data = vec4(n.x * .5 + .5, n.z * .5 + .5, (1. - fres) * exp(-t * .025) * (1. - haze), clamp(t / 60., 0., 1.));
  }
  col = neutral(col);
  o0 = vec4(pow(max(col, 0.), vec3(1. / 2.2)), 1.);
  o1 = data;
}`;

// ---------------------------------------------------------------- composition de la surface + ligne d'eau (transition 1/2)
export const surfaceFS = /* glsl */`#version 300 es
${common}
in vec2 vUv; in vec2 vScr; out vec4 o;
uniform sampler2D uOcean, uData, uText, uRipple;
uniform vec2 uRes, uRippleTexel; uniform float uTime, uLine;
uniform vec4 uCam;   // hauteur, tangage, tan(fov/2), aspect
void main(){
  vec2 s = vScr; float asp = uRes.x/uRes.y;
  float lineY = uLine + 0.012*sin(s.x*asp*7.0 + uTime*1.6) + 0.006*sin(s.x*asp*17.0 - uTime*2.3);
  float above = smoothstep(lineY - 0.0015, lineY + 0.0015, s.y);
  if(above <= 0.0 && s.y < lineY - 0.09) discard;
  // ondulations du curseur, calculées sur le plan de la mer (perspective correcte)
  vec2 nd = s*2.0 - 1.0;
  vec3 rd = normalize(vec3(nd.x*uCam.z*uCam.w, nd.y*uCam.z, -1.0));
  float cp = cos(uCam.y), sp = sin(uCam.y);
  rd = vec3(rd.x, rd.y*cp - rd.z*sp, rd.y*sp + rd.z*cp);
  vec2 rg = vec2(0.0);
  if(rd.y < -0.004 && uRippleTexel.x > 0.0){
    float t = uCam.x / -rd.y;
    vec2 P = rd.xz * t;
    vec2 ru = vec2(P.x/24.0 + 0.5, (-P.y - 1.0)/24.0);
    if(ru.x > 0.0 && ru.x < 1.0 && ru.y > 0.0 && ru.y < 1.0){
      float l = texture(uRipple, ru - vec2(uRippleTexel.x,0.0)).r, r = texture(uRipple, ru + vec2(uRippleTexel.x,0.0)).r;
      float b = texture(uRipple, ru - vec2(0.0,uRippleTexel.y)).r, u = texture(uRipple, ru + vec2(0.0,uRippleTexel.y)).r;
      rg = vec2(r-l, u-b) * exp(-t*0.06);
      rg *= smoothstep(0.0, 0.08, ru.x) * smoothstep(1.0, 0.92, ru.x) * smoothstep(1.0, 0.85, ru.y);
    }
  }
  vec2 su = s + vec2(rg.x, -rg.y)*0.025;
  vec3 col = texture(uOcean, su).rgb;
  vec4 dat = texture(uData, su);
  // lumière accrochée par les ondulations
  col += vec3(0.85, 0.9, 1.0) * clamp(dot(rg, vec2(-0.35, 0.95))*1.2, -0.08, 0.35);
  // texte immergé : lu à travers la surface, réfracté par la houle, contours qui ondulent
  // normale lissée (mip) : la réfraction déforme les contours en douceur, comme à travers l'eau
  vec4 datS = textureLod(uData, su, 3.0);
  vec2 nS = (datS.xy*2.0 - 1.0);
  vec2 n = mix(nS, dat.xy*2.0 - 1.0, 0.25) + vec2(rg.x, -rg.y)*1.6;
  vec2 tu = s + vec2(n.x, -n.y)*0.022
          + vec2(sin(s.y*9.0 + uTime*0.7), cos(s.x*6.0 + uTime*0.55))*0.0022;
  float tx = textureLod(uText, vec2(tu.x, 1.0-tu.y), 0.6).a;
  float tb = textureLod(uText, vec2(tu.x, 1.0-tu.y), 3.0).a;
  float k = datS.z * (0.85 + 0.15*sin(uTime*0.5 + s.x*1.7));
  // le texte se devine : la lumière remonte à travers l'eau, teintée et adoucie
  vec3 tint = vec3(0.70, 0.82, 1.0);
  float ta = clamp(tx*0.8 + tb*0.2, 0.0, 1.0) * clamp(k*1.25, 0.0, 0.92);
  col = mix(col, col*0.45 + tint*0.85, ta);
  // reflets de surface qui passent par-dessus le texte
  col += vec3(1.0) * max(dat.x - 0.62, 0.0) * ta * 0.6;
  // ménisque : la découpe nette de la ligne d'eau
  float dl = s.y - lineY;
  float rim = exp(-pow(dl/0.0025,2.0));
  float under = 1.0 - above;
  vec3 below = mix(MIST, vec3(1.0), 0.3) * exp(-(-dl)/0.03) * 0.55;
  vec3 c = col*above + below*under;
  c += vec3(1.0)*rim*0.9;
  float a = max(above, under*exp(-(-dl)/0.035)*0.85);
  a = max(a, rim);
  o = vec4(c*a, a);
}`;


// ---------------------------------------------------------------- simulation d'ondulations
export const rippleFS = /* glsl */`#version 300 es
precision highp float;
in vec2 vUv; in vec2 vScr; out vec4 o;
uniform sampler2D uPrev; uniform vec2 uTexel; uniform vec4 uDrop; uniform vec2 uAsp;
void main(){
  vec4 c = texture(uPrev, vUv);
  float avg = (texture(uPrev, vUv+vec2(uTexel.x,0.0)).r + texture(uPrev, vUv-vec2(uTexel.x,0.0)).r +
               texture(uPrev, vUv+vec2(0.0,uTexel.y)).r + texture(uPrev, vUv-vec2(0.0,uTexel.y)).r) * 0.25;
  c.g += (avg - c.r) * 2.0;
  c.g *= 0.985;
  c.r += c.g;
  c.r *= 0.996;
  if(uDrop.z > 0.0){
    float d = length((vUv - uDrop.xy)*uAsp);
    float k = max(0.0, 1.0 - d/uDrop.z);
    c.r += (0.5 - cos(k*3.14159)*0.5) * uDrop.w;
  }
  o = c;
}`;

// ---------------------------------------------------------------- texte (rendu dans la scène)
export const textFS = /* glsl */`#version 300 es
${common}
in vec2 vUv; in vec2 vScr; out vec4 o;
uniform sampler2D uTex; uniform vec2 uRes; uniform float uTime;
uniform float uOpacity, uReveal, uWarp, uSplit, uSplitDir;
uniform vec4 uMouse; uniform vec3 uGlowCol; uniform float uGlow;
void main(){
  float asp = uRes.x/uRes.y;
  vec2 uv = vUv;
  // apparition : balayage du bas vers le haut, ligne par ligne, avec léger flottement
  float rv = clamp(uReveal,0.0,1.0);
  float edge = rv*1.25 - 0.125;
  float m = smoothstep(edge+0.12, edge-0.02, 1.0-uv.y + (1.0-uv.x)*0.08);
  uv.y += (1.0-m)*0.04;
  // ondulation sous-marine + survol (le texte se trouble comme sous l'eau)
  vec2 md = (vScr - uMouse.xy)*vec2(asp,1.0);
  float mf = uMouse.w*exp(-dot(md,md)/(uMouse.z*uMouse.z));
  uv += (uWarp + mf*2.5) * vec2(sin(vUv.y*24.0 + uTime*1.6), cos(vUv.x*18.0 + uTime*1.3)) * 0.0025;
  vec4 t = texture(uTex, vec2(uv.x, 1.0-uv.y));
  vec4 tb = textureLod(uTex, vec2(uv.x, 1.0-uv.y), 3.5);
  // séparation au passage d'une raie : uSplit = position écran x du bord
  float k = 1.0;
  if(uSplitDir != 0.0) k = smoothstep(-0.004, 0.004, (vScr.x - uSplit)*uSplitDir);
  float a = t.a * m * uOpacity * k;
  float g = tb.a * m * uOpacity * k * (uGlow + mf*0.6);
  vec3 col = vec3(1.0)*a + uGlowCol*g*0.6;
  o = vec4(col, a + g*0.25);
}`;

// ---------------------------------------------------------------- raies manta (silhouettes 2D animées)
export const mantaFS = /* glsl */`#version 300 es
${common}
in vec2 vUv; in vec2 vScr; out vec4 o;
uniform vec2 uRes; uniform float uTime, uPhase, uFog, uOpacity, uLight, uSoft;
uniform vec3 uFogCol;
float wingFront(float x){ float a=abs(x); return 0.34*pow(1.0 - pow(a,1.6), 0.9) - 0.05*exp(-pow(a/0.07,2.0)) + 0.05*exp(-pow((a-0.13)/0.045,2.0)); }
float wingBack(float x){ float a=abs(x); return -0.22*(1.0 - a*a)*smoothstep(1.02,0.2,a) + 0.06*a + 0.1*smoothstep(0.55,1.0,a)*a - 0.06*exp(-pow(a/0.12,2.0)); }
void main(){
  // espace local : x = envergure (-1..1), y = axe du corps
  vec2 q = (vUv - 0.5) * vec2(2.4, 2.4);
  float ax = abs(q.x);
  float flap = sin(uTime*1.1 + uPhase - ax*1.8) * 0.28 * ax*ax;
  float y = q.y - flap;
  float dWing = max(ax - 1.0, max(y - wingFront(q.x), wingBack(q.x) - y));
  // queue
  float tailY = clamp(q.y, -0.95, -0.2);
  float dTail = length(vec2(q.x - sin(uTime*1.3+uPhase+q.y*3.0)*0.02*(-q.y), q.y - tailY)) - 0.012*smoothstep(-0.95,-0.2,q.y);
  float d = min(dWing, dTail);
  float px = 2.4/ (uRes.y*0.5);
  float aa = fwidth(d)*1.2 + 0.002 + uSoft;
  float a = smoothstep(aa, -aa, d);
  // lumière de contre-jour sur les bords, ventre légèrement éclairé
  float rim = smoothstep(0.05+uSoft, 0.0, abs(d)) * a * smoothstep(-0.4, 0.4, q.y + 0.3);
  float belly = smoothstep(0.0, -0.25, dWing) * (0.5 + 0.5*sin(q.x*3.0));
  vec3 col = mix(INK, NAVY, 0.55*belly);
  col += MIST * rim * 0.35 * uLight;
  // points bioluminescents le long des ailes
  float spots = 0.0;
  vec2 g = q*vec2(9.0, 9.0); vec2 gi = floor(g); vec2 gf = fract(g)-0.5;
  float hh = hash(gi);
  if(hh > 0.82 && dWing < -0.03) spots = smoothstep(0.22, 0.0, length(gf)) ;
  col += mix(MIST, LIME, step(0.93,hh)) * spots * 0.9;
  col = mix(col, uFogCol, uFog);
  a *= uOpacity;
  o = vec4(col*a, a);
}`;

// ---------------------------------------------------------------- poissons et plancton lumineux (instanciés)
export const fishVS = /* glsl */`#version 300 es
in vec2 aPos; in vec4 aFish; in vec4 aFish2;   // pos.xy (px), dir.xy ; taille, phase, couleur, alpha
uniform vec2 uRes;
out vec2 vUv; out vec4 vF;
void main(){
  vUv = aPos;
  vec2 dir = normalize(aFish.zw + vec2(1e-5));
  vec2 nrm = vec2(-dir.y, dir.x);
  vec2 l = (aPos - 0.5) * vec2(2.6, 1.3) * aFish2.x;
  vec2 p = aFish.xy + dir*l.x + nrm*l.y;
  vF = aFish2;
  gl_Position = vec4(p/uRes*2.0-1.0, 0.0, 1.0);
}`;
export const fishFS = /* glsl */`#version 300 es
${common}
in vec2 vUv; in vec4 vF; out vec4 o;
uniform float uTime, uOpacity;
void main(){
  vec2 q = (vUv - 0.5) * vec2(2.6, 1.3);     // x vers la tête
  float wag = sin(uTime*9.0 + vF.y) * 0.12 * smoothstep(0.2,-0.9,q.x);
  q.y -= wag;
  float body = length(q*vec2(0.85, 2.4)) - 0.5;
  vec2 tq = q - vec2(-0.78, 0.0);
  float tail = max(abs(tq.y) - (-tq.x)*0.9 - 0.02, max(tq.x - 0.12, -tq.x - 0.35));
  float d = min(body, tail);
  float core = smoothstep(0.03, -0.03, d);
  float glow = exp(-max(d,0.0)*7.0) * 0.45;
  vec3 c = vF.z < 0.5 ? LIME : (vF.z < 1.5 ? MIST : MAG);
  float eye = smoothstep(0.06, 0.03, length(q - vec2(0.33, 0.05)));
  vec3 col = c * (core*0.9 + glow) + vec3(1.0)*core*0.25*smoothstep(0.0,0.4,q.x);
  col *= 1.0 - eye*0.8;
  float a = (core*0.95 + glow*0.6) * vF.w * uOpacity;
  o = vec4(col*vF.w*uOpacity, a);
}`;

export const dustVS = /* glsl */`#version 300 es
in vec4 aP;   // x, y (0..1), profondeur z (0..1), graine
uniform vec2 uRes; uniform float uTime, uCam, uSize;
out float vA; out float vK;
void main(){
  float z = aP.z;
  float par = mix(0.25, 1.6, z);
  float y = fract(aP.y + uCam*par*0.55 + uTime*0.004*(0.5+aP.w));
  float x = fract(aP.x + sin(uTime*0.1 + aP.w*20.0)*0.01);
  vA = mix(0.25, 1.0, z) * (0.6 + 0.4*sin(uTime*(0.6+aP.w) + aP.w*40.0));
  vK = aP.w;
  gl_PointSize = mix(1.0, 4.5, z*z) * uSize;
  gl_Position = vec4(vec2(x, y*1.1-0.05)*2.0-1.0, 0.0, 1.0);
}`;
export const dustFS = /* glsl */`#version 300 es
${common}
in float vA; in float vK; out vec4 o;
uniform float uOpacity, uLime;
void main(){
  vec2 d = gl_PointCoord - 0.5;
  float f = exp(-dot(d,d)*14.0);
  vec3 c = mix(MIST, LIME, step(1.0-uLime, fract(vK*7.13)));
  float a = f*vA*uOpacity;
  o = vec4(c*a, a*0.6);
}`;

// ---------------------------------------------------------------- rocher procédural (écran 6)
export const rockFS = /* glsl */`#version 300 es
${common}
in vec2 vUv; in vec2 vScr; out vec4 o;
uniform float uTime, uOpacity, uLight; uniform vec2 uRes; uniform float uSeed;
void main(){
  vec2 q = (vUv - 0.5) * vec2(2.0, 2.0);
  float n = fbm(q*2.2 + uSeed) ;
  float r = length(q*vec2(1.0, 1.35)) - 0.78 + (n-0.5)*0.45 + 0.08*fbm(q*9.0+uSeed);
  float aa = fwidth(r)*1.5;
  float a = smoothstep(aa, -aa, r);
  float e = 0.01;
  float h = fbm(q*5.0+uSeed);
  vec2 g = vec2(fbm((q+vec2(e,0.0))*5.0+uSeed)-h, fbm((q+vec2(0.0,e))*5.0+uSeed)-h)/e;
  vec3 N = normalize(vec3(-g*0.35 - q*0.9, 1.0));
  float lit = clamp(dot(N, normalize(vec3(-0.2, 0.9, 0.4))), 0.0, 1.0);
  vec3 col = mix(INK, NAVY, lit*0.75*uLight);
  float rim = smoothstep(0.0, -0.05, r) * smoothstep(-0.14, -0.03, r) * smoothstep(-0.2, 0.6, q.y);
  col += MIST * rim * 0.35 * uLight;
  // mousses et algues fines, ponctuées de lime
  float moss = smoothstep(0.62, 0.8, fbm(q*14.0+uSeed*3.0)) * smoothstep(-0.3, 0.5, q.y);
  col += LIME * moss * 0.12 * uLight;
  a *= uOpacity;
  o = vec4(col*a, a);
}`;

// ---------------------------------------------------------------- billet (écran 6)
export const ticketVS = /* glsl */`#version 300 es
in vec2 aPos;
uniform vec4 uRect; uniform vec2 uRes; uniform vec3 uTilt; // rx, ry, rz (radians)
uniform vec2 uPivot;
out vec2 vUv; out vec2 vScr; out float vShade;
void main(){
  vUv = aPos;
  vec2 sz = uRect.zw * uRes;
  vec3 p = vec3((aPos - uPivot) * sz, 0.0);
  float cz = cos(uTilt.z), sz2 = sin(uTilt.z);
  p.xy = mat2(cz, sz2, -sz2, cz) * p.xy;
  float cx = cos(uTilt.x), sx = sin(uTilt.x);
  p = vec3(p.x, p.y*cx - p.z*sx, p.y*sx + p.z*cx);
  float cy = cos(uTilt.y), sy = sin(uTilt.y);
  p = vec3(p.x*cy + p.z*sy, p.y, -p.x*sy + p.z*cy);
  float persp = 1400.0 / (1400.0 - p.z);
  vec2 scr = (uRect.xy + uPivot*uRect.zw) * uRes + p.xy * persp;
  vScr = scr / uRes;
  vShade = p.z;
  gl_Position = vec4(vScr*2.0-1.0, 0.0, 1.0);
}`;
export const ticketFS = /* glsl */`#version 300 es
${common}
in vec2 vUv; in vec2 vScr; in float vShade; out vec4 o;
uniform sampler2D uTex; uniform float uTime, uOpacity, uHover, uLight; uniform vec2 uM;
void main(){
  vec4 t = texture(uTex, vec2(vUv.x, 1.0-vUv.y));
  // reflet irisé qui suit le curseur (holographique : bleu, magenta, lime)
  float band = vUv.x*0.8 + vUv.y*0.5 - (uM.x*0.6 + 0.2) - sin(uTime*0.4)*0.05;
  vec3 iri = mix(mix(MIST, MAG, smoothstep(-0.1, 0.1, band)), LIME, smoothstep(0.1, 0.3, band));
  float sheen = exp(-pow(band/0.18, 2.0)) * (0.18 + 0.5*uHover);
  vec3 col = t.rgb;
  col += iri * sheen * t.a;
  // ombre portée du rocher sur le haut du billet
  col *= mix(0.25, 1.0, smoothstep(0.98, 0.72, vUv.y));
  col *= 0.75 + 0.25*uLight + vShade*0.002;
  float a = t.a * uOpacity;
  o = vec4(col*a, a);
}`;

// ---------------------------------------------------------------- lueur lointaine
export const glintFS = /* glsl */`#version 300 es
${common}
in vec2 vUv; in vec2 vScr; out vec4 o;
uniform float uTime, uOpacity;
void main(){
  vec2 q = vUv - 0.5;
  float r = length(q);
  float tw = 0.75 + 0.25*sin(uTime*2.3) * sin(uTime*1.7+1.0);
  float core = exp(-r*r*900.0);
  float halo = exp(-r*9.0)*0.35;
  float star = (exp(-abs(q.y)*260.0)*exp(-abs(q.x)*7.0) + exp(-abs(q.x)*260.0)*exp(-abs(q.y)*7.0)) * 0.6;
  vec3 col = vec3(1.0)*core + mix(LIME, MIST, 0.3)*(halo + star*tw);
  float a = clamp(core + halo + star*tw, 0.0, 1.0) * uOpacity;
  o = vec4(col*uOpacity, a*0.5);
}`;

// ---------------------------------------------------------------- composition finale : verre liquide, vignettage, grain
export const finalFS = /* glsl */`#version 300 es
${common}
in vec2 vUv; in vec2 vScr; out vec4 o;
uniform sampler2D uScene; uniform vec2 uRes; uniform float uTime;
uniform vec4 uPill;   // x, y, w, h (pixels, origine en bas à gauche)
uniform vec4 uPill2;  // bouton rond : cx, cy, r, 0
uniform float uVig;
float sdRound(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q,0.0)) + min(max(q.x,q.y),0.0) - r; }
void main(){
  vec2 uv = vUv; vec2 px = uv*uRes;
  vec3 col = texture(uScene, uv).rgb;
  // ---- verre liquide : réfraction de lentille sur les bords, flou léger, aberration chromatique
  vec2 c = uPill.xy + uPill.zw*0.5;
  float r = uPill.w*0.5;
  float d = sdRound(px - c, uPill.zw*0.5, r);
  if(d < 1.5){
    float inside = smoothstep(1.0, -1.0, d);
    float depth = clamp(-d / r, 0.0, 1.0);           // 0 au bord, 1 au centre
    float bevel = pow(1.0 - depth, 3.0);
    vec2 e = vec2(1.0, 0.0);
    vec2 grad = normalize(vec2(sdRound(px+e.xy-c,uPill.zw*0.5,r)-sdRound(px-e.xy-c,uPill.zw*0.5,r),
                               sdRound(px+e.yx-c,uPill.zw*0.5,r)-sdRound(px-e.yx-c,uPill.zw*0.5,r)) + 1e-5);
    vec2 off = -grad * bevel * 14.0 / uRes;
    vec3 acc = vec3(0.0); float wsum = 0.0;
    for(int i=0;i<12;i++){
      float a = float(i)*2.39996 + 0.5;
      float rr = sqrt(float(i)+0.5)/3.5;
      vec2 o2 = vec2(cos(a),sin(a))*rr*6.0/uRes;
      vec2 su = uv + off + o2;
      acc.r += texture(uScene, su + off*0.25).r;
      acc.g += texture(uScene, su).g;
      acc.b += texture(uScene, su - off*0.25).b;
      wsum += 1.0;
    }
    vec3 g = acc/wsum;
    g = mix(g, g*1.08 + MIST*0.035, 1.0);
    // reflet spéculaire : arc lumineux en haut à gauche, contre-reflet en bas
    float topLight = bevel * smoothstep(-0.2, 0.9, dot(-grad, normalize(vec2(-0.4, 1.0)))) ;
    float botLight = bevel * smoothstep(0.2, 1.0, dot(-grad, normalize(vec2(0.5, -1.0)))) * 0.4;
    g += vec3(1.0) * (topLight*0.22 + botLight*0.12);
    float edge = exp(-pow(d/1.2, 2.0));
    g += vec3(1.0) * edge * 0.18;
    col = mix(col, g, inside);
  }
  // ---- vignettage et grain
  vec2 q = uv - 0.5;
  col *= 1.0 - uVig*dot(q*vec2(1.1,1.3), q*vec2(1.1,1.3))*1.6;
  float gr = hash(px + fract(uTime)*vec2(91.7, 37.3)) - 0.5;
  col += gr * 0.028;
  o = vec4(col, 1.0);
}`;

export const copyFS = /* glsl */`#version 300 es
precision highp float; in vec2 vUv; in vec2 vScr; out vec4 o; uniform sampler2D uTex;
void main(){ o = texture(uTex, vUv); }`;
