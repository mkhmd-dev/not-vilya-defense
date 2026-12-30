/* =====================================================================
   city.js: invents a town.

   A seed goes in, a street map comes out: junctions, the streets between
   them, and the blocks those streets enclose. The same seed always gives
   the same town. No real place is used anywhere.

   Provides: rng, Vec, inset, makeCity
   ===================================================================== */

/* A small random generator that repeats itself for the same seed. */
function rng(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* Points on the map are [x, z], in metres. North is -z. */
const Vec = {
  sub: (a, b) => [a[0] - b[0], a[1] - b[1]],
  add: (a, b) => [a[0] + b[0], a[1] + b[1]],
  mul: (a, s) => [a[0] * s, a[1] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1],
  cross: (a, b) => a[0] * b[1] - a[1] * b[0],
  norm: a => {
    const l = Math.hypot(a[0], a[1]) || 1;
    return [a[0] / l, a[1] / l];
  },
  lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
  dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]),
};

/* Shrink a polygon by moving each side inwards. `d` is one distance, or one per side. */
function inset(poly, d) {
  const n = poly.length,
    out = [];
  for (let i = 0; i < n; i++) {
    const p = poly[i],
      a = poly[(i + n - 1) % n],
      b = poly[(i + 1) % n];
    const u = Vec.norm(Vec.sub(p, a)),
      v = Vec.norm(Vec.sub(b, p));
    const nu = [-u[1], u[0]],
      nv = [-v[1], v[0]];
    const du = typeof d === 'number' ? d : d[(i + n - 1) % n];
    const dv = typeof d === 'number' ? d : d[i];
    const c = Vec.cross(u, v);
    if (Math.abs(c) < 0.09) {
      // the two sides are nearly one line
      const m = Vec.norm(Vec.add(nu, nv));
      out.push(Vec.add(p, Vec.mul(m, (du + dv) / 2)));
    } else {
      const p1 = Vec.add(p, Vec.mul(nu, du)),
        p2 = Vec.add(p, Vec.mul(nv, dv));
      const t = Vec.cross(Vec.sub(p2, p1), v) / c;
      out.push(Vec.add(p1, Vec.mul(u, t)));
    }
  }
  return out;
}

const GRID = { nx: 18, nz: 18, px: 97, pz: 88 }; // junctions across, down, and their spacing

function makeCity(seed) {
  const R = rng(seed),
    { nx, nz, px, pz } = GRID;
  const avenueX = new Set([3, 8, 14]),
    avenueZ = new Set([5, 12]);

  /* ---- junctions: a grid that has been pushed about ---- */
  const colShift = Array.from({ length: nx }, () => (R() - 0.5) * 15);
  const rowShift = Array.from({ length: nz }, () => (R() - 0.5) * 13);
  const nodes = [];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      let x = (i - (nx - 1) / 2) * px + colShift[i],
        z = (j - (nz - 1) / 2) * pz + rowShift[j];
      const x0 = x,
        z0 = z;
      x += 17 * Math.sin(z0 * 0.0052 + 0.8) + (R() - 0.5) * 11;
      z += 15 * Math.sin(x0 * 0.0061 + 2.1) + (R() - 0.5) * 11;
      nodes.push({ id: j * nx + i, i, j, p: [x, z], nb: [] });
    }
  const at = (i, j) => nodes[j * nx + i];

  /* ---- streets: join neighbours, then drop a few so that some streets come to an end ---- */
  const plan = [],
    cut = new Set(),
    busy = new Set(),
    edges = [];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      if (i < nx - 1) plan.push([at(i, j), at(i + 1, j), avenueZ.has(j)]);
      if (j < nz - 1) plan.push([at(i, j), at(i, j + 1), avenueX.has(i)]);
    }
  for (const [a, b, avenue] of plan) {
    const rim = a.i === 0 || a.j === 0 || b.i === nx - 1 || b.j === nz - 1;
    if (avenue || rim || busy.has(a.id) || busy.has(b.id) || R() >= 0.135) continue;
    cut.add(a.id + '_' + b.id);
    for (const n of [a, b])
      for (const [di, dj] of [
        [0, 0],
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const m = nodes[(n.j + dj) * nx + n.i + di];
        if (m) busy.add(m.id);
      }
  }
  for (const [a, b, avenue] of plan) {
    if (cut.has(a.id + '_' + b.id)) continue;
    const e = {
      id: edges.length,
      a: a.id,
      b: b.id,
      avenue,
      half: avenue ? 13.2 : 8.7, // middle of the road to the house fronts
      len: Vec.dist(a.p, b.p),
      line: [a.p, b.p], // the middle of the road, as points
      at: [0, Vec.dist(a.p, b.p)], // how far along each point is
      open: false, // the rim of the map is drawn but not driven
      cams: [],
      hot: [],
      sites: [],
      buildings: [],
      watched: false,
      quad: [null, null, null, null], // the four corners of the paved strip
    };
    edges.push(e);
    a.nb.push([b.id, e.id]);
    b.nb.push([a.id, e.id]);
  }
  for (const n of nodes) {
    n.corners = [];
    n.nb.sort((s, t) => {
      const P = nodes[s[0]].p,
        Q = nodes[t[0]].p;
      return Math.atan2(P[1] - n.p[1], P[0] - n.p[0]) - Math.atan2(Q[1] - n.p[1], Q[0] - n.p[0]);
    });
  }
  const between = (u, v) => {
    const m = nodes[u].nb.find(k => k[0] === v);
    return m ? edges[m[1]] : null;
  };

  /* ---- blocks: walk along each street keeping the houses on one side until you're back ---- */
  const seen = new Set(),
    blocks = [];
  for (const n of nodes)
    for (const [m] of n.nb) {
      if (seen.has(n.id + '>' + m)) continue;
      const loop = [];
      let u = n.id,
        v = m,
        area = 0;
      while (!seen.has(u + '>' + v)) {
        seen.add(u + '>' + v);
        loop.push(u);
        const nb = nodes[v].nb,
          k = nb.findIndex(q => q[0] === u);
        const w = nb[(k + nb.length - 1) % nb.length][0];
        u = v;
        v = w;
      }
      loop.forEach((q, i) => {
        area += Vec.cross(nodes[q].p, nodes[loop[(i + 1) % loop.length]].p) / 2;
      });
      if (area > 0 && loop.length < 12) blocks.push({ id: blocks.length, loop, area });
    }
  for (const b of blocks) {
    const P = b.loop.map(i => nodes[i].p),
      n = P.length;
    b.edges = b.loop.map((u, i) => between(u, b.loop[(i + 1) % n]));
    b.line = inset(
      P,
      b.edges.map(e => e.half),
    ); // where the house fronts stand
    b.c = b.line.reduce((s, p) => Vec.add(s, Vec.mul(p, 1 / n)), [0, 0]);
    b.loop.forEach((u, i) => {
      nodes[u].corners.push({
        p: b.line[i],
        ang: Math.atan2(b.line[i][1] - nodes[u].p[1], b.line[i][0] - nodes[u].p[0]),
      });
      const e = b.edges[i],
        k = e.a === u ? 0 : 2;
      e.quad[k] = b.line[i];
      e.quad[k + 1] = b.line[(i + 1) % n];
    });
  }
  edges.forEach(e => {
    e.open = !!(e.quad[0] && e.quad[2]);
  });
  for (const n of nodes) n.corners.sort((a, b) => a.ang - b.ang);

  return { seed, nodes, edges, blocks, between, at };
}
