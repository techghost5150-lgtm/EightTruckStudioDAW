// Studio8 — 16-Pad Drum Machine & Sampler (All 3 original bugs fixed)
(() => {
  const bus = window.Studio8Bus;
  const KEYS = ['1','2','3','4','q','w','e','r','a','s','d','f','z','x','c','v'];
  const COLORS = [
    '#ef4444','#f97316','#f59e0b','#eab308','#10b981','#14b8a6','#06b6d4','#3b82f6',
    '#8b5cf6','#a855f7','#d946ef','#ec4899','#f43f5e','#38bdf8','#34d399','#fbbf24'
  ];

  const LIBRARY = [
    { name: '808 Sub Kick', cat: 'drums', type: 'synth', preset: 'kick_808', desc: 'Deep booming 808 sine kick' },
    { name: 'Punchy Kick', cat: 'drums', type: 'synth', preset: 'kick_punch', desc: 'Tight studio acoustic kick' },
    { name: 'House Kick', cat: 'drums', type: 'synth', preset: 'kick_house', desc: 'Clean four-on-the-floor kick' },
    { name: 'Trap Snare', cat: 'drums', type: 'synth', preset: 'snare_trap', desc: 'Snappy high-transient snare' },
    { name: 'Acoustic Snare', cat: 'drums', type: 'synth', preset: 'snare_acoustic', desc: 'Warm studio snare' },
    { name: '808 Handclap', cat: 'drums', type: 'synth', preset: 'clap_808', desc: 'Multi-burst filtered clap' },
    { name: 'Wood Rimshot', cat: 'drums', type: 'synth', preset: 'rimshot', desc: 'Sharp percussive sidestick' },
    { name: 'Closed Hi-Hat', cat: 'drums', type: 'synth', preset: 'hat_closed', desc: 'Tight metallic hat' },
    { name: 'Open Hi-Hat', cat: 'drums', type: 'synth', preset: 'hat_open', desc: 'Shimmering open hat' },
    { name: 'Crash Cymbal', cat: 'drums', type: 'synth', preset: 'crash', desc: 'Long metallic crash' },
    { name: 'Floor Tom', cat: 'drums', type: 'synth', preset: 'tom_low', desc: 'Resonant low tom' },
    { name: 'Rack Tom', cat: 'drums', type: 'synth', preset: 'tom_mid', desc: 'Punchy mid tom' },
    { name: 'High Tom', cat: 'drums', type: 'synth', preset: 'tom_high', desc: 'Crisp high tom' },
    { name: '808 Cowbell', cat: 'drums', type: 'synth', preset: 'cowbell', desc: 'Dual square retro cowbell' },
    { name: 'Shaker', cat: 'drums', type: 'synth', preset: 'shaker', desc: 'Bandpass shaker pulse' },
    { name: '808 Glide Bass', cat: 'synths', type: 'synth', preset: 'bass_808', desc: 'Sustained 808 bass note' },
    { name: '303 Acid Bass', cat: 'synths', type: 'synth', preset: 'bass_acid', desc: 'Sawtooth acid squelch' },
    { name: 'Minor Chord Stab', cat: 'synths', type: 'synth', preset: 'chord_min', desc: 'Lush C-minor 7th stab' },
    { name: 'Maj9 Chord Stab', cat: 'synths', type: 'synth', preset: 'chord_maj', desc: 'Warm neo-soul chord' },
    { name: 'Noise Riser', cat: 'fx', type: 'synth', preset: 'fx_riser', desc: 'Upward sweeping build-up FX' },
    { name: 'Laser Zap', cat: 'fx', type: 'synth', preset: 'fx_laser', desc: 'Fast FM laser drop' },
    { name: 'Groove: Boom Bap', cat: 'loops', type: 'pattern', desc: 'Classic 90s hip-hop groove', steps: { 0: [0,7,10], 1: [4,12], 2: [0,2,4,6,8,10,12,14], 5: [14] } },
    { name: 'Groove: Trap 808', cat: 'loops', type: 'pattern', desc: 'Rolling hats & hard 808s', steps: { 0: [0,6,11], 1: [4,12], 2: [0,2,3,4,6,8,9,10,12,14,15], 3: [14] } },
    { name: 'Groove: House', cat: 'loops', type: 'pattern', desc: 'Four-on-the-floor club beat', steps: { 0: [0,4,8,12], 1: [4,12], 3: [2,6,10,14], 2: [0,1,4,5,8,9,12,13] } }
  ];

  const defaultPresets = [
    'kick_808','snare_trap','hat_closed','hat_open',
    'clap_808','rimshot','cowbell','crash',
    'tom_low','tom_mid','tom_high','shaker',
    'bass_808','chord_min','fx_laser','fx_riser'
  ];

  let audioCtx = null;
  let project = null;
  let selectedPad = 0;
  let activePat = 0;
  let isPlaying = false;
  let currentStep = 0;
  let swing = 0;
  let seqTimer = null;
  let recPadIdx = -1;
  let recStream = null;
  let mediaRecorder = null;
  let recChunks = [];

  const pads = Array.from({ length: 16 }, (_, i) => {
    const item = LIBRARY.find(x => x.preset === defaultPresets[i]) || LIBRARY[0];
    return {
      id: i, name: item.name, preset: item.preset, color: COLORS[i],
      pitch: 0, decay: 1.0, filterFreq: 18000, volume: 0.9, pan: 0,
      customBuffer: null
    };
  });

  const patterns = Array.from({ length: 4 }, () => Array.from({ length: 16 }, () => Array(16).fill(false)));
  // Seed Pattern A
  patterns[0][0] = [true,false,false,false,true,false,false,false,true,false,false,false,true,false,false,false];
  patterns[0][1] = [false,false,false,false,true,false,false,false,false,false,false,false,true,false,false,false];
  patterns[0][2] = [true,false,true,false,true,false,true,false,true,false,true,false,true,false,true,false];

  function ensureAudio() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  }

  function setStatus(msg) {
    document.getElementById('d-status').textContent = msg;
  }

  // FIXED BUG #1: Full Filter -> Gain -> Panner -> Destination chain is wired properly!
  function triggerPadOnContext(ctx, dest, pad, startTime, velocity = 1.0) {
    const pitchMult = Math.pow(2, (pad.pitch || 0) / 12);
    const dec = pad.decay || 1.0;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(pad.filterFreq || 18000, startTime);

    const padGain = ctx.createGain();
    padGain.gain.setValueAtTime((pad.volume ?? 0.9) * velocity, startTime);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(pad.pan || 0, startTime);

    filter.connect(padGain);
    padGain.connect(panner);
    panner.connect(dest);

    if (pad.customBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = pad.customBuffer;
      src.playbackRate.setValueAtTime(pitchMult, startTime);
      src.connect(filter);
      src.start(startTime);
      return;
    }

    const noise = (dur) => {
      const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const b = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = b.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const s = ctx.createBufferSource(); s.buffer = b; return s;
    };

    const p = pad.preset || 'kick_808';
    if (p.startsWith('kick_')) {
      const osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime((p === 'kick_punch' ? 165 : 138) * pitchMult, startTime);
      osc.frequency.exponentialRampToValueAtTime((p === 'kick_808' ? 38 : 48) * pitchMult, startTime + 0.08);
      const dur = (p === 'kick_808' ? 0.55 : 0.32) * dec;
      g.gain.setValueAtTime(1, startTime); g.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
      osc.connect(g); g.connect(filter); osc.start(startTime); osc.stop(startTime + dur + 0.02);
    } else if (p.startsWith('snare_')) {
      const dur = 0.25 * dec;
      const osc = ctx.createOscillator(), og = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(195 * pitchMult, startTime);
      osc.frequency.exponentialRampToValueAtTime(85 * pitchMult, startTime + 0.09);
      og.gain.setValueAtTime(0.7, startTime); og.gain.exponentialRampToValueAtTime(0.001, startTime + dur * 0.6);
      osc.connect(og); og.connect(filter); osc.start(startTime); osc.stop(startTime + dur);
      const n = noise(dur), hp = ctx.createBiquadFilter(), ng = ctx.createGain();
      hp.type = 'highpass'; hp.frequency.value = 1200;
      ng.gain.setValueAtTime(0.8, startTime); ng.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
      n.connect(hp); hp.connect(ng); ng.connect(filter); n.start(startTime);
    } else if (p === 'clap_808') {
      const dur = 0.24 * dec, n = noise(dur), bp = ctx.createBiquadFilter(), g = ctx.createGain();
      bp.type = 'bandpass'; bp.frequency.value = 1250 * pitchMult; bp.Q.value = 1.4;
      g.gain.setValueAtTime(0.001, startTime);
      [0, 0.012, 0.024].forEach(o => { g.gain.setValueAtTime(0.75, startTime + o); g.gain.exponentialRampToValueAtTime(0.08, startTime + o + 0.01); });
      g.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
      n.connect(bp); bp.connect(g); g.connect(filter); n.start(startTime);
    } else if (p === 'hat_closed' || p === 'hat_open' || p === 'crash' || p === 'shaker') {
      const dur = (p === 'hat_closed' ? 0.065 : p === 'shaker' ? 0.1 : p === 'hat_open' ? 0.34 : 0.95) * dec;
      const n = noise(dur), f = ctx.createBiquadFilter(), g = ctx.createGain();
      f.type = p === 'shaker' ? 'bandpass' : 'highpass';
      f.frequency.value = p === 'crash' ? 4200 : p === 'shaker' ? 5600 : 7200;
      g.gain.setValueAtTime(0.65, startTime); g.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
      n.connect(f); f.connect(g); g.connect(filter); n.start(startTime);
    } else if (p === 'rimshot' || p === 'cowbell') {
      const dur = (p === 'rimshot' ? 0.08 : 0.26) * dec;
      (p === 'rimshot' ? [420, 1180] : [540, 800]).forEach(fr => {
        const osc = ctx.createOscillator(), g = ctx.createGain();
        osc.type = p === 'cowbell' ? 'square' : 'triangle';
        osc.frequency.setValueAtTime(fr * pitchMult, startTime);
        g.gain.setValueAtTime(0.45, startTime); g.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
        osc.connect(g); g.connect(filter); osc.start(startTime); osc.stop(startTime + dur + 0.01);
      });
    } else if (p.startsWith('tom_')) {
      const base = p === 'tom_low' ? 110 : p === 'tom_mid' ? 165 : 230;
      const dur = 0.3 * dec, osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base * 1.4 * pitchMult, startTime);
      osc.frequency.exponentialRampToValueAtTime(base * 0.72 * pitchMult, startTime + dur);
      g.gain.setValueAtTime(0.85, startTime); g.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
      osc.connect(g); g.connect(filter); osc.start(startTime); osc.stop(startTime + dur + 0.02);
    } else if (p.startsWith('bass_')) {
      const dur = 0.55 * dec, osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = p === 'bass_acid' ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(65.41 * pitchMult, startTime);
      g.gain.setValueAtTime(0.7, startTime); g.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
      osc.connect(g); g.connect(filter); osc.start(startTime); osc.stop(startTime + dur + 0.02);
    } else if (p.startsWith('chord_')) {
      const dur = 0.65 * dec;
      const ratios = p === 'chord_min' ? [1, 1.189, 1.498, 1.782] : [1, 1.26, 1.498, 1.888];
      ratios.forEach(r => {
        const osc = ctx.createOscillator(), g = ctx.createGain();
        osc.type = 'triangle'; osc.frequency.setValueAtTime(220 * r * pitchMult, startTime);
        g.gain.setValueAtTime(0.22, startTime); g.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
        osc.connect(g); g.connect(filter); osc.start(startTime); osc.stop(startTime + dur + 0.02);
      });
    } else if (p === 'fx_riser') {
      const dur = 1.1 * dec, n = noise(dur), bp = ctx.createBiquadFilter(), g = ctx.createGain();
      bp.type = 'bandpass'; bp.Q.value = 4;
      bp.frequency.setValueAtTime(240, startTime); bp.frequency.exponentialRampToValueAtTime(5200, startTime + dur);
      g.gain.setValueAtTime(0.05, startTime); g.gain.linearRampToValueAtTime(0.7, startTime + dur * 0.9);
      g.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
      n.connect(bp); bp.connect(g); g.connect(filter); n.start(startTime);
    } else {
      const dur = 0.35 * dec, osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = 'sawtooth'; osc.frequency.setValueAtTime(1400 * pitchMult, startTime);
      osc.frequency.exponentialRampToValueAtTime(110 * pitchMult, startTime + dur);
      g.gain.setValueAtTime(0.6, startTime); g.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
      osc.connect(g); g.connect(filter); osc.start(startTime); osc.stop(startTime + dur + 0.02);
    }
  }

  function hitPad(idx) {
    ensureAudio();
    triggerPadOnContext(audioCtx, audioCtx.destination, pads[idx], audioCtx.currentTime, 1.0);
    const el = document.getElementById(`pad-${idx}`);
    if (el) { el.classList.add('hit'); setTimeout(() => el.classList.remove('hit'), 100); }
  }

  function drawPadWaveform() {
    const canvas = document.getElementById('pad-wf');
    const pad = pads[selectedPad];
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(200, Math.floor(rect.width * dpr));
    canvas.height = Math.max(40, Math.floor(rect.height * dpr));
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    const w = rect.width, h = rect.height;
    ctx.clearRect(0, 0, w, h);

    if (!pad.customBuffer) {
      ctx.fillStyle = '#475569';
      ctx.font = '11px monospace';
      ctx.fillText(`SYNTH: ${pad.preset} — click ● to sample mic or 📂 to load audio`, 10, h / 2 + 4);
      return;
    }
    const d = pad.customBuffer.getChannelData(0);
    const spp = Math.max(1, Math.floor(d.length / w));
    ctx.fillStyle = pad.color;
    for (let x = 0; x < w; x++) {
      let max = 0;
      for (let j = 0; j < spp && x * spp + j < d.length; j++) max = Math.max(max, Math.abs(d[x * spp + j]));
      const ah = Math.max(1.5, max * h * 0.42);
      ctx.fillRect(x, h / 2 - ah, 1, ah * 2);
    }
  }

  function selectPad(idx) {
    selectedPad = idx;
    const p = pads[idx];
    document.getElementById('sel-pad-lbl').textContent = `PAD ${idx + 1}`;
    document.getElementById('seq-pad-title').textContent = `Pad ${idx + 1} (${p.name})`;
    document.getElementById('pad-name-inp').value = p.name;
    document.getElementById('pad-src-badge').textContent = p.customBuffer ? 'SAMPLE' : 'DSP SYNTH';
    document.getElementById('btn-pad-reset').classList.toggle('hidden', !p.customBuffer);
    document.getElementById('s-pitch').value = p.pitch;
    document.getElementById('v-pitch').textContent = `${p.pitch >= 0 ? '+' : ''}${p.pitch} st`;
    document.getElementById('s-decay').value = p.decay;
    document.getElementById('v-decay').textContent = `${Math.round(p.decay * 100)}%`;
    document.getElementById('s-filter').value = p.filterFreq;
    document.getElementById('v-filter').textContent = p.filterFreq >= 1000 ? `${(p.filterFreq / 1000).toFixed(1)}kHz` : `${p.filterFreq}Hz`;
    document.getElementById('s-vol').value = p.volume;
    document.getElementById('v-vol').textContent = `${Math.round(p.volume * 100)}%`;
    document.getElementById('s-pan').value = p.pan;
    document.getElementById('v-pan').textContent = bus.formatPan(p.pan);
    drawPadWaveform();
    renderPads();
    renderSteps();
  }

  // FIXED BUG #2: Single authoritative renderPads() preserving mini ● and 📂 buttons!
  function renderPads() {
    const grid = document.getElementById('pads-grid');
    grid.innerHTML = '';
    pads.forEach((p, idx) => {
      const card = document.createElement('div');
      card.id = `pad-${idx}`;
      card.className = `pad-card ${idx === selectedPad ? 'selected' : ''} ${idx === recPadIdx ? 'recording' : ''}`;
      card.style.borderBottom = `3px solid ${p.color}`;
      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
          <span class="mono" style="font-size:10px;color:#94a3b8;font-weight:700;">P${idx + 1} [${KEYS[idx].toUpperCase()}]</span>
          <div style="display:flex;gap:3px;">
            <button type="button" class="pad-mini" data-rec="${idx}" title="Record mic sample">●</button>
            <button type="button" class="pad-mini" data-file="${idx}" title="Load audio file">📂</button>
          </div>
        </div>
        <div style="font-size:11px;font-weight:700;color:#f1f5f9;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${idx === recPadIdx ? 'Recording...' : p.name}</div>
      `;
      card.addEventListener('mousedown', (e) => {
        if (e.target.closest('.pad-mini')) return;
        selectPad(idx);
        hitPad(idx);
      });
      card.querySelector('[data-rec]').onclick = (e) => { e.stopPropagation(); togglePadRec(idx); };
      card.querySelector('[data-file]').onclick = (e) => {
        e.stopPropagation(); selectPad(idx); document.getElementById('input-pad-file').click();
      };
      grid.appendChild(card);
    });
  }

  function renderSteps() {
    const grid = document.getElementById('steps-grid');
    grid.innerHTML = '';
    patterns[activePat][selectedPad].forEach((on, step) => {
      const btn = document.createElement('button');
      btn.className = `step-btn mono ${step % 4 === 0 ? 'beat' : ''} ${on ? 'on' : ''} ${(isPlaying || currentStep > 0) && currentStep === step ? 'playhead' : ''}`;
      btn.textContent = step + 1;
      btn.onclick = () => {
        patterns[activePat][selectedPad][step] = !patterns[activePat][selectedPad][step];
        if (patterns[activePat][selectedPad][step]) hitPad(selectedPad);
        renderSteps();
      };
      grid.appendChild(btn);
    });
  }

  function renderLibrary() {
    const cat = document.getElementById('lib-cat').value;
    const q = document.getElementById('lib-search').value.toLowerCase();
    const list = document.getElementById('lib-list');
    list.innerHTML = '';
    LIBRARY.filter(x => (cat === 'all' || x.cat === cat) && (!q || x.name.toLowerCase().includes(q) || x.desc.toLowerCase().includes(q)))
      .forEach(item => {
        const row = document.createElement('div');
        row.className = 'lib-item';
        row.innerHTML = `
          <div style="min-width:0;flex:1;">
            <div style="font-size:12px;font-weight:700;color:#f1f5f9;">${item.name}</div>
            <div style="font-size:10px;color:#64748b;">${item.desc}</div>
          </div>
          <button class="btn btn-purple btn-sm">${item.type === 'pattern' ? 'Load' : 'Use'}</button>
        `;
        row.querySelector('button').onclick = () => {
          ensureAudio();
          if (item.type === 'pattern') {
            patterns[activePat] = Array.from({ length: 16 }, () => Array(16).fill(false));
            Object.entries(item.steps).forEach(([pi, arr]) => arr.forEach(s => { patterns[activePat][+pi][s] = true; }));
            renderSteps();
            bus.toast(`Loaded ${item.name}`);
          } else {
            const p = pads[selectedPad];
            p.name = item.name; p.preset = item.preset; p.customBuffer = null;
            bus.savePadAudio(selectedPad, null);
            selectPad(selectedPad); hitPad(selectedPad);
          }
        };
        list.appendChild(row);
      });
  }

  async function togglePadRec(idx) {
    ensureAudio();
    if (recPadIdx === idx) {
      recPadIdx = -1;
      if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
      renderPads();
      return;
    }
    try {
      recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recChunks = [];
      mediaRecorder = new MediaRecorder(recStream);
      mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) recChunks.push(e.data); };
      mediaRecorder.onstop = async () => {
        const blob = new Blob(recChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
        const buf = await audioCtx.decodeAudioData(await blob.arrayBuffer());
        pads[idx].customBuffer = buf;
        pads[idx].name = `Mic Sample P${idx + 1}`;
        await bus.savePadAudio(idx, buf);
        recStream.getTracks().forEach(t => t.stop());
        selectPad(idx); hitPad(idx);
        bus.toast(`Sampled mic to Pad ${idx + 1}`);
      };
      mediaRecorder.start();
      recPadIdx = idx;
      selectPad(idx);
      setStatus(`Recording mic into Pad ${idx + 1}... click ● to stop.`);
    } catch (_) {
      bus.toast('Mic permission denied.');
    }
  }

  function selectPattern(idx) {
    activePat = (idx + 4) % 4;
    currentStep = 0;
    document.querySelectorAll('.pat-slot').forEach(b => b.classList.toggle('btn-purple', +b.dataset.pat === activePat));
    renderSteps();
    setStatus(`Pattern ${['A','B','C','D'][activePat]} selected (Step 1).`);
  }

  function stopSeq() {
    isPlaying = false;
    clearTimeout(seqTimer);
    currentStep = 0;
    const playBtn = document.getElementById('btn-seq-play');
    playBtn.classList.remove('active');
    document.getElementById('btn-seq-pause').classList.remove('active');
    renderSteps();
    setStatus(`Stopped — Pattern ${['A','B','C','D'][activePat]}, Step 1.`);
  }

  function pauseSeq() {
    isPlaying = false;
    clearTimeout(seqTimer);
    const playBtn = document.getElementById('btn-seq-play');
    playBtn.classList.remove('active');
    document.getElementById('btn-seq-pause').classList.add('active');
    renderSteps();
    setStatus(`Paused at Step ${currentStep + 1}.`);
  }

  function startSeq() {
    ensureAudio();
    if (isPlaying) return;
    isPlaying = true;
    const playBtn = document.getElementById('btn-seq-play');
    playBtn.classList.add('active');
    document.getElementById('btn-seq-pause').classList.remove('active');
    setStatus(`Playing Pattern ${['A','B','C','D'][activePat]}...`);
    const tick = () => {
      if (!isPlaying) return;
      for (let i = 0; i < 16; i++) {
        if (patterns[activePat][i][currentStep]) triggerPadOnContext(audioCtx, audioCtx.destination, pads[i], audioCtx.currentTime, 1.0);
      }
      renderSteps();
      const baseMs = (60 / (project?.bpm || 120) / 4) * 1000;
      const offset = currentStep % 2 === 0 ? baseMs * swing : -baseMs * swing;
      currentStep = (currentStep + 1) % 16;
      seqTimer = setTimeout(tick, Math.max(40, baseMs + offset));
    };
    tick();
  }

  async function bounceToRecorder() {
    ensureAudio();
    const trackIdx = +document.getElementById('bounce-track').value;
    const bars = +document.getElementById('bounce-bars').value || 4;
    const bpm = project?.bpm || 120;
    const sixteenth = (60 / bpm) / 4;
    const totalSteps = bars * 16;
    const dur = totalSteps * sixteenth + 0.6;
    const off = new OfflineAudioContext(2, Math.ceil(dur * audioCtx.sampleRate), audioCtx.sampleRate);
    for (let s = 0; s < totalSteps; s++) {
      const si = s % 16;
      const t = s * sixteenth + (si % 2 === 1 ? swing * sixteenth : 0);
      for (let i = 0; i < 16; i++) {
        if (patterns[activePat][i][si]) triggerPadOnContext(off, off.destination, pads[i], t, 1.0);
      }
    }
    const rendered = await off.startRendering();
    await bus.saveTrackAudio(trackIdx, rendered);
    bus.toast(`Bounced ${bars} bars to Track ${trackIdx + 1}!`);
    setStatus(`Bounced ${bars} bars directly to Recorder Track ${trackIdx + 1}.`);
  }

  async function init() {
    project = await bus.loadProjectState();
    ensureAudio();
    for (let i = 0; i < 16; i++) pads[i].customBuffer = await bus.loadPadAudio(i, audioCtx);
    selectPad(0);
    renderLibrary();

    bus.channel.addEventListener('message', async (e) => {
      if (e.data?.type === 'PROJECT_UPDATED') project = await bus.loadProjectState();
    });

    // FIXED BUG #3: Cleanly closed name listener + all 5 pad parameter sliders wired!
    document.getElementById('pad-name-inp').addEventListener('input', (e) => {
      pads[selectedPad].name = e.target.value || `Pad ${selectedPad + 1}`;
      renderPads();
      document.getElementById('seq-pad-title').textContent = `Pad ${selectedPad + 1} (${pads[selectedPad].name})`;
    });
    document.getElementById('s-pitch').oninput = (e) => {
      pads[selectedPad].pitch = +e.target.value;
      document.getElementById('v-pitch').textContent = `${pads[selectedPad].pitch >= 0 ? '+' : ''}${pads[selectedPad].pitch} st`;
    };
    document.getElementById('s-decay').oninput = (e) => {
      pads[selectedPad].decay = +e.target.value;
      document.getElementById('v-decay').textContent = `${Math.round(pads[selectedPad].decay * 100)}%`;
    };
    document.getElementById('s-filter').oninput = (e) => {
      pads[selectedPad].filterFreq = +e.target.value;
      document.getElementById('v-filter').textContent = pads[selectedPad].filterFreq >= 1000 ? `${(pads[selectedPad].filterFreq / 1000).toFixed(1)}kHz` : `${pads[selectedPad].filterFreq}Hz`;
    };
    document.getElementById('s-vol').oninput = (e) => {
      pads[selectedPad].volume = +e.target.value;
      document.getElementById('v-vol').textContent = `${Math.round(pads[selectedPad].volume * 100)}%`;
    };
    document.getElementById('s-pan').oninput = (e) => {
      pads[selectedPad].pan = +e.target.value;
      document.getElementById('v-pan').textContent = bus.formatPan(pads[selectedPad].pan);
    };

    document.getElementById('btn-pad-rec').onclick = () => togglePadRec(selectedPad);
    document.getElementById('btn-pad-file').onclick = () => document.getElementById('input-pad-file').click();
    document.getElementById('input-pad-file').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      ensureAudio();
      const buf = await audioCtx.decodeAudioData(await f.arrayBuffer());
      pads[selectedPad].customBuffer = buf;
      pads[selectedPad].name = f.name.replace(/\.[^/.]+$/, '').slice(0, 20);
      await bus.savePadAudio(selectedPad, buf);
      selectPad(selectedPad); hitPad(selectedPad);
      e.target.value = '';
    };
    document.getElementById('btn-pad-reset').onclick = async () => {
      pads[selectedPad].customBuffer = null;
      await bus.savePadAudio(selectedPad, null);
      selectPad(selectedPad);
    };
    document.getElementById('btn-seq-play').onclick = startSeq;
    document.getElementById('btn-seq-pause').onclick = () => { if (isPlaying) pauseSeq(); };
    document.getElementById('btn-seq-stop').onclick = stopSeq;
    document.getElementById('btn-step-rw').onclick = () => { currentStep = (currentStep - 4 + 16) % 16; renderSteps(); setStatus(`Step ${currentStep + 1}`); };
    document.getElementById('btn-step-ff').onclick = () => { currentStep = (currentStep + 4) % 16; renderSteps(); setStatus(`Step ${currentStep + 1}`); };
    document.getElementById('btn-pat-prev').onclick = () => selectPattern(activePat - 1);
    document.getElementById('btn-pat-next').onclick = () => selectPattern(activePat + 1);
    document.getElementById('btn-seq-clear').onclick = () => {
      patterns[activePat] = Array.from({ length: 16 }, () => Array(16).fill(false));
      renderSteps();
    };
    document.querySelectorAll('.pat-slot').forEach(btn => {
      btn.onclick = () => selectPattern(+btn.dataset.pat);
    });
    document.getElementById('s-swing').oninput = (e) => { swing = +e.target.value; };
    document.getElementById('btn-bounce').onclick = bounceToRecorder;
    document.getElementById('btn-open-recorder').onclick = () => bus.openModule('recorder');
    document.getElementById('btn-open-editor').onclick = () => bus.openModule('editor', `?track=${document.getElementById('bounce-track').value}`);
    document.getElementById('lib-cat').onchange = renderLibrary;
    document.getElementById('lib-search').oninput = renderLibrary;

    window.addEventListener('keydown', (e) => {
      if (['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName) || e.repeat) return;
      const idx = KEYS.indexOf(e.key.toLowerCase());
      if (idx !== -1) { selectPad(idx); hitPad(idx); }
    });
  }

  window.addEventListener('DOMContentLoaded', init);
})();
