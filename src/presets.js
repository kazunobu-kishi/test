// プリセット。
//
// 卓のツマミ（スライダーとスイッチ）の状態をまとめて記録・呼び出しする。
// 保存対象は id で列挙した DOM の入力要素なので、コントロールを増やしても
// CONTROL_IDS に足すだけで自動的にプリセットへ含まれる。

import { readJson, writeJson, KEYS } from './storage.js';

export const CONTROL_IDS = [
  'micTrim',
  'duck',
  'master',
  'monitor',
  'musicLevel',
  'sfxLevel',
  'fxComp',
  'compAmount',
  'fxEcho',
  'echoTime',
  'echoFb',
  'echoMix',
  'fxReverb',
  'revSize',
  'revMix',
  'fxRadio',
  'radioDrive',
  'radioMix',
  'fxRobot',
  'robotFreq',
  'robotMix',
];

// マイクをスピーカーに返す設定だけは復元しない。
// 前回ONのまま終了していると、開いた瞬間にハウリングして驚くため。
const NEVER_RESTORE = new Set(['micMonitor']);

export function captureState() {
  const state = {};
  for (const id of CONTROL_IDS) {
    const el = document.getElementById(id);
    if (!el) continue;
    state[id] = el.type === 'checkbox' ? el.checked : parseFloat(el.value);
  }
  return state;
}

export function applyState(state) {
  if (!state) return;
  for (const [id, value] of Object.entries(state)) {
    if (NEVER_RESTORE.has(id)) continue;
    const el = document.getElementById(id);
    if (!el) continue;
    if (el.type === 'checkbox') {
      el.checked = Boolean(value);
      el.dispatchEvent(new Event('change'));
    } else {
      if (!Number.isFinite(value)) continue;
      el.value = String(value);
      el.dispatchEvent(new Event('input'));
    }
  }
}

/** 出荷時プリセット。呼び出しの起点になる定番の音作り。 */
export const FACTORY_PRESETS = [
  {
    name: '素の声',
    builtin: true,
    state: {
      fxComp: true, compAmount: 0.3,
      fxEcho: false, fxReverb: false, fxRadio: false, fxRobot: false,
      micTrim: 1, duck: 0.25,
    },
  },
  {
    name: 'ラジオDJ',
    builtin: true,
    state: {
      fxComp: true, compAmount: 0.7,
      fxEcho: true, echoTime: 0.16, echoFb: 0.18, echoMix: 0.16,
      fxReverb: true, revSize: 0.9, revMix: 0.14,
      fxRadio: false, fxRobot: false,
      micTrim: 1.15, duck: 0.18,
    },
  },
  {
    name: '実況・ゲーム配信',
    builtin: true,
    state: {
      fxComp: true, compAmount: 0.85,
      fxEcho: false, fxReverb: false, fxRadio: false, fxRobot: false,
      micTrim: 1.2, duck: 0.12, musicLevel: 0.55,
    },
  },
  {
    name: '電話ごしの声',
    builtin: true,
    state: {
      fxComp: true, compAmount: 0.6,
      fxRadio: true, radioDrive: 18, radioMix: 1,
      fxEcho: false, fxReverb: false, fxRobot: false,
    },
  },
  {
    name: '大ホール',
    builtin: true,
    state: {
      fxComp: true, compAmount: 0.4,
      fxReverb: true, revSize: 4.2, revMix: 0.55,
      fxEcho: true, echoTime: 0.42, echoFb: 0.3, echoMix: 0.25,
      fxRadio: false, fxRobot: false,
    },
  },
  {
    name: 'ロボット',
    builtin: true,
    state: {
      fxComp: true, compAmount: 0.5,
      fxRobot: true, robotFreq: 58, robotMix: 0.9,
      fxRadio: true, radioDrive: 10, radioMix: 0.5,
      fxEcho: false, fxReverb: false,
    },
  },
];

export function loadUserPresets() {
  const stored = readJson(KEYS.presets, []);
  return Array.isArray(stored) ? stored.filter((p) => p && typeof p.name === 'string' && p.state) : [];
}

export function saveUserPresets(presets) {
  writeJson(KEYS.presets, presets);
}

export function allPresets(userPresets) {
  return [...FACTORY_PRESETS, ...userPresets];
}

export function saveLastState(state) {
  writeJson(KEYS.lastState, state);
}

export function loadLastState() {
  return readJson(KEYS.lastState, null);
}
