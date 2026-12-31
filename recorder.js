// Studio8 — 8-Track Recorder Module (Synced via Studio8Bus)
(() => {
  const bus = window.Studio8Bus;
  let audioCtx = null;
  let project = null;
  const buffers = Array(8).fill(null);
  const trackNodes = Array(8).fill(null);
  let activeSources = [];

  let isPlaying = false;
  let isRecording = false;
  let playheadSec = 0;
  let playStartCtxTime = 0;
  let playStartOffset = 0;
  let lastBeatIdx = -1;
  let micStream = null;
  let micAnalyser = null;
  let mediaRecorder = null;
  let recChunks = [];
  let recTrackIdx = -1;
  let recStartOffset = 0;
  let pendingImportIdx = -1;

  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
  }

  function setStatus(msg, color = '#34d399') {
    document.getElementById('status-text').textContent = msg;
    document.getElementById('status-dot').style.background = color;
  }

  function getTimelineDur() {
    let maxEnd = project ? project.timelineDuration || 32 : 32;
    buffers.forEach((b, i) => {
      if (b && project.tracks[i]) {
        maxEnd = Math.max(maxEnd, (project.tracks[i].offset || 0) + b.duration + 2);
      }
    });
    return maxEnd;
  }

  function getEffectiveGain(t) {
    if (!t.includeInMix) return 0;
    const clipLin = Math.pow(10, (t.clipGainDb || 0) / 20);
    const anySolo = project.tracks.some(x => x.solo);
    if (anySolo) return t.solo ? t.volume * clipLin : 0;
    return t.muted ? 0 : t.volume * clipLin;
  }

  function applyLiveGains() {
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    project.tracks.forEach((t, i) => {
      const n = trackNodes[i];
      if (!n) return;
      n.gain.gain.setTargetAtTime(getEffectiveGain(t), now, 0.015);
      n.pan.pan.setTargetAtTime(t.pan, now, 0.015);
      n.low.gain.setTargetAtTime(t.eqEnabled ? t.eqLow : 0, now, 0.015);
      n.mid.gain.setTargetAtTime(t.eqEnabled ? t.eqMid : 0, now, 0.015);
      n.high.gain.setTargetAtTime(t.eqEnabled ? t.eqHigh : 0, now, 0.015);
      n.revSend.gain.setTargetAtTime(t.reverbSend || 0, now, 0.015);
    });
  }

  function stopSources() {
    activeSources.forEach(s => { try { s.stop(); } catch (_) {} });
    activeSources = [];
    for (let i = 0; i < 8; i++) trackNodes[i] = null;
  }

  function startPlayback(skipTrackIdx = -1) {
    ensureAudio();
    stopSources();
    const startTime = audioCtx.currentTime + 0.025;
    playStartCtxTime = startTime;
    playStartOffset = playheadSec;
    lastBeatIdx = -1;
    isPlaying = true;

    const revConv = audioCtx.createConvolver();
    revConv.buffer = bus.getReverbImpulse(audioCtx);
    const revRet = audioCtx.createGain();
    revRet.gain.value = 0.6;
    revConv.connect(revRet);
    revRet.connect(audioCtx.destination);

    project.tracks.forEach((t, i) => {
      const buf = buffers[i];
      if (!buf || i === skipTrackIdx) return;
      const startSec = t.offset || 0;
      const endSec = startSec + buf.duration;
      if (playheadSec >= endSec) return;

      const src = audioCtx.createBufferSource();
      src.buffer = buf;

      const low = audioCtx.createBiquadFilter();
      low.type = 'lowshelf'; low.frequency.value = 100;
      low.gain.value = t.eqEnabled ? t.eqLow : 0;

      const mid = audioCtx.createBiquadFilter();
      mid.type = 'peaking'; mid.frequency.value = 1000; mid.Q.value = 1.1;
      mid.gain.value = t.eqEnabled ? t.eqMid : 0;

      const high = audioCtx.createBiquadFilter();
      high.type = 'highshelf'; high.frequency.value = 8000;
      high.gain.value = t.eqEnabled ? t.eqHigh : 0;

      const comp = audioCtx.createDynamicsCompressor();
      comp.threshold.value = t.compEnabled ? (-12 - (t.compAmount || 0.5) * 28) : 0;
      comp.ratio.value = t.compEnabled ? (2 + (t.compAmount || 0.5) * 8) : 1;

      const env = audioCtx.createGain();
      const clipStartAt = playheadSec < startSec ? startTime + (startSec - playheadSec) : startTime;
      env.gain.setValueAtTime(1, clipStartAt);
      if (t.fadeInSec > 0.01 && playheadSec < startSec + t.fadeInSec) {
        env.gain.setValueAtTime(0.0001, clipStartAt);
        env.gain.linearRampToValueAtTime(1, startTime + (startSec + t.fadeInSec - playheadSec));
      }
      if (t.fadeOutSec > 0.01) {
        const foStart = endSec - t.fadeOutSec;
        if (playheadSec < foStart) {
          env.gain.setValueAtTime(1, startTime + (foStart - playheadSec));
          env.gain.linearRampToValueAtTime(0.0001, startTime + (endSec - playheadSec));
        }
      }

      const gain = audioCtx.createGain();
      gain.gain.value = getEffectiveGain(t);

      const pan = audioCtx.createStereoPanner();
      pan.pan.value = t.pan;

      const revSend = audioCtx.createGain();
      revSend.gain.value = t.reverbSend || 0;

      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;

      src.connect(low); low.connect(mid); mid.connect(high);
      high.connect(comp); comp.connect(env); env.connect(gain);
      gain.connect(pan); pan.connect(analyser); analyser.connect(audioCtx.destination);
      pan.connect(revSend); revSend.connect(revConv);

      if (playheadSec < startSec) src.start(startTime + (startSec - playheadSec), 0);
      else src.start(startTime, playheadSec - startSec);

      activeSources.push(src);
      trackNodes[i] = { gain, pan, low, mid, high, revSend, analyser };
    });

    document.getElementById('btn-play').classList.add('active'); document.getElementById('btn-pause').classList.remove('active');
    setStatus(isRecording ? 'Recording live take...' : 'Playing 8-track mix...', isRecording ? '#ef4444' : '#34d399');
  }

  function pausePlayback() {
    isPlaying = false;
    stopSources();
    document.getElementById('btn-play').classList.remove('active'); document.getElementById('btn-pause').classList.add('active');
    if (!isRecording) setStatus('Paused.', '#fbbf24');
  }

  function updateClock() {
    const mins = Math.floor(playheadSec / 60);
    const secs = Math.floor(playheadSec % 60);
    const t = Math.floor((playheadSec % 1) * 10);
    document.getElementById('clock-time').textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${t}`;
  }

  function getSongEndSec() {
    let end = 0;
    buffers.forEach((b, i) => {
      if (b && project.tracks[i]) end = Math.max(end, (project.tracks[i].offset || 0) + b.duration);
    });
    return end > 0 ? end : getTimelineDur();
  }

  function seekTo(sec) {
    playheadSec = Math.max(0, Math.min(getTimelineDur(), sec));
    updateClock();
    if (isPlaying) startPlayback();
    drawAllWaveforms();
  }

  function stopAll() {
    if (isRecording) stopRecording();
    isPlaying = false;
    stopSources();
    playheadSec = 0;
    updateClock();
    document.getElementById('btn-play').classList.remove('active');
    document.getElementById('btn-pause').classList.remove('active');
    setStatus('Stopped at 00:00.', '#34d399');
    drawAllWaveforms();
  }

  function playClick(accent) {
    if (!audioCtx) return;
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = accent ? 1180 : 780;
    g.gain.setValueAtTime(accent ? 0.25 : 0.14, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.04);
    osc.connect(g); g.connect(audioCtx.destination);
    osc.start(); osc.stop(audioCtx.currentTime + 0.05);
  }

  async function enableMic(deviceId = '') {
    try {
      ensureAudio();
      if (micStream) micStream.getTracks().forEach(t => t.stop());
      micStream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId } } : true });
      const src = audioCtx.createMediaStreamSource(micStream);
      micAnalyser = audioCtx.createAnalyser();
      micAnalyser.fftSize = 128;
      src.connect(micAnalyser);

      const devs = await navigator.mediaDevices.enumerateDevices();
      const sel = document.getElementById('mic-select');
      sel.innerHTML = '';
      devs.filter(d => d.kind === 'audioinput').forEach((d, i) => {
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || `Mic ${i + 1}`;
        sel.appendChild(opt);
      });
      bus.toast('Microphone ready.');
      return true;
    } catch (_) {
      bus.toast('Microphone permission denied.');
      return false;
    }
  }

  async function startRecording() {
    const idx = project.tracks.findIndex(t => t.armed);
    if (idx === -1) return bus.toast('Arm a track (R) first.');
    if (!micStream && !(await enableMic())) return;
    ensureAudio();

    if (project.countInEnabled) {
      const beatMs = (60 / project.bpm) * 1000;
      for (let i = 0; i < 4; i++) {
        setStatus(`Count-in: ${i + 1}...`, '#fbbf24');
        playClick(i === 0);
        await new Promise(r => setTimeout(r, beatMs));
      }
    }

    recTrackIdx = idx;
    recStartOffset = playheadSec;
    recChunks = [];
    mediaRecorder = new MediaRecorder(micStream);
    mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) recChunks.push(e.data); };
    mediaRecorder.onstop = async () => {
      const blob = new Blob(recChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      const buf = await audioCtx.decodeAudioData(await blob.arrayBuffer());
      buffers[recTrackIdx] = buf;
      project.tracks[recTrackIdx].offset = recStartOffset;
      await bus.saveTrackAudio(recTrackIdx, buf);
      await bus.saveProjectState(project);
      renderTracks();
      drawAllWaveforms();
      bus.toast(`Recorded take saved to Track ${recTrackIdx + 1}`);
    };
    mediaRecorder.start();
    isRecording = true;
    document.getElementById('btn-record').classList.add('led-arm', 'led-pulse');
    document.getElementById('btn-record').textContent = '■ STOP REC';
    startPlayback(idx);
  }

  function stopRecording() {
    isRecording = false;
    if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
    document.getElementById('btn-record').classList.remove('led-arm', 'led-pulse');
    document.getElementById('btn-record').textContent = '● REC';
    pausePlayback();
  }

  function drawRuler() {
    const canvas = document.getElementById('ruler-canvas');
    const wrap = document.getElementById('ruler-box');
    const dpr = window.devicePixelRatio || 1;
    const w = wrap.clientWidth || 800;
    const h = wrap.clientHeight || 28;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const dur = getTimelineDur();
    const secPerBar = (60 / project.bpm) * 4;
    ctx.font = 'bold 10px monospace';
    for (let s = 0; s < dur; s += secPerBar) {
      const x = (s / dur) * w;
      const bar = Math.floor(s / secPerBar) + 1;
      ctx.strokeStyle = '#334155';
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      ctx.fillStyle = '#fbbf24';
      ctx.fillText(`BAR ${bar}`, x + 4, 14);
    }
    const px = (playheadSec / dur) * w;
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
  }

  function drawAllWaveforms() {
    drawRuler();
    const dur = getTimelineDur();
    project.tracks.forEach((t, i) => {
      const canvas = document.getElementById(`wf-${i}`);
      if (!canvas) return;
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 2) return;
      canvas.width = Math.floor(rect.width * dpr);
      canvas.height = Math.floor(rect.height * dpr);
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);
      const w = rect.width, h = rect.height;
      ctx.clearRect(0, 0, w, h);

      const buf = buffers[i];
      if (buf) {
        const startX = ((t.offset || 0) / dur) * w;
        const clipW = Math.max(4, (buf.duration / dur) * w);
        ctx.fillStyle = t.includeInMix ? 'rgba(30,41,59,0.55)' : 'rgba(127,29,29,0.28)';
        ctx.fillRect(startX, 5, clipW, h - 10);
        ctx.strokeStyle = t.includeInMix ? t.color : '#ef4444';
        ctx.strokeRect(startX, 5, clipW, h - 10);

        const data = buf.getChannelData(0);
        const spp = Math.max(1, Math.floor(data.length / clipW));
        const mid = h / 2;
        ctx.fillStyle = t.includeInMix ? t.color : '#64748b';
        for (let px = 0; px < clipW; px++) {
          let max = 0;
          const s = px * spp;
          for (let j = 0; j < spp && s + j < data.length; j++) {
            const v = Math.abs(data[s + j]);
            if (v > max) max = v;
          }
          const ah = Math.max(1.5, max * (h * 0.4));
          ctx.fillRect(startX + px, mid - ah, 1, ah * 2);
        }
      } else {
        ctx.fillStyle = '#475569';
        ctx.font = '11px sans-serif';
        ctx.fillText(t.armed ? 'Armed — Press REC, Import, or Bounce from Drums' : 'Empty Track', 14, h / 2 + 4);
      }

      const phX = (playheadSec / dur) * w;
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(phX, 0); ctx.lineTo(phX, h); ctx.stroke();
    });
  }

  function renderTracks() {
    const container = document.getElementById('tracks-container');
    container.innerHTML = '';
    project.tracks.forEach((t, i) => {
      const row = document.createElement('div');
      row.className = 'track-row';
      row.innerHTML = `
        <div class="track-ctrl" style="border-left:4px solid ${t.color};">
          <div class="clip-row" style="justify-content:space-between;">
            <div class="clip-row" style="flex:1;min-width:0;">
              <span class="badge-num mono" style="background:${t.color};">${i + 1}</span>
              <input type="text" data-name="${i}" value="${t.name.replace(/"/g, '&quot;')}" style="width:100%;font-weight:700;font-size:12px;">
            </div>
            <div class="clip-row">
              <button class="rms-bar ${t.armed ? 'led-arm' : ''}" data-arm="${i}">R</button>
              <button class="rms-bar ${t.muted ? 'led-mute' : ''}" data-mute="${i}">M</button>
              <button class="rms-bar ${t.solo ? 'led-solo' : ''}" data-solo="${i}">S</button>
            </div>
          </div>
          <div class="clip-row" style="font-size:10px;">
            <span class="mono" style="color:#94a3b8;width:24px;">VOL</span>
            <input type="range" class="fader" data-vol="${i}" min="0" max="1.25" step="0.01" value="${t.volume}" style="flex:1;">
            <span class="mono" id="vdb-${i}" style="width:42px;text-align:right;color:#cbd5e1;">${bus.formatDb(t.volume)}</span>
          </div>
          <div class="clip-row" style="justify-content:space-between;font-size:10px;">
            <div class="clip-row">
              <span class="mono" style="color:#94a3b8;">PAN</span>
              <input type="range" class="pan" data-pan="${i}" min="-1" max="1" step="0.05" value="${t.pan}" style="width:68px;">
              <span class="mono" id="pnm-${i}" style="color:#38bdf8;width:28px;">${bus.formatPan(t.pan)}</span>
            </div>
            <div class="clip-row">
              <button class="btn btn-sm" data-edit="${i}">Edit/Mix</button>
              <button class="btn btn-sm" data-imp="${i}">+ Audio</button>
            </div>
          </div>
          <div class="vu-track"><div class="vu-fill" id="tvu-${i}"></div></div>
        </div>
        <div class="track-lane" data-lane="${i}">
          <canvas id="wf-${i}"></canvas>
        </div>
      `;
      container.appendChild(row);
    });

    container.querySelectorAll('[data-name]').forEach(el => {
      el.onchange = (e) => { project.tracks[+e.target.dataset.name].name = e.target.value; bus.saveProjectState(project); };
    });
    container.querySelectorAll('[data-arm]').forEach(el => {
      el.onclick = () => {
        const idx = +el.dataset.arm;
        project.tracks.forEach((t, j) => t.armed = (j === idx ? !t.armed : false));
        bus.saveProjectState(project); renderTracks(); drawAllWaveforms();
      };
    });
    container.querySelectorAll('[data-mute]').forEach(el => {
      el.onclick = () => { project.tracks[+el.dataset.mute].muted = !project.tracks[+el.dataset.mute].muted; applyLiveGains(); bus.saveProjectState(project); renderTracks(); };
    });
    container.querySelectorAll('[data-solo]').forEach(el => {
      el.onclick = () => { project.tracks[+el.dataset.solo].solo = !project.tracks[+el.dataset.solo].solo; applyLiveGains(); bus.saveProjectState(project); renderTracks(); };
    });
    container.querySelectorAll('[data-vol]').forEach(el => {
      el.oninput = (e) => {
        const i = +e.target.dataset.vol;
        project.tracks[i].volume = +e.target.value;
        document.getElementById(`vdb-${i}`).textContent = bus.formatDb(project.tracks[i].volume);
        applyLiveGains();
      };
      el.onchange = () => bus.saveProjectState(project);
    });
    container.querySelectorAll('[data-pan]').forEach(el => {
      el.oninput = (e) => {
        const i = +e.target.dataset.pan;
        project.tracks[i].pan = +e.target.value;
        document.getElementById(`pnm-${i}`).textContent = bus.formatPan(project.tracks[i].pan);
        applyLiveGains();
      };
      el.onchange = () => bus.saveProjectState(project);
    });
    container.querySelectorAll('[data-edit]').forEach(el => {
      el.onclick = () => bus.openModule('editor', `?track=${el.dataset.edit}`);
    });
    container.querySelectorAll('[data-imp]').forEach(el => {
      el.onclick = () => { pendingImportIdx = +el.dataset.imp; document.getElementById('input-import-audio').click(); };
    });
    container.querySelectorAll('[data-lane]').forEach(el => {
      el.onclick = (e) => {
        const r = el.getBoundingClientRect();
        playheadSec = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * getTimelineDur();
        if (isPlaying) startPlayback();
        drawAllWaveforms();
      };
    });
  }

  async function exportMixWav() {
    ensureAudio();
    const hasAudio = buffers.some((b, i) => b && getEffectiveGain(project.tracks[i]) > 0);
    if (!hasAudio) return bus.toast('No audible tracks to export.');
    setStatus('Rendering stereo .WAV mixdown...', '#38bdf8');
    const dur = getTimelineDur();
    const sr = audioCtx.sampleRate;
    const off = new OfflineAudioContext(2, Math.ceil(dur * sr), sr);
    const rev = off.createConvolver();
    rev.buffer = bus.getReverbImpulse(off);
    const revRet = off.createGain();
    revRet.gain.value = 0.6;
    rev.connect(revRet); revRet.connect(off.destination);

    project.tracks.forEach((t, i) => {
      const b = buffers[i];
      const g = getEffectiveGain(t);
      if (!b || g <= 0) return;
      const src = off.createBufferSource(); src.buffer = b;
      const low = off.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 100; low.gain.value = t.eqEnabled ? t.eqLow : 0;
      const mid = off.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1000; mid.gain.value = t.eqEnabled ? t.eqMid : 0;
      const high = off.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 8000; high.gain.value = t.eqEnabled ? t.eqHigh : 0;
      const gain = off.createGain(); gain.gain.value = g;
      const pan = off.createStereoPanner(); pan.pan.value = t.pan;
      const rs = off.createGain(); rs.gain.value = t.reverbSend || 0;
      src.connect(low); low.connect(mid); mid.connect(high); high.connect(gain); gain.connect(pan);
      pan.connect(off.destination); pan.connect(rs); rs.connect(rev);
      src.start(t.offset || 0);
    });
    const rendered = await off.startRendering();
    const url = URL.createObjectURL(bus.encodeAudioBufferToWav(rendered));
    const a = document.createElement('a');
    a.href = url; a.download = `Studio8_Mix_${project.bpm}bpm.wav`; a.click();
    URL.revokeObjectURL(url);
    setStatus('Exported .WAV mixdown.');
  }

  function rmsPct(analyser) {
    if (!analyser) return 0;
    const arr = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteTimeDomainData(arr);
    let s = 0;
    for (let i = 0; i < arr.length; i++) { const v = (arr[i] - 128) / 128; s += v * v; }
    return Math.min(100, Math.sqrt(s / arr.length) * 260);
  }

  function loop() {
    if (isPlaying && audioCtx) {
      playheadSec = playStartOffset + (audioCtx.currentTime - playStartCtxTime);
      const mins = Math.floor(playheadSec / 60);
      const secs = Math.floor(playheadSec % 60);
      const t = Math.floor((playheadSec % 1) * 10);
      document.getElementById('clock-time').textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${t}`;
      if (project.metronomeEnabled) {
        const bi = Math.floor(playheadSec / (60 / project.bpm));
        if (bi !== lastBeatIdx) { lastBeatIdx = bi; playClick(bi % 4 === 0); }
      }
      if (playheadSec >= getTimelineDur() && !isRecording) stopAll();
      drawRuler();
    }
    document.getElementById('mic-vu').style.width = `${rmsPct(micAnalyser)}%`;
    for (let i = 0; i < 8; i++) {
      const el = document.getElementById(`tvu-${i}`);
      if (el) el.style.width = `${trackNodes[i] ? rmsPct(trackNodes[i].analyser) : 0}%`;
    }
    requestAnimationFrame(loop);
  }

  async function init() {
    project = await bus.loadProjectState();
    document.getElementById('input-bpm').value = project.bpm;
    document.getElementById('btn-metro').textContent = `Click: ${project.metronomeEnabled ? 'ON' : 'OFF'}`;
    document.getElementById('btn-countin').textContent = `Count-In: ${project.countInEnabled ? 'ON' : 'OFF'}`;

    ensureAudio();
    for (let i = 0; i < 8; i++) buffers[i] = await bus.loadTrackAudio(i, audioCtx);

    renderTracks();
    drawAllWaveforms();

    bus.channel.addEventListener('message', async (e) => {
      if (e.data?.type === 'TRACK_AUDIO_UPDATED') {
        ensureAudio();
        buffers[e.data.trackIdx] = await bus.loadTrackAudio(e.data.trackIdx, audioCtx);
        drawAllWaveforms();
        bus.toast(`Track ${e.data.trackIdx + 1} updated from linked module!`);
      } else if (e.data?.type === 'PROJECT_UPDATED') {
        project = await bus.loadProjectState();
        document.getElementById('input-bpm').value = project.bpm;
        applyLiveGains();
        renderTracks();
        drawAllWaveforms();
      }
    });

    document.getElementById('btn-rewind').onclick = () => seekTo(0);
    document.getElementById('btn-rw-5').onclick = () => seekTo(playheadSec - 5);
    document.getElementById('btn-ff-5').onclick = () => seekTo(playheadSec + 5);
    document.getElementById('btn-skip-end').onclick = () => seekTo(getSongEndSec());
    document.getElementById('btn-play').onclick = () => { if (!isPlaying) startPlayback(); };
    document.getElementById('btn-pause').onclick = () => { if (isPlaying) pausePlayback(); };
    document.getElementById('btn-stop').onclick = stopAll;
    document.getElementById('btn-record').onclick = () => isRecording ? stopRecording() : startRecording();
    document.getElementById('input-bpm').onchange = (e) => {
      project.bpm = Math.max(40, Math.min(240, +e.target.value || 120));
      bus.saveProjectState(project); drawRuler();
    };
    document.getElementById('btn-metro').onclick = (e) => {
      project.metronomeEnabled = !project.metronomeEnabled;
      e.target.textContent = `Click: ${project.metronomeEnabled ? 'ON' : 'OFF'}`;
      bus.saveProjectState(project);
    };
    document.getElementById('btn-countin').onclick = (e) => {
      project.countInEnabled = !project.countInEnabled;
      e.target.textContent = `Count-In: ${project.countInEnabled ? 'ON' : 'OFF'}`;
      bus.saveProjectState(project);
    };
    document.getElementById('btn-mic-mon').onclick = () => enableMic();
    document.getElementById('mic-select').onchange = (e) => enableMic(e.target.value);
    document.getElementById('btn-open-drums').onclick = () => bus.openModule('drums');
    document.getElementById('btn-open-editor').onclick = () => bus.openModule('editor', '?track=0');
    document.getElementById('btn-export-wav').onclick = exportMixWav;
    document.getElementById('btn-save-json').onclick = () => {
      const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = 'Studio8_Settings.json'; a.click();
      URL.revokeObjectURL(url);
    };
    document.getElementById('btn-load-json').onclick = () => document.getElementById('input-load-json').click();
    document.getElementById('input-load-json').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const d = JSON.parse(await f.text());
        if (d.tracks) { project = d; await bus.saveProjectState(project); renderTracks(); drawAllWaveforms(); }
      } catch (_) { bus.toast('Invalid JSON file.'); }
    };
    document.getElementById('input-import-audio').onchange = async (e) => {
      const f = e.target.files[0]; if (!f || pendingImportIdx < 0) return;
      ensureAudio();
      const buf = await audioCtx.decodeAudioData(await f.arrayBuffer());
      buffers[pendingImportIdx] = buf;
      await bus.saveTrackAudio(pendingImportIdx, buf);
      drawAllWaveforms();
      bus.toast(`Imported ${f.name} to Track ${pendingImportIdx + 1}`);
      e.target.value = '';
    };
    document.getElementById('btn-clear-all').onclick = async () => {
      for (let i = 0; i < 8; i++) { buffers[i] = null; await bus.saveTrackAudio(i, null); }
      drawAllWaveforms();
      bus.toast('Cleared all track audio.');
    };
    document.getElementById('ruler-box').onclick = (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      playheadSec = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * getTimelineDur();
      if (isPlaying) startPlayback();
      drawAllWaveforms();
    };
    window.addEventListener('resize', drawAllWaveforms);
    requestAnimationFrame(loop);
  }

  window.addEventListener('DOMContentLoaded', init);
})();
