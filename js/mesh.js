/* =====================================================================
   mesh.js: builds the town as one big buffer for the graphics card.

   Every block becomes a ring of houses round a courtyard. Each corner of
   each face carries its distance to the face's four sides, so the shader
   can draw outlines, windows and shopfronts with no image files at all.

   Provides: FACE, LAMP_GAP, buildMesh
   ===================================================================== */

/* What a face is. shaders.js switches on these numbers. */
const FACE = {
  WALL: 0,
  YARD: 1,
  SLOPE: 2,
  BACK: 3,
  TOP: 4,
  PARTY: 5,
  BOX: 6,
  STREET: 7,
  NODE: 8,
  SQUARE: 9,
  COURT: 10,
  CAR: 11,
  GROUND: 12,
  GREEN: 13,
  WATER: 14,
};
const LAMP_GAP = 25; // metres between street lamps
const FLOOR = 3.25,
  GROUND = 4.5; // storey heights

function Writer(cap) {
  let n = 0,
    m = 0;
  let pos = new Float32Array(cap * 3),
    edge = new Float32Array(cap * 4),
    along = new Float32Array(cap);
  let nor = new Int8Array(cap * 4),
    id = new Uint16Array(cap * 4),
    idx = new Uint32Array((cap * 1.5) | 0);
  const grow = () => {
    const g = (a, C) => {
      const b = new C(a.length * 2);
      b.set(a);
      return b;
    };
    pos = g(pos, Float32Array);
    edge = g(edge, Float32Array);
    along = g(along, Float32Array);
    nor = g(nor, Int8Array);
    id = g(id, Uint16Array);
    idx = g(idx, Uint32Array);
    cap *= 2;
  };
  const vert = (p, e, s, N, type, seed, bid, x) => {
    pos[n * 3] = p[0];
    pos[n * 3 + 1] = p[1];
    pos[n * 3 + 2] = p[2];
    edge[n * 4] = e[0];
    edge[n * 4 + 1] = e[1];
    edge[n * 4 + 2] = e[2];
    edge[n * 4 + 3] = e[3];
    along[n] = s;
    nor[n * 4] = N[0] * 127;
    nor[n * 4 + 1] = N[1] * 127;
    nor[n * 4 + 2] = N[2] * 127;
    id[n * 4] = type;
    id[n * 4 + 1] = seed;
    id[n * 4 + 2] = bid;
    id[n * 4 + 3] = x || 0;
    return n++;
  };
  const far = (p, a, b) => {
    // distance from p to the line a-b
    const x = b[0] - a[0],
      y = b[1] - a[1],
      z = b[2] - a[2],
      l = Math.hypot(x, y, z) || 1;
    const u = p[0] - a[0],
      v = p[1] - a[1],
      w = p[2] - a[2];
    return Math.hypot(v * z - w * y, w * x - u * z, u * y - v * x) / l;
  };
  return {
    /* a,b,c,d run round the face; `want` is roughly the way it faces */
    quad(a, b, c, d, want, type, seed, bid, sa, sb, x) {
      if (n + 4 > cap) grow();
      let ux = b[0] - a[0],
        uy = b[1] - a[1],
        uz = b[2] - a[2],
        vx = d[0] - a[0],
        vy = d[1] - a[1],
        vz = d[2] - a[2];
      if (Math.abs(ux) + Math.abs(uy) + Math.abs(uz) < 1e-4) {
        ux = c[0] - d[0];
        uy = c[1] - d[1];
        uz = c[2] - d[2];
      }
      let N = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      if (N[0] * want[0] + N[1] * want[1] + N[2] * want[2] < 0) {
        [a, b, c, d] = [b, a, d, c];
        [sa, sb] = [sb, sa];
        N = N.map(q => -q);
      }
      const l = Math.hypot(...N) || 1;
      N = N.map(q => q / l);
      const E = p => [far(p, a, d), far(p, b, c), far(p, a, b), far(p, d, c)];
      const i = vert(a, E(a), sa || 0, N, type, seed, bid, x);
      vert(b, E(b), sb || 0, N, type, seed, bid, x);
      vert(c, E(c), sb || 0, N, type, seed, bid, x);
      vert(d, E(d), sa || 0, N, type, seed, bid, x);
      idx[m++] = i;
      idx[m++] = i + 1;
      idx[m++] = i + 2;
      idx[m++] = i;
      idx[m++] = i + 2;
      idx[m++] = i + 3;
    },
    /* flat ground: the four numbers per corner are supplied by the caller */
    ground(pts, vals, type, seed, bid, x, axis) {
      // `axis`: which way a street runs, kept where the normal would go
      if (n + pts.length > cap) grow();
      const i = n;
      pts.forEach((p, k) => vert(p, vals[k], 0, axis || [0, 1, 0], type, seed, bid, x));
      for (let k = 1; k < pts.length - 1; k++) {
        const A = pts[0],
          B = pts[k],
          C = pts[k + 1];
        const up = (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]);
        idx[m++] = i;
        if (up > 0) {
          idx[m++] = i + k;
          idx[m++] = i + k + 1;
        } else {
          idx[m++] = i + k + 1;
          idx[m++] = i + k;
        }
      }
    },
    /* a strip just inside a roof's edge; only its outer side counts as an edge */
    rim(a, b, c, d, seed) {
      if (n + 4 > cap) grow();
      const E = p => [60, 60, far(p, a, b), 60];
      const i = n;
      for (const p of [a, b, c, d]) vert(p, E(p), 0, [0, 1, 0], FACE.TOP, seed, 0, 2);
      const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]) > 0;
      (up ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]).forEach(k => {
        idx[m++] = i + k;
      });
    },
    /* a box on the ground plan: centre, axis, half-length, half-width, from y0 to y1 */
    box(c, u, hl, hw, y0, y1, type, seed, bid) {
      const w = [-u[1], u[0]],
        P = (s, t, y) => [c[0] + u[0] * s * hl + w[0] * t * hw, y, c[1] + u[1] * s * hl + w[1] * t * hw];
      this.quad(P(-1, -1, y1), P(1, -1, y1), P(1, 1, y1), P(-1, 1, y1), [0, 1, 0], type, seed, bid);
      this.quad(P(-1, -1, y0), P(1, -1, y0), P(1, -1, y1), P(-1, -1, y1), [-w[0], 0, -w[1]], type, seed, bid);
      this.quad(P(-1, 1, y0), P(1, 1, y0), P(1, 1, y1), P(-1, 1, y1), [w[0], 0, w[1]], type, seed, bid);
      this.quad(P(-1, -1, y0), P(-1, 1, y0), P(-1, 1, y1), P(-1, -1, y1), [-u[0], 0, -u[1]], type, seed, bid);
      this.quad(P(1, -1, y0), P(1, 1, y0), P(1, 1, y1), P(1, -1, y1), [u[0], 0, u[1]], type, seed, bid);
    },
    /* the glazed top half of a parked car */
    cabin(c, u, type, seed) {
      const w = [-u[1], u[0]],
        P = (s, t, y) => [c[0] + u[0] * s + w[0] * t, y, c[1] + u[1] * s + w[1] * t],
        lo = 0.84,
        hi = 1.42;
      this.quad(
        P(-0.95, -0.62, hi),
        P(0.62, -0.62, hi),
        P(0.62, 0.62, hi),
        P(-0.95, 0.62, hi),
        [0, 1, 0],
        type,
        seed,
        0,
      );
      for (const t of [-1, 1])
        this.quad(
          P(-1.45, 0.82 * t, lo),
          P(1.3, 0.82 * t, lo),
          P(0.62, 0.62 * t, hi),
          P(-0.95, 0.62 * t, hi),
          [w[0] * t, 0.3, w[1] * t],
          type,
          seed,
          0,
        );
      this.quad(
        P(-1.45, -0.82, lo),
        P(-1.45, 0.82, lo),
        P(-0.95, 0.62, hi),
        P(-0.95, -0.62, hi),
        [-u[0], 0.3, -u[1]],
        type,
        seed,
        0,
      );
      this.quad(
        P(1.3, -0.82, lo),
        P(1.3, 0.82, lo),
        P(0.62, 0.62, hi),
        P(0.62, -0.62, hi),
        [u[0], 0.3, u[1]],
        type,
        seed,
        0,
      );
    },
    done: () => ({
      pos: pos.slice(0, n * 3),
      edge: edge.slice(0, n * 4),
      along: along.slice(0, n),
      nor: nor.slice(0, n * 4),
      id: id.slice(0, n * 4),
      idx: idx.slice(0, m),
      verts: n,
      tris: m / 3,
    }),
  };
}

function buildMesh(city, centre) {
  const W = Writer(150000),
    R = rng(city.seed * 97 + 11),
    { nodes, edges, blocks } = city;
  const y3 = (p, y) => [p[0], y, p[1]];
  city.buildings = [];

  for (const b of blocks) {
    const n = b.line.length,
      near = Vec.dist(b.c, centre);
    if (b.square) {
      W.ground(
        b.line.map(p => y3(p, 0.02)),
        b.line.map(p => [p[0] - b.c[0], p[1] - b.c[1], 0, 0]),
        FACE.SQUARE,
        0,
        0,
      );
      const ax = Vec.norm(Vec.sub(b.line[1], b.line[0])),
        post = (r, y0, y1) => W.box(b.c, ax, r, r, y0, y1, FACE.BOX, 9000 + b.id, 0);
      post(5.2, 0, 0.7);
      post(3.8, 0.7, 1.4);
      post(2.1, 1.4, 5.4);
      post(1.15, 5.4, 25);
      post(1.7, 25, 26);
      post(0.7, 26, 29.2); // a column to look at
      continue;
    }
    let r = 1e9;
    for (let i = 0; i < n; i++) {
      const u = Vec.norm(Vec.sub(b.line[(i + 1) % n], b.line[i]));
      r = Math.min(r, Vec.dot(Vec.sub(b.c, b.line[i]), [-u[1], u[0]]));
    }
    const depth = Math.max(8.5, Math.min(13.5, r * 0.5)),
      rise = 2.5;
    const L0 = b.line,
      L1 = inset(L0, rise),
      L2 = inset(L0, depth - 2),
      L3 = inset(L0, depth);
    W.ground(
      L3.map(p => y3(p, 0.3)),
      L3.map(p => [p[0] - b.c[0], p[1] - b.c[1], 0, 0]),
      FACE.COURT,
      0,
      0,
    );

    const base = 4 + ((R() * 2) | 0) + (b.edges.some(e => e.avenuenue) ? 1 : 0);
    const make = corner => {
      const f = Math.max(3, base + (corner ? 0 : R() < 0.22 ? -1 : R() > 0.84 ? 1 : 0));
      const flat = !corner && R() < 0.16,
        h = GROUND + f * FLOOR + 0.7;
      const B = {
        id: city.buildings.length + 1,
        h,
        mh: flat ? 0.0 : 3.6 + R() * 1.1,
        flat,
        seed: (R() * 65535) | 0,
        edges: [],
        block: b.id,
      };
      city.buildings.push(B);
      return B;
    };
    const corners = b.line.map(() => make(true));

    for (let i = 0; i < n; i++) {
      const a = L0[i],
        z = L0[(i + 1) % n],
        len = Vec.dist(a, z),
        u = Vec.norm(Vec.sub(z, a)),
        q = [-u[1], u[0]],
        e = b.edges[i];
      const A = nodes[e.a].p,
        ax = Vec.norm(Vec.sub(nodes[e.b].p, A));
      const m = Math.max(2, Math.round(len / (14.5 + R() * 4))),
        cuts = [0];
      for (let k = 1; k < m; k++) cuts.push((k + (R() - 0.5) * 0.42) / m);
      cuts.push(1);
      const off = (t, L, d) =>
        t === 0 ? L[i] : t === 1 ? L[(i + 1) % n] : Vec.add(Vec.lerp(a, z, t), Vec.mul(q, d));
      const row = cuts
        .slice(0, -1)
        .map((_, k) => (k === 0 ? corners[i] : k === m - 1 ? corners[(i + 1) % n] : make(false)));
      const S = p => Vec.dot(Vec.sub(p, A), ax);

      row.forEach((B, k) => {
        const t0 = cuts[k],
          t1 = cuts[k + 1],
          h = B.h,
          top = B.flat ? h + 0.05 : h + B.mh;
        const p0 = off(t0, L0, 0),
          p1 = off(t1, L0, 0),
          s0 = off(t0, L1, rise),
          s1 = off(t1, L1, rise);
        const r0 = off(t0, L2, depth - 2),
          r1 = off(t1, L2, depth - 2),
          y0 = off(t0, L3, depth),
          y1 = off(t1, L3, depth);
        const out = [-q[0], 0, -q[1]],
          inn = [q[0], 0, q[1]];
        if (!B.edges.includes(e.id)) B.edges.push(e.id);
        e.buildings.push(B.id);
        B.c = Vec.mul(Vec.add(Vec.add(p0, p1), Vec.add(y0, y1)), 0.25);
        B.front = Vec.mul(Vec.add(p0, p1), 0.5);
        W.quad(
          y3(p0, 0),
          y3(p1, 0),
          y3(p1, h),
          y3(p0, h),
          out,
          FACE.WALL,
          B.seed,
          B.id,
          S(p0),
          S(p1),
          B.flat ? 1 : 0,
        );
        W.quad(y3(y0, 0), y3(y1, 0), y3(y1, h), y3(y0, h), inn, FACE.YARD, B.seed, B.id, 0, 0, B.flat ? 1 : 0);
        if (B.flat) {
          W.quad(y3(p0, top), y3(p1, top), y3(y1, top), y3(y0, top), [0, 1, 0], FACE.TOP, B.seed, B.id, 0, 0, 1);
          if (near < 620)
            for (let g = 0; g < 2; g++)
              W.box(
                Vec.lerp(Vec.lerp(p0, p1, 0.25 + R() * 0.5), Vec.lerp(y0, y1, 0.25 + R() * 0.5), 0.3 + R() * 0.4),
                u,
                0.8 + R() * 1.3,
                0.7 + R() * 0.8,
                top,
                top + 1 + R() * 1.6,
                FACE.BOX,
                B.seed,
                B.id,
              );
        } else {
          W.quad(
            y3(p0, h),
            y3(p1, h),
            y3(s1, top),
            y3(s0, top),
            [out[0], 0.6, out[2]],
            FACE.SLOPE,
            B.seed,
            B.id,
            S(p0),
            S(p1),
          );
          W.quad(y3(y0, h), y3(y1, h), y3(r1, top), y3(r0, top), [inn[0], 0.6, inn[2]], FACE.BACK, B.seed, B.id);
          const g0 = Vec.lerp(s0, r0, 0.5),
            g1 = Vec.lerp(s1, r1, 0.5),
            rg = top + 0.9;
          W.quad(y3(s0, top), y3(s1, top), y3(g1, rg), y3(g0, rg), [0, 1, 0], FACE.TOP, B.seed, B.id);
          W.quad(y3(r0, top), y3(r1, top), y3(g1, rg), y3(g0, rg), [0, 1, 0], FACE.TOP, B.seed ^ 77, B.id);
        }
        /* the bit of side wall that shows above a lower neighbour, and the chimneys on it */
        if (k > 0) {
          const C = row[k - 1],
            cTop = C.h + C.mh,
            hi = B.h + B.mh > cTop ? B : C,
            lo = hi === B ? C : B;
          const side = hi === B ? [-u[0], 0, -u[1]] : [u[0], 0, u[1]],
            yb = Math.min(hi.h, lo.h);
          if (hi.h - yb > 0.3)
            W.quad(y3(p0, yb), y3(y0, yb), y3(y0, hi.h), y3(p0, hi.h), side, FACE.PARTY, hi.seed, hi.id);
          if (!hi.flat && hi.h + hi.mh - (lo.h + lo.mh) > 0.3)
            W.quad(
              y3(p0, hi.h),
              y3(y0, hi.h),
              y3(r0, hi.h + hi.mh),
              y3(s0, hi.h + hi.mh),
              side,
              FACE.PARTY,
              hi.seed,
              hi.id,
            );
          if (near < 700 && R() < 0.62) {
            const ty = hi.h + hi.mh,
              k2 = R() < 0.45 ? 2 : 1;
            for (let g = 0; g < k2; g++)
              W.box(
                Vec.lerp(s0, r0, k2 === 2 ? (g ? 0.82 : 0.2) : 0.25 + R() * 0.5),
                q,
                1 + R() * 0.8,
                0.42,
                ty - 0.6,
                ty + 1.7 + R() * 1.1,
                FACE.BOX,
                hi.seed,
                hi.id,
              );
          }
        }
      });
    }
  }

  /* ---- streets and crossings ---- */
  for (const e of edges) {
    if (!e.quad[0] || !e.quad[2]) continue;
    const A = nodes[e.a].p,
      d = Vec.norm(Vec.sub(nodes[e.b].p, A)),
      w = [-d[1], d[0]];
    const S = p => Vec.dot(Vec.sub(p, A), d),
      Q = p => Vec.dot(Vec.sub(p, A), w);
    e.s0 = Math.max(S(e.quad[0]), S(e.quad[3]));
    e.s1 = Math.min(S(e.quad[1]), S(e.quad[2]));
    e.dir = d;
    W.ground(
      e.quad.map(p => y3(p, 0)),
      e.quad.map(p => [S(p), Q(p), e.s0, e.s1]),
      FACE.STREET,
      e.id,
      0,
      e.avenue ? 1 : 0,
      [d[0], 0, d[1]],
    );
    if (Vec.dist(Vec.lerp(A, nodes[e.b].p, 0.5), centre) < 360) {
      const kerb = e.half - (e.avenue ? 4.6 : 3.3) - 1.15;
      for (const side of [-1, 1])
        for (let s = e.s0 + 9; s < e.s1 - 9; s += 5.6 + R() * 1.2) {
          if (R() < 0.56) continue;
          const c = Vec.add(Vec.add(A, Vec.mul(d, s)), Vec.mul(w, side * kerb)),
            sd = (R() * 65535) | 0;
          W.box(c, d, 2.15, 0.88, 0.28, 0.84, FACE.CAR, sd, 0);
          W.cabin(Vec.add(c, Vec.mul(d, -0.25 * side)), d, FACE.CAR, sd);
        }
    }
  }
  for (const nd of nodes) {
    const c = nd.corners.map(k => k.p);
    if (c.length < 3) continue;
    const m = c.reduce((s, p) => Vec.add(s, Vec.mul(p, 1 / c.length)), [0, 0]);
    for (let k = 0; k < c.length; k++) {
      const p = c[k],
        q = c[(k + 1) % c.length],
        tri = [m, p, q];
      W.ground(
        tri.map(t => y3(t, 0)),
        tri.map(t => [t[0] - p[0], t[1] - p[1], t[0] - q[0], t[1] - q[1]]),
        FACE.NODE,
        nd.id,
        0,
      );
    }
  }
  /* ---- lamps along the kerbs and round the squares, people in the squares ---- */
  city.lamps = [];
  city.folk = [];
  for (const e of edges) {
    if (e.s0 == null || Math.hypot(...nodes[e.a].p) > 580) continue;
    const A = nodes[e.a].p;
    const w = [-e.dir[1], e.dir[0]];
    const t = e.half - (e.avenue ? 4.6 : 3.3) + 0.6;
    for (let s = LAMP_GAP / 2; s < e.s1 - 1; s += LAMP_GAP)
      if (s > e.s0 + 1)
        for (const side of [-1, 1]) city.lamps.push(Vec.add(Vec.add(A, Vec.mul(e.dir, s)), Vec.mul(w, side * t)));
  }
  for (const b of city.squares) {
    const S = rng(b.id);
    inset(b.line, 9).forEach((p, i, q) => {
      const z = q[(i + 1) % q.length];
      const m = Math.max(2, Math.round(Vec.dist(p, z) / 21));
      for (let k = 0; k < m; k++) city.lamps.push(Vec.lerp(p, z, (k + 0.3 + S() * 0.4) / m));
    });
    for (let k = 0; k < 54; k++) {
      const i = (S() * b.line.length) | 0;
      city.folk.push(Vec.lerp(b.c, Vec.lerp(b.line[i], b.line[(i + 1) % b.line.length], S()), Math.sqrt(S()) * 0.92));
    }
  }
  return W.done();
}
