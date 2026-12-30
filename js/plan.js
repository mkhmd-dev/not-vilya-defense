/* =====================================================================
   plan.js: who can see which street, and how to get round them.

   furnish()    puts cameras, watched streets and squares into a town
   findRoute()  Dijkstra's search, where being seen costs extra distance
   measure()    counts what a finished route is exposed to
   pickEnds()   finds a start and finish that make an interesting problem
   stageFilm()  the fixed situation the scrolling film tells
   ===================================================================== */

const CAMERA_RANGE = 52; // metres a street camera sees

/* How many metres of detour you would accept to stay off a street like this. */
const DETOUR = { cams: 2600, hot: 2600, sites: 4000, incident: 90000, main: 1.6 };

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

/* The search. A state is (this junction, the street you came by), so turns can have a price.
   opt: cams / hot / sites / main   true to avoid them
        incident                    a Set of street ids that are closed
        cameFrom                    the junction you just left, so there's no U-turn
        shun, shunBy                streets to like a little less, to keep routes apart
   On a real map a junction only lists the streets you may drive into, so one-way
   streets need no special care here. */
function findRoute(city, from, to, opt) {
  opt = opt || {};
  const { nodes, edges } = city;
  const K = edges.length + 1;
  const turn = opt.turn != null ? opt.turn : 26;
  const best = new Map();
  const prev = new Map();
  const heap = [];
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
    const top = heap[0];
    const last = heap.pop();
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
  const by =
    opt.cameFrom != null
      ? edges.findIndex(e => (e.a === from && e.b === opt.cameFrom) || (e.b === from && e.a === opt.cameFrom))
      : -1;
  const start = from * K + by + 1;
  best.set(start, 0);
  push(start, 0);
  let goal = null;
  while (heap.length) {
    const [c, k] = pop();
    if (c > best.get(k)) continue;
    const u = Math.floor(k / K);
    const came = (k % K) - 1;
    if (u === to) {
      goal = k;
      break;
    }
    for (const [v, id] of nodes[u].nb) {
      if (id === came && nodes[u].nb.length > 1) continue; // turning round is for dead ends
      const e = edges[id];
      if (!e.open) continue;
      let cost = e.len;
      if (came >= 0) cost += (1 - Vec.dot(leaving(edges[came], u, -1), leaving(e, u, 1))) * turn;
      if (opt.cams) cost += e.cams.length * DETOUR.cams;
      if (opt.hot && e.watched) cost += DETOUR.hot;
      if (opt.sites) cost += e.sites.length * DETOUR.sites;
      if (opt.main && e.main) cost += e.len * DETOUR.main;
      if (opt.shun && opt.shun.has(id)) cost += e.len * (opt.shunBy || 0.8);
      if (opt.incident && opt.incident.has(id)) cost += DETOUR.incident;
      const nk = v * K + id + 1;
      const nc = c + cost;
      if (nc < (best.has(nk) ? best.get(nk) : Infinity)) {
        best.set(nk, nc);
        prev.set(nk, k);
        push(nk, nc);
      }
    }
  }
  if (goal == null) return null;
  const path = [];
  const used = [];
  for (let k = goal; k != null; k = prev.get(k)) {
    path.unshift(Math.floor(k / K));
    if (k % K && prev.has(k)) used.unshift((k % K) - 1);
  }
  return measure(city, path, used);
}

/* The direction of street `e` at junction `n`: 1 = driving away from it, -1 = arriving at it. */
function leaving(e, n, way) {
  const L = e.line;
  const d = e.a === n ? Vec.sub(L[1], L[0]) : Vec.sub(L[L.length - 2], L[L.length - 1]);
  return Vec.norm(way > 0 ? d : Vec.mul(d, -1));
}

/* Every number on screen comes from here, counted from the streets actually used. */
function measure(city, path, used) {
  const es = used || path.slice(1).map((n, i) => city.between(path[i], n).id);
  const cams = new Set();
  const hot = new Set();
  const sites = new Set();
  const pts = [city.nodes[path[0]].p];
  const stops = [0]; // how far along the route each junction is
  const names = [];
  let len = 0;
  let turns = 0;
  let wait = 0;
  let main = 0;
  es.forEach((id, i) => {
    const e = city.edges[id];
    const ahead = e.a === path[i];
    (ahead ? e.line : e.line.slice().reverse()).slice(1).forEach(p => pts.push(p));
    len += e.len;
    stops.push(len);
    if (e.main) main += e.len;
    if (e.name && names[names.length - 1] !== e.name) names.push(e.name);
    e.cams.forEach(c => cams.add(c));
    e.sites.forEach(s => sites.add(s));
    if (e.watched) e.hot.forEach(b => hot.add(b));
    if (i) {
      const t = Vec.dot(leaving(city.edges[es[i - 1]], path[i], -1), leaving(e, path[i], 1)) < 0.72;
      if (t) turns++;
      wait += t ? 6 : 3;
    }
  });
  return {
    path,
    edges: es,
    pts,
    stops,
    len,
    turns,
    main,
    names,
    cams: [...cams],
    hot: [...hot],
    sites: [...sites],
    secs: len / 8.4 + wait,
  };
}

/* A start and a finish worth planning between: far apart, with a shortest way that is
   watched and a longer one that isn't. Works for any town, made up or real. */
function pickEnds(city) {
  const R = rng(7);
  const far = city.reach * 0.86;
  const good = city.nodes.filter(n => n.linked && Math.hypot(...n.p) < far && n.at.length > 2);
  const any = good.length > 1 ? good : city.nodes.filter(n => n.linked);
  if (any.length < 2) return null;
  let best = null;
  for (let k = 0; k < 260; k++) {
    const a = any[(R() * any.length) | 0];
    const b = any[(R() * any.length) | 0];
    const gap = Vec.dist(a.p, b.p);
    if (a === b || (k < 200 && (gap < city.reach * 0.85 || gap > city.reach * 1.75))) continue;
    const plain = findRoute(city, a.id, b.id, {});
    const care = plain && findRoute(city, a.id, b.id, { cams: 1 });
    if (!care) continue;
    const worth =
      (plain.cams.length - care.cams.length * 2.5) * 220 -
      Math.abs(care.len - plain.len - 260) * 0.8 -
      Math.max(0, care.len / gap - 1.9) * 700 +
      gap * 0.35 +
      Math.min(plain.edges.length, 14) * 12;
    if (!best || worth > best.worth) best = { worth, ends: [a.id, b.id] };
  }
  return best ? best.ends : [any[0].id, any[any.length - 1].id];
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
