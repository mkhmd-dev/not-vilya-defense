/* =====================================================================
   realmesh.js: builds a real place for the graphics card.

   mesh.js can assume tidy blocks; here the outlines come from the map, so
   roofs have to cope with any shape. Uses the same Writer and the same
   shader, so real and made-up towns look like the same world.
   ===================================================================== */
function buildRealMesh(city) {
  const W = Writer(260000),
    R = rng(77),
    y3 = (p, y) => [p[0], y, p[1]],
    FAR = 60;
  const flat2 = p => new THREE.Vector2(p[0], p[1]);

  /* any flat shape, with holes, cut into triangles */
  function sheet(ring, holes, y, type, seed, flag) {
    const all = ring.concat(...holes);
    let tris;
    try {
      tris = THREE.ShapeUtils.triangulateShape(
        ring.map(flat2),
        holes.map(h => h.map(flat2)),
      );
    } catch (err) {
      return;
    }
    for (const t of tris)
      W.ground(
        t.map(i => y3(all[i], y)),
        t.map(() => [FAR, FAR, FAR, FAR]),
        type,
        seed,
        0,
        flag,
      );
  }

  /* a road as one ribbon: neighbouring pieces share their corners, so bends have no gaps */
  function ribbon(line, half, y, seed, flag, more) {
    const n = line.length,
      dir = line.slice(1).map((p, i) => Vec.norm(Vec.sub(p, line[i])));
    const side = line.map((p, i) => {
      const a = dir[Math.max(0, i - 1)],
        b = dir[Math.min(n - 2, i)],
        m = Vec.norm([-(a[1] + b[1]), a[0] + b[0]]);
      const k = Math.min(2, 1 / Math.max(0.5, Vec.dot(m, [-a[1], a[0]])));
      return Vec.mul(m, half * k);
    });
    let s = 0,
      len = line.slice(1).reduce((t, p, i) => t + Vec.dist(line[i], p), 0);
    for (let i = 0; i < n - 1; i++) {
      const step = Vec.dist(line[i], line[i + 1]),
        grow0 = i ? 0 : more,
        grow1 = i < n - 2 ? 0 : more;
      const a = Vec.sub(line[i], Vec.mul(dir[i], grow0)),
        b = Vec.add(line[i + 1], Vec.mul(dir[i], grow1)),
        s0 = s - grow0,
        s1 = s + step + grow1;
      W.ground(
        [Vec.sub(a, side[i]), Vec.sub(b, side[i + 1]), Vec.add(b, side[i + 1]), Vec.add(a, side[i])].map(p =>
          y3(p, y),
        ),
        [
          [s0, -half, 0, len],
          [s1, -half, 0, len],
          [s1, half, 0, len],
          [s0, half, 0, len],
        ],
        FACE.STREET,
        seed,
        0,
        flag,
        [dir[i][0], 0, dir[i][1]],
      );
      s += step;
    }
  }
  const disc = (c, r, y, flag) => {
    const n = r > 5 ? 14 : 10;
    W.ground(
      Array.from({ length: n }, (_, i) =>
        y3([c[0] + Math.cos((i / n) * 6.2832) * r, c[1] + Math.sin((i / n) * 6.2832) * r], y),
      ),
      Array.from({ length: n }, () => [30, 30, 30, 30]),
      FACE.NODE,
      0,
      0,
      flag,
    );
  };

  /* ---- ground, parks, water, squares ---- */
  const far = city.reach + 160;
  W.ground(
    [
      [-far, -far],
      [far, -far],
      [far, far],
      [-far, far],
    ].map(p => y3(p, 0)),
    Array.from({ length: 4 }, () => [0, 0, 0, 0]),
    FACE.GROUND,
    0,
    0,
    0,
  );
  city.green.forEach(p => sheet(p, [], 0.05, FACE.GREEN, 0, 0));
  city.water.forEach(p => sheet(p, [], 0.06, FACE.WATER, 0, 0));
  city.plazas.forEach(p => sheet(p, [], 0.08, FACE.GROUND, 0, 1));

  /* ---- roads: pavements first, then the roads over them, then the junctions over those ---- */
  city.lanes.forEach(l => ribbon(l.line, l.half, 0.09, 100, 3, 0.4));
  city.edges.forEach(e => {
    ribbon(e.line, e.half + 2.3, 0.11, Math.round(e.half * 100), 3, 1.2);
  });
  city.nodes.forEach(n => {
    if (n.at.length) disc(n.p, Math.max(...n.at.map(i => city.edges[i].half)) + 2.1, 0.12, 3);
  });
  city.edges.forEach((e, i) =>
    ribbon(e.line, e.half, 0.19 + (i % 9) * 0.004, Math.round(e.half * 100), e.one ? 4 : 2, 0.6),
  );
  city.nodes.forEach(n => {
    if (n.at.length > 2) disc(n.p, Math.max(...n.at.map(i => city.edges[i].half)) * 0.98, 0.25, 2);
  });

  /* ---- which street a wall faces, so street lamps light the right walls ---- */
  const CELL = 24,
    near = new Map();
  city.edges.forEach(e =>
    e.line.slice(1).forEach((b, i) => {
      const a = e.line[i],
        piece = { a, d: Vec.norm(Vec.sub(b, a)), len: Vec.dist(a, b), s: e.at[i] };
      for (
        let x = Math.floor((Math.min(a[0], b[0]) - 18) / CELL);
        x <= Math.floor((Math.max(a[0], b[0]) + 18) / CELL);
        x++
      )
        for (
          let z = Math.floor((Math.min(a[1], b[1]) - 18) / CELL);
          z <= Math.floor((Math.max(a[1], b[1]) + 18) / CELL);
          z++
        ) {
          const k = x * 4096 + z;
          if (!near.has(k)) near.set(k, []);
          near.get(k).push(piece);
        }
    }),
  );
  function facing(mid, out) {
    let best = null,
      d = 17;
    for (const q of near.get(Math.floor(mid[0] / CELL) * 4096 + Math.floor(mid[1] / CELL)) || []) {
      const t = Math.min(q.len, Math.max(0, Vec.dot(Vec.sub(mid, q.a), q.d))),
        v = Vec.sub(Vec.add(q.a, Vec.mul(q.d, t)), mid),
        l = Math.hypot(v[0], v[1]);
      if (l < d && Vec.dot(v, out) > l * 0.45) {
        d = l;
        best = q;
      }
    }
    return best;
  }

  /* ---- houses ---- */
  const twin = new Map(),
    key = (a, b) => {
      const k = [a, b].map(p => Math.round(p[0] * 5) + '_' + Math.round(p[1] * 5)).sort();
      return k.join('|');
    };
  city.houses.forEach(h =>
    h.p.forEach((a, i) => {
      const k = key(a, h.p[(i + 1) % h.p.length]);
      if (!twin.has(k)) twin.set(k, []);
      twin.get(k).push(h);
    }),
  );

  /* pull an outline inwards; give up if the shape can't take it */
  function shrink(p, d) {
    if (p.length > 26) return null;
    const q = inset(p, d),
      n = p.length;
    for (let i = 0; i < n; i++) {
      const u = Vec.sub(p[(i + 1) % n], p[i]),
        v = Vec.sub(q[(i + 1) % n], q[i]);
      if (Vec.dot(u, v) <= 0.2 * Math.hypot(...u) || Vec.dist(p[i], q[i]) > d * 3.2) return null;
    }
    for (let i = 0; i < n; i++)
      for (let j = i + 2; j < n; j++) {
        if (!i && j === n - 1) continue;
        const a = q[i],
          b = q[(i + 1) % n],
          c = q[j],
          e = q[(j + 1) % n],
          r = Vec.sub(b, a),
          s = Vec.sub(e, c),
          k = Vec.cross(r, s);
        if (Math.abs(k) < 1e-9) continue;
        const t = Vec.cross(Vec.sub(c, a), s) / k,
          m = Vec.cross(Vec.sub(c, a), r) / k;
        if (t >= 0 && t <= 1 && m >= 0 && m <= 1) return null;
      }
    return areaOf(q) > 1 ? q : null;
  }
  const within = (p, ring) =>
    ring.reduce((odd, a, i) => {
      const b = ring[(i + 1) % ring.length];
      return a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
        ? !odd
        : odd;
    }, false);

  for (const h of city.houses) {
    const n = h.p.length,
      round = h.p.reduce((s, a, i) => s + Vec.dist(a, h.p[(i + 1) % n]), 0),
      r = (2 * h.area) / round,
      seed = h.seed,
      luck = (seed % 1000) / 1000;
    let top = null,
      rise = 0;
    if (!h.holes.length) {
      if (h.small || (h.area < 130 && h.h < 10)) {
        top = shrink(h.p, r * 0.74);
        rise = r * 0.55;
      } else if (h.area > 45 && r > 3.4 && h.h > 9 && h.h < 34 && luck < 0.62) {
        top = shrink(h.p, 1.9);
        rise = 3;
      }
    }
    const eaves = top ? Math.max(2.2, h.h - rise * 0.8) : h.h,
      modern = !top && luck > 0.72 ? 1 : 0;

    [h.p, ...h.holes].forEach((ring, yard) =>
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length],
          len = Vec.dist(a, b);
        if (len < 0.3) return;
        const u = Vec.norm(Vec.sub(b, a)),
          out = [u[1], -u[0]],
          want = [out[0], 0, out[1]];
        const other = !yard && (twin.get(key(a, b)) || []).find(x => x !== h);
        if (other) {
          if (eaves > other.h + 0.4)
            W.quad(y3(a, other.h), y3(b, other.h), y3(b, eaves), y3(a, eaves), want, FACE.PARTY, seed, 0);
          return;
        }
        const street = !yard && facing(Vec.lerp(a, b, 0.5), out),
          at = p => street.s + Vec.dot(Vec.sub(p, street.a), street.d);
        if (len < 2) W.quad(y3(a, 0), y3(b, 0), y3(b, eaves), y3(a, eaves), want, FACE.PARTY, seed, 0);
        else
          W.quad(
            y3(a, 0),
            y3(b, 0),
            y3(b, eaves),
            y3(a, eaves),
            want,
            street ? FACE.WALL : FACE.YARD,
            seed,
            0,
            street ? at(a) : 0,
            street ? at(b) : 0,
            modern,
          );
      }),
    );

    if (top) {
      h.p.forEach((a, i) => {
        const j = (i + 1) % n,
          u = Vec.norm(Vec.sub(h.p[j], a));
        W.quad(
          y3(a, eaves),
          y3(h.p[j], eaves),
          y3(top[j], eaves + rise),
          y3(top[i], eaves + rise),
          [u[1], 0.6, -u[0]],
          h.small ? FACE.TOP : FACE.SLOPE,
          seed,
          0,
          0,
          0,
          h.small ? 2 : 0,
        );
      });
      sheet(top, [], eaves + rise, FACE.TOP, seed, 2);
    } else {
      sheet(h.p, h.holes, h.h, FACE.TOP, seed, 2);
      const rim = shrink(h.p, 0.8); // a thin border, so the shader can outline the roof
      if (rim)
        h.p.forEach((a, i) => {
          const j = (i + 1) % n;
          W.rim(y3(a, h.h + 0.05), y3(h.p[j], h.h + 0.05), y3(rim[j], h.h + 0.05), y3(rim[i], h.h + 0.05), seed);
        });
    }
    /* plant, stairheads and chimneys */
    const boxes = h.area > 90 ? Math.min(5, 1 + ((h.area / 320) | 0)) : luck < 0.4 ? 1 : 0,
      base = top || h.p,
      roof = top ? eaves + rise : h.h,
      axis = Vec.norm(Vec.sub(h.p[1], h.p[0]));
    for (let k = 0; k < boxes; k++) {
      const m = base[(R() * base.length) | 0],
        c = base.reduce((s, q) => Vec.add(s, Vec.mul(q, 1 / base.length)), [0, 0]),
        p = Vec.lerp(m, c, 0.35 + R() * 0.6);
      if (!within(p, base) || h.holes.some(q => within(p, q))) continue;
      if (h.area > 90)
        W.box(p, axis, 0.7 + R() * 1.7, 0.6 + R() * 1.2, roof, roof + 0.9 + R() * 1.7, FACE.BOX, seed, 0);
      else W.box(p, axis, 0.9, 0.4, roof - 0.5, roof + 1.5, FACE.BOX, seed, 0);
    }
  }

  /* ---- lamps along the kerbs, people in the squares ---- */
  city.lamps = [];
  city.folk = [];
  city.edges.forEach(e => {
    for (let s = LAMP_GAP / 2, k = 0; s < e.len - 2; s += LAMP_GAP, k++) {
      const m = onLine(e, s),
        w = [-m.d[1], m.d[0]];
      for (const side of e.half < 2.6 ? [k % 2 ? 1 : -1] : [-1, 1])
        city.lamps.push(Vec.add(m.p, Vec.mul(w, side * (e.half + 0.6))));
    }
  });
  for (const p of city.plazas.concat(city.green)) {
    const xs = p.map(q => q[0]),
      zs = p.map(q => q[1]),
      box = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)],
      many = Math.min(40, Math.abs(areaOf(p)) / 90);
    for (let k = 0; k < many; k++) {
      const q = [mix(box[0], box[2], R()), mix(box[1], box[3], R())];
      if (within(q, p)) city.folk.push(q);
    }
  }
  return W.done();
}
