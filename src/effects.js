// マイクにかけるエフェクト群。
//
// どのエフェクトも input / output を持ち、常時つなぎっぱなしにしておく。
// ON/OFF は接続の付け外しではなく wet ゲインの上げ下げで行う（ノイズが出ないため）。
//
// 2種類ある:
//   SendEffect   … 原音はそのまま通し、加工音を足す（エコー、リバーブ）
//   InsertEffect … 原音と加工音をクロスフェードする（声質を作り替えるもの）

const RAMP = 0.03;

function ramp(param, value, ctx, time = RAMP) {
  const now = ctx.currentTime;
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(value, now + time);
}

class BaseEffect {
  constructor(ctx) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.wet.gain.value = 0;
    this.input.connect(this.dry);
    this.dry.connect(this.output);
    this.wet.connect(this.output);
    this.enabled = false;
    this.mix = 0.5;
  }

  setEnabled(on) {
    this.enabled = on;
    this._apply();
  }

  setMix(v) {
    this.mix = v;
    this._apply();
  }

  _apply() {
    /* サブクラスで実装 */
  }
}

/** 原音は常に通し、加工音を上乗せするタイプ。 */
class SendEffect extends BaseEffect {
  _apply() {
    ramp(this.dry.gain, 1, this.ctx);
    ramp(this.wet.gain, this.enabled ? this.mix : 0, this.ctx);
  }
}

/** 原音と加工音を入れ替えるタイプ。 */
class InsertEffect extends BaseEffect {
  _apply() {
    const m = this.enabled ? this.mix : 0;
    ramp(this.dry.gain, 1 - m, this.ctx);
    ramp(this.wet.gain, m, this.ctx);
  }
}

/** やまびこ。ディレイをフィードバックさせている。 */
export class EchoEffect extends SendEffect {
  constructor(ctx) {
    super(ctx);
    this.delay = ctx.createDelay(2.0);
    this.delay.delayTime.value = 0.28;
    this.feedback = ctx.createGain();
    this.feedback.gain.value = 0.35;
    this.damp = ctx.createBiquadFilter();
    this.damp.type = 'lowpass';
    this.damp.frequency.value = 3200; // 繰り返すたびに丸くなる

    this.input.connect(this.delay);
    this.delay.connect(this.damp);
    this.damp.connect(this.feedback);
    this.feedback.connect(this.delay);
    this.delay.connect(this.wet);
    this.mix = 0.45;
  }

  setTime(sec) {
    ramp(this.delay.delayTime, sec, this.ctx, 0.08);
  }
  setFeedback(v) {
    ramp(this.feedback.gain, Math.min(v, 0.92), this.ctx);
  }
}

/** 残響。インパルス応答をノイズから合成している。 */
export class ReverbEffect extends SendEffect {
  constructor(ctx) {
    super(ctx);
    this.convolver = ctx.createConvolver();
    this.input.connect(this.convolver);
    this.convolver.connect(this.wet);
    this.mix = 0.4;
    this.setSize(1.8);
  }

  setSize(seconds) {
    this.convolver.buffer = makeImpulseResponse(this.ctx, seconds, 2.2);
  }
}

function makeImpulseResponse(ctx, seconds, decay) {
  const rate = ctx.sampleRate;
  const len = Math.max(1, Math.floor(rate * seconds));
  const buf = ctx.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
  }
  return buf;
}

/** 電話・無線ごしのような声。帯域を削って軽く歪ませる。 */
export class RadioVoiceEffect extends InsertEffect {
  constructor(ctx) {
    super(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 600;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3000;
    const peak = ctx.createBiquadFilter();
    peak.type = 'peaking';
    peak.frequency.value = 1800;
    peak.Q.value = 1.2;
    peak.gain.value = 8;

    this.shaper = ctx.createWaveShaper();
    this.shaper.curve = makeDistortionCurve(12);
    this.shaper.oversample = '2x';

    const makeup = ctx.createGain();
    makeup.gain.value = 1.4;

    this.input.connect(hp);
    hp.connect(lp);
    lp.connect(peak);
    peak.connect(this.shaper);
    this.shaper.connect(makeup);
    makeup.connect(this.wet);
    this.mix = 1;
  }

  setDrive(amount) {
    this.shaper.curve = makeDistortionCurve(amount);
  }
}

function makeDistortionCurve(amount) {
  const k = Math.max(0, amount);
  const n = 4096;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

/** ロボ声。リングモジュレーション（入力に低周波の正弦波を掛け算する）。 */
export class RobotEffect extends InsertEffect {
  constructor(ctx) {
    super(ctx);
    this.ring = ctx.createGain();
    this.ring.gain.value = 0; // 発振器の出力がそのまま掛け算の係数になる

    this.osc = ctx.createOscillator();
    this.osc.type = 'sine';
    this.osc.frequency.value = 42;
    this.osc.connect(this.ring.gain);
    this.osc.start();

    const makeup = ctx.createGain();
    makeup.gain.value = 1.6;

    this.input.connect(this.ring);
    this.ring.connect(makeup);
    makeup.connect(this.wet);
    this.mix = 0.8;
  }

  setFrequency(hz) {
    ramp(this.osc.frequency, hz, this.ctx, 0.05);
  }
}

/** 音量を均して聴きやすくする。放送っぽさの要。 */
export class CompressorEffect extends InsertEffect {
  constructor(ctx) {
    super(ctx);
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -26;
    this.comp.knee.value = 24;
    this.comp.ratio.value = 4;
    this.comp.attack.value = 0.006;
    this.comp.release.value = 0.18;

    this.makeup = ctx.createGain();
    this.makeup.gain.value = 1.8;

    this.input.connect(this.comp);
    this.comp.connect(this.makeup);
    this.makeup.connect(this.wet);
    this.mix = 1;
  }

  setAmount(v) {
    // 0〜1 を「軽め〜強め」に割り当てる
    ramp(this.comp.threshold, -10 - v * 35, this.ctx, 0.05);
    ramp(this.comp.ratio, 2 + v * 10, this.ctx, 0.05);
    ramp(this.makeup.gain, 1 + v * 1.6, this.ctx, 0.05);
  }
}
