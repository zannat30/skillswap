'use client';

import React, { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  Sparkles,
  Send,
  Map,
  Star,
  ArrowUpRight,
  Trash2,
  Cpu,
  Loader2,
  BookOpen
} from 'lucide-react';
import { apiRequest } from '@/lib/apiClient';
import { useAuth } from '@/context/AuthContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { MarkdownRenderer } from '@/components/MarkdownRenderer';

interface SuggestedMentorItem {
  userId: string;
  displayName: string;
  rating: number;
  totalSessions: number;
  matchingSkill: string;
  isDirectMatch?: boolean;
}

interface RoadmapWeek {
  week: number;
  title: string;
  tasks: string[];
}

interface BotChatItem {
  id: string;
  sender: 'bot' | 'user';
  text?: string;
  questionTopic?: string;
  steps?: string[];
  roadmapWeeks?: RoadmapWeek[];
  suggestedMentors?: SuggestedMentorItem[];
  source?: 'gemini' | 'fallback';
  model?: string;
}

interface AiStatusInfo {
  configured: boolean;
  model: string;
  provider: string;
  status: string;
}

const WELCOME_MESSAGE: BotChatItem = {
  id: 'welcome-msg',
  sender: 'bot',
  text: "Hello! I'm **SkillBot**, your 24/7 AI Technical Mentor powered by **Google Gemini**.\n\nAsk me coding or architectural questions (I remember our conversation!), generate a tailored **4-Week Learning Roadmap**, or let me match you with top **SkillSwap peer mentors**."
};

const QUICK_PROMPTS = [
  {
    label: 'Fix React useEffect loop',
    type: 'ask' as const,
    value: 'Why does React useEffect cause an infinite loop and how do I fix it with clean code?'
  },
  {
    label: '4-Week Next.js & TypeScript Roadmap',
    type: 'roadmap' as const,
    value: 'Next.js App Router & TypeScript'
  },
  {
    label: '4-Week Python & AI Roadmap',
    type: 'roadmap' as const,
    value: 'Python & Machine Learning Fundamentals'
  },
  {
    label: 'How SkillSwap Escrow works',
    type: 'ask' as const,
    value: 'Explain how SkillSwap 50 CR Escrow, 45/5 split, and dispute refunds work.'
  }
];

function formatModelBadge(modelName?: string): string {
  if (!modelName || modelName === 'local-fallback') return 'Smart Fallback';
  return modelName
    .replace(/^models\//i, '')
    .split('-')
    .map((part) => (part.length > 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(' ');
}

export default function AISkillBotPage() {
  const router = useRouter();
  const { user, setSearchQuery } = useAuth();
  const [input, setInput] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadingMode, setLoadingMode] = useState<'ask' | 'roadmap'>('ask');
  const [aiStatus, setAiStatus] = useState<AiStatusInfo | null>(null);
  const [messages, setMessages] = useState<BotChatItem[]>([WELCOME_MESSAGE]);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const storageKey = `skillswap_ai_chat_${user?._id || 'guest'}`;

  // Load persisted session chat history
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setMessages(parsed);
        }
      }
    } catch (_) {}
  }, [storageKey]);

  // Save chat history in sessionStorage
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(messages.slice(-30)));
    } catch (_) {}
  }, [messages, storageKey]);

  // Fetch Gemini engine status
  useEffect(() => {
    let active = true;
    apiRequest('/ai/status')
      .then((res) => {
        if (active && res?.success) {
          setAiStatus({
            configured: Boolean(res.configured),
            model: res.model || 'gemini-3.5-flash-lite',
            provider: res.provider || 'google-gemini',
            status: res.status || 'READY'
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const buildConversationHistory = (currentMessages: BotChatItem[]) =>
    currentMessages
      .filter((m) => m.id !== 'welcome-msg' && m.text)
      .slice(-10)
      .map((m) => ({
        role: m.sender === 'user' ? 'user' : 'model',
        text: m.text || ''
      }));

  // Feature #42 & #44: Ask AI SkillBot (/api/ai/ask) with multi-turn memory
  const sendQuestion = async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (!trimmed || isLoading) return;

    const historyPayload = buildConversationHistory(messages);
    const userMsg: BotChatItem = {
      id: `user-${Date.now()}`,
      sender: 'user',
      text: trimmed
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoadingMode('ask');
    setIsLoading(true);

    try {
      const res = await apiRequest('/ai/ask', {
        method: 'POST',
        body: JSON.stringify({
          question: trimmed,
          history: historyPayload
        })
      });

      const botMsg: BotChatItem = {
        id: `bot-${Date.now()}`,
        sender: 'bot',
        questionTopic: trimmed,
        text: res?.answer,
        steps: Array.isArray(res?.steps) ? res.steps : [],
        suggestedMentors: res?.suggestedMentors,
        source: res?.source,
        model: res?.model
      };
      setMessages((prev) => [...prev, botMsg]);
    } catch (err: any) {
      if (err?.code === 'FORBIDDEN_DOMAIN') {
        setMessages((prev) => [
          ...prev,
          {
            id: `bot-err-${Date.now()}`,
            sender: 'bot',
            text: `⚠️ **403 FORBIDDEN_DOMAIN:** ${err.message}`
          }
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `bot-err-${Date.now()}`,
            sender: 'bot',
            text: `⚠️ ${err?.message || 'Unable to reach SkillBot right now. Please try again shortly.'}`
          }
        ]);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendQuestion(input);
  };

  // Feature #43: Generate Multi-Week Learning Roadmap (/api/ai/roadmap)
  const handleGenerateRoadmap = async (customTopic?: string) => {
    const topic = (customTopic || input || 'React.js & Next.js Architecture').trim();
    if (isLoading) return;

    const userMsg: BotChatItem = {
      id: `user-${Date.now()}`,
      sender: 'user',
      text: `Generate a 4-week learning roadmap for: ${topic}`
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoadingMode('roadmap');
    setIsLoading(true);

    try {
      const res = await apiRequest('/ai/roadmap', {
        method: 'POST',
        body: JSON.stringify({ topic })
      });

      const botMsg: BotChatItem = {
        id: `bot-roadmap-${Date.now()}`,
        sender: 'bot',
        questionTopic: topic,
        text: res?.roadmapMarkdown,
        roadmapWeeks: res?.weeks,
        suggestedMentors: res?.suggestedMentors,
        source: res?.source,
        model: res?.model
      };
      setMessages((prev) => [...prev, botMsg]);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `bot-err-${Date.now()}`,
          sender: 'bot',
          text:
            err?.code === 'FORBIDDEN_DOMAIN'
              ? `⚠️ **403 FORBIDDEN_DOMAIN:** ${err.message}`
              : `⚠️ ${err?.message || 'Unable to generate roadmap.'}`
        }
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleClearChat = () => {
    setMessages([WELCOME_MESSAGE]);
    if (typeof window !== 'undefined') {
      sessionStorage.removeItem(storageKey);
    }
  };

  const handleBookSuggestedMentor = (mentorName: string) => {
    setSearchQuery(mentorName);
    router.push('/marketplace');
  };

  const activeBadgeLabel = aiStatus
    ? aiStatus.configured
      ? formatModelBadge(aiStatus.model)
      : 'Fallback Mode'
    : 'Gemini AI';

  return (
    <Card className="chat-container">
      <div
        className="card-header flex-between"
        style={{
          borderBottom: '1px solid var(--shadcn-border)',
          flexWrap: 'wrap',
          gap: '10px',
          background: '#09090b'
        }}
      >
        <div className="flex items-center gap-3">
          <div className="msg-avatar bot-avatar">
            <Sparkles size={20} />
          </div>
          <div>
            <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
              <h3 className="font-bold glowing-text">SkillBot AI</h3>
              <Badge variant={aiStatus?.configured === false ? 'amber' : 'cyan'}>
                <Cpu size={11} /> {activeBadgeLabel}
              </Badge>
              {aiStatus?.configured && (
                <Badge variant="emerald" style={{ fontSize: '0.68rem' }}>
                  ● Live
                </Badge>
              )}
            </div>
            <p className="text-xs text-secondary">
              Multi-turn Technical Q&amp;A, 4-Week Study Roadmaps &amp; Marketplace Mentor Matchmaking
            </p>
          </div>
        </div>

        <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isLoading}
            onClick={() => handleGenerateRoadmap(input || 'React.js State Management')}
            title="Generate a structured 4-week learning roadmap via POST /api/ai/roadmap"
          >
            <Map size={14} className="text-emerald" /> Generate 4-Week Roadmap
          </Button>
          {messages.length > 1 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isLoading}
              onClick={handleClearChat}
              title="Reset conversation memory"
            >
              <Trash2 size={14} /> Clear
            </Button>
          )}
        </div>
      </div>

      <div className="chat-messages custom-scrollbar" id="chat-messages">
        {messages.map((msg) =>
          msg.sender === 'bot' ? (
            <div key={msg.id} className="message msg-bot">
              <div className="msg-avatar bot-avatar">
                <Sparkles style={{ width: '20px', height: '20px' }} />
              </div>
              <div
                className="msg-bubble"
                style={{
                  maxWidth: '86%',
                  background: '#121216',
                  borderColor: 'var(--shadcn-border)'
                }}
              >
                {msg.text && (
                  <div
                    style={{
                      marginBottom:
                        (msg.steps && msg.steps.length > 0) ||
                        (msg.roadmapWeeks && msg.roadmapWeeks.length > 0) ||
                        (msg.suggestedMentors && msg.suggestedMentors.length > 0)
                          ? '14px'
                          : 0
                    }}
                  >
                    <MarkdownRenderer content={msg.text} />
                  </div>
                )}

                {msg.steps && msg.steps.length > 0 && (
                  <ol
                    style={{
                      marginLeft: '20px',
                      color: 'var(--accent-cyan)',
                      marginBottom:
                        msg.suggestedMentors && msg.suggestedMentors.length > 0 ? '14px' : 0
                    }}
                  >
                    {msg.steps.map((step, i) => (
                      <li key={i} style={{ marginBottom: '4px' }}>
                        {step}
                      </li>
                    ))}
                  </ol>
                )}

                {msg.roadmapWeeks && msg.roadmapWeeks.length > 0 && (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                      gap: '10px',
                      marginBottom: '14px'
                    }}
                  >
                    {msg.roadmapWeeks.map((wk) => (
                      <Card
                        key={wk.week}
                        style={{
                          background: '#09090b',
                          padding: '12px'
                        }}
                      >
                        <Badge variant="emerald" style={{ marginBottom: '8px', whiteSpace: 'normal', textAlign: 'left' }}>
                          Week {wk.week}: {wk.title}
                        </Badge>
                        <ul
                          style={{
                            marginLeft: '16px',
                            fontSize: '0.8rem',
                            color: 'var(--shadcn-muted-fg)',
                            lineHeight: 1.55,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '4px'
                          }}
                        >
                          {wk.tasks.map((t, idx) => (
                            <li key={idx}>{t}</li>
                          ))}
                        </ul>
                      </Card>
                    ))}
                  </div>
                )}

                {msg.suggestedMentors && msg.suggestedMentors.length > 0 && (
                  <div
                    style={{
                      borderTop: '1px solid var(--shadcn-border)',
                      paddingTop: '12px',
                      marginTop: '10px'
                    }}
                  >
                    <p className="text-xs text-secondary uppercase font-bold mb-2">
                      Recommended SkillSwap Mentors (50 CR / 60-Min Session):
                    </p>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))',
                        gap: '10px'
                      }}
                    >
                      {msg.suggestedMentors.map((m) => (
                        <Card
                          key={m.userId}
                          style={{
                            background: '#09090b',
                            padding: '12px',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            gap: '8px'
                          }}
                        >
                          <div>
                            <div className="flex-between">
                              <span className="font-bold text-sm">{m.displayName}</span>
                              <Badge variant="amber">
                                <Star size={10} fill="currentColor" /> {m.rating}
                              </Badge>
                            </div>
                            <p
                              className="text-xs"
                              style={{ color: 'var(--accent-emerald-light)', marginTop: '4px' }}
                            >
                              {m.matchingSkill}
                            </p>
                          </div>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleBookSuggestedMentor(m.displayName)}
                            className="w-full"
                          >
                            <span>View &amp; Book</span>
                            <ArrowUpRight size={12} />
                          </Button>
                        </Card>
                      ))}
                    </div>
                  </div>
                )}

                {msg.model && (
                  <div
                    style={{
                      marginTop: '10px',
                      paddingTop: '6px',
                      borderTop: '1px dashed rgba(255,255,255,0.06)',
                      display: 'flex',
                      justifyContent: 'flex-end',
                      fontSize: '0.68rem',
                      color: 'var(--shadcn-muted-fg)'
                    }}
                  >
                    {msg.source === 'gemini'
                      ? `Generated live by ${formatModelBadge(msg.model)}`
                      : 'Local Fallback Engine'}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div key={msg.id} className="message msg-user">
              <div className="msg-avatar user-avatar">{user?.initials || 'U'}</div>
              <div className="msg-bubble">{msg.text}</div>
            </div>
          )
        )}

        {messages.length === 1 && !isLoading && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '8px',
              padding: '4px 0 8px 46px'
            }}
          >
            {QUICK_PROMPTS.map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() =>
                  chip.type === 'roadmap'
                    ? handleGenerateRoadmap(chip.value)
                    : sendQuestion(chip.value)
                }
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '7px 12px',
                  borderRadius: '999px',
                  border: '1px solid var(--shadcn-border)',
                  background: '#121216',
                  color: '#d4d4d8',
                  fontSize: '0.78rem',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease'
                }}
              >
                {chip.type === 'roadmap' ? (
                  <Map size={12} style={{ color: '#10b981' }} />
                ) : (
                  <BookOpen size={12} style={{ color: '#22d3ee' }} />
                )}
                <span>{chip.label}</span>
              </button>
            ))}
          </div>
        )}

        {isLoading && (
          <div className="message msg-bot">
            <div className="msg-avatar bot-avatar">
              <Sparkles style={{ width: '20px', height: '20px' }} />
            </div>
            <div
              className="msg-bubble"
              style={{
                background: '#121216',
                borderColor: 'var(--shadcn-border)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '10px',
                color: 'var(--shadcn-muted-fg)',
                fontSize: '0.86rem'
              }}
            >
              <Loader2 size={16} className="animate-spin" style={{ color: '#10b981' }} />
              <span>
                {loadingMode === 'roadmap'
                  ? 'Crafting your personalized 4-week roadmap with Gemini...'
                  : 'SkillBot is thinking...'}
              </span>
            </div>
          </div>
        )}

        <div ref={chatEndRef} />
      </div>

      <div
        className="chat-input-area"
        style={{ background: '#09090b', borderTop: '1px solid var(--shadcn-border)' }}
      >
        <form
          id="chat-form"
          onSubmit={handleSubmit}
          style={{ display: 'flex', gap: '10px', alignItems: 'center' }}
        >
          <Input
            type="text"
            id="chat-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask a technical question, follow up on previous replies, or type a skill & click Roadmap..."
            autoComplete="off"
            disabled={isLoading}
            required
          />
          <Button type="submit" variant="default" disabled={isLoading || !input.trim()}>
            {isLoading ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
            <span>{isLoading ? 'Sending' : 'Send'}</span>
          </Button>
        </form>
      </div>
    </Card>
  );
}
