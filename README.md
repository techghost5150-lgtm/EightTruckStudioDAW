# Studio8 Modular DAW Suite (Chrome Extension MV3)

Each studio component lives in its own clean, manageable file and stays live-synced across tabs using **IndexedDB** (for audio buffers & samples) and **BroadcastChannel** (for instant parameter & bounce updates).

## File Structure
- `manifest.json` — Chrome Extension Manifest V3 config
- `background.js` — Service worker that opens/focuses linked module tabs
- `popup.html` / `popup.js` — Toolbar launcher popup
- `shared/styles.css` — Shared dark studio theme (MV3 CSP-safe, no external CDNs)
- `shared/audio_bus.js` — Shared IndexedDB + BroadcastChannel audio sync + WAV encoder
- `recorder.html` / `recorder.js` — 8-Track Recorder, Transport, Mic Monitor, Waveform Timeline & WAV Mixdown
- `drums.html` / `drums.js` — 16-Pad Sampler & Drum Machine, Auto-Trim Mic Sampling, 4 Pattern Banks, 35-item Sound Library & Bounce-to-Track
- `editor.html` / `editor.js` — Dedicated Track Editor & Independent Channel Mixer (3-Band EQ, Compressor, Reverb Send, Trim/Cut/Fade/Reverse/Duplicate/Split/Normalize + Undo/Redo)

## How to Load in Chrome
1. Unzip `studio8_extension.zip` to a folder on your computer.
2. Open Chrome and navigate to `chrome://extensions`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the unzipped `studio8_extension` folder.
5. Click the **Studio8** extension icon in your Chrome toolbar to launch any module!

## Bugs Fixed from Original Single-File Build
1. **Drum pad audio chain wired cleanly**: `filter → padGain → panner → destination` (previously disconnected).
2. **Removed duplicate `renderDrumPadsGrid()`**: Preserves the per-pad `●` (Record Mic) and `📂` (Browse Audio) mini buttons.
3. **Fixed `bindDrumMachineControls()` syntax error**: Closed the `padNameInput` listener and wired all pitch/decay/filter/volume/pan sliders cleanly.
