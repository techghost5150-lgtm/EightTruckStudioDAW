// Studio8 — Track Editor & Drag-and-Drop Final Mixdown Arranger
(() => {
  const bus = window.Studio8Bus;
  let audioCtx = null;
  let project = null;
  const buffers = Array(8).fill(null);
  let trackIdx = 0;
  let buffer = null;
  let undoStack = [];
  let redoStack = [];
  let selStart = 0;
  let selEnd = 0;
  let isDraggingSel = false;
  let previewSrc = null;
  let mixSources = [];
  let isMixPlaying = false;
  let mixPlayheadSec = 0;
  let mixStartCtxTime = 0;
  let mixStartOffset = 0;
  let mixRaf = null;

  function ensureAudio() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  }

  function setStatus(msg) { document.getElementById('e-status').textContent = msg; }

  function cloneBuffer(src) {
    const out = audioCtx.createBuffer(src.numberOfChannels, src.length, src.sampleRate);
    for (let c = 0; c < src.numberOfChannels; c++) out.getChannelData(c).set(src.getChannelData(c));
    return out;
  }

  function pushUndo() {
    if (!buffer) return;
    undoStack.push(cloneBuffer(buffer));
    if (undoStack.length > 15) undoStack.shift();
    redoStack = [];
    updateUndoBtns();
  }

  function updateUndoBtns() {
    document.getElementById('btn-undo').disabled = undoStack.length === 0;
    document.getElementById('btn-redo').disabled = redoStack.length === 0;
  }

  function formatDur(b) {
    if (!b) return 'Empty';
    return `${b.duration.toFixed(1)}s`;
  }

  function renderAllTracksList() {
    const list = document.getElementById('all-tracks-list');
    list.innerHTML = '';
    project.tracks.forEach((t, i) => {
      const card = document.createElement('div');
      card.className = `track-chip-card ${i === trackIdx ? 'active' : ''}`;
      card.draggable = true;
      card.dataset.trackId = i;
      const inMix = t.includeInMix !== false;
      card.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;">
          <span class="track-badge mono" style="background:${t.color};">${i + 1}</span>
          <div style="min-width:0;flex:1;">
            <div style="font-size:12px;font-weight:700;color:#f1f5f9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${t.name}</div>
            <div class="mono" style="font-size:9px;color:${buffers[i] ? '#38bdf8' : '#475569'};">${formatDur(buffers[i])} • @${(t.offset || 0).toFixed(1)}s</div>
          </div>
        </div>
        <button type="button" class="mix-pill mono ${inMix ? 'on' : 'off'}" data-toggle-mix="${i}" title="Toggle inclusion in Final Mixdown">
          ${inMix ? 'IN MIX' : '+ MIX'}
        </button>
      `;

      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-toggle-mix]')) return;
        selectTrack(i);
      });

      card.querySelector('[data-toggle-mix]').addEventListener('click', (e) => {
        e.stopPropagation();
        t.includeInMix = !(t.includeInMix !== false);
        bus.saveProjectState(project);
        syncMixUI();
        renderAllTracksList();
        renderMixdownZone();
      });

      card.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/plain', String(i));
        e.dataTransfer.effectAllowed = 'copy';
      });

      list.appendChild(card);
    });
  }

  function renderMixdownZone() {
    const chips = document.getElementById('mixdown-chips');
    chips.innerHTML = '';
    const included = project.tracks.filter(t => t.includeInMix !== false);
    if (included.length === 0) {
      chips.innerHTML = '<span style="font-size:11px;color:#64748b;font-style:italic;">Drop tracks here (or click + MIX) to build the Main Final Mixdown.</span>';
    } else {
      included.forEach(t => {
        const chip = document.createElement('div');
        chip.className = 'mix-item';
        chip.style.borderColor = t.color;
        chip.innerHTML = `
          <span style="width:8px;height:8px;border-radius:50%;background:${t.color};display:inline-block;"></span>
          <span>${t.id + 1}: ${t.name}</span>
          <span class="mono" style="font-size:9px;color:#94a3b8;">${formatDur(buffers[t.id])}</span>
          <button type="button" title="Remove from Final Mixdown" data-rm="${t.id}">✕</button>
        `;
        chip.querySelector('button').onclick = () => {
          t.includeInMix = false;
          bus.saveProjectState(project);
          syncMixUI();
          renderAllTracksList();
          renderMixdownZone();
        };
        chips.appendChild(chip);
      });
    }
    drawMixdownPreview();
  }

  function drawMixdownPreview() {
    const canvas = document.getElementById('mixdown-canvas');
    const wrap = canvas.parentElement;
    const dpr = window.devicePixelRatio || 1;
    const w = wrap.clientWidth || 600;
    const h = wrap.clientHeight || 62;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    let maxDur = 8;
    const active = project.tracks.filter((t, i) => t.includeInMix !== false && buffers[i]);
    if (active.length === 0) {
      ctx.fillStyle = '#475569';
      ctx.font = '11px monospace';
      ctx.fillText('FINAL MIXDOWN PREVIEW — no audio tracks included yet', 12, h / 2 + 4);
      return;
    }
    active.forEach(t => { maxDur = Math.max(maxDur, (t.offset || 0) + buffers[t.id].duration); });

    // Layered track bars + waveform preview
    const mid = h / 2;
    active.forEach(t => {
      const b = buffers[t.id];
      const sx = ((t.offset || 0) / maxDur) * w;
      const cw = Math.max(4, (b.duration / maxDur) * w);
      const data = b.getChannelData(0);
      const spp = Math.max(1, Math.floor(data.length / cw));
      ctx.fillStyle = t.color + '88';
      for (let x = 0; x < cw; x++) {
        let max = 0;
        const start = x * spp;
        for (let j = 0; j < spp && start + j < data.length; j++) {
          const v = Math.abs(data[start + j]);
          if (v > max) max = v;
        }
        const ah = Math.max(1, max * (h * 0.42));
        ctx.fillRect(sx + x, mid - ah, 1, ah * 2);
      }
    });

    // Draw yellow playhead line
    const px = Math.max(0, Math.min(w, (mixPlayheadSec / maxDur) * w));
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
  }

  function syncMixUI() {
    const t = project.tracks[trackIdx];
    const badge = document.getElementById('active-track-badge');
    badge.textContent = String(trackIdx + 1);
    badge.style.background = t.color;
    document.getElementById('active-track-title').textContent = t.name;

    document.getElementById('btn-eq-toggle').textContent = t.eqEnabled ? 'EQ: ON' : 'EQ: OFF';
    document.getElementById('s-low').value = t.eqLow; document.getElementById('v-low').textContent = `${t.eqLow >= 0 ? '+' : ''}${t.eqLow}dB`;
    document.getElementById('s-mid').value = t.eqMid; document.getElementById('v-mid').textContent = `${t.eqMid >= 0 ? '+' : ''}${t.eqMid}dB`;
    document.getElementById('s-high').value = t.eqHigh; document.getElementById('v-high').textContent = `${t.eqHigh >= 0 ? '+' : ''}${t.eqHigh}dB`;
    document.getElementById('btn-comp-toggle').textContent = t.compEnabled ? 'Comp: ON' : 'Comp: OFF';
    document.getElementById('s-rev').value = t.reverbSend || 0; document.getElementById('v-rev').textContent = `${Math.round((t.reverbSend || 0) * 100)}%`;
    document.getElementById('s-comp').value = t.compAmount ?? 0.5; document.getElementById('v-comp').textContent = `${Math.round((t.compAmount ?? 0.5) * 100)}%`;
    document.getElementById('chk-mix').checked = t.includeInMix !== false;
    document.getElementById('s-gain').value = t.clipGainDb || 0; document.getElementById('v-gain').textContent = `${t.clipGainDb >= 0 ? '+' : ''}${(t.clipGainDb || 0).toFixed(1)}dB`;
    document.getElementById('s-fi').value = t.fadeInSec || 0; document.getElementById('v-fi').textContent = `${(t.fadeInSec || 0).toFixed(1)}s`;
    document.getElementById('s-fo').value = t.fadeOutSec || 0; document.getElementById('v-fo').textContent = `${(t.fadeOutSec || 0).toFixed(1)}s`;
    document.getElementById('inp-offset').value = (t.offset || 0).toFixed(2);
  }

  function drawWaveform() {
    const canvas = document.getElementById('wf-canvas');
    const wrap = document.getElementById('wf-wrap');
    const dpr = window.devicePixelRatio || 1;
    const w = wrap.clientWidth || 800;
    const h = wrap.clientHeight || 150;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    if (!buffer) {
      ctx.fillStyle = '#64748b';
      ctx.font = '12px sans-serif';
      ctx.fillText('No audio on this track yet. Record in Recorder or bounce a beat from Drums!', 20, h / 2);
      document.getElementById('sel-readout').textContent = 'Selection: 0.00s – 0.00s';
      return;
    }

    const dur = buffer.duration;
    const a = Math.min(selStart, selEnd), b = Math.max(selStart, selEnd);
    const sx = (a / dur) * w, ex = (b / dur) * w;
    ctx.fillStyle = 'rgba(251, 191, 36, 0.16)';
    ctx.fillRect(sx, 0, ex - sx, h);

    const data = buffer.getChannelData(0);
    const spp = Math.max(1, Math.floor(data.length / w));
    const mid = h / 2;
    ctx.fillStyle = project.tracks[trackIdx].color;
    for (let x = 0; x < w; x++) {
      let max = 0;
      const start = x * spp;
      for (let j = 0; j < spp && start + j < data.length; j++) max = Math.max(max, Math.abs(data[start + j]));
      const ah = Math.max(1.5, max * (h * 0.44));
      ctx.fillRect(x, mid - ah, 1, ah * 2);
    }

    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, h); ctx.moveTo(ex, 0); ctx.lineTo(ex, h); ctx.stroke();
    document.getElementById('sel-readout').textContent = `Selection: ${a.toFixed(2)}s – ${b.toFixed(2)}s (${(b - a).toFixed(2)}s)`;
  }

  function getSelSamples() {
    const a = Math.min(selStart, selEnd), b = Math.max(selStart, selEnd);
    const sr = buffer.sampleRate;
    return [Math.max(0, Math.floor(a * sr)), Math.min(buffer.length, Math.floor(b * sr))];
  }

  async function commitAudio() {
    buffers[trackIdx] = buffer;
    await bus.saveTrackAudio(trackIdx, buffer);
    await bus.saveProjectState(project);
    renderAllTracksList();
    renderMixdownZone();
    drawWaveform();
    bus.toast(`Synced Track ${trackIdx + 1}`);
  }

  function selectTrack(idx) {
    trackIdx = idx;
    undoStack = []; redoStack = []; updateUndoBtns();
    buffer = buffers[trackIdx];
    selStart = 0;
    selEnd = buffer ? buffer.duration : 0;
    syncMixUI();
    renderAllTracksList();
    drawWaveform();
    setStatus(`Editing ${project.tracks[trackIdx].name}`);
  }

  function applyOp(type) {
    if (!buffer) return bus.toast('No audio loaded.');
    ensureAudio();
    const [s0, s1] = getSelSamples();
    if (s1 <= s0) return bus.toast('Select a region first.');
    pushUndo();

    if (type === 'trim') {
      const len = s1 - s0;
      const out = audioCtx.createBuffer(buffer.numberOfChannels, len, buffer.sampleRate);
      for (let c = 0; c < buffer.numberOfChannels; c++) out.getChannelData(c).set(buffer.getChannelData(c).subarray(s0, s1));
      buffer = out; selStart = 0; selEnd = buffer.duration;
    } else if (type === 'cut') {
      const len = buffer.length - (s1 - s0);
      if (len < 10) return;
      const out = audioCtx.createBuffer(buffer.numberOfChannels, len, buffer.sampleRate);
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const sd = buffer.getChannelData(c), dd = out.getChannelData(c);
        dd.set(sd.subarray(0, s0), 0);
        dd.set(sd.subarray(s1), s0);
      }
      buffer = out; selStart = 0; selEnd = buffer.duration;
    } else if (type === 'silence') {
      for (let c = 0; c < buffer.numberOfChannels; c++) buffer.getChannelData(c).fill(0, s0, s1);
    } else if (type === 'fadein') {
      const n = s1 - s0;
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const d = buffer.getChannelData(c);
        for (let i = 0; i < n; i++) d[s0 + i] *= i / n;
      }
    } else if (type === 'fadeout') {
      const n = s1 - s0;
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const d = buffer.getChannelData(c);
        for (let i = 0; i < n; i++) d[s0 + i] *= 1 - i / n;
      }
    } else if (type === 'reverse') {
      for (let c = 0; c < buffer.numberOfChannels; c++) buffer.getChannelData(c).subarray(s0, s1).reverse();
    } else if (type === 'dup') {
      const seg = s1 - s0;
      const out = audioCtx.createBuffer(buffer.numberOfChannels, buffer.length + seg, buffer.sampleRate);
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const sd = buffer.getChannelData(c), dd = out.getChannelData(c);
        dd.set(sd, 0); dd.set(sd.subarray(s0, s1), buffer.length);
      }
      buffer = out; selStart = 0; selEnd = buffer.duration;
    } else if (type === 'normalize') {
      let peak = 0;
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const d = buffer.getChannelData(c);
        for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
      }
      if (peak > 0.0001) {
        const gain = 0.98 / peak;
        for (let c = 0; c < buffer.numberOfChannels; c++) {
          const d = buffer.getChannelData(c);
          for (let i = 0; i < d.length; i++) d[i] *= gain;
        }
      }
    }
    commitAudio();
  }

  function getMixdownDur() {
    let maxDur = 0;
    project.tracks.forEach((t, i) => {
      if (t.includeInMix !== false && buffers[i]) {
        maxDur = Math.max(maxDur, (t.offset || 0) + buffers[i].duration);
      }
    });
    return maxDur > 0 ? maxDur : 8;
  }

  function updateEdClock() {
    const el = document.getElementById('ed-clock-time');
    if (!el) return;
    const mins = Math.floor(mixPlayheadSec / 60);
    const secs = Math.floor(mixPlayheadSec % 60);
    const tenths = Math.floor((mixPlayheadSec % 1) * 10);
    el.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
  }

  function syncMixPlayBtns(isPaused = false) {
    const topBtn = document.getElementById('btn-mix-play');
    const pauseBtn = document.getElementById('btn-mix-pause');
    const laneBtn = document.getElementById('btn-play-mixdown');
    if (topBtn) topBtn.classList.toggle('active', isMixPlaying);
    if (pauseBtn) pauseBtn.classList.toggle('active', isPaused && !isMixPlaying);
    if (laneBtn) laneBtn.textContent = isMixPlaying ? '⏸ Pause Mix' : '▶ Play Final Mix';
  }

  function stopMixSources() {
    mixSources.forEach(s => { try { s.stop(); } catch (_) {} });
    mixSources = [];
    if (mixRaf) { cancelAnimationFrame(mixRaf); mixRaf = null; }
  }

  function pauseMixdown() {
    isMixPlaying = false;
    stopMixSources();
    syncMixPlayBtns(true);
    setStatus(`Paused at ${mixPlayheadSec.toFixed(1)}s`);
  }

  function stopMixdown() {
    if (previewSrc) { try { previewSrc.stop(); } catch (_) {} previewSrc = null; }
    isMixPlaying = false;
    stopMixSources();
    mixPlayheadSec = 0;
    updateEdClock();
    syncMixPlayBtns();
    drawMixdownPreview();
    setStatus('Stopped at 00:00.0');
  }

  function seekMixdown(sec) {
    mixPlayheadSec = Math.max(0, Math.min(getMixdownDur(), sec));
    updateEdClock();
    if (isMixPlaying) playMixdown(true);
    else drawMixdownPreview();
  }

  function playMixdown(forceRestart = false) {
    ensureAudio();
    if (isMixPlaying && !forceRestart) { pauseMixdown(); return; }
    stopMixSources();
    const active = project.tracks.filter((t, i) => t.includeInMix !== false && buffers[i]);
    if (active.length === 0) return bus.toast('No audio tracks in Final Mixdown.');

    const maxDur = getMixdownDur();
    if (mixPlayheadSec >= maxDur - 0.05) mixPlayheadSec = 0;
    const startTime = audioCtx.currentTime + 0.02;
    mixStartCtxTime = startTime;
    mixStartOffset = mixPlayheadSec;
    isMixPlaying = true;
    syncMixPlayBtns();

    const rev = audioCtx.createConvolver();
    rev.buffer = bus.getReverbImpulse(audioCtx);
    const revRet = audioCtx.createGain();
    revRet.gain.value = 0.6;
    rev.connect(revRet); revRet.connect(audioCtx.destination);

    active.forEach(t => {
      const b = buffers[t.id];
      const clipStart = t.offset || 0;
      const clipEnd = clipStart + b.duration;
      if (mixPlayheadSec >= clipEnd) return;

      const src = audioCtx.createBufferSource(); src.buffer = b;
      const low = audioCtx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 100; low.gain.value = t.eqEnabled ? t.eqLow : 0;
      const mid = audioCtx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1000; mid.gain.value = t.eqEnabled ? t.eqMid : 0;
      const high = audioCtx.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 8000; high.gain.value = t.eqEnabled ? t.eqHigh : 0;
      const gain = audioCtx.createGain(); gain.gain.value = (t.volume ?? 0.9) * Math.pow(10, (t.clipGainDb || 0) / 20);
      const pan = audioCtx.createStereoPanner(); pan.pan.value = t.pan || 0;
      const rs = audioCtx.createGain(); rs.gain.value = t.reverbSend || 0;

      src.connect(low); low.connect(mid); mid.connect(high); high.connect(gain); gain.connect(pan);
      pan.connect(audioCtx.destination); pan.connect(rs); rs.connect(rev);
      if (mixPlayheadSec < clipStart) src.start(startTime + (clipStart - mixPlayheadSec), 0);
      else src.start(startTime, mixPlayheadSec - clipStart);
      mixSources.push(src);
    });

    const tick = () => {
      if (!isMixPlaying) return;
      mixPlayheadSec = mixStartOffset + (audioCtx.currentTime - mixStartCtxTime);
      updateEdClock();
      drawMixdownPreview();
      if (mixPlayheadSec >= maxDur) { stopMixdown(); return; }
      mixRaf = requestAnimationFrame(tick);
    };
    mixRaf = requestAnimationFrame(tick);
    setStatus(`Playing Final Mixdown (${active.length} tracks)...`);
  }

  async function renderFinalMixdownWav() {
    ensureAudio();
    const active = project.tracks.filter((t, i) => t.includeInMix !== false && buffers[i]);
    if (active.length === 0) return bus.toast('Add at least one track with audio to the Final Mixdown.');

    let maxDur = 0;
    active.forEach(t => { maxDur = Math.max(maxDur, (t.offset || 0) + buffers[t.id].duration); });
    const sr = audioCtx.sampleRate;
    const off = new OfflineAudioContext(2, Math.ceil((maxDur + 1.0) * sr), sr);

    const rev = off.createConvolver();
    rev.buffer = bus.getReverbImpulse(off);
    const revRet = off.createGain();
    revRet.gain.value = 0.6;
    rev.connect(revRet); revRet.connect(off.destination);

    active.forEach(t => {
      const b = buffers[t.id];
      const src = off.createBufferSource(); src.buffer = b;
      const low = off.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 100; low.gain.value = t.eqEnabled ? t.eqLow : 0;
      const mid = off.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1000; mid.gain.value = t.eqEnabled ? t.eqMid : 0;
      const high = off.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 8000; high.gain.value = t.eqEnabled ? t.eqHigh : 0;
      const comp = off.createDynamicsCompressor();
      comp.threshold.value = t.compEnabled ? (-12 - (t.compAmount || 0.5) * 28) : 0;
      comp.ratio.value = t.compEnabled ? (2 + (t.compAmount || 0.5) * 8) : 1;
      const env = off.createGain();
      const start = t.offset || 0;
      env.gain.setValueAtTime(1, start);
      if (t.fadeInSec > 0.01) { env.gain.setValueAtTime(0.0001, start); env.gain.linearRampToValueAtTime(1, start + t.fadeInSec); }
      if (t.fadeOutSec > 0.01) { env.gain.setValueAtTime(1, Math.max(start, start + b.duration - t.fadeOutSec)); env.gain.linearRampToValueAtTime(0.0001, start + b.duration); }
      const gain = off.createGain(); gain.gain.value = (t.volume ?? 0.9) * Math.pow(10, (t.clipGainDb || 0) / 20);
      const pan = off.createStereoPanner(); pan.pan.value = t.pan || 0;
      const rs = off.createGain(); rs.gain.value = t.reverbSend || 0;

      src.connect(low); low.connect(mid); mid.connect(high); high.connect(comp);
      comp.connect(env); env.connect(gain); gain.connect(pan);
      pan.connect(off.destination); pan.connect(rs); rs.connect(rev);
      src.start(start);
    });

    const rendered = await off.startRendering();
    const url = URL.createObjectURL(bus.encodeAudioBufferToWav(rendered));
    const a = document.createElement('a');
    a.href = url; a.download = `Studio8_Final_Mixdown_${project.bpm}bpm.wav`; a.click();
    URL.revokeObjectURL(url);
    bus.toast(`Exported Final Mixdown (${active.length} tracks)!`);
  }

  async function init() {
    project = await bus.loadProjectState();
    ensureAudio();
    for (let i = 0; i < 8; i++) buffers[i] = await bus.loadTrackAudio(i, audioCtx);

    const params = new URLSearchParams(location.search);
    const initial = Math.max(0, Math.min(7, parseInt(params.get('track') || '0', 10) || 0));
    selectTrack(initial);
    renderMixdownZone();

    // Drag-and-drop listeners on Main Final Mixdown Zone
    const dropZone = document.getElementById('mixdown-drop-zone');
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('drag-over');
    });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('drag-over');
      const idx = parseInt(e.dataTransfer.getData('text/plain'), 10);
      if (isNaN(idx) || !project.tracks[idx]) return;
      project.tracks[idx].includeInMix = true;
      bus.saveProjectState(project);
      syncMixUI();
      renderAllTracksList();
      renderMixdownZone();
      bus.toast(`Added Track ${idx + 1} to Final Mixdown`);
    });

    document.getElementById('btn-mix-add-all').onclick = () => {
      project.tracks.forEach(t => { t.includeInMix = true; });
      bus.saveProjectState(project); syncMixUI(); renderAllTracksList(); renderMixdownZone();
    };
    document.getElementById('btn-mix-clear-all').onclick = () => {
      project.tracks.forEach(t => { t.includeInMix = false; });
      bus.saveProjectState(project); syncMixUI(); renderAllTracksList(); renderMixdownZone();
    };
    document.getElementById('btn-play-mixdown').onclick = () => playMixdown(false);
    document.getElementById('btn-stop-mixdown').onclick = stopMixdown;
    document.getElementById('btn-mix-play').onclick = () => { if (!isMixPlaying) playMixdown(false); };
    document.getElementById('btn-mix-pause').onclick = () => { if (isMixPlaying) pauseMixdown(); };
    document.getElementById('btn-mix-stop').onclick = stopMixdown;
    document.getElementById('btn-mix-prev').onclick = () => seekMixdown(0);
    document.getElementById('btn-mix-rw').onclick = () => seekMixdown(mixPlayheadSec - 5);
    document.getElementById('btn-mix-ff').onclick = () => seekMixdown(mixPlayheadSec + 5);
    document.getElementById('btn-mix-next').onclick = () => seekMixdown(getMixdownDur());
    document.getElementById('btn-prev-track').onclick = () => selectTrack((trackIdx - 1 + 8) % 8);
    document.getElementById('btn-next-track').onclick = () => selectTrack((trackIdx + 1) % 8);
    const mixCanvas = document.getElementById('mixdown-canvas');
    mixCanvas.style.cursor = 'pointer';
    mixCanvas.onclick = (e) => {
      const r = mixCanvas.getBoundingClientRect();
      seekMixdown(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * getMixdownDur());
    };
    document.getElementById('btn-render-mixdown').onclick = renderFinalMixdownWav;

    bus.channel.addEventListener('message', async (e) => {
      if (e.data?.type === 'TRACK_AUDIO_UPDATED') {
        buffers[e.data.trackIdx] = await bus.loadTrackAudio(e.data.trackIdx, audioCtx);
        if (e.data.trackIdx === trackIdx) {
          buffer = buffers[trackIdx];
          selStart = 0; selEnd = buffer ? buffer.duration : 0;
          drawWaveform();
        }
        renderAllTracksList();
        renderMixdownZone();
      } else if (e.data?.type === 'PROJECT_UPDATED') {
        project = await bus.loadProjectState();
        syncMixUI(); renderAllTracksList(); renderMixdownZone();
      }
    });

    const wrap = document.getElementById('wf-wrap');
    wrap.onmousedown = (e) => {
      if (!buffer) return;
      const r = wrap.getBoundingClientRect();
      selStart = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * buffer.duration;
      selEnd = selStart; isDraggingSel = true; drawWaveform();
    };
    window.onmousemove = (e) => {
      if (!isDraggingSel || !buffer) return;
      const r = wrap.getBoundingClientRect();
      selEnd = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * buffer.duration;
      drawWaveform();
    };
    window.onmouseup = () => { isDraggingSel = false; };

    document.getElementById('btn-preview').onclick = () => {
      if (!buffer) return;
      ensureAudio();
      if (previewSrc) { try { previewSrc.stop(); } catch (_) {} }
      const src = audioCtx.createBufferSource(); src.buffer = buffer;
      const t = project.tracks[trackIdx];
      const low = audioCtx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 100; low.gain.value = t.eqEnabled ? t.eqLow : 0;
      const mid = audioCtx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1000; mid.gain.value = t.eqEnabled ? t.eqMid : 0;
      const high = audioCtx.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 8000; high.gain.value = t.eqEnabled ? t.eqHigh : 0;
      const gain = audioCtx.createGain(); gain.gain.value = t.volume * Math.pow(10, (t.clipGainDb || 0) / 20);
      src.connect(low); low.connect(mid); mid.connect(high); high.connect(gain); gain.connect(audioCtx.destination);
      const a = Math.min(selStart, selEnd), b = Math.max(selStart, selEnd);
      src.start(0, a, Math.max(0.05, b - a));
      previewSrc = src;
    };

    document.getElementById('btn-sel-all').onclick = () => { if (buffer) { selStart = 0; selEnd = buffer.duration; drawWaveform(); } };
    document.getElementById('btn-undo').onclick = () => {
      if (!undoStack.length) return;
      redoStack.push(cloneBuffer(buffer)); buffer = undoStack.pop(); updateUndoBtns(); commitAudio();
    };
    document.getElementById('btn-redo').onclick = () => {
      if (!redoStack.length) return;
      undoStack.push(cloneBuffer(buffer)); buffer = redoStack.pop(); updateUndoBtns(); commitAudio();
    };

    ['trim','cut','silence','fadein','fadeout','reverse','dup','normalize'].forEach(op => {
      document.getElementById(`btn-${op}`).onclick = () => applyOp(op);
    });

    const saveMeta = () => { bus.saveProjectState(project); renderAllTracksList(); renderMixdownZone(); };
    document.getElementById('btn-eq-toggle').onclick = () => { project.tracks[trackIdx].eqEnabled = !project.tracks[trackIdx].eqEnabled; syncMixUI(); saveMeta(); };
    document.getElementById('s-low').oninput = (e) => { project.tracks[trackIdx].eqLow = +e.target.value; syncMixUI(); saveMeta(); };
    document.getElementById('s-mid').oninput = (e) => { project.tracks[trackIdx].eqMid = +e.target.value; syncMixUI(); saveMeta(); };
    document.getElementById('s-high').oninput = (e) => { project.tracks[trackIdx].eqHigh = +e.target.value; syncMixUI(); saveMeta(); };
    document.getElementById('btn-comp-toggle').onclick = () => { project.tracks[trackIdx].compEnabled = !project.tracks[trackIdx].compEnabled; syncMixUI(); saveMeta(); };
    document.getElementById('s-rev').oninput = (e) => { project.tracks[trackIdx].reverbSend = +e.target.value; syncMixUI(); saveMeta(); };
    document.getElementById('s-comp').oninput = (e) => { project.tracks[trackIdx].compAmount = +e.target.value; syncMixUI(); saveMeta(); };
    document.getElementById('chk-mix').onchange = (e) => { project.tracks[trackIdx].includeInMix = e.target.checked; saveMeta(); };
    document.getElementById('s-gain').oninput = (e) => { project.tracks[trackIdx].clipGainDb = +e.target.value; syncMixUI(); saveMeta(); };
    document.getElementById('s-fi').oninput = (e) => { project.tracks[trackIdx].fadeInSec = +e.target.value; syncMixUI(); saveMeta(); };
    document.getElementById('s-fo').oninput = (e) => { project.tracks[trackIdx].fadeOutSec = +e.target.value; syncMixUI(); saveMeta(); };
    document.getElementById('inp-offset').onchange = (e) => { project.tracks[trackIdx].offset = Math.max(0, +e.target.value || 0); saveMeta(); };
    document.getElementById('btn-save-sync').onclick = () => commitAudio();
    document.getElementById('btn-export-stem').onclick = () => {
      if (!buffer) return bus.toast('No audio to export.');
      const url = URL.createObjectURL(bus.encodeAudioBufferToWav(buffer));
      const a = document.createElement('a'); a.href = url; a.download = `Studio8_Track${trackIdx + 1}_Stem.wav`; a.click();
      URL.revokeObjectURL(url);
    };
    document.getElementById('btn-open-drums').onclick = () => bus.openModule('drums');
    document.getElementById('btn-open-recorder').onclick = () => bus.openModule('recorder');
    window.addEventListener('resize', () => { drawWaveform(); drawMixdownPreview(); });
  }

  window.addEventListener('DOMContentLoaded', init);
})();
