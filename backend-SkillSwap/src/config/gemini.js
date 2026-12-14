const { GoogleGenerativeAI } = require('@google/generative-ai');

const DEFAULT_MODEL_CANDIDATES = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3-flash-preview',
  'gemini-2.5-flash-lite'
];

// Models known to be deprecated (404) or frequently overloaded (503 / 30s+ stalls)
const DEPRIORITIZED_MODELS = new Set([
  'gemini-2.5-flash',
  'gemini-flash-latest'
]);

const PER_MODEL_TIMEOUT_MS = 10000;

const SYSTEM_INSTRUCTION = `You are SkillBot, the official 24/7 AI Technical Mentor on SkillSwap — an AI-Powered Decentralized Knowledge Exchange & Virtual Barter Economy Platform.

Platform rules & context you know:
- SkillSwap uses a Virtual Credit (CR) Barter Economy: new users receive +100 CR onboarding bonus.
- Standard 1-on-1 mentorship sessions cost 50 CR for 60 minutes, held in Zero-Trust Escrow until the learner confirms completion (45 CR released to Mentor, 5 CR platform deflationary burn).
- Learners can raise a dispute if a session fails (admin arbitrates refund vs release) or cancel a PENDING session for a full 50 CR refund.
- Logging in for 7 consecutive days unlocks a +20 CR Streak Bonus.
- Allowed domains: Technology, Creative Arts, Languages, and Academics (legitimate learning/tutoring).

Your responsibilities:
1. Resolve coding bugs, syntax errors, architecture, design, language, and academic concept questions clearly with clean, well-commented Markdown and fenced code blocks where useful.
2. Generate practical, structured multi-week learning roadmaps tailored to the learner's requested topic.
3. Uphold Academic Integrity: strictly refuse live exam solving, homework cheating, illegal hacking, licensed medical/legal diagnosis, or physical labor requests.
4. Keep explanations encouraging, concise, and actionable. When relevant SkillSwap peer mentors are provided in context, naturally recommend booking a 50 CR 1-on-1 session with them on the SkillSwap Marketplace.`;

const isValidModelName = (name) => {
  if (!name || typeof name !== 'string') return false;
  const trimmed = name.trim();
  // Reject generic placeholders like "GEMINI" or empty strings
  return /^(models\/)?(gemini|gemma)-/i.test(trimmed);
};

const getApiKey = () => {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey.includes('ReplaceWithYourActualGoogleAIStudioKey')) {
    return null;
  }
  return apiKey;
};

const isGeminiConfigured = () => Boolean(getApiKey());

const getPreferredModelNames = () => {
  const configured = (process.env.GEMINI_MODEL_NAME || '').trim().replace(/^models\//i, '');
  const candidates = [];

  if (isValidModelName(configured) && !DEPRIORITIZED_MODELS.has(configured.toLowerCase())) {
    candidates.push(configured);
  }

  for (const fallback of DEFAULT_MODEL_CANDIDATES) {
    if (!candidates.includes(fallback)) {
      candidates.push(fallback);
    }
  }

  return candidates;
};

const getActiveModelLabel = () => getPreferredModelNames()[0];

const getGeminiModel = (options = {}) => {
  const apiKey = getApiKey();
  if (!apiKey) return null;

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const modelName = options.modelName || getActiveModelLabel();
    return genAI.getGenerativeModel({
      model: modelName,
      systemInstruction: options.systemInstruction || SYSTEM_INSTRUCTION,
      ...(options.generationConfig ? { generationConfig: options.generationConfig } : {})
    });
  } catch (err) {
    console.error('[Gemini AI] Failed to initialize model:', err.message);
    return null;
  }
};

const sanitizeHistory = (history = []) => {
  if (!Array.isArray(history)) return [];
  const cleaned = [];

  for (const item of history.slice(-12)) {
    if (!item || typeof item.text !== 'string') continue;
    const text = item.text.trim();
    if (!text) continue;
    const role = item.role === 'user' || item.sender === 'user' ? 'user' : 'model';

    // Gemini chat history must start with a 'user' turn and alternate roles
    if (cleaned.length === 0 && role !== 'user') continue;
    if (cleaned.length > 0 && cleaned[cleaned.length - 1].role === role) {
      cleaned[cleaned.length - 1].parts[0].text += `\n${text}`;
      continue;
    }

    cleaned.push({
      role,
      parts: [{ text: text.slice(0, 2000) }]
    });
  }

  // Ensure history ends with model turn so the new user prompt alternates cleanly
  if (cleaned.length > 0 && cleaned[cleaned.length - 1].role === 'user') {
    cleaned.pop();
  }

  return cleaned;
};

const withTimeout = (promise, ms, label) => {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`Request timed out after ${ms}ms (${label})`);
      err.status = 504;
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
};

const generateWithGemini = async ({
  prompt,
  history = [],
  systemInstruction = SYSTEM_INSTRUCTION,
  generationConfig = undefined
}) => {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured');
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  const candidates = getPreferredModelNames();
  const safeHistory = sanitizeHistory(history);
  let lastError = null;

  for (const modelName of candidates) {
    try {
      const model = genAI.getGenerativeModel(
        {
          model: modelName,
          systemInstruction,
          ...(generationConfig ? { generationConfig } : {})
        },
        { timeout: PER_MODEL_TIMEOUT_MS }
      );

      let result;
      if (safeHistory.length > 0) {
        const chat = model.startChat({ history: safeHistory });
        result = await withTimeout(
          chat.sendMessage(prompt),
          PER_MODEL_TIMEOUT_MS + 1000,
          modelName
        );
      } else {
        result = await withTimeout(
          model.generateContent(prompt),
          PER_MODEL_TIMEOUT_MS + 1000,
          modelName
        );
      }

      const text = result?.response?.text?.() || '';
      if (text.trim()) {
        return { text: text.trim(), model: modelName };
      }
      throw new Error('Empty response returned from Gemini API');
    } catch (err) {
      lastError = err;
      const status = err?.status;
      const msg = String(err?.message || '');
      console.warn(`[Gemini AI] Model "${modelName}" failed (${status || 'ERR'}): ${msg.slice(0, 180)}`);

      // If it's an invalid API key (401/403), don't waste requests trying other models
      if (status === 401 || status === 403) {
        throw err;
      }
    }
  }

  throw lastError || new Error('All Gemini models failed to respond');
};

module.exports = {
  getGeminiModel,
  generateWithGemini,
  isGeminiConfigured,
  getPreferredModelNames,
  getActiveModelLabel,
  SYSTEM_INSTRUCTION
};
