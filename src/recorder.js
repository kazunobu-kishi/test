// ミックス済みの音（マイク＋効果音＋曲）をまるごと録音する。
// エンジンの recordDest から出るストリームを MediaRecorder に渡すだけ。

const MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4',
];

function pickMimeType() {
  if (typeof MediaRecorder === 'undefined') return null;
  return MIME_CANDIDATES.find((t) => MediaRecorder.isTypeSupported(t)) || '';
}

export class Recorder {
  constructor(engine) {
    this.engine = engine;
    this.recorder = null;
    this.chunks = [];
    this.startedAt = 0;
    this.pausedFor = 0;
    this.pausedAt = 0;
    this.onTake = () => {};
    this.onStateChange = () => {};
  }

  get supported() {
    return typeof MediaRecorder !== 'undefined';
  }

  get state() {
    return this.recorder?.state ?? 'inactive';
  }

  /** 録音経過秒数。一時停止中の時間は含めない。 */
  get elapsed() {
    if (!this.recorder) return 0;
    const frozen = this.recorder.state === 'paused' ? performance.now() - this.pausedAt : 0;
    return (performance.now() - this.startedAt - this.pausedFor - frozen) / 1000;
  }

  async start() {
    if (this.recorder) return;
    await this.engine.resume();

    const mimeType = pickMimeType();
    if (mimeType === null) throw new Error('このブラウザは録音（MediaRecorder）に対応していません');

    this.chunks = [];
    this.recorder = new MediaRecorder(this.engine.recordDest.stream, mimeType ? { mimeType } : undefined);
    this.recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    };
    this.recorder.onstop = () => {
      const type = this.recorder?.mimeType || mimeType || 'audio/webm';
      const blob = new Blob(this.chunks, { type });
      const seconds = this.elapsed;
      this.recorder = null;
      this.chunks = [];
      this.onStateChange();
      if (blob.size > 0) {
        this.onTake({
          blob,
          url: URL.createObjectURL(blob),
          seconds,
          recordedAt: new Date(),
          extension: type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm',
        });
      }
    };

    this.startedAt = performance.now();
    this.pausedFor = 0;
    this.recorder.start(250);
    this.onStateChange();
  }

  togglePause() {
    if (!this.recorder) return;
    if (this.recorder.state === 'recording') {
      this.pausedAt = performance.now();
      this.recorder.pause();
    } else if (this.recorder.state === 'paused') {
      this.pausedFor += performance.now() - this.pausedAt;
      this.recorder.resume();
    }
    this.onStateChange();
  }

  stop() {
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
  }
}
