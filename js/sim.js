// Football rules and on-field simulation. No DOM: runs in the browser and in Node.
//
// World units are yards. x runs across the field (0..53.3), y runs down it (0..120,
// end zones included). The offense always attacks +y, whichever team it is.
(function (root) {
  const WIDTH = 53.3;
  const GOAL = 110;
  const OWN_GOAL = 10;
  const rand = (a, b) => a + Math.random() * (b - a);
  const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 0.5;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];

  // ---------------------------------------------------------------- playbook
  // Receivers: 0 = left wideout, 1 = slot, 2 = tight end, 3 = right wideout, 4 = back.
  // Route points are [yards toward the middle, yards upfield] from the start spot.
  const go = (...pts) => ({ pts, end: 'go' });
  const sit = (...pts) => ({ pts, end: 'sit' });
  const OFFENSE = [
    { id: 'dive', name: 'Inside dive', type: 'run', hole: 0.8, tip: 'Straight ahead. Good for a yard or two.' },
    { id: 'sweep', name: 'Sweep right', type: 'run', hole: 9, tip: 'Follow blockers, then turn the corner.' },
    { id: 'toss', name: 'Toss left', type: 'run', hole: -9, tip: 'Quick to the left edge.' },
    { id: 'slants', name: 'Slants', type: 'pass', tip: 'Fast throws. Beats the blitz.',
      routes: [go([0, 3], [5, 6.5]), go([0, 2], [4, 5]), go([-5, 2]), go([0, 3], [5, 6.5]), null] },
    { id: 'curls', name: 'Curls', type: 'pass', tip: 'Receivers stop and turn. Finds holes in zones.',
      routes: [sit([0, 11], [1, 9]), sit([0, 6], [1, 5]), sit([0, 7], [2, 6]), sit([0, 11], [1, 9]), go([-6, 4])] },
    { id: 'mesh', name: 'Crossers', type: 'pass', tip: 'Receivers cross underneath. Beats man coverage.',
      routes: [go([0, 13], [8, 20]), go([1, 3.5], [20, 6]), go([1, 5], [20, 7]), sit([0, 12], [1, 10]), go([-6, 3])] },
    { id: 'verts', name: 'Four verticals', type: 'pass', tip: 'Everybody deep. Needs time.',
      routes: [go([0, 20]), go([1, 20]), go([-2, 20]), go([0, 20]), sit([0, 6])] },
    { id: 'action', name: 'Play action', type: 'pass', fake: true, tip: 'Fake the run, throw behind the linebackers.',
      routes: [go([0, 12], [7, 22]), go([1, 9], [16, 13]), go([0, 8], [-9, 11]), go([0, 20]), null] },
  ];
  const DEFENSE = [
    { id: 'cover2', name: 'Cover 2', tip: 'Zone. Strong short, soft down the middle.' },
    { id: 'cover3', name: 'Cover 3', tip: 'Zone. Three deep, stops the long ball.' },
    { id: 'man', name: 'Man', tip: 'Everyone has a receiver. Two safeties help.' },
    { id: 'blitz', name: 'Blitz', tip: 'Six rush. Big risk, big reward.' },
    { id: 'stuff', name: 'Stop the run', tip: 'Safeties step up to the line.' },
  ];
  const LINEUP_X = [-17, -10, 5.2, 17];

  // ---------------------------------------------------------------- one play
  class Play {
    static WINDUP = 0.2; // seconds from calling for a throw to the ball leaving the hand

    // opts: los, ballX, off, def, user ('o' | 'd' | null), offMul, defMul, offReact, defReact
    constructor(opts) {
      Object.assign(this, { ballX: WIDTH / 2, user: null, offMul: 1, defMul: 1, offReact: 1, defReact: 1 }, opts);
      this.ballX = clamp(this.ballX, 23, 30.3);
      this.phase = 'pre';
      this.t = 0;
      this.preT = 0;
      this.events = [];
      this.result = null;
      this.carrier = null;
      this.pass = null;
      this.wind = null; // a throw being wound up: { i, lob, t }, where i is null for a throwaway
      this.handedOff = false;
      this.side = 'o'; // side currently holding the ball
      this.stamina = 1;
      this.aiThink = 0;
      this.crossed = false;
      this.runT = null; // when the defense could first see a ball carrier heading upfield
      this.setup();
    }

    add(side, role, x, y, speed) {
      const mul = side === 'o' ? this.offMul : this.defMul;
      const p = {
        side, role, x: clamp(this.ballX + x, 1.5, WIDTH - 1.5), y: this.los + y, vx: 0, vy: 0,
        speed: speed * mul, face: side === 'o' ? Math.PI / 2 : -Math.PI / 2, phase: Math.random() * 6,
        stun: 0, eng: null, shed: 0, beat: 0, tk: 0, dive: 0, spin: 0, spinCd: 0, down: false,
        num: 0, mvx: 0, mvy: 0, wp: 0,
      };
      p.sx = p.x; p.sy = p.y;
      p.react = rand(0.8, 1.2) * (side === 'o' ? this.offReact : this.defReact);
      this[side === 'o' ? 'offs' : 'defs'].push(p);
      return p;
    }

    setup() {
      this.offs = [];
      this.defs = [];
      const line = [-3.4, -1.7, 0, 1.7, 3.4].map((x) => this.add('o', 'ol', x, x ? -1.1 : -0.7, 5.3));
      line.forEach((p, i) => (p.num = [72, 64, 55, 66, 78][i]));
      this.qb = this.add('o', 'qb', 0, -5.5, 6.9);
      this.qb.num = 12;
      this.rec = LINEUP_X.map((x, i) => this.add('o', i === 2 ? 'te' : 'wr', x, i === 1 ? -1.8 : -0.9, i === 2 ? 7.6 : 8.6));
      this.rec.forEach((p, i) => (p.num = [81, 11, 87, 84][i]));
      this.rb = this.add('o', 'rb', this.off.hole < 0 ? 2.2 : -2.2, -5.8, 8.3);
      this.rb.num = 28;
      this.rec.push(this.rb);
      this.rec.forEach((p, i) => { p.route = this.off.routes ? this.off.routes[i] : null; });
      this.carrier = this.qb;

      const D = this.def.id;
      const stuff = D === 'stuff';
      [-4.6, -1.4, 1.4, 4.6].forEach((x, i) => {
        const p = this.add('d', 'dl', x, 0.9, i % 3 ? 5.6 : 6.4);
        p.job = 'rush'; p.num = [94, 99, 90, 91][i];
      });
      const lb = [-3.2, 3.2].map((x, i) => {
        const p = this.add('d', 'lb', x, D === 'blitz' ? 3 : stuff ? 3.4 : 4.8, 7.5);
        p.num = [52, 54][i]; return p;
      });
      const cb = [0, 1, 3].map((r, i) => {
        const p = this.add('d', 'cb', this.rec[r].x - this.ballX, D === 'blitz' ? 3.5 : 6, 8.45);
        p.num = [24, 21, 23][i]; return p;
      });
      const s = [-8, 8].map((x, i) => {
        const p = this.add('d', 's', stuff ? x * 0.8 : x, stuff ? 6 : 12.5, 8.3);
        p.num = [31, 36][i]; return p;
      });
      const man = (p, r) => { p.job = 'man'; p.man = this.rec[r]; };
      const zone = (p, x, y, deep) => { p.job = 'zone'; p.zx = clamp(this.ballX + x, 5, WIDTH - 5); p.zy = this.los + y; p.deep = !!deep; };
      if (D === 'cover2') {
        zone(s[0], -11, 16, 1); zone(s[1], 11, 16, 1);
        zone(cb[0], -16, 6); zone(cb[2], 16, 6); zone(cb[1], -1, 10);
        zone(lb[0], -7, 6); zone(lb[1], 7, 6);
      } else if (D === 'cover3') {
        zone(cb[0], -16, 15, 1); zone(cb[2], 16, 15, 1); zone(s[0], 0, 18, 1);
        zone(s[1], 10, 7); zone(cb[1], -10, 7); zone(lb[0], -3.5, 6.5); zone(lb[1], 4, 6.5);
      } else {
        man(cb[0], 0); man(cb[1], 1); man(cb[2], 3);
        if (D === 'blitz') {
          lb.forEach((p) => (p.job = 'rush'));
          man(s[1], 2); zone(s[0], 0, 15, 1);
        } else if (stuff) {
          man(s[1], 2); man(lb[0], 4); lb[1].job = 'spy'; zone(s[0], 0, 9, 1);
        } else {
          man(lb[1], 2); man(lb[0], 4); zone(s[0], -11, 16, 1); zone(s[1], 11, 16, 1);
        }
      }
      this.all = [...this.offs, ...this.defs];
      this.ball = { x: this.ballX, y: this.los, z: 0.2 };
      this.ctl = this.user === 'd' ? lb[0] : this.user === 'o' ? this.qb : null;
    }

    emit(type, data) { this.events.push({ type, ...data }); }
    snap() {
      if (this.phase !== 'pre') return;
      this.phase = 'live';
      this.emit('snap');
    }
    canThrow() {
      return this.phase === 'live' && this.off.type === 'pass' && this.carrier === this.qb && !this.pass && !this.wind &&
        this.qb.y < this.los + 0.3 && this.t > (this.off.fake ? 0.75 : 0.25);
    }

    // Where a receiver will be after t seconds if he keeps running his route.
    predict(r, t) {
      let { x, y } = r;
      let left = Math.max(0, t) * r.speed * 0.97;
      if (!r.route) return { x: x + r.vx * t * 0.8, y: y + r.vy * t * 0.8 };
      const pts = this.routePts(r);
      let dx = 0, dy = 1;
      for (let i = r.wp; i < pts.length; i++) {
        const d = Math.hypot(pts[i].x - x, pts[i].y - y);
        if (d > 0.01) { dx = (pts[i].x - x) / d; dy = (pts[i].y - y) / d; }
        if (left <= d) return { x: x + dx * left, y: y + dy * left };
        left -= d; x = pts[i].x; y = pts[i].y;
      }
      if (r.route.end === 'sit') return { x, y };
      if (r.wp >= pts.length) { const v = this.routeDir(pts, r); dx = v.x; dy = v.y; }
      return { x: x + dx * left, y: y + dy * left };
    }
    routePts(r) {
      if (!r.pts) {
        const inward = r.sx < this.ballX ? 1 : -1;
        r.pts = r.route.pts.map(([a, b]) => ({ x: clamp(r.sx + a * inward, 2, WIDTH - 2), y: Math.min(r.sy + b, 118) }));
      }
      return r.pts;
    }
    routeDir(pts, r) {
      const b = pts[pts.length - 1], a = pts[pts.length - 2] || { x: r.sx, y: r.sy };
      const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
    }

    throwTo(i, lob) {
      if (!this.canThrow() || !this.rec[i] || !this.rec[i].route) return false;
      this.wind = { i, lob, t: Play.WINDUP };
      return true;
    }
    throwAway() {
      if (this.canThrow()) this.wind = { i: null, lob: true, t: Play.WINDUP };
    }
    // The ball leaves the hand. Aim is worked out now, not when the wind-up began.
    throwBall() {
      const { i, lob } = this.wind;
      this.wind = null;
      if (i === null) return this.launch(this.qb.x < WIDTH / 2 ? -5 : WIDTH + 5, this.los + 9, 1.1, true, null);
      const r = this.rec[i];
      const speed = lob ? 17 : 26;
      let T = dist(this.qb, r) / speed, spot;
      for (let k = 0; k < 4; k++) {
        spot = this.predict(r, T);
        T = clamp(dist(this.qb, spot) / speed, 0.25, 3.2);
      }
      const pressure = Math.max(0, 3 - this.nearest(this.defs, this.qb).d);
      const moving = Math.hypot(this.qb.vx, this.qb.vy) / 7;
      const err = 0.2 + dist(this.qb, spot) * 0.016 + pressure * 0.22 + moving * 0.35;
      this.launch(clamp(spot.x + gauss() * err, 0.6, WIDTH - 0.6), Math.min(spot.y + gauss() * err, 119.3), T, lob, r);
    }
    launch(tx, ty, T, lob, target) {
      this.pass = { x0: this.qb.x, y0: this.qb.y, tx, ty, T, t: 0, target, peak: (lob ? 2.6 : 0.9) * T * T + (lob ? 1.4 : 0.2), tried: new Set() };
      this.carrier = null;
      this.defs.forEach((d) => (d.ballReact = rand(0.2, 0.45) * d.react));
      this.emit('throw');
    }

    nearest(list, to, ok) {
      let best = null, d = 1e9;
      for (const p of list) {
        if (p.down || p === to || (ok && !ok(p))) continue;
        const q = dist(p, to);
        if (q < d) { d = q; best = p; }
      }
      return { p: best, d };
    }

    // ------------------------------------------------------------ main step
    step(dt, inp) {
      inp = inp || {};
      if (this.phase === 'pre') {
        this.preT += dt;
        if (this.user === 'd' && inp.swap) this.swapPlayer();
        if (this.user === 'o' ? inp.action : this.preT > 1.7) this.snap();
        return;
      }
      this.t += dt;
      for (const p of this.all) {
        p.mvx = p.mvy = 0;
        for (const k of ['stun', 'beat', 'tk', 'dive', 'spin', 'spinCd']) if (p[k] > 0) p[k] -= dt;
      }
      if (this.phase === 'dead') {
        for (const p of this.all) { p.vx *= 1 - 3 * dt; p.vy *= 1 - 3 * dt; this.integrate(p, dt); }
        if (this.carrier) this.holdBall();
        return;
      }
      this.updateControl(inp);
      this.thinkOffense(dt);
      this.thinkDefense(dt);
      this.steerUser(inp, dt);
      if (this.wind) {
        this.qb.mvx = this.qb.mvy = 0; // he plants his feet to throw
        if ((this.wind.t -= dt) <= 0) this.throwBall();
      }
      this.blocks(dt);
      for (const p of this.all) this.move(p, dt);
      this.separate();
      this.updateBall(dt);
      if (this.phase === 'live') this.checkCarrier(dt);
      if (this.phase === 'live' && this.t > 25) this.finish({ type: 'tackle', y: (this.carrier || this.qb).y });
    }

    aim(p, x, y, k = 1) {
      const dx = x - p.x, dy = y - p.y, d = Math.hypot(dx, dy);
      if (d < 0.05) return;
      const s = p.speed * k * Math.min(1, d / 0.9);
      p.mvx = (dx / d) * s; p.mvy = (dy / d) * s;
    }
    move(p, dt) {
      if (p.down || p.stun > 0) { p.vx *= 1 - 6 * dt; p.vy *= 1 - 6 * dt; }
      else if (!(p.dive > 0)) {
        const a = Math.min(1, 5.8 * dt);
        const k = p === this.carrier && p !== this.qb ? 0.95 : 1; // carrying the ball costs a step
        p.vx += (p.mvx * k - p.vx) * a; p.vy += (p.mvy * k - p.vy) * a;
      }
      this.integrate(p, dt);
    }
    integrate(p, dt) {
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p !== this.carrier) { p.x = clamp(p.x, -2, WIDTH + 2); p.y = clamp(p.y, -1, 121); }
      const v = Math.hypot(p.vx, p.vy);
      p.phase += v * dt * 1.7;
      if (v > 0.8 && !p.down) p.face = Math.atan2(p.vy, p.vx);
    }
    separate() {
      const a = this.all;
      for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) {
        const p = a[i], q = a[j];
        if (p.down || q.down || p === this.carrier || q === this.carrier) continue;
        const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy);
        if (d > 0.01 && d < 0.85) {
          const k = (0.85 - d) / d / 2;
          p.x -= dx * k; p.y -= dy * k; q.x += dx * k; q.y += dy * k;
        }
      }
    }

    // ------------------------------------------------------------ user control
    updateControl(inp) {
      if (!this.user) return;
      if (this.user === this.side && !this.pass) { this.ctl = this.carrier; return; }
      if (this.user === 'o' && this.pass) { this.ctl = this.pass.target; return; }
      if (!this.ctl || this.ctl.side !== this.user || this.ctl.down) this.swapPlayer(true);
      if (inp.swap) this.swapPlayer();
    }
    swapPlayer(force) {
      const mine = this.user === 'o' ? this.offs : this.defs;
      const spot = this.phase === 'pre' ? null : this.pass ? { x: this.pass.tx, y: this.pass.ty } : this.carrier;
      if (!spot) {
        const pool = mine.filter((p) => p.role !== 'dl');
        this.ctl = pool[(pool.indexOf(this.ctl) + 1) % pool.length];
        return;
      }
      const old = force ? null : this.ctl;
      this.ctl = this.nearest(mine, spot, (p) => p !== old && !p.eng && !(p.stun > 0)).p || this.ctl || mine[0];
    }
    steerUser(inp, dt) {
      const p = this.ctl;
      const turbo = inp.turbo && this.stamina > 0 && (inp.x || inp.y);
      this.stamina = clamp(this.stamina + (turbo ? -0.5 : 0.14) * dt, 0, 1);
      if (!p || p.down || p.stun > 0) return;
      if (this.user === 'o' && this.pass) return; // the receiver tracks the ball himself
      if (this.off.type === 'run' && !this.handedOff && this.user === 'o') return;
      const m = Math.hypot(inp.x || 0, inp.y || 0);
      const holding = p === this.carrier;
      if (m > 0.15) {
        const k = (p.speed * Math.min(1, m) * (turbo ? 1.09 : 1)) / m;
        p.mvx = inp.x * k; p.mvy = inp.y * k;
      } else if (holding) p.mvx = p.mvy = 0; // defenders with no input keep playing on their own
      if (inp.action) {
        if (holding && p !== this.qb && p.spinCd <= 0) { p.spin = 0.4; p.spinCd = 2.4; this.emit('spin'); }
        else if (!holding && p.eng) p.shed -= 0.4;
        else if (!holding && !(p.dive > 0)) {
          const to = this.carrier || (this.pass && { x: this.pass.tx, y: this.pass.ty });
          const a = m > 0.15 ? Math.atan2(inp.y, inp.x) : to ? Math.atan2(to.y - p.y, to.x - p.x) : p.face;
          p.dive = 0.32; p.vx = Math.cos(a) * 11.5; p.vy = Math.sin(a) * 11.5; p.lunged = true;
        }
      }
    }

    // ------------------------------------------------------------ offense
    thinkOffense(dt) {
      const { off, qb, rb, los } = this;
      if (this.side === 'd') { this.offs.forEach((p) => this.chase(p, 0)); return; }
      const running = this.carrier && (this.carrier !== qb || qb.y > los);
      this.rec.forEach((r, i) => {
        if (r === this.carrier) return;
        if (this.pass && this.pass.target === r) return this.aim(r, this.pass.tx, this.pass.ty, 1.04);
        if (running || (off.type === 'run' && r !== rb)) return this.findBlock(r, true);
        if (r === rb && off.type === 'run') return this.aim(rb, qb.x, qb.y + 0.3, 0.85);
        if (r === rb && off.fake && this.t < 0.8) return this.aim(rb, qb.x + 1.2, qb.y + 0.6, 0.8);
        if (!r.route) return this.findBlock(r, false);
        const pts = this.routePts(r);
        if (r.wp < pts.length) {
          const w = pts[r.wp];
          this.aim(r, w.x, w.y);
          if (Math.hypot(w.x - r.x, w.y - r.y) < 0.7) r.wp++;
        } else if (r.route.end === 'go') {
          const v = this.routeDir(pts, r);
          this.aim(r, clamp(r.x + v.x * 5, 1.5, WIDTH - 1.5), Math.min(r.y + v.y * 5, 118));
        } else r.face = Math.atan2(qb.y - r.y, qb.x - r.x);
      });
      const run = running || off.type === 'run';
      this.offs.forEach((p) => p.role === 'ol' && this.findBlock(p, run));

      if (off.type === 'run' && !this.handedOff) {
        if (dist(qb, rb) < 1.25 || this.t > 1.2) {
          this.handedOff = true; this.carrier = rb; this.runT = this.t; this.emit('handoff');
        }
      }
      if (!running && this.carrier === qb && off.type === 'pass' && this.user !== 'o') this.cpuQB(dt);
      if (this.carrier && this.carrier !== qb && this.user !== 'o') this.cpuRun(this.carrier, dt);
      if (running && this.carrier === qb && this.user !== 'o') this.cpuRun(qb, dt);
      if (this.carrier === qb && qb.y > los && this.runT === null) this.runT = this.t;
    }

    findBlock(p, run) {
      if (p.eng || p.beat > 0) { if (!p.eng) p.mvx = p.mvy = 0; return; }
      const guard = this.carrier || this.qb;
      let best = null, bd = run ? 13 : 7;
      for (const d of this.defs) {
        if (d.eng || d.down || d.stun > 0 || (d.beat > 0 && !run)) continue;
        if (!run && d.job !== 'rush' && dist(d, guard) > 6) continue;
        const taken = this.offs.some((o) => o !== p && o.target === d && dist(o, d) < dist(p, d));
        const q = dist(p, d) + (taken ? 5 : 0) + (run ? dist(d, guard) * 0.25 : 0) + (run && d.y < guard.y - 1 ? 6 : 0);
        if (q < bd) { bd = q; best = d; }
      }
      p.target = best;
      if (!best) {
        if (run) this.aim(p, p.x + (guard.x - p.x) * 0.1, p.y + 4, 0.7);
        else this.aim(p, p.sx, this.los - 1.8, 0.5);
        return;
      }
      if (run) this.aim(p, best.x + best.vx * 0.25, best.y + best.vy * 0.25);
      else this.aim(p, best.x + (guard.x - best.x) * 0.22, Math.max(best.y + (guard.y - best.y) * 0.22, this.los - 4));
    }

    blocks(dt) {
      const guard = this.carrier || this.qb;
      const run = this.off.type === 'run' || (this.carrier && this.carrier !== this.qb);
      if (this.side === 'd') { for (const p of this.all) p.eng = null; return; }
      for (const b of this.offs) {
        if (b === this.carrier || b.beat > 0 || b.stun > 0) { this.release(b); continue; }
        if (!b.eng && b.target && !b.target.eng && !(b.target.dive > 0) && dist(b, b.target) < 1.25) {
          b.eng = b.target; b.target.eng = b;
          const base = b.role === 'ol' ? 1 : 0.55;
          b.eng.shed = (run ? rand(0.9, 3.1) : rand(0.9, 4.6)) * base * (this.offMul / this.defMul) ** 4;
          this.emit('block');
        }
        const d = b.eng;
        if (!d) continue;
        d.shed -= dt * (d === this.ctl ? 1.5 : 1);
        if (d.shed <= 0) { this.release(b); b.beat = 1.4; d.beat = run ? 0.7 : 1.1; continue; }
        const push = run ? 0.9 : -0.55;
        d.mvx *= 0.12; d.mvy = d.mvy * 0.12 + push;
        const gx = guard.x - d.x, gy = guard.y - d.y, g = Math.hypot(gx, gy) || 1;
        this.aim(b, d.x + (gx / g) * 0.95, d.y + (gy / g) * 0.95, 1);
        b.face = Math.atan2(d.y - b.y, d.x - b.x);
      }
    }
    release(b) { if (b.eng) { b.eng.eng = null; b.eng = null; } }

    openness(r) {
      const T = dist(this.qb, r) / 24;
      const spot = this.predict(r, T);
      let m = 99;
      for (const d of this.defs) m = Math.min(m, Math.hypot(d.x + d.vx * T * 0.6 - spot.x, d.y + d.vy * T * 0.6 - spot.y));
      return { m, spot };
    }
    cpuQB(dt) {
      if (this.wind) return;
      const { qb, los } = this;
      const threat = this.nearest(this.defs, qb, (d) => !d.eng);
      if (threat.d < 4 && threat.p) {
        const dx = qb.x - threat.p.x, dy = qb.y - threat.p.y;
        this.aim(qb, qb.x + dx * 2, Math.min(qb.y + dy * 0.6 + 0.5, los - 1), 0.6);
      } else this.aim(qb, this.ballX, los - 7, 0.5);
      this.aiThink -= dt;
      if (this.aiThink > 0 || this.t < (this.off.id === 'slants' ? 0.7 : 1.3)) return;
      this.aiThink = 0.2 * this.offReact;
      let best = -1, bs = -9, bo = null;
      this.rec.forEach((r, i) => {
        if (!r.route) return;
        const o = this.openness(r);
        const gain = o.spot.y - los;
        const s = Math.min(o.m, 5) + clamp(gain, -4, 18) * 0.11 - (i === 4 ? 1.2 : 0) + rand(-1.2, 1.2);
        if (s > bs) { bs = s; best = i; bo = o; }
      });
      const hot = threat.d < 2.6;
      const need = hot ? 2.4 : Math.max(2.5, 4.6 - this.t * 0.45);
      if (bo && bo.m > need) this.throwTo(best, bo.spot.y - qb.y > 20 || (bo.m > 4 && bo.spot.y - qb.y > 14));
      else if ((hot && Math.random() < 0.13) || this.t > 5) {
        if (Math.random() < 0.6) this.throwAway();
        else this.throwTo(best, false);
      }
    }
    cpuRun(p, dt) {
      const dir = p.side === 'o' ? 1 : -1;
      const foes = p.side === 'o' ? this.defs : this.offs;
      const early = p === this.rb && this.off.type === 'run' && p.y < this.los + 0.5;
      const hx = this.ballX + (this.off.hole || 0);
      let bs = -1e9, bx = 0, by = dir;
      for (let i = -6; i <= 6; i++) {
        const a = (i / 6) * 1.55;
        const ux = Math.sin(a), uy = Math.cos(a) * dir;
        let s = Math.cos(a) * 3.2;
        if (early) {
          const ex = hx - p.x, ey = this.los + 2 - p.y, e = Math.hypot(ex, ey) || 1;
          s += ((ux * ex + uy * ey) / e) * 4;
        }
        s += ((ux * p.vx + uy * p.vy) / p.speed) * 0.7;
        for (const look of [0.35, 0.8]) {
          const lx = p.x + ux * p.speed * look, ly = p.y + uy * p.speed * look;
          for (const f of foes) {
            if (f.down || f.stun > 0) continue;
            const q = Math.hypot(f.x + f.vx * look * 0.6 - lx, f.y + f.vy * look * 0.6 - ly);
            const reach = f.eng ? 1.6 : 3.6;
            if (q < reach) s -= (reach - q) * (f.eng ? 0.7 : 1);
          }
          if (lx < 1 || lx > WIDTH - 1) s -= 3;
        }
        if (s > bs) { bs = s; bx = ux; by = uy; }
      }
      p.mvx = bx * p.speed; p.mvy = by * p.speed;
      if (p.spinCd <= 0 && Math.random() < dt * 0.5 && this.nearest(foes, p, (f) => !f.eng).d < 1.9) { p.spin = 0.45; p.spinCd = 2.5; }
    }

    // ------------------------------------------------------------ defense
    chase(p, delay) {
      const c = this.carrier;
      if (!c || delay > 0) return;
      const t = clamp(dist(p, c) / p.speed, 0, 1.5) * 0.85;
      this.aim(p, clamp(c.x + c.vx * t, 0, WIDTH), c.y + c.vy * t);
    }
    thinkDefense(dt) {
      if (this.side === 'd') {
        const c = this.carrier;
        this.defs.forEach((d) => {
          if (d === c) return;
          const o = this.nearest(this.offs, d).p;
          if (o) this.aim(d, o.x, o.y, 0.8);
        });
        if (this.user !== 'd') this.cpuRun(c, dt);
        return;
      }
      const { los, qb, pass } = this;
      const read = { dl: 0.1, lb: 0.4, cb: 0.95, s: 0.75 };
      const fooled = this.off.fake && this.t < 1.1;
      for (const d of this.defs) {
        const quick = this.def.id === 'stuff' ? 0.45 : 1;
        if (pass) {
          const spot = { x: pass.tx, y: pass.ty };
          if (d.job !== 'rush' && pass.t > d.ballReact && dist(d, spot) < 20) { this.aim(d, spot.x, spot.y); continue; }
        } else if (this.runT !== null && this.t - this.runT > (this.caught ? 0.12 : read[d.role] * quick) * d.react) {
          this.chase(d, 0); continue;
        }
        if (fooled && (d.role === 'lb' || (d.role === 's' && !d.man && this.t < 0.7))) { this.aim(d, d.x, los + 1.5, 0.6); continue; }
        if (d.job === 'rush') this.aim(d, qb.x + (d.eng ? 0 : qb.vx * 0.2), qb.y);
        else if (d.job === 'spy') this.aim(d, qb.x, los + 4, 0.7);
        else if (d.job === 'man') {
          const r = d.man;
          // Trails the receiver's actual cuts by a beat, which is what gets receivers open.
          const k = Math.min(1, (dt * 2.7) / d.react);
          d.rx = (d.rx || 0) + (r.vx - (d.rx || 0)) * k;
          d.ry = (d.ry || 0) + (r.vy - (d.ry || 0)) * k;
          const back = clamp(3.4 - this.t * 0.9, 0.5, 3.4);
          this.aim(d, r.x + d.rx * 0.25, r.y + d.ry * 0.25 + back);
        } else {
          let tx = d.zx, ty = d.zy;
          if (d.deep) {
            for (const r of this.rec) if (Math.abs(r.x - d.zx) < 14 && r.y + 3.5 > ty) { ty = r.y + 3.5; tx = d.zx + (r.x - d.zx) * 0.75; }
          } else {
            const n = this.nearest(this.rec, { x: d.zx, y: d.zy });
            if (n.p && n.d < 7.5) { tx += (n.p.x - tx) * 0.62; ty += (n.p.y - ty) * 0.62; }
          }
          this.aim(d, tx, ty, 0.92);
        }
      }
    }

    // ------------------------------------------------------------ ball and contact
    holdBall() {
      const c = this.carrier;
      const a = c.face - 0.9;
      this.ball = { x: c.x + Math.cos(a) * 0.35, y: c.y + Math.sin(a) * 0.35, z: c.down ? 0.3 : 1.15 };
    }
    updateBall(dt) {
      const f = this.pass;
      if (!f) { if (this.carrier) this.holdBall(); return; }
      f.t += dt;
      const u = Math.min(1, f.t / f.T);
      this.ball = { x: f.x0 + (f.tx - f.x0) * u, y: f.y0 + (f.ty - f.y0) * u, z: 1.9 - 0.6 * u + 4 * f.peak * u * (1 - u) * 0.5 };
      if (u < 0.9 && this.ball.z < 2.5 && f.t > 0.08) {
        for (const d of this.defs) {
          if (f.tried.has(d) || d.down || d.eng && Math.random() < 0.8) continue;
          if (Math.hypot(d.x - this.ball.x, d.y - this.ball.y) < 0.75) {
            f.tried.add(d);
            const r = Math.random();
            if (r < 0.05) return this.intercept(d);
            if (r < 0.27) return this.incomplete('Tipped at the line');
          }
        }
      }
      if (u >= 1) this.arrive();
    }
    arrive() {
      const f = this.pass, spot = { x: f.tx, y: f.ty };
      if (!f.target) return this.incomplete('Thrown away');
      const r = f.target, dr = dist(r, spot), near = this.nearest(this.defs, spot);
      const mine = near.p === this.ctl && this.user === 'd' ? 0.12 : 0;
      if (dr < 2) {
        const p = clamp(0.98 - Math.max(0, 2.4 - near.d) * 0.23 - Math.max(0, dr - 0.6) * 0.15 - Math.max(0, f.T - 1.1) * 0.2 - mine, 0.12, 0.96);
        if (Math.random() < p) {
          this.pass = null; this.carrier = r; this.runT = this.t; r.vx *= 0.55; r.vy *= 0.55; this.caught = true; r.y = Math.min(r.y, 119.4);
          this.holdBall(); this.emit('catch');
          return;
        }
        if (near.d < 1.5 && Math.random() < 0.11 + mine) return this.intercept(near.p);
        return this.incomplete(near.d < 1.8 ? 'Broken up' : 'Dropped');
      }
      if (near.d < 1.5 && Math.random() < 0.22) return this.intercept(near.p);
      this.incomplete('Incomplete');
    }
    intercept(d) {
      this.pass = null; this.carrier = d; this.side = 'd'; this.int = true;
      this.offs.forEach((o) => { o.eng = null; o.beat = 0; o.tk = 0.3; });
      this.defs.forEach((o) => (o.eng = null));
      this.ctl = null;
      this.emit('int');
    }
    incomplete(why) {
      this.ball.z = 0.2; this.pass = null;
      this.finish({ type: 'incomplete', y: this.los, text: why });
    }
    checkCarrier(dt) {
      const c = this.carrier;
      if (!c) return;
      const o = this.side === 'o';
      if (o && c.y >= GOAL) return this.finish({ type: 'td', y: c.y });
      if (!o && c.y <= OWN_GOAL) return this.finish({ type: 'td', y: c.y });
      if (c.x < 0 || c.x > WIDTH || c.y > 120 || c.y < 0) {
        return this.finish({ type: o && c === this.qb && !this.handedOff && c.y < this.los ? 'sack' : 'oob', y: c.y, oob: true });
      }
      for (const d of o ? this.defs : this.offs) {
        if (d.down || d.stun > 0 || d.tk > 0) continue;
        const reach = d.dive > 0 ? 1.6 : 1.2;
        const q = dist(d, c);
        if (q > reach) continue;
        if (d.eng) { if (q > 0.95 || Math.random() > dt * 1.6) continue; }
        d.tk = 0.45;
        let p = 0.83 + (d.dive > 0 ? 0.04 : 0) - (c.role === 'rb' ? 0.07 : 0);
        if (c.spin > 0) p = 0.5;
        if (c === this.qb && c.y < this.los) p = 0.75;
        if (Math.random() < p) {
          c.down = true; d.down = true; c.fall = d.fall = this.t;
          const sack = o && c === this.qb && c.y < this.los && this.off.type === 'pass';
          const fumble = Math.random() < (sack ? 0.05 : 0.012);
          this.emit('hit');
          return this.finish({ type: sack ? 'sack' : 'tackle', y: c.y, fumble });
        }
        d.stun = 0.95; c.vx *= 0.6; c.vy *= 0.6;
        this.emit('broken');
      }
      // Dives that miss leave the defender on the ground for a moment.
      for (const d of this.all) if (d.lunged && d.dive <= 0) { d.lunged = false; d.stun = Math.max(d.stun, 0.7); }
    }
    finish(r) {
      if (this.phase === 'dead') return;
      this.phase = 'dead';
      const turnover = this.side === 'd' || !!r.fumble;
      this.result = {
        ...r, turnover, int: !!this.int, x: clamp(this.ball.x, 0, WIDTH), time: this.t, los: this.los,
        passing: this.off.type === 'pass' && !!this.caught, run: this.off.type === 'run' || (!this.caught && r.type !== 'incomplete' && r.type !== 'sack' && !this.int),
        side: this.side,
      };
      this.emit('whistle');
    }
  }

  // ---------------------------------------------------------------- kicks
  // aim is -1..1 (0 = straight), power is 0..1.
  function resolveKick(los, aim, power) {
    const D = 127 - los; // the ball is spotted 7 yards back, posts are on the back line
    const R = 68 * power;
    const u = D / Math.max(R, 1);
    const z = u < 1 ? R * u * (1 - u) : 0;
    const side = aim * D * 0.22;
    const good = z > 3.33 && Math.abs(side) < 3.08;
    return { good, D, R, why: good ? '' : z <= 3.33 ? 'Short' : side < 0 ? 'Wide left' : 'Wide right' };
  }

  // ---------------------------------------------------------------- game rules
  class Game {
    // Team 0 is the player, team 1 the computer.
    constructor({ quarter = 180, first = 0 } = {}) {
      this.len = quarter;
      this.clock = quarter;
      this.q = 1;
      this.score = [0, 0];
      this.byQ = [[], []];
      this.first = first;
      this.timeouts = [3, 3];
      this.stats = [0, 1].map(() => ({ pass: 0, rush: 0, plays: 0, first: 0, turnovers: 0, sacks: 0 }));
      this.over = false;
      this.running = false; // does the clock run before the next snap?
      this.pat = null;
      this.kickoff(first);
    }
    kickoff(to, at = 30) { this.poss = to; this.fresh(at); this.running = false; this.ballX = WIDTH / 2; }
    fresh(at) { this.ballOn = clamp(at, 1, 99); this.down = 1; this.toGo = Math.min(10, 100 - this.ballOn); }
    get los() { return this.pat === null ? this.ballOn + 10 : 108; }
    add(team, pts) {
      this.score[team] += pts;
      const row = this.byQ[team], i = Math.min(this.q, 5) - 1;
      row[i] = (row[i] || 0) + pts;
      if (this.q > 4) this.over = true;
    }
    tick(dt) { if (this.pat === null) this.clock = Math.max(0, this.clock - dt); }
    late() { return this.clock < 60 && (this.q === 2 || this.q >= 4); }
    runoff() {
      if (!this.running) return;
      const lead = this.score[this.poss] - this.score[1 - this.poss];
      const cost = this.late() ? (lead > 0 ? 20 : 6) : 13;
      this.clock = Math.max(0, this.clock - cost);
      this.running = false;
    }
    timeout(team) {
      if (!this.running || this.timeouts[team] < 1) return false;
      this.timeouts[team]--; this.running = false;
      return true;
    }
    // Moves to the next quarter when time is out. Call before each new play.
    advance() {
      if (this.over || this.pat !== null || this.clock > 0) return null;
      if (this.q >= 4) {
        if (this.score[0] !== this.score[1]) { this.over = true; return 'final'; }
        this.q++; this.clock = this.len; this.timeouts = [2, 2];
        this.kickoff(this.q % 2 ? this.first : 1 - this.first);
        return 'overtime';
      }
      this.q++; this.clock = this.len; this.running = false;
      if (this.q === 3) { this.timeouts = [3, 3]; this.kickoff(1 - this.first); return 'half'; }
      return 'quarter';
    }
    // Applies a finished Play. Returns { title, detail, good } where good is the team it helped.
    apply(r) {
      const o = this.poss, d = 1 - o, st = this.stats[o];
      const gain = Math.round(clamp(r.y, 0, GOAL) - r.los);
      this.ballX = clamp(r.x, 23, 30.3);
      if (this.pat !== null) {
        const ok = r.type === 'td' && r.side === 'o', back = r.type === 'td' && r.side === 'd';
        this.pat = null;
        if (ok) this.add(o, 2);
        if (back) this.add(d, 2);
        this.kickoff(d);
        return { title: ok ? 'Two points' : back ? 'Returned for two' : 'No good', detail: ok ? 'The conversion is in.' : 'The two-point try fails.', good: ok ? o : d };
      }
      st.plays++;
      if (r.type === 'sack') { st.pass += gain; this.stats[d].sacks++; }
      else if (r.passing) st.pass += gain;
      else if (r.run) st.rush += gain;
      const yards = (n) => `${Math.abs(n)} yard${Math.abs(n) === 1 ? '' : 's'}`;
      if (r.type === 'td') {
        const team = r.side === 'o' ? o : d;
        if (r.side === 'd') st.turnovers++;
        this.add(team, 6);
        this.poss = team; this.pat = team; this.running = false;
        return { title: 'Touchdown', detail: r.side === 'd' ? 'Intercepted and taken all the way back.' : `${yards(gain)} ${r.passing ? 'through the air' : 'on the ground'}.`, good: team, big: true };
      }
      if (r.turnover) {
        st.turnovers++;
        this.poss = d; this.running = false;
        this.fresh(r.y >= GOAL ? 20 : 110 - r.y);
        return { title: r.int ? 'Intercepted' : 'Fumble', detail: r.int ? 'The defense takes over.' : 'The defense falls on it.', good: d, big: true };
      }
      if (r.type !== 'incomplete' && r.y <= OWN_GOAL) {
        this.add(d, 2); this.kickoff(d, 40);
        return { title: 'Safety', detail: 'Down in the end zone for two points.', good: d, big: true };
      }
      this.running = r.type !== 'incomplete' && !r.oob;
      const spot = r.type === 'incomplete' ? this.ballOn : clamp(r.y - 10, 1, 99);
      const moved = spot - this.ballOn;
      this.ballOn = spot; this.toGo -= moved;
      if (this.toGo <= 0) {
        st.first++; this.fresh(spot);
        return { title: gain >= 20 ? 'Big gain' : 'First down', detail: `Gain of ${yards(gain)}.`, good: o };
      }
      this.down++;
      const text = r.type === 'incomplete' ? r.text : r.type === 'sack' ? 'Sacked' : gain > 0 ? `Gain of ${gain}` : gain < 0 ? `Loss of ${-gain}` : 'No gain';
      if (this.down > 4) {
        this.poss = d; this.running = false; this.fresh(100 - spot);
        return { title: 'Turnover on downs', detail: `${text}.`, good: d, big: true };
      }
      return { title: text, detail: r.type === 'sack' ? `Loss of ${yards(gain)}.` : '', good: r.type === 'incomplete' || gain <= 2 ? d : o };
    }
    kickGoal(good) {
      const o = this.poss;
      if (this.pat !== null) {
        this.pat = null; if (good) this.add(o, 1);
        this.kickoff(1 - o);
        return;
      }
      this.clock = Math.max(0, this.clock - 5);
      if (good) { this.add(o, 3); this.kickoff(1 - o); }
      else { this.poss = 1 - o; this.fresh(Math.max(20, 100 - this.ballOn + 7)); this.running = false; }
    }
    // Returns net yards and whether it was a touchback.
    punt(power) {
      const yards = Math.round(26 + 24 * power + rand(-3, 3));
      const land = this.ballOn + yards;
      this.clock = Math.max(0, this.clock - 7);
      this.poss = 1 - this.poss; this.running = false;
      this.fresh(land >= 100 ? 20 : 100 - land);
      return { yards, touchback: land >= 100 };
    }
  }

  // ---------------------------------------------------------------- computer coach
  const byId = (list, id) => list.find((p) => p.id === id);
  function callOffense(g) {
    const me = g.poss, diff = g.score[me] - g.score[1 - me];
    const hurry = g.late() && diff <= 0;
    if (g.pat !== null) return { kind: diff === -2 && g.q >= 4 ? 'play' : 'fg', play: byId(OFFENSE, 'slants') };
    const fg = 117 - g.ballOn;
    const lastGasp = g.clock < 12 && (g.q === 2 || g.q >= 4);
    if (lastGasp && fg <= 57 && (g.q === 2 || diff >= -3 && diff <= 0)) return { kind: 'fg' };
    if (g.down === 4) {
      const desperate = g.q >= 4 && g.clock < 90 && diff < 0;
      if (desperate && (diff < -3 || fg > 57)) return { kind: 'play', play: byId(OFFENSE, g.toGo > 8 ? 'verts' : 'curls') };
      if (fg <= 53) return g.toGo <= 1 && Math.random() < 0.35 ? { kind: 'play', play: byId(OFFENSE, 'dive') } : { kind: 'fg' };
      if (g.toGo <= 2 && g.ballOn > 50 && Math.random() < 0.5) return { kind: 'play', play: byId(OFFENSE, 'dive') };
      return { kind: 'punt' };
    }
    const runs = ['dive', 'sweep', 'toss'], short = ['slants', 'curls', 'mesh'], deep = ['verts', 'action', 'mesh'];
    const pRun = hurry ? 0.05 : diff > 0 && g.q >= 4 && g.clock < 100 ? 0.8 : g.toGo <= 2 ? 0.6 : g.down === 3 ? 0.12 : 0.46;
    if (Math.random() < pRun) return { kind: 'play', play: byId(OFFENSE, pick(runs)) };
    return { kind: 'play', play: byId(OFFENSE, pick(g.toGo > 11 || Math.random() < 0.35 ? deep : short)) };
  }
  function callDefense(g) {
    const long = g.toGo >= 8 && g.down >= 2;
    const list = g.toGo <= 2 || g.pat !== null ? ['stuff', 'stuff', 'man', 'blitz'] : long ? ['cover3', 'cover2', 'man', 'cover3', 'blitz'] : ['cover2', 'cover3', 'man', 'man', 'stuff', 'blitz'];
    return byId(DEFENSE, pick(list));
  }
  const cpuKick = () => ({ aim: gauss() * 0.17, power: clamp(0.94 + gauss() * 0.04, 0.7, 1) });

  // Runs one full snap with the computer on both sides.
  function autoPlay(g) {
    const note = g.advance();
    if (g.over || note) return null;
    if (g.late() && g.score[g.poss] <= g.score[1 - g.poss]) g.timeout(g.poss);
    g.runoff();
    if (g.advance() || g.over) return null;
    const call = callOffense(g);
    if (call.kind === 'fg') { const k = cpuKick(); const r = resolveKick(g.pat !== null ? 95 : g.los, k.aim, k.power); g.kickGoal(r.good); return { kick: r }; }
    if (call.kind === 'punt') return { punt: g.punt(rand(0.6, 1)) };
    const p = new Play({ los: g.los, ballX: g.ballX, off: call.play, def: callDefense(g) });
    p.snap();
    while (p.phase !== 'dead') { p.step(1 / 60); g.tick(1 / 60); }
    const r = p.result;
    return { play: p, result: r, note: g.apply(r) };
  }

  const api = { WIDTH, GOAL, OFFENSE, DEFENSE, LINEUP_X, Play, Game, resolveKick, callOffense, callDefense, cpuKick, autoPlay, clamp, rand };
  if (typeof module !== 'undefined') module.exports = api;
  root.Sim = api;
})(typeof window !== 'undefined' ? window : globalThis);
