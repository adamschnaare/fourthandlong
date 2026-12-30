// Game flow, input and interface. Rules live in sim.js, drawing in render.js.
{
  const { Sim, Sfx, Renderer } = window;
  const { Play, Game, OFFENSE, DEFENSE, GOAL, WIDTH, clamp } = Sim;
  const $ = (id) => document.getElementById(id);
  const STEP = 1 / 60;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const TEAMS = [
    { city: 'Duluth', nick: 'Freighters', ab: 'DUL', main: '#a8231c', dark: '#6d120d', trim: '#ffe9c9', helmet: '#a8231c', stripe: '#fff' },
    { city: 'Boise', nick: 'Bighorns', ab: 'BOI', main: '#1c4fa3', dark: '#0f2f68', trim: '#ffffff', helmet: '#e8e8e8', stripe: '#1c4fa3' },
    { city: 'El Paso', nick: 'Scorpions', ab: 'ELP', main: '#d9611a', dark: '#93390a', trim: '#1f1610', helmet: '#241a14', stripe: '#d9611a' },
    { city: 'Savannah', nick: 'Herons', ab: 'SAV', main: '#0c7c86', dark: '#064a51', trim: '#ffffff', helmet: '#0c7c86', stripe: '#ffd9a0' },
    { city: 'Tulsa', nick: 'Twisters', ab: 'TUL', main: '#5b2a86', dark: '#371555', trim: '#ffd95e', helmet: '#5b2a86', stripe: '#ffd95e' },
    { city: 'Portland', nick: 'Loggers', ab: 'PDX', main: '#24573a', dark: '#123421', trim: '#f7d774', helmet: '#f7d774', stripe: '#24573a' },
  ];
  // The opponent always wears white, so the two sides never look alike.
  const home = (t) => ({ jersey: t.main, dark: t.dark, trim: t.trim, helmet: t.helmet, stripe: t.stripe, pants: '#efe9da' });
  const away = (t) => ({ jersey: '#f6f3ea', dark: '#c4beb0', trim: t.main, helmet: t.helmet, stripe: t.stripe, pants: t.main });
  const LEVELS = [
    { speed: 0.97, react: 1.25, kick: 1.25 },
    { speed: 1.005, react: 1, kick: 1 },
    { speed: 1.04, react: 0.8, kick: 0.8 },
  ];
  const SKIN = ['#8a5a3a', '#5e3b26', '#e0ac86', '#6f4630', '#c98f66'];
  const KEYS = [
    ['Arrows or WASD', 'Move'],
    ['Space', 'Snap the ball. Spin as a runner. Dive as a defender.'],
    ['1 to 5', 'Throw to that receiver. Tap for a bullet, hold for a lob. You can also click the receiver.'],
    ['X', 'Throw the ball away'],
    ['Shift', 'Sprint'],
    ['Q', 'Switch defender'],
    ['P', 'Pause'],
    ['Touch', 'Drag on the left to move. Tap the field to snap and tap a receiver to throw.'],
    ['Badge colors', 'White is open, yellow is tight, red is covered.'],
  ];

  const R = new Renderer($('field'));
  let cfg = { you: 0, them: 1, level: 0, length: 180 };
  try { cfg = { ...cfg, ...JSON.parse(localStorage.getItem('fourth-and-long') || '{}') }; } catch (e) { /* storage is optional */ }
  if (!TEAMS[cfg.you] || !TEAMS[cfg.them] || cfg.you === cfg.them) { cfg.you = 0; cfg.them = 1; }

  let game = null, play = null, kick = null, mode = 'title', paused = false;
  let wait = 0, time = 0, cheer = 0, badges = [], after = null, touch = matchMedia('(pointer: coarse)').matches;
  const team = (i) => TEAMS[i === 0 ? cfg.you : cfg.them];

  // ---------------------------------------------------------------- input
  const held = new Set();
  const input = { action: false, swap: false, away: false, stick: { x: 0, y: 0 }, turbo: false, aim: null, release: null };
  const MOVE = { arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0], arrowup: [0, 1], w: [0, 1], arrowdown: [0, -1], s: [0, -1] };
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (mode === 'title' || mode === 'final') return;
    if (k === 'p' || k === 'escape') { if (!e.repeat) setPause(!paused); return; }
    if (paused) return;
    if (k === ' ' || MOVE[k]) e.preventDefault();
    if (e.repeat) return;
    held.add(k);
    Sfx.start();
    if (mode === 'call') {
      if (k >= '1' && k <= '9') $('cards').children[k - 1]?.click();
      return;
    }
    if (k === ' ') press();
    if (k === 'q') input.swap = true;
    if (k === 'x') input.away = true;
    if (k >= '1' && k <= '5' && play?.phase === 'live') input.aim = { i: k - 1, t: time, key: k };
  });
  addEventListener('keyup', (e) => {
    const k = e.key.toLowerCase();
    held.delete(k);
    if (input.aim?.key === k) releaseThrow();
  });
  addEventListener('blur', () => { held.clear(); input.aim = null; });
  document.addEventListener('visibilitychange', () => { if (document.hidden && !['title', 'final'].includes(mode)) setPause(true); });

  function press() {
    if (mode === 'kick') return kickPress();
    if (mode === 'result' && wait < 1.5) { wait = 0; return; }
    input.action = true;
  }
  function releaseThrow() {
    const a = input.aim; input.aim = null;
    if (a) input.release = { i: a.i, lob: time - a.t > 0.24 };
  }

  let stickId = null, stickAt = null, throwId = null;
  $('field').addEventListener('pointerdown', (e) => {
    Sfx.start();
    if (paused || !['play', 'kick', 'result'].includes(mode)) return;
    if (e.pointerType === 'touch' && !touch) { touch = true; refreshHint(); }
    if (mode !== 'play') return press();
    const user = game.poss === 0;
    if (user && play.phase === 'live' && play.off.type === 'pass' && play.carrier === play.qb) {
      let hit = null, best = 46;
      for (const b of badges) {
        const q = Math.min(Math.hypot(b.x - e.clientX, b.y - e.clientY), Math.hypot(b.px - e.clientX, b.py - e.clientY));
        if (q < best) { best = q; hit = b; }
      }
      if (hit) { throwId = e.pointerId; input.aim = { i: hit.i, t: time }; return; }
    }
    if (e.pointerType === 'touch' && e.clientX < R.w * 0.6 && (play.phase === 'live' || e.clientX < 170)) {
      stickId = e.pointerId; stickAt = { x: e.clientX, y: e.clientY };
      const s = $('stick').style; s.left = `${e.clientX - 58}px`; s.top = `${e.clientY - 58}px`; s.bottom = 'auto';
      return;
    }
    if (play.phase === 'pre' && user) press();
  });
  addEventListener('pointermove', (e) => {
    if (e.pointerId !== stickId) return;
    let x = (e.clientX - stickAt.x) / 48, y = (e.clientY - stickAt.y) / 48;
    const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; }
    input.stick = { x, y: -y };
    $('stick').firstElementChild.style.transform = `translate(${x * 40}px, ${y * 40}px)`;
  });
  const lift = (e) => {
    if (e.pointerId === throwId) { throwId = null; releaseThrow(); }
    if (e.pointerId === stickId) {
      stickId = null; input.stick = { x: 0, y: 0 };
      $('stick').removeAttribute('style'); $('stick').firstElementChild.removeAttribute('style');
    }
  };
  addEventListener('pointerup', lift);
  addEventListener('pointercancel', lift);
  $('bAct').addEventListener('pointerdown', (e) => { e.preventDefault(); press(); });
  $('bSwap').addEventListener('pointerdown', (e) => { e.preventDefault(); input.swap = true; });
  $('bTurbo').addEventListener('pointerdown', (e) => { e.preventDefault(); input.turbo = true; });
  for (const n of ['pointerup', 'pointercancel', 'pointerleave']) $('bTurbo').addEventListener(n, () => (input.turbo = false));

  function readInput() {
    let { x, y } = input.stick;
    for (const k of held) if (MOVE[k]) { x += MOVE[k][0]; y += MOVE[k][1]; }
    const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; }
    const s = R.flip ? -1 : 1;
    const out = { x: x * s, y: y * s, turbo: held.has('shift') || input.turbo, action: input.action, swap: input.swap };
    input.action = input.swap = false;
    return out;
  }

  // ---------------------------------------------------------------- interface
  const nth = (n) => ['1st', '2nd', '3rd', '4th'][n - 1] || 'OT';
  const mmss = (s) => { s = Math.ceil(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const spotText = () => {
    const b = Math.round(game.ballOn), own = team(game.poss).ab, opp = team(1 - game.poss).ab;
    return b === 50 ? 'Midfield' : b < 50 ? `${own} ${b}` : `${opp} ${100 - b}`;
  };
  const downText = () => {
    const goal = game.ballOn + game.toGo >= 99.5;
    return `${nth(game.down)} & ${goal ? 'goal' : Math.max(1, Math.round(game.toGo))}`;
  };
  function hud() {
    [0, 1].forEach((i) => {
      const el = $('t' + i), t = team(i);
      el.style.setProperty('--c', t.main); el.style.setProperty('--t', t.trim);
      el.children[0].textContent = t.ab; el.children[1].textContent = game.score[i];
      const n = game.timeouts[i], key = `${n}`;
      if (el.dataset.n !== key) { el.dataset.n = key; el.children[2].innerHTML = [0, 1, 2].map((k) => `<u class="${k < n ? '' : 'used'}"></u>`).join(''); }
      el.classList.toggle('ball', game.poss === i);
    });
    $('clock').textContent = mmss(game.clock);
    $('quarter').textContent = game.q > 4 ? 'Overtime' : `${nth(game.q)} quarter`;
    $('down').textContent = game.pat !== null ? 'Extra point' : downText();
    $('spot').textContent = game.pat !== null ? 'After touchdown' : `Ball on ${spotText()}`;
  }
  function banner(title, detail, who, big) {
    const b = $('banner'), t = who === undefined || who === null ? null : team(who);
    b.hidden = true; void b.offsetWidth;
    b.children[0].textContent = title; b.children[1].textContent = detail || '';
    b.style.setProperty('--c', t ? t.main : ''); b.style.setProperty('--t', t ? t.trim : '');
    if (!t) { b.style.removeProperty('--c'); b.style.removeProperty('--t'); }
    b.classList.toggle('big', !!big); b.hidden = false;
  }
  function refreshHint() {
    let t = '';
    if (mode === 'play' && play) {
      const mine = game.poss === 0;
      if (play.phase === 'pre') t = mine ? (touch ? 'Tap the field to snap' : 'Press Space to snap') : touch ? 'Switch picks your defender' : 'Q picks your defender';
      else if (play.phase === 'live') {
        if (mine && play.side === 'o') {
          if (play.canThrow()) t = touch ? 'Tap a numbered receiver. Hold for a lob' : '1 to 5 or click to throw. Hold for a lob';
          else if (!play.pass && play.carrier && play.carrier !== play.qb) t = touch ? '' : 'Shift to sprint, Space to spin';
        } else if (!mine && play.side === 'o') t = touch ? '' : 'Shift to sprint, Space to dive, Q to switch';
      }
    } else if (mode === 'kick' && kick.user && kick.stage !== 'fly') {
      t = `${touch ? 'Tap' : 'Press Space'} to set the ${kick.stage === 'aim' ? 'direction' : 'power'}`;
    }
    const h = $('hint');
    if (h.textContent !== t) h.textContent = t;
    h.hidden = !t;
    document.body.classList.toggle('touch', touch);
    const live = mode === 'play' && !paused;
    $('touch').hidden = !(touch && live);
    $('stamina').hidden = !(live && play?.phase === 'live');
    if (live) {
      $('stamina').firstElementChild.style.transform = `scaleX(${play.stamina})`;
      const off = game.poss === 0 ? play.side === 'o' : play.side === 'd';
      const label = play.phase === 'pre' && game.poss === 0 ? 'Snap' : off ? 'Spin' : 'Dive';
      if ($('bAct').textContent !== label) $('bAct').textContent = label;
      $('bSwap').hidden = off;
    }
  }

  const art = (p) => {
    let s = '';
    const X = (x) => 60 + x * 2.7, Y = (y) => 44 - y * 2;
    const starts = Sim.LINEUP_X.map((x) => [x, 0]).concat([[p.hole < 0 ? 2.2 : -2.2, -5]]);
    if (p.type === 'run') {
      s += `<path d="M${X(starts[4][0])} ${Y(-5)}Q${X(p.hole)} ${Y(-4)} ${X(p.hole)} ${Y(7)}" stroke="#ffd21f" marker-end="url(#ah)"/>`;
    } else p.routes.forEach((r, i) => {
      if (!r) return;
      const [sx, sy] = starts[i], inw = sx < 0 ? 1 : -1;
      const pts = r.pts.map(([a, b]) => [X(sx + a * inw), Math.max(6, Y(sy + b))]);
      s += `<polyline points="${[[X(sx), Y(sy)], ...pts].map((q) => q.join()).join(' ')}" ${r.end === 'go' ? 'marker-end="url(#ah)"' : ''}/>`;
    });
    const dots = [...starts, [0, -4.5], [-3, 0], [-1.5, 0], [0, 0], [1.5, 0], [3, 0]].map(([x, y]) => `<circle cx="${X(x)}" cy="${Y(y)}" r="1.9" fill="#fff" stroke="none"/>`).join('');
    return `<svg viewBox="0 0 120 60" aria-hidden="true"><defs><marker id="ah" viewBox="0 0 6 6" refX="3" refY="3" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0L6 3L0 6z" fill="#ffd21f"/></marker></defs><path d="M0 45.5H120" stroke="#fff" stroke-opacity=".5"/><g fill="none" stroke="#fff" stroke-width="1.5">${s}</g>${dots}</svg>`;
  };
  const defArt = (id) => {
    const blob = (x, y, w, h) => `<ellipse cx="${x}" cy="${y}" rx="${w}" ry="${h}" fill="#fff" fill-opacity=".28"/>`;
    const down = (x, y, l) => `<path d="M${x} ${y}v${l}" stroke="#ffd21f" stroke-width="1.6" marker-end="url(#ah)"/>`;
    const dots = (l) => l.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.2" fill="#fff"/>`).join('');
    const line = [48, 56, 64, 72].map((x) => [x, 42]);
    const rush = line.map(([x, y]) => down(x, y, 8)).join('');
    const body = {
      cover2: blob(32, 11, 26, 9) + blob(88, 11, 26, 9) + [14, 37, 60, 83, 106].map((x) => blob(x, 30, 11, 7)).join('') + dots([[32, 11], [88, 11], [14, 30], [37, 30], [60, 27], [83, 30], [106, 30]]),
      cover3: [20, 60, 100].map((x) => blob(x, 11, 19, 9)).join('') + [22, 47, 73, 98].map((x) => blob(x, 30, 12, 7)).join('') + dots([[20, 11], [60, 9], [100, 11], [22, 30], [47, 30], [73, 30], [98, 30]]),
      man: blob(32, 10, 24, 8) + blob(88, 10, 24, 8) + dots([[32, 10], [88, 10], [14, 36], [33, 36], [52, 30], [76, 32], [106, 36]]),
      blitz: blob(60, 10, 22, 8) + down(44, 32, 16) + down(76, 32, 16) + dots([[60, 10], [14, 38], [33, 38], [44, 32], [76, 32], [88, 34], [106, 38]]),
      stuff: down(50, 32, 5) + down(70, 32, 5) + down(38, 26, 8) + dots([[60, 22], [38, 26], [50, 32], [70, 32], [14, 36], [33, 38], [106, 36]]),
    }[id];
    return `<svg viewBox="0 0 120 60" aria-hidden="true"><path d="M0 48H120" stroke="#fff" stroke-opacity=".5"/>${body}${rush}${dots(line)}</svg>`;
  };

  function show(id) {
    for (const s of ['title', 'paused', 'final', 'call']) $(s).hidden = s !== id;
    $('hud').hidden = id === 'title' || id === 'final';
  }
  function buttons(list) {
    const x = $('extras'); x.textContent = '';
    for (const [label, fn, hot] of list) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; if (hot) b.className = 'hot';
      b.onclick = () => { Sfx.play('click'); b.blur(); fn(); };
      x.append(b);
    }
  }

  // ---------------------------------------------------------------- flow
  function newGame() {
    Sfx.start();
    game = new Game({ quarter: +cfg.length, first: 0 });
    paused = false;
    callScreen();
    banner('You get the ball first', `${team(0).city} ${team(0).nick} against ${team(1).city} ${team(1).nick}`, 0);
    clearTimeout(newGame.t); newGame.t = setTimeout(() => mode === 'call' && ($('banner').hidden = true), 2400);
  }
  // Decides what happens next: a quarter break, a try, a new play call or the end.
  function next() {
    $('banner').hidden = true;
    const note = game.advance();
    if (game.over) return finalScreen();
    if (note) {
      hud();
      const text = { quarter: [`${nth(game.q)} quarter`, ''], half: ['Second half', `${team(game.poss).nick} ball`], overtime: ['Overtime', 'Next score wins'] }[note];
      banner(text[0], text[1]);
      return pauseFor(1.8, next);
    }
    if (game.pat === 1 || (game.poss === 1 && game.pat === null)) {
      const c = Sim.callOffense(game);
      if (c.kind === 'fg') return startKick('fg', false);
      if (c.kind === 'punt') { game.runoff(); return game.clock <= 0 ? next() : startKick('punt', false); }
      return callScreen(c.play);
    }
    callScreen();
  }
  function pauseFor(sec, fn) { mode = 'result'; wait = sec; after = fn; refreshHint(); }

  function callScreen(cpuPlay) {
    mode = 'call'; kick = null;
    const mine = game.poss === 0, two = game.pat !== null;
    R.flip = !mine;
    lineUp(OFFENSE[0], DEFENSE[0]);
    hud(); show('call');
    const list = mine ? OFFENSE : DEFENSE;
    $('callTitle').textContent = two ? 'Kick for one, or go for two' : mine ? `Call a play: ${downText()}` : `Set the defense: ${downText()}`;
    $('cards').style.setProperty('--n', mine ? 4 : R.w < 640 ? 3 : 5);
    $('cards').innerHTML = list.map((p) => `<button type="button">${mine ? art(p) : defArt(p.id)}<b>${p.name}</b><span>${p.tip}</span></button>`).join('');
    [...$('cards').children].forEach((b, i) => {
      b.onclick = () => {
        Sfx.start(); Sfx.play('click'); b.blur();
        begin(mine ? list[i] : cpuPlay, mine ? Sim.callDefense(game) : list[i]);
      };
    });
    const x = [];
    if (two) x.push(['Kick extra point', () => startKick('fg', true), true]);
    else if (mine) {
      const d = 117 - Math.round(game.ballOn);
      if (d <= 64) x.push([`Field goal, ${d} yards`, () => { game.runoff(); game.clock <= 0 ? next() : startKick('fg', true); }, game.down === 4]);
      if (game.down === 4) x.push(['Punt', () => { game.runoff(); game.clock <= 0 ? next() : startKick('punt', true); }, d > 57]);
    } else x.push(['Skip to my ball', skipDrive]);
    if (!two && game.running && game.timeouts[0] > 0) x.push([`Timeout, ${game.timeouts[0]} left`, () => { if (game.timeout(0)) { hud(); callScreen(cpuPlay); } }]);
    buttons(x);
    refreshHint();
  }
  function lineUp(off, def) {
    const L = LEVELS[cfg.level], mine = game.poss === 0;
    play = new Play({
      los: game.los, ballX: game.ballX, off, def, user: mine ? 'o' : 'd',
      offMul: mine ? 1 : L.speed, defMul: mine ? L.speed : 1, offReact: mine ? 1 : L.react, defReact: mine ? L.react : 1,
    });
    // Possession can change the instant a play ends, so the play remembers who ran it.
    play.owner = game.poss;
    play.first = game.pat !== null ? 200 : game.los + game.toGo;
  }
  function begin(off, def) {
    if (game.poss === 1 && game.late() && game.score[1] <= game.score[0]) game.timeout(1);
    game.runoff();
    if (game.clock <= 0 && game.pat === null) return next();
    $('banner').hidden = true;
    show(null); lineUp(off, def);
    input.action = input.swap = input.away = false; input.aim = input.release = null;
    mode = 'play'; hud(); refreshHint();
  }
  function finishPlay() {
    const before = [...game.score], r = play.result;
    const n = game.apply(r);
    hud();
    banner(n.title, n.detail, n.good, n.big);
    const swing = [0, 1].find((i) => game.score[i] > before[i]);
    if (swing !== undefined) celebrate(swing);
    else if (n.big || n.title === 'Big gain') { Sfx.cheer(n.good === 0 ? 0.9 : 0.3); cheer = n.good === 0 ? 1 : 0; }
    pauseFor(n.big ? 3 : 2, next);
  }
  function celebrate(who) {
    Sfx.cheer(who === 0 ? 1 : 0.35);
    if (who === 0) { Sfx.play('fanfare'); cheer = 2.5; if (!calm) R.burst([team(0).main, team(0).trim, '#fff']); }
  }
  function skipDrive() {
    const s = [...game.score], q = game.q;
    let guard = 0;
    do { Sim.autoPlay(game); } while (!game.over && (game.poss === 1 || (game.pat !== null && game.pat !== 0)) && guard++ < 200);
    hud(); show(null);
    const them = game.score[1] - s[1], us = game.score[0] - s[0];
    const t = them ? `${team(1).nick} score ${them}` : us ? `Your defense scores ${us}` : 'Your ball';
    banner(t, game.over ? '' : `${game.q !== q ? `Now in the ${game.q > 4 ? 'overtime' : nth(game.q) + ' quarter'}. ` : ''}${mmss(game.clock)} left.`, them ? 1 : 0);
    pauseFor(2.2, next);
  }

  // ---------------------------------------------------------------- kicking
  function startKick(kind, user) {
    const los = game.pat !== null ? 95 : game.los;
    $('banner').hidden = true;
    show(null); hud();
    R.flip = false;
    play = new Play({ los, ballX: WIDTH / 2, off: OFFENSE[0], def: DEFENSE[4], user: null });
    play.owner = game.poss;
    const back = kind === 'punt' ? 13 : 7;
    const k = play.qb; k.x = play.ballX - 1.6; k.y = los - back - 2.4; k.num = 3;
    play.rb.x = play.ballX + 0.5; play.rb.y = los - back + (kind === 'punt' ? 6 : 0.1); // the holder, or a punt protector
    play.rec.slice(0, 4).forEach((r, i) => { r.x = play.ballX + [-6.8, -5.1, 5.1, 6.8][i]; r.y = los - 1; });
    play.defs.slice(4).forEach((d, i) => { d.x = play.ballX + (i - 3) * 2.4; d.y = los + 2.2; });
    kick = { kind, user, stage: 'aim', t: 0, los, back, aim: 0, power: 0, ball: { x: play.ballX, y: los - back, z: 0.3 } };
    if (kind === 'punt') kick.stage = 'power';
    if (!user) {
      const c = Sim.cpuKick();
      kick.aim = c.aim * LEVELS[cfg.level].kick; kick.power = kind === 'punt' ? Sim.rand(0.6, 1) : c.power;
      kick.stage = 'wait';
      banner(kind === 'punt' ? 'Punt' : game.pat !== null ? 'Extra point try' : `${127 - Math.round(los)} yard field goal try`, '', 1);
    }
    mode = 'kick'; refreshHint();
  }
  const kickAim = () => Math.sin(kick.t * (2.3 + (127 - kick.los) * 0.025));
  const kickPower = () => 1 - Math.abs(((kick.t * 0.95) % 2) - 1);
  function kickPress() {
    if (!kick.user) return;
    if (kick.stage === 'aim') { kick.aim = kickAim(); kick.stage = 'power'; kick.t = 0; Sfx.play('click'); }
    else if (kick.stage === 'power' && kick.t > 0.15) { kick.power = kickPower(); runUp(); }
    refreshHint();
  }
  const RUN_UP = 0.45; // seconds from the last press to the foot meeting the ball
  function runUp() {
    kick.stage = 'run'; kick.t = 0; $('banner').hidden = true;
    kick.start = { x: play.qb.x, y: play.qb.y };
  }
  function launchKick() {
    kick.stage = 'fly'; kick.t = 0; Sfx.play('kick');
    kick.from = { ...kick.ball };
    if (kick.kind === 'punt') {
      kick.net = game.punt(kick.power);
      kick.dist = kick.net.yards + kick.back; kick.peak = 17; kick.dur = 2.6; kick.side = 0;
    } else {
      kick.res = Sim.resolveKick(kick.los, kick.aim, kick.power);
      kick.dist = Math.max(8, kick.res.R); kick.peak = kick.dist / 4; kick.dur = 1.1 + kick.dist / 45; kick.side = kick.aim * kick.dist * 0.22;
    }
  }
  function stepKick(dt) {
    kick.t += dt;
    const k = play.qb;
    if (kick.stage === 'wait' && kick.t > 1.1) runUp();
    if (kick.stage === 'run') {
      const spot = { x: play.ballX - 0.35, y: kick.los - kick.back - 0.45 }, u = Math.min(1, kick.t / RUN_UP);
      k.x = kick.start.x + (spot.x - kick.start.x) * u; k.y = kick.start.y + (spot.y - kick.start.y) * u;
      k.vx = (spot.x - kick.start.x) / RUN_UP; k.vy = (spot.y - kick.start.y) / RUN_UP;
      if (u >= 1) launchKick();
      return;
    }
    if (kick.stage !== 'fly') return;
    k.vx *= 1 - 7 * dt; k.vy *= 1 - 7 * dt; k.x += k.vx * dt; k.y += k.vy * dt;
    const u = Math.min(1, kick.t / kick.dur);
    kick.ball = { x: kick.from.x + kick.side * u, y: kick.from.y + kick.dist * u, z: 0.3 + 4 * kick.peak * u * (1 - u) };
    if (u < 1) return;
    kick.stage = 'done';
    if (kick.kind === 'punt') {
      banner(`${kick.net.yards} yard punt`, kick.net.touchback ? 'Touchback.' : 'Fair catch.', game.poss);
    } else {
      const who = game.poss, was = game.pat !== null;
      game.kickGoal(kick.res.good);
      if (kick.res.good) { celebrate(who); banner(was ? 'Extra point good' : 'It is good', '', who, !was); }
      else { banner('No good', `${kick.res.why}.`, 1 - who); Sfx.cheer(who === 1 ? 0.8 : 0.1); }
    }
    Sfx.play('whistle'); hud();
    pauseFor(2, next);
  }
  function drawMeter() {
    if (!kick.user || !['aim', 'power'].includes(kick.stage)) return;
    const g = R.g;
    if (kick.kind === 'fg') {
      const a = kick.stage === 'aim' ? kickAim() : kick.aim, D = 127 - kick.los;
      const p0 = R.proj(kick.ball.x, kick.ball.y, 0.2), p1 = R.proj(kick.ball.x + a * 14 * 0.45, kick.ball.y + 14, 0.2);
      g.strokeStyle = '#ffd21f'; g.lineWidth = 6; g.beginPath(); g.moveTo(p0.x, p0.y); g.lineTo(p1.x, p1.y); g.stroke();
      const w = Math.min(320, R.w - 60), x = R.w / 2 - w / 2, y = R.h * 0.8;
      g.fillStyle = 'rgba(35,20,11,.86)'; g.fillRect(x - 6, y - 6, w + 12, 30);
      const ok = Math.min(1, 3.08 / (D * 0.22)) * w; g.fillStyle = '#4fae55'; g.fillRect(R.w / 2 - ok / 2, y, ok, 18);
      g.fillStyle = '#fffdf6'; g.fillRect(R.w / 2 + a * w / 2 - 3, y - 6, 6, 30);
    }
    if (kick.stage === 'power') {
      const h = Math.min(230, R.h * 0.36), x = R.w / 2 + Math.min(200, R.w / 2 - 46), y = R.h * 0.76;
      const p = kickPower();
      g.fillStyle = 'rgba(35,20,11,.86)'; g.fillRect(x - 6, y - h - 6, 38, h + 12);
      let need = 0;
      if (kick.kind === 'fg') for (need = 0.2; need < 1 && !Sim.resolveKick(kick.los, 0, need).good;) need += 0.01;
      g.fillStyle = '#4fae55'; g.fillRect(x, y - h, 26, h * (kick.kind === 'fg' ? 1 - need : 0.2));
      g.fillStyle = '#ffd21f'; g.fillRect(x + 5, y - h * p, 16, h * p);
    }
  }

  // ---------------------------------------------------------------- end and menus
  function finalScreen() {
    mode = 'final'; $('hint').hidden = $('banner').hidden = $('touch').hidden = $('stamina').hidden = true;
    const [a, b] = game.score, n = Math.max(4, game.q);
    $('finalTitle').textContent = a > b ? 'You win' : a < b ? 'You lose' : 'Tie game';
    if (a > b) celebrate(0);
    const cols = [...Array(Math.min(n, 5)).keys()];
    $('box').innerHTML = `<tr><th>Final</th>${cols.map((i) => `<th>${i < 4 ? i + 1 : 'OT'}</th>`).join('')}<th>Total</th></tr>` +
      [0, 1].map((t) => `<tr><td>${team(t).city}</td>${cols.map((i) => `<td>${game.byQ[t][i] || 0}</td>`).join('')}<td>${game.score[t]}</td></tr>`).join('');
    const S = game.stats, rows = [['Total yards', (s) => s.pass + s.rush], ['Passing yards', (s) => s.pass], ['Rushing yards', (s) => s.rush], ['First downs', (s) => s.first], ['Turnovers', (s) => s.turnovers], ['Sacks made', (s) => s.sacks]];
    $('stats').innerHTML = `<tr><th></th><th>${team(0).ab}</th><th>${team(1).ab}</th></tr>` + rows.map(([l, f]) => `<tr><td>${l}</td><td>${f(S[0])}</td><td>${f(S[1])}</td></tr>`).join('');
    show('final');
  }
  function setPause(v) {
    if (mode === 'title' || mode === 'final') return;
    paused = v; held.clear(); input.aim = null;
    $('paused').hidden = !v; $('call').hidden = v || mode !== 'call';
    refreshHint();
    if (v) $('resume').focus({ preventScroll: true }); else document.activeElement?.blur();
  }
  function titleScreen() {
    mode = 'title'; paused = false; game = null; kick = null; R.flip = false;
    $('hint').hidden = $('banner').hidden = $('touch').hidden = $('stamina').hidden = true;
    demo(); show('title'); teamButtons();
  }
  function demo() { // computers play behind the menu
    play = new Play({ los: Sim.rand(35, 80), off: OFFENSE[Math.floor(Math.random() * 8)], def: DEFENSE[Math.floor(Math.random() * 5)] });
    wait = 2; demo.fresh = true;
  }
  function teamButtons() {
    for (const [id, key, other] of [['you', 'you', 'them'], ['them', 'them', 'you']]) {
      $(id).innerHTML = TEAMS.map((t, i) => `<button type="button" role="radio" aria-checked="${cfg[key] === i}" ${cfg[other] === i ? 'disabled' : ''} style="--c:${t.main};--t:${t.trim}"><b>${t.nick}</b>${t.city}</button>`).join('');
      [...$(id).children].forEach((b, i) => (b.onclick = () => { cfg[key] = i; save(); teamButtons(); $(id).children[i].focus(); }));
    }
    $('level').value = cfg.level; $('length').value = cfg.length;
  }
  const save = () => { try { localStorage.setItem('fourth-and-long', JSON.stringify(cfg)); } catch (e) { /* optional */ } };
  $('level').onchange = (e) => { cfg.level = +e.target.value; save(); };
  $('length').onchange = (e) => { cfg.length = +e.target.value; save(); };
  $('play').onclick = $('again').onclick = (e) => { e.currentTarget.blur(); newGame(); };
  $('change').onclick = $('quit').onclick = titleScreen;
  $('resume').onclick = () => setPause(false);
  $('pause').onclick = (e) => { e.currentTarget.blur(); setPause(!paused); };
  $('mute').onclick = (e) => { Sfx.start(); Sfx.muted = !Sfx.muted; e.currentTarget.textContent = Sfx.muted ? 'Sound off' : 'Sound on'; e.currentTarget.blur(); };
  $('keys').innerHTML = $('keys2').innerHTML = KEYS.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');

  // ---------------------------------------------------------------- loop
  function update(dt) {
    time += dt; cheer = Math.max(0, cheer - dt);
    if (mode === 'title') {
      play.step(dt);
      if (play.phase === 'dead' && (wait -= dt) <= 0) demo();
      play.events.length = 0;
      return;
    }
    if (mode === 'play') {
      if (game.poss === 0) {
        if (input.release) { play.throwTo(input.release.i, input.release.lob); input.release = null; }
        if (input.away) { play.throwAway(); input.away = false; }
      }
      const live = play.phase === 'live';
      play.step(dt, readInput());
      if (live) game.tick(dt);
      drainEvents();
      if (play.phase === 'dead') finishPlay();
      return;
    }
    if (mode === 'kick') return stepKick(dt);
    if (mode === 'result') {
      if (play.phase === 'dead') play.step(dt);
      drainEvents();
      if ((wait -= dt) <= 0) { const f = after; after = null; f(); }
    }
  }
  function drainEvents() {
    for (const e of play.events) {
      Sfx.play(e.type);
      if (e.type === 'hit' && !calm) R.shake = 0.7;
    }
    play.events.length = 0;
  }

  function draw(dt) {
    let focus;
    if (mode === 'kick' || (kick && mode === 'result')) {
      const b = kick.ball;
      focus = { x: b.x, y: Math.min(kick.stage === 'aim' || kick.stage === 'power' || ['wait', 'run'].includes(kick.stage) ? kick.los - kick.back + 5 : kick.los - kick.back + 5 + (b.y - kick.from.y) * 0.25, 106), high: 8.5 + b.z * 0.6 };
    } else {
      const b = play.phase === 'pre' ? { x: play.ballX, y: play.los } : play.ball;
      const back = R.flip ? -1 : 1;
      focus = { x: b.x, y: play.phase === 'pre' ? b.y - (R.flip ? -2 : 1) : play.carrier === play.qb ? Math.min(b.y + 4.5 * (R.flip ? 0 : 1), play.los + 1) : b.y + 1.5 * back, high: mode === 'call' ? 13 : R.flip ? 10.5 : 9.2 };
      if (mode === 'title') focus.high = 8;
      if (mode === 'call') focus.y -= (R.flip ? -1 : 1) * R.back * 0.62;
    }
    R.follow(focus, dt, draw.play !== play && (mode !== 'play' || demo.fresh));
    draw.play = play; demo.fresh = false;
    R.shift = mode === 'title' && R.w > 640 ? Math.min(430, R.w) / 2 : 0;
    R.shiftY = mode === 'title' && R.w <= 640 ? -R.h * 0.33 : 0;
    R.begin(dt);
    const offTeam = play.owner || 0;
    const me = team(0), them = team(1);
    const near = kick && offTeam === 1 ? them : me, far = near === me ? them : me;
    R.stadium(near, far, time, calm ? 0 : Math.min(1, cheer));
    const v = (y) => (R.flip ? 120 - y : y);
    const marks = mode === 'title' || kick || !game ? { los: play.los, first: 200 } : { los: v(play.los), first: v(play.first ?? 200) };
    R.field(near, far, marks);
    if (play.phase === 'pre' && mode === 'play' && play.user === 'o') R.routes(play);

    const kits = offTeam === 0 ? { o: home(me), d: away(them) } : { o: away(them), d: home(me) };
    const list = play.all.map((p) => ({ p, d: -R.toView(p).y }));
    list.push({ post: true, d: -120 });
    list.sort((a, b) => a.d - b.d);
    const f = play.pass;
    if (f && f.target) R.target({ x: f.tx, y: f.ty }, '#ffd21f');
    for (const { p, post } of list) {
      if (post) { R.post(120); continue; }
      const kicker = kick && p === play.qb, inHand = kicker && kick.kind === 'punt' && !['fly', 'done'].includes(kick.stage);
      R.player(p, kits[p.side], {
        play,
        kick: kicker ? { swing: ['fly', 'done'].includes(kick.stage) ? kick.t : kick.stage === 'run' ? kick.t - RUN_UP : -9, holdsBall: inHand } : null,
        holder: kick?.kind === 'fg' && p === play.rb,
        ring: mode === 'play' && p === play.ctl ? '#ffd21f' : null,
        ball: inHand || (!kick && p === play.carrier && play.phase !== 'pre'),
        stance: play.phase === 'pre' && ['ol', 'dl'].includes(p.role) && !(kick && kick.stage === 'fly'),
        reach: f && ((f.target === p && f.T - f.t < 0.35) || (p.side === 'd' && f.T - f.t < 0.2 && Math.hypot(p.x - f.tx, p.y - f.ty) < 2)),
        skin: SKIN[p.num % 5],
      });
    }
    if (kick) { if (kick.kind === 'fg' || ['fly', 'done'].includes(kick.stage)) R.looseBall(kick.ball, kick.stage === 'fly' ? time * 14 : Math.PI / 2); }
    else if (f) R.flyingBall(play.ball, f);
    else if (!play.carrier || play.phase === 'pre') R.looseBall(play.ball, Math.PI / 2);

    badges = [];
    if (mode === 'play' && play.user === 'o' && play.off.type === 'pass' && !f && play.carrier === play.qb && play.phase !== 'dead' && play.qb.y < play.los + 0.3) {
      play.rec.forEach((r, i) => {
        if (!r.route) return;
        const near = Math.min(...play.defs.map((d) => Math.hypot(d.x - r.x, d.y - r.y)));
        const b = R.badge(r, i + 1, play.phase === 'pre' ? 9 : near), q = R.screenOf(r, 1);
        badges.push({ i, ...b, px: q.x, py: q.y });
      });
    }
    if (mode === 'kick') drawMeter();
    R.drawConfetti(dt);
  }

  let last = 0, acc = 0;
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000 || 0); last = now;
    if (!paused) {
      acc += dt;
      while (acc >= STEP) { update(STEP); acc -= STEP; }
      if (mode === 'play') { $('clock').textContent = mmss(game.clock); }
      if (mode === 'play' || mode === 'kick') refreshHint();
    }
    draw(paused ? 0 : dt);
    requestAnimationFrame(frame);
  }
  const ro = new ResizeObserver(() => R.resize());
  ro.observe($('field'));
  titleScreen();
  requestAnimationFrame(frame);

  // Handle for testing from the console. step() fast-forwards the game by that many seconds.
  window.fourthAndLong = {
    get state() { return { mode, game, play, kick, paused, wait }; },
    step(sec) { for (let i = 0; i < sec * 60; i++) update(STEP); },
  };
}
