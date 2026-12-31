// Studio8 Modular DAW Suite — Background Service Worker
// Opens or focuses the linked module tabs (Recorder, Drums, Track Editor)

const MODULE_PAGES = {
  recorder: 'recorder.html',
  drums: 'drums.html',
  editor: 'editor.html'
};

async function openOrFocusModule(moduleKey, queryString = '') {
  const page = MODULE_PAGES[moduleKey];
  if (!page) return;
  const baseUrl = chrome.runtime.getURL(page);
  const fullUrl = queryString ? `${baseUrl}${queryString}` : baseUrl;

  const tabs = await chrome.tabs.query({ url: `${baseUrl}*` });
  if (tabs.length > 0) {
    const tab = tabs[0];
    await chrome.tabs.update(tab.id, { active: true, url: queryString ? fullUrl : undefined });
    if (tab.windowId) {
      await chrome.windows.update(tab.windowId, { focused: true });
    }
    return tab.id;
  } else {
    const created = await chrome.tabs.create({ url: fullUrl });
    return created.id;
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === 'OPEN_MODULE') {
    openOrFocusModule(msg.module, msg.query || '')
      .then((tabId) => sendResponse({ ok: true, tabId }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});
