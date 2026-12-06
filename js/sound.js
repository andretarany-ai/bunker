// БУНКЕР — звуки, синтезированные на лету (никаких файлов)
(function () {
  let ctx = null, on = localStorage.getItem('bunker-sound') !== 'off';
  const ac = () => { if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} } if (ctx && ctx.state === 'suspended') ctx.resume(); return ctx; };
  document.addEventListener('pointerdown', () => ac(), { once: true });

  function tone(f, dur, type = 'square', vol = 0.06, delay = 0, slide = 0) {
    if (!on) return; const c = ac(); if (!c) return;
    const t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t); if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, f + slide), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol = 0.08, delay = 0, hp = 800) {
    if (!on) return; const c = ac(); if (!c) return;
    const b = c.createBuffer(1, Math.floor(c.sampleRate * dur), c.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const s = c.createBufferSource(), g = c.createGain(), f = c.createBiquadFilter();
    f.type = 'highpass'; f.frequency.value = hp; s.buffer = b; g.gain.value = vol;
    s.connect(f).connect(g).connect(c.destination); s.start(c.currentTime + delay);
  }
  const S = {
    get on() { return on; },
    toggle() { on = !on; localStorage.setItem('bunker-sound', on ? 'on' : 'off'); if (on) S.click(); return on; },
    click() { tone(900, 0.05, 'square', 0.04); },
    flip() { noise(0.12, 0.06, 0, 2500); tone(520, 0.08, 'triangle', 0.05, 0.05, 300); },
    door() { tone(70, 0.7, 'sawtooth', 0.09, 0, -30); noise(0.5, 0.05, 0.05, 200); tone(140, 0.15, 'square', 0.05, 0.6); },
    siren() { for (let i = 0; i < 3; i++) { tone(520, 0.45, 'sawtooth', 0.05, i * 0.9, 380); tone(900, 0.45, 'sawtooth', 0.05, i * 0.9 + 0.45, -380); } },
    tick() { tone(1400, 0.03, 'square', 0.03); },
    geiger() { for (let i = 0; i < 12; i++) noise(0.012, 0.12, Math.random() * 0.9, 3000); },
    vote() { tone(196, 0.5, 'triangle', 0.08); tone(147, 0.7, 'triangle', 0.08, 0.25); },
    kick() { tone(220, 0.3, 'sawtooth', 0.07); tone(110, 0.9, 'sawtooth', 0.08, 0.25, -60); noise(0.6, 0.06, 0.3, 150); },
    win() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.35, 'triangle', 0.06, i * 0.13)); },
    lose() { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.45, 'sawtooth', 0.05, i * 0.2)); },
    ready() { tone(660, 0.07, 'square', 0.04); tone(990, 0.09, 'square', 0.04, 0.07); },
  };
  window.Sfx = S;
})();
