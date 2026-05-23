const toggle = document.getElementById('toggleEnabled');
const dot = document.getElementById('dot');
const statusText = document.getElementById('statusText');
const apiKeyInput = document.getElementById('apiKeyInput');
const saveKeyBtn = document.getElementById('saveKey');
const savedBadge = document.getElementById('savedBadge');
const blurLevel = document.getElementById('blurLevel');
const blurVal = document.getElementById('blurVal');
const clearCacheBtn = document.getElementById('clearCache');

// Load saved settings
chrome.storage.sync.get(['enabled', 'apiKey', 'blurPx'], ({ enabled = true, apiKey = '', blurPx = 6 }) => {
  toggle.checked = enabled;
  apiKeyInput.value = apiKey ? '••••••••••••' : '';
  blurLevel.value = blurPx;
  blurVal.textContent = `${blurPx}px`;
  updateStatus(enabled);
});

// Toggle
toggle.addEventListener('change', () => {
  const enabled = toggle.checked;
  chrome.storage.sync.set({ enabled });
  updateStatus(enabled);
  sendToTab({ action: enabled ? 'enable' : 'disable' });
});

// Save API Key
saveKeyBtn.addEventListener('click', () => {
  const key = apiKeyInput.value.trim();
  if (!key || key.startsWith('•')) return;
  chrome.storage.sync.set({ apiKey: key }, () => {
    savedBadge.style.display = 'block';
    apiKeyInput.value = '••••••••••••';
    setTimeout(() => savedBadge.style.display = 'none', 2000);
  });
});

// Blur Level
blurLevel.addEventListener('input', () => {
  const px = parseInt(blurLevel.value);
  blurVal.textContent = `${px}px`;
  chrome.storage.sync.set({ blurPx: px });
  sendToTab({ action: 'updateBlur', px });
});

// Clear Cache
clearCacheBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: 'clearCache' }, () => {
    clearCacheBtn.textContent = '✓ Cache cleared!';
    setTimeout(() => clearCacheBtn.textContent = '🗑️ Clear groq Cache', 2000);
  });
});

function updateStatus(enabled) {
  dot.className = `dot ${enabled ? 'on' : 'off'}`;
  statusText.textContent = enabled ? 'Protection Active' : 'Disabled';
}

function sendToTab(msg) {
  chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
    if (tab?.id) chrome.tabs.sendMessage(tab.id, msg);
  });
}