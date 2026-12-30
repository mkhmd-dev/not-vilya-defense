/* =====================================================================
   shaders.js: everything the graphics card runs.

   The town is one mesh with two looks: `plan` (an outlined model) and
   `live` (the same streets at night). A ring of light spreads across the
   ground and swaps one for the other. There are no textures: windows,
   shopfronts, wet roads and lamps are all worked out per pixel.
   ===================================================================== */

const GLSL_BASICS = `
precision highp float; precision highp int;
uint mixBits(uint x){ x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float rnd(float a, float b, float c){                        // steady random number for a cell
  return float(mixBits(uint(int(a) + 4096) * 73856093u ^ uint(int(b) + 4096) * 19349663u ^ uint(int(c) + 4096) * 83492791u)) / 4294967295.;
}
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(rnd(i.x, i.y, 1.), rnd(i.x + 1., i.y, 1.), f.x), mix(rnd(i.x, i.y + 1., 1.), rnd(i.x + 1., i.y + 1., 1.), f.x), f.y); }
/* how much of a pixel (footprint f) is covered by the band |x| < h: keeps thin things smooth */
float band(float x, float h, float f){ return clamp(min(x + .5 * f, h) - max(x - .5 * f, -h), 0., f) / f; }
`;

const CITY_VERT =
  GLSL_BASICS +
  `
uniform mat4 viewMatrix, projectionMatrix; uniform sampler2D uTag;
in vec3 position; in vec4 aEdge; in float aAlong; in vec4 aNor; in vec4 aId;
out vec3 vP; out vec4 vE; out float vS; out float vZ; flat out vec3 vN; flat out vec4 vI; flat out vec4 vTag;
void main(){
  vP = position; vE = aEdge; vS = aAlong; vN = aNor.xyz; vI = aId;
  int b = int(aId.z + .5); vTag = texelFetch(uTag, ivec2(b & 127, b >> 7), 0);
  vec4 q = viewMatrix * vec4(position, 1.); vZ = -q.z; gl_Position = projectionMatrix * q;
}`;

const CITY_FRAG =
  GLSL_BASICS +
  `
uniform vec3 uCam, uRoute, uAlarm;
uniform float uLive, uExpo, uLines, uFocusZ, uHaze, uTime;
uniform vec2 uFocus, uFog; uniform vec4 uDof;
uniform vec4 uWave;                                            // centre x, z, radius, brightness of the ring
uniform vec4 uSeg[14]; uniform int uSegN; uniform float uNeon; // the lit route, as street segments
uniform vec4 uCar; uniform float uHead;                        // position and heading of the car, headlight strength
in vec3 vP; in vec4 vE; in float vS; in float vZ; flat in vec3 vN; flat in vec4 vI; flat in vec4 vTag;
layout(location = 0) out vec4 o;
const float GAP = 25.;                                         // LAMP_GAP in mesh.js

void main(){
  int T = int(vI.x + .5); float seed = vI.y, flag = vI.w;
  vec3 dx = dFdx(vP), dy = dFdy(vP);
  float px = max(length(dx), length(dy));                      // metres covered by one pixel
  float close = 1. - smoothstep(.05, .17, px);                 // brickwork and railings only up close
  vec3 N = normalize(vN), Vw = normalize(uCam - vP);
  float sun = max(dot(N, normalize(vec3(-.42, .72, .5))), 0.);
  float hb = rnd(seed, 7., 3.);
  vec3 plan = vec3(.043, .043, .067), live = vec3(0.); float line = 0.;

  float wd = distance(vP.xz, uWave.xy), night = uLive * smoothstep(uWave.z - 30., uWave.z + 4., wd);

  /* light thrown by the route, and by the car */
  float rd = 1e6;
  for (int i = 0; i < 14; i++) { if (i >= uSegN) break; vec2 a = uSeg[i].xy, q = uSeg[i].zw - a, r = vP.xz - a; r -= q * clamp(dot(r, q) / max(dot(q, q), 1e-3), 0., 1.); rd = min(rd, dot(r, r)); }
  rd = sqrt(rd);
  float neon = uNeon * exp(-max(vP.y - 1., 0.) / 6.5) * (T >= 7 && T != 11 ? .62 * exp(-rd / 3.6) + .20 * exp(-rd / 13.) : .62 * exp(-max(rd - 5., 0.) / 5.5));
  vec2 hp = vP.xz - uCar.xy; float hf = dot(hp, uCar.zw), hl = abs(hp.x * uCar.w - hp.y * uCar.z);
  float head = uHead * smoothstep(1.5, 6., hf) * exp(-hf / 24.) * smoothstep(.50, .10, hl / (hf + 3.)) * exp(-max(vP.y - .6, 0.) / 2.4);

  /* outlines: distance to each side of the face, held at about a pixel wide */
  if (T <= 6 || T == 11) {
    vec4 f = fwidth(vE) + 1e-4, w = max(vec4(T == 11 ? .045 : .14), .55 * f), c = clamp((w - vE) / f + .5, 0., 1.);
    if (T <= 1) c.z = 0.;
    if (T <= 1 || T == 5) c.xy *= .55;
    line = max(max(c.x, c.y), max(c.z, c.w)) * clamp(1.25 - px * .6, .18, 1.);
  }

  if (T <= 1) {                                                 /* ---- walls ---- */
    float W = vE.x + vE.y, H = vE.z + vE.w, u = vE.x, v = vE.z, fu = fwidth(u) + 1e-4, fv = fwidth(v) + 1e-4;
    bool modern = flag > .5, street = T == 0;
    float g = street ? 4.5 : 0., fh = 3.25, bays = max(1., floor(W / (modern ? 2.6 : 3.0) + .5)), bw = W / bays;
    float bi = floor(u / bw), cu = u - (bi + .5) * bw, fl = floor((v - g) / fh), cv = v - g - (fl + .5) * fh;
    float rows = floor((H - g - .4) / fh), ok = step(0., fl) * step(fl, rows - 1.);
    vec2 hs = modern ? vec2(.86, .82) : vec2(.55, 1.06);
    float win = band(cu, hs.x, fu) * band(cv + .06, hs.y, fv) * ok;
    float rim = band(cu, hs.x + .14, fu) * band(cv + .06, hs.y + .14, fv) * ok - win;
    float r = rnd(bi, fl, seed), r2 = rnd(bi + 31., fl, seed);
    float lit = step(r, modern ? .22 : .15) * (.42 + .62 * r2);
    float shop = street ? band(cu, bw * .5 - .32, fu) * band(v - 1.95, 1.5, fv) : 0.;
    float shopLit = step(rnd(floor(bi / 2.), 91., seed), .34) * (.42 + .5 * rnd(floor(bi / 2.), 92., seed));

    float ao = mix(.56, 1., smoothstep(0., 17., v)) * (street ? 1. : .86);
    plan = mix(vec3(.108, .106, .142), vec3(.194, .190, .238), sun * .75 + .25) * ao * (.9 + .22 * hb);
    plan = mix(plan, vec3(.98, .97, 1.06) * (mix(.29, .43, r2) + lit * 1.05), max(win, shop * .55) * .74 * mix(.5, 1., ao));

    vec3 stone = hb < .17 ? vec3(.285, .238, .238) : vec3(.40, .395, .425) * (.70 + .5 * rnd(seed, 3., 9.));
    float ds = mod(vS, GAP) - GAP * .5;
    float lamp = street ? exp(-ds * ds / 58.) * exp(-pow(max(v - 4.2, 0.) / 6.2, 1.25)) + .10 * exp(-v / 13.) : .02 * exp(-v / 9.);
    float relief = 1.;
    if (close > 0.) {
      float course = band(cv + fh * .5 - .16, .17, fv) * step(0., fl), cornice = band(H - v - .38, .42, fv);
      float under = smoothstep(1.5, 0., H - v - .8) * step(.8, H - v);
      float joints = v < g ? .16 * band(fract(v / .62) * .62 - .31, .05, fv) : 0.;
      float rail = (fl == 1. || fl == rows - 1.) ? band(cv + hs.y + .02, .06, fv) + band(cv + hs.y - .86, .045, fv) + .55 * band(cv + hs.y - .42, .42, fv) * band(fract(cu / .17) - .5, .16, fu / .17) : 0.;
      relief = mix(1., (.9 + .1 * smoothstep(0., .5, abs(cu) - hs.x)) * (1. + .5 * course + .55 * cornice - .5 * under - joints) * (.88 + .24 * noise(vec2(u, v) * 1.7 + seed)), close);
      relief *= 1. - .55 * clamp(rail, 0., 1.) * close * step(abs(cu), hs.x + .42);
    }
    vec3 light = vec3(.040, .041, .056) * (1. + .6 * sun) + vec3(1., .985, .97) * (lamp * 1.28 * uExpo + head * 1.6) + uRoute * neon * 1.7;
    live = stone * relief * light;
    float bars = close * max(band(cu, .045, fu), .8 * band(cv - .28, .04, fv));
    float veil = mix(1., .60 + .5 * smoothstep(.1, .5, abs(cu)) - .16 * cv, close);                // curtains, darker towards the ceiling
    vec3 pane = lit > 0. ? vec3(1., .955, .89) * lit * 1.12 * veil : vec3(.018, .019, .028) + .06 * lamp * uExpo;
    live = mix(live, pane * (1. - .82 * bars), win) + stone * rim * (.02 + lamp * .85) * uExpo;
    vec3 glass = shopLit > 0. ? vec3(1.02, .985, .93) * shopLit * 1.25 * (.70 + .3 * noise(vec2(u * 2., v * 1.3) + seed)) : vec3(.03, .03, .04) + .10 * lamp;
    live = mix(live, glass * (1. - .75 * close * band(fract(cu / 1.4 + .5) * 1.4 - .7, .05, fu)), shop);
    plan += uRoute * neon * .5;

    /* tags: red = holds the street in view, green = sees it for a moment, blue = on the list */
    float w = max(win, shop * .3);
    plan = mix(plan, mix(plan, uAlarm * 1.05, w * .95 + .10), vTag.r); live = mix(live, uAlarm * (.12 + w), vTag.r * .9);
    plan = mix(plan, mix(plan * 1.5, vec3(1.12), w), vTag.g); live = mix(live, vec3(1.1), vTag.g * w);
    vec3 M = uAlarm * (.34 + .28 * sun + .85 * w); plan = mix(plan, M, vTag.b); live = mix(live, M, vTag.b);
  }
  else if (T <= 6) {                                            /* ---- roofs, side walls, chimneys ---- */
    float tone = T == 4 ? .95 : T == 6 ? 1.25 : T == 5 ? .85 : 1.08;
    plan = mix(vec3(.124, .122, .158), vec3(.206, .202, .248), sun) * tone * (.88 + .26 * hb);
    if (T == 2 || T == 3) {                                     // dormer windows
      float W = vE.x + vE.y, fu = fwidth(vE.x) + 1e-4, fv = fwidth(vE.z) + 1e-4, bays = max(1., floor(W / 3. + .5)), bw = W / bays;
      float bi = floor(vE.x / bw), cu = vE.x - (bi + .5) * bw, inb = step(1., vE.x) * step(1., vE.y);
      float d = band(cu, .5, fu) * band(vE.z - 2.0, .82, fv) * inb, rr = rnd(bi, 50., seed);
      plan = mix(plan, vec3(.34, .335, .395) + .4 * step(rr, .1), d * .62);
      live = mix(vec3(0.), vec3(1., .96, .90) * step(rr, .13) * (.4 + .5 * rnd(bi, 51., seed)), d);
      line = max(line, (band(cu, .66, fu) * band(vE.z - 2.0, .98, fv) * inb - d) * .5 * clamp(1.1 - px * 1.6, 0., 1.));
    }
    if (T == 4 && flag < 1.5) {                                 // skylights
      vec2 q = vE.xz, c = floor(q / 4.6), z = q - (c + .5) * 4.6; float fr = fwidth(q.x) + fwidth(q.y) + 1e-4;
      plan = mix(plan, vec3(.31, .305, .36), .55 * step(rnd(c.x, c.y, seed), .2) * band(z.x, .5, fr) * band(z.y, .72, fr) * step(1.2, min(min(vE.x, vE.y), min(vE.z, vE.w))));
    }
    live += vec3(.015, .015, .023) * tone * (1. + 1.2 * sun) * (.7 + .6 * hb);
    vec3 A = mix(uAlarm * .80, uAlarm * 1.18, line); plan = mix(plan, A, vTag.r * (T == 4 ? .55 : .86)); live = mix(live, A * .8, vTag.r * .8);
    vec3 G = mix(vec3(.60, .595, .65), vec3(1.15), line); plan = mix(plan, G, vTag.g * (T == 4 ? .5 : .82)); live = mix(live, G * .7, vTag.g * .6);
    vec3 M = uAlarm * (T == 4 ? .74 : .54 + .4 * sun) + line * .3; plan = mix(plan, M, vTag.b); live = mix(live, M, vTag.b);
  }
  else if (T == 7) {                                            /* ---- streets ---- */
    bool real = flag > 1.5, paved = flag > 2.5 && flag < 3.5, oneWay = flag > 3.5;       // 2 a road, 3 a pavement, 4 a one-way road
    float s = vE.x, t = vE.y, at = abs(t), walk = flag > .5 ? 4.6 : 3.3, road = real ? seed / 100. : (flag > .5 ? 13.2 : 8.7) - walk, front = real ? road + 3.4 : road + walk;
    float fs = fwidth(s) + 1e-4, ft = fwidth(t) + 1e-4;
    float ds = mod(s, GAP) - GAP * .5, pool = exp(-(ds * ds + pow(at - road - .4, 2.) * 1.15) / 40.) + .16 * exp(-ds * ds / 120.);
    float w = paved ? 1. : real ? 0. : clamp((at - road) / ft + .5, 0., 1.), ends = min(s - vE.z, vE.w - s);
    if (real) { pool *= .62; neon *= .62; }                     // real streets are narrower, so the same light goes further
    float kerb = real ? (paved ? 0. : band(at - road + .12, .10, ft) * smoothstep(1., 6., ends)) : band(at - road, .09, ft);
    float dash = paved || oneWay ? 0. : band(t, .085, ft) * band(fract(s / 7.6) * 7.6 - 3.8, 1.55, fs) * step(6., ends);
    float zebra = real ? 0. : band(ends - 3.0, 1.55, fs) * band(fract(t / 1.15) * 1.15 - .575, .29, ft) * step(at, road - .5);
    if (oneWay) dash = band(fract(s / 26.) * 26. - 13. + at * 1.1, .30, fs + ft) * step(at, min(1.5, road * .55)) * step(5., ends);          // an arrow, pointing the way you may go
    float grain = noise(vP.xz * .34) * .6 + noise(vP.xz * 1.9) * .4;
    float slabs = close * (band(fract(s / 1.1) * 1.1 - .55, .022, fs) + band(fract(at / .8) * .8 - .4, .022, ft));
    plan = mix(vec3(.060, .060, .085), vec3(.100, .099, .130), w) + vec3(.30, .295, .335) * (pool * .20 + .30 * smoothstep(.40, .88, noise(vP.xz * .021)) * (1. - .5 * w));
    plan += vec3(.62, .61, .68) * dash * .62 + vec3(.3) * kerb * .26 * clamp(1.2 - px, 0., 1.) + uRoute * neon * .55;
    vec3 ground = mix(vec3(.118, .118, .140) * (.55 + .75 * grain), vec3(.265, .262, .285) * (.86 + .24 * noise(floor(vec2(s / 1.1, at / .8)) + .5)) * (1. - .32 * slabs), w);
    vec3 paint = vec3(.80, .79, .82) * (dash * .9 + zebra * .42);
    vec3 light = vec3(.13, .13, .17) + vec3(1., .985, .965) * ((pool * 2.05 + .16) * uExpo + head * 3.4);
    live = ground * light + paint * (.16 + pool * .75 * uExpo + head * .9) + vec3(.5) * kerb * (.03 + pool * .28) * uExpo + uRoute * neon * (.30 + .85 * ground);

    if (vZ < 240. && night > .01) {                             // rain on the road: lamps and windows smear towards you
      vec3 D = normalize(vec3(vN.x, 0., vN.z)), Q = vec3(-D.z, 0., D.x);
      vec2 b = (vec2(noise(vP.xz * 3.1), noise(vP.zx * 3.1 + 9.)) - .5) + (vec2(noise(vP.xz * 9.), noise(vP.zx * 9. + 5.)) - .5) * .7;
      b *= .021 * clamp(1.3 - px * 5., .12, 1.);                 // rough, not rippling
      vec3 up = normalize(vec3(b.x, 1., b.y)), R = reflect(-Vw, up);
      float puddle = smoothstep(.30, .70, noise(vP.xz * .16 + 3.)), lift = 6.3 / max(R.y, .02);
      float ls = s + dot(R, D) * lift, lt = t + dot(R, Q) * lift, off = abs(lt) - road - .6;      // where the mirrored ray meets lamp height
      float sheen = exp(-abs(mod(ls, GAP) - GAP * .5) / 6.5) * exp(-off * off / (1.2 + lift * .045));
      float rt = dot(R, Q), k = (sign(rt) * front - t) / (abs(rt) < 1e-3 ? 1e-3 : rt), hs = s + dot(R, D) * k, hy = max(R.y, 0.) * k;
      float c1 = rnd(floor(hs / 6.), sign(rt), 71.), c2 = rnd(floor(hs / 3.), floor((hy - 4.5) / 3.25), 72. + sign(rt));
      float panes = step(c1, .36) * smoothstep(0., .8, 2.7 - abs(fract(hs / 6.) * 6. - 3.)) * smoothstep(3.9, 2.6, hy)
                  + step(c2, .14) * step(4.5, hy) * smoothstep(23., 19., hy) * smoothstep(0., .5, .9 - abs(fract(hs / 3.) * 3. - 1.5)) * .8;
      float grazing = .05 + .95 * pow(1. - clamp(Vw.y, 0., 1.), 4.);
      live += vec3(1., .985, .96) * (sheen * (.30 + .95 * puddle) * (.12 + grazing) + panes * grazing * (.22 + .80 * puddle)) * mix(1., .22, w) * uExpo * exp(-vZ / 170.);
    }
  }
  else if (T == 8) {                                            /* ---- crossings ---- */
    float d1 = length(vE.xy), d2 = length(vE.zw), d = min(d1, d2), f = fwidth(d) + 1e-4;
    float w = flag > 2.5 ? 1. : flag > 1.5 ? 0. : 1. - clamp((d - 3.3) / f + .5, 0., 1.), pool = flag > 1.5 ? .22 : exp(-d1 * d1 / 64.) + exp(-d2 * d2 / 64.);
    float grain = noise(vP.xz * .34) * .6 + noise(vP.xz * 1.9) * .4;
    plan = mix(vec3(.060, .060, .085), vec3(.100, .099, .130), w) + vec3(.30, .295, .335) * (pool * .16 + .07 + .36 * smoothstep(.40, .88, noise(vP.xz * .021))) + uRoute * neon * .55;
    vec3 ground = mix(vec3(.118, .118, .140) * (.55 + .75 * grain), vec3(.265, .262, .285), w);
    live = ground * (vec3(.10, .10, .135) + vec3(1., .985, .965) * ((pool * 1.35 + .14) * uExpo + head * 3.4)) + uRoute * neon * (.40 + 1.1 * ground);
  }
  else if (T == 9) {                                            /* ---- squares ---- */
    vec2 q = vE.xy, fq = fwidth(q) + 1e-4, cl = floor(q / 27.), c = (fract(q / 27.) - .5) * 27. - (vec2(rnd(cl.x, cl.y, 4.), rnd(cl.x, cl.y, 5.)) - .5) * 13.;
    float pool = exp(-dot(c, c) / 110.) * (.45 + .9 * rnd(cl.x, cl.y, 6.)), slabs = (band((fract(q.x / 3.2) - .5) * 3.2, .05, fq.x) + band((fract(q.y / 3.2) - .5) * 3.2, .05, fq.y)) * clamp(1.1 - px * 1.1, 0., 1.);
    float grain = noise(vP.xz * .22);
    plan = vec3(.104, .103, .136) * (.85 + .3 * grain) + vec3(.30, .295, .335) * pool * .30 + vec3(.05) * slabs + uRoute * neon * .5;
    live = vec3(.235, .232, .255) * (.72 + .5 * grain) * (1. - .3 * slabs) * (vec3(.13, .13, .165) + vec3(1., .985, .965) * ((pool * 1.9 + .30) * uExpo + head * 3.)) + uRoute * neon * .5;
  }
  else if (T == 10) {                                           /* ---- courtyards ---- */
    vec2 q = vE.xy, fq = fwidth(q) + 1e-4;
    plan = vec3(.074, .074, .100) + vec3(.050) * (band((fract(q.x / 9.) - .5) * 9., .06, fq.x) + band((fract(q.y / 9.) - .5) * 9., .06, fq.y)) * clamp(1. - px * .7, 0., 1.);
    live = vec3(.012, .012, .018);
  }
  else if (T == 12) {                                           /* ---- open ground on a real map ---- */
    float grain = noise(vP.xz * .22), slabs = (band((fract(vP.x / 3.2) - .5) * 3.2, .05, fwidth(vP.x) + 1e-4) + band((fract(vP.z / 3.2) - .5) * 3.2, .05, fwidth(vP.z) + 1e-4)) * clamp(1.1 - px * 1.1, 0., 1.) * flag;
    plan = mix(vec3(.086, .085, .114), vec3(.108, .107, .140), flag) * (.86 + .28 * grain) + vec3(.045) * slabs + uRoute * neon * .5;
    live = mix(vec3(.10, .10, .115), vec3(.19, .188, .205), flag) * (.7 + .5 * grain) * (vec3(.16, .16, .20) + vec3(1., .985, .965) * .16 * uExpo + head * 2.6) + uRoute * neon * .4;
  }
  else if (T == 13) {                                           /* ---- parks: treetops from above ---- */
    float trees = noise(vP.xz * .13) * .55 + noise(vP.xz * .41) * .45, crown = smoothstep(.46, .62, trees);
    plan = mix(vec3(.066, .088, .090), vec3(.108, .142, .138), crown) * (.8 + .4 * noise(vP.xz * 1.1));
    live = mix(vec3(.012, .017, .018), vec3(.026, .036, .036), crown) + uRoute * neon * .2;
  }
  else if (T == 14) {                                           /* ---- water ---- */
    float wave = noise(vP.xz * vec2(.05, .16) + uTime * .05) * .6 + noise(vP.xz * vec2(.17, .5) - uTime * .08) * .4;
    plan = vec3(.050, .058, .092) + vec3(.050, .056, .076) * smoothstep(.56, .70, wave); live = vec3(.010, .013, .024) + vec3(.09, .09, .10) * smoothstep(.62, .78, wave);
  }
  else {                                                        /* ---- parked cars ---- */
    plan = vec3(.10, .098, .13) * (.7 + .6 * sun); live = vec3(.060, .060, .074) * (.45 + 1.4 * sun) * uExpo + vec3(.3) * head + uRoute * neon * .3; line *= .7;
  }

  /* ---- put the two looks together ---- */
  float held = max(vTag.r, max(vTag.g, vTag.b));
  live = live / (1. + max(dot(live, vec3(.333)) - .55, 0.) * .9);        // stop pavements burning out
  vec3 col = mix(plan, live, night);
  if (T <= 6 || T == 11) col = mix(col, mix(vec3(.50, .492, .562), vec3(.10, .10, .125), night), line * uLines * mix(.88, .30, night) * (1. - held));
  float front = (wd - uWave.z) / 9.; col += uWave.w * exp(-front * front) * (vec3(.42, .40, .52) * .55 + vec3(.95, .92, 1.1) * line);

  vec3 bg = mix(vec3(.034, .034, .052), vec3(.010, .010, .018), night);
  col = mix(col, mix(bg, vec3(.050, .050, .080), uHaze * 40.), 1. - exp(-vZ * uHaze));
  col = mix(col, bg, smoothstep(uFog.x, uFog.y, distance(vP.xz, uFocus)));

  /* alpha carries how far out of focus this pixel is */
  float z = vZ - uFocusZ, blur = z > 0. ? smoothstep(uDof.x, uDof.y, z) : smoothstep(uDof.x * .7, uDof.z, -z);
  o = vec4(col, blur * uDof.w);
}`;

/* ---- glowing lines: every segment is a capsule drawn in screen space ---- */
const LINE_VERT = `
precision highp float;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform vec2 uRes; uniform float uPx;
uniform vec4 uW;                                               // width in metres, min px, max px, glow px
in vec2 position; in vec3 iA; in vec3 iB; in vec2 iS;
out vec2 vQ; flat out float vL; flat out vec2 vH; flat out vec2 vWz; flat out vec2 vS;
void main(){
  vec4 a = viewMatrix * modelMatrix * vec4(iA, 1.), b = viewMatrix * modelMatrix * vec4(iB, 1.);
  float sa = iS.x, sb = iS.y; const float NEAR = -.4;
  if (a.z > NEAR && b.z > NEAR) { gl_Position = vec4(2., 2., 2., 1.); return; }
  if (a.z > NEAR) { float t = (NEAR - b.z) / (a.z - b.z); a = mix(b, a, t); sa = mix(sb, sa, t); }
  if (b.z > NEAR) { float t = (NEAR - a.z) / (b.z - a.z); b = mix(a, b, t); sb = mix(sa, sb, t); }
  vec4 ca = projectionMatrix * a, cb = projectionMatrix * b;
  vec2 pa = ca.xy / ca.w * uRes * .5, pb = cb.xy / cb.w * uRes * .5;
  float k = projectionMatrix[1][1] * uRes.y * .5;
  float ha = clamp(uW.x * k / ca.w, uW.y * uPx, uW.z * uPx) * .5, hb = clamp(uW.x * k / cb.w, uW.y * uPx, uW.z * uPx) * .5;
  vec2 d = pb - pa; float L = length(d); d = L > 1e-3 ? d / L : vec2(1., 0.); vec2 n = vec2(-d.y, d.x);
  float r = max(ha, hb) + uW.w * uPx, t = position.x < .5 ? 0. : 1.;
  vec2 p = (t < .5 ? pa - d * r : pb + d * r) + n * position.y * r;
  vQ = vec2(t < .5 ? -r : L + r, position.y * r); vL = L; vH = vec2(ha, hb); vWz = vec2(ca.w, cb.w); vS = vec2(sa, sb);
  gl_Position = vec4(p / (uRes * .5), mix(ca.z / ca.w, cb.z / cb.w, t), 1.);
}`;
const LINE_FRAG = `
precision highp float;
uniform vec3 uCol; uniform vec4 uW; uniform float uPx, uGlow, uFlow;
uniform vec4 uOn;                                              // opacity, drawn from, drawn to, brightness of the tip
uniform vec3 uDash;                                            // length, share that is on, offset
in vec2 vQ; flat in float vL; flat in vec2 vH; flat in vec2 vWz; flat in vec2 vS;
layout(location = 0) out vec4 o;
void main(){
  float x = clamp(vQ.x, 0., vL), t = vL > 0. ? x / vL : 0., hw = mix(vH.x, vH.y, t), d = length(vec2(vQ.x - x, vQ.y));
  float s = mix(vS.x, vS.y, (t / vWz.y) / mix(1. / vWz.x, 1. / vWz.y, t));
  if (s < uOn.y - .01 || s > uOn.z + .01) discard;
  float core = clamp(hw - d + .5, 0., 1.), e = max(d - hw, 0.) / (uW.w * uPx);
  float glow = uGlow * exp(-e * e * 3.2) * smoothstep(1., .55, e);
  if (uDash.x > 0.) { float p = fract((s - uDash.z) / uDash.x), f = max(fwidth(s) / uDash.x, 1e-4), on = clamp((uDash.y * .5 - abs(p - .5)) / f + .5, 0., 1.); core *= on; glow *= on; }
  float tip = uOn.w * exp(-(uOn.z - s) / 14.);
  float run = uFlow > 0. ? pow(max(0., 1. - abs(fract(s / 120. - uFlow) - .5) * 9.), 2.) : 0.;
  vec3 c = uCol + (vec3(1.) - uCol) * clamp(tip * .85 + run * .38, 0., 1.);
#ifdef HALO
  o = vec4(uCol * glow * uOn.x * (1. + .5 * tip), 0.);
#else
  o = vec4(c * core * (1. + .3 * tip) * uOn.x, core * uOn.x);
#endif
}`;

/* ---- what each street camera sees, laid flat on the ground ---- */
const CONE_VERT = `
precision highp float;
uniform mat4 viewMatrix, projectionMatrix; uniform float uTime, uSweep; uniform vec4 uGrow;
in vec2 position; in vec4 iP; /* x, z, looking x, looking z */ in vec4 iR; /* range, half angle, phase, alarm */
out vec2 vQ; flat out vec2 vR; flat out float vHot;
void main(){
  float a = sin(uTime * .55 + iR.z * 6.283) * uSweep; vec2 d = iP.zw, e = vec2(d.x * cos(a) - d.y * sin(a), d.x * sin(a) + d.y * cos(a));
  float g = clamp((uGrow.z - distance(iP.xy, uGrow.xy)) / 70., 0., 1.); g = 1. - pow(1. - g, 3.);
  float R = iR.x * g, W = R * sin(iR.y); vec2 q = vec2(position.x * R * 1.02 - .6, position.y * (W + .8));
  vec2 p = iP.xy + e * q.x + vec2(-e.y, e.x) * q.y; vQ = q; vR = vec2(R, iR.y); vHot = iR.w;
  gl_Position = g <= 0. ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(p.x, .45, p.y, 1.);
}`;
const CONE_FRAG = `
precision highp float;
uniform vec3 uCol, uAlarm; uniform vec2 uAmt; /* fill, outline */ uniform float uPx;
in vec2 vQ; flat in vec2 vR; flat in float vHot; layout(location = 0) out vec4 o;
void main(){
  float r = length(vQ), side = vQ.x * sin(vR.y) - abs(vQ.y) * cos(vR.y), d = min(side, vR.x - r), f = fwidth(d) + 1e-4, inside = clamp(d / f + .5, 0., 1.);
  float ln = inside * (1. - clamp((d - max(.16, .8 * uPx * f)) / f + .5, 0., 1.));
  float a = max(inside * mix(uAmt.x, .62, vHot) * mix(1., .62, clamp(r / max(vR.x, 1.), 0., 1.)), ln * mix(uAmt.y, 1., vHot));
  o = vec4(mix(uCol, uAlarm, vHot) * mix(.72, 1.05, ln) * a, a * .9);
}`;

/* ---- the same for a real map, where the view stops at real walls ---- */
const VIEW_VERT = `
precision highp float; uniform mat4 viewMatrix, projectionMatrix; uniform vec4 uGrow; uniform vec2 uFocus, uFog;
in vec3 position; in vec2 aView; /* distance out from the camera 0..1, alarm */ out float vOut; flat out float vHot; out float vIn;
void main(){ vOut = aView.x; vHot = aView.y; vIn = clamp((uGrow.z - distance(position.xz, uGrow.xy)) / 40., 0., 1.) * (1. - smoothstep(uFog.x, uFog.y, distance(position.xz, uFocus))); gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`;
const VIEW_FRAG = `
precision highp float; uniform vec3 uCol, uAlarm; uniform vec2 uAmt; in float vOut; flat in float vHot; in float vIn; layout(location = 0) out vec4 o;
void main(){ float a = mix(uAmt.x, .62, vHot) * mix(1., .45, vOut) * vIn; o = vec4(mix(uCol, uAlarm, vHot) * .74 * a, a * .9); }`;

/* ---- small marks that always face you: camera diamonds, dots, lamps, people ---- */
const MARK_VERT = `
precision highp float;
uniform mat4 viewMatrix, projectionMatrix; uniform vec2 uRes, uLim, uFocus, uFog; uniform float uPx, uFar; uniform vec4 uGrow;
in vec2 position; in vec4 iP; /* x, y, z, radius */ in vec4 iC; in float iK;
out vec2 vQ; flat out vec4 vC; flat out float vR; flat out int vK;
void main(){
  vec4 q = viewMatrix * vec4(iP.xyz, 1.), c = projectionMatrix * q; float k = projectionMatrix[1][1] * uRes.y * .5;
  float r = clamp(iP.w * k / c.w, uLim.x * uPx, uLim.y * uPx); vR = r; vQ = position * (r + 2. * uPx); vC = iC; vK = int(iK + .5);
  vC.a *= 1. - smoothstep(uFar, uFar * 1.35, -q.z);
  if (uGrow.w > .5) vC.a *= clamp((uGrow.z - distance(iP.xz, uGrow.xy)) / 30., 0., 1.) * (1. - smoothstep(uFog.x, uFog.y, distance(iP.xz, uFocus)));
  gl_Position = vC.a < .004 || q.z > -.5 ? vec4(2., 2., 2., 1.) : vec4(c.xy + vQ / (uRes * .5) * c.w, c.zw);
}`;
const MARK_FRAG = `
precision highp float;
uniform float uPx, uFade; in vec2 vQ; flat in vec4 vC; flat in float vR; flat in int vK; layout(location = 0) out vec4 o;
void main(){
  float a = 0., g = 0.; vec2 q = abs(vQ); float A = vC.a * uFade;
  if (vK == 0) {                                               // diamond with a centre line
    float d = (q.x + q.y - vR) * .7071, w = max(vR * .085, .7 * uPx);
    a = clamp(w - abs(d + w) + .5, 0., 1.); a = max(a, clamp(w * .8 - q.x + .5, 0., 1.) * step(q.x + q.y, vR));
    g = .42 * exp(-max(d, 0.) * max(d, 0.) / (vR * vR * .06 + 1.)) * smoothstep(2. * uPx, 0., d) + .10 * step(d, 0.);
    if (vR < 4.2 * uPx) { a = clamp(vR * .9 - (q.x + q.y) + .5, 0., 1.); g = 0.; }
  } else if (vK == 1) a = clamp(vR - length(vQ) + .5, 0., 1.);  // dot
  else if (vK == 2) { float d = length(vQ) / vR; g = pow(max(1. - d, 0.), 2.6) + 1.2 * smoothstep(.15, .09, d) * step(5. * uPx, vR); } // glow
  else {                                                       // someone standing there
    vec2 p = vQ / vR; float body = max(abs(p.x) - mix(.13, .27, smoothstep(-1., .35, p.y)), max(p.y - .56, -1. - p.y));
    a = clamp(.5 - min(length(p - vec2(0., .74)) - .17, body) * vR, 0., 1.);
  }
  o = vec4(vC.rgb * (a + g) * A, (vK == 2 ? 0. : clamp(a + g, 0., 1.)) * A);
}`;

/* ---- rings painted on the ground ---- */
const RING_VERT = `
precision highp float; uniform mat4 viewMatrix, projectionMatrix;
in vec2 position; in vec4 iP; /* x, y, z, radius */ in vec4 iC; in vec4 iF; /* line px, fill, glow in metres */
out vec2 vQ; flat out vec4 vC; flat out vec4 vF; flat out float vR;
void main(){ float r = iP.w * 1.25 + iF.z * 2.; vQ = position * r; vC = iC; vF = iF; vR = iP.w;
  gl_Position = iC.a < .004 ? vec4(2., 2., 2., 1.) : projectionMatrix * viewMatrix * vec4(iP.x + vQ.x, iP.y, iP.z + vQ.y, 1.); }`;
const RING_FRAG = `
precision highp float; uniform float uPx;
in vec2 vQ; flat in vec4 vC; flat in vec4 vF; flat in float vR; layout(location = 0) out vec4 o;
void main(){
  float d = length(vQ) - vR, f = fwidth(d) + 1e-4, w = vF.x * uPx * .5 * f;
  float ln = clamp((w - abs(d)) / f + .5, 0., 1.), gl = .5 * exp(-d * d / (vF.z * vF.z + 1e-3)), fi = vF.y * clamp(-d / f + .5, 0., 1.), a = max(ln, fi);
  o = vec4(vC.rgb * (max(ln, gl) + fi * .9) * vC.a, (a * .95 + gl * .25) * vC.a);
}`;

/* ---- the one big cone in the opening shot ---- */
const FAN_VERT = `
precision highp float; uniform mat4 viewMatrix, projectionMatrix; uniform vec4 uAt; uniform vec2 uFan; /* range, half angle */
in vec2 position; out vec2 vQ;
void main(){ float R = uFan.x; vQ = vec2(position.x * R * 1.02, position.y * R * sin(uFan.y) * 1.02); vec2 e = uAt.zw, p = uAt.xy + e * vQ.x + vec2(-e.y, e.x) * vQ.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(p.x, .06, p.y, 1.); }`;
const FAN_FRAG = `
precision highp float; uniform vec2 uFan, uAmt; uniform vec3 uCol; uniform float uPx, uTime; in vec2 vQ; layout(location = 0) out vec4 o;
void main(){
  float r = length(vQ), side = vQ.x * sin(uFan.y) - abs(vQ.y) * cos(uFan.y), d = min(side, uFan.x - r), f = fwidth(d) + 1e-4;
  float inside = clamp(d / f + .5, 0., 1.), ln = inside * (1. - clamp((d - 1.0 * uPx * f) / f + .5, 0., 1.)), gl = inside * exp(-d * d / .5) * .5;
  float scan = pow(max(0., 1. - abs(fract(r / 26. - uTime * .22) - .5) * 7.), 2.) * .35;
  float a = inside * uAmt.x * (1. + scan); o = vec4(uCol * (a + max(ln, gl) * uAmt.y), a * .72 + ln * uAmt.y * .7);
}`;

/* ---- finishing: blur, bloom, vignette, grain ---- */
const FULL_VERT = `precision highp float; in vec2 position; out vec2 v; void main(){ v = position * .5 + .5; gl_Position = vec4(position, 0., 1.); }`;
const DOWN_FRAG = `precision highp float; uniform sampler2D uT; uniform vec2 uD; in vec2 v; layout(location = 0) out vec4 o;
void main(){ o = min(.25 * (texture(uT, v + uD * vec2(-1., -1.)) + texture(uT, v + uD * vec2(1., -1.)) + texture(uT, v + uD * vec2(-1., 1.)) + texture(uT, v + uD * vec2(1., 1.))), vec4(4.)); }`;
const BLUR_FRAG = `precision highp float; uniform sampler2D uT; uniform vec2 uD; in vec2 v; layout(location = 0) out vec4 o;
void main(){ o = texture(uT, v) * .2042 + (texture(uT, v + uD * 1.3846) + texture(uT, v - uD * 1.3846)) * .3040 + (texture(uT, v + uD * 3.2308) + texture(uT, v - uD * 3.2308)) * .0939; }`;
const FINAL_FRAG = `precision highp float; uniform sampler2D uT, uB, uC; uniform vec4 uMix; /* bloom, vignette, grain, brightness */
uniform vec4 uShade; /* dark corner behind the words: width, height, how dark, how low */ uniform float uTime; in vec2 v; layout(location = 0) out vec4 o;
float dither(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
void main(){
  vec4 s = texture(uT, v); vec3 b = texture(uB, v).rgb, c = texture(uC, v).rgb;
  vec3 k = mix(s.rgb, b, smoothstep(0., 1., s.a) * .92);
  k += (max(b - .42, 0.) * .55 + max(c - .20, 0.) * .85) * uMix.x;
  vec2 q = v - .5; k *= 1. - uMix.y * smoothstep(.18, .95, dot(q, q) * 2.1);
  k *= mix(1. - uShade.z, 1., smoothstep(.30, 1.05, length(vec2(v.x, v.y - uShade.w) / max(uShade.xy, vec2(.001)))));
  k /= 1. + max(max(k.r, max(k.g, k.b)) - 1., 0.) * .8;
  k += (dither(gl_FragCoord.xy + fract(uTime) * 61.) - .5) * uMix.z;
  o = vec4(max(k, 0.) * uMix.w, 1.);
}`;
