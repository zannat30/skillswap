const UserProfile = require('../models/UserProfile');
const { isMongoConnected } = require('../config/db');
const { getStore } = require('../config/memoryStore');
const {
  generateWithGemini,
  isGeminiConfigured,
  getActiveModelLabel,
  SYSTEM_INSTRUCTION
} = require('../config/gemini');

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'how', 'what', 'why', 'when', 'where', 'can', 'you',
  'help', 'need', 'want', 'learn', 'about', 'from', 'that', 'this', 'into', 'your',
  'please', 'give', 'make', 'build', 'create', 'show', 'explain', 'guide', 'roadmap',
  'week', 'weeks', 'skill', 'mentor', 'session', 'best', 'good', 'some'
]);

const tokenize = (text = '') =>
  String(text)
    .toLowerCase()
    .split(/[^a-z0-9+#]+/i)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

const formatLevel = (level = 'EXPERT') =>
  level ? level.charAt(0).toUpperCase() + level.slice(1).toLowerCase() : 'Expert';

const matchInternalMentors = async (queryText = '', excludeUserId = null) => {
  const q = String(queryText).toLowerCase().trim();
  const queryTokens = tokenize(q);
  const excludedIds = new Set(['664f1a2b3c4d5e6f7a8b9c07', '664f1a2b3c4d5e6f7a8b9c00']);
  if (excludeUserId) {
    excludedIds.add(String(excludeUserId));
  }

  let profiles = [];
  if (isMongoConnected()) {
    const allProfiles = await UserProfile.find({ 'skillsHave.0': { $exists: true } })
      .sort({ rating: -1, totalSessions: -1 })
      .limit(40)
      .lean();
    profiles = allProfiles.filter((p) => !excludedIds.has(String(p.userId)));
  } else {
    profiles = getStore().userProfiles.filter(
      (p) => !excludedIds.has(String(p.userId)) && p.skillsHave?.length > 0
    );
  }

  const scored = profiles.map((p) => {
    let bestScore = 0;
    let bestSkill = p.skillsHave[0];

    for (const s of p.skillsHave || []) {
      const skillLower = String(s.skill || '').toLowerCase();
      const domainLower = String(s.domain || '').toLowerCase();
      const skillTokens = tokenize(`${skillLower} ${domainLower}`);
      let score = 0;

      if (q && (q.includes(skillLower) || skillLower.includes(q))) {
        score += 10;
      }
      if (q && domainLower && q.includes(domainLower)) {
        score += 4;
      }
      for (const qt of queryTokens) {
        if (skillTokens.some((st) => st === qt || st.includes(qt) || qt.includes(st))) {
          score += 5;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestSkill = s;
      }
    }

    return {
      profile: p,
      bestSkill,
      score: bestScore
    };
  });

  const matched = scored
    .filter((item) => item.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if ((b.profile.rating || 0) !== (a.profile.rating || 0)) {
        return (b.profile.rating || 0) - (a.profile.rating || 0);
      }
      return (b.profile.totalSessions || 0) - (a.profile.totalSessions || 0);
    });

  const finalList = (matched.length > 0 ? matched : scored).slice(0, 3);

  return finalList.map(({ profile: p, bestSkill, score }) => ({
    userId: String(p.userId),
    displayName: p.displayName,
    rating: p.rating ?? 5.0,
    totalSessions: p.totalSessions ?? 0,
    matchingSkill: bestSkill
      ? `${bestSkill.skill} (${formatLevel(bestSkill.level)})`
      : 'Mentorship (Expert)',
    isDirectMatch: score > 0
  }));
};

const getUserLearningContext = async (userId) => {
  if (!userId) return '';
  try {
    let profile = null;
    if (isMongoConnected()) {
      profile = await UserProfile.findOne({ userId }).lean();
    } else {
      profile = getStore().userProfiles.find((p) => String(p.userId) === String(userId));
    }
    if (!profile) return '';

    const have = (profile.skillsHave || []).map((s) => `${s.skill} (${s.level})`).join(', ');
    const want = (profile.skillsWant || []).map((s) => `${s.skill} (${s.level})`).join(', ');
    const lines = [];
    if (profile.displayName) lines.push(`Current user: ${profile.displayName}`);
    if (have) lines.push(`User teaches: ${have}`);
    if (want) lines.push(`User wants to learn: ${want}`);
    return lines.join('\n');
  } catch (_) {
    return '';
  }
};

const buildDynamicSystemInstruction = (userContext = '', suggestedMentors = []) => {
  const parts = [SYSTEM_INSTRUCTION];

  if (userContext) {
    parts.push(`\nLogged-in Learner Context:\n${userContext}`);
  }

  if (suggestedMentors && suggestedMentors.length > 0) {
    const mentorSummary = suggestedMentors
      .map(
        (m) =>
          `- ${m.displayName}: ${m.matchingSkill} (Rating: ${m.rating}/5, ${m.totalSessions} completed sessions)`
      )
      .join('\n');
    parts.push(
      `\nRelevant SkillSwap Marketplace Mentors currently available (50 CR / 60-min session):\n${mentorSummary}\nMention one by name when helpful, and keep your main response focused on directly answering the user's question.`
    );
  }

  return parts.join('\n');
};

const buildSmartFallbackAnswer = (question = '', suggestedMentors = []) => {
  const q = String(question).trim();
  const lower = q.toLowerCase();
  const mentorLabel = suggestedMentors?.[0]?.displayName
    ? `**${suggestedMentors[0].displayName}**`
    : 'a verified peer mentor';

  if (lower.includes('useeffect') || lower.includes('react')) {
    return {
      answer: `In React 18+, \`React.StrictMode\` intentionally double-invokes effects in development to help detect side-effect cleanup bugs.\n\n### 4-Week React Mastery Roadmap\n1. **Week 1:** JSX, Props, Component Lifecycle & StrictMode Cleanup.\n2. **Week 2:** Custom Hooks (\`useEffect\`, \`useMemo\`, \`useCallback\`) & State Architecture.\n3. **Week 3:** Next.js App Router, Server Components & Data Fetching.\n4. **Week 4:** Book a 50 CR 1-on-1 session with ${mentorLabel} on our Marketplace for live code review!`,
      steps: [
        'Understand the core fundamentals & React 18 StrictMode lifecycle.',
        'Build a small practical project with proper useEffect cleanup functions.',
        'Book a session with a mentor on our marketplace to review your code!'
      ]
    };
  }

  return {
    answer: `Based on your question about **${q}**, here is a suggested learning path:\n\n1. Understand the core fundamentals.\n2. Build a small practical project.\n3. Book a session with ${mentorLabel} on our marketplace to review your code!`,
    steps: [
      'Understand the core fundamentals.',
      'Build a small practical project.',
      'Book a session with a mentor on our marketplace to review your code!'
    ]
  };
};

const buildFallbackRoadmapWeeks = (targetSkill) => [
  {
    week: 1,
    title: `Core Fundamentals of ${targetSkill}`,
    tasks: [
      `Learn core syntax, terminology, and mental models of ${targetSkill}`,
      'Set up local development workflow and build a minimal starter exercise',
      'Review common beginner pitfalls and best practices'
    ]
  },
  {
    week: 2,
    title: 'Intermediate Patterns & Architecture',
    tasks: [
      `Apply modular patterns and reusable components in ${targetSkill}`,
      'Practice debugging, error handling, and clean folder structure',
      'Complete 2 focused mini-challenges'
    ]
  },
  {
    week: 3,
    title: 'Capstone Project Implementation',
    tasks: [
      `Design and build an end-to-end practical project using ${targetSkill}`,
      'Write automated checks/tests and document key decisions',
      'Refactor bottlenecks and polish UX/performance'
    ]
  },
  {
    week: 4,
    title: '1-on-1 Mentor Code Review on SkillSwap',
    tasks: [
      'Book a 50 CR (60-min) SkillSwap session for live code/architecture review',
      'Address mentor feedback and prepare portfolio/deployment',
      'Share your knowledge by mentoring beginners to earn +45 CR per session'
    ]
  }
];

const parseJsonSafely = (rawText = '') => {
  const cleaned = String(rawText)
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
};

// GET /api/ai/status
const getAiStatus = async (req, res) => {
  const configured = isGeminiConfigured();
  const model = getActiveModelLabel();
  return res.status(200).json({
    success: true,
    configured,
    model,
    provider: configured ? 'google-gemini' : 'fallback',
    status: configured ? 'READY' : 'FALLBACK_ONLY'
  });
};

// Feature #42 & #44: POST /api/ai/ask
const askSkillBot = async (req, res, next) => {
  try {
    const { question, prompt, history } = req.body || {};
    const queryText = (question || prompt || '').trim();

    if (!queryText) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'A technical question or prompt is required.'
        }
      });
    }

    const [suggestedMentors, userContext] = await Promise.all([
      matchInternalMentors(queryText, req.user?.userId),
      getUserLearningContext(req.user?.userId)
    ]);

    if (isGeminiConfigured()) {
      try {
        const dynamicInstruction = buildDynamicSystemInstruction(userContext, suggestedMentors);
        const { text: responseText, model } = await generateWithGemini({
          prompt: queryText,
          history: Array.isArray(history) ? history : [],
          systemInstruction: dynamicInstruction,
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 1400
          }
        });

        return res.status(200).json({
          success: true,
          answer: responseText,
          steps: [],
          suggestedMentors,
          source: 'gemini',
          model
        });
      } catch (aiErr) {
        console.error('[AI SkillBot] Gemini ask failed, falling back:', aiErr.message);
      }
    }

    const fallback = buildSmartFallbackAnswer(queryText, suggestedMentors);

    return res.status(200).json({
      success: true,
      answer: fallback.answer,
      steps: fallback.steps,
      suggestedMentors,
      source: 'fallback',
      model: 'local-fallback'
    });
  } catch (err) {
    next(err);
  }
};

// Feature #43: POST /api/ai/roadmap
const generateRoadmap = async (req, res, next) => {
  try {
    const { topic, skill, level } = req.body || {};
    const targetSkill = (topic || skill || 'Full-Stack Engineering').trim();
    const targetLevel = (level || 'Beginner to Job-Ready').trim();

    const [suggestedMentors, userContext] = await Promise.all([
      matchInternalMentors(targetSkill, req.user?.userId),
      getUserLearningContext(req.user?.userId)
    ]);

    if (isGeminiConfigured()) {
      try {
        const mentorNote = suggestedMentors?.[0]
          ? `Mention SkillSwap mentor ${suggestedMentors[0].displayName} (${suggestedMentors[0].matchingSkill}) in Week 4 for a 50 CR 1-on-1 code/architecture review.`
          : 'Include booking a 50 CR 1-on-1 mentorship session on SkillSwap in Week 4.';

        const structuredPrompt = `Create a practical, deeply tailored 4-week learning roadmap for mastering "${targetSkill}" (target level: ${targetLevel}).
${mentorNote}

Return ONLY valid JSON matching this exact schema (no extra commentary outside JSON):
{
  "summary": "2-3 sentence inspiring overview of what the learner will achieve in 4 weeks",
  "weeks": [
    {
      "week": 1,
      "title": "Concise week theme title",
      "tasks": ["Concrete actionable task 1", "Concrete actionable task 2", "Concrete actionable task 3"]
    },
    {
      "week": 2,
      "title": "Concise week theme title",
      "tasks": ["Concrete actionable task 1", "Concrete actionable task 2", "Concrete actionable task 3"]
    },
    {
      "week": 3,
      "title": "Concise week theme title",
      "tasks": ["Concrete actionable task 1", "Concrete actionable task 2", "Concrete actionable task 3"]
    },
    {
      "week": 4,
      "title": "Concise week theme title",
      "tasks": ["Concrete actionable task 1", "Concrete actionable task 2", "Concrete actionable task 3"]
    }
  ]
}`;

        const dynamicInstruction = buildDynamicSystemInstruction(userContext, suggestedMentors);
        const { text: rawJson, model } = await generateWithGemini({
          prompt: structuredPrompt,
          systemInstruction: dynamicInstruction,
          generationConfig: {
            temperature: 0.6,
            maxOutputTokens: 1600,
            responseMimeType: 'application/json'
          }
        });

        const parsed = parseJsonSafely(rawJson);
        const normalizedWeeks =
          Array.isArray(parsed?.weeks) && parsed.weeks.length > 0
            ? parsed.weeks.slice(0, 4).map((w, idx) => ({
                week: Number(w.week) || idx + 1,
                title: String(w.title || `Week ${idx + 1} Milestone`).trim(),
                tasks: Array.isArray(w.tasks) && w.tasks.length > 0
                  ? w.tasks.map((t) => String(t).trim()).filter(Boolean).slice(0, 5)
                  : [`Complete Week ${idx + 1} exercises for ${targetSkill}`]
              }))
            : buildFallbackRoadmapWeeks(targetSkill);

        const summary =
          typeof parsed?.summary === 'string' && parsed.summary.trim()
            ? parsed.summary.trim()
            : `Here is your personalized 4-week mastery roadmap for **${targetSkill}**.`;

        const roadmapMarkdown = `### 4-Week ${targetSkill} Learning Roadmap\n\n${summary}`;

        return res.status(200).json({
          success: true,
          topic: targetSkill,
          roadmapMarkdown,
          weeks: normalizedWeeks,
          suggestedMentors,
          source: 'gemini',
          model
        });
      } catch (aiErr) {
        console.error('[AI SkillBot] Gemini roadmap failed, falling back:', aiErr.message);
      }
    }

    const fallbackWeeks = buildFallbackRoadmapWeeks(targetSkill);
    return res.status(200).json({
      success: true,
      topic: targetSkill,
      roadmapMarkdown: `### 4-Week ${targetSkill} Mastery Roadmap\n\nFollow these four structured weekly milestones to go from fundamentals to live mentor-reviewed mastery.`,
      weeks: fallbackWeeks,
      suggestedMentors,
      source: 'fallback',
      model: 'local-fallback'
    });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  getAiStatus,
  askSkillBot,
  generateRoadmap
};
