/* =====================================================================
   realmap.js: real places, from OpenStreetMap.

   findPlace(words)      a place name -> { name, lat, lon }      (needs internet)
   fetchMap(place)       streets, houses and cameras around it   (needs internet)
   readMap(raw, place)   squeezes that into a small "map" object; maps/westminster.js is one
   mapCity(map)          a map -> the same kind of town that city.js makes

   Everything on a real map is real. Rooftops and sanctioned addresses stay
   in the made-up city: pinning invented ones on real buildings would be
   wrong, and working out real ones would help the wrong people.
   ===================================================================== */

const REACH = 525; // metres from the middle of a map to its edge
const ROADS = [
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'living_street',
];

/* ---------- fetching ---------- */

function mapBox(place) {
  const dLat = (REACH + 40) / 110574;
  const dLon = (REACH + 40) / (111320 * Math.cos((place.lat * Math.PI) / 180));
  return [place.lat - dLat, place.lon - dLon, place.lat + dLat, place.lon + dLon].map(v => v.toFixed(5)).join();
}

function mapQuery(place) {
  return `[out:json][timeout:25][bbox:${mapBox(place)}];
// not-vilya-defense, an open-source demo
(
  way["highway"~"^(${ROADS.join('|')}|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link|service|pedestrian)$"];
  way["building"]; relation["building"]["type"="multipolygon"];
  node["man_made"="surveillance"];
  way["leisure"~"^(park|garden)$"]; way["landuse"~"^(grass|cemetery|recreation_ground)$"]; relation["leisure"="park"];
  way["natural"="water"]; relation["natural"="water"];
);
out tags geom qt;`;
}

/* Where people drive on the left, by country code. */
const LEFT =
  'GB IE AU NZ JP IN PK BD LK NP BT TH MY SG ID BN HK MO TL ZA NA BW LS SZ MZ ZW ZM MW TZ KE UG MU SC CY MT JM BB BS TT GY SR FJ PG WS TO SB KI TV NR'.split(
    ' ',
  );

const pause = ms => new Promise(done => setTimeout(done, ms));

async function getJSON(url, options, patience) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), patience);
  try {
    const answer = await fetch(url, Object.assign({ signal: stop.signal }, options));
    if (!answer.ok)
      throw Object.assign(new Error('The map server answered ' + answer.status), { status: answer.status });
    return await answer.json();
  } finally {
    clearTimeout(timer);
  }
}

async function findPlace(words) {
  const spot = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(words); // "51.51, -0.13" works too
  if (spot) return { name: words.trim(), lat: +spot[1], lon: +spot[2] };
  const found = await getJSON(CONFIG.placeSearch + '?limit=1&q=' + encodeURIComponent(words), {}, 12000);
  const hit = found.features && found.features[0];
  if (!hit) return null;
  const about = hit.properties;
  const name = [about.name || about.street, about.city !== about.name && about.city, about.country]
    .filter(Boolean)
    .slice(0, 2);
  return {
    name: name.join(', ') || words,
    lat: hit.geometry.coordinates[1],
    lon: hit.geometry.coordinates[0],
    left: LEFT.includes(about.countrycode),
  };
}

/* The public map servers are run by volunteers and are sometimes busy: ask, wait, ask again,
   a little longer each time, trying the other server in between. */
async function fetchMap(place, tell) {
  const waits = [0, 2, 5, 9, 14];
  let last;
  for (let turn = 0; turn < waits.length; turn++) {
    if (turn && tell) tell(turn);
    await pause(waits[turn] * 1000);
    const server = CONFIG.mapServers[turn % CONFIG.mapServers.length];
    try {
      const raw = await getJSON(
        server,
        { method: 'POST', body: new URLSearchParams({ data: mapQuery(place) }) },
        30000,
      );
      if (!raw.elements || (raw.remark && !raw.elements.length))
        throw Object.assign(new Error(raw.remark || 'Empty answer'), { status: 503 });
      return readMap(raw, place);
    } catch (err) {
      last = err;
      if (err.status === 400) break; // our mistake, so asking again won't help
    }
  }
  throw last;
}

/* ---------- raw map data -> a small map ---------- */

function readMap(raw, place) {
  const kx = 111320 * Math.cos((place.lat * Math.PI) / 180);
  const kz = 110574;
  const dm = g => [Math.round((g.lon - place.lon) * kx * 10), Math.round((place.lat - g.lat) * kz * 10)]; // decimetres from the middle
  const edge = (REACH + 30) * 10;
  const inside = p => Math.abs(p[0]) <= edge && Math.abs(p[1]) <= edge;
  const number = v => (v == null ? NaN : parseFloat(String(v).replace(',', '.')));
  const map = {
    name: place.name,
    lat: place.lat,
    lon: place.lon,
    left: !!place.left,
    streets: [],
    buildings: [],
    cams: [],
    green: [],
    water: [],
    squares: [],
  };

  /* rings of a multipolygon come in pieces: join them end to end */
  const rings = (e, role) => {
    const parts = (e.members || [])
      .filter(m => m.type === 'way' && m.geometry && (m.role || 'outer') === role)
      .map(m => m.geometry.filter(Boolean).map(dm));
    const out = [];
    while (parts.length) {
      let ring = parts.shift();
      for (let again = true; again && String(ring[0]) !== String(ring[ring.length - 1]);) {
        again = false;
        for (let i = 0; i < parts.length; i++) {
          const end = String(ring[ring.length - 1]);
          if (String(parts[i][0]) === end) ring = ring.concat(parts[i].slice(1));
          else if (String(parts[i][parts[i].length - 1]) === end)
            ring = ring.concat(parts[i].slice().reverse().slice(1));
          else continue;
          parts.splice(i, 1);
          again = true;
          break;
        }
      }
      if (ring.length > 3 && String(ring[0]) === String(ring[ring.length - 1])) out.push(ring.slice(0, -1));
    }
    return out;
  };
  const closed = e => {
    const p = (e.geometry || []).filter(Boolean).map(dm);
    return p.length > 3 && String(p[0]) === String(p[p.length - 1]) ? p.slice(0, -1) : null;
  };
  /* cut an area down to the square we show */
  const clip = poly => {
    for (const [axis, side] of [
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
    ]) {
      const ok = p => p[axis] * side <= edge;
      const next = [];
      poly.forEach((p, i) => {
        const q = poly[(i + 1) % poly.length];
        const cross = () => {
          const t = (side * edge - p[axis]) / (q[axis] - p[axis]);
          return [Math.round(p[0] + (q[0] - p[0]) * t), Math.round(p[1] + (q[1] - p[1]) * t)];
        };
        if (ok(p)) next.push(p);
        if (ok(p) !== ok(q)) next.push(cross());
      });
      poly = next;
      if (poly.length < 3) return null;
    }
    return poly;
  };
  const areas = (e, list) =>
    (e.type === 'relation' ? rings(e, 'outer') : [closed(e)])
      .filter(Boolean)
      .map(clip)
      .filter(Boolean)
      .forEach(p => list.push(p.flat()));

  for (const e of raw.elements) {
    const t = e.tags || {};
    if (t.man_made === 'surveillance') {
      if (t.surveillance === 'indoor' || t['surveillance:type'] === 'guard') continue;
      const p = dm(e);
      const aim = number(t['camera:direction'] || t.direction);
      if (Math.hypot(p[0], p[1]) < REACH * 9.7) map.cams.push(isNaN(aim) ? p : [...p, Math.round(aim)]);
    } else if (t.highway) {
      const kind = t.highway.replace('_link', '');
      const shut = v => v === 'no' || v === 'private';
      const points = e.geometry.filter(Boolean).map(dm);
      if (kind === 'pedestrian' && t.area === 'yes') {
        areas(e, map.squares);
        continue;
      }
      if (!ROADS.includes(kind) && kind !== 'pedestrian' && (kind !== 'service' || t.service)) continue; // no footpaths, driveways or car park aisles
      const drive =
        ROADS.includes(kind) && !shut(t.access) && !shut(t.motor_vehicle) && !shut(t.motorcar) && !shut(t.vehicle);
      const back = t.oneway === '-1';
      const one =
        back ||
        t.oneway === 'yes' ||
        t.oneway === '1' ||
        t.junction === 'roundabout' ||
        t.junction === 'circular' ||
        kind === 'motorway';
      const lanes =
        number(t.lanes) ||
        (kind === 'primary' || kind === 'trunk' || kind === 'motorway' ? (one ? 2 : 3) : one ? 1.6 : 2);
      const width = Math.min(18, Math.max(3.4, number(t.width) || lanes * 3.1));
      /* keep each stretch that lies inside the square */
      let run = [];
      const keep = () => {
        if (run.length > 1)
          map.streets.push(
            Object.assign(
              {
                p: (back ? run.slice().reverse() : run).flat(),
                w: +width.toFixed(1),
                k: drive ? ROADS.indexOf(kind) : -1,
              },
              one ? { o: 1 } : {},
              t.name && drive ? { n: t.name } : {},
            ),
          );
        run = [];
      };
      points.forEach(p => {
        if (inside(p)) run.push(p);
        else keep();
      });
      keep();
    } else if (t.building) {
      if (t.building === 'no' || t.location === 'underground' || t.building === 'roof') continue;
      const outer = e.type === 'relation' ? rings(e, 'outer') : [closed(e)];
      const holes = e.type === 'relation' ? rings(e, 'inner') : [];
      const height =
        number(t.height) || (number(t['building:levels']) ? number(t['building:levels']) * 3.3 + 1.2 : 0);
      outer.filter(Boolean).forEach((p, i) => {
        if (!p.every(inside)) return;
        const b = { p: p.flat() };
        if (height) b.h = +Math.min(320, height).toFixed(1);
        if (/^(house|detached|semidetached_house|terrace|bungalow|garage|garages|shed|hut)$/.test(t.building))
          b.s = 1;
        if (!i && holes.length) b.i = holes.map(h => h.flat());
        map.buildings.push(b);
      });
    } else if (t.natural === 'water') areas(e, map.water);
    else if (t.leisure || t.landuse) areas(e, map.green);
  }
  return map;
}

/* ---------- a small map -> a town ---------- */

const pairs = flat => {
  const out = [];
  for (let i = 0; i < flat.length; i += 2) out.push([flat[i] / 10, flat[i + 1] / 10]);
  return out;
};
const areaOf = p => p.reduce((s, a, i) => s + Vec.cross(a, p[(i + 1) % p.length]) / 2, 0);

function mapCity(map) {
  const R = rng(Math.round(Math.abs(map.lat * 1e4 + map.lon * 1e3)) + 1);
  const city = {
    real: true,
    name: map.name,
    seed: 1,
    reach: REACH,
    leftHand: map.left,
    nodes: [],
    edges: [],
    blocks: [],
    squares: [],
    sites: [],
    cams: [],
    lanes: [],
    houses: [],
  };

  /* ---- junctions: points that two streets share, and the ends of streets ---- */
  const roads = map.streets.map(s => ({
    pts: pairs(s.p),
    keys: s.p.reduce((a, v, i) => (i % 2 ? a.concat(s.p[i - 1] + '_' + v) : a), []),
    w: s.w,
    k: s.k,
    one: !!s.o,
    name: s.n || '',
  }));
  const uses = new Map();
  for (const r of roads)
    if (r.k >= 0)
      r.keys.forEach((k, i) => uses.set(k, (uses.get(k) || 0) + (i === 0 || i === r.keys.length - 1 ? 2 : 1)));
  const ids = new Map();
  const node = (key, p) => {
    if (!ids.has(key)) {
      ids.set(key, city.nodes.length);
      city.nodes.push({ id: city.nodes.length, p, nb: [], at: [] });
    }
    return ids.get(key);
  };
  let links = [];
  for (const r of roads) {
    if (r.k < 0) {
      city.lanes.push({ line: r.pts, half: Math.min(2.6, r.w / 2) });
      continue;
    }
    let from = 0;
    for (let i = 1; i < r.pts.length; i++)
      if (uses.get(r.keys[i]) > 1) {
        links.push({
          a: node(r.keys[from], r.pts[from]),
          b: node(r.keys[i], r.pts[i]),
          line: r.pts.slice(from, i + 1),
          half: r.w / 2,
          k: r.k,
          one: r.one,
          name: r.name,
        });
        from = i;
      }
  }
  /* a point where one street simply carries on isn't a junction: stitch the two halves together */
  const touch = city.nodes.map(() => []);
  links.forEach(l => {
    touch[l.a].push(l);
    touch[l.b].push(l);
  });
  touch.forEach((t, n) => {
    if (t.length !== 2 || t[0] === t[1]) return;
    let [l, m] = t;
    if (l.one !== m.one || l.name !== m.name || Math.abs(l.half - m.half) > 1.6) return;
    if (l.b !== n) {
      if (m.b === n && l.a === n) [l, m] = [m, l];
      else if (!l.one && l.a === n) flip(l);
    }
    if (m.a !== n && !m.one) flip(m);
    if (l.b !== n || m.a !== n || l.a === m.b) return;
    const joined = Object.assign({}, l, { b: m.b, line: l.line.concat(m.line.slice(1)), k: Math.min(l.k, m.k) });
    for (const end of [l.a, m.b]) touch[end] = touch[end].filter(x => x !== l && x !== m).concat(joined);
    links = links.filter(x => x !== l && x !== m).concat(joined);
    touch[n].length = 0;
  });
  function flip(l) {
    [l.a, l.b] = [l.b, l.a];
    l.line = l.line.slice().reverse();
  }

  for (const l of links) {
    const at = [0];
    l.line.forEach((p, i) => i && at.push(at[i - 1] + Vec.dist(l.line[i - 1], p)));
    if (at[at.length - 1] < 1.5) continue;
    const e = {
      id: city.edges.length,
      a: l.a,
      b: l.b,
      line: l.line,
      at,
      len: at[at.length - 1],
      half: l.half,
      one: l.one,
      name: l.name,
      main: l.k <= 3,
      open: true,
      cams: [],
      hot: [],
      sites: [],
      buildings: [],
      watched: false,
    };
    city.edges.push(e);
    city.nodes[l.a].nb.push([l.b, e.id]);
    if (!l.one) city.nodes[l.b].nb.push([l.a, e.id]);
    city.nodes[l.a].at.push(e.id);
    city.nodes[l.b].at.push(e.id);
  }
  city.between = (u, v) => {
    const m = city.nodes[u].nb.find(k => k[0] === v);
    return m ? city.edges[m[1]] : null;
  };
  connect(city);

  /* ---- houses ---- */
  const known = map.buildings
    .map(b => b.h)
    .filter(h => h > 5)
    .sort((a, b) => a - b);
  const usual = known.length > 25 ? known[known.length >> 1] : 11;
  for (const b of map.buildings) {
    let p = tidy(pairs(b.p));
    if (p.length < 3) continue;
    let area = areaOf(p);
    if (area < 0) {
      p = p.reverse();
      area = -area;
    }
    if (area < 14) continue;
    const seed = (R() * 65535) | 0;
    const h = b.h || (b.s ? 6.2 + R() * 2.4 : area < 40 ? 4 + R() * 3 : usual * (0.82 + R() * 0.4));
    const holes = (b.i || [])
      .map(q => tidy(pairs(q)))
      .filter(q => q.length > 2)
      .map(q => (areaOf(q) > 0 ? q.reverse() : q));
    city.houses.push({ p, holes, h: Math.max(2.6, h), area, seed, small: !!b.s });
  }
  city.green = map.green.map(pairs);
  city.water = map.water.map(pairs);
  city.plazas = map.squares.map(pairs);

  watch(city, map.cams, R);
  labelStreets(city);
  return city;
}

/* drop points that add nothing to an outline */
function tidy(p) {
  const out = [];
  for (const q of p) if (!out.length || Vec.dist(out[out.length - 1], q) > 0.35) out.push(q);
  while (out.length > 2 && Vec.dist(out[0], out[out.length - 1]) < 0.35) out.pop();
  return out.filter((q, i, a) => {
    const u = Vec.norm(Vec.sub(q, a[(i + a.length - 1) % a.length])),
      v = Vec.norm(Vec.sub(a[(i + 1) % a.length], q));
    return Math.abs(Vec.cross(u, v)) > 0.035 || Vec.dot(u, v) < 0;
  });
}

/* One-way streets can leave you somewhere with no way back. Mark the junctions
   that can all reach each other; routes start and finish only there. */
function connect(city) {
  const N = city.nodes.length,
    order = [],
    seen = new Uint8Array(N),
    back = city.nodes.map(() => []);
  city.nodes.forEach(n => n.nb.forEach(([v]) => back[v].push(n.id)));
  const walk = (s, next, done) => {
    const stack = [[s, 0]];
    seen[s] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1],
        list = next(top[0]);
      if (top[1] < list.length) {
        const v = list[top[1]++];
        if (!seen[v]) {
          seen[v] = 1;
          stack.push([v, 0]);
        }
      } else {
        done(top[0]);
        stack.pop();
      }
    }
  };
  for (let i = 0; i < N; i++)
    if (!seen[i])
      walk(
        i,
        u => city.nodes[u].nb.map(k => k[0]),
        u => order.push(u),
      );
  seen.fill(0);
  let best = [];
  for (let i = N - 1; i >= 0; i--)
    if (!seen[order[i]]) {
      const group = [];
      walk(
        order[i],
        u => back[u],
        u => group.push(u),
      );
      if (group.length > best.length) best = group;
    }
  best.forEach(i => {
    city.nodes[i].linked = true;
  });
}

/* ---- what each mapped camera can see, with real walls in the way ---- */
function watch(city, list, R) {
  const CELL = 30,
    walls = new Map();
  const cells = (a, b, f) => {
    for (let i = Math.floor(Math.min(a[0], b[0]) / CELL); i <= Math.floor(Math.max(a[0], b[0]) / CELL); i++)
      for (let j = Math.floor(Math.min(a[1], b[1]) / CELL); j <= Math.floor(Math.max(a[1], b[1]) / CELL); j++)
        f(i * 4096 + j);
  };
  for (const h of city.houses)
    for (const ring of [h.p, ...h.holes])
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length],
          w = [a, b];
        cells(a, b, k => {
          if (!walls.has(k)) walls.set(k, []);
          walls.get(k).push(w);
        });
      });
  /* how far you can see from p in direction d before a wall */
  const reach = (p, d, far) => {
    const q = Vec.add(p, Vec.mul(d, far));
    let best = far;
    cells(p, q, k => {
      for (const [a, b] of walls.get(k) || []) {
        const r = Vec.sub(b, a),
          c = Vec.cross(d, r);
        if (Math.abs(c) < 1e-6) continue;
        const t = Vec.cross(Vec.sub(a, p), r) / c,
          u = Vec.cross(Vec.sub(a, p), d) / c;
        if (t > 0.05 && t < best && u >= 0 && u <= 1) best = t;
      }
    });
    return best;
  };
  const near = (p, far) => {
    let best = null,
      d = far;
    cells([p[0] - far, p[1] - far], [p[0] + far, p[1] + far], k => {
      for (const w of walls.get(k) || []) {
        const r = Vec.sub(w[1], w[0]),
          t = Math.min(1, Math.max(0, Vec.dot(Vec.sub(p, w[0]), r) / (Vec.dot(r, r) || 1))),
          q = Vec.lerp(w[0], w[1], t),
          e = Vec.dist(p, q);
        if (e < d) {
          d = e;
          best = { q, r };
        }
      }
    });
    return best;
  };

  for (const [x, z, aim] of list) {
    let p = [x / 10, z / 10];
    /* most are fixed to a wall: step just outside it */
    const wall = near(p, 4);
    if (wall) {
      const u = Vec.norm(wall.r);
      p = Vec.add(wall.q, Vec.mul([u[1], -u[0]], 0.7));
    }
    /* if nobody has recorded which way it points, assume it sees all round */
    const all = aim == null,
      range = all ? 27 : 44,
      half = all ? Math.PI : 0.4,
      mid = all ? 0 : ((aim - 90) * Math.PI) / 180,
      n = all ? 40 : 12,
      fan = [];
    for (let i = 0; i <= n; i++) {
      const a = mid - half + (2 * half * i) / n,
        d = [Math.cos(a), Math.sin(a)];
      fan.push(Vec.add(p, Vec.mul(d, reach(p, d, range))));
    }
    const cam = {
      id: city.cams.length,
      p,
      dir: [Math.cos(mid), Math.sin(mid)],
      range,
      half,
      all,
      fan,
      phase: R(),
      edge: -1,
    };
    city.cams.push(cam);
    for (const e of city.edges) {
      let hits = 0;
      for (let s = 0; s <= e.len; s += 3) {
        const q = onLine(e, s).p,
          d = Vec.sub(q, p),
          l = Math.hypot(d[0], d[1]);
        if (l > range || (!all && Vec.dot(d, cam.dir) < l * Math.cos(half))) continue;
        if (reach(p, Vec.norm(d), l) >= l - 0.1) hits++;
      }
      if (hits > 1) {
        e.cams.push(cam.id);
        cam.edge = e.id;
      }
    }
  }
}

/* ---- names for the biggest streets and squares ---- */
function labelStreets(city) {
  const by = new Map();
  for (const e of city.edges)
    if (e.name && Math.hypot(...onLine(e, e.len / 2).p) < REACH * 0.88) {
      if (!by.has(e.name)) by.set(e.name, { name: e.name, len: 0, best: e });
      const g = by.get(e.name);
      g.len += e.len * (e.main ? 1.5 : 1);
      if (e.len > g.best.len) g.best = e;
    }
  city.names = [...by.values()]
    .sort((a, b) => b.len - a.len)
    .slice(0, 26)
    .map(g => {
      const m = onLine(g.best, g.best.len / 2);
      return { name: g.name, p: m.p, d: m.d, len: g.best.len };
    });
}
