const analysisCache = new Map();

// ─── Call Groq API with Llama Guard (built for content moderation) ───
async function analyzeWithGroq(words, apiKey) {
  const uncachedWords = words.filter(w => !analysisCache.has(w.toLowerCase()));

  if (uncachedWords.length === 0) {
    return words.filter(w => analysisCache.get(w.toLowerCase()) === true);
  }

  const prompt = `You are a content moderation AI. 
Analyze the following words and return ONLY a valid JSON array of words that are sexual, explicit, pornographic, or nudity-related.

Words to check:
${uncachedWords.map((w, i) => `${i + 1}. "${w}"`).join('\n')}

Rules:
- Return ONLY a JSON array, no explanation, no markdown
- Include only sexual/explicit/nudity words
- Return [] if none found

Example: ["word1", "word2"]`;

  try {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',  // free + very capable
        messages: [{ role: 'user', content: prompt }],
        temperature: 0,
        max_tokens: 300
      })
    });

    if (!response.ok) {
      const err = await response.json();
      throw new Error(err?.error?.message || 'Groq API error');
    }

    const data = await response.json();
    const rawText = data?.choices?.[0]?.message?.content || '[]';

    // Clean and parse
    const cleaned = rawText.replace(/```json|```/g, '').trim();
    const flaggedWords = JSON.parse(cleaned);

    // Cache results
    uncachedWords.forEach(w => {
      const lower = w.toLowerCase();
      analysisCache.set(lower, flaggedWords.map(f => f.toLowerCase()).includes(lower));
    });

    return words.filter(w => analysisCache.get(w.toLowerCase()) === true);

  } catch (err) {
    console.error('[ContentBlur] Groq API error:', err.message);
    return [];
  }
}

// ─── Message listener ─────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === 'analyzeWords') {
    chrome.storage.sync.get(['apiKey'], async ({ apiKey }) => {
      if (!apiKey) {
        sendResponse({ error: 'No API key set. Add Groq key in popup.', flagged: [] });
        return;
      }
      const flagged = await analyzeWithGroq(msg.words, apiKey);
      sendResponse({ flagged });
    });
    return true;
  }

  if (msg.action === 'clearCache') {
    analysisCache.clear();
    sendResponse({ done: true });
  }
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.set({ enabled: true, blurPx: 6 });
});