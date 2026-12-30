/* =====================================================================
   film.js: the story, told by scrolling.

   Time is a number `T`: 0 is the first beat, 1 the second, and so on, with
   the fraction saying how far through the beat you are. Everything on
   screen is worked out from T, so the film plays forwards, backwards and
   at any speed. index.html holds the words; this file holds the pictures.
   ===================================================================== */

/* Which beat is which, in the same order as the <article>s in index.html:
    0 the opening street      5 route three              10 the route changes
    1 the whole city          6 pick one                 11 the quiet detour
    2 three ways across       7 every turn and crossing  12 what this is
    3 route one               8 the drive                13 the rooftop
    4 route two               9 trouble ahead            14 the planner, 15 the end */

function emptyShot() {
  return {
    pos: [0, 0, 0],
    tgt: [0, 0, 0],
    dist: 100,
    fov: 30,
    shift: [0, 0],
    live: 0,
    expo: 1,
    lines: 1,
    haze: 0,
    focus: [0, 0],
    fog: [430, 720],
    dof: [140, 520, 260, 1],
    wave: [0, 0, 1e5, 0],
    grow: [0, 0, 1e5],
    car: [0, 0, 1, 0],
    head: 0,
    bloom: 1,
    vignette: 0.5,
    grain: 0.028,
    fade: 1,
    shade: [1, 1, 0, 0],
    sky: 0,
  };
}

/* A camera is [x, z, y, heading, height angle, distance, lens, shift x, shift y].
   It looks at x, z, y. Heading -90° looks west. The shift slides the picture across the screen. */
function placeCamera(S, c) {
  const [x, z, y, az, el, d, fov] = c,
    h = Math.cos(el) * d;
  S.shift = [c[7], c[8]];
  S.tgt = [x, y, z];
  S.pos = [x - Math.sin(az) * h, y + Math.sin(el) * d, z + Math.cos(az) * h];
  S.dist = d;
  S.fov = fov;
  S.focus = [x, z];
  return S;
}
function blendCamera(a, b, t, rise) {
  if (t <= 0) return a;
  if (t >= 1) return b;
  let turn = (b[3] - a[3]) % (2 * Math.PI);
  if (turn > Math.PI) turn -= 2 * Math.PI;
  if (turn < -Math.PI) turn += 2 * Math.PI;
  const e = ease(t),
    up = rise ? ease(t * 1.45) : e,
    back = rise ? ease((t - 0.1) / 0.9) : e;
  return [
    mix(a[0], b[0], back),
    mix(a[1], b[1], back),
    mix(a[2], b[2], e),
    a[3] + turn * back,
    mix(a[4], b[4], up),
    Math.exp(mix(Math.log(a[5]), Math.log(b[5]), back)),
    mix(a[6], b[6], e),
    mix(a[7], b[7], e),
    mix(a[8], b[8], e),
  ];
}

/* Point a camera so that every place in `pts` lands inside a box on the screen.
   The box is [left, top, right, bottom] as fractions, so it can dodge the words. */
function compose(pts, az, el, fov, box, aspect) {
  const t = Math.tan((fov * Math.PI) / 360),
    ce = Math.cos(el),
    se = Math.sin(el),
    sa = Math.sin(az),
    ca = Math.cos(az);
  const f = [sa * ce, -se, -ca * ce],
    r = [ca, 0, sa],
    u = [sa * se, ce, -ca * se];
  let x = pts.reduce((s, p) => s + p[0], 0) / pts.length,
    z = pts.reduce((s, p) => s + p[1], 0) / pts.length,
    d = 600;
  const bx = box[0] + box[2] - 1,
    by = 1 - (box[1] + box[3]),
    bw = 2 * (box[2] - box[0]),
    bh = 2 * (box[3] - box[1]);
  for (let k = 0; k < 16; k++) {
    let x0 = 1e9,
      x1 = -1e9,
      y0 = 1e9,
      y1 = -1e9;
    for (const p of pts) {
      const v = [p[0] - x + f[0] * d, 8 + f[1] * d, p[1] - z + f[2] * d],
        w = Math.max(1, v[0] * f[0] + v[1] * f[1] + v[2] * f[2]);
      const a = (v[0] * r[0] + v[2] * r[2]) / w / (t * aspect),
        b = (v[0] * u[0] + v[1] * u[1] + v[2] * u[2]) / w / t;
      x0 = Math.min(x0, a);
      x1 = Math.max(x1, a);
      y0 = Math.min(y0, b);
      y1 = Math.max(y1, b);
    }
    d *= mix(1, Math.max((x1 - x0) / bw, (y1 - y0) / bh), 0.85);
    const dx = (bx - (x0 + x1) / 2) * t * aspect * d,
      dy = ((by - (y0 + y1) / 2) * t * d) / se;
    x -= r[0] * dx + sa * dy;
    z -= r[2] * dx - ca * dy;
  }
  return [x, z, d];
}

function createFilm(engine, world, view) {
  const { city } = world,
    F = city.film,
    { INK } = engine,
    W = Math.PI / 2,
    still = view.still;
  const nodeP = i => city.nodes[i].p,
    mid = (a, b, t) => Vec.lerp(nodeP(a), nodeP(b), t == null ? 0.5 : t);

  /* ---- routes ---- */
  const join = [...F.one.pts.slice(0, F.one.path.indexOf(FILM.breakAt)), ...F.fresh.pts];
  const path = {
    direct: createPath(F.direct.pts),
    one: createPath(F.one.pts),
    two: createPath(F.two.pts),
    three: createPath(F.three.pts),
    join: createPath(join),
  };
  const neonStyle = { colour: INK.route, w: [4.2, 2.6, 9.5, 14], glow: 0.42, order: 22 },
    thinStyle = { colour: [0.92, 0.91, 0.96], w: [0.8, 1.1, 2.2, 5], glow: 0.16, order: 18 };
  const neon = {},
    thin = {},
    dash = {};
  for (const k of ['one', 'two', 'three', 'join']) neon[k] = engine.lines(neonStyle).path(path[k].pts, 1.6);
  for (const k of ['one', 'two', 'three', 'direct']) thin[k] = engine.lines(thinStyle).path(path[k].pts, 1.5);
  dash.direct = engine
    .lines(Object.assign({}, thinStyle, { dash: [15, 0.56, 0], w: [1.1, 1.5, 3, 5], order: 19 }))
    .path(path.direct.pts, 1.5);
  const breakS = path.one.at[F.one.path.indexOf(FILM.breakAt)],
    fork = path.one.at[F.one.path.indexOf(153)];
  dash.old = engine
    .lines(Object.assign({}, thinStyle, { dash: [11, 0.56, 0], w: [1.1, 1.6, 3.4, 5], order: 19 }))
    .path(path.one.pts, 1.5);

  /* ---- the car, the opening camera, sight lines ---- */
  const car = engine.lines({ colour: INK.white, w: [0.11, 1.3, 3.2, 8], glow: 0.5, order: 29 }).set(CAR_LINES);
  const beam = engine.lines({ colour: INK.route, w: [0.16, 1.2, 2.6, 8], glow: 0.5, order: 24 }),
    pole = engine.lines({ colour: INK.white, w: [0.16, 1.2, 3.4, 8], glow: 0.45, order: 24 });
  const view1 = engine.lines({ colour: INK.alarm, w: [0.7, 2.2, 5, 11], glow: 0.5, order: 27 });
  const ring = engine.rings(28, {}),
    mark = engine.marks(40, { lim: [3, 26], order: 33 });

  const cam0 = city.opening,
    n0 = nodeP(FILM.opening[0]),
    d0 = Vec.norm(Vec.sub(nodeP(FILM.opening[1]), n0)),
    w0 = [-d0[1], d0[0]];
  const inStreet = (s, t) => Vec.add(Vec.add(n0, Vec.mul(d0, s)), Vec.mul(w0, t)),
    carAt = inStreet(37, -1.9),
    aim0 = Vec.norm(Vec.sub(carAt, cam0.p));
  beam.set([[cam0.p[0], 6.6, cam0.p[1], carAt[0], 1, carAt[1], 0, 1]]);
  pole.set([[cam0.p[0], 0, cam0.p[1], cam0.p[0], 5.7, cam0.p[1], 0, 1]]);
  engine.fan.u.uAt.value.set(cam0.p[0], cam0.p[1], aim0[0], aim0[1]);

  /* what overlooks what */
  const B = id => city.buildings[id - 1],
    site = B(city.sites[0]),
    roofs = F.direct.hot.map(B);
  const overlook = roofs.filter(b => Vec.dist(b.c, mid(186, 204)) < 60 && b.edges.length === 1)[0] || roofs[0];
  const facing = (b, e) => {
    const E = city.edges[e],
      A = nodeP(E.a),
      d = Vec.norm(Vec.sub(nodeP(E.b), A));
    return Vec.add(A, Vec.mul(d, Vec.dot(Vec.sub(b.front, A), d)));
  };
  const sightP = facing(overlook, overlook.edges[0]),
    sightQ = Vec.lerp(sightP, nodeP(186), 0.32);
  view1.set([[overlook.front[0], overlook.h + 2.6, overlook.front[1], sightQ[0], 1.2, sightQ[1], 0, 1]]);
  const trouble = mid(...FILM.trouble, 0.42);

  /* corners and crossings along route one */
  const turns = [],
    crossings = [];
  F.one.path.forEach((n, i) => {
    if (!i || i === F.one.path.length - 1) return;
    const [p, q, r] = [F.one.pts[i - 1], F.one.pts[i], F.one.pts[i + 1]];
    (Vec.dot(Vec.norm(Vec.sub(q, p)), Vec.norm(Vec.sub(r, q))) < 0.72 ? turns : crossings).push({
      p: q,
      s: path.one.at[i],
    });
  });
  const minutes = [];
  for (let k = 30; k < F.one.secs - 8; k += 30)
    minutes.push({
      s: (path.one.len * k) / F.one.secs,
      text: Math.floor(k / 60) + ':' + String(k % 60).padStart(2, '0'),
    });

  /* ---- framing: phones turn the map so the route runs up the screen, and keep the words below it ---- */
  const swing = () => (view.portrait ? 0.74 : 0);
  const room = () => (view.portrait ? [0.07, 0.19, 0.93, 0.62] : [0.39, 0.13, 0.95, 0.84]);
  const memo = new Map();
  function fitTo(name, pts, az, el, fov, box) {
    const key = [name, view.aspect.toFixed(3), view.height].join();
    let c = memo.get(key);
    if (!c) {
      c = compose(pts, az, el, fov, box || room(), view.aspect);
      memo.set(key, c);
      if (memo.size > 60) memo.clear();
    }
    return (turn, zoom) => [c[0], c[1], 0, az + (turn || 0), el, c[2] * (zoom || 1), fov, 0, 0];
  }
  const heroCam = () => {
    const P = view.portrait,
      q = inStreet(P ? 72 : 70, P ? 0.6 : 1.6),
      t = inStreet(P ? 0 : -20, P ? -1 : -0.4),
      y = P ? 7.4 : 6.4,
      ty = P ? 3.0 : 3.2,
      h = Vec.dist(q, t),
      d = Vec.sub(t, q);
    return [
      t[0],
      t[1],
      ty,
      Math.atan2(d[0], -d[1]),
      Math.atan2(y - ty, h),
      Math.hypot(h, y - ty),
      P ? 56 : 44,
      P ? 0 : 0.21,
      P ? 0.1 : 0.02,
    ];
  };
  const chase = (s, d, el, fwd, turn) => {
    const c = path.join.pos(s + (fwd || 0)),
      P = view.portrait;
    return [
      c[0],
      c[1],
      0,
      path.join.drift(s, 45, 70) + (turn || 0),
      el,
      d * (P ? 1.25 : 1),
      34,
      P ? 0 : 0.2,
      P ? 0.2 : -0.04,
    ];
  };
  const around = (p, r) => [
    [p[0] - r, p[1]],
    [p[0] + r, p[1]],
    [p[0], p[1] - r],
    [p[0], p[1] + r],
  ];

  /* a marker runs along route two, to show who sees it pass */
  const probeAt = T => path.two.pos(path.two.len * mix(0.1, 0.92, ease(span(T, 4.18, 4.96))));

  /* where the car is during the driving beats */
  const carS = T =>
    track(T, [
      [7.55, 96],
      [8, 118],
      [9, 262],
      [10, 322],
      [10.55, 372],
      [11, 452],
      [11.62, 560],
      [12.2, 640],
    ]);

  /* ---- one camera per beat; p is how far through the beat we are ---- */
  const every = [...F.one.pts, ...F.two.pts, ...F.three.pts];
  const cams = [
    () => heroCam(),
    p =>
      fitTo(
        'blind',
        around([-215, 25], 190),
        -W + 0.1 + swing() * 0.6,
        0.88,
        32,
        view.portrait ? null : [0.12, 0.02, 1.02, 0.98],
      )(0.1 * p, 1 + 0.07 * p),
    p => fitTo('ways', every, -1.27 + swing(), 1.0, 30)(0.05 * p),
    /* these two open wide on the problem, then push in on the answer */
    p =>
      blendCamera(
        fitTo('one', F.one.pts, -1.2 + swing(), 0.92, 30)(0.06 - 0.1 * p),
        fitTo('one-close', around(mid(171, 189, 0.2), 122), -0.98 + swing(), 0.66, 34)(0.12 - 0.22 * p),
        span(p, 0.3, 0.8),
      ),
    p => {
      const q = probeAt(4 + p),
        c = fitTo(
          'two-close',
          around([0, 0], 112),
          -1.46 + swing(),
          0.7,
          34,
          view.portrait ? [0.1, 0.32, 0.9, 0.64] : null,
        )(0.1 * p);
      c[0] += q[0];
      c[1] += q[1];
      return blendCamera(
        fitTo('two', [...F.two.pts, ...F.direct.pts], -1.6 + swing(), 0.86, 32)(0.1 * p - 0.04),
        c,
        span(p, 0.28, 0.72),
      );
    },
    p =>
      fitTo(
        'three',
        around([site.c[0] + 40, site.c[1]], 118),
        -W + 0.34 + swing() * 0.5,
        0.74,
        34,
        view.portrait ? [0.07, 0.3, 0.93, 0.64] : [0.4, 0.24, 0.95, 0.92],
      )(0.05 - 0.12 * p),
    p =>
      fitTo(
        'pick',
        F.one.pts,
        -1.24 + swing(),
        1.02,
        30,
        view.portrait ? [0.08, 0.34, 0.92, 0.67] : [0.35, 0.12, 0.93, 0.86],
      )(0.06 * p),
    p => {
      const q = path.one.pos(mix(170, 640, ease(p * 1.02))),
        c = fitTo('plan', around([0, 0], 128), -1.05 + swing() * 0.8, 0.74, 34)(-0.2 * p);
      c[0] += q[0];
      c[1] += q[1];
      return c;
    },
    p => chase(carS(8 + p), 86 + 10 * p, 0.76, 14),
    p =>
      fitTo(
        'report',
        [path.join.pos(268), path.join.pos(322), nodeP(153), nodeP(152), trouble],
        path.join.drift(290, 45, 70) - 0.3,
        0.8,
        36,
        view.portrait ? [0.14, 0.32, 0.86, 0.63] : [0.42, 0.3, 0.8, 0.88],
      )(0.08 * p, 1 - 0.06 * p),
    p =>
      fitTo(
        'change',
        [path.join.pos(335), trouble, nodeP(117), nodeP(135)],
        path.join.drift(330, 45, 70) - 0.16,
        0.84,
        36,
        view.portrait ? [0.14, 0.24, 0.86, 0.62] : [0.4, 0.15, 0.84, 0.86],
      )(0.1 * p),
    p => chase(carS(11 + p), mix(84, 104, p), 0.72, 13, 0.3 - 0.2 * p),
    p => fitTo('reveal', join, -1.02 + swing(), 0.86, 30, view.portrait ? [0.13, 0.15, 0.87, 0.58] : null)(0.14 * p),
    p =>
      fitTo(
        'sight',
        around(overlook.front, 58),
        -W - 0.62,
        0.62,
        36,
        view.portrait ? [0.1, 0.26, 0.9, 0.62] : [0.36, 0.1, 0.96, 0.92],
      )(0.12 * p),
    () =>
      fitTo(
        'planner',
        view.portrait ? every : [...every, ...around([0, 0], 250)],
        -1.27 + swing(),
        1.06,
        30,
        view.portrait
          ? [0.09, 0.15, 0.91, 0.53]
          : [0.36, Math.min(0.27, Math.max(0.1, 104 / view.height)), 0.97, 0.92],
      )(0),
    p => fitTo('code', around([0, 0], 330), -0.95 + swing(), 0.98, 30, [0.1, 0.05, 0.95, 0.95])(0.1 * p),
  ];
  function camera(T) {
    const i = Math.max(0, Math.min(cams.length - 1, Math.floor(T))),
      p = T - i;
    if (i === cams.length - 1) return cams[i](Math.min(1, p));
    const from = i === 0 ? 0.52 : i === 3 || i === 4 ? 0.72 : 0.6;
    return p < from ? cams[i](p) : blendCamera(cams[i](p), cams[i + 1](0), (p - from) / (1 - from), i === 0);
  }

  let tagged = '';
  const sway = [0, 0]; // the view leans a little towards the pointer
  /* ---- draw beat T. `time` is seconds since the page opened, for things that never stand still ---- */
  function frame(T, time, sinceStart) {
    const S = emptyShot(),
      here = engine.world,
      c = camera(T).slice(),
      lean = still ? 0 : mix(0.01, 0.03, span(T, 0.5, 1));
    c[3] += (sway[0] += (view.mx - sway[0]) * 0.05) * lean;
    c[4] += (sway[1] += (view.my - sway[1]) * 0.05) * lean * 0.5;
    S.cam = c;
    placeCamera(S, c);
    /* on(a, b, c, d) fades in between beats a and b, and out between c and d */
    const P = view.portrait,
      on = (a, b, c, d) => ease(span(T, a, b)) * (1 - ease(span(T, c, d)));
    S.fog = [S.dist * (P ? 0.52 : 0.5) + 120, S.dist * (P ? 0.88 : 0.86) + 190];
    S.dof = [
      S.dist * 0.2 + 24,
      S.dist * 0.75 + 110,
      S.dist * 0.42 + 26,
      track(T, [
        [0.4, 0.42],
        [1, 1],
      ]),
    ];
    S.sky = 1 - span(T, 0.55, 0.95);
    S.haze = 0.0012 * S.sky;
    S.expo = track(T, [
      [0.5, 1.12],
      [1, 1],
      [7.6, 0.74],
      [11.6, 0.74],
      [12, 1],
    ]);
    S.shade = P
      ? [
          2.4,
          T > 13.8 ? 0.74 : 0.62,
          track(T, [
            [0, 0.74],
            [14, 0.74],
            [14.6, 0.9],
          ]),
          0,
        ]
      : [
          0.62,
          track(T, [
            [13.7, 0.92],
            [14, 1.1],
          ]),
          track(T, [
            [0, 0.8],
            [1, 0.66],
            [13.7, 0.66],
            [14, 0.84],
            [14.6, 0.82],
          ]),
          track(T, [
            [0, 0.16],
            [1, 0],
            [13.7, 0],
            [14, 0.4],
            [14.5, 0.4],
            [15, 0.15],
          ]),
        ];

    /* night, plan, night, plan: a ring of light runs out and changes one into the other */
    const w1 = span(T, 0.58, 1.22),
      w2 = span(T, 7.6, 8.04),
      w3 = span(T, 11.6, 12.16),
      cs = carS(T),
      C = path.join.car(cs);
    if (T < 7.4) {
      S.live = w1 >= 1 ? 0 : 1;
      S.wave = [cam0.p[0], cam0.p[1], mix(-60, 1300, w1 * w1), 1.0 * Math.sin(Math.PI * clamp01(w1 * 1.25))];
      S.grow = [cam0.p[0], cam0.p[1], S.wave[2]];
    } else if (T < 9.5) {
      S.live = w2 <= 0 ? 0 : 1;
      S.wave = [C.x, C.z, mix(760, -60, ease(w2)), 0.8 * Math.sin(Math.PI * w2)];
      S.grow = [C.x, C.z, S.wave[2]];
    } else {
      S.live = w3 >= 1 ? 0 : 1;
      S.wave = [C.x, C.z, mix(-60, 1300, w3 * w3), 0.8 * Math.sin(Math.PI * clamp01(w3 * 1.25))];
      S.grow = [C.x, C.z, S.wave[2]];
    }

    /* cameras and their view */
    here.cones(
      track(T, [
        [3.7, 0.52],
        [4.1, 0.07],
        [5.7, 0.07],
        [6, 0.52],
        [12.8, 0.5],
        [13.2, 0.28],
        [14, 0.44],
        [14.7, 0.44],
        [15, 0.26],
      ]),
      track(T, [
        [3.7, 0.9],
        [4.1, 0.32],
        [5.7, 0.32],
        [6, 0.9],
        [15, 0.6],
      ]),
    );
    here.eyes.fade(
      track(T, [
        [3.7, 1],
        [4.1, 0.55],
        [5.7, 0.55],
        [6, 1],
        [14.7, 1],
        [15, 0.6],
      ]),
    );
    here.lamps.fade(
      T < 2
        ? track(T, [
            [0.6, 1],
            [1.2, 0.42],
          ])
        : track(T, [
            [7.6, 0.42],
            [8, 0.95],
            [11.6, 0.95],
            [12.1, 0.42],
          ]),
    );
    here.lights.fade(
      track(T, [
        [0.62, 0],
        [0.95, 0.7],
        [7.6, 0.7],
        [8, 1],
        [11.6, 1],
        [12.1, 0.7],
      ]),
    );
    here.people.fade(1);
    here.posts.show(1 - span(T, 0.7, 1));
    if (T < 13.8) world.hot(F.direct.cams, on(3.08, 3.22, 3.72, 3.92));

    /* the opening: the camera finds the car */
    const lock = still ? 1 : ease(span(sinceStart, 1.55, 1.95)),
      reach = still ? 1 : 1 - Math.pow(1 - span(sinceStart, 0.35, 1.6), 3),
      open = 1 - ease(span(T, 0.5, 0.78));
    engine.fan.mesh.visible = open > 0.01;
    engine.fan.u.uFan.value.set(4 + 39 * reach, 0.46);
    engine.fan.u.uCol.value.set(
      mix(0.9, INK.route[0], lock),
      mix(0.9, INK.route[1], lock),
      mix(0.95, INK.route[2], lock),
    );
    engine.fan.u.uAmt.value.set(mix(0.12, 0.25, lock) * open, 0.9 * open);
    pole.show(open, null, null, 0);
    pole.u.uCol.value.set(mix(1, INK.route[0], lock), mix(1, INK.route[1], lock), mix(1, INK.route[2], lock));
    beam.show(open * lock, 0, lock, 0.6);

    /* routes */
    const draw = (k, a, b) => path[k].len * ease(span(T, a, b)),
      flow = still ? 0 : time * 0.3;
    neon.one.show(
      on(2.06, 2.1, 3.76, 3.95) + on(5.86, 5.9, 9.92, 10.12),
      T > 7.5 ? cs : 0,
      T < 5 ? draw('one', 2.08, 2.52) : draw('one', 5.88, 6.26),
      T < 3 || (T < 6.4 && T > 5) ? 1 - span(T, 2.5, 2.62) + (T > 5 ? 1 - span(T, 6.2, 6.4) : 0) : 0,
    );
    neon.two.show(
      on(2.12, 2.16, 2.78, 2.96) + on(3.82, 3.86, 4.76, 4.94),
      0,
      T < 3 ? draw('two', 2.14, 2.6) : draw('two', 3.86, 4.24),
      T < 3 ? 1 - span(T, 2.58, 2.7) : 1 - span(T, 4.2, 4.35),
    );
    neon.three.show(
      on(2.18, 2.22, 2.78, 2.96) + on(4.84, 4.88, 5.76, 5.94),
      0,
      T < 3 ? draw('three', 2.2, 2.68) : draw('three', 4.88, 5.22),
      T < 3 ? 1 - span(T, 2.66, 2.78) : 1 - span(T, 5.2, 5.35),
    );
    neon.join.show(
      on(9.92, 10.12, 13.9, 13.98),
      T < 12 ? cs : 0,
      T < 11 ? Math.max(cs, mix(breakS, path.join.len, ease(span(T, 10.08, 10.42)))) : 1e9,
      T < 11 ? 1 - span(T, 10.4, 10.55) : 0,
    );
    for (const k in neon) neon[k].u.uFlow.value = flow;
    thin.one.show(0.55 * on(3.8, 4, 5.76, 5.9));
    thin.two.show(0.55 * (on(2.8, 3, 3.76, 3.9) + on(4.8, 5, 6.5, 6.8)));
    thin.three.show(0.55 * (on(2.8, 3, 4.76, 4.9) + on(5.8, 6, 6.5, 6.8)));
    thin.direct.show(0.95 * on(3.02, 3.14, 3.7, 3.86), 0, draw('direct', 3.02, 3.16));
    dash.direct.show(0.95 * on(4.05, 4.2, 5.7, 5.85) + 0.95 * on(12.75, 12.95, 13.8, 13.95));
    dash.old.show(0.9 * on(10.04, 10.2, 11.6, 11.8), fork);

    /* neon light on the streets */
    const amt = mix(0.62, 0.74, S.live) * (T < 2.1 ? 0 : 1),
      lit =
        T < 2.75
          ? ['one', 0, draw('one', 2.08, 2.52)]
          : T < 3.85
            ? ['one', 0, 1e9]
            : T < 4.85
              ? ['two', 0, draw('two', 3.86, 4.24)]
              : T < 5.86
                ? ['three', 0, draw('three', 4.88, 5.22)]
                : T < 9.95
                  ? ['one', T > 7.5 ? cs : 0, draw('one', 5.88, 6.26)]
                  : T < 12
                    ? [
                        'join',
                        cs,
                        T < 11 ? Math.max(cs, mix(breakS, path.join.len, ease(span(T, 10.08, 10.42)))) : 1e9,
                      ]
                    : ['join', 0, 1e9];
    engine.neon(path[lit[0]].pts, lit[1], lit[2], amt * (1 - on(13.85, 14, 99, 100)));

    /* the car */
    const inHero = T < 1,
      driving = on(7.62, 7.8, 11.75, 12),
      ca = inHero ? 1 - span(T, 0.55, 0.8) : driving;
    const cp = inHero ? { x: carAt[0], z: carAt[1], dx: -d0[0], dz: -d0[1] } : C;
    car.show(ca);
    car.box.position.set(cp.x, 0, cp.z);
    car.box.rotation.y = Math.atan2(-cp.dz, cp.dx);
    car.box.scale.setScalar(inHero ? 1 : 1.35);
    S.car = [cp.x + cp.dx * 1.6, cp.z + cp.dz * 1.6, cp.dx, cp.dz];
    S.head = ca * (inHero ? 0.55 : 0.9);

    /* circles on the ground */
    const beat = still ? 0.4 : (time % 2.6) / 2.6;
    ring.begin();
    if (inHero) {
      const k = open * lock;
      ring.ring(cp.x, cp.z, 5.2 - 0.8 * (1 - lock), INK.route, k, 2.2, 0.06, 0.5, 0.08);
      ring.ring(cp.x, cp.z, 5.2 + 4 * beat, INK.route, k * (1 - beat) * 0.5, 1.4, 0, 0.4, 0.08);
    }
    if (driving > 0.01) {
      ring.ring(cp.x, cp.z, 7, INK.white, driving, 2, 0.05, 0.34, 0.3);
      const P2 = T < 10 ? path.one : path.join,
        lim = T < 10 && T > 9.1 ? path.one.at[F.one.path.indexOf(134)] - 40 : 1e9;
      for (let k = 0; k < 3; k++) {
        const f = ((still ? 0.2 : time * 0.42) + k / 3) % 1,
          s = cs + 12 + f * 88;
        if (s < lim) {
          const q = P2.raw(s);
          ring.ring(q[0], q[1], 3.4, INK.route, driving * Math.sin(Math.PI * f) * 0.9, 1.8, 0, 0.5, 0.6);
        }
      }
    }
    const start = nodeP(FILM.start),
      end = nodeP(FILM.finish),
      ends = on(2.02, 2.1, 7.6, 7.8) + on(11.9, 12.1, 13.9, 14);
    ring.ring(start[0], start[1], 6.2, INK.white, ends, 2.2, 0, 0.8);
    ring.ring(start[0], start[1], 3, INK.route, ends, 1, 0.95, 0.5);
    ring.ring(end[0], end[1], 6.2, INK.white, ends, 2.2, 0, 0.8);
    ring.ring(end[0], end[1], 3, INK.route, ends, 1, 0.95, 0.5);
    const bad = on(9.1, 9.24, 11.0, 11.3);
    if (bad > 0.01) {
      for (let k = 0; k < 3; k++) {
        const f = still ? (k + 1) / 3 : (time * 0.5 + k / 3) % 1;
        ring.ring(trouble[0], trouble[1], 5 + 26 * f, INK.alarm, bad * (1 - f * f) * 0.95, 2, 0, 0.9);
      }
      ring.ring(trouble[0], trouble[1], 4, INK.alarm, bad, 1, 0.85, 0.8);
    }
    const listed = on(5.1, 5.3, 5.76, 5.92);
    ring.ring(site.c[0], site.c[1], 25 * ease(span(T, 5.1, 5.34)), INK.alarm, listed, 2, 0.05, 0.8);
    const see = on(12.92, 13.12, 13.76, 13.92);
    ring.ring(overlook.front[0], overlook.front[1], 5.2, INK.alarm, see, 2.6, 0.12, 0.6, overlook.h + 3.4);
    view1.show(see, 0, ease(span(T, 13.08, 13.26)), 0.4);

    /* what the plan covers: corners, crossings, and the minutes between */
    const a1 = on(7.1, 7.14, 7.6, 7.8),
      corner = k => ease(span(T, 7.12 + k * 0.022, 7.18 + k * 0.022)),
      cross = k => ease(span(T, 7.27 + k * 0.022, 7.33 + k * 0.022));
    crossings.forEach((c, k) => ring.ring(c.p[0], c.p[1], 7.5 * cross(k), INK.white, a1 * cross(k), 2.2, 0.05, 0.8));

    /* marks in the air */
    let n = 0;
    mark.clear();
    turns.forEach((c, k) => mark.put(n++, c.p[0], 5, c.p[1], 3.6 * corner(k) + 0.01, INK.white, a1 * corner(k), 0));
    if (open > 0.01)
      mark.put(
        n++,
        cam0.p[0],
        6.6,
        cam0.p[1],
        0.95,
        [mix(1, INK.route[0], lock), mix(1, INK.route[1], lock), mix(1, INK.route[2], lock)],
        open,
        0,
      );
    if (bad > 0.01) mark.put(n++, trouble[0], 13, trouble[1], 4.2, INK.alarm, bad, 0);
    if (driving > 0.01) mark.put(n++, cp.x + cp.dx * 10.5, 3, cp.z + cp.dz * 10.5, 1.9, INK.white, driving * 0.95, 0);
    if (listed > 0.01) mark.put(n++, site.c[0], site.h + 22, site.c[1], 3.4, INK.alarm, listed, 0);
    const probe = on(4.16, 4.24, 4.8, 4.9),
      pq = probeAt(T);
    if (probe > 0.01) {
      mark.put(n++, pq[0], 4, pq[1], 3.2, INK.white, probe, 0);
      ring.ring(pq[0], pq[1], 7, INK.white, probe, 2, 0.1, 0.8);
    }
    ring.end();
    mark.flush();

    /* tagged buildings */
    const red = on(4.06, 4.26, 4.8, 4.96),
      key = [
        red.toFixed(2),
        listed.toFixed(2),
        see.toFixed(2),
        probe > 0.01 ? pq[0].toFixed(0) + '/' + pq[1].toFixed(0) : '',
      ].join();
    if (key !== tagged && T < 13.8) {
      tagged = key;
      world.untag();
      if (red > 0.01) roofs.forEach(b => world.tag(b.id, red, 0, 0));
      if (probe > 0.01)
        for (const b of city.buildings) {
          const d = Math.min(Vec.dist(b.front, pq), Vec.dist(b.c, pq));
          if (d < 40) world.tag(b.id, 0, probe * clamp01(1.5 - d / 26), 0);
        }
      if (listed > 0.01) world.tag(site.id, 0, 0, listed);
      if (see > 0.01) world.tag(overlook.id, see * 0.9, 0, 0);
      world.flush();
    }

    /* labels that belong to a place */
    const mid1 = path.one.raw(path.one.len * 0.47),
      mid2 = path.two.raw(path.two.len * 0.44),
      mid3 = path.three.raw(path.three.len * 0.52);
    S.labels = {
      eye: [cam0.p[0], 6.6, cam0.p[1], open * (still ? 1 : ease(span(sinceStart, 1.95, 2.3)))],
      listed: [site.c[0], site.h + 22, site.c[1], listed],
      trouble: [trouble[0], 13, trouble[1], on(9.16, 9.3, 10.5, 10.7)],
      roof: [overlook.front[0], overlook.h + 4, overlook.front[1], on(13.0, 13.16, 13.76, 13.9)],
      n1: [mid1[0], 2, mid1[1], on(2.46, 2.56, 3.72, 3.86)],
      n2: [mid2[0], 2, mid2[1], on(2.54, 2.64, 2.78, 2.9) + on(4.14, 4.26, 4.72, 4.86)],
      n3: [mid3[0], 2, mid3[1], on(2.62, 2.72, 2.8, 2.92) + on(5.14, 5.26, 5.72, 5.86)],
    };
    minutes.forEach((m, k) => {
      const q = path.one.raw(m.s);
      S.labels['m' + k] = [q[0], 2, q[1], a1 * ease(span(T, 7.42 + k * 0.03, 7.48 + k * 0.03))];
    });
    if (T > 13.9) S.labels = {};
    return S;
  }
  return {
    frame,
    camera,
    minutes,
    facts: { cams: city.cams.length, direct: F.direct, one: F.one, two: F.two, three: F.three, fresh: F.fresh },
    hide() {
      [...Object.values(neon), ...Object.values(thin), ...Object.values(dash), car, beam, pole, view1].forEach(l =>
        l.show(0),
      );
      ring.begin();
      ring.end();
      mark.clear();
      engine.fan.mesh.visible = false;
      tagged = '';
    },
  };
}
