/* =====================================================================
   planner.js: the part where the visitor takes over.

   Drag the two ends, choose what to avoid, close streets, drive. Every
   change runs findRoute() from plan.js again and redraws the answer.
   Works the same in the made-up city and on a real map.
   ===================================================================== */
function createPlanner(engine, film, filmWorld, view, build) {
  const $ = id => document.getElementById(id);
  const { INK } = engine;
  const area = $('planner');

  const line = engine.lines({ colour: INK.route, w: [4.2, 2.8, 9.5, 14], glow: 0.42, order: 22 });
  const fading = engine.lines({ colour: INK.route, w: [4.2, 2.8, 9.5, 14], glow: 0.42, order: 21 }); // the way we no longer take
  const shared = engine.lines({ colour: INK.route, w: [4.2, 2.8, 9.5, 14], glow: 0.42, order: 22 }); // where old and new are the same again
  const usual = engine.lines({ colour: [0.92, 0.91, 0.96], w: [0.8, 1.2, 2.2, 5], glow: 0.16, order: 18 });
  const gone = engine.lines({
    colour: [0.92, 0.91, 0.96],
    w: [1.1, 1.6, 3.4, 5],
    glow: 0.16,
    order: 19,
    dash: [11, 0.56, 0],
  });
  const car = engine.lines({ colour: INK.white, w: [0.11, 1.3, 3.2, 8], glow: 0.5, order: 29 }).set(CAR_LINES);
  const ring = engine.rings(26, {});
  const mark = engine.marks(16, { lim: [3, 26], order: 33 });
  const flags = [$('pin-a'), $('pin-b')];
  const avoid = { cams: $('avoid-cams'), hot: $('avoid-hot'), sites: $('avoid-sites'), main: $('avoid-main') };

  let world = filmWorld;
  let city = world.city;
  let ends = [FILM.start, FILM.finish];
  let route = null; // what we drive
  let plain = null; // the way you would go if you didn't care
  let path = null;
  let grown = 1; // how much of a new stretch has been drawn, 0 to 1
  const change = { from: 0, to: 0, oldFrom: 0, oldTo: 0, time: 0.9 }; // the stretch that is new, and the one it replaces
  const eye = { on: false, az: 0, turn: 0, x: 0, dx: 0, z: 0, dz: 0, pace: 0, push: 0, glow: 1 }; // the camera that follows the car
  let goneFor = 0;
  let awake = false;
  let busy = false;
  let reveal = 1; // a new place starts as night and turns into the plan
  const closed = new Map(); // street id -> where to draw the barrier
  const trip = { on: false, s: 0, dive: 0, done: 0, street: '' };
  const look = { turn: 0, tilt: 0, zoom: 1, t: 0, l: 0, z: 1 }; // where the visitor has turned the map to, and where it has got to
  const spot = { x: 0, y: 0, on: false };

  const clock = s => Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0');
  const metres = m => (m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(1) + ' km');
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const say = t => {
    $('status').textContent = t;
  };
  const usable = n =>
    city.real ? n.linked && Math.hypot(...n.p) < city.reach * 0.98 : n.nb.length > 2 && Math.hypot(...n.p) < 400;
  const nearest = p => city.nodes.filter(usable).reduce((a, n) => (Vec.dist(n.p, p) < Vec.dist(a.p, p) ? n : a));

  /* ---------- working out the route ---------- */

  function options(extra) {
    const o = { incident: new Set(closed.keys()) };
    for (const k in avoid) o[k] = avoid[k].checked && !avoid[k].closest('[hidden]');
    return Object.assign(o, extra);
  }
  function plan(redraw) {
    plain = findRoute(city, ends[0], ends[1], {});
    usual.path(plain.pts, 1.5);
    take(findRoute(city, ends[0], ends[1], options()), redraw);
    show();
  }
  /* take a new route. With `softly`, only the part that differs from the old one is redrawn */
  function take(next, softly) {
    const old = route;
    const before = path;
    const front = mix(change.from, change.to, ease(grown));
    route = next;
    path = createPath(next.pts);
    line.path(next.pts, 1.6);
    if (!softly || view.still) {
      grown = 1;
      return;
    }
    let i = 0;
    let j = 0;
    const [m, n] = [old ? old.edges.length : 0, next.edges.length];
    if (old && old.path[0] === next.path[0]) while (i < m && i < n && old.edges[i] === next.edges[i]) i++;
    while (i + j < m && i + j < n && old.edges[m - 1 - j] === next.edges[n - 1 - j]) j++;
    if (old && i === m && i === n) return; // nothing changed
    change.from = next.stops[i];
    if (grown < 1) change.from = Math.min(change.from, front); // still drawing the last change
    change.to = next.stops[n - j];
    change.time = Math.min(1.9, Math.max(0.85, 0.6 + (change.to - change.from) / 800));
    shared.path(next.pts, 1.6);
    if (old) {
      change.oldFrom = old.stops[i];
      change.oldTo = old.stops[m - j];
      fading.path(before.pts, 1.6);
      gone.path(before.pts, 1.5);
      goneFor = trip.on ? 6 : 1.6;
    } else goneFor = 0;
    grown = 0;
  }
  /* on the move: keep the street we're on, search again from its far end */
  function replan() {
    const k = nextStop();
    if (k >= route.path.length - 1) return false;
    const next = findRoute(city, route.path[k], ends[1], options({ cameFrom: route.path[k - 1] }));
    if (!next || next.edges.join() === route.edges.slice(k).join()) {
      show();
      return false;
    }
    take(
      measure(
        city,
        route.path.slice(0, k + 1).concat(next.path.slice(1)),
        route.edges.slice(0, k).concat(next.edges),
      ),
      true,
    );
    show();
    return true;
  }

  /* ---------- numbers and colours ---------- */

  function show() {
    const cell = (id, v, clear) => {
      $(id).textContent = v;
      $(id).classList.toggle('clear', !!clear);
    };
    for (const k of ['cams', 'hot', 'sites']) {
      cell('r-' + k, route[k].length, route[k].length === 0);
      cell('d-' + k, plain[k].length);
    }
    for (const [id, r] of [
      ['r', route],
      ['d', plain],
    ]) {
      cell(id + '-main', metres(r.main), id === 'r' && r.main < 5);
      cell(id + '-turns', r.turns);
      cell(id + '-len', metres(r.len));
      cell(id + '-time', clock(r.secs));
    }
    world.untag();
    if (!city.real) {
      route.hot.forEach(b => world.tag(b, 0.95, 0, 0));
      city.sites.forEach(b => world.tag(b, 0, 0, route.sites.includes(b) ? 1 : 0.42));
    }
    world.flush();
    world.hot(route.cams, 1, plain.cams);
    $('reopen').hidden = closed.size === 0;
    if (!trip.on) say(verdict());
  }

  function verdict() {
    const o = options();
    const left = [
      o.cams &&
        route.cams.length &&
        plural(route.cams.length, city.real ? 'mapped camera' : 'camera', city.real ? 'mapped cameras' : 'cameras'),
      o.hot && route.hot.length && plural(route.hot.length, 'rooftop', 'rooftops'),
      o.sites && route.sites.length && plural(route.sites.length, 'sanctioned address', 'sanctioned addresses'),
    ].filter(Boolean);
    if (left.length) return 'There’s no clean way through. This is the least exposed: ' + left.join(', ') + '.';
    if (!(o.cams || o.hot || o.sites || o.main)) return 'Nothing to avoid, so this is simply the usual way.';
    if (!city.real)
      return (
        'Clear. ' +
        (route.secs > plain.secs + 1
          ? 'It costs you ' + Math.round(route.secs - plain.secs) + ' seconds.'
          : 'And it’s no slower.')
      );
    const more = route.len - plain.len;
    const via = route.names.filter((n, i, a) => a.indexOf(n) === i).slice(1, -1);
    return (
      (o.cams ? 'Clear of every mapped camera. ' : '') +
      (more > 15 ? metres(more) + ' longer' : more < -15 ? metres(-more) + ' shorter' : 'About as long') +
      (via.length ? ', via ' + via.slice(0, 3).join(', ') + '.' : '.')
    );
  }

  /* ---------- moving the two ends ---------- */

  function moveEnd(i, id) {
    if (id === ends[i] || id === ends[1 - i] || trip.on) return;
    const was = ends[i];
    ends[i] = id;
    if (!findRoute(city, ends[0], ends[1], {})) ends[i] = was;
    else plan(false);
  }
  flags.forEach((el, i) => {
    el.addEventListener('pointerdown', e => {
      if (trip.on) return;
      el.setPointerCapture(e.pointerId);
      el.classList.add('held');
      e.preventDefault();
      el.focus({ preventScroll: true });
    });
    el.addEventListener('pointermove', e => {
      if (!el.classList.contains('held')) return;
      const g = engine.ground(e.clientX, e.clientY);
      if (g) moveEnd(i, nearest(g).id);
    });
    for (const t of ['pointerup', 'pointercancel']) el.addEventListener(t, () => el.classList.remove('held'));
    el.addEventListener('keydown', e => {
      const want = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!want) return;
      e.preventDefault();
      const n = city.nodes[ends[i]];
      const a = engine.project(n.p[0], 0, n.p[1], {});
      const best = city.nodes
        .filter(m => m !== n && usable(m) && Vec.dist(m.p, n.p) < 170)
        .map(m => {
          const b = engine.project(m.p[0], 0, m.p[1], {});
          return [Vec.dot(Vec.norm([b.x - a.x, b.y - a.y]), want) - Vec.dist(m.p, n.p) / 260, m.id];
        })
        .sort((x, y) => y[0] - x[0])[0];
      if (best && best[0] > 0.1) moveEnd(i, best[1]);
    });
  });
  Object.values(avoid).forEach(b =>
    b.addEventListener('change', () => {
      if (trip.on) replan();
      else plan(true);
    }),
  );

  /* ---------- closing streets ---------- */

  /* close a street, unless it's the only way there */
  function close(id, at) {
    const k = trip.on ? nextStop() : 0;
    closed.set(id, { p: at, age: 0 });
    const other = findRoute(city, route.path[k], ends[1], options(trip.on ? { cameFrom: route.path[k - 1] } : {}));
    if (!other || other.edges.includes(id)) {
      closed.delete(id);
      return false;
    }
    if (!trip.on) plan(true);
    else if (replan()) say('Road closed ahead. You’re already on another one.');
    else show();
    return true;
  }
  /* the next junction we can still turn off at */
  const nextStop = () =>
    Math.max(
      1,
      route.stops.findIndex(a => a > trip.s + 14),
    );
  function tap(x, y) {
    if (!awake || busy) return;
    const g = engine.ground(x, y);
    if (!g) return;
    let hit = null;
    let near = city.real ? 13 : 17;
    for (const e of city.edges) {
      if (!e.open) continue;
      for (let i = 1; i < e.line.length; i++) {
        const a = e.line[i - 1];
        const q = Vec.sub(e.line[i], a);
        const t = clamp01(Vec.dot(Vec.sub(g, a), q) / (Vec.dot(q, q) || 1));
        const d = Vec.dist(Vec.add(a, Vec.mul(q, t)), g);
        if (d < near) {
          near = d;
          const s = e.at[i - 1] + t * (e.at[i] - e.at[i - 1]);
          hit = [e.id, onLine(e, Math.min(e.len * 0.72, Math.max(e.len * 0.28, s))).p];
        }
      }
    }
    if (!hit) return;
    if (!closed.has(hit[0])) {
      if (!close(...hit)) say('That’s the only way through, so it stays open.');
      return;
    }
    closed.delete(hit[0]);
    if (trip.on) replan();
    else plan(true);
  }
  $('trouble').addEventListener('click', () => {
    if (trip.on && trip.s >= path.len) return;
    const from = trip.on ? nextStop() : 0;
    const ahead = route.edges
      .slice(from)
      .map(id => city.edges[id])
      .filter(e => !closed.has(e.id) && e.len > (city.real ? 25 : 0));
    /* driving: the next street but one, or the nearest that has a way round. Parked: start from the middle */
    const order = trip.on
      ? [...ahead.slice(1), ...ahead.slice(0, 1)]
      : [...ahead.slice(ahead.length >> 1), ...ahead.slice(0, ahead.length >> 1)];
    for (const e of order) if (close(e.id, onLine(e, e.len / 2).p)) return;
    say(
      ahead.length
        ? 'There’s no other way from here, so the road stays open.'
        : 'You’re nearly there. No road left to block.',
    );
  });
  $('reopen').addEventListener('click', () => {
    closed.clear();
    if (trip.on) replan();
    else plan(true);
  });

  /* ---------- driving ---------- */

  function halt() {
    trip.on = false;
    $('drive').textContent = 'Drive it';
  }
  $('drive').addEventListener('click', () => {
    if (busy) return;
    if (trip.on) {
      halt();
      trip.tidy = true; // once the view has pulled back
      say('Stopped.');
      return;
    }
    plan(false);
    Object.assign(trip, { on: true, s: 0, done: 0, street: '' });
    goneFor = 0;
    eye.on = false;
    trip.tidy = false;
    trip.away = true;
    $('drive').textContent = 'Stop';
    say('Driving. Try blocking the road ahead.');
  });

  /* ---------- turning and zooming the map ---------- */

  const zoom = k => {
    look.zoom = Math.min(4.2, Math.max(0.8, look.zoom * k));
  };
  $('closer').addEventListener('click', () => zoom(1.45));
  $('further').addEventListener('click', () => zoom(1 / 1.45));
  $('spin').addEventListener('click', () => {
    look.turn += Math.PI / 4;
  });
  let held = null;
  area.addEventListener('pointerdown', e => {
    held =
      e.button || e.target.closest('.panel, .flag, .places, .look') ? null : { x: e.clientX, y: e.clientY, far: 0 };
  });
  addEventListener('pointermove', e => {
    if (!held) return;
    const dx = e.clientX - held.x;
    const dy = e.clientY - held.y;
    held.far += Math.abs(dx) + Math.abs(dy);
    if (held.far > 8 && !trip.on) {
      look.turn -= dx * 0.0052;
      if (e.pointerType === 'mouse') look.tilt = Math.min(0.32, Math.max(-0.55, look.tilt + dy * 0.004));
    }
    held.x = e.clientX;
    held.y = e.clientY;
  });
  addEventListener('pointerup', e => {
    if (held && held.far <= 8) tap(e.clientX, e.clientY);
    held = null;
  });
  addEventListener('pointercancel', () => {
    held = null;
  });

  /* ---------- choosing a place ---------- */

  const towns = { made: filmWorld, home: null, other: null };
  const chips = { home: $('place-home'), other: $('place-other'), made: $('place-made') };
  const search = $('search');
  let where = 'made';
  let chosen = false; // until the visitor picks a map, show the built-in real one
  let fadeIn = 1;
  let fadeOut = 0;
  let faded = false;
  let lastAsk = 0;

  /* maps already fetched are kept in this browser, so the servers aren't asked twice */
  const SHELF = 'not-vilya-defense:maps';
  const shelf = {
    read() {
      try {
        return JSON.parse(localStorage.getItem(SHELF)) || [];
      } catch (err) {
        return [];
      }
    },
    find(place) {
      return shelf.read().find(m => Math.abs(m.lat - place.lat) < 0.0006 && Math.abs(m.lon - place.lon) < 0.0009);
    },
    keep(map) {
      for (let many = 4; many > 0; many--) {
        try {
          localStorage.setItem(
            SHELF,
            JSON.stringify([map, ...shelf.read().filter(m => m.name !== map.name)].slice(0, many)),
          );
          return;
        } catch (err) {
          /* full: keep fewer */
        }
      }
    },
  };

  /* put a town on the table */
  function enter(name, w) {
    where = name;
    halt();
    trip.dive = 0;
    if (world !== w && world !== filmWorld) world.hot([], 0);
    world = w;
    city = w.city;
    closed.clear();
    area.classList.toggle('real', !!city.real);
    area.querySelectorAll('[data-for]').forEach(el => {
      el.hidden = (el.dataset.for === 'real') !== !!city.real;
    });
    for (const k in chips) chips[k].setAttribute('aria-pressed', String(k === name));
    if (awake) engine.use(w);
    Object.assign(look, { turn: 0, tilt: 0, zoom: 1, t: 0, l: 0, z: 1 });
    ends = city.real
      ? (city.ends && city.ends.map(p => nearest(p).id)) || pickEnds(city)
      : [FILM.start, FILM.finish].map(i => nearest(city.nodes[i].p).id);
    names.set(city.names || []);
    route = null;
    plan(true);
    const near = city.real ? city.reach * 0.56 : 300;
    stage = [...route.pts, ...plain.pts, [-near, 0], [near, 0], [0, -near], [0, near]];
    fadeIn = 0;
    reveal = view.still || !city.real ? 1 : 0;
  }
  /* fade out, build, fade in */
  async function swap(name, make, note) {
    if (busy) return;
    busy = true;
    chosen = true;
    halt();
    if (note) say(note);
    try {
      const w = await make();
      if (awake) await pause(230);
      const old = towns[name];
      if (old && old !== w && old !== filmWorld) setTimeout(() => old.remove(), 60);
      towns[name] = w;
      enter(name, w);
    } catch (err) {
      const text =
        err.plain ||
        (err.status || err.name === 'AbortError'
          ? 'The map server isn’t answering. Volunteers run it and it gets busy, so try again in a minute.'
          : 'This page can’t reach the map server from here. The built-in map still works.');
      say(text);
      if (!err.plain) console.warn(err);
    }
    busy = false;
  }
  const home = () => towns.home || build.map(HOME_MAP);
  chips.home.addEventListener('click', () => {
    search.hidden = true;
    if (where !== 'home') swap('home', async () => home());
  });
  chips.made.addEventListener('click', () => {
    search.hidden = true;
    if (where !== 'made') swap('made', async () => towns.made);
  });
  chips.other.addEventListener('click', () => {
    search.hidden = !search.hidden;
    if (!search.hidden) $('where').focus({ preventScroll: true });
  });
  $('new-city').addEventListener('click', () =>
    swap('made', async () => build.city((1 + Math.random() * 99998) | 0), 'Building a new city…'),
  );

  search.addEventListener('submit', e => {
    e.preventDefault();
    const words = $('where').value.trim();
    if (!words || busy) return;
    $('where').blur();
    swap(
      'other',
      async () => {
        await pause(Math.max(0, lastAsk + 4000 - Date.now())); // never more than one question every four seconds
        lastAsk = Date.now();
        const oops = text => Object.assign(new Error(text), { plain: text });
        const place = await findPlace(words);
        if (!place) throw oops('Couldn’t find that place. Try the name of a town or a street.');
        let map = shelf.find(place);
        if (!map) {
          say('Fetching the streets of ' + place.name + '…');
          map = await fetchMap(place, turn =>
            say(turn === 1 ? 'The map server is busy. Asking again…' : 'Still busy. Waiting for a free moment…'),
          );
          if (map.streets.length > 30) shelf.keep(map);
        }
        const w = build.map(Object.assign({}, map, { name: place.name }));
        if (w.city.nodes.filter(n => n.linked).length < 12) {
          w.remove();
          throw oops('There aren’t enough drivable streets there to plan a route.');
        }
        chips.other.textContent = place.name;
        search.hidden = true;
        return w;
      },
      'Looking for ' + words + '…',
    );
  });
  if (!CONFIG.anywhere) chips.other.hidden = true;

  /* ---------- street names ---------- */

  const names = (() => {
    const box = $('names');
    let list = [];
    let next = 0;
    return {
      set(all) {
        list = all.map(n => {
          const el = document.createElement('span');
          el.textContent = n.name;
          return Object.assign({ el, on: false }, n);
        });
        box.replaceChildren(...list.map(n => n.el));
        next = 0;
      },
      place(alpha, top) {
        if (!list.length) return;
        box.style.opacity = alpha.toFixed(2);
        if (alpha < 0.02) return;
        const now = performance.now();
        const choose = now > next;
        const taken = [];
        if (choose) {
          next = now + 300;
          const pad = (r, m) => [r.left - m, r.top - m, r.right + m, r.bottom + m];
          area
            .querySelectorAll('.panel, .places, .look, .flag')
            .forEach(el => taken.push(pad(el.getBoundingClientRect(), 4)));
        }
        for (const n of list) {
          engine.project(n.p[0], 0.5, n.p[1], spot);
          const { x, y, on } = spot;
          engine.project(n.p[0] + n.d[0] * 12, 0.5, n.p[1] + n.d[1] * 12, spot);
          let turn = Math.atan2(spot.y - y, spot.x - x);
          if (Math.abs(turn) > Math.PI / 2) turn += Math.PI;
          n.el.style.transform = `translate(${x.toFixed(1)}px,${(y - top).toFixed(1)}px) rotate(${turn.toFixed(3)}rad) translate(-50%,-50%)`;
          if (!choose) continue;
          const w = (n.wide = n.wide || n.el.offsetWidth) / 2 + 5;
          const reach = [Math.abs(Math.cos(turn)) * w + 9, Math.abs(Math.sin(turn)) * w + 9];
          const b = [x - reach[0], y - reach[1], x + reach[0], y + reach[1]];
          const fits =
            on &&
            b[0] > 0 &&
            b[2] < innerWidth &&
            b[1] > 60 &&
            b[3] < innerHeight &&
            !taken.some(t => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]);
          if (fits) taken.push(b);
          if (fits !== n.on) n.el.classList.toggle('show', (n.on = fits));
        }
      },
    };
  })();

  /* where to stand to see it all: worked out once per place and screen, so the map stays put while you drag */
  let stage = [];
  const frames = new Map();
  function framing(az, P) {
    const key = [where, city.seed, city.name, view.aspect.toFixed(3), view.height].join();
    if (!frames.has(key)) {
      const top = Math.min(0.34, Math.max(P ? 0.2 : 0.12, 112 / view.height));
      frames.clear();
      frames.set(key, compose(stage, az, 1.0, 30, P ? [0.07, top, 0.85, 0.55] : [0.37, top, 0.93, 0.9], view.aspect));
    }
    return frames.get(key);
  }

  /* move o[key] towards a target the way something heavy would: no sudden starts, no overshoot */
  function spring(o, key, speed, target, dt, time) {
    const w = 2 / time;
    const x = w * dt;
    const drag = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const gap = o[key] - target;
    const push = (o[speed] + w * gap) * dt;
    o[speed] = (o[speed] - w * push) * drag;
    o[key] = target + (gap + push) * drag;
  }

  /* the lit route can only have a few corners, so smooth away the small ones */
  function few(pts, most) {
    let out = pts;
    for (let slack = 1; out.length > most; slack *= 1.5) {
      const cut = (a, b) => {
        let far = 0;
        let at = 0;
        const u = Vec.norm(Vec.sub(pts[b], pts[a]));
        for (let i = a + 1; i < b; i++) {
          const d = Math.abs(Vec.cross(u, Vec.sub(pts[i], pts[a])));
          if (d > far) [far, at] = [d, i];
        }
        return far > slack ? cut(a, at).concat(cut(at, b)) : [pts[a]];
      };
      out = cut(0, pts.length - 1).concat([pts[pts.length - 1]]);
    }
    return out;
  }

  plan(false);
  stage = [...route.pts, ...plain.pts];
  return {
    get world() {
      return world;
    },
    get driving() {
      return trip.on;
    },
    /* build the real map quietly, before anybody gets this far */
    prepare() {
      if (towns.home || busy) return;
      towns.home = home();
      if (!chosen) enter('home', towns.home);
    },
    sleep() {
      if (!awake) return;
      awake = false;
      halt();
      trip.dive = 0;
      [line, usual, gone, fading, shared, car].forEach(l => l.show(0));
      ring.begin();
      ring.end();
      mark.clear();
      flags.forEach(f => f.classList.remove('live'));
      filmWorld.hot([], 0);
      filmWorld.untag();
      filmWorld.flush();
    },
    wake() {
      if (awake) return;
      awake = true;
      faded = false;
      trip.dive = 0;
      if (!towns.home && !chosen) this.prepare();
      else show();
      if (city.real && !view.still) reveal = 0;
    },

    /* draw on top of the shot the film has prepared */
    frame(S, T, time, dt, top) {
      const a = ease(span(T, 13.97, 14.05)) * (1 - ease(span(T, 14.62, 14.86)));
      const still = view.still;
      const P = view.portrait;
      if (T > 14.7 && trip.on) halt();
      if (T > 14.8 !== faded) {
        faded = !faded; // leave the ending uncluttered
        if (faded) {
          world.untag();
          world.flush();
          world.hot([], 0);
        } else show();
      }
      grown = Math.min(1, grown + dt / change.time);
      goneFor = Math.max(0, goneFor - dt);
      fadeOut = busy ? Math.min(1, fadeOut + dt * 5) : 0;
      fadeIn = Math.min(1, fadeIn + dt * 2.2);
      S.fade *= (1 - 0.72 * fadeOut) * fadeIn;

      /* the visitor's own view of the map */
      const soft = still ? 1 : 1 - Math.exp(-dt * 8);
      look.t += (look.turn - look.t) * soft;
      look.l += (look.tilt - look.l) * soft;
      look.z += (look.zoom - look.z) * soft;
      if (city.real || look.t || look.l || look.z !== 1) {
        const north = city.real ? -0.14 : -1.27 + view.swing(); // real maps have north at the top
        const mine = framing(north, P);
        const mid = path.raw(path.len / 2);
        const pull = clamp01((look.z - 1) / 1.6);
        const c = S.cam;
        const el = Math.min(1.45, Math.max(0.34, 1.0 + look.l));
        const cam = [
          mix(mine[0], mid[0], pull),
          mix(mine[1], mid[1], pull),
          0,
          north + look.t,
          el,
          mine[2] / look.z,
          30,
          P ? 0 : 0.17 * pull,
          P ? 0.2 * pull : 0,
        ];
        S.cam = blendCamera(cam, c, ease(span(T, 14.5, 15)));
        placeCamera(S, S.cam);
        S.dof = [S.dist * 0.2 + 24, S.dist * 0.75 + 110, S.dist * 0.42 + 26, 1];
        if (!city.real) S.fog = [S.dist * 0.5 + 120, S.dist * 0.86 + 190];
      }
      if (city.real) {
        S.focus = [0, 0];
        S.fog = [city.reach * 0.9, city.reach * 1.12];
      }
      if (reveal < 1) {
        reveal = Math.min(1, reveal + dt / 1.9);
        const r = mix(-60, 1100, reveal * reveal);
        S.live = 1;
        S.wave = [0, 0, r, 0.9 * Math.sin(Math.PI * clamp01(reveal * 1.2))];
        S.grow = [0, 0, r];
        world.lamps.fade(mix(0.95, 0.42, reveal));
      }

      if (trip.on) {
        if (trip.s < path.len) {
          const bend = city.real ? 60 : path.at.slice(1, -1).reduce((m, q) => Math.min(m, Math.abs(q - trip.s)), 99);
          const pace = city.real
            ? mix(15, 30, clamp01(1.6 * Math.cos(path.drift(trip.s + 6, 6, 6) - path.drift(trip.s + 20, 8, 8)) - 0.6))
            : mix(17, 34, clamp01(bend / 34));
          spring(eye, 'pace', 'push', pace, dt, 0.5);
          trip.s = Math.min(path.len, trip.s + dt * eye.pace * clamp01(trip.dive * 2.2 - 0.5));
          if (trip.s >= path.len)
            say(
              'You’ve arrived. ' +
                (route.cams.length
                  ? plural(route.cams.length, 'camera', 'cameras') + ' saw you.'
                  : city.real
                    ? 'No mapped camera saw you.'
                    : 'No camera saw you.'),
            );
        } else if ((trip.done += dt) > 1.8) halt();
      }
      trip.dive = still ? +trip.on : clamp01(trip.dive + (trip.on ? dt : -dt) / 1.5);
      if (trip.away && !trip.on && trip.dive <= 0) {
        trip.away = false;
        if (trip.tidy) {
          route = null; // stopped half way: plan it again from the start
          plan(true);
        } else if (!still) {
          Object.assign(change, { from: 0, to: path.len, time: 1.2 });
          goneFor = 0;
          grown = 0;
        }
        trip.tidy = false;
      }
      const k = ease(trip.dive);
      const C = path.car(trip.s);

      if (k > 0) {
        /* swoop down to the car and let night fall */
        const c = path.pos(trip.s + 14);
        const aim = path.drift(trip.s, 40, 62);
        if (!eye.on || still)
          Object.assign(eye, {
            on: true,
            az: aim,
            turn: 0,
            x: c[0] - C.x,
            dx: 0,
            z: c[1] - C.z,
            dz: 0,
            pace: 16,
            push: 0,
          });
        /* the route can change in an instant; the camera can't, so it swings round like something with weight */
        spring(eye, 'az', 'turn', eye.az + Math.atan2(Math.sin(aim - eye.az), Math.cos(aim - eye.az)), dt, 1.15);
        spring(eye, 'x', 'dx', c[0] - C.x, dt, 0.6);
        spring(eye, 'z', 'dz', c[1] - C.z, dt, 0.6);
        const to = [C.x + eye.x, C.z + eye.z, 0, eye.az, 0.8, P ? 128 : 104, 34, P ? 0 : 0.22, P ? 0.3 : -0.02];
        placeCamera(S, blendCamera(S.cam, to, k));
        if (!city.real) S.fog = [S.dist * 0.5 + 120, S.dist * 0.86 + 190];
        else {
          S.focus = [mix(0, C.x, k), mix(0, C.z, k)];
          S.fog = [mix(city.reach * 0.9, 260, k), mix(city.reach * 1.12, 420, k)];
        }
        S.dof = [S.dist * 0.2 + 24, S.dist * 0.75 + 110, S.dist * 0.42 + 26, 1];
        S.live = 1;
        S.wave = [C.x, C.z, mix(1250, -60, Math.pow(trip.dive, 0.55)), 0.8 * Math.sin(Math.PI * trip.dive)];
        S.grow = [C.x, C.z, S.wave[2]];
        if (trip.dive >= 1) {
          S.wave = [0, 0, -100, 0];
          S.grow = [0, 0, -1];
        }
        world.lamps.fade(mix(0.42, 0.95, k));
        world.lights.fade(mix(0.7, 1, k));
        S.head = 0.9 * k;
        S.expo = mix(1, 0.74, k);
      }
      const from = trip.on || k > 0 ? trip.s : 0;
      const front = grown < 1 ? mix(change.from, change.to, ease(grown)) : line.len; // how far the new way has been drawn
      const veil = trip.on || k <= 0 ? a : a * k;
      line.show(veil, from, front, 1 - grown);
      shared.show(grown < 1 && line.len - change.to > 1 ? veil : 0, Math.max(from, change.to));
      fading.show(
        goneFor > 0 ? a * (1 - ease(span(grown, 0.04, 0.55))) : 0,
        Math.max(change.oldFrom, 0),
        change.oldTo,
      );
      gone.show(a * ease(span(grown, 0.12, 0.6)) * clamp01(goneFor), change.oldFrom, change.oldTo);
      for (const l of [line, shared, fading]) l.u.uFlow.value = still ? 0 : time * 0.3;
      usual.show(0.55 * a * (1 - k));
      /* its light on the street: dimmer while the way is changing */
      eye.glow += ((grown < 1 ? 0.45 : 1) - eye.glow) * (1 - Math.exp(-dt * 4));
      const glow = veil * mix(0.62, 0.74, k) * eye.glow;
      const upto = k > 0 ? Math.min(front, from + 240) : front;
      const bit = [
        path.raw(from),
        ...path.pts.filter((p, i) => path.at[i] > from && path.at[i] < upto),
        path.raw(upto),
      ];
      engine.neon(few(bit, 14), 0, 1e9, glow);
      car.show(k * a);
      car.box.position.set(C.x, 0, C.z);
      car.box.rotation.y = Math.atan2(-C.dz, C.dx);
      car.box.scale.setScalar(1.35);
      S.car = [C.x + C.dx * 1.6, C.z + C.dz * 1.6, C.dx, C.dz];

      ring.begin();
      mark.clear();
      let n = 0;
      const beat = still ? 0.4 : (time * 0.5) % 1;
      ends.forEach(i => {
        const p = city.nodes[i].p;
        ring.ring(p[0], p[1], 7, INK.white, a, 2, 0.05, 0.8);
      });
      if (k > 0.01) {
        ring.ring(C.x, C.z, 7, INK.white, k * a, 2, 0.05, 0.34, 0.3);
        mark.put(n++, C.x + C.dx * 10.5, 3, C.z + C.dz * 10.5, 1.9, INK.white, k * a, 0);
        for (let j = 0; j < 3; j++) {
          const f = ((still ? 0.2 : time * 0.42) + j / 3) % 1;
          if (trip.s + 12 + f * 80 > front) continue; // not drawn yet
          const q = path.raw(trip.s + 12 + f * 80);
          ring.ring(q[0], q[1], 3.4, INK.route, k * a * Math.sin(Math.PI * f) * 0.9, 1.8, 0, 0.5, 0.6);
        }
      }
      for (const bar of closed.values()) {
        const p = bar.p;
        bar.age += dt;
        const drop = still ? 1 : ease(bar.age / 0.55);
        ring.ring(p[0], p[1], 6 + 34 * drop, INK.alarm, a * (1 - drop), 2.4, 0, 1.2); // a ripple where it lands
        ring.ring(p[0], p[1], 5 + 15 * beat, INK.alarm, a * drop * (1 - beat), 2, 0, 0.8);
        ring.ring(p[0], p[1], 6 * drop, INK.alarm, a * drop, 2, 0.5, 0.8);
        if (n < 15) mark.put(n++, p[0], 12 + 26 * (1 - drop), p[1], 4, INK.alarm, a * drop, 0);
      }
      ring.end();
      mark.flush();
      S.after = () => {
        flags.forEach((el, i) => {
          const p = city.nodes[ends[i]].p;
          engine.project(p[0], 1, p[1], spot);
          const on = a > 0.6 && k < 0.05 && spot.on && !busy;
          el.classList.toggle('live', on);
          if (on) el.style.transform = 'translate(' + spot.x.toFixed(1) + 'px,' + (spot.y - top).toFixed(1) + 'px)';
        });
        names.place(a * (1 - clamp01(k * 3)) * (busy ? 0.2 : 1) * reveal, top);
        /* the name of the street you're on */
        const tag = $('street');
        const e = route.edges[Math.max(0, route.stops.findIndex(q => q > trip.s) - 1)];
        const street = trip.on && k > 0.6 && city.real && e != null ? city.edges[e].name : '';
        if (street !== trip.street) {
          trip.street = street;
          if (street) tag.textContent = street;
          tag.classList.toggle('show', !!street);
        }
        if (street) {
          engine.project(C.x, 0, C.z, spot);
          tag.style.transform = `translate(${spot.x.toFixed(1)}px,${(spot.y - top).toFixed(1)}px) translate(-50%, ${P ? 74 : 88}px)`;
        }
      };
    },
  };
}
