/* =====================================================================
   plan.js: who can see which street, and how to get round them.

   furnish()    puts cameras, watched streets and squares into a town
   findRoute()  Dijkstra's search, where being seen costs extra distance
   measure()    counts what a finished route is exposed to
   stageFilm()  the fixed situation the scrolling film tells
   ===================================================================== */

const CAMERA_RANGE = 52; // metres a street camera sees

/* How many metres of detour you would accept to stay off a street like this. */
const DETOUR = { cams: 2600, hot: 2600, sites: 4000, incident: 90000 };

function furnish(city) {
  const { edges, blocks } = city,
    R = rng(city.seed * 31 + 5);

  /* squares: the merged blocks nearest the middle, left open */
  const facing = (a, b) => blocks.find(k => k.loop.includes(a) && k.loop.includes(b));
  if (city.seed === FILM.seed) city.squares = [facing(188, 189), facing(166, 167), facing(76, 94)];
  else
    city.squares = blocks
      .filter(b => b.loop.length > 4)
      .sort((a, b) => Math.hypot(...a.c) - Math.hypot(...b.c))
      .slice(0, 2);
  city.squares = city.squares.filter(Boolean);
  city.squares.forEach(b => {
    b.square = true;
  });

  city.cams = [];
  for (const e of edges) {
    if (!e.quad[0] || !e.quad[2] || e.len < 66) continue;
    if (R() > (e.avenue ? 0.46 : 0.3)) continue;
    addCamera(city, e, R() < 0.5, R);
  }
  /* streets that windows and roofs can hold in view for a long time */
  const onSquare = e => blocks.some(b => b.square && b.edges.includes(e));
  for (const e of edges) e.watched = onSquare(e) ? R() < 0.85 : R() < (e.avenue ? 0.42 : 0.24);
  city.sites = [];
  return city;
}

/* A camera stands on the kerb at one end of a street and looks along it. */
function addCamera(city, e, fromA, R) {
  const A = city.nodes[e.a].p,
    B = city.nodes[e.b].p,
    d = Vec.norm(Vec.sub(B, A)),
    n = [-d[1], d[0]];
  const side = R() < 0.5 ? 1 : -1,
    s = fromA ? e.half + 3 : e.len - e.half - 3;
  const p = Vec.add(Vec.add(A, Vec.mul(d, s)), Vec.mul(n, side * (e.half - 3.6)));
  const aim = Vec.add(A, Vec.mul(d, fromA ? s + CAMERA_RANGE : s - CAMERA_RANGE));
  const cam = {
    id: city.cams.length,
    edge: e.id,
    p,
    dir: Vec.norm(Vec.sub(aim, p)),
    range: Math.min(CAMERA_RANGE, e.len - 2 * e.half - 8),
    half: 0.27,
    phase: R(),
  };
  city.cams.push(cam);
  e.cams.push(cam.id);
  return cam;
}

/* Run after buildMesh(): decides which buildings overlook the watched streets,
   and puts a few addresses on the list. */
function settle(city, listed) {
  const R = rng(99);
  for (const e of city.edges)
    if (e.watched) {
      const pick = e.buildings.filter(() => R() < 0.5);
      e.hot = [...new Set(pick.length > 1 ? pick : e.buildings.slice(0, 2))];
    }
  if (!listed) {
    const inner = city.edges.filter(e => e.quad[0] && e.quad[2] && Math.hypot(...city.nodes[e.a].p) < 520);
    listed = Array.from({ length: 11 }, () => {
      const e = inner[(R() * inner.length) | 0];
      return [e.a, e.b, R()];
    });
  }
  for (const [a, b, t] of listed) {
    const e = city.between(a, b);
    if (!e) continue;
    const mine = e.buildings
      .map(i => city.buildings[i - 1])
      .filter(x => !x.flat && !x.listed && x.edges.length === 1);
    const x = mine[Math.min(mine.length - 1, Math.floor(t * mine.length))];
    if (!x) continue;
    x.listed = true;
    city.sites.push(x.id);
    x.edges.forEach(i => city.edges[i].sites.push(x.id));
  }
  return city;
}

/* The search. A state is (this junction, the one before), so turns can have a price.
   opt: cams / hot / sites  true to avoid them
        incident            a Set of street ids that are closed
        cameFrom            the junction you just left, so there's no U-turn
        shun, shunBy        streets to like a little less, to keep routes apart */
function findRoute(city, from, to, opt) {
  opt = opt || {};
  const { nodes, edges } = city,
    N = nodes.length,
    turn = opt.turn != null ? opt.turn : 26;
  const best = new Map(),
    prev = new Map(),
    heap = [];
  const push = (k, c) => {
    heap.push([c, k]);
    let i = heap.length - 1;
    while (i) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0],
      last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (l + 1 < heap.length && heap[l + 1][0] < heap[m][0]) m = l + 1;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  const start = from * N + (opt.cameFrom != null ? opt.cameFrom : from);
  best.set(start, 0);
  push(start, 0);
  let goal = null;
  while (heap.length) {
    const [c, k] = pop();
    if (c > best.get(k)) continue;
    const u = Math.floor(k / N),
      w = k % N;
    if (u === to) {
      goal = k;
      break;
    }
    for (const [v, id] of nodes[u].nb) {
      if (v === w && w !== u) continue;
      const e = edges[id];
      if (!e.quad[0] || !e.quad[2]) continue; // the rim of the map
      let cost = e.len;
      if (w !== u)
        cost +=
          (1 - Vec.dot(Vec.norm(Vec.sub(nodes[u].p, nodes[w].p)), Vec.norm(Vec.sub(nodes[v].p, nodes[u].p)))) * turn;
      if (opt.cams) cost += e.cams.length * DETOUR.cams;
      if (opt.hot && e.watched) cost += DETOUR.hot;
      if (opt.sites) cost += e.sites.length * DETOUR.sites;
      if (opt.shun && opt.shun.has(id)) cost += e.len * (opt.shunBy || 0.8);
      if (opt.incident && opt.incident.has(id)) cost += DETOUR.incident;
      const nk = v * N + u,
        nc = c + cost;
      if (nc < (best.has(nk) ? best.get(nk) : Infinity)) {
        best.set(nk, nc);
        prev.set(nk, k);
        push(nk, nc);
      }
    }
  }
  if (goal == null) return null;
  const path = [];
  for (let k = goal; k != null; k = prev.get(k)) path.unshift(Math.floor(k / N));
  return measure(city, path);
}

/* Every number on screen comes from here, counted from the streets actually used. */
function measure(city, path) {
  const es = [],
    cams = new Set(),
    hot = new Set(),
    sites = new Set();
  let len = 0,
    turns = 0,
    wait = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const e = city.between(path[i], path[i + 1]);
    es.push(e.id);
    len += e.len;
    e.cams.forEach(c => cams.add(c));
    e.sites.forEach(s => sites.add(s));
    if (e.watched) e.hot.forEach(b => hot.add(b));
    if (i) {
      const [p, q, r] = path.slice(i - 1, i + 2).map(n => city.nodes[n].p);
      const t = Vec.dot(Vec.norm(Vec.sub(q, p)), Vec.norm(Vec.sub(r, q))) < 0.72;
      if (t) turns++;
      wait += t ? 6 : 3;
    }
  }
  return {
    path,
    edges: es,
    len,
    turns,
    cams: [...cams],
    hot: [...hot],
    sites: [...sites],
    secs: len / 8.4 + wait,
    pts: path.map(n => city.nodes[n].p),
  };
}

/* An incident closes its own street and every street that touches it. */
function cordon(city, id) {
  const e = city.edges[id],
    s = new Set([id]);
  for (const n of [e.a, e.b]) for (const [, k] of city.nodes[n].nb) s.add(k);
  return s;
}

/* =====================================================================
   The film's situation: which streets are watched, where the listed
   address is, where the trouble happens. The numbers are junction ids in
   the town made by seed 7. The routes are never written down: they are
   searched for, every time the page loads.
   ===================================================================== */
const FILM = { seed: 7, start: 209, finish: 114, breakAt: 171, trouble: [152, 134], opening: [167, 168] };

function stageFilm(city) {
  const E = (a, b) => city.between(a, b),
    R = rng(99);
  [
    [114, 115],
    [115, 133],
    [115, 116],
    [116, 134],
    [152, 134],
    [208, 209],
    [186, 187],
    [168, 169],
  ].forEach(([a, b]) => {
    const e = E(a, b);
    if (e) e.watched = false;
  });
  [
    [186, 168],
    [204, 186],
    [206, 207],
    [207, 208],
  ].forEach(([a, b]) => {
    const e = E(a, b);
    if (e) e.watched = true;
  });

  const drop = new Set([E(116, 117).id, E(...FILM.opening).id]);
  city.cams = city.cams.filter(c => !drop.has(c.edge));
  drop.forEach(i => {
    city.edges[i].cams = [];
  });
  [
    [154, 172, true],
    [172, 173, false],
    [207, 206, true],
  ].forEach(([a, b, f]) => {
    const e = E(a, b);
    if (e && !e.cams.length) addCamera(city, e, f, R);
  });
  city.opening = addCamera(city, E(...FILM.opening), true, () => 0.9); // the camera in the first shot
  city.cams.forEach((c, i) => {
    c.id = i;
  });
  city.edges.forEach(e => {
    e.cams = [];
  });
  city.cams.forEach(c => city.edges[c.edge].cams.push(c.id));

  settle(city, [
    [186, 168, 0.6],
    [119, 137, 0.5],
    [221, 203, 0.4],
    [173, 155, 0.5],
    [79, 97, 0.5],
    [246, 228, 0.5],
    [94, 112, 0.4],
    [175, 157, 0.5],
    [242, 224, 0.3],
    [64, 82, 0.5],
  ]);

  const s = FILM.start,
    f = FILM.finish,
    o = (city.film = {});
  o.direct = findRoute(city, s, f, {});
  o.one = findRoute(city, s, f, { cams: 1, turn: 0 });
  o.two = findRoute(city, s, f, { hot: 1, shun: new Set(o.one.edges) });
  o.three = findRoute(city, s, f, { sites: 1, shun: new Set([...o.one.edges, ...o.two.edges]), shunBy: 1.6 });
  o.trouble = E(...FILM.trouble).id;
  o.fresh = findRoute(city, FILM.breakAt, f, {
    cams: 1,
    incident: cordon(city, o.trouble),
    cameFrom: o.one.path[o.one.path.indexOf(FILM.breakAt) - 1],
  });
  return city;
}
