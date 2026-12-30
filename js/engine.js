/* =====================================================================
   engine.js: draws one frame from a plain description of what to show.

   createEngine(canvas, opts) returns an object with:
     addWorld(city, mesh)   everything that belongs to one town
     lines / marks / rings  neon routes, markers, circles on the ground
     render(shot, time)     draw; `shot` is made in film.js or planner.js
     project / ground       from the map to the screen, and back
   ===================================================================== */

/* Colours come from style.css, so there is one place to change them. */
function cssColour(name, fallback) {
  const v = (getComputedStyle(document.documentElement).getPropertyValue(name) || '').trim() || fallback;
  const h = /^#([0-9a-f]{6})$/i.exec(v) ? v : fallback;
  return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
}

function createEngine(canvas, opts) {
  const small = opts.small;
  const INK = {
    route: cssColour('--route', '#ea18d4'),
    alarm: cssColour('--alarm', '#f0404f'),
    white: [1, 1, 1],
    eye: [0.894, 0.886, 0.925],
  };
  const gl = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
    stencil: false,
    depth: false,
    premultipliedAlpha: false,
  });
  if (!gl.capabilities.isWebGL2) throw new Error('This page needs WebGL 2.');
  gl.autoClear = false;
  gl.outputColorSpace = THREE.LinearSRGBColorSpace;
  gl.toneMapping = THREE.NoToneMapping;
  gl.debug.checkShaderErrors = !!opts.debug;
  const scene = new THREE.Scene(),
    cam = new THREE.PerspectiveCamera(30, 1, 1, 4000);

  /* ---- values shared by all programs ---- */
  const val = v => ({ value: v }),
    v2 = (x, y) => new THREE.Vector2(x, y),
    v3 = (x, y, z) => new THREE.Vector3(x, y, z),
    v4 = (x, y, z, w) => new THREE.Vector4(x, y, z, w);
  const U = {
    uRes: val(v2(1, 1)),
    uPx: val(1),
    uTime: val(0),
    uCam: val(v3(0, 0, 0)),
    uRoute: val(v3(...INK.route)),
    uAlarm: val(v3(...INK.alarm)),
    uLive: val(1),
    uExpo: val(1),
    uLines: val(1),
    uFocusZ: val(50),
    uHaze: val(0),
    uFocus: val(v2(0, 0)),
    uFog: val(v2(400, 700)),
    uDof: val(v4(1e4, 2e4, 1e4, 0)),
    uWave: val(v4(0, 0, -100, 0)),
    uSeg: val(Array.from({ length: 14 }, () => v4(0, 0, 0, 0))),
    uSegN: val(0),
    uNeon: val(0),
    uCar: val(v4(0, 0, 1, 0)),
    uHead: val(0),
    uGrow: val(v4(0, 0, 1e5, 1)),
  };
  const program = (vert, frag, uniforms, o) =>
    new THREE.RawShaderMaterial(
      Object.assign({ vertexShader: vert, fragmentShader: frag, uniforms, glslVersion: THREE.GLSL3 }, o),
    );
  /* overlays add their light and also sharpen the pixel under them (alpha is the blur amount) */
  const over = depth => ({
    transparent: true,
    depthWrite: false,
    depthTest: !!depth,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  const ball = new THREE.Sphere(v3(0, 0, 0), 1e5),
    sized = g => {
      g.boundingSphere = ball;
      return g;
    };
  const add = (geo, mat, order, to) => {
    const m = new THREE.Mesh(sized(geo), mat);
    m.frustumCulled = false;
    m.renderOrder = order;
    (to || scene).add(m);
    return m;
  };
  const plate = x0 => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([x0, -1, 1, -1, 1, 1, x0, 1]), 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    return sized(g);
  };
  const inst = (g, name, n, k) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(n * k), k);
    a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute(name, a);
    return a;
  };

  /* ---- neon lines ---- */
  function lines(o, to) {
    const u = Object.assign({}, U, {
      uCol: val(v3(...(o.colour || INK.white))),
      uW: val(v4(...(o.w || [0.2, 1, 2, 6]))),
      uGlow: val(o.glow == null ? 0.4 : o.glow),
      uOn: val(v4(0, -1e9, 1e9, 0)),
      uDash: val(v3(...(o.dash || [0, 0, 0]))),
      uFlow: val(0),
    });
    const box = new THREE.Group();
    (to || scene).add(box);
    box.visible = false;
    const order = o.order || 20,
      core = add(plate(0), program(LINE_VERT, LINE_FRAG, u, over(o.depth)), order, box);
    /* the glow is drawn first and keeps the brightest value, so corners never double up */
    const halo =
      u.uGlow.value > 0
        ? add(
            core.geometry,
            program(
              LINE_VERT,
              '#define HALO\n' + LINE_FRAG,
              u,
              Object.assign(over(o.depth), {
                blendEquation: THREE.MaxEquation,
                blendDst: THREE.OneFactor,
                blendDstAlpha: THREE.OneFactor,
              }),
            ),
            order - 0.5,
            box,
          )
        : null;
    let g = null,
      cap = 0;
    const api = {
      u,
      box,
      len: 0,
      set(segs) {
        const n = segs.length;
        if (!g || n > cap) {
          cap = Math.max(n, 12);
          if (g) g.dispose();
          g = plate(0);
          inst(g, 'iA', cap, 3);
          inst(g, 'iB', cap, 3);
          inst(g, 'iS', cap, 2);
          core.geometry = g;
          if (halo) halo.geometry = g;
        }
        const { iA, iB, iS } = g.attributes;
        segs.forEach((s, i) => {
          iA.setXYZ(i, s[0], s[1], s[2]);
          iB.setXYZ(i, s[3], s[4], s[5]);
          iS.setXY(i, s[6] || 0, s[7] == null ? 1 : s[7]);
        });
        iA.needsUpdate = iB.needsUpdate = iS.needsUpdate = true;
        g.instanceCount = n;
        api.len = n ? segs[n - 1][7] : 0;
        return api;
      },
      path(pts, y) {
        let s = 0;
        return api.set(
          pts.slice(1).map((b, i) => {
            const a = pts[i],
              l = Vec.dist(a, b),
              r = [a[0], y, a[1], b[0], y, b[1], s, s + l];
            s += l;
            return r;
          }),
        );
      },
      show(alpha, from, to, tip) {
        box.visible = alpha > 0.004;
        u.uOn.value.set(alpha, from == null ? -1e9 : from, to == null ? 1e9 : to, tip || 0);
        return api;
      },
    };
    return api;
  }

  /* ---- marks that face the viewer ---- */
  function marks(n, o, to) {
    const g = plate(-1),
      P = inst(g, 'iP', n, 4),
      C = inst(g, 'iC', n, 4),
      K = inst(g, 'iK', n, 1);
    const u = Object.assign({}, U, {
      uLim: val(v2(...(o.lim || [1, 40]))),
      uFar: val(o.far || 1e6),
      uFade: val(1),
      uGrow: o.grow ? U.uGrow : val(v4(0, 0, 0, 0)),
    });
    const m = add(g, program(MARK_VERT, MARK_FRAG, u, over(o.depth)), o.order || 30, to);
    g.instanceCount = 0;
    return {
      u,
      n,
      fade(a) {
        u.uFade.value = a;
        m.visible = a > 0.004;
      },
      put(i, x, y, z, r, c, a, kind) {
        P.setXYZW(i, x, y, z, r);
        C.setXYZW(i, c[0], c[1], c[2], a);
        K.setX(i, kind || 0);
        if (i >= g.instanceCount) g.instanceCount = i + 1;
      },
      flush() {
        P.needsUpdate = C.needsUpdate = K.needsUpdate = true;
      },
      clear() {
        g.instanceCount = 0;
      },
    };
  }

  /* ---- circles on the ground; call begin(), ring() as often as you like, end() ---- */
  function rings(n, o) {
    const g = plate(-1),
      P = inst(g, 'iP', n, 4),
      C = inst(g, 'iC', n, 4),
      F = inst(g, 'iF', n, 4);
    const m = add(g, program(RING_VERT, RING_FRAG, Object.assign({}, U), over(o.depth)), o.order || 26);
    g.instanceCount = 0;
    let k = 0;
    return {
      begin() {
        k = 0;
      },
      ring(x, z, r, c, a, px, fill, glow, y) {
        if (k >= n || a < 0.004 || r <= 0) return;
        P.setXYZW(k, x, y || 0.5, z, r);
        C.setXYZW(k, c[0], c[1], c[2], a);
        F.setXYZW(k, px || 1.5, fill || 0, glow || 1, 0);
        k++;
      },
      end() {
        g.instanceCount = k;
        m.visible = k > 0;
        P.needsUpdate = C.needsUpdate = F.needsUpdate = true;
      },
    };
  }

  /* ---- one town and everything that lives in it ---- */
  let world = null;
  function addWorld(city, mesh) {
    const box = new THREE.Group();
    scene.add(box);
    box.visible = false;
    const tags = new Uint8Array(128 * 64 * 4),
      tex = new THREE.DataTexture(tags, 128, 64, THREE.RGBAFormat);
    tex.needsUpdate = true;
    const g = new THREE.BufferGeometry(),
      at = (n, a, k, norm) => g.setAttribute(n, new THREE.BufferAttribute(a, k, norm));
    at('position', mesh.pos, 3);
    at('aEdge', mesh.edge, 4);
    at('aAlong', mesh.along, 1);
    at('aNor', mesh.nor, 4, true);
    at('aId', mesh.id, 4);
    g.setIndex(new THREE.BufferAttribute(mesh.idx, 1));
    add(g, program(CITY_VERT, CITY_FRAG, Object.assign({ uTag: val(tex) }, U), { side: THREE.FrontSide }), 0, box);

    /* street cameras: a neat cone each in the made-up city, the true view on a real map */
    const n = city.cams.length;
    const cu = Object.assign({}, U, {
      uCol: val(v3(...INK.eye)),
      uAmt: val(v2(0.4, 0.8)),
      uSweep: val(opts.still ? 0 : 0.05),
    });
    const parts = [];
    let hot;
    if (city.real) {
      const spots = city.cams.flatMap(c => [c.p, ...c.fan]);
      const vg = new THREE.BufferGeometry();
      const seen = new THREE.BufferAttribute(new Float32Array(spots.length * 2), 2);
      const faces = [];
      let k = 0;
      city.cams.forEach(c => {
        const mid = k++;
        c.fan.forEach((p, i) => {
          seen.setX(k, Math.min(1, Vec.dist(p, c.p) / c.range));
          if (i) faces.push(mid, k - 1, k);
          k++;
        });
      });
      vg.setAttribute(
        'position',
        new THREE.BufferAttribute(new Float32Array(spots.flatMap(p => [p[0], 0.5, p[1]])), 3),
      );
      vg.setAttribute('aView', seen);
      vg.setIndex(faces);
      parts.push(add(vg, program(VIEW_VERT, VIEW_FRAG, cu, over(false)), 10, box));
      const rim = c => {
        const all = c.all ? c.fan : [c.p, ...c.fan, c.p];
        return all.slice(1).map((p, i) => [all[i][0], 0.55, all[i][1], p[0], 0.55, p[1], 0, 1]);
      };
      const calm = lines({ colour: INK.eye, w: [0.2, 0.9, 1.6, 3], glow: 0.12, order: 11 }, box).set(
        city.cams.flatMap(rim),
      );
      const loud = lines({ colour: INK.alarm, w: [0.3, 1.4, 2.4, 6], glow: 0.35, order: 12 }, box);
      parts.push({
        set visible(v) {
          calm.show(v ? cu.uAmt.value.y * 0.75 : 0);
        },
      });
      hot = (ids, amount, also) => {
        let i = 0;
        city.cams.forEach(c => {
          const v = ids && ids.includes(c.id) ? amount : also && also.includes(c.id) ? amount * 0.5 : 0;
          for (let j = 0; j <= c.fan.length; j++) seen.setY(i++, v);
        });
        seen.needsUpdate = true;
        const red = [...new Set([...(ids || []), ...(also || [])])].map(id => city.cams[id]);
        loud.set(red.flatMap(rim)).show(red.length ? amount : 0);
      };
    } else {
      const cg = plate(0);
      const P = inst(cg, 'iP', n, 4);
      const Q = inst(cg, 'iR', n, 4);
      cg.instanceCount = n;
      city.cams.forEach((c, i) => {
        P.setXYZW(i, c.p[0], c.p[1], c.dir[0], c.dir[1]);
        Q.setXYZW(i, c.range, c.half, c.phase, 0);
      });
      parts.push(add(cg, program(CONE_VERT, CONE_FRAG, cu, over(false)), 10, box));
      hot = (ids, amount, also) => {
        for (let i = 0; i < n; i++) Q.setW(i, 0);
        (also || []).forEach(i => Q.setW(i, amount * 0.5));
        (ids || []).forEach(i => Q.setW(i, amount));
        Q.needsUpdate = true;
      };
    }
    const eyes = marks(Math.max(n, 1), { lim: [city.real ? 3 : 1.6, 9], order: 32, grow: true }, box);
    city.cams.forEach((c, i) => eyes.put(i, c.p[0], 6.5, c.p[1], 2.1, INK.white, 1, 0));
    eyes.flush();

    /* lamps, and posts to hold up the nearest ones */
    const spots = small ? city.lamps.filter(p => Math.hypot(...p) < 430) : city.lamps;
    const lamps = marks(Math.max(spots.length, 1), { lim: [0.8, 46], order: 8, depth: true, far: 900 }, box);
    spots.forEach((p, i) => lamps.put(i, p[0], 6.3, p[1], 2.3, [1, 0.985, 0.955], 0.8, 2));
    lamps.flush();
    const near = city.opening ? spots.filter(p => Vec.dist(p, city.opening.p) < 190) : [];
    const posts = lines(
      { colour: [0.045, 0.045, 0.068], w: [0.15, 0.4, 7, 0.01], glow: 0, order: 6, depth: true },
      box,
    )
      .set(near.map(p => [p[0], 0, p[1], p[0], 6.1, p[1], 0, 1]))
      .show(1);

    /* people in the squares */
    const R = rng(4242);
    const folk = city.folk.map(p => ({
      p,
      a: R() * 6.28,
      r: 0.6 + R() * 2.2,
      s: (R() < 0.5 ? 0 : 0.05 + R() * 0.1) * (R() < 0.5 ? 1 : -1),
      h: 0.84 + R() * 0.12,
    }));
    const people = marks(Math.max(folk.length, 1), { lim: [0.9, 200], order: 7, depth: true, far: 620 }, box);

    /* other people's cars: a pair of lights wandering from street to street, the right way down one-way roads */
    const road = city.edges.filter(e => e.open && Math.hypot(...city.nodes[e.a].p) < 520);
    const traffic = Array.from({ length: road.length ? (small ? 44 : 84) : 0 }, () => {
      const e = road[(R() * road.length) | 0];
      return {
        e,
        f: e.one || R() < 0.5,
        s: R() * e.len,
        v: 6 + R() * 6,
        lane: Math.min(1.7 + R() * 0.5, e.half * 0.5),
      };
    });
    const lights = marks(Math.max(traffic.length * 2, 1), { lim: [0.7, 26], order: 9, depth: true, far: 1100 }, box);

    const w = {
      city,
      eyes,
      lamps,
      posts,
      people,
      lights,
      box,
      cones(fill, outline) {
        cu.uAmt.value.set(fill, outline);
        parts.forEach(m => {
          m.visible = fill + outline > 0.004;
        });
      },
      /* turn cameras red: `ids` fully, `also` half */
      hot,
      /* tag buildings: r = overlooks the street, g = sees it for a moment, b = on the list */
      tag(id, r, g, b) {
        const i = id * 4;
        tags[i] = r * 255;
        tags[i + 1] = g * 255;
        tags[i + 2] = b * 255;
      },
      untag() {
        tags.fill(0);
      },
      flush() {
        tex.needsUpdate = true;
      },
      step(dt, time) {
        folk.forEach((f, i) => {
          const a = f.a + time * f.s;
          people.put(
            i,
            f.p[0] + Math.cos(a) * f.r,
            f.h,
            f.p[1] + Math.sin(a) * f.r,
            f.h,
            [0.03, 0.03, 0.044],
            0.96,
            3,
          );
        });
        people.flush();
        traffic.forEach((c, i) => {
          c.s += c.v * dt;
          if (c.s > c.e.len) {
            const at = c.f ? c.e.b : c.e.a;
            const next = city.nodes[at].nb
              .map(([, id]) => city.edges[id])
              .filter(e => e.open && e !== c.e && Math.hypot(...city.nodes[e.a].p) < 560);
            if (next.length) {
              c.e = next[((c.s * 97 + i) | 0) % next.length];
              c.f = c.e.a === at;
            } else if (city.real) {
              c.e = road[((c.s * 97 + i) | 0) % road.length];
              c.f = true;
            } else c.f = !c.f;
            c.s = 0;
          }
          const m = onLine(c.e, c.f ? c.s : c.e.len - c.s);
          const d = c.f ? m.d : [-m.d[0], -m.d[1]];
          const drive = city.leftHand ? -1 : 1;
          const x = m.p[0] - d[1] * c.lane * drive;
          const z = m.p[1] + d[0] * c.lane * drive;
          lights.put(i * 2, x + d[0] * 2, 0.8, z + d[1] * 2, 1.7, [1, 0.985, 0.95], 0.95, 2);
          lights.put(i * 2 + 1, x - d[0] * 2, 0.8, z - d[1] * 2, 1.0, [0.8, 0.78, 0.86], 0.5, 2);
        });
        lights.flush();
      },
      remove() {
        scene.remove(box);
        box.traverse(m => {
          if (m.geometry) m.geometry.dispose();
          if (m.material) m.material.dispose();
        });
        tex.dispose();
      },
    };
    return w;
  }

  /* ---- the opening cone ---- */
  const fan = (() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 1, -1, 1, 1, 0, 1]), 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const u = Object.assign({}, U, {
      uAt: val(v4(0, 0, 1, 0)),
      uFan: val(v2(1, 0.5)),
      uCol: val(v3(1, 1, 1)),
      uAmt: val(v2(0.2, 0.9)),
    });
    const m = add(g, program(FAN_VERT, FAN_FRAG, u, over(true)), 9);
    m.visible = false;
    return { mesh: m, u };
  })();

  /* ---- finishing passes ---- */
  const target = o =>
    new THREE.WebGLRenderTarget(
      4,
      4,
      Object.assign(
        {
          type: THREE.HalfFloatType,
          format: THREE.RGBAFormat,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          depthBuffer: false,
        },
        o,
      ),
    );
  const main = target({ depthBuffer: true, samples: opts.samples }),
    a1 = target(),
    a2 = target(),
    b1 = target(),
    b2 = target();
  const flat = new THREE.Scene(),
    flatCam = new THREE.Camera(),
    tri = sized(new THREE.BufferGeometry());
  tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 3, -1, -1, 3]), 2));
  const slab = new THREE.Mesh(tri);
  slab.frustumCulled = false;
  flat.add(slab);
  const plain = { depthTest: false, depthWrite: false, blending: THREE.NoBlending };
  const down = program(FULL_VERT, DOWN_FRAG, { uT: val(null), uD: val(v2(0, 0)) }, plain),
    blur = program(FULL_VERT, BLUR_FRAG, { uT: val(null), uD: val(v2(0, 0)) }, plain);
  const last = program(
    FULL_VERT,
    FINAL_FRAG,
    {
      uT: val(main.texture),
      uB: val(a1.texture),
      uC: val(b1.texture),
      uMix: val(v4(1, 0.5, 0.03, 1)),
      uShade: val(v4(1, 1, 0, 0)),
      uTime: U.uTime,
    },
    plain,
  );
  const pass = (mat, to) => {
    slab.material = mat;
    gl.setRenderTarget(to);
    gl.render(flat, flatCam);
  };
  const soften = (A, B, times) => {
    for (let i = 0; i < times; i++) {
      blur.uniforms.uT.value = A.texture;
      blur.uniforms.uD.value.set(1 / A.width, 0);
      pass(blur, B);
      blur.uniforms.uT.value = B.texture;
      blur.uniforms.uD.value.set(0, 1 / A.height);
      pass(blur, A);
    }
  };

  let W = 1,
    H = 1,
    scale = 1;
  const tmp = v3(0, 0, 0);
  return {
    gl,
    cam,
    INK,
    U,
    lines,
    marks,
    rings,
    fan,
    addWorld,
    use(w) {
      if (world) world.box.visible = false;
      world = w;
      w.box.visible = true;
    },
    get world() {
      return world;
    },
    get scale() {
      return scale;
    },
    resize(w, h, k) {
      W = w;
      H = h;
      if (k) scale = k;
      const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt((small ? 1.5e6 : 2.9e6) / (w * h))) * scale,
        pw = Math.max(16, Math.round(w * dpr)),
        ph = Math.max(16, Math.round(h * dpr));
      gl.setPixelRatio(1);
      gl.setSize(pw, ph, false);
      main.setSize(pw, ph);
      a1.setSize(pw >> 2, ph >> 2);
      a2.setSize(pw >> 2, ph >> 2);
      b1.setSize(pw >> 4, ph >> 4);
      b2.setSize(pw >> 4, ph >> 4);
      U.uRes.value.set(pw, ph);
      U.uPx.value = dpr;
      cam.aspect = w / h;
    },
    /* light the streets along a route: from distance `a` to distance `b` */
    neon(pts, a, b, amount) {
      let s = 0,
        k = 0;
      if (pts && amount > 0.004)
        for (let i = 0; i < pts.length - 1 && k < 14; i++) {
          const l = Vec.dist(pts[i], pts[i + 1]),
            p = Math.max(a, s),
            q = Math.min(b, s + l);
          if (q > p) {
            const A = Vec.lerp(pts[i], pts[i + 1], (p - s) / l),
              B = Vec.lerp(pts[i], pts[i + 1], (q - s) / l);
            U.uSeg.value[k++].set(A[0], A[1], B[0], B[1]);
          }
          s += l;
        }
      U.uSegN.value = k;
      U.uNeon.value = k ? amount : 0;
    },
    project(x, y, z, out) {
      tmp.set(x, y, z).applyMatrix4(cam.matrixWorldInverse);
      out.on = tmp.z < -0.5;
      tmp.applyMatrix4(cam.projectionMatrix);
      out.x = (tmp.x * 0.5 + 0.5) * W;
      out.y = (0.5 - tmp.y * 0.5) * H;
      return out;
    },
    ground(px, py) {
      // the point on the street under a screen position
      tmp
        .set((px / W) * 2 - 1, 1 - (py / H) * 2, 0.5)
        .applyMatrix4(cam.projectionMatrixInverse)
        .applyMatrix4(cam.matrixWorld)
        .sub(cam.position);
      const t = -cam.position.y / tmp.y;
      return t > 0 ? [cam.position.x + tmp.x * t, cam.position.z + tmp.z * t] : null;
    },
    render(S, time) {
      cam.fov = S.fov;
      cam.near = Math.max(0.5, S.dist * 0.02);
      cam.far = S.dist + 2600;
      cam.position.set(...S.pos);
      cam.lookAt(...S.tgt);
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();
      const m = cam.projectionMatrix.elements;
      m[8] -= S.shift[0];
      m[9] -= S.shift[1];
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
      U.uTime.value = time;
      U.uCam.value.copy(cam.position);
      U.uLive.value = S.live;
      U.uExpo.value = S.expo;
      U.uLines.value = S.lines;
      U.uFocusZ.value = S.dist;
      U.uHaze.value = S.haze;
      U.uFocus.value.set(S.focus[0], S.focus[1]);
      U.uFog.value.set(S.fog[0], S.fog[1]);
      U.uDof.value.set(...S.dof);
      U.uWave.value.set(...S.wave);
      U.uGrow.value.set(S.grow[0], S.grow[1], S.grow[2], 1);
      U.uCar.value.set(...S.car);
      U.uHead.value = S.head;
      const k = S.sky ? 1 : S.wave[2] > 0 ? 0 : S.live,
        h = S.sky;
      gl.setRenderTarget(main);
      gl.setClearColor(
        new THREE.Color(0.034 - 0.024 * k + h * 0.034, 0.034 - 0.024 * k + h * 0.034, 0.052 - 0.034 * k + h * 0.058),
        S.dof[3] * (h ? 0.6 : 1),
      );
      gl.clear(true, true, false);
      gl.render(scene, cam);
      down.uniforms.uT.value = main.texture;
      down.uniforms.uD.value.set(1 / main.width, 1 / main.height);
      pass(down, a1);
      soften(a1, a2, 1);
      down.uniforms.uT.value = a1.texture;
      down.uniforms.uD.value.set(1 / a1.width, 1 / a1.height);
      pass(down, b1);
      soften(b1, b2, 2);
      last.uniforms.uMix.value.set(S.bloom, S.vignette, S.grain, S.fade);
      last.uniforms.uShade.value.set(...S.shade);
      pass(last, null);
    },
  };
}
