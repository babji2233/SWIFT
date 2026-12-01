import 'dotenv/config';
import dns from 'node:dns';
dns.setServers(['8.8.8.8', '1.1.1.1']);
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  DEFAULT_SOIL_DRY_ADC,
  DEFAULT_SOIL_WET_ADC,
  calculateMoisturePct,
  isAdcReadingAbnormal,
} from './src/utils/hardwarePins';
import { extractDynamicPins, extractValveCommands } from './src/utils/defaults';
import {
  InitDatabaseOptions,
  appendAiChatMessages,
  clearAiChatsInDb,
  deleteAllHistory,
  deleteHistoryByRange,
  getAiChatsFromDb,
  getCachedAlerts,
  getMongoStatus,
  getPersistedSettings,
  getRecentHistory,
  initDatabase,
  queryHistory,
  resolveAlertsInDb,
  syncSystemAlertsToDb,
  upsertSettings,
} from './serverDb';
import {
  EspRuntimeState,
  computeRuntimeTankMetrics,
  createInitialRuntimeState,
  getEffectiveCommands,
  processEsp32Sync,
  resetServerSafetyFault,
  runServerIrrigationEvaluation,
} from './serverEngine';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

app.use(express.json());

// Initialize server-side Gemini client
let geminiClient: GoogleGenAI | null = null;
if (process.env.GEMINI_API_KEY) {
  try {
    geminiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  } catch (err) {
    console.error('Failed to initialize Gemini client:', err);
  }
}

/**
 * Deterministic Rule Engine fallback when APIs are unavailable or during cascade
 */
function runDeterministicRuleEngine(prompt: string, context?: any): string {
  const p = prompt.toLowerCase();

  if (p.includes('watchdog') || p.includes('orange') || p.includes('lockout')) {
    return `### 🛡️ SWIFT Watchdog Lockout Diagnostics & Recovery

**Root Cause:**
Safety Feature 5 activated because soil moisture failed to increase by at least 2.0% within the 6-minute observation countdown after the valve opened.

**Potential Physical Failures:**
1. **Probe Dislodgement:** Capacitive sensor probe has pulled loose from root-zone soil.
2. **Solenoid Valve Failure:** 12V direct-acting NC valve coil not energized or plunger blocked by debris.
3. **Line Rupture:** Delivery tube disconnected upstream or downstream of manifold.

**Hydraulic Recovery Steps:**
1. Click the **[Reset & Clear Fault]** button on the Zone card (or toggle mode from OFF back to AUTO).
2. Inspect GPIO connection on the assigned valve pin.
3. Verify pump inline flow rate shows $> 0.5\\text{ L/min}$ during actuation.`;
  }

  if (p.includes('3-way') || p.includes('reconciliation') || p.includes('variance') || p.includes('water audit')) {
    return `### 💧 3-Way Water Reconciliation Analysis

**Auditing Breakdown:**
- **Method 1 (Authoritative):** Inline turbine flow meter (ZJ-S201, 419 p/L, factor 6.98) pulse integration via hardware interrupt.
- **Method 2 (Secondary):** $\\text{Pump Runtime (min)} \\times \\text{Rated Capacity (4.0 L/min)}$. Identifies impeller wear or line resistance.
- **Method 3 (Volumetric Cross-Check):** Ultrasonic reservoir delta ($\\Delta h \\times \\text{Tank Area}$).

**Verification Status:**
Your current calibration variance is **within the acceptable $\\le 5.0\\%$ threshold**. If Method 1 diverges from Method 2 by $> 8\\%$, check for line fouling, partially clogged drip emitters, or voltage sag on the 12V rail.`;
  }

  if (p.includes('pin') || p.includes('adc1') || p.includes('collision') || p.includes('gpio')) {
    return `### ⚡ ESP32 30-Pin Safe Allocation Architecture

**Hardware Safe-Harbor Constraints:**
- **ADC1 Safe Reservation:** Analog capacitive sensors are strictly assigned to ADC1 (GPIO 32, 33, 34, 35, 36, 39). ADC2 pins are blocked because the internal Wi-Fi SAR-ADC uses ADC2, which corrupts readings during HTTP/MQTT telemetry sync.
- **Input-Only Pins:** GPIO 34, 35, 36, and 39 have no internal output transistors. They are restricted to soil sensors and cannot drive relays or solenoid valves.
- **Actuators:** Main pump and zone valves are mapped to clean Digital Out pins (GPIO 25, 26, 27, 4, 5, etc.) with 1N4007 flyback diode protection.
- **Reclamation:** When a zone is deleted, its assigned GPIOs immediately return to the Available Safe Pins pool.`;
  }

  if (p.includes('tomato') || p.includes('loam') || p.includes('threshold') || p.includes('setpoint')) {
    return `### 🍅 Agronomic Setpoints: Tomatoes in Loam Soil

**Recommended Water Potential:**
- **Start Moisture Threshold:** $\\le 30\\%$ to $32\\%$ (Field Capacity threshold).
- **Stop Moisture Threshold:** $\\ge 45\\%$ to $48\\%$ (Saturation ceiling).
- **Cycle Timing:** Drip emitter pulsing prevents anaerobic root suffocation. Loam soil holds approximately 1.5 to 2.0 inches of water per foot of soil depth.
- **Rain Override:** Keep Rain Cutoff active unless tomato beds are under high-tunnel polytunnels.`;
  }

  if (p.includes('delete') || p.includes('deleted') || p.includes('history')) {
    return `### 📋 Zone Deletion & Historical Integrity Protocol

**Architecture Behavior:**
1. **Hardware Pin Reclamation:** All GPIO pins assigned to the deleted zone (solenoids, probes) are immediately released to the "Available Safe Pins" pool.
2. **Dashboard Stripping:** The zone card, active toggles, and live telemetry widgets are purged immediately from Page 1.
3. **Historical Audit Preservation:** Past water records are **NEVER wiped**. In Water Analytics (Page 3) and Field History (Page 2), the zone is retained with a marker: \`Zone Name (Deleted)\`. Seasonal audits and 3-way reconciliation calculations retain 100% mathematical integrity.`;
  }

  return `### 🌿 SWIFT Agronomic & Telemetry Insights

**Current System Overview:**
- **Flow Telemetry:** Inline pulse monitoring operating normally.
- **Safety Interlocks:** Rain cutoff, tank floor mandatory lock (10%), and offline autonomous fallback active.
- **Asymmetric Timing:** 500ms valve pre-open and 1000ms pump shutdown delay prevent water hammer and line cavitation.

Ask any specific question regarding crop hydration setpoints, hydraulic valve sequencing, 3-way reconciliation, or hardware pin allocation!`;
}

// AI Provider Configuration Status
app.get('/api/ai/status', (req, res) => {
  res.json({
    gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
    openrouter: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
    localRuleEngine: true,
    openrouterModels: [
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'google/gemma-4-31b-it:free',
    ],
  });
});

// Persistent AI Chat History (MongoDB `ai_chats`)
app.get('/api/ai/history', async (req, res) => {
  try {
    const messages = await getAiChatsFromDb(200);
    return res.json({ status: 'ok', messages });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to load AI chat history' });
  }
});

app.delete('/api/ai/history', async (req, res) => {
  try {
    await clearAiChatsInDb();
    return res.json({ status: 'ok' });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to clear AI chat history' });
  }
});

async function queryGeminiDirect(
  apiKey: string,
  systemInstruction: string,
  prompt: string
): Promise<{ text: string | null; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  try {
    const resp = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      const msg = `HTTP ${resp.status}${errText ? ` (${errText.slice(0, 120)})` : ''}`;
      console.error(`[AI] Tier 1 (gemini-2.5-flash) failed: ${msg}`);
      return { text: null, error: `HTTP ${resp.status}` };
    }

    const data: any = await resp.json();
    const content = data?.candidates?.[0]?.content?.parts
      ?.map((p: any) => p?.text || '')
      .join('')
      .trim();
    if (!content) {
      return { text: null, error: 'empty response' };
    }
    return { text: content };
  } catch (err: any) {
    const msg = err?.name === 'AbortError' ? 'timeout' : err?.message || 'network error';
    console.error(`[AI] Tier 1 (gemini-2.5-flash) failed: ${msg}`);
    return { text: null, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

async function queryOpenRouterModel(
  apiKey: string,
  model: string,
  systemInstruction: string,
  prompt: string
): Promise<{ text: string | null; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'http://localhost:3000',
        'X-Title': 'Project SWIFT Irrigation',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: prompt },
        ],
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      console.warn(`[AI] OpenRouter (${model}) HTTP ${resp.status}: ${errText.slice(0, 200)}`);
      return { text: null, error: `HTTP ${resp.status}` };
    }

    const data: any = await resp.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content === 'string' && content.trim().length > 0) {
      return { text: content.trim() };
    }
    return { text: null, error: 'empty response' };
  } catch (err: any) {
    const msg = err?.name === 'AbortError' ? 'timeout' : err?.message || 'network error';
    console.warn(`[AI] OpenRouter (${model}) failed: ${msg}`);
    return { text: null, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

// 3-Tier Real API Failover Endpoint (Gemini -> OpenRouter Free -> Local SWIFT Rule Engine)
app.post('/api/gemini/assistant', async (req, res) => {
  const { prompt, telemetryContext } = req.body || {};

  if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
    return res.status(400).json({ error: 'Prompt is required' });
  }

  const now = Date.now();
  const timeLabel = new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const settingsDoc = getPersistedSettings();
  const liveSnap = buildLiveSnapshot(now);
  const activeFaults = getCachedAlerts().filter(a => a.active);

  const enrichedContext = {
    ...(telemetryContext || {}),
    serverLive: {
      dbStatus: getMongoStatus().dbStatus,
      esp32Online: liveSnap.isOnline,
      isEsp32Online: liveSnap.isOnline,
      lastSyncAgoSec: liveSnap.secondsSinceHeartbeat,
      demoMode: settingsDoc.simulationMode,
      simulationMode: settingsDoc.simulationMode,
      mainPumpState: liveSnap.effectiveCommands.mainPump,
      refillMotorState: liveSnap.refillMotorState,
      flowRateLpm: Number(liveSnap.rawTel?.flowRateLpm ?? 0),
      tankStatus: {
        levelPct: liveSnap.tankCalc.tankLevelPct,
        volumeLiters: liveSnap.tankCalc.tankVolumeLiters,
        sensorFault: liveSnap.tankCalc.tankSensorFault,
        refillMotorState: liveSnap.refillMotorState,
      },
      tankLevelPct: liveSnap.tankCalc.tankLevelPct,
      tankSensorFault: liveSnap.tankCalc.tankSensorFault,
      rainDetected: Boolean(liveSnap.rawTel?.rainDetected),
      faults: settingsDoc.faults,
      activeFaults: activeFaults.map(f => ({
        id: f.id,
        title: f.title,
        severity: f.severity,
        description: f.description,
      })),
      activeFaultTitles: activeFaults.map(f => f.title),
      zones: settingsDoc.zones
        .filter(z => !z.isDeleted)
        .map(z => ({
          id: z.id,
          name: z.name,
          mode: z.mode,
          valvePin: z.valvePin,
          valveState: z.valveState,
          avgMoisture: z.currentAvgMoisture,
          startThreshold: z.startMoistureThreshold,
          stopThreshold: z.stopMoistureThreshold,
          isWatchdogLocked: z.isWatchdogLocked,
          isLockedOut: z.isLockedOut,
        })),
    },
  };

  const systemInstruction = `You are the lead Project SWIFT (SWIFT = Smart Water Irrigation Farming Technology: ESP32 + Fuzzy Logic + Rule-Based IoT Irrigation) Agronomic & Firmware Systems Specialist.
You have deep domain expertise in:
1. ESP32 30-pin hardware isolation (ADC1 pins 32-39 for soil probes to prevent Wi-Fi SAR-ADC conflict; clean digital outputs for 12V relays with 1N4007 flyback protection).
2. 3-Way Water Reconciliation (Method 1 Authoritative inline pulse meter ZJ-S201 419 p/L, Method 2 Pump Runtime * Rated L/min, Method 3 Ultrasonic reservoir delta).
3. Multi-tier safety interlocks (Rain cutoff, 0%/100% tank refill latching, Safety 4 Low-Flow dry-run protection with 5s priming grace, and Safety 5 Zone Watchdog lockout).
4. Zone deletion rules (hardware pins reclaimed immediately, dashboard purged, historical water analytics preserved under "Zone Name (Deleted)").
5. Crop irrigation agronomics (field capacity, saturation, root zone management) using Fuzzy Logic and Rule-Based IoT Irrigation control.

Format responses in clean, structured Markdown with clear headings and bullet points.
Live Farm Telemetry & Fault Context: ${JSON.stringify(enrichedContext)}`;

  let responseText: string | null = null;
  let providerUsed = 'Local SWIFT Rule Engine';
  let tierUsed = 'Tier 3: Local SWIFT Rule Engine';
  let fallbackReason: string | undefined;

  const failureReasons: string[] = [];

  // Tier 1: Gemini API (GEMINI_API_KEY)
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    const gemRes = await queryGeminiDirect(geminiKey, systemInstruction, prompt);
    if (gemRes.text) {
      responseText = gemRes.text;
      providerUsed = 'Gemini (gemini-2.5-flash)';
      tierUsed = `Tier 1: ${providerUsed}`;
    } else {
      failureReasons.push(`Gemini: ${gemRes.error || 'failed'}`);
    }
  } else {
    failureReasons.push('Gemini: missing key');
  }

  // Tier 2: OpenRouter Free (nvidia/nemotron-3-ultra-550b-a55b:free -> google/gemma-4-31b-it:free)
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!responseText) {
    if (openRouterKey) {
      let lastOrErr = 'failed';
      for (const orModel of ['nvidia/nemotron-3-ultra-550b-a55b:free', 'google/gemma-4-31b-it:free']) {
        const orRes = await queryOpenRouterModel(openRouterKey, orModel, systemInstruction, prompt);
        if (orRes.text) {
          responseText = orRes.text;
          providerUsed = `OpenRouter (${orModel})`;
          tierUsed = `Tier 2: ${providerUsed}`;
          break;
        }
        lastOrErr = orRes.error || 'failed';
      }
      if (!responseText) {
        failureReasons.push(`OpenRouter: ${lastOrErr}`);
      }
    } else {
      failureReasons.push('OpenRouter: missing key');
    }
  }

  // Tier 3: Local SWIFT Rule Engine (Offline fallback ONLY if both Tier 1 & Tier 2 fail)
  if (!responseText) {
    responseText = runDeterministicRuleEngine(prompt, enrichedContext);
    providerUsed = 'Local SWIFT Rule Engine';
    tierUsed = 'Tier 3: Local SWIFT Rule Engine';
    fallbackReason = failureReasons.join(' | ');
  }

  // Persist Q&A messages into MongoDB `ai_chats`
  try {
    await appendAiChatMessages([
      {
        id: `msg-u-${now}`,
        role: 'user',
        content: prompt.trim(),
        timestamp: timeLabel,
        timestampMs: now,
      },
      {
        id: `msg-a-${now + 1}`,
        role: 'assistant',
        content: responseText,
        providerUsed,
        tierUsed,
        ...(fallbackReason ? { fallbackReason } : {}),
        timestamp: timeLabel,
        timestampMs: now + 1,
      },
    ]);
  } catch (err) {
    console.warn('[AI] Could not persist chat message:', err);
  }

  return res.json({
    response: responseText,
    providerUsed,
    tierUsed,
    ...(fallbackReason ? { fallbackReason } : {}),
    success: true,
  });
});

// ==========================================
// Real ESP32 Device State & 24/7 Hardware Hub
// ==========================================
let espRuntime: EspRuntimeState = createInitialRuntimeState(getPersistedSettings());

// SSE Connected Clients Registry for Instant Real-Time Telemetry Broadcast
let sseClients: { id: number; res: express.Response }[] = [];

function broadcastToClients(payload: any) {
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  sseClients.forEach(client => {
    try {
      client.res.write(data);
    } catch {
      // client dropped connection
    }
  });
}

function buildMappedProbesForStatus() {
  const settingsDoc = getPersistedSettings();
  const rawTel = espRuntime.rawTelemetry;
  const calMap = new Map<number, { dryAdc: number; wetAdc: number }>();
  for (const z of settingsDoc.zones) {
    if (z.isDeleted) continue;
    for (const p of z.probes) {
      if (p.pin) {
        calMap.set(p.pin, {
          dryAdc: p.dryAdc || DEFAULT_SOIL_DRY_ADC,
          wetAdc: p.wetAdc || DEFAULT_SOIL_WET_ADC,
        });
      }
    }
  }

  return (rawTel?.probes || []).map((p: { pin: number; rawAdc: number; dryAdc?: number; wetAdc?: number }) => {
    const cal = calMap.get(Number(p.pin));
    const dryAdc = cal?.dryAdc ?? p.dryAdc ?? DEFAULT_SOIL_DRY_ADC;
    const wetAdc = cal?.wetAdc ?? p.wetAdc ?? DEFAULT_SOIL_WET_ADC;
    const rawAdc = Number(p.rawAdc);
    const isAbnormal = isAdcReadingAbnormal(rawAdc);
    return {
      pin: Number(p.pin),
      rawAdc,
      moisturePct: isAbnormal ? 0 : calculateMoisturePct(rawAdc, dryAdc, wetAdc),
      fault: isAbnormal,
      dryAdc,
      wetAdc,
    };
  });
}

function buildTankSettingsView(hw = getPersistedSettings().hardwareSettings) {
  return {
    emptyDistanceCm: hw.emptyDistanceCm,
    fullDistanceCm: hw.fullDistanceCm,
    tankCapacityLiters: hw.tankCapacityLiters,
    lowLevelDelayEnabled: hw.lowLevelDelayEnabled,
    lowLevelDelaySeconds: hw.lowLevelDelaySeconds,
    fullLevelDelayEnabled: hw.fullLevelDelayEnabled,
    fullLevelDelaySeconds: hw.fullLevelDelaySeconds,
    ultrasonicTrigPin: hw.ultrasonicTrigPin,
    ultrasonicEchoPin: hw.ultrasonicEchoPin,
    refillMotorPin: hw.refillMotorPin,
    refillWatchdogEnabled: hw.refillWatchdogEnabled,
    refillWatchdogMinGainPct: hw.refillWatchdogMinGainPct,
    refillWatchdogTimeoutMinutes: hw.refillWatchdogTimeoutMinutes,
  };
}

function buildLiveSnapshot(now = Date.now()) {
  const settingsDoc = getPersistedSettings();
  const hw = settingsDoc.hardwareSettings;
  const isOnline = espRuntime.lastHeartbeat !== null && now - espRuntime.lastHeartbeat < 12000;
  espRuntime.isOnline = isOnline;

  const secondsSinceHeartbeat = espRuntime.lastHeartbeat
    ? Math.max(0, Math.round((now - espRuntime.lastHeartbeat) / 1000))
    : null;

  const rawTel = espRuntime.rawTelemetry;
  const rawDist = espRuntime.rawTankDistanceCm ?? rawTel?.tankDistanceCm ?? null;
  const tankCalc = computeRuntimeTankMetrics(rawDist, hw);
  const effectiveCommands = getEffectiveCommands(espRuntime, settingsDoc.simulationMode, settingsDoc.zones);
  const refillMotorState = effectiveCommands.refillMotor === 'ON' ? 'REFILLING' : 'IDLE';
  const pins = extractDynamicPins(hw, settingsDoc.zones);
  const isPrimingGrace =
    effectiveCommands.mainPump === 'ON' &&
    espRuntime.pumpStartedAtMs !== null &&
    now - espRuntime.pumpStartedAtMs < 5000;

  return {
    settingsDoc,
    isOnline,
    secondsSinceHeartbeat,
    rawTel,
    rawDist,
    tankCalc,
    effectiveCommands,
    refillMotorState,
    pins,
    isPrimingGrace,
  };
}

// Background 1-second timer: advances anti-ripple delays, Refill Watchdog, and 24/7 zone timers
let backgroundTickHandle: NodeJS.Timeout | null = null;

function startBackgroundEngineTicker() {
  if (backgroundTickHandle) return;
  backgroundTickHandle = setInterval(async () => {
    try {
      let stateChanged = false;
      const now = Date.now();
      const settingsDoc = getPersistedSettings();
      const hw = settingsDoc.hardwareSettings;
      const rawDist = espRuntime.rawTankDistanceCm ?? espRuntime.rawTelemetry?.tankDistanceCm ?? null;
      const tankCalc = computeRuntimeTankMetrics(rawDist, hw);
      const currentPct = tankCalc.tankLevelPct ?? 0;

      // 1. Tank Refill Watchdog — Pipeline Issue Detection
      if (
        espRuntime.actuatorCommands.refillMotor === 'ON' &&
        hw.refillWatchdogEnabled &&
        espRuntime.refillStartSnapshot &&
        tankCalc.hasReading &&
        !tankCalc.tankSensorFault
      ) {
        const elapsedMs = now - espRuntime.refillStartSnapshot.startTimeMs;
        const timeoutMs = (hw.refillWatchdogTimeoutMinutes || 3) * 60 * 1000;
        const gainPct = currentPct - espRuntime.refillStartSnapshot.startPct;
        const minGainPct = hw.refillWatchdogMinGainPct ?? 5;

        if (elapsedMs >= timeoutMs && gainPct < minGainPct) {
          console.warn(
            `[WATCHDOG] Tank Refill Fault: Gained ${gainPct.toFixed(1)}% in ${(elapsedMs / 60000).toFixed(1)} min.`
          );
          espRuntime.actuatorCommands.refillMotor = 'OFF';
          espRuntime.isRefillLatched = false;
          espRuntime.refillStartSnapshot = null;
          const reason = `Refill Pipeline Issue: Tank did not gain ${minGainPct}% in ${hw.refillWatchdogTimeoutMinutes} min — check supply line/motor`;
          await upsertSettings({
            faults: {
              isRefillWatchdogFault: true,
              refillFaultReason: reason,
            },
          });
          await syncSystemAlertsToDb([
            {
              id: 'alt-refill-watchdog-fault',
              code: 'REFILL_WATCHDOG',
              timestamp: 'Just now',
              severity: 'critical',
              title: 'Tank Refill Pipeline Issue Detected',
              description: reason,
              active: true,
            },
          ]);
          stateChanged = true;
        }
      }

      // 2. Sub-minute Low-Level Delay countdown
      if (espRuntime.lowLevelTimerRemainingSeconds !== null) {
        if (espRuntime.lowLevelTimerRemainingSeconds <= 1) {
          espRuntime.lowLevelTimerRemainingSeconds = null;
          if (!settingsDoc.faults.isRefillWatchdogFault) {
            espRuntime.isRefillLatched = true;
            espRuntime.actuatorCommands.refillMotor = 'ON';
            espRuntime.actuatorCommands.mainPump = 'OFF';
            espRuntime.refillStartSnapshot = { startPct: currentPct, startTimeMs: now };
            espRuntime.actuatorCommands.valves = extractValveCommands(settingsDoc.zones, true);
            stateChanged = true;
          }
        } else {
          espRuntime.lowLevelTimerRemainingSeconds -= 1;
        }
      }

      // 3. Sub-minute Full-Level Delay countdown
      if (espRuntime.fullLevelTimerRemainingSeconds !== null) {
        if (espRuntime.fullLevelTimerRemainingSeconds <= 1) {
          espRuntime.fullLevelTimerRemainingSeconds = null;
          espRuntime.isRefillLatched = false;
          espRuntime.actuatorCommands.refillMotor = 'OFF';
          espRuntime.refillStartSnapshot = null;
          stateChanged = true;
        } else {
          espRuntime.fullLevelTimerRemainingSeconds -= 1;
        }
      }

      // 4. Fallback: Immediate stop at 100% if full-level delay is disabled
      if (tankCalc.hasReading && !tankCalc.tankSensorFault && tankCalc.tankLevelPct !== null) {
        const isFull = Math.round(tankCalc.tankLevelPct) >= 100 || tankCalc.tankLevelPct >= 99.5;
        if (
          isFull &&
          !hw.fullLevelDelayEnabled &&
          (espRuntime.isRefillLatched || espRuntime.actuatorCommands.refillMotor === 'ON')
        ) {
          espRuntime.isRefillLatched = false;
          espRuntime.actuatorCommands.refillMotor = 'OFF';
          espRuntime.refillStartSnapshot = null;
          espRuntime.fullLevelTimerRemainingSeconds = null;
          stateChanged = true;
        }
      }

      // 5. Recompute active manual / semi-auto expirations when offline from browser
      const evalRes = runServerIrrigationEvaluation(espRuntime, getPersistedSettings(), now, {
        elapsedSecondsSinceLastEval: espRuntime.lastServerEvalMs > 0 ? 1 : 0,
      });
      espRuntime.lastServerEvalMs = now;
      if (evalRes.faultsChanged || evalRes.zonesChanged) {
        await upsertSettings({
          zones: evalRes.finalEval.zones,
          faults: evalRes.updatedFaults,
        });
        if (!getPersistedSettings().simulationMode) {
          await syncSystemAlertsToDb(evalRes.allActiveEvalAlerts);
        }
        stateChanged = true;
      }

      if (stateChanged) {
        const updatedDoc = getPersistedSettings();
        const effectiveCommands = getEffectiveCommands(
          espRuntime,
          updatedDoc.simulationMode,
          updatedDoc.zones
        );
        broadcastToClients({
          type: 'actuator_update',
          timestamp: now,
          isRefillLatched: espRuntime.isRefillLatched,
          isRefillWatchdogFault: updatedDoc.faults.isRefillWatchdogFault,
          refillFaultReason: updatedDoc.faults.refillFaultReason,
          faults: updatedDoc.faults,
          alerts: getCachedAlerts(),
          zones: updatedDoc.zones,
          refillMotorState: effectiveCommands.refillMotor === 'ON' ? 'REFILLING' : 'IDLE',
          lowLevelTimerRemainingSeconds: espRuntime.lowLevelTimerRemainingSeconds,
          fullLevelTimerRemainingSeconds: espRuntime.fullLevelTimerRemainingSeconds,
          commands: effectiveCommands,
          pins: espRuntime.pins,
        });
      }
    } catch (err) {
      console.error('[ENGINE] Background tick error:', err);
    }
  }, 1000);
}

// 1. State Hydration Endpoint (Called on every browser load/reload)
app.get('/api/state', async (req, res) => {
  try {
    const snap = buildLiveSnapshot();
    const mappedProbes = buildMappedProbesForStatus();
    const history = await getRecentHistory(200);
    const alerts = getCachedAlerts();
    const activeFaults = alerts.filter(a => a.active);

    const mongoInfo = getMongoStatus();
    return res.json({
      status: 'ok',
      dbStatus: mongoInfo.dbStatus,
      mongo: mongoInfo,
      settings: {
        hardwareSettings: snap.settingsDoc.hardwareSettings,
        zones: snap.settingsDoc.zones,
        simulationMode: snap.settingsDoc.simulationMode,
      },
      faults: snap.settingsDoc.faults,
      alerts,
      activeFaults,
      history,
      telemetry: {
        isOnline: snap.settingsDoc.simulationMode ? true : snap.isOnline,
        realHardwareOnline: snap.isOnline,
        deviceId: snap.isOnline
          ? espRuntime.deviceId
          : snap.settingsDoc.simulationMode
          ? 'Virtual-ESP32-Bench'
          : null,
        lastHeartbeat: espRuntime.lastHeartbeat,
        lastSyncTimestamp: espRuntime.lastHeartbeat,
        secondsSinceHeartbeat: snap.secondsSinceHeartbeat,
        rawTankDistanceCm: snap.rawDist,
        tankDistanceCm: snap.rawDist,
        tankLevelPct: snap.tankCalc.tankLevelPct,
        tankCurrentVolumeLiters: snap.tankCalc.tankVolumeLiters,
        tankSensorFault: snap.tankCalc.tankSensorFault,
        rainDetected: Boolean(snap.rawTel?.rainDetected),
        flowRateLpm: Number(snap.rawTel?.flowRateLpm ?? 0),
        mainPumpState: snap.effectiveCommands.mainPump,
        isMainPumpActive: snap.effectiveCommands.mainPump === 'ON',
        isPumpInPrimingGrace: snap.isPrimingGrace,
        isRefillLatched: espRuntime.isRefillLatched,
        isRefillWatchdogFault: snap.settingsDoc.faults.isRefillWatchdogFault,
        refillFaultReason: snap.settingsDoc.faults.refillFaultReason,
        lowFlowLockout: snap.settingsDoc.faults.lowFlowLockout,
        lowFlowLockoutReason: snap.settingsDoc.faults.lowFlowLockoutReason,
        refillMotorState: snap.refillMotorState,
        lowLevelTimerRemainingSeconds: espRuntime.lowLevelTimerRemainingSeconds,
        fullLevelTimerRemainingSeconds: espRuntime.fullLevelTimerRemainingSeconds,
        mappedProbes,
        commands: snap.effectiveCommands,
        pins: snap.pins,
      },
      serverInfo: {
        ip: '10.0.14.33',
        port,
        syncUrl: `http://10.0.14.33:${port}/api/esp32/sync`,
      },
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to retrieve state' });
  }
});

// 2. Immediate Persistent Settings Upsert Endpoint (Zones, Thresholds, Pins, Pump/Flow, Simulation)
app.post('/api/settings', async (req, res) => {
  try {
    const incoming = req.body || {};
    const updatedDoc = await upsertSettings({
      hardwareSettings: incoming.hardwareSettings,
      zones: incoming.zones,
      zone: incoming.zone,
      simulationMode: incoming.simulationMode,
    });

    const now = Date.now();
    const evalRes = runServerIrrigationEvaluation(espRuntime, updatedDoc, now);
    if (evalRes.faultsChanged || evalRes.zonesChanged) {
      await upsertSettings({
        zones: evalRes.finalEval.zones,
        faults: evalRes.updatedFaults,
      });
    }
    if (!updatedDoc.simulationMode) {
      await syncSystemAlertsToDb(evalRes.allActiveEvalAlerts);
    }

    const latestDoc = getPersistedSettings();
    const effectiveCommands = getEffectiveCommands(
      espRuntime,
      latestDoc.simulationMode,
      latestDoc.zones
    );

    broadcastToClients({
      type: 'settings_update',
      timestamp: now,
      settings: {
        hardwareSettings: latestDoc.hardwareSettings,
        zones: latestDoc.zones,
        simulationMode: latestDoc.simulationMode,
      },
      faults: latestDoc.faults,
      alerts: getCachedAlerts(),
      commands: effectiveCommands,
      pins: espRuntime.pins,
    });

    const mongoInfo = getMongoStatus();
    return res.json({
      status: 'ok',
      dbStatus: mongoInfo.dbStatus,
      mongo: mongoInfo,
      settings: {
        hardwareSettings: latestDoc.hardwareSettings,
        zones: latestDoc.zones,
        simulationMode: latestDoc.simulationMode,
      },
      faults: latestDoc.faults,
      commands: effectiveCommands,
      pins: espRuntime.pins,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to persist settings' });
  }
});

// 3. Reset Safety Fault Lockout Endpoint (Safety 4, Refill Watchdog, Zone Watchdog, Active Red Alerts)
app.post('/api/faults/reset', async (req, res) => {
  try {
    const result = await resetServerSafetyFault(espRuntime, req.body || {}, Date.now());
    broadcastToClients({
      type: 'fault_reset',
      timestamp: Date.now(),
      faults: result.faults,
      alerts: result.alerts,
      zones: result.settingsDoc.zones,
      commands: result.commands,
      pins: result.pins,
    });

    return res.json({
      status: 'ok',
      faults: result.faults,
      alerts: result.alerts,
      zones: result.settingsDoc.zones,
      commands: result.commands,
      pins: result.pins,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to reset safety fault' });
  }
});

// 4. Resolve / Acknowledge Alert Endpoint
app.post('/api/alerts/resolve', async (req, res) => {
  try {
    const { alertId, clearAll } = req.body || {};
    const alerts = await resolveAlertsInDb(
      clearAll ? { resolvedLabel: 'Acknowledged All' } : { alertId, resolvedLabel: 'Dismissed' }
    );
    broadcastToClients({
      type: 'alerts_update',
      timestamp: Date.now(),
      alerts,
    });
    return res.json({ status: 'ok', alerts });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to resolve alerts' });
  }
});

function parseTimestampParam(val: unknown): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const num = Number(val);
  if (!isNaN(num) && String(val).trim() !== '') return num;
  const parsed = Date.parse(String(val));
  return isNaN(parsed) ? undefined : parsed;
}

// 5. History Query & Delete Endpoints
app.get('/api/history', async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(5000, Number(req.query.limit || 500)));
    const fromMs = parseTimestampParam(req.query.from);
    const toMs = parseTimestampParam(req.query.to);
    const zoneId = req.query.zone ? String(req.query.zone) : undefined;
    const history = await queryHistory({ fromMs, toMs, zoneId, limit });
    return res.json({ status: 'ok', history, count: history.length });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to fetch history' });
  }
});

app.delete('/api/history/all', async (req, res) => {
  try {
    const { deletedCount } = await deleteAllHistory();
    espRuntime.lastHistorySavedMs = 0;
    broadcastToClients({
      type: 'history_deleted',
      timestamp: Date.now(),
      all: true,
      deletedCount,
    });
    return res.json({ status: 'ok', deletedCount });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to delete all history' });
  }
});

app.delete('/api/history', async (req, res) => {
  try {
    const fromMs = parseTimestampParam(req.query.from);
    const toMs = parseTimestampParam(req.query.to);
    if (fromMs === undefined || toMs === undefined) {
      return res.status(400).json({ error: 'Both "from" and "to" timestamps are required.' });
    }
    if (fromMs > toMs) {
      return res.status(400).json({ error: '"from" timestamp must be <= "to" timestamp.' });
    }
    const { deletedCount } = await deleteHistoryByRange(fromMs, toMs);
    broadcastToClients({
      type: 'history_deleted',
      timestamp: Date.now(),
      fromMs,
      toMs,
      deletedCount,
    });
    return res.json({ status: 'ok', deletedCount });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to delete history range' });
  }
});

// 6. ESP32 Physical Device Sync Endpoint (24/7 Autonomous Loop)
app.post('/api/esp32/sync', async (req, res) => {
  const { deviceId, token, telemetry } = req.body || {};
  if (!deviceId || !token) {
    return res.status(401).json({ error: 'Device authentication credentials missing' });
  }

  try {
    const result = await processEsp32Sync(espRuntime, { deviceId, token, telemetry }, Date.now());
    const hw = result.settingsDoc.hardwareSettings;
    const tankSettings = buildTankSettingsView(hw);

    console.log(
      `[ESP32 SYNC] ${deviceId} at ${new Date(result.now).toLocaleTimeString()} | Demo:${result.settingsDoc.simulationMode} | Pump:${result.effectiveCommands.mainPump} | Flow:${telemetry?.flowRateLpm || 0} L/m | Tank:${result.tankCalc.tankLevelPct ?? 'N/A'}%`
    );

    // Broadcast to all connected React frontend clients immediately (SSE)
    broadcastToClients({
      type: 'telemetry_sync',
      timestamp: result.now,
      deviceId,
      isOnline: true,
      realHardwareOnline: true,
      simulationMode: result.settingsDoc.simulationMode,
      isRefillLatched: espRuntime.isRefillLatched,
      isRefillWatchdogFault: result.settingsDoc.faults.isRefillWatchdogFault,
      refillFaultReason: result.settingsDoc.faults.refillFaultReason,
      faults: result.settingsDoc.faults,
      alerts: result.persistedAlerts,
      zones: result.evalResult.finalEval.zones,
      isPumpInPrimingGrace: result.evalResult.isPumpInPrimingGrace,
      refillMotorState: result.effectiveRefillState,
      lowLevelTimerRemainingSeconds: espRuntime.lowLevelTimerRemainingSeconds,
      fullLevelTimerRemainingSeconds: espRuntime.fullLevelTimerRemainingSeconds,
      telemetry: {
        ...telemetry,
        rawTankDistanceCm: espRuntime.rawTankDistanceCm,
        tankDistanceCm: espRuntime.rawTankDistanceCm,
        tankLevelPct: result.tankCalc.tankLevelPct,
        tankCurrentVolumeLiters: result.tankCalc.tankVolumeLiters,
        tankSensorFault: result.tankCalc.tankSensorFault,
        mappedProbes: result.mappedProbes,
      },
      tankSettings,
      commands: result.effectiveCommands,
      pins: result.pins,
      historyPoint: result.historyPoint,
    });

    return res.json({
      status: 'ok',
      syncedAt: new Date(result.now).toISOString(),
      commands: result.effectiveCommands,
      pins: result.pins,
      simulationMode: result.settingsDoc.simulationMode,
      tankSettings,
      isRefillLatched: espRuntime.isRefillLatched,
      isRefillWatchdogFault: result.settingsDoc.faults.isRefillWatchdogFault,
      refillFaultReason: result.settingsDoc.faults.refillFaultReason,
      lowFlowLockout: result.settingsDoc.faults.lowFlowLockout,
      refillMotorState: result.effectiveRefillState,
      lowLevelTimerRemainingSeconds: espRuntime.lowLevelTimerRemainingSeconds,
      fullLevelTimerRemainingSeconds: espRuntime.fullLevelTimerRemainingSeconds,
    });
  } catch (err: any) {
    console.error('[ESP32 SYNC] Error:', err);
    return res.status(500).json({ error: err?.message || 'ESP32 sync processing failed' });
  }
});

// Real-Time Server-Sent Events (SSE) Stream to Web Frontend
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const clientId = Date.now() + Math.floor(Math.random() * 1000);
  const newClient = { id: clientId, res };
  sseClients.push(newClient);

  const now = Date.now();
  const snap = buildLiveSnapshot(now);
  const tankSettings = buildTankSettingsView(snap.settingsDoc.hardwareSettings);

  res.write(
    `data: ${JSON.stringify({
      type: 'initial_state',
      timestamp: espRuntime.lastHeartbeat || now,
      isOnline: snap.settingsDoc.simulationMode ? true : snap.isOnline,
      realHardwareOnline: snap.isOnline,
      simulationMode: snap.settingsDoc.simulationMode,
      rawTankDistanceCm: snap.rawDist,
      tankSensorFault: snap.tankCalc.tankSensorFault,
      tankSettings,
      faults: snap.settingsDoc.faults,
      alerts: getCachedAlerts(),
      isRefillLatched: espRuntime.isRefillLatched,
      isRefillWatchdogFault: snap.settingsDoc.faults.isRefillWatchdogFault,
      refillFaultReason: snap.settingsDoc.faults.refillFaultReason,
      refillMotorState: snap.refillMotorState,
      lowLevelTimerRemainingSeconds: espRuntime.lowLevelTimerRemainingSeconds,
      fullLevelTimerRemainingSeconds: espRuntime.fullLevelTimerRemainingSeconds,
      telemetry: snap.rawTel
        ? {
            ...snap.rawTel,
            rawTankDistanceCm: snap.rawDist,
            tankDistanceCm: snap.rawDist,
            tankLevelPct: snap.tankCalc.tankLevelPct,
            tankCurrentVolumeLiters: snap.tankCalc.tankVolumeLiters,
            tankSensorFault: snap.tankCalc.tankSensorFault,
            mappedProbes: buildMappedProbesForStatus(),
          }
        : null,
      commands: snap.effectiveCommands,
      pins: snap.pins,
    })}\n\n`
  );

  req.on('close', () => {
    sseClients = sseClients.filter(c => c.id !== clientId);
  });
});

// Query Real Device Connection Status & Telemetry
app.get('/api/device/status', (req, res) => {
  const now = Date.now();
  const snap = buildLiveSnapshot(now);
  const mappedProbes = buildMappedProbesForStatus();
  const tankSettings = buildTankSettingsView(snap.settingsDoc.hardwareSettings);

  res.json({
    isOnline: snap.settingsDoc.simulationMode ? true : snap.isOnline,
    realHardwareOnline: snap.isOnline,
    simulationMode: snap.settingsDoc.simulationMode,
    deviceId: snap.isOnline
      ? espRuntime.deviceId
      : snap.settingsDoc.simulationMode
      ? 'Virtual-ESP32-Bench'
      : null,
    lastHeartbeat: espRuntime.lastHeartbeat,
    lastSyncTimestamp: espRuntime.lastHeartbeat,
    secondsSinceHeartbeat: snap.secondsSinceHeartbeat,
    rawTankDistanceCm: snap.rawDist,
    tankSensorFault: snap.tankCalc.tankSensorFault,
    isRefillLatched: espRuntime.isRefillLatched,
    isRefillWatchdogFault: snap.settingsDoc.faults.isRefillWatchdogFault,
    refillFaultReason: snap.settingsDoc.faults.refillFaultReason,
    lowFlowLockout: snap.settingsDoc.faults.lowFlowLockout,
    lowFlowLockoutReason: snap.settingsDoc.faults.lowFlowLockoutReason,
    faults: snap.settingsDoc.faults,
    refillMotorState: snap.refillMotorState,
    lowLevelTimerRemainingSeconds: espRuntime.lowLevelTimerRemainingSeconds,
    fullLevelTimerRemainingSeconds: espRuntime.fullLevelTimerRemainingSeconds,
    rawTelemetry: snap.rawTel,
    telemetry: snap.rawTel
      ? {
          ...snap.rawTel,
          rawTankDistanceCm: snap.rawDist,
          tankDistanceCm: snap.rawDist,
          tankLevelPct: snap.tankCalc.tankLevelPct,
          tankCurrentVolumeLiters: snap.tankCalc.tankVolumeLiters,
          tankSensorFault: snap.tankCalc.tankSensorFault,
          mappedProbes,
        }
      : null,
    tankSettings,
    actuatorCommands: snap.effectiveCommands,
    pins: snap.pins,
    serverLocalIp: '10.0.14.33',
    serverPort: port,
    syncUrl: `http://10.0.14.33:${port}/api/esp32/sync`,
  });
});

// Actuator Control Command from Web Dashboard / Refill Override
app.post('/api/actuator/command', async (req, res) => {
  const { mainPump, valves, refillMotor, toggleSimulation, resetRefillWatchdogFault, pins } =
    req.body || {};
  let settingsDoc = getPersistedSettings();

  if (resetRefillWatchdogFault) {
    settingsDoc = await upsertSettings({
      faults: { isRefillWatchdogFault: false, refillFaultReason: undefined },
    });
    espRuntime.refillStartSnapshot = null;
    await resolveAlertsInDb({ alertId: 'alt-refill-watchdog-fault' });
  }
  if (toggleSimulation !== undefined) {
    settingsDoc = await upsertSettings({ simulationMode: Boolean(toggleSimulation) });
  }
  if (pins !== undefined && typeof pins === 'object') {
    espRuntime.pins = {
      ...espRuntime.pins,
      ...pins,
    };
  }
  if (mainPump !== undefined && !settingsDoc.faults.lowFlowLockout) {
    if (mainPump === 'ON' && espRuntime.actuatorCommands.mainPump !== 'ON') {
      espRuntime.pumpStartedAtMs = Date.now();
    } else if (mainPump === 'OFF') {
      espRuntime.pumpStartedAtMs = null;
    }
    espRuntime.actuatorCommands.mainPump = mainPump;
  }
  if (refillMotor !== undefined) {
    espRuntime.actuatorCommands.refillMotor = refillMotor;
    if (refillMotor === 'ON') {
      espRuntime.isRefillLatched = true;
      settingsDoc = await upsertSettings({
        faults: { isRefillWatchdogFault: false, refillFaultReason: undefined },
      });
      espRuntime.lowLevelTimerRemainingSeconds = null;
      const tankCalc = computeRuntimeTankMetrics(
        espRuntime.rawTankDistanceCm ?? espRuntime.rawTelemetry?.tankDistanceCm ?? null,
        settingsDoc.hardwareSettings
      );
      espRuntime.refillStartSnapshot = {
        startPct: tankCalc.tankLevelPct ?? 0,
        startTimeMs: Date.now(),
      };
    } else {
      espRuntime.isRefillLatched = false;
      espRuntime.refillStartSnapshot = null;
      espRuntime.fullLevelTimerRemainingSeconds = null;
    }
  }
  if (valves !== undefined) {
    espRuntime.actuatorCommands.valves = {
      ...espRuntime.actuatorCommands.valves,
      ...valves,
    };
  }

  const effectiveCommands = getEffectiveCommands(
    espRuntime,
    settingsDoc.simulationMode,
    settingsDoc.zones
  );
  const refillMotorState = effectiveCommands.refillMotor === 'ON' ? 'REFILLING' : 'IDLE';

  broadcastToClients({
    type: 'actuator_update',
    timestamp: Date.now(),
    isRefillLatched: espRuntime.isRefillLatched,
    isRefillWatchdogFault: settingsDoc.faults.isRefillWatchdogFault,
    refillFaultReason: settingsDoc.faults.refillFaultReason,
    faults: settingsDoc.faults,
    refillMotorState,
    lowLevelTimerRemainingSeconds: espRuntime.lowLevelTimerRemainingSeconds,
    fullLevelTimerRemainingSeconds: espRuntime.fullLevelTimerRemainingSeconds,
    commands: effectiveCommands,
    pins: espRuntime.pins,
  });

  res.json({
    status: 'ok',
    commands: effectiveCommands,
    pins: espRuntime.pins,
    isRefillLatched: espRuntime.isRefillLatched,
    isRefillWatchdogFault: settingsDoc.faults.isRefillWatchdogFault,
    refillFaultReason: settingsDoc.faults.refillFaultReason,
    refillMotorState,
    simulationMode: settingsDoc.simulationMode,
  });
});

// Legacy / Tank-Specific Save and Retrieve Endpoints (backed cleanly by MongoDB settings doc)
app.post('/api/tank/settings', async (req, res) => {
  const incoming = req.body;
  if (!incoming) {
    return res.status(400).json({ error: 'No settings provided' });
  }

  const hwPatch: Record<string, any> = {};
  const numericFields = [
    'emptyDistanceCm',
    'fullDistanceCm',
    'tankCapacityLiters',
    'lowLevelDelaySeconds',
    'fullLevelDelaySeconds',
    'ultrasonicTrigPin',
    'ultrasonicEchoPin',
    'refillMotorPin',
    'refillWatchdogMinGainPct',
    'refillWatchdogTimeoutMinutes',
    'pumpCapacityLpm',
    'flowMeterKFactor',
    'lowFlowCutoffThresholdLpm',
    'rainSensorPin',
    'loggingIntervalSec',
  ];
  const boolFields = [
    'lowLevelDelayEnabled',
    'fullLevelDelayEnabled',
    'refillWatchdogEnabled',
    'tankMonitoringEnabled',
    'lowFlowCutoffEnabled',
    'loggingPaused',
  ];

  for (const key of numericFields) {
    if (incoming[key] !== undefined) hwPatch[key] = Number(incoming[key]);
  }
  for (const key of boolFields) {
    if (incoming[key] !== undefined) hwPatch[key] = Boolean(incoming[key]);
  }

  const updatedDoc = await upsertSettings({ hardwareSettings: hwPatch });
  const rawDist = espRuntime.rawTankDistanceCm ?? espRuntime.rawTelemetry?.tankDistanceCm ?? null;
  const tankCalc = computeRuntimeTankMetrics(rawDist, updatedDoc.hardwareSettings);
  espRuntime.tankSensorFault = tankCalc.tankSensorFault;
  const tankSettings = buildTankSettingsView(updatedDoc.hardwareSettings);

  broadcastToClients({
    type: 'tank_settings_update',
    tankSettings,
    tankCalc,
  });

  res.json({
    status: 'ok',
    tankSettings,
    tankCalc,
  });
});

app.get('/api/tank/settings', (req, res) => {
  const settingsDoc = getPersistedSettings();
  res.json({
    status: 'ok',
    tankSettings: buildTankSettingsView(settingsDoc.hardwareSettings),
  });
});

export function resetRuntimeForTests() {
  espRuntime = createInitialRuntimeState(getPersistedSettings());
}

export function stopBackgroundEngineTicker() {
  if (backgroundTickHandle) {
    clearInterval(backgroundTickHandle);
    backgroundTickHandle = null;
  }
}

export async function createConfiguredApp(
  dbOptions?: InitDatabaseOptions & { startTicker?: boolean }
) {
  await initDatabase(dbOptions);
  espRuntime = createInitialRuntimeState(getPersistedSettings());
  if (dbOptions?.startTicker !== false) {
    startBackgroundEngineTicker();
  }
  return app;
}

async function startServer() {
  await createConfiguredApp();

  if (process.env.NODE_ENV === 'production') {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`SWIFT Full-Stack Server active on port ${port}`);
  });
}

const isDirectExecution =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(__filename).toLowerCase();

if (isDirectExecution) {
  startServer();
}
