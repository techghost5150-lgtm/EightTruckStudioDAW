// Studio8 Shared Audio Bus — IndexedDB Storage + BroadcastChannel Cross-Tab Sync
// Keeps Recorder, Drum Machine, and Track Editor tightly linked while running in separate files/tabs.

const STUDIO8_DB_NAME = 'Studio8ModularDB';
const STUDIO8_DB_VERSION = 1;
const TRACK_COLORS = [
  '#38bdf8', '#f59e0b', '#10b981', '#a855f7',
  '#f43f5e', '#fb923c', '#06b6d4', '#eab308'
];
const DEFAULT_TRACK_NAMES = [
  'Track 1 (Vox)', 'Track 2 (Guitar)', 'Track 3 (Bass)', 'Track 4 (Keys)',
  'Track 5 (Lead)', 'Track 6 (Drums)', 'Track 7 (Perc)', 'Track 8 (FX)'
];

window.Studio8Bus = (() => {
  const channel = new BroadcastChannel('studio8_sync_v1');

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(STUDIO8_DB_NAME, STUDIO8_DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('trackAudio')) db.createObjectStore('trackAudio');
        if (!db.objectStoreNames.contains('padAudio')) db.createObjectStore('padAudio');
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function dbPut(storeName, key, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function dbGet(storeName, key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  async function dbDelete(storeName, key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  function defaultTrackMeta(i) {
    return {
      id: i,
      name: DEFAULT_TRACK_NAMES[i],
      color: TRACK_COLORS[i],
      armed: i === 0,
      muted: false,
      solo: false,
      includeInMix: true,
      volume: 0.9,
      pan: 0.0,
      offset: 0.0,
      clipGainDb: 0.0,
      fadeInSec: 0.0,
      fadeOutSec: 0.0,
      eqEnabled: true,
      eqLow: 0.0,
      eqMid: 0.0,
      eqHigh: 0.0,
      compEnabled: false,
      compAmount: 0.5,
      reverbSend: 0.0
    };
  }

  function defaultProjectState() {
    return {
      bpm: 120,
      metronomeEnabled: false,
      countInEnabled: true,
      timelineDuration: 32,
      tracks: Array.from({ length: 8 }, (_, i) => defaultTrackMeta(i))
    };
  }

  async function loadProjectState() {
    const saved = await dbGet('meta', 'project');
    if (saved && Array.isArray(saved.tracks) && saved.tracks.length === 8) return saved;
    const def = defaultProjectState();
    await dbPut('meta', 'project', def);
    return def;
  }

  async function saveProjectState(project, notify = true) {
    await dbPut('meta', 'project', project);
    if (notify) channel.postMessage({ type: 'PROJECT_UPDATED', ts: Date.now() });
  }

  async function saveTrackAudio(trackIdx, audioBuffer) {
    if (!audioBuffer) {
      await dbDelete('trackAudio', trackIdx);
    } else {
      const wavBlob = encodeAudioBufferToWav(audioBuffer);
      const arr = await wavBlob.arrayBuffer();
      await dbPut('trackAudio', trackIdx, arr);
    }
    channel.postMessage({ type: 'TRACK_AUDIO_UPDATED', trackIdx, ts: Date.now() });
  }

  async function loadTrackAudio(trackIdx, audioCtx) {
    const arr = await dbGet('trackAudio', trackIdx);
    if (!arr) return null;
    try {
      return await audioCtx.decodeAudioData(arr.slice(0));
    } catch (_) {
      return null;
    }
  }

  async function savePadAudio(padIdx, audioBuffer) {
    if (!audioBuffer) {
      await dbDelete('padAudio', padIdx);
    } else {
      const wavBlob = encodeAudioBufferToWav(audioBuffer);
      await dbPut('padAudio', padIdx, await wavBlob.arrayBuffer());
    }
  }

  async function loadPadAudio(padIdx, audioCtx) {
    const arr = await dbGet('padAudio', padIdx);
    if (!arr) return null;
    try {
      return await audioCtx.decodeAudioData(arr.slice(0));
    } catch (_) {
      return null;
    }
  }

  function encodeAudioBufferToWav(buffer) {
    const numCh = buffer.numberOfChannels;
    const sr = buffer.sampleRate;
    const len = buffer.length * numCh * 2 + 44;
    const view = new DataView(new ArrayBuffer(len));
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };

    writeStr(0, 'RIFF');
    view.setUint32(4, len - 8, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numCh, true);
    view.setUint32(24, sr, true);
    view.setUint32(28, sr * numCh * 2, true);
    view.setUint16(32, numCh * 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, len - 44, true);

    const channels = [];
    for (let c = 0; c < numCh; c++) channels.push(buffer.getChannelData(c));
    let offset = 44;
    for (let i = 0; i < buffer.length; i++) {
      for (let c = 0; c < numCh; c++) {
        const s = Math.max(-1, Math.min(1, channels[c][i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
        offset += 2;
      }
    }
    return new Blob([view], { type: 'audio/wav' });
  }

  function getReverbImpulse(ctx) {
    const duration = 2.0;
    const len = Math.floor(ctx.sampleRate * duration);
    const impulse = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.5);
      }
    }
    return impulse;
  }

  function openModule(mod, query = '') {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: 'OPEN_MODULE', module: mod, query });
    } else {
      window.open(`${mod}.html${query}`, `studio8_${mod}`);
    }
  }

  function toast(msg) {
    let area = document.getElementById('toast-area');
    if (!area) {
      area = document.createElement('div');
      area.id = 'toast-area';
      area.className = 'toast-area';
      document.body.appendChild(area);
    }
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    area.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 220); }, 2500);
  }

  function formatDb(val) {
    if (val <= 0.001) return '-∞dB';
    const db = 20 * Math.log10(val);
    return (db >= 0 ? '+' : '') + db.toFixed(1) + 'dB';
  }

  function formatPan(val) {
    if (Math.abs(val) < 0.02) return 'C';
    return val < 0 ? `L${Math.round(-val * 100)}` : `R${Math.round(val * 100)}`;
  }

  return {
    channel,
    TRACK_COLORS,
    DEFAULT_TRACK_NAMES,
    loadProjectState,
    saveProjectState,
    saveTrackAudio,
    loadTrackAudio,
    savePadAudio,
    loadPadAudio,
    encodeAudioBufferToWav,
    getReverbImpulse,
    openModule,
    toast,
    formatDb,
    formatPan
  };
})();
