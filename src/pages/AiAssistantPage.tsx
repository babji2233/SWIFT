import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Bot,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useSwift } from '../context/SwiftContext';
import { AiChatMessage } from '../types/swift';

interface AiStatus {
  gemini: boolean;
  openrouter: boolean;
  localRuleEngine: boolean;
}

export const AiAssistantPage: React.FC = () => {
  const {
    activeZones,
    telemetry,
    irrigationSessions,
    simulationMode,
    activeAlerts,
  } = useSwift();

  const [inputPrompt, setInputPrompt] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [aiStatus, setAiStatus] = useState<AiStatus>({
    gemini: false,
    openrouter: false,
    localRuleEngine: true,
  });
  const [savedMessages, setSavedMessages] = useState<AiChatMessage[]>([]);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  // Fetch configured providers & persisted MongoDB chat history on mount
  useEffect(() => {
    fetch('/api/ai/status')
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (data) {
          setAiStatus({
            gemini: Boolean(data.gemini),
            openrouter: Boolean(data.openrouter),
            localRuleEngine: true,
          });
        }
      })
      .catch(() => {});

    fetch('/api/ai/history')
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (data && Array.isArray(data.messages)) {
          setSavedMessages(data.messages);
        }
      })
      .catch(() => {});
  }, []);

  const activePipelineCards = useMemo(() => {
    const cards: {
      key: string;
      title: string;
      subtitle: string;
      badgeClass: string;
      dotClass: string;
      subClass: string;
    }[] = [];

    if (aiStatus.gemini) {
      cards.push({
        key: 'gemini',
        title: 'Tier 1: Gemini API',
        subtitle: 'GEMINI_API_KEY (Server-side)',
        badgeClass: 'bg-emerald-50 border-emerald-200 text-emerald-900',
        dotClass: 'bg-emerald-500',
        subClass: 'text-emerald-700',
      });
    }

    if (aiStatus.openrouter) {
      cards.push({
        key: 'openrouter',
        title: 'Tier 2: OpenRouter Free',
        subtitle: 'nvidia/nemotron-3-ultra-550b-a55b:free -> google/gemma-4-31b-it:free',
        badgeClass: 'bg-blue-50 border-blue-200 text-blue-900',
        dotClass: 'bg-blue-500',
        subClass: 'text-blue-700',
      });
    }

    cards.push({
      key: 'local',
      title: `Tier ${cards.length + 1}: Local SWIFT Rule Engine`,
      subtitle: 'Offline Deterministic Safety Fallback',
      badgeClass: 'bg-slate-100 border-slate-300 text-slate-800',
      dotClass: 'bg-slate-600',
      subClass: 'text-slate-600',
    });

    return cards;
  }, [aiStatus]);

  const welcomeMessage: AiChatMessage = useMemo(() => {
    const activeTiersList = activePipelineCards
      .map((c, idx) => `${idx + 1}. **${c.title}** — ${c.subtitle}`)
      .join('\n');

    return {
      id: 'welcome-boot',
      role: 'assistant',
      content: `### 🌿 Welcome to the SWIFT AI Agronomic Assistant

I am your dedicated IoT irrigation systems specialist with live awareness of your ESP32 GPIO allocation, real-time sensor telemetry, active safety faults, and water reconciliation records.

**Active Failover Pipeline:**
${activeTiersList}

Ask any technical or agronomic question, or click one of the quick diagnosis chips below.`,
      providerUsed: activePipelineCards[0]?.title || 'Local SWIFT Rule Engine',
      timestamp: 'Ready',
      timestampMs: 0,
    };
  }, [activePipelineCards]);

  const displayedMessages = savedMessages.length > 0 ? savedMessages : [welcomeMessage];

  const quickPrompts = [
    'Why did Zone 1 trigger a Watchdog Lockout and how do I clear it?',
    "Analyze this week's 3-way water reconciliation variance",
    'Explain ESP32 pin isolation between ADC1 and Wi-Fi',
    'How does zone deletion preserve water audit integrity?',
    'What are the hydraulic timings to prevent water hammer?',
    'Recommend moisture setpoints for loam soil tomatoes',
  ];

  const handleClearChat = async () => {
    if (isClearing) return;
    setIsClearing(true);
    try {
      const res = await fetch('/api/ai/history', { method: 'DELETE' });
      if (res.ok) {
        setSavedMessages([]);
      }
    } catch {
      setSavedMessages([]);
    } finally {
      setIsClearing(false);
    }
  };

  const handleSendMessage = async (textToSend?: string) => {
    const promptText = (textToSend || inputPrompt).trim();
    if (!promptText || isLoading) return;

    const now = Date.now();
    const userMessage: AiChatMessage = {
      id: `msg-u-${now}`,
      role: 'user',
      content: promptText,
      timestamp: new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestampMs: now,
    };

    setSavedMessages(prev => [...prev, userMessage]);
    setInputPrompt('');
    setIsLoading(true);

    try {
      const telemetryContext = {
        simulationMode,
        activeZonesCount: activeZones.length,
        rainDetected: telemetry.rainDetected,
        tankPct: telemetry.tankCurrentPct,
        tankSensorFault: telemetry.tankSensorFault,
        pumpState: telemetry.mainPumpState,
        refillMotorState: telemetry.refillMotorState,
        systemFlowLpm: telemetry.systemFlowRateLpm,
        lowFlowLockout: telemetry.lowFlowLockout,
        activeFaults: activeAlerts.map(a => ({ title: a.title, severity: a.severity })),
        zones: activeZones.map(z => ({
          name: z.name,
          mode: z.mode,
          crop: z.cropType,
          valvePin: z.valvePin,
          valveState: z.valveState,
          moisture: z.currentAvgMoisture,
          isWatchdogLocked: z.isWatchdogLocked,
        })),
        totalAuditedVolume: irrigationSessions.reduce((a, s) => a + s.waterVolumeLiters, 0),
      };

      const res = await fetch('/api/gemini/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: promptText, telemetryContext }),
      });

      const data = await res.json();

      const assistantMessage: AiChatMessage = {
        id: `msg-a-${Date.now()}`,
        role: 'assistant',
        content: data.response || 'No response returned from the model.',
        providerUsed: data.providerUsed || data.tierUsed || 'Local SWIFT Rule Engine',
        tierUsed: data.tierUsed,
        fallbackReason: data.fallbackReason,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        timestampMs: Date.now(),
      };

      setSavedMessages(prev => [...prev, assistantMessage]);
    } catch (err: any) {
      const errorMessage: AiChatMessage = {
        id: `msg-err-${Date.now()}`,
        role: 'assistant',
        content: `### ⚠️ Offline Fallback Active\n\nCould not reach server endpoint directly (${err?.message || 'Network error'}).\n\n**Local Safety Heuristic:**\n- Ensure ESP32 12V supply is steady.\n- Safety faults can be reset from Notifications & Faults.`,
        providerUsed: 'Local SWIFT Rule Engine',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        timestampMs: Date.now(),
      };
      setSavedMessages(prev => [...prev, errorMessage]);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    scrollToBottom();
  }, [displayedMessages.length, isLoading]);

  return (
    <div className="p-6 space-y-6 max-w-5xl mx-auto">
      {/* Page Title & Clear Chat */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-800 tracking-tight flex items-center gap-2">
            <Bot className="w-5 h-5 text-emerald-600" />
            AI Agronomic &amp; Firmware Assistant
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Real-time telemetry analysis, hardware diagnostics, and agronomic irrigation intelligence
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-900 border border-emerald-200 text-xs font-semibold">
            <Sparkles className="w-3.5 h-3.5 text-emerald-600 animate-pulse" />
            <span>{activePipelineCards.length}-Tier Configured Failover</span>
          </div>

          <button
            type="button"
            onClick={handleClearChat}
            disabled={isClearing || savedMessages.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 disabled:opacity-50 disabled:cursor-not-allowed text-red-700 text-xs font-bold transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>[Clear Chat]</span>
          </button>
        </div>
      </div>

      {/* Configured Pipeline Cards */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
        <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-2">
          Active Configured AI Pipeline
        </div>
        <div className={`grid grid-cols-1 sm:grid-cols-${activePipelineCards.length} gap-2 text-xs`}>
          {activePipelineCards.map(card => (
            <div
              key={card.key}
              className={`p-2.5 rounded-lg border flex items-center gap-2 ${card.badgeClass}`}
            >
              <span className={`w-2 h-2 rounded-full shrink-0 ${card.dotClass}`} />
              <div className="min-w-0">
                <strong className="block truncate">{card.title}</strong>
                <span className={`text-[10.5px] block truncate ${card.subClass}`}>
                  {card.subtitle}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Quick Prompt Chips */}
      <div className="space-y-1.5">
        <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
          Suggested Technical Diagnostics:
        </span>
        <div className="flex flex-wrap gap-2">
          {quickPrompts.map(prompt => (
            <button
              key={prompt}
              onClick={() => handleSendMessage(prompt)}
              className="text-xs px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-emerald-500 hover:bg-emerald-50 text-slate-700 hover:text-emerald-900 transition-all text-left shadow-xs cursor-pointer"
            >
              {prompt}
            </button>
          ))}
        </div>
      </div>

      {/* Chat Messages Log */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden flex flex-col h-[520px]">
        <div className="flex-1 p-5 overflow-y-auto space-y-4">
          {displayedMessages.map((msg, idx) => (
            <div
              key={msg.id || idx}
              className={`flex flex-col ${
                msg.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`max-w-[85%] rounded-2xl p-4 text-xs leading-relaxed shadow-xs ${
                  msg.role === 'user'
                    ? 'bg-emerald-700 text-white rounded-tr-xs'
                    : 'bg-slate-50 border border-slate-200 text-slate-800 rounded-tl-xs'
                }`}
              >
                {msg.role === 'assistant' && (msg.providerUsed || msg.tierUsed) && (
                  <div className="flex items-center justify-between gap-4 pb-2 mb-2 border-b border-slate-200 text-[10.5px] text-slate-500 font-mono">
                    <span className="flex items-center gap-1 font-semibold text-emerald-700">
                      <Sparkles className="w-3 h-3 text-emerald-600" />
                      {msg.providerUsed || msg.tierUsed}
                    </span>
                    <span>{msg.timestamp}</span>
                  </div>
                )}

                <div className="prose prose-xs max-w-none space-y-2 whitespace-pre-wrap">
                  {msg.content}
                </div>

                {msg.role === 'assistant' && msg.fallbackReason && (
                  <div className="mt-2 pt-1.5 border-t border-slate-200/80 text-[10px] font-mono text-amber-700/90">
                    Fallback reason: {msg.fallbackReason}
                  </div>
                )}
              </div>
            </div>
          ))}

          {isLoading && (
            <div className="flex items-center gap-2 text-xs text-slate-500 italic bg-slate-50 p-3 rounded-xl border border-slate-200 w-fit">
              <Sparkles className="w-4 h-4 text-emerald-600 animate-spin" />
              <span>Querying configured agronomic reasoning pipeline...</span>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Input Bar */}
        <div className="p-3 border-t border-slate-200 bg-slate-50 flex items-center gap-2">
          <input
            type="text"
            placeholder="Ask about hydraulic sequencing, moisture thresholds, ADC pin noise, or water audit..."
            value={inputPrompt}
            onChange={e => setInputPrompt(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') handleSendMessage();
            }}
            disabled={isLoading}
            className="flex-1 bg-white border border-slate-300 rounded-lg px-4 py-2 text-xs text-slate-800 focus:outline-emerald-600 disabled:opacity-50"
          />
          <button
            onClick={() => handleSendMessage()}
            disabled={isLoading || !inputPrompt.trim()}
            className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 shadow-xs"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send</span>
          </button>
        </div>
      </div>
    </div>
  );
};
