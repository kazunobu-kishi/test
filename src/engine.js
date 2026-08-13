// オーディオの土台。バス構成とルーティングをここで組み立てる。
//
// ルーティングの考え方（放送卓と同じ「番組」と「モニター」の2系統）:
//
//   マイク ─┬─────────────────────────→ 番組バス ─→ マスター ─→ リミッター ─→ 録音
//           └─(モニターON時のみ)─┐
//   音楽  ──┬────────────────────┼─→ モニターバス ─→ モニター音量 ─→ スピーカー
//   効果音 ─┴────────────────────┘
//
// マイクを既定でスピーカーに返さないのは、ハウリング（キーン）を防ぐため。
// ヘッドホンを使うときだけ「モニター」をONにする。

import { EchoEffect, ReverbEffect, RadioVoiceEffect, RobotEffect, CompressorEffect } from './effects.js';

const AudioCtx = window.AudioContext || window.webkitAudioContext;

const RAMP = 0.02; // パラメータ変更時のクリックノイズを避けるための時定数（秒）

export function rampTo(param, value, ctx, time = RAMP) {
  const now = ctx.currentTime;
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(value, now + time);
}

export class Engine {
  constructor() {
    const ctx = new AudioCtx({ latencyHint: 'interactive' });
    this.ctx = ctx;

    // ---- 番組（録音される）系統 ----
    this.programBus = ctx.createGain();
    this.masterGain = ctx.createGain();
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -2;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.25;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.recordDest = ctx.createMediaStreamDestination();

    this.programBus.connect(this.masterGain);
    this.masterGain.connect(this.limiter);
    this.limiter.connect(this.analyser);
    this.analyser.connect(this.recordDest);

    // ---- モニター（スピーカー）系統 ----
    this.monitorBus = ctx.createGain();
    this.monitorGain = ctx.createGain();
    this.monitorBus.connect(this.monitorGain);
    this.monitorGain.connect(ctx.destination);

    // ---- 音楽バス（トーク中はダッキングで自動的に音量を下げる）----
    this.musicBus = ctx.createGain();
    this.duckGain = ctx.createGain();
    this.musicBus.connect(this.duckGain);
    this.duckGain.connect(this.programBus);
    this.duckGain.connect(this.monitorBus);

    // ---- 効果音バス ----
    this.sfxBus = ctx.createGain();
    this.sfxBus.connect(this.programBus);
    this.sfxBus.connect(this.monitorBus);

    // ---- マイク系統（実際の入力は connectMic() でつなぐ）----
    this.micTrim = ctx.createGain(); // 入力ゲイン
    this.micGate = ctx.createGain(); // ミュート／トーク切り替え
    this.micGate.gain.value = 0;
    this.micHighpass = ctx.createBiquadFilter();
    this.micHighpass.type = 'highpass';
    this.micHighpass.frequency.value = 80; // 空調やハンドリングノイズを削る
    this.micOut = ctx.createGain();
    this.micMonitor = ctx.createGain();
    this.micMonitor.gain.value = 0; // 既定でOFF（ハウリング防止）

    this.effects = {
      comp: new CompressorEffect(ctx),
      radio: new RadioVoiceEffect(ctx),
      robot: new RobotEffect(ctx),
      echo: new EchoEffect(ctx),
      reverb: new ReverbEffect(ctx),
    };

    // マイク → トリム → ゲート → ハイパス → エフェクト直列 → マイク出力
    this.micTrim.connect(this.micGate);
    this.micGate.connect(this.micHighpass);

    const chain = [this.effects.comp, this.effects.radio, this.effects.robot, this.effects.echo, this.effects.reverb];
    let tail = this.micHighpass;
    for (const fx of chain) {
      tail.connect(fx.input);
      tail = fx.output;
    }
    tail.connect(this.micOut);

    this.micOut.connect(this.programBus);
    this.micOut.connect(this.micMonitor);
    this.micMonitor.connect(this.monitorBus);

    this.micStream = null;
    this.duckAmount = 0.25;
    this.talking = false;
  }

  get state() {
    return this.ctx.state;
  }

  async resume() {
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  /** マイクの使用許可を求めて入力をつなぐ。 */
  async connectMic() {
    if (this.micStream) return this.micStream;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    });
    this.micStream = stream;
    this.micSource = this.ctx.createMediaStreamSource(stream);
    this.micSource.connect(this.micTrim);
    return stream;
  }

  setTalking(on) {
    this.talking = on;
    rampTo(this.micGate.gain, on ? 1 : 0, this.ctx, 0.03);
    rampTo(this.duckGain.gain, on ? this.duckAmount : 1, this.ctx, 0.18);
  }

  setDuckAmount(v) {
    this.duckAmount = v;
    if (this.talking) rampTo(this.duckGain.gain, v, this.ctx, 0.1);
  }

  setMicTrim(v) {
    rampTo(this.micTrim.gain, v, this.ctx);
  }
  setMicMonitor(v) {
    rampTo(this.micMonitor.gain, v, this.ctx);
  }
  setMaster(v) {
    rampTo(this.masterGain.gain, v, this.ctx);
  }
  setMonitor(v) {
    rampTo(this.monitorGain.gain, v, this.ctx);
  }
  setMusicLevel(v) {
    rampTo(this.musicBus.gain, v, this.ctx);
  }
  setSfxLevel(v) {
    rampTo(this.sfxBus.gain, v, this.ctx);
  }

  /** メーター用。{ rms, peak } を 0〜1 で返す。 */
  readLevel() {
    const buf = this._meterBuf || (this._meterBuf = new Float32Array(this.analyser.fftSize));
    this.analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    let peak = 0;
    for (let i = 0; i < buf.length; i++) {
      const s = buf[i];
      sum += s * s;
      const a = Math.abs(s);
      if (a > peak) peak = a;
    }
    return { rms: Math.sqrt(sum / buf.length), peak };
  }
}
