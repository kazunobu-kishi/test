// 画面と音のつなぎこみ。

import { Engine } from './engine.js';
import { PadBank } from './padbank.js';
import { Deck, formatTime } from './decks.js';
import { Recorder } from './recorder.js';
import { audioUsage } from './storage.js';
import {
  captureState,
  applyState,
  allPresets,
  loadUserPresets,
  saveUserPresets,
  saveLastState,
  loadLastState,
} from './presets.js';

const $ = (id) => document.getElementById(id);
const pct = (v) => `${Math.round(v * 100)}%`;

const engine = new Engine();
const bank = new PadBank(engine);
const recorder = new Recorder(engine);
const decks = { A: new Deck(engine, 'A'), B: new Deck(engine, 'B') };

const statusEl = $('status');
let statusTimer = 0;

function setStatus(message, kind = '') {
  statusEl.textContent = message;
  statusEl.className = `status ${kind}`.trim();
  clearTimeout(statusTimer);
  if (kind === 'ok') statusTimer = setTimeout(() => setStatus(idleStatus()), 4000);
}

function idleStatus() {
  if (!engine.micStream) return 'マイクはまだ未接続です。曲と効果音だけでも録音できます。';
  return 'マイク接続済み。スペースキーを押している間だけ声が乗ります。';
}

/** input[type=range] と音のパラメータを結びつける。 */
function bindRange(id, apply, format = pct) {
  const input = $(id);
  const out = document.querySelector(`output[for="${id}"]`);
  const update = () => {
    const value = parseFloat(input.value);
    if (out) out.textContent = format(value);
    apply(value);
  };
  input.addEventListener('input', update);
  update();
  return input;
}

/** チェックボックスとエフェクトのON/OFFを結びつける。 */
function bindEffectToggle(id, effect) {
  const input = $(id);
  const card = input.closest('.fx');
  const update = () => {
    effect.setEnabled(input.checked);
    card.classList.toggle('on', input.checked);
  };
  input.addEventListener('change', update);
  update();
  return input;
}

// ---------------------------------------------------------------------------
// マイク
// ---------------------------------------------------------------------------

let pttHeld = false;
const talkBtn = $('talkBtn');
const micLatch = $('micLatch');

function refreshTalk() {
  const on = engine.micStream != null && (pttHeld || micLatch.checked);
  engine.setTalking(on);
  talkBtn.classList.toggle('live', on);
}

$('micConnect').addEventListener('click', async () => {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    setStatus(
      'マイクを使うには http://localhost または https:// で開く必要があります。「npm start」で起動し直してください。',
      'error'
    );
    return;
  }
  try {
    await engine.resume();
    await engine.connectMic();
    talkBtn.disabled = false;
    micLatch.disabled = false;
    $('micConnect').textContent = 'マイク接続済み';
    $('micConnect').disabled = true;
    setStatus('マイクをつなぎました。', 'ok');
  } catch (err) {
    const message =
      err.name === 'NotAllowedError'
        ? 'マイクの使用が許可されませんでした。ブラウザのアドレスバーの許可設定を確認してください。'
        : err.name === 'NotFoundError'
          ? 'マイクが見つかりませんでした。接続を確認してください。'
          : `マイクを開けませんでした: ${err.message}`;
    setStatus(message, 'error');
  }
});

talkBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  talkBtn.setPointerCapture?.(e.pointerId);
  pttHeld = true;
  refreshTalk();
});
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) {
  talkBtn.addEventListener(ev, () => {
    pttHeld = false;
    refreshTalk();
  });
}
micLatch.addEventListener('change', refreshTalk);
micLatch.disabled = true;

bindRange('micTrim', (v) => engine.setMicTrim(v), (v) => v.toFixed(2));
bindRange('duck', (v) => engine.setDuckAmount(v));
$('micMonitor').addEventListener('change', (e) => {
  engine.setMicMonitor(e.target.checked ? 1 : 0);
  if (e.target.checked) setStatus('モニターON。スピーカーだとハウリングするのでヘッドホンを使ってください。');
});

// ---------------------------------------------------------------------------
// エフェクト
// ---------------------------------------------------------------------------

const fxToggles = [
  bindEffectToggle('fxComp', engine.effects.comp),
  bindEffectToggle('fxEcho', engine.effects.echo),
  bindEffectToggle('fxReverb', engine.effects.reverb),
  bindEffectToggle('fxRadio', engine.effects.radio),
  bindEffectToggle('fxRobot', engine.effects.robot),
];

bindRange('compAmount', (v) => engine.effects.comp.setAmount(v));
bindRange('echoTime', (v) => engine.effects.echo.setTime(v), (v) => `${Math.round(v * 1000)}ms`);
bindRange('echoFb', (v) => engine.effects.echo.setFeedback(v));
bindRange('echoMix', (v) => engine.effects.echo.setMix(v));
bindRange('revSize', (v) => engine.effects.reverb.setSize(v), (v) => `${v.toFixed(1)}秒`);
bindRange('revMix', (v) => engine.effects.reverb.setMix(v));
bindRange('radioDrive', (v) => engine.effects.radio.setDrive(v), (v) => String(Math.round(v)));
bindRange('radioMix', (v) => engine.effects.radio.setMix(v));
bindRange('robotFreq', (v) => engine.effects.robot.setFrequency(v), (v) => `${Math.round(v)}Hz`);
bindRange('robotMix', (v) => engine.effects.robot.setMix(v));

$('fxReset').addEventListener('click', () => {
  for (const input of fxToggles) {
    input.checked = false;
    input.dispatchEvent(new Event('change'));
  }
  setStatus('エフェクトを全部OFFにしました。', 'ok');
});

// ---------------------------------------------------------------------------
// 効果音パッド
// ---------------------------------------------------------------------------

const padsEl = $('pads');
const padListEl = $('padList');
const padManager = $('padManager');
const padPanel = $('padPanel');

async function firePad(padId) {
  await engine.resume();
  bank.play(padId);
  const el = padsEl.querySelector(`[data-pad="${CSS.escape(padId)}"]`);
  if (el) {
    el.classList.add('hit');
    setTimeout(() => el.classList.remove('hit'), 130);
  }
}

function renderPads() {
  padsEl.replaceChildren();

  if (!bank.pads.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = 'パッドが空です。「音源を追加」から音声ファイルを読み込んでください。';
    padsEl.appendChild(empty);
    return;
  }

  for (const pad of bank.pads) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'pad';
    el.dataset.pad = pad.id;
    el.classList.toggle('looping', pad.mode === 'loop' && bank.isPlaying(pad.id));

    const key = document.createElement('span');
    key.className = 'pad-key';
    key.textContent = pad.key || '';

    const emoji = document.createElement('span');
    emoji.className = 'pad-emoji';
    emoji.textContent = pad.emoji;

    const label = document.createElement('span');
    label.className = 'pad-label';
    label.textContent = pad.label;

    el.append(key, emoji, label);
    if (pad.mode === 'loop') {
      const badge = document.createElement('span');
      badge.className = 'pad-loop';
      badge.textContent = '⟳';
      el.appendChild(badge);
    }

    el.addEventListener('click', () => firePad(pad.id));

    // 個別のパッドへのドロップは「その音だけ差し替え」
    el.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.stopPropagation();
      el.classList.add('dragover');
    });
    el.addEventListener('dragleave', () => el.classList.remove('dragover'));
    el.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      el.classList.remove('dragover');
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      await engine.resume();
      try {
        await bank.replaceAudio(pad.id, file);
        setStatus(`「${file.name}」に差し替えました。`, 'ok');
      } catch {
        setStatus('この音声ファイルは読み込めませんでした。', 'error');
      }
    });

    padsEl.appendChild(el);
  }
}

function renderManager() {
  padListEl.replaceChildren();

  bank.pads.forEach((pad, index) => {
    const row = document.createElement('li');
    row.className = 'pad-row';

    const move = document.createElement('span');
    move.className = 'pad-row-move';
    for (const [dir, glyph] of [[-1, '↑'], [1, '↓']]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini';
      btn.textContent = glyph;
      btn.disabled = dir < 0 ? index === 0 : index === bank.pads.length - 1;
      btn.addEventListener('click', () => bank.move(pad.id, dir));
      move.appendChild(btn);
    }

    const emoji = document.createElement('input');
    emoji.className = 'pad-emoji-input';
    emoji.value = pad.emoji;
    emoji.maxLength = 4;
    emoji.setAttribute('aria-label', 'アイコン');
    emoji.addEventListener('change', () => bank.update(pad.id, { emoji: emoji.value || '🔊' }));

    const name = document.createElement('input');
    name.className = 'pad-name-input';
    name.value = pad.label;
    name.maxLength = 24;
    name.setAttribute('aria-label', '名前');
    name.addEventListener('change', () => bank.update(pad.id, { label: name.value.trim() || '無題' }));

    const key = document.createElement('input');
    key.className = 'pad-key-input';
    key.value = pad.key;
    key.maxLength = 1;
    key.placeholder = '—';
    key.setAttribute('aria-label', 'ショートカットキー');
    key.addEventListener('change', () => bank.assignKey(pad.id, key.value));

    const gain = document.createElement('input');
    gain.className = 'pad-gain';
    gain.type = 'range';
    gain.min = '0';
    gain.max = '2';
    gain.step = '0.01';
    gain.value = String(pad.gain);
    gain.setAttribute('aria-label', '音量');
    gain.addEventListener('input', () => {
      pad.gain = parseFloat(gain.value);
    });
    gain.addEventListener('change', () => bank.update(pad.id, { gain: parseFloat(gain.value) }));

    const mode = document.createElement('select');
    mode.className = 'pad-mode';
    mode.setAttribute('aria-label', '再生モード');
    for (const [value, text] of [['oneshot', '単発'], ['loop', 'ループ']]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      mode.appendChild(opt);
    }
    mode.value = pad.mode;
    mode.addEventListener('change', () => bank.update(pad.id, { mode: mode.value }));

    const info = document.createElement('span');
    info.className = 'pad-dur';
    info.textContent = `${bank.duration(pad.id).toFixed(1)}秒`;
    info.title = pad.kind === 'builtin' ? '内蔵の合成音' : (pad.fileName ?? '読み込んだファイル');

    const replace = document.createElement('label');
    replace.className = 'mini pad-replace';
    replace.textContent = '差替';
    const replaceInput = document.createElement('input');
    replaceInput.type = 'file';
    replaceInput.accept = 'audio/*';
    replaceInput.hidden = true;
    replaceInput.addEventListener('change', async () => {
      const file = replaceInput.files?.[0];
      if (!file) return;
      await engine.resume();
      try {
        await bank.replaceAudio(pad.id, file);
        setStatus(`「${file.name}」に差し替えました。`, 'ok');
      } catch {
        setStatus('この音声ファイルは読み込めませんでした。', 'error');
      }
    });
    replace.appendChild(replaceInput);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'mini danger pad-delete';
    del.textContent = '削除';
    del.addEventListener('click', () => bank.remove(pad.id));

    row.append(move, emoji, name, key, gain, mode, info, replace, del);
    padListEl.appendChild(row);
  });

  // 外した内蔵音は復活できるようにしておく
  const missing = bank.missingBuiltins;
  const restore = $('padRestore');
  const restoreList = $('padRestoreList');
  restore.hidden = missing.length === 0;
  restoreList.replaceChildren();
  for (const def of missing) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mini';
    btn.textContent = `${def.emoji} ${def.label}`;
    btn.addEventListener('click', () => bank.restoreBuiltin(def.id));
    restoreList.appendChild(btn);
  }

  audioUsage().then((bytes) => {
    const userCount = bank.pads.filter((p) => p.kind === 'user').length;
    $('padUsage').textContent = `${bank.pads.length}個（うち読み込み ${userCount}個・${(bytes / 1024 / 1024).toFixed(1)}MB）`;
  });
}

bank.onChange(() => {
  renderPads();
  if (!padManager.hidden) renderManager();
});

$('padManageBtn').addEventListener('click', (e) => {
  const open = padManager.hidden;
  padManager.hidden = !open;
  e.currentTarget.setAttribute('aria-expanded', String(open));
  e.currentTarget.textContent = open ? '管理を閉じる' : '管理';
  if (open) renderManager();
});

async function addPadFiles(files) {
  if (!files?.length) return;
  await engine.resume();
  const { added, failed } = await bank.addFiles(files);
  if (added && !failed.length) setStatus(`${added}個の音源を追加しました。`, 'ok');
  else if (added) setStatus(`${added}個を追加しました。読み込めなかったファイル: ${failed.join('、')}`, 'error');
  else setStatus(`読み込めませんでした: ${failed.join('、')}`, 'error');
}

$('padAdd').addEventListener('change', async (e) => {
  await addPadFiles(e.target.files);
  e.target.value = '';
});

padPanel.addEventListener('dragover', (e) => {
  e.preventDefault();
  padPanel.classList.add('dragover');
});
padPanel.addEventListener('dragleave', (e) => {
  if (!padPanel.contains(e.relatedTarget)) padPanel.classList.remove('dragover');
});
padPanel.addEventListener('drop', async (e) => {
  e.preventDefault();
  padPanel.classList.remove('dragover');
  await addPadFiles(e.dataTransfer?.files);
});

bindRange('sfxLevel', (v) => engine.setSfxLevel(v));
$('sfxStop').addEventListener('click', () => bank.stopAll());

// ---------------------------------------------------------------------------
// デッキ
// ---------------------------------------------------------------------------

const deckGrid = $('deckGrid');

for (const id of ['A', 'B']) {
  const deck = decks[id];
  const el = document.createElement('div');
  el.className = 'deck';
  el.innerHTML = `
    <div class="deck-head">
      <span class="deck-id">${id}</span>
      <span class="deck-title" data-role="title">曲が入っていません</span>
      <label class="btn deck-load">読み込み<input type="file" accept="audio/*" data-role="file" hidden /></label>
    </div>
    <div class="deck-seek">
      <input type="range" min="0" max="1000" value="0" step="1" data-role="seek" aria-label="再生位置" />
      <span class="deck-time" data-role="time">--:-- / --:--</span>
    </div>
    <div class="deck-buttons">
      <button class="btn" type="button" data-role="play">▶ 再生</button>
      <button class="btn btn-ghost" type="button" data-role="cue">⏮ 頭出し</button>
      <label class="switch"><input type="checkbox" data-role="loop" /><span>ループ</span></label>
    </div>
    <div class="ctl">
      <label>音量</label>
      <input type="range" min="0" max="1.5" step="0.01" value="1" data-role="vol" />
      <output data-role="volOut">100%</output>
    </div>
    <div class="ctl">
      <label>速さ</label>
      <input type="range" min="0.5" max="1.5" step="0.01" value="1" data-role="rate" />
      <output data-role="rateOut">1.00x</output>
    </div>
    <label class="switch"><input type="checkbox" checked data-role="pitch" /><span>速さを変えても音程は保つ</span></label>
    <div class="deck-drop">ここに音楽ファイルをドロップ</div>`;

  const q = (role) => el.querySelector(`[data-role="${role}"]`);
  const [titleEl, fileEl, seekEl, timeEl, playEl, cueEl, loopEl, volEl, volOut, rateEl, rateOut, pitchEl] = [
    'title', 'file', 'seek', 'time', 'play', 'cue', 'loop', 'vol', 'volOut', 'rate', 'rateOut', 'pitch',
  ].map(q);

  const loadFile = (file) => {
    if (!file) return;
    deck.load(file);
    setStatus(`デッキ${id}に「${file.name}」を読み込みました。`, 'ok');
  };

  fileEl.addEventListener('change', (e) => loadFile(e.target.files[0]));
  el.addEventListener('dragover', (e) => {
    e.preventDefault();
    el.classList.add('dragover');
  });
  el.addEventListener('dragleave', () => el.classList.remove('dragover'));
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    el.classList.remove('dragover');
    loadFile(e.dataTransfer?.files?.[0]);
  });

  playEl.addEventListener('click', () => deck.toggle());
  cueEl.addEventListener('click', () => deck.cue());
  loopEl.addEventListener('change', (e) => deck.setLoop(e.target.checked));

  let seeking = false;
  seekEl.addEventListener('pointerdown', () => (seeking = true));
  seekEl.addEventListener('change', () => {
    deck.seekRatio(seekEl.value / 1000);
    seeking = false;
  });

  const applyRate = () => {
    const rate = parseFloat(rateEl.value);
    rateOut.textContent = `${rate.toFixed(2)}x`;
    deck.setRate(rate, pitchEl.checked);
  };
  rateEl.addEventListener('input', applyRate);
  pitchEl.addEventListener('change', applyRate);
  volEl.addEventListener('input', () => {
    volOut.textContent = pct(parseFloat(volEl.value));
    deck.setVolume(parseFloat(volEl.value));
  });

  deck.onChange(() => {
    el.classList.toggle('playing', deck.isPlaying);
    el.classList.toggle('loaded', Boolean(deck.el.src));
    titleEl.textContent = deck.title || '曲が入っていません';
    playEl.textContent = deck.isPlaying ? '⏸ 一時停止' : '▶ 再生';
    timeEl.textContent = `${formatTime(deck.el.currentTime)} / ${formatTime(deck.el.duration)}`;
    if (!seeking) seekEl.value = String(Math.round(deck.progress * 1000));
  });

  applyRate();
  deck.setVolume(1);
  deck.emit();
  deckGrid.appendChild(el);
}

bindRange('musicLevel', (v) => engine.setMusicLevel(v));

// ---------------------------------------------------------------------------
// 出力
// ---------------------------------------------------------------------------

bindRange('master', (v) => engine.setMaster(v));
bindRange('monitor', (v) => engine.setMonitor(v));

// ---------------------------------------------------------------------------
// プリセット
// ---------------------------------------------------------------------------

const presetSelect = $('presetSelect');
const presetName = $('presetName');
let userPresets = loadUserPresets();

function renderPresets(selectName) {
  const previous = selectName ?? presetSelect.value;
  presetSelect.replaceChildren();

  const factoryGroup = document.createElement('optgroup');
  factoryGroup.label = '内蔵';
  const userGroup = document.createElement('optgroup');
  userGroup.label = '自分のプリセット';

  for (const preset of allPresets(userPresets)) {
    const opt = document.createElement('option');
    opt.value = preset.name;
    opt.textContent = preset.name;
    (preset.builtin ? factoryGroup : userGroup).appendChild(opt);
  }

  presetSelect.appendChild(factoryGroup);
  if (userGroup.children.length) presetSelect.appendChild(userGroup);
  if (previous) presetSelect.value = previous;
}

function findPreset(name) {
  return allPresets(userPresets).find((p) => p.name === name) ?? null;
}

$('presetApply').addEventListener('click', () => {
  const preset = findPreset(presetSelect.value);
  if (!preset) return;
  applyState(preset.state);
  setStatus(`プリセット「${preset.name}」を呼び出しました。`, 'ok');
});

$('presetSave').addEventListener('click', () => {
  const name = presetName.value.trim() || presetSelect.value;
  if (!name) {
    setStatus('プリセット名を入力してください。', 'error');
    return;
  }
  if (findPreset(name)?.builtin) {
    setStatus('内蔵プリセットは上書きできません。別の名前で保存してください。', 'error');
    return;
  }
  const state = captureState();
  const existing = userPresets.find((p) => p.name === name);
  if (existing) existing.state = state;
  else userPresets.push({ name, state });
  saveUserPresets(userPresets);
  renderPresets(name);
  presetName.value = '';
  setStatus(`プリセット「${name}」を保存しました。`, 'ok');
});

$('presetDelete').addEventListener('click', () => {
  const name = presetSelect.value;
  if (findPreset(name)?.builtin) {
    setStatus('内蔵プリセットは削除できません。', 'error');
    return;
  }
  userPresets = userPresets.filter((p) => p.name !== name);
  saveUserPresets(userPresets);
  renderPresets();
  setStatus(`プリセット「${name}」を削除しました。`, 'ok');
});

$('presetExport').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ version: 1, presets: userPresets }, null, 2)], {
    type: 'application/json',
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'radio-studio-presets.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  setStatus('プリセットを書き出しました。（音源ファイルは含まれません）', 'ok');
});

$('presetImport').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const incoming = Array.isArray(data?.presets) ? data.presets : [];
    let count = 0;
    for (const preset of incoming) {
      if (typeof preset?.name !== 'string' || !preset.state) continue;
      const existing = userPresets.find((p) => p.name === preset.name);
      if (existing) existing.state = preset.state;
      else userPresets.push({ name: preset.name, state: preset.state });
      count += 1;
    }
    saveUserPresets(userPresets);
    renderPresets();
    setStatus(count ? `${count}個のプリセットを読み込みました。` : '読み込めるプリセットがありませんでした。', count ? 'ok' : 'error');
  } catch {
    setStatus('プリセットファイルを読めませんでした。', 'error');
  }
});

// 触ったツマミは自動的に覚えておき、次回開いたときに復元する
let autosaveTimer = 0;
document.addEventListener('input', () => {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => saveLastState(captureState()), 400);
});
document.addEventListener('change', () => {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => saveLastState(captureState()), 400);
});

// ---------------------------------------------------------------------------
// 録音
// ---------------------------------------------------------------------------

const recBtn = $('recBtn');
const recLabel = $('recLabel');
const pauseBtn = $('pauseBtn');
const recTime = $('recTime');
const takesEl = $('takes');
let takeCount = 0;

recorder.onStateChange = () => {
  const active = recorder.state !== 'inactive';
  document.body.classList.toggle('is-recording', recorder.state === 'recording');
  recLabel.textContent = active ? '停止' : '録音';
  recBtn.setAttribute('aria-pressed', String(active));
  pauseBtn.disabled = !active;
  pauseBtn.textContent = recorder.state === 'paused' ? '▶' : '‖';
  if (!active) recTime.textContent = '00:00';
};

recorder.onTake = (take) => {
  takeCount += 1;
  addTake(take, takeCount);
  setStatus('録音を保存しました。下の一覧から再生・ダウンロードできます。', 'ok');
};

recBtn.addEventListener('click', async () => {
  if (recorder.state !== 'inactive') {
    recorder.stop();
    return;
  }
  try {
    await recorder.start();
    setStatus('録音中です。');
  } catch (err) {
    setStatus(err.message, 'error');
  }
});

pauseBtn.addEventListener('click', () => recorder.togglePause());

function addTake(take, number) {
  takesEl.querySelector('.takes-empty')?.remove();

  const stamp = take.recordedAt;
  const two = (n) => String(n).padStart(2, '0');
  const filename = `radio-take${two(number)}-${stamp.getFullYear()}${two(stamp.getMonth() + 1)}${two(
    stamp.getDate()
  )}-${two(stamp.getHours())}${two(stamp.getMinutes())}.${take.extension}`;

  const li = document.createElement('li');
  li.className = 'take';

  const name = document.createElement('span');
  name.className = 'take-name';
  name.textContent = `TAKE ${two(number)}`;

  const meta = document.createElement('span');
  meta.className = 'take-meta';
  meta.textContent = `長さ ${formatTime(take.seconds)} ・ ${two(stamp.getHours())}:${two(
    stamp.getMinutes()
  )} 録音 ・ ${(take.blob.size / 1024).toFixed(0)}KB`;

  const audio = document.createElement('audio');
  audio.controls = true;
  audio.src = take.url;

  const save = document.createElement('a');
  save.className = 'btn';
  save.href = take.url;
  save.download = filename;
  save.textContent = '保存';

  const del = document.createElement('button');
  del.className = 'btn btn-ghost';
  del.type = 'button';
  del.textContent = '削除';
  del.addEventListener('click', () => {
    audio.pause();
    URL.revokeObjectURL(take.url);
    li.remove();
    if (!takesEl.children.length) {
      const empty = document.createElement('li');
      empty.className = 'takes-empty';
      empty.textContent = 'まだ録音がありません。右上の「録音」から始めてください。';
      takesEl.appendChild(empty);
    }
  });

  li.append(name, meta, audio, save, del);
  takesEl.prepend(li);
}

// ---------------------------------------------------------------------------
// キーボードショートカット
// ---------------------------------------------------------------------------

const isTyping = (el) =>
  el && ((el.tagName === 'INPUT' && el.type !== 'range') || el.tagName === 'TEXTAREA' || el.isContentEditable);

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (isTyping(e.target)) return;

  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat && engine.micStream) {
      pttHeld = true;
      refreshTalk();
    }
    return;
  }

  // パッドに割り当てたキーを最優先で見る
  if (e.key.length === 1) {
    const pad = bank.findByKey(e.key);
    if (pad) {
      e.preventDefault();
      firePad(pad.id);
      return;
    }
  }

  switch (e.key.toLowerCase()) {
    case 'r':
      e.preventDefault();
      recBtn.click();
      break;
    case 'a':
      e.preventDefault();
      decks.A.toggle();
      break;
    case 'b':
      e.preventDefault();
      decks.B.toggle();
      break;
  }
});

document.addEventListener('keyup', (e) => {
  if (e.code === 'Space') {
    pttHeld = false;
    refreshTalk();
  }
});

// ---------------------------------------------------------------------------
// メーターと時計
// ---------------------------------------------------------------------------

const meterFill = $('meterFill');
const meterPeak = $('meterPeak');
let peakHold = 0;

function tick() {
  if (engine.state === 'running') {
    const { rms, peak } = engine.readLevel();
    // 見た目の振れ幅を耳の感覚に近づけるため、平方根で持ち上げる
    const level = Math.min(1, Math.sqrt(rms * 3.5));
    peakHold = Math.max(peak, peakHold * 0.94);
    meterFill.style.left = `${level * 100}%`;
    meterPeak.style.left = `${Math.min(1, peakHold) * 100}%`;
  }

  if (recorder.state !== 'inactive') {
    const s = recorder.elapsed;
    recTime.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  }

  requestAnimationFrame(tick);
}

// ---------------------------------------------------------------------------
// 起動
// ---------------------------------------------------------------------------

// ブラウザの制約で、最初のクリックまで音を出せない
const unlock = () => engine.resume().then(() => setStatus(idleStatus()));
document.addEventListener('pointerdown', unlock, { once: true });
document.addEventListener('keydown', unlock, { once: true });

(async function init() {
  renderPresets('ラジオDJ');

  try {
    await bank.init();
  } catch (err) {
    setStatus(`効果音の準備に失敗しました: ${err.message}`, 'error');
  }
  renderPads();

  applyState(loadLastState());

  if (!recorder.supported) {
    recBtn.disabled = true;
    setStatus('このブラウザは録音に対応していません。Chrome か Firefox をお試しください。', 'error');
  } else if (!window.isSecureContext) {
    setStatus('マイクを使うには「npm start」で起動して http://localhost から開いてください。', 'error');
  } else if (bank.errors.length) {
    setStatus(`一部の音源を復元できませんでした: ${bank.errors.join(' / ')}`, 'error');
  } else {
    setStatus(idleStatus());
  }

  recorder.onStateChange();
  requestAnimationFrame(tick);
})();
