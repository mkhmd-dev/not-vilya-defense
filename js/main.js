/* =====================================================================
   main.js: starts everything, then keeps time.

   Scrolling (or the play button) sets the time T. Each frame asks film.js
   for a picture of that moment, lets planner.js add to it, and draws it.
   ===================================================================== */
(function () {
  console.log(
    '%cNot Vilya Defense%c  https://mkhmd.uk\nThe code: https://github.com/mkhmd-dev/not-vilya-defense',
    'font: 700 18px sans-serif; color: #ea18d4',
    'font: 14px sans-serif',
  );

  const $ = s => document.querySelector(s),
    $$ = s => [...document.querySelectorAll(s)],
    root = document.documentElement,
    body = document.body;
  const beats = $$('.beat'),
    N = beats.length,
    filmEl = $('#film'),
    planEl = $('#planner'),
    codeEl = $('#code'),
    canvas = $('#city');
  root.style.setProperty('--beats', N);
  root.style.setProperty('--step', CONFIG.scrollPerBeat * 100 + 'svh');

  /* ---- captions: wrap each word so it can light up on its own ---- */
  const words = beats.map((b, i) => {
    const h = b.querySelector('h1, h2'),
      out = [];
    if (!i) return out;
    h.setAttribute('aria-label', h.textContent.replace(/\s+/g, ' ').trim());
    const wrap = el =>
      [...el.childNodes].forEach(c => {
        if (c.nodeType !== 3) return wrap(c);
        const f = document.createDocumentFragment();
        c.textContent.split(/(\s+)/).forEach(t => {
          if (!t.trim()) {
            if (t) f.append(' ');
            return;
          }
          const s = document.createElement('span');
          s.className = 'w';
          s.ariaHidden = 'true';
          s.textContent = t;
          out.push(s);
          f.append(s);
        });
        c.replaceWith(f);
      });
    wrap(h);
    return out;
  });

  /* ---- where scrolling has got to ---- */
  const quiet = matchMedia('(prefers-reduced-motion: reduce)');
  const view = {
    portrait: false,
    aspect: 1.6,
    height: 800,
    still: quiet.matches,
    mx: 0,
    my: 0,
    swing: () => (view.portrait ? 0.74 : 0),
  }; // phones turn the map so routes run up the screen
  let marks = [
    [0, 0],
    [1, 1],
  ]; // pairs of [scroll position, T]
  const along = (v, a, b) => {
    for (let i = 1; i < marks.length; i++)
      if (v <= marks[i][a] || i === marks.length - 1) {
        const p = marks[i - 1],
          q = marks[i];
        return p[b] + (q[b] - p[b]) * clamp01((v - p[a]) / (q[a] - p[a] || 1));
      }
  };
  const timeAt = y => along(y, 0, 1),
    scrollFor = t => along(t, 1, 0);
  function measurePage() {
    const pin = filmEl.querySelector('.pin').offsetHeight,
      top = e => e.getBoundingClientRect().top + scrollY,
      end = top(planEl) - pin;
    marks = [
      [0, 0],
      [end, N],
      [top(planEl), N + 0.2],
      [top(codeEl) - pin, N + 0.5],
      [Math.max(top(codeEl) - pin + 1, root.scrollHeight - innerHeight), N + 1],
    ];
  }

  let engine,
    film,
    planner,
    world,
    T = 0,
    time = 0,
    born = 0,
    last = 0,
    playing = false,
    cut = 0,
    sized = [0, 0],
    slow = 0,
    counted = 0,
    idle = 0,
    odd = false;

  /* ---- build ---- */
  const build = {
    city(seed) {
      const city = furnish(makeCity(seed));
      const mesh = buildMesh(city, [0, 0]);
      if (seed === FILM.seed) stageFilm(city);
      else settle(city);
      return populate(city, mesh);
    },
    map(map) {
      const city = mapCity(map);
      city.ends = map.ends;
      return populate(city, buildRealMesh(city));
    },
  };
  function populate(city, mesh) {
    const w = engine.addWorld(city, mesh);
    w.step(0, 0);
    return w;
  }
  function start() {
    const small = Math.min(innerWidth, innerHeight) < 620;
    engine = createEngine(canvas, { small, samples: small ? 2 : 4, still: view.still });
    world = build.city(FILM.seed);
    engine.use(world);
    resize(true);
    film = createFilm(engine, world, view);
    planner = createPlanner(engine, film, world, view, build);
    drawMap();
    makeLabels();
    measurePage();
    T = view.still ? hold(timeAt(scrollY)) : timeAt(scrollY);
    last = performance.now();
    requestAnimationFrame(tick);
    setTimeout(() => planner.prepare(), 2600); // the real map, once the opening is running smoothly
  }
  function resize(force) {
    const w = canvas.clientWidth || innerWidth,
      h = canvas.clientHeight || innerHeight;
    measurePage();
    if (!force && w === sized[0] && Math.abs(h - sized[1]) < 90) return; // ignore a phone's sliding address bar
    sized = [w, h];
    view.aspect = w / h;
    view.height = h;
    view.portrait = w <= 760 || view.aspect < 1;
    if (engine) engine.resize(w, h, CONFIG.quality === 'auto' ? undefined : +CONFIG.quality);
  }

  /* ---- top-left read-out: what is on screen at time T ---- */
  const R = { pill: $('.pill'), count: $('.count'), ticks: $('.ticks') };
  let was = {};
  const put = (k, v, f) => {
    if (was[k] !== v) {
      was[k] = v;
      f(v);
    }
  };
  function readout() {
    const i = Math.floor(T + 0.02),
      p = T - i,
      F = film.facts,
      up = p > 0.1 && p < 0.92;
    let count = null,
      pill = '',
      ticks = null,
      low = false;
    if (i === 1) count = [Math.round(F.cams * ease(span(p, 0.02, 0.42))), 'Street cameras in this city'];
    if (i === 2) count = [p > 0.42 ? 3 : p > 0.32 ? 2 : p > 0.2 ? 1 : 0, 'Ways across'];
    if (i === 3)
      count =
        p < 0.42
          ? [F.direct.cams.length, 'Cameras on the obvious route', 1]
          : [F.one.cams.length, 'Cameras on route 1'];
    if (i === 4)
      count =
        p < 0.38
          ? [F.direct.hot.length, 'Rooftops watching the obvious route', 1]
          : [F.two.hot.length, 'Rooftops watching route 2'];
    if (i === 5)
      count =
        p < 0.38
          ? [F.direct.sites.length, 'Sanctioned address on the obvious route', 1]
          : [F.three.sites.length, 'Sanctioned addresses on route 3'];
    if (i === 6) {
      ticks = [
        ['No cameras', p > 0.26],
        ['No rooftops', false],
        ['No sanctioned addresses', false],
      ];
      if (p > 0.5) {
        pill = 'Whole route ready';
        low = true;
      }
    }
    if (i === 7)
      ticks = [
        ['Every turn', p > 0.16],
        ['Every crossing', p > 0.32],
        ['Every minute', p > 0.47],
      ];
    if (i === 8 || i === 9) pill = 'Live: checking the road ahead';
    if (i === 10) pill = p < 0.12 ? 'Live: checking the road ahead' : 'Route changed';
    if (i === 11) count = [F.fresh.cams.length, 'Cameras on the new route'];
    put('c', count && up ? count.join('|') : '', v => {
      R.count.classList.toggle('show', !!v);
      if (v) {
        R.count.children[0].textContent = count[0];
        R.count.children[1].textContent = count[1];
        R.count.classList.toggle('bad', !!count[2]);
      }
    });
    put('p', pill && (up || i === 9 || i === 10) ? pill + low : '', v => {
      R.pill.classList.toggle('show', !!v);
      if (v) {
        R.pill.children[1].textContent = pill;
        R.pill.style.top = low ? '172px' : '';
      }
    });
    put('t', ticks && up ? JSON.stringify(ticks) : '', v => {
      R.ticks.classList.toggle('show', !!v);
      if (v)
        R.ticks.replaceChildren(
          ...ticks.map(([t, on]) =>
            Object.assign(document.createElement('li'), { textContent: t, className: on ? 'on' : '' }),
          ),
        );
    });
  }
  function captions() {
    beats.forEach((b, i) => {
      const p = T - i,
        a = i === 0 ? 1 - span(p, 0.5, 0.66) : span(p, -0.06, 0.05) * (1 - span(p, 0.86, 0.94));
      put('b' + i, a.toFixed(2), v => {
        b.style.opacity = v;
        b.classList.toggle('on', a > 0.5);
        if (!i) b.style.visibility = a > 0 ? '' : 'hidden';
      }); // only the first beat has buttons to hide; the rest stay readable for screen readers
      if (a > 0) {
        const n = words[i].length;
        words[i].forEach((w, k) =>
          put(
            'w' + i + '_' + k,
            (0.34 + 0.66 * span(p, 0.04 + (0.44 * k) / n, 0.12 + (0.44 * k) / n)).toFixed(2),
            v => {
              w.style.opacity = v;
            },
          ),
        );
      }
    });
  }

  /* ---- labels that follow places in the city ---- */
  const labels = {},
    spot = { x: 0, y: 0, on: false };
  function makeLabels() {
    const box = $('#labels'),
      make = (id, cls, html) => {
        const e = document.createElement('div');
        e.className = 'at ' + cls;
        e.innerHTML = html;
        e.style.opacity = 0;
        box.append(e);
        labels[id] = e;
      };
    make('eye', 'note', '<i></i><span><b>Street camera</b><u>has you in view</u></span>');
    make('listed', 'note alarm', '<i></i><span><b>On a sanctions list</b><u>Owner <s></s></u></span>');
    make('trouble', 'note alarm', '<i></i><span><b>Reported ahead</b><u>under a minute ago</u></span>');
    make('roof', 'note alarm', '<i></i><span><b>Rooftop flagged</b><u>sees the whole street</u></span>');
    [1, 2, 3].forEach(n => make('n' + n, 'badge', n));
    film.minutes.forEach((m, k) => make('m' + k, 'stamp', '<span>' + m.text + '</span>'));
  }
  function place(S) {
    for (const id in labels) {
      const e = labels[id],
        q = S.labels[id],
        a = q ? q[3] : 0;
      put('l' + id, a.toFixed(2), v => {
        e.style.opacity = v;
      });
      if (a < 0.01) continue;
      engine.project(q[0], q[1], q[2], spot);
      const x = spot.x,
        y = spot.y;
      e.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)';
      if (!e.classList.contains('note')) continue;
      /* a note sits up and to one side of its place, never off the screen, with a line back to it */
      const [tip, box] = e.children,
        w = e.wide || (e.wide = box.offsetWidth),
        W = sized[0],
        right = x + 34 + w < W - 10 || x < W * 0.5;
      const left = Math.min(W - w - 10, Math.max(10, right ? x + 34 : x - 34 - w)),
        ex = Math.min(left + w, Math.max(left, x + (right ? 34 : -34))) - x;
      box.style.transform = 'translate(' + (left - x).toFixed(1) + 'px,-26px) translateY(-100%)';
      tip.style.width = Math.hypot(ex, 26).toFixed(1) + 'px';
      tip.style.transform = 'rotate(' + Math.atan2(-26, ex).toFixed(4) + 'rad)';
    }
  }

  /* ---- the little route in the corner ---- */
  let mapPath, mapAt;
  function drawMap() {
    const az = -1.05,
      pts = [...film.facts.one.pts.slice(0, film.facts.one.path.indexOf(FILM.breakAt)), ...film.facts.fresh.pts].map(
        p => [p[0] * Math.cos(az) + p[1] * Math.sin(az), -(p[0] * Math.sin(az) - p[1] * Math.cos(az))],
      );
    const xs = pts.map(p => p[0]),
      ys = pts.map(p => p[1]),
      k = 92 / Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)),
      cx = (Math.max(...xs) + Math.min(...xs)) / 2,
      cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    mapPath = createPath(
      pts.map(p => [50 + (p[0] - cx) * k, 50 + (p[1] - cy) * k]),
      1,
    );
    mapAt = $('.map circle');
    $$('.map polyline').forEach(l => {
      l.setAttribute('points', mapPath.pts.map(p => p.map(v => v.toFixed(1)).join()).join(' '));
      l.setAttribute('pathLength', 1);
    });
  }
  function moveMap() {
    const f = clamp01(T / N),
      p = mapPath.raw(f * mapPath.len);
    put('m', f.toFixed(4), v => {
      mapAt.setAttribute('cx', p[0].toFixed(1));
      mapAt.setAttribute('cy', p[1].toFixed(1));
      $('.map .done').style.strokeDasharray = v + ' 2';
    });
  }

  /* ---- play ---- */
  const secs = beats.map(b => +b.dataset.secs || 4);
  function play(on) {
    playing = on;
    body.classList.toggle('playing', on);
    $('.player button').setAttribute('aria-label', on ? 'Pause the film' : 'Play the film');
    if (on && T > N - 0.1) {
      T = 0;
      scrollTo(0, 0);
    }
  }
  $$('[data-play]').forEach(b => b.addEventListener('click', () => play(!playing)));
  for (const t of ['wheel', 'touchmove']) addEventListener(t, () => playing && play(false), { passive: true });
  addEventListener('keydown', e => {
    if (playing && ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', 'Escape'].includes(e.key))
      play(false);
  });

  /* ---- with reduced motion each beat is a still picture, taken when its story is told ---- */
  const HOLD = [0.2, 0.5, 0.5, 0.55, 0.5, 0.45, 0.5, 0.52, 0.4, 0.45, 0.5, 0.5, 0.4, 0.45];
  const hold = t => (t >= N ? t : Math.floor(t) + HOLD[Math.floor(t)]);

  /* ---- every frame ---- */
  function tick(now) {
    requestAnimationFrame(tick);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    time += dt;
    idle += dt;
    if (!born) born = time;
    if (idle > 14 && !playing && !planner.driving && (odd = !odd)) return; // nobody is touching it: draw half as often
    if (CONFIG.quality === 'auto' && counted < 400) {
      slow += dt;
      if (++counted % 40 === 0) {
        if (slow / 40 > 0.03 && engine.scale > 0.5) engine.resize(sized[0], sized[1], engine.scale * 0.84);
        slow = 0;
      }
    }

    const want = timeAt(scrollY);
    if (playing) {
      T += (dt * CONFIG.filmSpeed) / (T < N ? secs[Math.floor(T)] : 7);
      if (T >= N + 0.2) {
        T = N + 0.2;
        play(false);
      }
      scrollTo(0, scrollFor(T));
      idle = 0;
    } else if (view.still) {
      const h = hold(want);
      if (h !== T && !cut) {
        if (Math.abs(h - T) < 0.3 && T > N) T = h;
        else cut = 0.001;
      }
    } else if (Math.abs(want - T) > 1.7 && !cut)
      cut = 0.001; // a long jump: cut, don't fly
    else if (!cut) T += (want - T) * (1 - Math.exp(-dt * 7.5));
    if (cut) {
      const before = cut;
      cut += dt;
      if (before < 0.16 && cut >= 0.16) T = view.still ? hold(want) : want;
      if (cut > 0.5) cut = 0;
    }

    const away = T > N - 0.14,
      w = away ? planner.world : world;
    if (engine.world !== w) engine.use(w);
    if (away) planner.wake();
    else planner.sleep();
    if (!view.still || engine.world.fresh !== T) {
      engine.world.step(view.still ? 0 : dt, view.still ? 4 : time);
      engine.world.fresh = T;
    }
    const S = film.frame(T, view.still ? 4 : time, view.still ? 9 : time - born);
    if (planner.world !== world) S.fade *= clamp01(Math.abs(T - (N - 0.14)) / 0.07);
    if (cut) S.fade *= cut < 0.16 ? 1 - cut / 0.16 : clamp01((cut - 0.16) / 0.3);
    if (away) planner.frame(S, T, view.still ? 4 : time, dt, Math.max(0, marks[2][0] - scrollY));
    engine.render(S, view.still ? 4 : time);
    if (S.after) S.after();
    captions();
    readout();
    place(S);
    moveMap();
    put('past', T > N + 0.03, v => body.classList.toggle('past', v));
    put('top', T < 0.5, v => body.classList.toggle('at-top', v));
    put('ready', true, () => body.classList.add('ready'));
  }

  /* ---- listeners ---- */
  addEventListener(
    'scroll',
    () => {
      idle = 0;
    },
    { passive: true },
  );
  addEventListener('resize', () => resize());
  if (window.ResizeObserver) new ResizeObserver(() => resize()).observe(body);
  addEventListener(
    'pointermove',
    e => {
      idle = 0;
      if (e.pointerType === 'mouse') {
        view.mx = (e.clientX / innerWidth) * 2 - 1;
        view.my = (e.clientY / innerHeight) * 2 - 1;
      }
    },
    { passive: true },
  );
  /* let the first words appear, then build the city behind them */
  requestAnimationFrame(() =>
    setTimeout(() => {
      try {
        start();
      } catch (err) {
        console.warn('No 3D here, showing the words only.', err);
        body.classList.add('flat', 'ready');
      }
    }, 30),
  );
})();
