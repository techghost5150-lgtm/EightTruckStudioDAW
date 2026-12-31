function openModule(mod) {
  chrome.runtime.sendMessage({ type: 'OPEN_MODULE', module: mod });
  window.close();
}

document.getElementById('open-recorder').addEventListener('click', () => openModule('recorder'));
document.getElementById('open-drums').addEventListener('click', () => openModule('drums'));
document.getElementById('open-editor').addEventListener('click', () => openModule('editor'));
