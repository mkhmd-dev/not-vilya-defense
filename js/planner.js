/* =====================================================================
   planner.js: the part where the visitor takes over.

   Drag the two ends, choose what to avoid, close streets, drive. Every
   change runs findRoute() from plan.js again and redraws the answer.
   ===================================================================== */
function createPlanner(engine, film, filmWorld, view, raise) {
  const $ = id => document.getElementById(id),
    { INK } = engine;
  const line = engine.lines({ colour: INK.route, w: [4.2, 2.8, 9.5, 14], glow: 0.42, order: 22 });
  const short = engine.lines({ colour: [0.92, 0.91, 0.96], w: [0.8, 1.2, 2.2, 5], glow: 0.16, order: 18 });
  const gone = engine.lines({
    colour: [0.92, 0.91, 0.96],
    w: [1.1, 1.6, 3.4, 5],
    glow: 0.16,
    order: 19,
    dash: [11, 0.56, 0],
  });
  const car = engine.lines({ colour: INK.white, w: [0.11, 1.3, 3.2, 8], glow: 0.5, order: 29 }).set(CAR_LINES);
  const ring = engine.rings(26, {}),
    mark = engine.marks(16, { lim: [3, 26], order: 33 });
  const flags = [$('pin-a'), $('pin-b')],
    boxes = { cams: $('avoid-cams'), hot: $('avoid-hot'), sites: $('avoid-sites') };

  let world = filmWorld,
    city = world.city,
    ends = [FILM.start, FILM.finish];
  let route = null,
    best = null,
    path = null,
    whole = null; // what we drive, the plain shortest way, the line, the streets in order
  let grown = 0,
    goneFor = 0,
    awake = false,
    busy = false;
  const closed = new Map(); // street id -> where to draw the barrier
  const trip = { on: false, s: 0, dive: 0, done: 0 };
  const spot = { x: 0, y: 0, on: false };

  const clock = s => Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0');
  const say = t => {
    $('status').textContent = t;
  };
  const usable = n => n.nb.length > 2 && Math.hypot(n.p[0], n.p[1]) < 400;
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

  function options(extra) {
    return Object.assign(
      {
        cams: boxes.cams.checked,
        hot: boxes.hot.checked,
        sites: boxes.sites.checked,
        incident: new Set(closed.keys()),
      },
      extra,
    );
  }

  /* ---- work out the route again ---- */
  function plan(redraw) {
    best = findRoute(city, ends[0], ends[1], { turn: 26 });
    route = findRoute(city, ends[0], ends[1], options());
    whole = route.path;
    path = createPath(route.pts);
    line.path(route.pts, 1.6);
    short.path(best.pts, 1.5);
    grown = redraw && !view.still ? 0 : 1;
    show();
  }
  /* on the move: keep the street we're on, search again from its far end */
  function replan() {
    const k = Math.max(
        1,
        path.at.findIndex(a => a > trip.s + 14),
      ),
      done = whole.slice(0, k + 1);
    if (k >= whole.length - 1) return false;
    const next = findRoute(city, whole[k], ends[1], options({ cameFrom: whole[k - 1] }));
    if (next.path.join() === whole.slice(k).join()) {
      show();
      return false;
    }
    gone.path(path.pts.slice(k), 1.5);
    goneFor = 5;
    whole = done.concat(next.path.slice(1));
    route = measure(city, whole);
    path = createPath(route.pts);
    line.path(route.pts, 1.6);
    show();
    return true;
  }

  /* ---- numbers and colours ---- */
  function show() {
    const cell = (id, v, clear) => {
      const el = $(id);
      el.textContent = v;
      el.classList.toggle('clear', !!clear);
    };
    for (const k of ['cams', 'hot', 'sites']) {
      cell('r-' + k, route[k].length, route[k].length === 0);
      cell('d-' + k, best[k].length);
    }
    cell('r-time', clock(route.secs));
    cell('d-time', clock(best.secs));
    world.untag();
    route.hot.forEach(b => world.tag(b, 0.95, 0, 0));
    city.sites.forEach(b => world.tag(b, 0, 0, route.sites.includes(b) ? 1 : 0.42));
    world.flush();
    world.hot(route.cams, 1);
    $('reopen').hidden = closed.size === 0;
    const left = [
      boxes.cams.checked && route.cams.length && plural(route.cams.length, 'camera', 'cameras'),
      boxes.hot.checked && route.hot.length && plural(route.hot.length, 'rooftop', 'rooftops'),
      boxes.sites.checked &&
        route.sites.length &&
        plural(route.sites.length, 'sanctioned address', 'sanctioned addresses'),
    ].filter(Boolean);
    if (!trip.on)
      say(
        left.length
          ? 'There’s no clean way through. This is the least exposed: ' + left.join(', ') + '.'
          : boxes.cams.checked || boxes.hot.checked || boxes.sites.checked
            ? 'Clear. ' +
              (route.secs > best.secs + 1
                ? 'It costs you ' + Math.round(route.secs - best.secs) + ' seconds.'
                : 'And it’s no slower.')
            : 'Nothing to avoid, so this is simply the shortest way.',
      );
  }

  /* ---- moving the two ends ---- */
  const nearest = p => city.nodes.filter(usable).reduce((a, n) => (Vec.dist(n.p, p) < Vec.dist(a.p, p) ? n : a));
  function moveEnd(i, id) {
    if (id === ends[i] || id === ends[1 - i] || trip.on) return;
    ends[i] = id;
    plan(false);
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
      const n = city.nodes[ends[i]],
        a = engine.project(n.p[0], 0, n.p[1], {});
      const go = n.nb
        .map(([m]) => city.nodes[m])
        .filter(usable)
        .map(m => {
          const b = engine.project(m.p[0], 0, m.p[1], {}),
            d = Vec.norm([b.x - a.x, b.y - a.y]);
          return [Vec.dot(d, want), m.id];
        })
        .sort((x, y) => y[0] - x[0])[0];
      if (go && go[0] > 0.3) moveEnd(i, go[1]);
    });
  });
  Object.values(boxes).forEach(b =>
    b.addEventListener('change', () => {
      if (trip.on) replan();
      else plan(true);
    }),
  );

  /* ---- closing streets ---- */
  function close(id, at) {
    closed.set(id, at);
    if (trip.on) {
      if (replan()) say('Road closed ahead. You’re already on another one.');
    } else plan(true);
  }
  function tap(x, y) {
    if (!awake || busy) return;
    const g = engine.ground(x, y);
    if (!g) return;
    let hit = null,
      near = 17;
    for (const e of city.edges)
      if (e.s0 != null) {
        const a = city.nodes[e.a].p,
          b = city.nodes[e.b].p,
          q = Vec.sub(b, a),
          t = clamp01(Vec.dot(Vec.sub(g, a), q) / Vec.dot(q, q)),
          p = Vec.lerp(a, b, Math.min(0.72, Math.max(0.28, t))),
          d = Vec.dist(Vec.lerp(a, b, t), g);
        if (d < near) {
          near = d;
          hit = [e.id, p];
        }
      }
    if (!hit) return;
    if (closed.has(hit[0])) {
      closed.delete(hit[0]);
      if (trip.on) replan();
      else plan(true);
    } else close(...hit);
  }
  $('trouble').addEventListener('click', () => {
    const k = trip.on
      ? Math.max(
          1,
          path.at.findIndex(a => a > trip.s + 14),
        )
      : Math.floor((whole.length - 1) / 2);
    const open = whole
        .slice(k, -1)
        .map((n, i) => city.between(n, whole[k + i + 1]))
        .filter(e => !closed.has(e.id)),
      e = open[trip.on ? Math.min(1, open.length - 1) : 0];
    if (!e || (trip.on && k >= whole.length - 1)) {
      say('You’re nearly there. No road left to block.');
      return;
    }
    close(e.id, Vec.lerp(city.nodes[e.a].p, city.nodes[e.b].p, 0.5));
  });
  $('reopen').addEventListener('click', () => {
    closed.clear();
    if (trip.on) replan();
    else plan(true);
  });

  /* ---- driving ---- */
  const halt = () => {
    trip.on = false;
    $('drive').textContent = 'Drive it';
  };
  $('drive').addEventListener('click', () => {
    if (trip.on) {
      halt();
      plan(false);
      return;
    }
    plan(false);
    trip.on = true;
    trip.s = 0;
    trip.done = 0;
    goneFor = 0;
    $('drive').textContent = 'Stop';
    say('Driving. Try blocking the road ahead.');
  });

  /* ---- a new town ---- */
  $('new-city').addEventListener('click', () => {
    if (busy) return;
    busy = true;
    halt();
    say('Building a new city…');
    setTimeout(() => {
      const old = world;
      world = raise((1 + Math.random() * 99998) | 0);
      city = world.city;
      closed.clear();
      ends = [FILM.start, FILM.finish].map(i => nearest(city.nodes[i].p).id);
      engine.use(world);
      if (old !== filmWorld) old.remove();
      plan(true);
      say('New city, number ' + city.seed + '. ' + $('status').textContent);
      busy = false;
      fadeIn = 0;
    }, 320);
  });
  let fadeIn = 1,
    fadeOut = 0,
    faded = false;

  plan(false);
  return {
    get world() {
      return world;
    },
    tap,
    clock,
    get driving() {
      return trip.on;
    },
    sleep() {
      if (!awake) return;
      awake = false;
      halt();
      trip.dive = 0;
      [line, short, gone, car].forEach(l => l.show(0));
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
      show();
    },
    /* draw on top of the shot the film has prepared */
    frame(S, T, time, dt, top) {
      const a = ease(span(T, 13.97, 14.05)) * (1 - ease(span(T, 14.62, 14.86))),
        still = view.still;
      if (T > 14.7 && trip.on) halt();
      if (T > 14.8 !== faded) {
        faded = !faded;
        if (faded) {
          world.untag();
          world.flush();
          world.hot([], 0);
        } else show();
      } // leave the ending uncluttered
      grown = Math.min(1, grown + dt / 0.9);
      goneFor = Math.max(0, goneFor - dt);
      fadeOut = busy ? Math.min(1, fadeOut + dt * 5) : 0;
      fadeIn = Math.min(1, fadeIn + dt * 2.2);
      S.fade *= (1 - fadeOut) * fadeIn;

      if (trip.on) {
        if (trip.s < path.len) {
          const bend = path.at.slice(1, -1).reduce((m, q) => Math.min(m, Math.abs(q - trip.s)), 99);
          trip.s = Math.min(path.len, trip.s + dt * mix(17, 34, clamp01(bend / 34)) * clamp01(trip.dive * 2.2 - 0.5));
          if (trip.s >= path.len)
            say(
              'You’ve arrived. ' +
                (route.cams.length
                  ? plural(route.cams.length, 'camera', 'cameras') + ' saw you.'
                  : 'No camera saw you.'),
            );
        } else if ((trip.done += dt) > 1.8) {
          halt();
        }
      }
      trip.dive = still ? +trip.on : clamp01(trip.dive + (trip.on ? dt : -dt) / 1.5);
      const k = ease(trip.dive),
        C = path.car(trip.s),
        P = view.portrait;

      if (k > 0) {
        // swoop down to the car and let night fall
        const c = path.pos(trip.s + 14),
          to = [c[0], c[1], 0, path.drift(trip.s, 40, 62), 0.8, P ? 128 : 104, 34, P ? 0 : 0.22, P ? 0.3 : -0.02];
        placeCamera(S, blendCamera(S.cam, to, k));
        S.fog = [S.dist * 0.5 + 120, S.dist * 0.86 + 190];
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
      line.show(a, trip.on ? trip.s : 0, line.len * ease(grown), 1 - grown);
      line.u.uFlow.value = still ? 0 : time * 0.3;
      short.show(0.55 * a * (1 - k));
      gone.show(a * clamp01(goneFor));
      engine.neon(path.pts, trip.on ? trip.s : 0, line.len * ease(grown), a * mix(0.62, 0.74, k));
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
          const f = ((still ? 0.2 : time * 0.42) + j / 3) % 1,
            q = path.raw(trip.s + 12 + f * 80);
          ring.ring(q[0], q[1], 3.4, INK.route, k * a * Math.sin(Math.PI * f) * 0.9, 1.8, 0, 0.5, 0.6);
        }
      }
      for (const p of closed.values()) {
        ring.ring(p[0], p[1], 5 + 15 * beat, INK.alarm, a * (1 - beat), 2, 0, 0.8);
        ring.ring(p[0], p[1], 6, INK.alarm, a, 2, 0.5, 0.8);
        if (n < 15) mark.put(n++, p[0], 12, p[1], 4, INK.alarm, a, 0);
      }
      ring.end();
      mark.flush();

      flags.forEach((el, i) => {
        const p = city.nodes[ends[i]].p;
        engine.project(p[0], 1, p[1], spot);
        const on = a > 0.6 && k < 0.05 && spot.on && !busy;
        el.classList.toggle('live', on);
        if (on) el.style.transform = 'translate(' + spot.x.toFixed(1) + 'px,' + (spot.y - top).toFixed(1) + 'px)';
      });
    },
  };
}
