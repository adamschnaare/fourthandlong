// Run with: node --test
const test = require('node:test');
const assert = require('node:assert');
const { Game, Play, OFFENSE, DEFENSE, autoPlay, resolveKick } = require('../js/sim.js');

const result = (g, over) => ({ type: 'tackle', y: g.los, los: g.los, x: 26, side: 'o', run: true, ...over });

test('downs: gain, first down, turnover on downs', () => {
  const g = new Game();
  g.apply(result(g, { y: g.los + 4 }));
  assert.deepEqual([g.down, g.toGo, g.ballOn], [2, 6, 34]);
  g.apply(result(g, { y: g.los + 7 }));
  assert.deepEqual([g.down, g.toGo, g.ballOn], [1, 10, 41]);
  for (let i = 0; i < 4; i++) g.apply(result(g, {}));
  assert.deepEqual([g.poss, g.ballOn, g.down], [1, 59, 1]);
});

test('touchdown leads to a try, then the other team gets the ball', () => {
  const g = new Game();
  g.apply(result(g, { type: 'td', y: 110 }));
  assert.equal(g.score[0], 6);
  assert.equal(g.pat, 0);
  g.kickGoal(true);
  assert.deepEqual([g.score[0], g.poss, g.pat], [7, 1, null]);
});

test('interception returned for a touchdown scores for the defense', () => {
  const g = new Game();
  g.apply(result(g, { type: 'td', side: 'd', turnover: true, y: 10 }));
  assert.deepEqual([g.score[1], g.pat, g.poss], [6, 1, 1]);
});

test('safety, and an incompletion from the end zone is not one', () => {
  const g = new Game();
  g.fresh(2);
  g.apply(result(g, { type: 'incomplete', text: 'Dropped' }));
  assert.equal(g.score[1], 0);
  g.apply(result(g, { type: 'sack', y: 8 }));
  assert.deepEqual([g.score[1], g.poss], [2, 1]);
});

test('halftime gives the ball to the team that kicked off; a tie goes to overtime', () => {
  const g = new Game({ first: 0 });
  g.clock = 0; assert.equal(g.advance(), 'quarter');
  g.clock = 0; assert.equal(g.advance(), 'half');
  assert.equal(g.poss, 1);
  g.clock = 0; g.advance();
  g.clock = 0; assert.equal(g.advance(), 'overtime');
  g.kickGoal(true);
  assert.equal(g.over, true);
});

test('field goals need distance and aim', () => {
  assert.equal(resolveKick(95, 0, 0.9).good, true);
  assert.equal(resolveKick(95, 0.9, 0.9).good, false);
  assert.equal(resolveKick(95, 0, 0.3).good, false);
  assert.equal(resolveKick(50, 0, 1).good, false);
});

test('a throw winds up first, and the ball cannot be thrown twice', () => {
  const p = new Play({ los: 40, off: OFFENSE.find((o) => o.id === 'curls'), def: DEFENSE[0], user: 'o' });
  p.snap();
  while (p.t < 0.5) p.step(1 / 60);
  assert.equal(p.throwTo(0, false), true);
  assert.equal(p.throwTo(1, false), false);
  p.step(Play.WINDUP / 2);
  assert.equal(p.pass, null);
  p.step(Play.WINDUP);
  assert.equal(p.pass.target, p.rec[0]);
});

test('a throw called while scrambling forward still comes out', () => {
  for (let i = 0; i < 40; i++) {
    const p = new Play({ los: 40, off: OFFENSE.find((o) => o.id === 'verts'), def: DEFENSE[1], user: 'o' });
    p.snap();
    while (p.phase === 'live' && p.qb.y < p.los - 0.2) p.step(1 / 60, { x: 0, y: 1 });
    if (!p.throwTo(3, false)) continue;
    while (p.wind && p.phase === 'live') p.step(1 / 60, { x: 0, y: 1 });
    assert.ok(p.pass || p.result.type === 'sack' || p.result.type === 'tackle');
  }
});

test('every play against every defense ends', () => {
  for (const off of OFFENSE) for (const def of DEFENSE) for (const los of [11, 60, 108]) {
    const p = new Play({ los, off, def });
    p.snap();
    for (let i = 0; i < 1600 && p.phase !== 'dead'; i++) p.step(1 / 60);
    assert.equal(p.phase, 'dead', `${off.id} vs ${def.id}`);
    assert.ok(Number.isFinite(p.result.y));
  }
});

test('full computer games finish with believable numbers', () => {
  let pts = 0, runs = 0, runYds = 0, att = 0, comp = 0, passYds = 0, sacks = 0, ints = 0, plays = 0;
  const N = 16;
  for (let i = 0; i < N; i++) {
    const g = new Game({ quarter: 300 });
    let guard = 0;
    while (!g.over && guard++ < 3000) {
      const a = autoPlay(g);
      if (!a || !a.play) continue;
      const r = a.result, gain = Math.min(r.y, 110) - r.los;
      plays++;
      if (r.type === 'sack') sacks++;
      else if (a.play.off.type === 'run') { runs++; runYds += gain; }
      else { att++; if (r.int) ints++; if (r.passing) { comp++; passYds += gain; } }
    }
    assert.ok(g.over);
    pts += g.score[0] + g.score[1];
  }
  const s = { ptsPerGame: pts / N, playsPerGame: plays / N, ypc: runYds / runs, comp: comp / att, ypa: passYds / att, sackRate: sacks / (att + sacks), intRate: ints / att };
  console.log(s);
  assert.ok(s.ypc > 2.5 && s.ypc < 7, 'yards per carry');
  assert.ok(s.comp > 0.45 && s.comp < 0.8, 'completion rate');
  assert.ok(s.intRate < 0.08, 'interception rate');
});
