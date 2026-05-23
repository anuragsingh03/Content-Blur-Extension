const processedNodes = new WeakSet();
const pageFlaggedWords = new Set();   // words groq confirmed as sexual
let isEnabled = true;
let blurPx = 6;
let pendingWords = new Set();         // words waiting to be analyzed
let debounceTimer = null;

// ─── Inject Styles ────────────────────────────────────────────
function injectStyles() {
  if (document.getElementById('cb-styles')) return;
  const style = document.createElement('style');
  style.id = 'cb-styles';
  updateBlurStyle(style);
  document.head.appendChild(style);
}

function updateBlurStyle(styleEl, px = blurPx) {
  styleEl.textContent = `
    .cb-blur {
      filter: blur(${px}px);
      background: rgba(0,0,0,0.12);
      border-radius: 3px;
      cursor: pointer;
      transition: filter 0.3s;
      display: inline;
      padding: 0 2px;
    }
    .cb-blur.cb-revealed {
      filter: none;
      background: rgba(255,165,0,0.25);
    }
    #cb-banner {
      position: fixed;
      bottom: 16px; right: 16px;
      background: #1e1e2e;
      color: #cdd6f4;
      padding: 10px 16px;
      border-radius: 10px;
      font-size: 13px;
      font-family: sans-serif;
      z-index: 999999;
      box-shadow: 0 4px 20px rgba(0,0,0,0.4);
      border: 1px solid #313244;
    }
    #cb-banner.error { border-color: #f38ba8; color: #f38ba8; }
  `;
}

// ─── Show Banner ──────────────────────────────────────────────
function showBanner(text, isError = false) {
  let banner = document.getElementById('cb-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'cb-banner';
    document.body.appendChild(banner);
  }
  banner.textContent = text;
  banner.className = isError ? 'error' : '';
  clearTimeout(banner._timer);
  banner._timer = setTimeout(() => banner.remove(), 3000);
}

// ─── Extract Unique Words from Text ──────────────────────────
function extractWords(text) {
  // Extract words 4+ chars, skip numbers-only
  return [...new Set(
    text.match(/\b[a-zA-Z]{4,}\b/g) || []
  )].map(w => w.toLowerCase());
}

// ─── Blur Already-Flagged Words in a Node ────────────────────
function applyBlurToNode(node) {
  if (!node.parentNode) return;
  if (processedNodes.has(node)) return;
  if (node.parentElement?.classList?.contains('cb-blur')) return;

  const text = node.nodeValue || '';
  if (!text.trim()) return;

  // Check if any flagged word exists in this text
  const hasMatch = [...pageFlaggedWords].some(fw =>
    new RegExp(`\\b${fw}\\b`, 'i').test(text)
  );
  if (!hasMatch) return;

  processedNodes.add(node);

  try {
    if (!node.parentNode) return;

    // Build regex from all flagged words
    const pattern = new RegExp(
      `\\b(${[...pageFlaggedWords].map(w =>
        w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      ).join('|')})\\b`,
      'gi'
    );

    const wrapper = document.createElement('span');
    wrapper.innerHTML = text.replace(pattern, match =>
      `<span class="cb-blur" title="AI flagged — click to reveal">${match}</span>`
    );

    wrapper.querySelectorAll('.cb-blur').forEach(el => {
      el.addEventListener('click', () => el.classList.toggle('cb-revealed'));
    });

    if (node.parentNode) {
      node.parentNode.replaceChild(wrapper, node);
    }
  } catch (e) {
    console.debug('[ContentBlur] replaceChild skipped:', e.message);
  }
}

// ─── Re-scan Page with Current Flagged Words ─────────────────
function rescanPage() {
  if (pageFlaggedWords.size === 0) return;
  walkTextNodes(document.body);
}

// ─── Send Words to Background for groq Analysis ────────────
function scheduledAnalysis() {
  if (pendingWords.size === 0) return;

  const words = [...pendingWords];
  pendingWords.clear();

  // Filter out already-checked words (in pageFlaggedWords or already analyzed)
  const newWords = words.filter(w => !pageFlaggedWords.has(w));
  if (newWords.length === 0) return;

  chrome.runtime.sendMessage(
    { action: 'analyzeWords', words: newWords },
    (response) => {
      if (chrome.runtime.lastError) return;
      if (response?.error) {
        showBanner('⚠️ ' + response.error, true);
        return;
      }

      const flagged = response?.flagged || [];
      if (flagged.length > 0) {
        flagged.forEach(w => pageFlaggedWords.add(w.toLowerCase()));
        rescanPage(); // Re-blur with new words
        showBanner(`🛡️ Blurred ${flagged.length} flagged word(s)`);
      }
    }
  );
}

// ─── Queue Words for Analysis ─────────────────────────────────
function queueTextForAnalysis(text) {
  const words = extractWords(text);
  words.forEach(w => pendingWords.add(w));

  // Debounce: wait 800ms of inactivity before calling API
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(scheduledAnalysis, 800);
}

// ─── Skip Tags ────────────────────────────────────────────────
const SKIP_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'HEAD',
  'CODE', 'PRE', 'TEXTAREA', 'INPUT', 'SVG', 'META'
]);

function shouldSkip(el) {
  if (!el) return true;
  if (SKIP_TAGS.has(el.nodeName)) return true;
  if (el.classList?.contains('cb-blur')) return true;
  if (el.isContentEditable) return true;
  return false;
}

// ─── Walk Text Nodes ──────────────────────────────────────────
function walkTextNodes(root) {
  if (!root?.nodeType) return;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.parentElement) return NodeFilter.FILTER_SKIP;
      if (shouldSkip(node.parentElement)) return NodeFilter.FILTER_REJECT;
      if (!node.nodeValue?.trim()) return NodeFilter.FILTER_SKIP;
      return NodeFilter.FILTER_ACCEPT;
    }
  });

  const nodes = [];
  try {
    while (walker.nextNode()) nodes.push(walker.currentNode);
  } catch (e) {}

  nodes.forEach(node => {
    // 1. Apply blur if already flagged words found
    applyBlurToNode(node);
    // 2. Queue new words for groq analysis
    queueTextForAnalysis(node.nodeValue || '');
  });
}

// ─── Observe DOM Changes ──────────────────────────────────────
function observeDOM() {
  const observer = new MutationObserver(mutations => {
    mutations.forEach(m => {
      m.addedNodes.forEach(node => {
        if (!node?.nodeType) return;
        if (node.nodeType === Node.TEXT_NODE) {
          applyBlurToNode(node);
          queueTextForAnalysis(node.nodeValue || '');
        } else if (
          node.nodeType === Node.ELEMENT_NODE &&
          !shouldSkip(node) &&
          document.body?.contains(node)
        ) {
          walkTextNodes(node);
        }
      });
    });
  });

  observer.observe(document.body, { childList: true, subtree: true });
}

// ─── Init ─────────────────────────────────────────────────────
chrome.storage.sync.get(['enabled', 'blurPx'], ({ enabled = true, blurPx: px = 6 }) => {
  isEnabled = enabled;
  blurPx = px;
  if (!isEnabled) return;

  injectStyles();
  if (document.body) {
    walkTextNodes(document.body);
    observeDOM();
  } else {
    document.addEventListener('DOMContentLoaded', () => {
      walkTextNodes(document.body);
      observeDOM();
    });
  }
});

// ─── Messages from Popup ──────────────────────────────────────
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === 'disable') {
    document.querySelectorAll('.cb-blur').forEach(el =>
      el.replaceWith(document.createTextNode(el.textContent))
    );
    document.getElementById('cb-styles')?.remove();
  }
  if (msg.action === 'enable') {
    injectStyles();
    walkTextNodes(document.body);
    observeDOM();
  }
  if (msg.action === 'updateBlur') {
    blurPx = msg.px;
    const style = document.getElementById('cb-styles');
    if (style) updateBlurStyle(style, msg.px);
  }
});