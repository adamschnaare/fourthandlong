// Draws one player: a small 3D skeleton, posed for what he is doing and flattened to the screen.
//
// Body points are [right, forward, up] in yards from the ground under his feet. Every pose is
// a target that the body eases toward, so moves run into each other instead of snapping.
(function (root) {
  const { Play, clamp } = root.Sim;
  const TAU = Math.PI * 2;
  const lerp = (a, b, k) => a + (b - a) * k;
  const smooth = (u) => u * u * (3 - 2 * u);
  const toward = (rate, dt) => 1 - Math.exp(-dt * rate);
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mix = (a, b, k) => a.map((x, i) => lerp(x, b[i], k));
  // Shortest signed turn from angle a to angle b.
  const turn = (a, b) => { const d = (b - a) % TAU; return d > Math.PI ? d - TAU : d < -Math.PI ? d + TAU : d; };

  // ---------------------------------------------------------------- poses
  // Hands (l*, r*) are measured from the middle of the shoulders. blade turns the body side-on
  // to where he is looking, step puts the left foot forward, wide spreads the feet.
  const hands = (l, r) => ({ lx: l[0], lf: l[1], lz: l[2], rx: r[0], rf: r[1], rz: r[2] });
  const both = (forward, up, apart = 0.12) => hands([-apart, forward, up], [apart, forward, up]);
  const STAND = { hip: 0.94, lean: 0, roll: 0, twist: 0, blade: 0, ...hands([-0.42, 0.08, -0.5], [0.42, 0.08, -0.5]), wide: 0.16, step: 0 };
  const PARTS = Object.keys(STAND);
  const pose = (o) => ({ ...STAND, ...o });
  const LINEMAN = pose({ ...hands([-0.25, 0.35, -0.5], [0.25, 0.4, -0.62]), hip: 0.62, lean: 0.75, wide: 0.27 });
  const SHOTGUN = pose({ ...both(0.42, -0.32), hip: 0.79, lean: 0.2, wide: 0.25 });
  const POCKET = pose({ ...hands([-0.02, 0.32, -0.2], [0.12, 0.3, -0.16]), hip: 0.84, wide: 0.24, blade: 0.95 });
  const HOLDER = pose({ ...both(0.5, -0.62), hip: 0.45, lean: 0.5, wide: 0.2 });
  const COCKED = pose({ ...hands([-0.3, 0.42, 0], [0.5, -0.22, 0.32]), twist: -0.45, blade: 1.15, lean: -0.1, wide: 0.26, hip: 0.82, step: 0.25 });
  const RELEASE = pose({ ...hands([-0.38, 0.05, -0.25], [0.22, 0.5, 0.5]), twist: 0.4, blade: 0.25, lean: 0.12, wide: 0.2, hip: 0.86, step: 1 });
  const FOLLOW = pose({ ...hands([-0.4, -0.12, -0.3], [-0.22, 0.42, -0.42]), twist: 0.75, lean: 0.34, wide: 0.18, hip: 0.82, step: 1 });
  const W = Play.WINDUP, THROW_END = 0.6;
  const THROW = [[-W, POCKET], [-W * 0.4, COCKED], [0, RELEASE], [0.15, FOLLOW], [0.32, FOLLOW], [THROW_END, STAND]];
  const KICKING = pose({ ...hands([-0.6, 0.35, -0.05], [0.5, -0.3, -0.3]), lean: -0.18, twist: 0.3 });

  // t is seconds from the moment the ball leaves the hand, negative while winding up.
  function throwPose(t) {
    let i = 0;
    while (i < THROW.length - 2 && t > THROW[i + 1][0]) i++;
    const [t0, a] = THROW[i], [t1, b] = THROW[i + 1], u = smooth(clamp((t - t0) / (t1 - t0), 0, 1));
    return Object.fromEntries(PARTS.map((k) => [k, lerp(a[k], b[k], u)]));
  }

  // ---------------------------------------------------------------- running
  // One leg's path through a stride at full sprint, as [time, forward, height] of the ankle.
  // It is on the ground only for the first quarter. The legs are half a stride apart, so
  // between one foot leaving and the other landing he is in the air.
  const GROUND = 0.26, STRIDE = 4; // STRIDE: yards covered by a left and a right step at full speed
  const LEG = [[0, 0.46, 0.09], [GROUND, -0.52, 0.13], [0.4, -0.62, 0.56], [0.55, -0.16, 0.66], [0.7, 0.36, 0.56], [0.85, 0.62, 0.32], [1, 0.46, 0.09]];
  const frac = (x) => x - Math.floor(x);
  function legAt(u) {
    let i = 0;
    while (u > LEG[i + 1][0]) i++;
    const a = LEG[i], b = LEG[i + 1], k = (u - a[0]) / (b[0] - a[0]);
    if (i === 0) return [lerp(a[1], b[1], k), lerp(a[2], b[2], k * k * k)]; // planted: steady sweep back, heel lifts last
    const before = LEG[i - 1], after = LEG[i + 2] || [1 + GROUND, -0.52, 0.09], len = b[0] - a[0];
    return [1, 2].map((n) => { // a smooth curve through the points
      const m0 = i === 1 ? (n === 1 ? -3 : 1) * len : ((b[n] - before[n]) / (b[0] - before[0])) * len, m1 = ((after[n] - a[n]) / (after[0] - a[0])) * len, k2 = k * k, k3 = k2 * k;
      return (2 * k3 - 3 * k2 + 1) * a[n] + (k3 - 2 * k2 + k) * m0 + (3 * k2 - 2 * k3) * b[n] + (k3 - k2) * m1;
    });
  }
  // How far the hips are above (in the air) or below (absorbing a landing) their usual height.
  function bounce(u) {
    const w = frac(u * 2), down = GROUND * 2;
    if (w < down) return -0.06 * Math.sin((w / down) * Math.PI);
    const k = (w - down) / (1 - down);
    return 0.24 * 4 * k * (1 - k);
  }

  // Works out what a player is doing: the pose to ease toward, where to face and where to look.
  function read(p, play, opt, S, run) {
    const live = play.phase === 'live', qb = p === play.qb, pass = play.pass, swing = Math.sin(S.stride);
    const face = (to) => Math.atan2(to.y - p.y, to.x - p.x);
    const act = { pose: null, face: p.face, look: null, twoHands: false, throwing: false, pocket: false, planted: false, running: false };
    if (opt.kick) {
      act.face = Math.PI / 2;
      act.pose = opt.kick.swing > -0.1 && opt.kick.swing < 0.6 ? { ...KICKING } : null;
      act.planted = !!act.pose;
      if (opt.kick.holdsBall && !act.pose) { act.pose = pose({ ...both(0.4, -0.35), lean: 0.1 }); act.twoHands = true; }
    } else if (opt.holder) {
      act.pose = { ...HOLDER }; act.face = Math.PI * 0.8; act.planted = true;
    } else if (opt.stance) {
      act.pose = { ...LINEMAN }; act.planted = true;
    } else if (qb && play.phase === 'pre') {
      act.pose = { ...SHOTGUN }; act.planted = true;
    } else if (qb && live && play.wind) {
      const r = play.rec[play.wind.i];
      S.aim = r ? face(r) : Math.PI / 2;
      act.pose = throwPose(-play.wind.t); act.throwing = true; act.twoHands = play.wind.t > W * 0.7;
    } else if (qb && S.thrown < THROW_END) {
      act.pose = throwPose(S.thrown); act.throwing = true;
    } else if (qb && live && play.t < SNAP) {
      act.pose = pose(both(0.5, -0.22, 0.1)); act.face = Math.PI / 2;
    } else if (qb && live && play.carrier === p && play.off.type === 'pass' && p.y < play.los + 0.3) {
      const open = play.rec.filter((r) => r.route), r = open[Math.floor(play.t / 0.6) % open.length];
      act.pocket = act.twoHands = true;
      act.pose = { ...POCKET };
      act.look = r ? face(r) : Math.PI / 2;
      act.face = Math.PI / 2 + clamp(turn(Math.PI / 2, act.look), -0.6, 0.6) * 0.5;
    } else if (qb && live && play.off.type === 'run' && play.t < 1.4) {
      const out = clamp(1.7 - Math.hypot(play.rb.x - p.x, play.rb.y - p.y) * 0.5, 0.25, 0.62);
      act.pose = pose({ ...hands([-0.05, out, -0.42], [0.1, out, -0.42]), lean: 0.2, hip: 0.8 });
      act.face = face(play.rb); act.twoHands = true;
    } else if (p.eng) {
      act.pose = pose({ ...hands([-0.2, 0.52, -0.02 + swing * 0.05], [0.2, 0.52, -0.02 - swing * 0.05]), hip: 0.78, lean: 0.3, wide: 0.25 });
    } else if (opt.reach || (pass && pass.target === p && pass.T - pass.t < 0.42)) {
      act.pose = pose(both(0.42, 0.12 + clamp((pass.T - pass.t) * 0.72, 0, 0.24)));
    }
    if (!act.pose) { // running or standing: elbows bend with speed, and a carrier tucks the ball
      const f = 0.08 + 0.02 * run, up = -0.5 + 0.2 * run;
      act.pose = pose(hands([-0.38, f, up], opt.ball ? [0.2, 0.24, -0.32] : [0.38, f, up]));
      act.running = true;
    }
    if (p.dive > 0) Object.assign(act.pose, both(0.3, 0.5, 0.2));
    if (p.stun > 0) Object.assign(act.pose, both(0.3, -0.15, 0.55), { lean: act.pose.lean + 0.4, hip: 0.74 });
    if (act.throwing) act.face = S.aim;
    if (act.throwing || act.pocket) act.face -= act.pose.blade;
    return act;
  }

  const SNAP = 0.24; // seconds the ball takes to reach the quarterback
  const bodies = new WeakMap();
  const newBody = (p) => ({ pose: { ...STAND }, yaw: p.face, head: 0, stride: p.phase, fall: 0, dive: 0, spin: 0, spinMax: 0, pump: 0, thrown: 9, pass: null, aim: 0, vx: 0, vy: 0 });

  // Moves the body a little closer to what the player is doing now.
  function animate(S, p, play, opt, dt) {
    const speed = Math.hypot(p.vx, p.vy), run = clamp(speed / 6.5, 0, 1);
    if (p === play.qb && play.pass && S.pass !== play.pass) {
      S.pass = play.pass; S.thrown = 0; S.aim = Math.atan2(play.pass.ty - p.y, play.pass.tx - p.x);
    } else S.thrown += dt;
    const act = read(p, play, opt, S, run), want = act.pose;

    S.yaw += turn(S.yaw, act.face) * toward(act.throwing ? 24 : 10, dt);
    const c = Math.cos(S.yaw), s = Math.sin(S.yaw), v = speed || 1;
    // Movement split into forward and sideways, so he backpedals and shuffles instead of always running ahead.
    S.ahead = speed > 0.1 ? (p.vx * c + p.vy * s) / v : 1;
    S.across = speed > 0.1 ? (p.vx * s - p.vy * c) / v : 0;
    if (!act.throwing && !act.planted && dt > 0) { // lean into speed and cuts
      const ax = (p.vx - S.vx) / dt, ay = (p.vy - S.vy) / dt;
      want.lean += 0.32 * S.ahead * run + clamp((ax * c + ay * s) * 0.007, -0.15, 0.15);
      want.roll = 0.16 * S.across * run + clamp((ax * s - ay * c) * 0.009, -0.25, 0.25);
    }
    S.vx = p.vx; S.vy = p.vy;
    const k = toward(act.throwing || opt.kick ? 38 : 15, dt);
    for (const n of PARTS) S.pose[n] += (want[n] - S.pose[n]) * k;
    const look = act.look ?? (act.throwing ? S.aim : S.yaw);
    S.head += (clamp(turn(S.yaw, look), -1.5, 1.5) - S.head) * toward(12, dt);
    S.shuffle = act.pocket ? 1 - run : 0; // quick feet while he waits
    S.stride += ((speed / lerp(1.7, STRIDE, run)) * TAU + S.shuffle * 9) * dt;
    S.pump += ((act.running ? run : 0) - S.pump) * toward(12, dt);
    S.fall += ((p.down ? 1 : 0) - S.fall) * toward(p.down ? 9 : 5, dt);
    S.dive += ((p.dive > 0 ? 1 : 0) - S.dive) * toward(14, dt);
    S.spinMax = p.spin > 0 ? Math.max(S.spinMax, p.spin) : 0;
    S.spin = p.spin > 0 ? (1 - p.spin / S.spinMax) * TAU : 0;
    S.run = run; S.twoHands = act.twoHands;
  }

  // The elbow or knee between two points, bending toward pole.
  function joint(a, b, len, pole) {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), h = Math.sqrt(Math.max(0, len * len - (d * d) / 4));
    return add(mix(a, b, 0.5), pole.map((x) => x * h));
  }

  // kit: { jersey, dark, trim, helmet, stripe, pants }
  // opt: { play, ring, ball, stance, reach, holder, kick, skin }
  function drawPlayer(p, kit, opt) {
    const at = this.toView(p), q = this.proj(at.x, at.y), play = opt.play;
    let S = bodies.get(p);
    if (!S) bodies.set(p, (S = newBody(p)));
    animate(S, p, play, opt, this.dt);
    if (q.d < 3 || q.x < -90 || q.x > this.w + 90) return;

    const g = this.g, s = q.s * 1.32; // drawn a little larger than life
    const o = { ...S.pose }, yaw = S.yaw + S.spin + (this.flip ? Math.PI : 0), c = Math.cos(yaw), n = Math.sin(yaw);
    // Arms drive against the legs: forward and up to the chin, back past the hip.
    const beat = Math.sin(S.stride) * S.pump, free = opt.ball ? 0.15 : 1;
    o.lf += beat * 0.4; o.lz += beat * 0.2; o.lx += Math.max(0, beat) * 0.14;
    o.rf -= beat * 0.4 * free; o.rz -= beat * 0.2 * free; o.rx += Math.min(0, beat) * 0.14 * free;
    o.twist -= beat * 0.24;
    // How much of the full sprint to use: none when standing, falling or diving, less when going sideways or back.
    const gait = S.run * (1 - S.fall) * (1 - S.dive), drive = gait * lerp(0.45, 1, clamp(S.ahead, 0, 1));
    const rightLeg = S.stride / TAU - 0.25, air = bounce(rightLeg) * drive * S.run;
    const depth = (a) => a[1] * n - a[0] * c;
    const flat = (a) => [a[0] * n + a[1] * c, a[2] + depth(a) * 0.3];
    const tc = Math.cos(o.twist), ts = Math.sin(o.twist);
    const twisted = (a) => [a[0] * tc - a[1] * ts, a[0] * ts + a[1] * tc, a[2]];
    const line = (a, b, width, color) => {
      const [x0, y0] = flat(a), [x1, y1] = flat(b);
      g.strokeStyle = color; g.lineWidth = width; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    };
    const oval = (x, y, a, b, color) => { g.fillStyle = color; g.beginPath(); g.ellipse(x, y, a, b, 0, 0, TAU); g.fill(); };

    oval(q.x - s * 0.35, q.y + s * 0.02, s * (0.75 + S.fall * 0.3) * (1 - Math.max(0, air)), s * 0.2 * (1 - Math.max(0, air)), 'rgba(12,40,16,.38)');
    if (opt.ring) {
      g.strokeStyle = opt.ring; g.lineWidth = Math.max(2, s * 0.09);
      g.beginPath(); g.ellipse(q.x, q.y, s * 0.72, s * 0.3, 0, 0, TAU); g.stroke();
    }
    g.save();
    g.translate(q.x, q.y);
    g.scale(s, -s); // one unit is a yard, up is positive
    const tip = Math.min(1, S.fall + S.dive * 0.75), way = c >= 0 ? 1 : -1;
    if (tip > 0.01) { g.translate(-0.6 * S.fall * way, 0.26 * tip); g.rotate(-way * tip * 1.46); }

    // Legs, farther one first
    const pelvis = [0, 0, o.hip + air + Math.abs(Math.sin(S.stride)) * 0.02 * S.shuffle];
    const legs = [-1, 1].map((L) => {
      const u = frac(rightLeg + (L > 0 ? 0 : 0.5)), [reach, height] = legAt(u), lift = (height - 0.09) * drive;
      const tap = Math.max(0, Math.cos(S.stride + (L > 0 ? 0 : Math.PI))) * 0.07 * S.shuffle;
      // A foot off the ground rises and falls with the body.
      const swing = clamp(Math.min(u - GROUND, 1 - u) / 0.12, 0, 1);
      let foot = [L * lerp(o.wide, 0.09, gait) + reach * gait * S.across, reach * gait * S.ahead + o.step * (L < 0 ? 0.42 : -0.16), 0.09 + lift + tap + Math.max(0, air) * swing];
      if (opt.kick && L > 0) { // the kicking leg swings through the ball and up
        const u = clamp((opt.kick.swing + 0.1) / 0.28, 0, 1), back = 1 - clamp((opt.kick.swing - 0.3) / 0.35, 0, 1);
        if (u > 0) foot = mix(foot, [0.05, lerp(-0.45, 0.72, smooth(u)), 0.12 + 0.75 * u * u], back);
      }
      const hip = add(pelvis, [L * 0.13, 0, 0]);
      // Toes hang down while the leg trails, and come level again for the landing.
      const point = clamp((lift - 0.03) * 3, 0, 1) * clamp(0.6 - reach, 0, 1);
      return { hip, knee: joint(hip, foot, 0.47, [L * 0.15, 0.95, 0.2]), foot, toe: [0, lerp(0.16, 0.05, point), lerp(-0.02, -0.15, point)] };
    }).sort((a, b) => depth(b.foot) - depth(a.foot));
    for (const { hip, knee, foot, toe } of legs) {
      line(hip, knee, 0.24, kit.pants);
      line(knee, mix(knee, foot, 0.35), 0.21, kit.pants);
      line(mix(knee, foot, 0.4), foot, 0.17, kit.jersey);
      line(foot, add(foot, toe), 0.13, '#1c1c1c');
    }

    const spine = [Math.sin(o.roll), Math.sin(o.lean), Math.cos(o.lean) * Math.cos(o.roll)];
    const up = (k) => add(pelvis, spine.map((x) => x * k)), chest = up(0.6);
    const arms = [-1, 1].map((L) => {
      const shoulder = add(chest, twisted([L * 0.36, 0, 0]));
      let hand = add(chest, twisted(L < 0 ? [o.lx, o.lf, o.lz] : [o.rx, o.rf, o.rz]));
      hand = mix(shoulder, hand, Math.min(1, 0.68 / (Math.hypot(...hand.map((x, i) => x - shoulder[i])) || 1)));
      const elbow = joint(shoulder, hand, 0.345, twisted([L * 0.75, -0.45, -0.5]));
      return { L, shoulder, elbow, hand, d: depth(elbow) + depth(hand) };
    });
    const snapping = p === play.qb && play.phase === 'live' && play.t < SNAP;
    const holding = opt.ball && !snapping;
    const drawArm = (a) => {
      line(a.shoulder, a.elbow, 0.2, kit.jersey);
      line(a.elbow, a.hand, 0.13, opt.skin);
      if (!holding || a.L < 0) return;
      const [x, y] = flat(S.twoHands ? mix(arms[0].hand, a.hand, 0.5) : a.hand);
      this.leather(x, y + 0.03, 0.2, S.twoHands ? 1.1 : 0.7);
    };
    arms.filter((a) => a.d > 0).forEach(drawArm);

    // Torso with pads
    const box = [add(pelvis, [-0.15, 0, 0.03]), add(pelvis, [0.15, 0, 0.03]), add(chest, twisted([0.32, 0, 0.02])), add(chest, twisted([-0.32, 0, 0.02]))].map(flat);
    g.beginPath(); box.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath();
    g.fillStyle = g.strokeStyle = kit.jersey; g.lineWidth = 0.24; g.fill(); g.stroke();
    g.save(); g.clip(); g.fillStyle = kit.dark; g.globalAlpha = 0.5;
    g.fillRect(box.reduce((t, [x]) => t + x / 4, -0.75), 0, 0.6, 2.4); g.restore();
    line(add(pelvis, [-0.17, 0, -0.03]), add(pelvis, [0.17, 0, -0.03]), 0.08, kit.trim);
    const wide = Math.abs(box[2][0] - box[3][0]) / 0.64;
    if (s > 22 && wide > 0.45) {
      const [x, y] = flat(up(0.38));
      g.save(); g.translate(x, y); g.scale(0.01 * wide, -0.01);
      g.fillStyle = kit.trim; g.font = '700 44px Graduate, Rockwell, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(p.num, 0, 0); g.restore();
    }
    arms.filter((a) => a.d <= 0).forEach(drawArm);

    // Helmet. away > 0: we see the back of it
    const side = Math.cos(yaw + S.head), away = Math.sin(yaw + S.head), [mx, hy] = flat(up(1.02)), hx = mx + side * 0.05;
    oval(hx, hy, 0.25, 0.265, kit.helmet);
    oval(hx - 0.09, hy - 0.03, 0.16, 0.22, 'rgba(0,0,0,.2)');
    oval(hx + 0.1, hy + 0.11, 0.06, 0.05, 'rgba(255,255,255,.5)');
    g.strokeStyle = kit.stripe; g.lineWidth = 0.07; g.beginPath(); g.moveTo(hx + side * 0.05, hy + 0.25);
    g.quadraticCurveTo(hx - side * 0.12, hy, hx - side * 0.1, hy - 0.22 * clamp(away, -0.2, 1)); g.stroke();
    const mask = clamp((0.5 - away) * 3, 0, 1); // fades in as he turns toward us
    if (mask > 0) {
      const fx = hx + side * 0.15;
      g.globalAlpha = mask;
      oval(fx, hy - 0.06, 0.13, 0.12, opt.skin);
      g.strokeStyle = '#e9e9e9'; g.lineWidth = 0.035;
      for (const k of [-0.05, -0.13]) { g.beginPath(); g.moveTo(fx - 0.14, hy + k); g.lineTo(fx + 0.14 + side * 0.05, hy + k); g.stroke(); }
    }
    g.restore();

    if (snapping && opt.ball) { // the snap, on its way back to him
      const u = play.t / SNAP;
      this.looseBall({ x: lerp(play.ballX, p.x, u), y: lerp(play.los, p.y + 0.4, u), z: 0.3 + u + Math.sin(u * Math.PI) * 0.25 }, 1.2);
    }
  }
  root.Renderer.prototype.player = drawPlayer;
})(window);
