// Draws the stadium, field, players and ball on a 2D canvas with a perspective camera.
//
// "View" coordinates are yards as the player sees them: vx rightward, vy away from the
// camera. When the player is on defense the whole field is turned around (flip).
(function (root) {
  const { WIDTH, clamp } = root.Sim;
  const TAU = Math.PI * 2;
  const CROWD = ['#f3e2c4', '#d9b48a', '#8c5a3c', '#ffffff', '#c9d3dc', '#3d4a5c'];

  class Renderer {
    constructor(canvas) {
      this.cv = canvas;
      this.g = canvas.getContext('2d');
      this.cam = { x: WIDTH / 2, y: 20, z: 9, tilt: 0.33 };
      this.flip = false;
      this.shiftY = 0;
      this.shift = 0; // pixels to slide the picture right, to clear the menu
      this.confetti = [];
      this.shake = 0;
      this.seats = this.makeSeats();
      this.resize();
    }
    resize() {
      const r = this.cv.getBoundingClientRect();
      this.dpr = Math.min(2, root.devicePixelRatio || 1);
      this.w = r.width || 800; this.h = r.height || 600;
      this.cv.width = Math.round(this.w * this.dpr);
      this.cv.height = Math.round(this.h * this.dpr);
      this.f = Math.min(this.h * 1.05, this.w * 0.78);
      // Narrow screens keep the camera further back so the wideouts stay in frame.
      this.back = clamp(16 * (1.12 / (this.w / this.h)) ** 0.4, 14.5, 23);
      // Tall windows tilt the camera down so the sky does not fill the screen.
      this.cam.tilt = clamp(Math.atan((this.h * 0.32) / this.f), 0.29, 0.63);
    }
    makeSeats() {
      const seats = [];
      const rnd = (n) => { const s = Math.sin(n * 127.1) * 43758.5; return s - Math.floor(s); };
      for (let row = 0; row < 11; row++) {
        for (let i = 0; i < 66; i++) seats.push({ end: true, a: -14 + i * 1.25 + rnd(i + row * 99) * 0.6, row, c: rnd(i * 3 + row * 17) });
        for (let i = 0; i < 70; i++) for (const s of [-1, 1]) seats.push({ s, a: i * 1.9 + rnd(i * 5 + row * 31 + s) * 0.9, row, c: rnd(i * 7 + row * 13 + s * 5) });
      }
      return seats;
    }

    toView(p) { return this.flip ? { x: WIDTH - p.x, y: 120 - p.y } : { x: p.x, y: p.y }; }
    // View point to screen. s is pixels per yard at that depth.
    proj(x, y, z = 0) {
      const c = this.cam, dx = x - c.x, dy = y - c.y, dz = z - c.z;
      const d = dy * this.ct - dz * this.st, up = dy * this.st + dz * this.ct;
      const s = this.f / Math.max(d, 0.1);
      return { x: this.w / 2 + this.shift + dx * s + this.sx, y: this.h * 0.54 - up * s + this.shiftY + this.sy, s, d };
    }
    screenOf(p, z = 0) { const v = this.toView(p); return this.proj(v.x, v.y, z); }

    follow(target, dt, snap) {
      const v = this.toView(target), c = this.cam;
      const tx = clamp(v.x, 10, WIDTH - 10) * 0.75 + (WIDTH / 2) * 0.25, ty = v.y - this.back;
      const k = snap ? 1 : Math.min(1, dt * 4);
      c.x += (tx - c.x) * k; c.y += (ty - c.y) * k;
      c.z += ((target.high || 9.2) - c.z) * k;
    }

    begin(dt) {
      this.dt = Math.min(dt, 0.05);
      const g = this.g;
      this.shake = Math.max(0, this.shake - dt * 2.5);
      this.sx = (Math.random() - 0.5) * this.shake * 14; this.sy = (Math.random() - 0.5) * this.shake * 14;
      this.ct = Math.cos(this.cam.tilt); this.st = Math.sin(this.cam.tilt);
      g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      g.lineJoin = g.lineCap = 'round';
    }

    quad(x0, x1, y0, y1, color, z = 0) {
      const near = this.cam.y + 2.2;
      if (y1 <= near) return;
      y0 = Math.max(y0, near);
      const a = this.proj(x0, y0, z), b = this.proj(x1, y0, z), c = this.proj(x1, y1, z), d = this.proj(x0, y1, z);
      const g = this.g;
      g.fillStyle = color; g.beginPath();
      g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.lineTo(c.x, c.y); g.lineTo(d.x, d.y); g.fill();
    }
    poly(points, color) {
      const g = this.g; g.fillStyle = color; g.beginPath();
      points.forEach((p, i) => { const q = this.proj(...p); i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y); });
      g.fill();
    }
    // Paints text flat on the grass, using the local slope of the projection.
    groundText(txt, x, y, size, color, turn = 0) {
      if (y < this.cam.y + 5) return;
      const o = this.proj(x, y), e = 0.5;
      const ca = Math.cos(turn), sa = Math.sin(turn);
      const r = this.proj(x + ca * e, y + sa * e), u = this.proj(x + sa * e, y - ca * e);
      const g = this.g, k = this.dpr / e / 20;
      g.save();
      g.setTransform((r.x - o.x) * k, (r.y - o.y) * k, (u.x - o.x) * k, (u.y - o.y) * k, o.x * this.dpr, o.y * this.dpr);
      g.fillStyle = color; g.font = `${size * 20}px Graduate, Rockwell, serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(txt, 0, 0);
      g.restore();
    }

    stadium(near, far, time, cheer) {
      const g = this.g, hor = this.proj(WIDTH / 2, this.cam.y + 5000).y;
      const sky = g.createLinearGradient(0, 0, 0, Math.max(hor, 10));
      sky.addColorStop(0, '#4f9bd0'); sky.addColorStop(1, '#ffd9a0');
      g.fillStyle = sky; g.fillRect(0, 0, this.w, this.h);
      const sun = this.proj(WIDTH / 2 + 700, this.cam.y + 1600, 330);
      g.fillStyle = 'rgba(255,244,205,.35)'; g.beginPath(); g.arc(sun.x, sun.y, this.f * 0.12, 0, TAU); g.fill();
      g.fillStyle = '#fff6d8'; g.beginPath(); g.arc(sun.x, sun.y, this.f * 0.06, 0, TAU); g.fill();
      // Far tree line
      g.fillStyle = '#c98b4e';
      for (let i = -14; i < 26; i++) {
        const q = this.proj(WIDTH / 2 + i * 26 - 150, 340, 10 + (i * 37 % 7));
        g.beginPath(); g.arc(q.x, q.y + q.s * 9, q.s * 17, 0, TAU); g.fill();
      }
      g.fillStyle = '#2f6b3a'; g.fillRect(0, this.proj(0, 132).y - 1, this.w, this.h);

      // Side stands, then the end stand
      const y0 = this.cam.y + 3, y1 = 134, B = 1.3, T = 13.5;
      for (const s of [-1, 1]) {
        const e = s < 0 ? -9 : WIDTH + 9, o = e + s * 24;
        this.poly([[o, y0, T], [o, y1, T], [e, y1, B], [e, y0, B]], '#6e6a74');
        this.poly([[e, y0, B], [e, y1, B], [e, y1, 0], [e, y0, 0]], s < 0 ? near.dark : near.main);
      }
      this.poly([[-33, 134, B], [WIDTH + 33, 134, B], [WIDTH + 33, 156, T], [-33, 156, T]], '#7b7680');
      this.poly([[-9, 133, 0], [WIDTH + 9, 133, 0], [WIDTH + 9, 133, B + 0.6], [-9, 133, B + 0.6]], far.main);
      const minY = this.cam.y + 6;
      for (const p of this.seats) {
        const t = (p.row + 0.6) / 11;
        const hop = cheer > 0 ? Math.abs(Math.sin(time * 9 + p.c * 20)) * 0.6 * cheer : 0;
        const z = B + (T - B) * t + 0.5 + hop;
        let q;
        if (p.end) q = this.proj(p.a, 134 + 22 * t, z);
        else { if (p.a < minY) continue; q = this.proj(p.s < 0 ? -9 - 24 * t : WIDTH + 9 + 24 * t, p.a, z); }
        if (q.x < -5 || q.x > this.w + 5 || q.y < -5) continue;
        g.fillStyle = p.c < 0.42 ? near.main : p.c < 0.55 ? far.main : CROWD[Math.floor(p.c * 97) % 6];
        const r = q.s * 0.8;
        g.fillRect(q.x - r / 2, q.y - r / 2, r, r * 1.15);
      }
    }

    field(near, far, marks) {
      const w = WIDTH, top = this.cam.y + 90;
      this.quad(-9, w + 9, -10, 133, '#3b7a3f');
      this.quad(-1.8, w + 1.8, -1.8, 121.8, '#f4f1e6');
      this.quad(0, w, 0, 10, near.main);
      this.quad(0, w, 110, 120, far.main);
      for (let i = 0; i < 20; i++) this.quad(0, w, 10 + i * 5, 15 + i * 5, i % 2 ? '#46934a' : '#3f8843');
      const line = 'rgba(255,255,255,.88)';
      for (let y = 10; y <= 110; y += 5) this.quad(0, w, y - 0.09, y + 0.09, y === 10 || y === 110 ? '#fff' : line);
      for (let y = 11; y < 110; y++) {
        if (y % 5 === 0 || y < this.cam.y || y > top) continue;
        for (const x of [0.4, 22.9, 29.8, w - 1]) this.quad(x, x + 0.6, y - 0.06, y + 0.06, line);
      }
      for (let y = 20; y <= 100; y += 10) {
        const n = String(50 - Math.abs(60 - y));
        this.groundText(n.split('').join(' '), 9.5, y, 2.5, line, -Math.PI / 2);
        this.groundText(n.split('').join(' '), w - 9.5, y, 2.5, line, Math.PI / 2);
      }
      this.groundText(far.nick.toUpperCase(), w / 2, 115, 6, far.trim);
      this.groundText(near.nick.toUpperCase(), w / 2, 5, 6, near.trim);
      if (marks) {
        this.quad(0, w, marks.los - 0.14, marks.los + 0.14, '#1f5fd0');
        if (marks.first > 10.1 && marks.first < 109.9) this.quad(0, w, marks.first - 0.16, marks.first + 0.16, '#ffd21f');
      }
    }
    post(y) {
      const g = this.g, c = WIDTH / 2, a = [[c, y + 1.5, 0], [c, y, 3.33]], up = 11;
      const seg = (p, q, wd) => {
        const A = this.proj(...p), B = this.proj(...q);
        g.strokeStyle = '#b98a00'; g.lineWidth = A.s * wd * 1.5; g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke();
        g.strokeStyle = '#ffd21f'; g.lineWidth = A.s * wd; g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke();
      };
      if (y < this.cam.y + 3) return;
      seg(a[0], a[1], 0.3);
      seg([c - 3.08, y, 3.33], [c + 3.08, y, 3.33], 0.2);
      for (const s of [-1, 1]) seg([c + s * 3.08, y, 3.33], [c + s * 3.08, y, up], 0.17);
    }

    // ---------------------------------------------------------------- ball and markers (players are in player.js)
    leather(x, y, r, a) {
      const g = this.g;
      g.save(); g.translate(x, y); g.rotate(a);
      g.fillStyle = '#7a3b16'; g.beginPath(); g.moveTo(-r, 0); g.quadraticCurveTo(0, r * 1.15, r, 0); g.quadraticCurveTo(0, -r * 1.15, -r, 0); g.fill();
      g.strokeStyle = '#fff'; g.lineWidth = r * 0.13; g.beginPath(); g.moveTo(-r * 0.35, r * 0.12); g.lineTo(r * 0.35, r * 0.12); g.stroke();
      g.restore();
    }
    // A thrown ball points along its path on screen, with a slight wobble.
    flyingBall(b, pass) {
      const u = Math.min(1, pass.t / pass.T), v = Math.min(1, u + 0.04), at = (k) => this.screenOf({ x: pass.x0 + (pass.tx - pass.x0) * k, y: pass.y0 + (pass.ty - pass.y0) * k }, 1.9 - 0.6 * k + 2 * pass.peak * k * (1 - k));
      const p = at(u - 0.04), q = at(v);
      this.looseBall(b, Math.atan2(q.y - p.y, q.x - p.x) + Math.sin(pass.t * 40) * 0.07);
    }
    looseBall(b, spin) {
      const v = this.toView(b), q = this.proj(v.x, v.y, b.z), sh = this.proj(v.x, v.y, 0), g = this.g;
      if (q.d < 2) return;
      g.fillStyle = 'rgba(12,40,16,.4)'; g.beginPath(); g.ellipse(sh.x, sh.y, sh.s * 0.3, sh.s * 0.1, 0, 0, TAU); g.fill();
      this.leather(q.x, q.y, Math.max(5, q.s * 0.38), spin);
    }
    target(p, color) {
      const v = this.toView(p), q = this.proj(v.x, v.y), g = this.g;
      g.strokeStyle = color; g.lineWidth = 3;
      g.beginPath(); g.ellipse(q.x, q.y, q.s * 1.1, q.s * 0.45, 0, 0, TAU); g.stroke();
    }
    // Receiver number above the head. Returns its screen spot so it can be tapped.
    badge(p, label, open) {
      const v = this.toView(p), q = this.proj(v.x, v.y, 3.5), g = this.g;
      const r = clamp(q.s * 0.62, 12, 19), x = clamp(q.x, r + 4, this.w - r - 4), y = Math.max(q.y, r + 74);
      g.fillStyle = open > 3.2 ? '#fff' : open > 1.9 ? '#ffd21f' : '#e0442e';
      g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
      g.strokeStyle = '#16241a'; g.lineWidth = 2; g.stroke();
      g.fillStyle = open > 1.9 ? '#16241a' : '#fff'; g.font = `${Math.round(r * 1.2)}px Graduate, Rockwell, serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, x, y + 1);
      return { x, y };
    }
    routes(play) {
      const g = this.g;
      play.rec.forEach((r) => {
        if (!r.route) return;
        const pts = [{ x: r.sx, y: r.sy }, ...play.routePts(r)];
        const d = play.routeDir(play.routePts(r), r), e = pts[pts.length - 1];
        if (r.route.end === 'go') pts.push({ x: clamp(e.x + d.x * 4, 1, WIDTH - 1), y: Math.min(e.y + d.y * 4, 119) });
        this.path(pts, 'rgba(255,255,255,.85)', r.route.end === 'go');
      });
      if (play.off.type === 'run') {
        const x = play.ballX + play.off.hole;
        this.path([{ x: play.rb.sx, y: play.rb.sy }, { x: play.ballX + play.off.hole * 0.4, y: play.los - 4 }, { x, y: play.los + 1 }, { x, y: play.los + 6 }], '#ffd21f', true);
      }
      g.setLineDash([]);
    }
    path(pts, color, arrow) {
      const g = this.g, q = pts.map((p) => this.screenOf(p));
      g.strokeStyle = g.fillStyle = color; g.lineWidth = 3; g.beginPath();
      q.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.stroke();
      const b = q[q.length - 1], a = q[q.length - 2];
      if (!arrow) { g.beginPath(); g.arc(b.x, b.y, 5, 0, TAU); g.fill(); return; }
      const t = Math.atan2(b.y - a.y, b.x - a.x); g.beginPath();
      g.moveTo(b.x + Math.cos(t) * 11, b.y + Math.sin(t) * 11);
      g.lineTo(b.x + Math.cos(t + 2.3) * 9, b.y + Math.sin(t + 2.3) * 9); g.lineTo(b.x + Math.cos(t - 2.3) * 9, b.y + Math.sin(t - 2.3) * 9); g.fill();
    }

    burst(colors) {
      for (let i = 0; i < 130; i++) this.confetti.push({ x: Math.random() * this.w, y: -Math.random() * this.h * 0.6, vx: (Math.random() - 0.5) * 60, vy: 90 + Math.random() * 130, r: Math.random() * 6, c: colors[i % colors.length], life: 4.5 });
    }
    drawConfetti(dt) {
      const g = this.g;
      this.confetti = this.confetti.filter((c) => (c.life -= dt) > 0 && c.y < this.h + 10);
      for (const c of this.confetti) {
        c.x += c.vx * dt; c.y += c.vy * dt; c.r += dt * 5;
        g.fillStyle = c.c; g.fillRect(c.x, c.y, 8, 8 * Math.abs(Math.sin(c.r)) + 1);
      }
    }
  }
  root.Renderer = Renderer;
})(window);
