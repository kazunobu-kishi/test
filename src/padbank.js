// 効果音バンク。
//
// パッドは「初期搭載の合成音（builtin）」と「読み込んだ音声ファイル（user）」の
// 2種類を同じ配列で扱う。並び順・名前・ショートカットキー・音量・再生モードは
// すべて保存され、次に開いたときも同じ状態で復元される。

import { SFX_DEFS, SFX_BY_ID, renderBuiltin } from './sfx.js';
import { putAudio, getAudio, deleteAudio, readJson, writeJson, KEYS } from './storage.js';

const DEFAULT_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
const FALLBACK_EMOJI = ['🔔', '🎺', '🐤', '💥', '🎯', '🌊', '🚪', '📣', '🎬', '🪄'];

let idCounter = 0;
const nextId = () => `pad-${Date.now().toString(36)}-${(idCounter++).toString(36)}`;

function defaultPads() {
  return SFX_DEFS.map((def, i) => ({
    id: `builtin:${def.id}`,
    kind: 'builtin',
    builtinId: def.id,
    label: def.label,
    emoji: def.emoji,
    key: DEFAULT_KEYS[i] ?? '',
    gain: 1,
    mode: 'oneshot',
  }));
}

export class PadBank {
  constructor(engine) {
    this.engine = engine;
    this.pads = [];
    this.buffers = new Map();
    this.playing = new Map(); // padId -> Set<AudioBufferSourceNode>
    this.listeners = new Set();
    this.errors = [];
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) fn(this);
  }

  save() {
    writeJson(KEYS.pads, this.pads);
  }

  /** 保存済みの構成を読み直し、音を用意する。 */
  async init() {
    const stored = readJson(KEYS.pads, null);
    this.pads = Array.isArray(stored) && stored.length ? stored.map(normalizePad) : defaultPads();

    const rate = this.engine.ctx.sampleRate;
    const results = await Promise.allSettled(
      this.pads.map(async (pad) => {
        if (pad.kind === 'builtin') {
          const def = SFX_BY_ID.get(pad.builtinId);
          if (!def) throw new Error(`不明な内蔵音: ${pad.builtinId}`);
          this.buffers.set(pad.id, await renderBuiltin(def, rate));
          return;
        }
        const blob = await getAudio(pad.id);
        if (!blob) throw new Error(`「${pad.label}」の音源が見つかりませんでした`);
        this.buffers.set(pad.id, await this.engine.ctx.decodeAudioData(await blob.arrayBuffer()));
      })
    );

    this.errors = results.filter((r) => r.status === 'rejected').map((r) => r.reason?.message ?? String(r.reason));
    // 音が復元できなかったパッドは並びから外す（押しても無音になるため）
    if (this.errors.length) {
      this.pads = this.pads.filter((pad) => this.buffers.has(pad.id));
      this.save();
    }
    this.emit();
  }

  /** 読み込んだファイルをパッドとして追加する。戻り値は追加できた数。 */
  async addFiles(fileList) {
    const files = [...fileList];
    let added = 0;
    const failed = [];

    for (const file of files) {
      try {
        const bytes = await file.arrayBuffer();
        const buffer = await this.engine.ctx.decodeAudioData(bytes.slice(0));
        const id = nextId();
        await putAudio(id, file);
        this.buffers.set(id, buffer);
        this.pads.push({
          id,
          kind: 'user',
          fileName: file.name,
          label: file.name.replace(/\.[^.]+$/, '').slice(0, 24),
          emoji: FALLBACK_EMOJI[this.pads.length % FALLBACK_EMOJI.length],
          key: this.freeKey(),
          gain: 1,
          mode: buffer.duration > 12 ? 'loop' : 'oneshot',
        });
        added += 1;
      } catch {
        failed.push(file.name);
      }
    }

    this.save();
    this.emit();
    return { added, failed };
  }

  /** 既存パッドの音だけを別ファイルに差し替える（並びやキー割り当ては維持）。 */
  async replaceAudio(padId, file) {
    const pad = this.get(padId);
    if (!pad) return false;
    const bytes = await file.arrayBuffer();
    const buffer = await this.engine.ctx.decodeAudioData(bytes.slice(0));

    if (pad.kind === 'builtin') {
      // 内蔵音を上書きすると戻せなくなるので、user 扱いに変えて別IDで保存する
      const oldId = pad.id;
      pad.id = nextId();
      pad.kind = 'user';
      delete pad.builtinId;
      this.buffers.delete(oldId);
    } else {
      await deleteAudio(pad.id);
    }

    pad.fileName = file.name;
    pad.label = file.name.replace(/\.[^.]+$/, '').slice(0, 24);
    await putAudio(pad.id, file);
    this.buffers.set(pad.id, buffer);
    this.save();
    this.emit();
    return true;
  }

  get(padId) {
    return this.pads.find((p) => p.id === padId) ?? null;
  }

  update(padId, patch) {
    const pad = this.get(padId);
    if (!pad) return;
    Object.assign(pad, patch);
    this.save();
    this.emit();
  }

  async remove(padId) {
    const pad = this.get(padId);
    if (!pad) return;
    this.stop(padId);
    this.pads = this.pads.filter((p) => p.id !== padId);
    this.buffers.delete(padId);
    if (pad.kind === 'user') await deleteAudio(padId);
    this.save();
    this.emit();
  }

  move(padId, offset) {
    const from = this.pads.findIndex((p) => p.id === padId);
    const to = from + offset;
    if (from < 0 || to < 0 || to >= this.pads.length) return;
    const [pad] = this.pads.splice(from, 1);
    this.pads.splice(to, 0, pad);
    this.save();
    this.emit();
  }

  /** 内蔵音のうち、まだパッドに載っていないものを戻す。 */
  async restoreBuiltin(builtinId) {
    const def = SFX_BY_ID.get(builtinId);
    if (!def) return;
    const id = `builtin:${def.id}`;
    if (this.get(id)) return;
    this.buffers.set(id, await renderBuiltin(def, this.engine.ctx.sampleRate));
    this.pads.push({
      id,
      kind: 'builtin',
      builtinId: def.id,
      label: def.label,
      emoji: def.emoji,
      key: this.freeKey(),
      gain: 1,
      mode: 'oneshot',
    });
    this.save();
    this.emit();
  }

  get missingBuiltins() {
    return SFX_DEFS.filter((def) => !this.get(`builtin:${def.id}`));
  }

  /** まだ使われていないショートカットキーを探す。 */
  freeKey() {
    const used = new Set(this.pads.map((p) => p.key).filter(Boolean));
    return DEFAULT_KEYS.find((k) => !used.has(k)) ?? '';
  }

  /** キーは1つのパッドにしか割り当てない。 */
  assignKey(padId, key) {
    const normalized = (key || '').trim().slice(0, 1).toUpperCase();
    for (const pad of this.pads) {
      if (pad.id !== padId && pad.key === normalized) pad.key = '';
    }
    this.update(padId, { key: normalized });
  }

  findByKey(key) {
    const upper = key.toUpperCase();
    return this.pads.find((p) => p.key && p.key.toUpperCase() === upper) ?? null;
  }

  isPlaying(padId) {
    return (this.playing.get(padId)?.size ?? 0) > 0;
  }

  /** パッドを鳴らす。ループ設定のパッドは、再度押すと止まる。 */
  play(padId) {
    const pad = this.get(padId);
    const buffer = this.buffers.get(padId);
    if (!pad || !buffer) return null;

    if (pad.mode === 'loop' && this.isPlaying(padId)) {
      this.stop(padId);
      return null;
    }

    const ctx = this.engine.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = pad.mode === 'loop';
    const gain = ctx.createGain();
    gain.gain.value = pad.gain ?? 1;
    src.connect(gain);
    gain.connect(this.engine.sfxBus);

    let set = this.playing.get(padId);
    if (!set) this.playing.set(padId, (set = new Set()));
    set.add(src);
    src.onended = () => {
      set.delete(src);
      this.emit();
    };

    src.start();
    this.emit();
    return src;
  }

  stop(padId) {
    const set = this.playing.get(padId);
    if (!set) return;
    for (const src of set) {
      try {
        src.stop();
      } catch {
        /* 既に停止済み */
      }
    }
    set.clear();
    this.emit();
  }

  stopAll() {
    for (const padId of this.playing.keys()) this.stop(padId);
  }

  duration(padId) {
    return this.buffers.get(padId)?.duration ?? 0;
  }
}

function normalizePad(pad) {
  return {
    id: String(pad.id),
    kind: pad.kind === 'user' ? 'user' : 'builtin',
    builtinId: pad.builtinId,
    fileName: pad.fileName,
    label: String(pad.label ?? '無題').slice(0, 24),
    emoji: String(pad.emoji ?? '🔊').slice(0, 4),
    key: String(pad.key ?? '').slice(0, 1).toUpperCase(),
    gain: Number.isFinite(pad.gain) ? Math.min(2, Math.max(0, pad.gain)) : 1,
    mode: pad.mode === 'loop' ? 'loop' : 'oneshot',
  };
}
