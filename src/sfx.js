// 初期搭載の効果音。
//
// 音源ファイルを同梱せずに済むよう、すべて Web Audio で合成している。
// OfflineAudioContext で一度だけレンダリングして AudioBuffer にしておき、
// 以降はそれを鳴らすだけ（毎回組み立てないので発音が軽い）。
// 実際の管理・再生は padbank.js が受け持つ。

const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;

export const SFX_DEFS = [
  { id: 'applause', label: '拍手', emoji: '👏', dur: 2.6, build: buildApplause },
  { id: 'drumroll', label: 'ドラムロール', emoji: '🥁', dur: 2.4, build: buildDrumroll },
  { id: 'jingle', label: 'ジングル', emoji: '🎶', dur: 2.2, build: buildJingle },
  { id: 'timesignal', label: '時報', emoji: '🕒', dur: 2.4, build: buildTimeSignal },
  { id: 'buzzer', label: 'ブブー', emoji: '❌', dur: 1.0, build: buildBuzzer },
  { id: 'sparkle', label: 'キラーン', emoji: '✨', dur: 1.6, build: buildSparkle },
  { id: 'kick', label: 'ドン', emoji: '🔊', dur: 0.6, build: buildKick },
  { id: 'whoosh', label: 'シュッ', emoji: '💨', dur: 1.2, build: buildWhoosh },
];

export const SFX_BY_ID = new Map(SFX_DEFS.map((d) => [d.id, d]));

/** 合成音を AudioBuffer にレンダリングする。 */
export async function renderBuiltin(def, sampleRate) {
  const offline = new OfflineCtx(2, Math.ceil(def.dur * sampleRate), sampleRate);
  def.build(offline, def.dur);
  return offline.startRendering();
}

// ---------------------------------------------------------------------------
// 以下は各効果音のレンダリング処理。すべて offline ctx に対して鳴らす。
// ---------------------------------------------------------------------------

function noiseBuffer(ctx, seconds, fill) {
  const rate = ctx.sampleRate;
  const len = Math.max(1, Math.floor(seconds * rate));
  const buf = ctx.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) fill(buf.getChannelData(ch), len, rate, ch);
  return buf;
}

function buildApplause(ctx, dur) {
  const buf = noiseBuffer(ctx, dur, (d, len, rate) => {
    // ざわめきの下地
    for (let i = 0; i < len; i++) {
      const p = i / len;
      const env = p < 0.06 ? p / 0.06 : Math.pow(1 - (p - 0.06) / 0.94, 1.8);
      d[i] = (Math.random() * 2 - 1) * 0.16 * env;
    }
    // 一つ一つの拍手を重ねる
    const clapLen = Math.floor(rate * 0.02);
    for (let c = 0; c < 160; c++) {
      const p = Math.pow(Math.random(), 0.7);
      const start = Math.floor(p * (len - clapLen - 1));
      const env = p < 0.06 ? p / 0.06 : Math.pow(1 - (p - 0.06) / 0.94, 1.8);
      const amp = 0.45 * env * (0.5 + Math.random() * 0.5);
      for (let i = 0; i < clapLen; i++) {
        d[start + i] += (Math.random() * 2 - 1) * amp * Math.pow(1 - i / clapLen, 3);
      }
    }
  });

  const src = ctx.createBufferSource();
  src.buffer = buf;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1800;
  bp.Q.value = 0.6;
  const g = ctx.createGain();
  g.gain.value = 1.8;
  src.connect(bp);
  bp.connect(g);
  g.connect(ctx.destination);
  src.start(0);
}

function buildDrumroll(ctx, dur) {
  const hitEnd = dur - 0.3;
  const buf = noiseBuffer(ctx, dur, (d, len, rate) => {
    let t = 0;
    while (t < hitEnd) {
      const p = t / dur;
      const start = Math.floor(t * rate);
      const hitLen = Math.floor(rate * 0.03);
      const amp = 0.2 + 0.45 * p;
      for (let i = 0; i < hitLen && start + i < len; i++) {
        d[start + i] += (Math.random() * 2 - 1) * amp * Math.pow(1 - i / hitLen, 4);
      }
      t += 0.055 - 0.032 * p; // だんだん速くなる
    }
    // 締めの一発
    const start = Math.floor(hitEnd * rate);
    const tailLen = len - start;
    for (let i = 0; i < tailLen; i++) {
      d[start + i] += (Math.random() * 2 - 1) * 0.9 * Math.pow(1 - i / tailLen, 2.2);
    }
  });

  const src = ctx.createBufferSource();
  src.buffer = buf;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 2400;
  bp.Q.value = 0.7;
  const g = ctx.createGain();
  g.gain.value = 1.5;
  src.connect(bp);
  bp.connect(g);
  g.connect(ctx.destination);
  src.start(0);
}

function buildJingle(ctx) {
  const delay = ctx.createDelay(1);
  delay.delayTime.value = 0.17;
  const fb = ctx.createGain();
  fb.gain.value = 0.3;
  const wet = ctx.createGain();
  wet.gain.value = 0.4;
  delay.connect(fb);
  fb.connect(delay);
  delay.connect(wet);
  wet.connect(ctx.destination);

  const notes = [523.25, 659.25, 783.99, 1046.5]; // C E G C
  notes.forEach((freq, i) => {
    const t = i * 0.12;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.32, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.9);
    osc.connect(g);
    g.connect(ctx.destination);
    g.connect(delay);
    osc.start(t);
    osc.stop(t + 1.0);
  });
}

function buildTimeSignal(ctx) {
  const beep = (t, freq, len) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.3, t + 0.008);
    g.gain.setValueAtTime(0.3, t + len - 0.02);
    g.gain.linearRampToValueAtTime(0, t + len);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + len + 0.02);
  };
  beep(0.0, 440, 0.12);
  beep(0.5, 440, 0.12);
  beep(1.0, 440, 0.12);
  beep(1.5, 880, 0.7);
}

function buildBuzzer(ctx) {
  const shaper = ctx.createWaveShaper();
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = Math.tanh(x * 4);
  }
  shaper.curve = curve;

  const out = ctx.createGain();
  out.gain.setValueAtTime(0.0001, 0);
  out.gain.linearRampToValueAtTime(0.35, 0.01);
  out.gain.setValueAtTime(0.35, 0.6);
  out.gain.exponentialRampToValueAtTime(0.0001, 0.75);
  shaper.connect(out);
  out.connect(ctx.destination);

  for (const freq of [110, 55]) {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = freq;
    osc.connect(shaper);
    osc.start(0);
    osc.stop(0.8);
  }
}

function buildSparkle(ctx) {
  const delay = ctx.createDelay(1);
  delay.delayTime.value = 0.11;
  const fb = ctx.createGain();
  fb.gain.value = 0.4;
  const wet = ctx.createGain();
  wet.gain.value = 0.35;
  delay.connect(fb);
  fb.connect(delay);
  delay.connect(wet);
  wet.connect(ctx.destination);

  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(1600, 0);
  osc.frequency.exponentialRampToValueAtTime(6200, 0.45);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, 0);
  g.gain.linearRampToValueAtTime(0.3, 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, 0.55);
  osc.connect(g);
  g.connect(ctx.destination);
  g.connect(delay);
  osc.start(0);
  osc.stop(0.6);
}

function buildKick(ctx) {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(150, 0);
  osc.frequency.exponentialRampToValueAtTime(45, 0.18);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, 0);
  g.gain.linearRampToValueAtTime(0.9, 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, 0.4);
  osc.connect(g);
  g.connect(ctx.destination);
  osc.start(0);
  osc.stop(0.45);
}

function buildWhoosh(ctx, dur) {
  const buf = noiseBuffer(ctx, dur, (d, len) => {
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  });
  const src = ctx.createBufferSource();
  src.buffer = buf;

  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 2.5;
  bp.frequency.setValueAtTime(300, 0);
  bp.frequency.exponentialRampToValueAtTime(6000, 0.45);
  bp.frequency.exponentialRampToValueAtTime(400, 1.0);

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, 0);
  g.gain.linearRampToValueAtTime(0.7, 0.12);
  g.gain.exponentialRampToValueAtTime(0.0001, 1.05);

  src.connect(bp);
  bp.connect(g);
  g.connect(ctx.destination);
  src.start(0);
}
