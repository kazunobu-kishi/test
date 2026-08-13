// 曲を流すためのデッキ。A / B の2台あるので、次の曲を仕込みながら喋れる。

export class Deck {
  constructor(engine, id) {
    this.engine = engine;
    this.id = id;
    this.title = '';
    this.objectUrl = null;

    this.el = new Audio();
    this.el.preload = 'auto';

    this.source = engine.ctx.createMediaElementSource(this.el);
    this.gain = engine.ctx.createGain();
    this.source.connect(this.gain);
    this.gain.connect(engine.musicBus);

    this.listeners = new Set();
    for (const ev of ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata', 'durationchange']) {
      this.el.addEventListener(ev, () => this.emit());
    }
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) fn(this);
  }

  load(file) {
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = URL.createObjectURL(file);
    this.title = file.name.replace(/\.[^.]+$/, '');
    this.el.src = this.objectUrl;
    this.el.load();
    this.emit();
  }

  async toggle() {
    await this.engine.resume();
    if (!this.el.src) return;
    if (this.el.paused) await this.el.play();
    else this.el.pause();
  }

  stop() {
    this.el.pause();
    this.el.currentTime = 0;
    this.emit();
  }

  /** 頭出し。喋りの合間に曲の頭へ戻すときに使う。 */
  cue() {
    this.el.currentTime = 0;
    this.emit();
  }

  seekRatio(r) {
    if (Number.isFinite(this.el.duration)) this.el.currentTime = this.el.duration * r;
  }

  setVolume(v) {
    this.gain.gain.setTargetAtTime(v, this.engine.ctx.currentTime, 0.01);
  }

  setRate(rate, keepPitch) {
    this.el.preservesPitch = keepPitch;
    this.el.playbackRate = rate;
  }

  setLoop(on) {
    this.el.loop = on;
  }

  get isPlaying() {
    return !this.el.paused && !this.el.ended;
  }

  get progress() {
    const d = this.el.duration;
    return Number.isFinite(d) && d > 0 ? this.el.currentTime / d : 0;
  }
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
