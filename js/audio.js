// All sound is synthesized, so there are no audio files to load.
(function (root) {
  let ac, noise, crowd, muted = false;
  function start() {
    if (ac) { if (ac.state === 'suspended') ac.resume().catch(() => {}); return; }
    try {
      ac = new (root.AudioContext || root.webkitAudioContext)();
      noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const src = ac.createBufferSource(); src.buffer = noise; src.loop = true;
      const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 620; f.Q.value = 0.6;
      crowd = ac.createGain(); crowd.gain.value = muted ? 0 : 0.03;
      src.connect(f).connect(crowd).connect(ac.destination); src.start();
    } catch (e) { ac = null; }
  }
  function burst(freq, len, vol, type = 'lowpass') {
    if (!ac || muted) return;
    const t = ac.currentTime, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noise; f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    s.connect(f).connect(g).connect(ac.destination); s.start(t, Math.random()); s.stop(t + len);
  }
  function tone(freq, at, len, vol, type = 'square') {
    if (!ac || muted) return;
    const t = ac.currentTime + at, o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + len);
  }
  function cheer(level) { // 0..1
    if (!ac || muted) return;
    const t = ac.currentTime; crowd.gain.cancelScheduledValues(t);
    crowd.gain.setTargetAtTime(0.03 + level * 0.2, t, 0.15); crowd.gain.setTargetAtTime(0.03, t + 0.6 + level * 2, 0.9);
  }
  const sounds = {
    snap: () => { tone(150, 0, 0.09, 0.12, 'sawtooth'); burst(900, 0.12, 0.2); },
    throw: () => burst(1600, 0.16, 0.12, 'bandpass'),
    catch: () => { burst(700, 0.09, 0.45); cheer(0.4); },
    hit: () => { burst(240, 0.25, 0.9); tone(70, 0, 0.18, 0.3, 'sine'); },
    broken: () => { burst(420, 0.14, 0.5); cheer(0.35); },
    kick: () => { burst(300, 0.12, 0.7); tone(110, 0, 0.1, 0.3, 'sine'); },
    whistle: () => { for (let i = 0; i < 8; i++) tone(i % 2 ? 2350 : 2200, i * 0.03, 0.05, 0.05); },
    int: () => cheer(0.8),
    fanfare: () => [392, 523, 659, 784, 659, 784].forEach((f, i) => tone(f, i * 0.13, i === 5 ? 0.5 : 0.14, 0.07)),
    click: () => tone(520, 0, 0.05, 0.05),
  };
  root.Sfx = {
    start, cheer, play: (n) => sounds[n] && sounds[n](),
    get muted() { return muted; },
    set muted(v) { muted = v; if (ac) { crowd.gain.cancelScheduledValues(ac.currentTime); crowd.gain.value = v ? 0 : 0.03; } },
  };
})(window);
