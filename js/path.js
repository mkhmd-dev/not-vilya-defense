/* =====================================================================
   path.js: small shared tools. Easing, and a route you can drive along.
   ===================================================================== */
const clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a, b, t) => a + (b - a) * t;
const ease = x => {
  x = clamp01(x);
  return x * x * x * (x * (x * 6 - 15) + 10);
};
const span = (t, a, b) => clamp01((t - a) / (b - a));

/* A value that changes over time: track(t, [[t0, v0], [t1, v1], ...]) */
function track(t, keys) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++)
    if (t < keys[i][0]) {
      const [a, x] = keys[i - 1],
        [b, y] = keys[i];
      return mix(x, y, ease((t - a) / (b - a)));
    }
  return keys[keys.length - 1][1];
}

/* The point s metres along a street, and which way the street runs there. */
function onLine(e, s) {
  const { line, at } = e;
  let i = 1;
  while (i < line.length - 1 && s > at[i]) i++;
  const t = Math.min(1, Math.max(0, (s - at[i - 1]) / (at[i] - at[i - 1] || 1)));
  return { p: Vec.lerp(line[i - 1], line[i], t), d: Vec.norm(Vec.sub(line[i], line[i - 1])) };
}

/* A route as a line you can move along. Corners are rounded so a car can take them. */
function createPath(pts, r) {
  r = r || 10;
  const at = [0];
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Vec.dist(pts[i - 1], pts[i]));
  const len = at[at.length - 1];
  const raw = s => {
    s = Math.min(len, Math.max(0, s));
    let i = 1;
    while (i < at.length - 1 && s > at[i]) i++;
    return Vec.lerp(pts[i - 1], pts[i], (s - at[i - 1]) / (at[i] - at[i - 1] || 1));
  };
  /* streets on a real map bend every few metres, so there the car follows a running average instead */
  const bendy = pts.some((p, i) => i && Vec.dist(p, pts[i - 1]) < 2.2 * r);
  function pos(s) {
    s = Math.min(len, Math.max(0, s));
    if (bendy) {
      const w = Math.min(7, s, len - s);
      const [a, b, c, d, e] = [-w, -w / 2, 0, w / 2, w].map(k => raw(s + k));
      return [(a[0] + 2 * b[0] + 2 * c[0] + 2 * d[0] + e[0]) / 8, (a[1] + 2 * b[1] + 2 * c[1] + 2 * d[1] + e[1]) / 8];
    }
    for (let i = 1; i < pts.length - 1; i++)
      if (Math.abs(s - at[i]) < r) {
        const t = (s - at[i] + r) / (2 * r),
          a = raw(at[i] - r),
          b = raw(at[i] + r);
        return Vec.lerp(Vec.lerp(a, pts[i], t), Vec.lerp(pts[i], b, t), t);
      }
    return raw(s);
  }
  return {
    pts,
    len,
    at,
    raw,
    pos,
    /* where the car is, and which way it points */
    car(s) {
      const p = pos(s),
        d = Vec.norm(Vec.sub(pos(Math.min(len, s + 1.5)), pos(Math.max(0, s - 1.5))));
      return { x: p[0], z: p[1], dx: d[0], dz: d[1] };
    },
    /* the general direction round here: steadier than the car itself, so good for a camera */
    drift(s, back, fwd) {
      const d = Vec.sub(pos(Math.min(len, s + fwd)), pos(Math.max(0, s - back)));
      return Math.atan2(d[0], -d[1]);
    },
  };
}

/* The outlined car: line segments in metres, nose towards +x. */
const CAR_LINES = (() => {
  const P = (x, y, z) => [x, y, z],
    out = [],
    line = (a, b) => out.push([...a, ...b, 0, 1]);
  const ring = (a, b, c, d) => {
    line(a, b);
    line(b, c);
    line(c, d);
    line(d, a);
  };
  const L = 2.3,
    W = 0.95,
    lo = [P(L, 0.3, W), P(L, 0.3, -W), P(-L, 0.3, -W), P(-L, 0.3, W)],
    hi = [P(L, 0.82, W * 0.94), P(L, 0.82, -W * 0.94), P(-L, 0.92, -W * 0.94), P(-L, 0.92, W * 0.94)];
  const top = [P(0.45, 1.46, 0.68), P(0.45, 1.46, -0.68), P(-1.25, 1.46, -0.68), P(-1.25, 1.46, 0.68)],
    sill = [P(1.2, 0.86, 0.84), P(1.2, 0.86, -0.84), P(-1.95, 0.92, -0.84), P(-1.95, 0.92, 0.84)];
  ring(...lo);
  ring(...hi);
  ring(...top);
  lo.forEach((p, i) => line(p, hi[i]));
  sill.forEach((p, i) => line(p, top[i]));
  line(sill[0], sill[1]);
  line(sill[2], sill[3]);
  return out;
})();
