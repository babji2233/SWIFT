import {
  AlertItem,
  HardwareSettings,
  PersistedFaultState,
  TelemetryHistoryPoint,
  ZoneConfig,
} from './src/types/swift';
import {
  DEFAULT_SOIL_DRY_ADC,
  DEFAULT_SOIL_WET_ADC,
  calculateMoisturePct,
  isAdcReadingAbnormal,
} from './src/utils/hardwarePins';
import {
  computeHealthyProbeAverage,
  evaluateSystemState,
} from './src/utils/safetyRules';
import { calculateTankLevelMetrics } from './src/utils/waterCalculations';
import {
  extractDynamicPins,
  extractValveCommands,
} from './src/utils/defaults';
import {
  PersistedSettingsDoc,
  appendHistoryRecord,
  getCachedAlerts,
  getPersistedSettings,
  resolveAlertsInDb,
  syncSystemAlertsToDb,
  upsertSettings,
} from './serverDb';

export interface EspRuntimeState {
  deviceId: string | null;
  authToken: string;
  isOnline: boolean;
  lastHeartbeat: number | null;
  rawTankDistanceCm: number | null;
  tankSensorFault: boolean;
  isRefillLatched: boolean;
  refillStartSnapshot: { startPct: number; startTimeMs: number } | null;
  lowLevelTimerRemainingSeconds: number | null;
  fullLevelTimerRemainingSeconds: number | null;
  pumpStartedAtMs: number | null;
  lastHistorySavedMs: number;
  lastServerEvalMs: number;
  demoRelaysLive: boolean;
  rawTelemetry: {
    rainDetected: boolean;
    flowRateLpm: number;
    tankDistanceCm: number;
    rawTankDistanceCm?: number;
    probes: { pin: number; rawAdc: number; dryAdc?: number; wetAdc?: number }[];
  } | null;
  actuatorCommands: {
    mainPump: 'ON' | 'OFF';
    valves: Record<string, 'OPEN' | 'CLOSED'>;
    refillMotor: 'ON' | 'OFF';
  };
  pins: {
    mainPumpPin: number;
    refillMotorPin: number;
    flowPin: number;
    rainPin: number;
    trigPin: number;
    echoPin: number;
    soilPins: number[];
  };
}

export function createInitialRuntimeState(settingsDoc: PersistedSettingsDoc): EspRuntimeState {
  return {
    deviceId: null,
    authToken: 'tok_live_swift_98a72cfb01934e',
    isOnline: false,
    lastHeartbeat: null,
    rawTankDistanceCm: null,
    tankSensorFault: false,
    isRefillLatched: false,
    refillStartSnapshot: null,
    lowLevelTimerRemainingSeconds: null,
    fullLevelTimerRemainingSeconds: null,
    pumpStartedAtMs: null,
    lastHistorySavedMs: 0,
    lastServerEvalMs: 0,
    demoRelaysLive: false,
    rawTelemetry: null,
    actuatorCommands: {
      mainPump: 'OFF',
      valves: extractValveCommands(settingsDoc.zones, true),
      refillMotor: 'OFF',
    },
    pins: extractDynamicPins(settingsDoc.hardwareSettings, settingsDoc.zones),
  };
}

export function getEffectiveCommands(
  runtime: EspRuntimeState,
  simulationMode: boolean,
  zones: ZoneConfig[]
) {
  if (simulationMode && !runtime.demoRelaysLive) {
    return {
      mainPump: 'OFF' as const,
      refillMotor: 'OFF' as const,
      valves: extractValveCommands(zones, true),
    };
  }
  return runtime.actuatorCommands;
}

/**
 * Resolves tank sensor metrics while ensuring initial boot before any packet (null)
 * does NOT trigger a spurious Tank Sensor Fault.
 */
export function computeRuntimeTankMetrics(
  rawDist: number | null | undefined,
  hardwareSettings: HardwareSettings
) {
  if (rawDist === null || rawDist === undefined) {
    return {
      hasReading: false,
      tankSensorFault: false,
      tankLevelPct: null as number | null,
      tankVolumeLiters: 0,
      status: 'NO_DATA' as const,
    };
  }
  const metrics = calculateTankLevelMetrics(rawDist, hardwareSettings);
  return {
    hasReading: true,
    ...metrics,
  };
}

/**
 * Single Source of Truth for Tank Refill Watchdog timeout window in exact seconds.
 * Avoids 0.17 min rounding mismatches or hardcoded 30s fallbacks.
 */
export function resolveTankRefillWatchdogWindowSec(hw: HardwareSettings): number {
  if (hw.refillWatchdogTimeoutSeconds !== undefined && hw.refillWatchdogTimeoutSeconds > 0) {
    return Math.max(1, Math.round(hw.refillWatchdogTimeoutSeconds));
  }
  return Math.max(1, Math.round((hw.refillWatchdogTimeoutMinutes || 3) * 60));
}

const TANK_ALERT_IDS = [
  'alt-refill-watchdog-fault',
  'alt-refill-latch',
  'alt-tank-lockout',
  'alt-tank-sensor-fault',
  'alt-low-level-delay',
];

/**
 * Auto-clears tank refill faults, latches, timers, and tank alerts whenever
 * Tank Monitoring is disabled (tankMonitoringEnabled === false).
 */
export async function clearTankFaultsWhenDisabled(
  runtime: EspRuntimeState,
  settingsDoc: PersistedSettingsDoc
): Promise<boolean> {
  if (settingsDoc.hardwareSettings.tankMonitoringEnabled) {
    return false;
  }

  let changed = false;
  if (
    runtime.isRefillLatched ||
    runtime.actuatorCommands.refillMotor !== 'OFF' ||
    runtime.refillStartSnapshot !== null ||
    runtime.lowLevelTimerRemainingSeconds !== null ||
    runtime.fullLevelTimerRemainingSeconds !== null ||
    runtime.tankSensorFault
  ) {
    runtime.isRefillLatched = false;
    runtime.actuatorCommands.refillMotor = 'OFF';
    runtime.refillStartSnapshot = null;
    runtime.lowLevelTimerRemainingSeconds = null;
    runtime.fullLevelTimerRemainingSeconds = null;
    runtime.tankSensorFault = false;
    changed = true;
  }

  if (settingsDoc.faults.isRefillWatchdogFault || settingsDoc.faults.refillFaultReason) {
    await upsertSettings({
      faults: {
        isRefillWatchdogFault: false,
        refillFaultReason: undefined,
      },
    });
    changed = true;
  }

  const cachedAlerts = getCachedAlerts();
  const hasActiveTankAlert = cachedAlerts.some(
    a => a.active && (TANK_ALERT_IDS.includes(a.id) || a.code === 'REFILL_WATCHDOG')
  );
  if (hasActiveTankAlert) {
    for (const id of TANK_ALERT_IDS) {
      await resolveAlertsInDb({ alertId: id, resolvedLabel: 'Tank Monitoring Disabled' });
    }
    changed = true;
  }

  return changed;
}

/**
 * Single Source of Truth for Tank Refill Watchdog evaluation on the server.
 * Uses exact saved watchdogWindowSec (e.g. 10s when set to 10 sec).
 */
export async function evaluateTankRefillWatchdog(
  runtime: EspRuntimeState,
  settingsDoc: PersistedSettingsDoc,
  now: number
): Promise<{ stateChanged: boolean; faultTriggered: boolean }> {
  const hw = settingsDoc.hardwareSettings;
  if (!hw.tankMonitoringEnabled) {
    const cleared = await clearTankFaultsWhenDisabled(runtime, settingsDoc);
    return { stateChanged: cleared, faultTriggered: false };
  }

  const rawDist = runtime.rawTankDistanceCm ?? runtime.rawTelemetry?.tankDistanceCm ?? null;
  const tankCalc = computeRuntimeTankMetrics(rawDist, hw);
  const currentPct = tankCalc.tankLevelPct ?? 0;

  if (
    runtime.actuatorCommands.refillMotor === 'ON' &&
    hw.refillWatchdogEnabled &&
    runtime.refillStartSnapshot &&
    tankCalc.hasReading &&
    !tankCalc.tankSensorFault
  ) {
    const windowSec = resolveTankRefillWatchdogWindowSec(hw);
    const elapsedSec = (now - runtime.refillStartSnapshot.startTimeMs) / 1000;
    const gainPct = currentPct - runtime.refillStartSnapshot.startPct;
    const minGainPct = hw.refillWatchdogMinGainPct ?? 5;

    if (elapsedSec >= windowSec && gainPct < minGainPct) {
      const windowLabel =
        windowSec < 60
          ? `${windowSec} sec`
          : `${Number((windowSec / 60).toFixed(1))} min`;
      console.warn(
        `[WATCHDOG] Tank Refill Fault: Gained ${gainPct.toFixed(1)}% in ${elapsedSec.toFixed(1)}s (window ${windowLabel}).`
      );
      runtime.actuatorCommands.refillMotor = 'OFF';
      runtime.isRefillLatched = false;
      runtime.refillStartSnapshot = null;
      const reason = `Refill Pipeline Issue: Tank did not gain ${minGainPct}% in ${windowLabel} — check supply line/motor`;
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
      return { stateChanged: true, faultTriggered: true };
    }
  }

  return { stateChanged: false, faultTriggered: false };
}

/**
 * Runs 2-phase irrigation evaluation on server, preserving 5-second pump priming grace
 * on OFF -> ON transitions and server-side Safety 4 Low-Flow Latching.
 */
export function runServerIrrigationEvaluation(
  runtime: EspRuntimeState,
  settingsDoc: PersistedSettingsDoc,
  now: number,
  options?: {
    zonesOverride?: ZoneConfig[];
    rainDetected?: boolean;
    flowRateLpm?: number;
    rawDist?: number | null;
    elapsedSecondsSinceLastEval?: number;
  }
) {
  const hw = settingsDoc.hardwareSettings;
  const faults = settingsDoc.faults;
  const rawDist = options?.rawDist !== undefined ? options.rawDist : runtime.rawTankDistanceCm;
  const tankCalc = computeRuntimeTankMetrics(rawDist, hw);
  const rainDetected = options?.rainDetected ?? Boolean(runtime.rawTelemetry?.rainDetected);
  const flowRateLpm = Math.max(0, options?.flowRateLpm ?? Number(runtime.rawTelemetry?.flowRateLpm ?? 0));
  const dtSec = Math.max(0, options?.elapsedSecondsSinceLastEval ?? 0);

  // Advance zone-level timers (Manual expiration, Semi-Auto schedule, Safety 5 Watchdog timer)
  let zonesChanged = false;
  let manualJustExpired = false;
  let workingZones = (options?.zonesOverride || settingsDoc.zones).map(z => ({ ...z }));

  workingZones = workingZones.map(z => {
    if (z.isDeleted) return z;

    // 1. Manual countdown expiration check
    if (z.mode === 'MANUAL' && z.isManualWateringActive) {
      let endsAt = z.manualEndsAtMs ?? null;
      if (!endsAt) {
        const remSec = z.manualTimeRemainingSeconds ?? (z.maxManualRuntimeMinutes || 15) * 60;
        endsAt = now + remSec * 1000;
        z.manualEndsAtMs = endsAt;
        zonesChanged = true;
      }
      const rem = Math.max(0, Math.ceil((endsAt - now) / 1000));
      if (rem <= 0) {
        z.isManualWateringActive = false;
        z.manualTimeRemainingSeconds = 0;
        z.manualEndsAtMs = null;
        z.valveState = 'CLOSED';
        manualJustExpired = true;
        zonesChanged = true;
      } else if (z.manualTimeRemainingSeconds !== rem) {
        z.manualTimeRemainingSeconds = rem;
        zonesChanged = true;
      }
    }

    // 2. Semi-Auto cyclic evaluation (opens for runtimeMinutes every cycleIntervalHours)
    if (z.mode === 'SEMI-AUTO' && z.enabled) {
      const intervalMs = Math.max(60_000, (z.cycleIntervalHours || 6) * 3600 * 1000);
      const runMs = Math.max(1_000, (z.runtimeMinutes || 10) * 60 * 1000);
      if (!z.semiAutoLastCycleMs) {
        z.semiAutoLastCycleMs = now;
        z.valveState = 'OPEN';
        zonesChanged = true;
      } else {
        const elapsedInCycle = now - z.semiAutoLastCycleMs;
        if (elapsedInCycle >= intervalMs) {
          z.semiAutoLastCycleMs = now;
          z.valveState = 'OPEN';
          zonesChanged = true;
        } else if (elapsedInCycle >= runMs && z.valveState === 'OPEN') {
          z.valveState = 'CLOSED';
          zonesChanged = true;
        } else if (elapsedInCycle < runMs && z.valveState !== 'OPEN') {
          z.valveState = 'OPEN';
          zonesChanged = true;
        }
      }
    }

    // 3. Watchdog timer progression when valve was actively OPEN and pump ON
    if (dtSec > 0) {
      if (z.valveState === 'OPEN' && runtime.actuatorCommands.mainPump === 'ON') {
        z.watchdogTimerSeconds = (z.watchdogTimerSeconds ?? 0) + dtSec;
        if (z.moistureAtWateringStart === undefined && z.currentAvgMoisture !== null) {
          z.moistureAtWateringStart = z.currentAvgMoisture;
        }
      } else {
        z.watchdogTimerSeconds = 0;
        z.moistureAtWateringStart = undefined;
      }
    }

    return z;
  });

  if (manualJustExpired) {
    workingZones = workingZones.map(z => ({
      ...z,
      isPreemptedByManual: false,
      preemptedByZoneName: undefined,
    }));
  }

  const tankCurrentPct = hw.tankMonitoringEnabled
    ? tankCalc.hasReading
      ? tankCalc.tankSensorFault
        ? 0
        : (tankCalc.tankLevelPct ?? 0)
      : 50 // Nominal safe default before first ultrasonic reading arrives
    : 100;

  const refillMotorState = runtime.actuatorCommands.refillMotor === 'ON' ? 'REFILLING' : 'IDLE';
  const wasMainPumpOn = !settingsDoc.simulationMode && runtime.actuatorCommands.mainPump === 'ON';

  const baseInput = {
    zones: workingZones,
    tankCurrentPct,
    rainDetected,
    hardwareSettings: hw,
    isDemoMode: false,
    realHardwareFlowRateLpm: flowRateLpm,
    refillMotorState: refillMotorState as 'REFILLING' | 'IDLE',
    lowLevelTimerRemainingSeconds: runtime.lowLevelTimerRemainingSeconds,
    fullLevelTimerRemainingSeconds: runtime.fullLevelTimerRemainingSeconds,
    rawTankDistanceCm: rawDist === null || rawDist === undefined ? undefined : rawDist,
    tankSensorFault: tankCalc.tankSensorFault,
    lowFlowLockout: Boolean(faults.lowFlowLockout),
    lowFlowLockoutReason: faults.lowFlowLockoutReason,
  };

  // Phase A: Determine if pump wants to start (skipping new Safety 4 trip on transition tick)
  const phaseA = evaluateSystemState({
    ...baseInput,
    skipLowFlowCheck: !faults.lowFlowLockout,
  });

  if (!settingsDoc.simulationMode) {
    if (phaseA.telemetry.isMainPumpActive && !wasMainPumpOn && !faults.lowFlowLockout) {
      // Transition OFF -> ON: start 5-second startup priming grace window
      runtime.pumpStartedAtMs = now;
    } else if (!phaseA.telemetry.isMainPumpActive) {
      runtime.pumpStartedAtMs = null;
    }
  } else {
    runtime.pumpStartedAtMs = null;
  }

  const isPumpInPrimingGrace =
    runtime.pumpStartedAtMs !== null && now - runtime.pumpStartedAtMs < 5000;

  // Phase B: Final evaluation including Safety 4 check after 5-second grace
  const finalEval = evaluateSystemState({
    ...baseInput,
    isPumpInPrimingGrace,
  });

  let updatedFaults: PersistedFaultState = { ...faults };
  let faultsChanged = false;

  if (!settingsDoc.simulationMode && finalEval.telemetry.lowFlowLockout && !faults.lowFlowLockout) {
    updatedFaults = {
      ...updatedFaults,
      lowFlowLockout: true,
      lowFlowLockoutReason: finalEval.telemetry.lowFlowLockoutReason,
      lowFlowTriggeredAtMs: now,
    };
    runtime.pumpStartedAtMs = null;
    faultsChanged = true;
  }

  // Update actuator commands & dynamic pins (preserve Demo Mode LIVE relay commands when active)
  if (!(settingsDoc.simulationMode && runtime.demoRelaysLive)) {
    runtime.actuatorCommands = {
      mainPump: finalEval.telemetry.mainPumpState,
      refillMotor: runtime.actuatorCommands.refillMotor,
      valves: extractValveCommands(finalEval.zones, false),
    };
  }
  runtime.pins = extractDynamicPins(hw, finalEval.zones);

  // Merge critical alerts (including refill watchdog if active)
  const allActiveEvalAlerts: AlertItem[] = [...finalEval.alerts];
  if (updatedFaults.isRefillWatchdogFault) {
    allActiveEvalAlerts.unshift({
      id: 'alt-refill-watchdog-fault',
      code: 'REFILL_WATCHDOG',
      timestamp: 'Just now',
      severity: 'critical',
      title: 'Tank Refill Pipeline Issue Detected',
      description:
        updatedFaults.refillFaultReason ||
        'Refill Pipeline Issue: Tank did not gain required level in time — check supply line/motor',
      active: true,
    });
  }

  // Check if any zone watchdog changed
  for (let i = 0; i < finalEval.zones.length; i++) {
    const prevZ = settingsDoc.zones[i];
    const nextZ = finalEval.zones[i];
    if (
      prevZ &&
      (prevZ.isWatchdogLocked !== nextZ.isWatchdogLocked ||
        prevZ.valveState !== nextZ.valveState ||
        prevZ.currentAvgMoisture !== nextZ.currentAvgMoisture)
    ) {
      zonesChanged = true;
    }
  }

  return {
    finalEval,
    tankCalc,
    isPumpInPrimingGrace: finalEval.telemetry.isMainPumpActive && isPumpInPrimingGrace,
    updatedFaults,
    faultsChanged,
    zonesChanged,
    allActiveEvalAlerts,
  };
}

/**
 * Full 24/7 ESP32 telemetry sync handler invoked by POST /api/esp32/sync.
 */
export async function processEsp32Sync(
  runtime: EspRuntimeState,
  payload: { deviceId: string; token: string; telemetry?: any },
  now = Date.now()
) {
  const { deviceId, telemetry } = payload;
  let settingsDoc = getPersistedSettings();
  const hw = settingsDoc.hardwareSettings;

  const elapsedSec =
    runtime.lastServerEvalMs > 0
      ? Math.max(0, Math.round((now - runtime.lastServerEvalMs) / 1000))
      : 0;
  runtime.lastServerEvalMs = now;

  runtime.deviceId = deviceId;
  runtime.lastHeartbeat = now;
  runtime.isOnline = true;

  const rawTankDist =
    telemetry?.tankDistanceCm !== undefined
      ? Number(telemetry.tankDistanceCm)
      : telemetry?.rawTankDistanceCm !== undefined
      ? Number(telemetry.rawTankDistanceCm)
      : -1.0;

  runtime.rawTankDistanceCm = rawTankDist;
  const tankCalc = computeRuntimeTankMetrics(rawTankDist, hw);
  runtime.tankSensorFault = hw.tankMonitoringEnabled ? tankCalc.tankSensorFault : false;

  if (telemetry) {
    runtime.rawTelemetry = {
      ...telemetry,
      rainDetected: Boolean(telemetry.rainDetected),
      flowRateLpm: Math.max(0, Number(telemetry.flowRateLpm ?? 0)),
      rawTankDistanceCm: rawTankDist,
      tankDistanceCm: rawTankDist,
      probes: Array.isArray(telemetry.probes) ? telemetry.probes : [],
    };
  }

  // 0% / 100% Tank Latching & Sub-Minute Delay Timers (only when Tank Monitoring is ON)
  if (!hw.tankMonitoringEnabled) {
    await clearTankFaultsWhenDisabled(runtime, settingsDoc);
  } else if (!tankCalc.tankSensorFault && tankCalc.tankLevelPct !== null) {
    const tankPercent = tankCalc.tankLevelPct;
    const isFullTrigger = Math.round(tankPercent) >= 100 || tankPercent >= 99.5;
    const isLowTrigger = Math.round(tankPercent) <= 0 || tankPercent <= 0.5;

    if (isFullTrigger) {
      if (runtime.isRefillLatched || runtime.actuatorCommands.refillMotor === 'ON') {
        if (hw.fullLevelDelayEnabled) {
          if (runtime.fullLevelTimerRemainingSeconds === null) {
            runtime.fullLevelTimerRemainingSeconds = Math.max(
              1,
              Math.min(59, hw.fullLevelDelaySeconds || 10)
            );
          }
        } else {
          runtime.isRefillLatched = false;
          runtime.actuatorCommands.refillMotor = 'OFF';
          runtime.refillStartSnapshot = null;
          runtime.fullLevelTimerRemainingSeconds = null;
        }
      }
    } else if (isLowTrigger) {
      if (
        !runtime.isRefillLatched &&
        runtime.actuatorCommands.refillMotor !== 'ON' &&
        !settingsDoc.faults.isRefillWatchdogFault
      ) {
        if (hw.lowLevelDelayEnabled) {
          if (runtime.lowLevelTimerRemainingSeconds === null) {
            runtime.lowLevelTimerRemainingSeconds = Math.max(
              1,
              Math.min(59, hw.lowLevelDelaySeconds || 10)
            );
          }
        } else {
          runtime.isRefillLatched = true;
          runtime.actuatorCommands.refillMotor = 'ON';
          runtime.actuatorCommands.mainPump = 'OFF';
          runtime.refillStartSnapshot = { startPct: tankPercent, startTimeMs: now };
          runtime.lowLevelTimerRemainingSeconds = null;
        }
      }
    }
  }

  // Evaluate Tank Refill Watchdog strictly in serverEngine using exact saved window seconds
  await evaluateTankRefillWatchdog(runtime, getPersistedSettings(), now);
  settingsDoc = getPersistedSettings();

  // Lookup calibrated probe ADC bounds from saved zones in MongoDB
  const incomingRawProbes: { pin: number; rawAdc: number; dryAdc?: number; wetAdc?: number }[] =
    Array.isArray(telemetry?.probes) ? telemetry.probes : [];

  const zoneProbeCalMap = new Map<number, { dryAdc: number; wetAdc: number }>();
  for (const z of settingsDoc.zones) {
    if (z.isDeleted) continue;
    for (const p of z.probes) {
      if (p.pin) {
        zoneProbeCalMap.set(p.pin, {
          dryAdc: p.dryAdc || DEFAULT_SOIL_DRY_ADC,
          wetAdc: p.wetAdc || DEFAULT_SOIL_WET_ADC,
        });
      }
    }
  }

  const mappedProbes = incomingRawProbes.map(p => {
    const cal = zoneProbeCalMap.get(Number(p.pin));
    const dryAdc = cal?.dryAdc ?? p.dryAdc ?? DEFAULT_SOIL_DRY_ADC;
    const wetAdc = cal?.wetAdc ?? p.wetAdc ?? DEFAULT_SOIL_WET_ADC;
    const rawAdc = Number(p.rawAdc);
    const isAbnormal = isAdcReadingAbnormal(rawAdc);
    const moisturePct = isAbnormal ? 0 : calculateMoisturePct(rawAdc, dryAdc, wetAdc);
    return {
      pin: Number(p.pin),
      rawAdc,
      moisturePct,
      fault: isAbnormal,
      dryAdc,
      wetAdc,
    };
  });

  // Apply mapped probes to saved zones and recompute currentAvgMoisture
  let probesUpdated = false;
  const zonesWithTelemetry = settingsDoc.zones.map(z => {
    if (z.isDeleted || mappedProbes.length === 0) return z;
    let zModified = false;
    const updatedProbes = z.probes.map(p => {
      const inc = mappedProbes.find(mp => mp.pin === p.pin);
      if (!inc) return p;
      zModified = true;
      probesUpdated = true;
      return {
        ...p,
        currentRawAdc: inc.rawAdc,
        currentMoisture: inc.moisturePct,
        status: inc.fault ? ('abnormal' as const) : ('active' as const),
      };
    });
    if (!zModified) return z;
    const avg = computeHealthyProbeAverage(updatedProbes, hw.userBlockedPins);
    return {
      ...z,
      probes: updatedProbes,
      currentAvgMoisture: avg,
    };
  });

  // Evaluate full irrigation state using server-side 24/7 engine
  const evalResult = runServerIrrigationEvaluation(runtime, settingsDoc, now, {
    zonesOverride: zonesWithTelemetry,
    rainDetected: Boolean(telemetry?.rainDetected),
    flowRateLpm: Math.max(0, Number(telemetry?.flowRateLpm ?? 0)),
    rawDist: rawTankDist,
    elapsedSecondsSinceLastEval: elapsedSec,
  });

  // Persist changes to MongoDB settings if fault latch or zone state updated
  if (evalResult.faultsChanged || evalResult.zonesChanged || probesUpdated) {
    await upsertSettings({
      zones: evalResult.finalEval.zones,
      faults: evalResult.updatedFaults,
    });
  }

  // Persist active/resolved alerts to MongoDB alerts collection (real hardware mode)
  let persistedAlerts = getCachedAlerts();
  if (!settingsDoc.simulationMode) {
    persistedAlerts = await syncSystemAlertsToDb(evalResult.allActiveEvalAlerts);
  }

  const effectiveCommands = getEffectiveCommands(
    runtime,
    settingsDoc.simulationMode,
    evalResult.finalEval.zones
  );
  const effectiveRefillState = effectiveCommands.refillMotor === 'ON' ? 'REFILLING' : 'IDLE';

  // Log telemetry to MongoDB history only when Demo Mode is OFF, loggingPaused is false,
  // and at least loggingIntervalSec (default 5s) has passed since last saved record.
  const intervalMs = Math.max(1, Number(hw.loggingIntervalSec ?? 5)) * 1000;
  let historyPoint: TelemetryHistoryPoint | null = null;
  if (
    !settingsDoc.simulationMode &&
    !hw.loggingPaused &&
    now - runtime.lastHistorySavedMs >= intervalMs
  ) {
    runtime.lastHistorySavedMs = now;
    historyPoint = await appendHistoryRecord({
      timestamp: now,
      recordedAt: new Date(now).toISOString(),
      deviceId,
      rainDetected: Boolean(telemetry?.rainDetected),
      flowRateLpm: Math.max(0, Number(telemetry?.flowRateLpm ?? 0)),
      rawTankDistanceCm: rawTankDist,
      tankLevelPct: tankCalc.tankLevelPct,
      tankVolumeLiters: tankCalc.tankVolumeLiters,
      tankSensorFault: tankCalc.tankSensorFault,
      mainPumpState: effectiveCommands.mainPump,
      refillMotorState: effectiveRefillState,
      valves: effectiveCommands.valves,
      zones: evalResult.finalEval.zones
        .filter(z => !z.isDeleted)
        .map(z => ({
          id: z.id,
          name: z.name,
          mode: z.mode,
          avgMoisture: z.currentAvgMoisture,
          valveState: z.valveState,
          flowRateLpm: z.zoneFlowRate,
        })),
      probes: mappedProbes.map(mp => ({
        pin: mp.pin,
        rawAdc: mp.rawAdc,
        moisturePct: mp.moisturePct,
        fault: mp.fault,
      })),
    });
  }

  return {
    now,
    settingsDoc: getPersistedSettings(),
    tankCalc,
    mappedProbes,
    evalResult,
    effectiveCommands,
    effectiveRefillState,
    persistedAlerts,
    historyPoint,
    pins: runtime.pins,
  };
}

/**
 * Clears safety fault latch(es) on server + resolves matching alerts in MongoDB alerts collection.
 */
export async function resetServerSafetyFault(
  runtime: EspRuntimeState,
  body?: { alertId?: string; faultType?: string; zoneId?: string; resetAll?: boolean },
  now = Date.now()
) {
  const settingsDoc = getPersistedSettings();
  const alertId = body?.alertId;
  const faultType = body?.faultType;
  const zoneId = body?.zoneId;
  const isSpecific = Boolean(alertId || faultType || zoneId) && !body?.resetAll;

  const nextFaults: PersistedFaultState = { ...settingsDoc.faults };
  let nextZones = [...settingsDoc.zones];

  const clearLowFlow =
    !isSpecific ||
    faultType === 'low_flow' ||
    alertId === 'alt-low-flow-cutoff';

  const clearRefillWatchdog =
    !isSpecific ||
    faultType === 'refill_watchdog' ||
    alertId === 'alt-refill-watchdog-fault';

  const clearZoneWatchdog =
    !isSpecific ||
    Boolean(zoneId) ||
    faultType === 'zone_watchdog' ||
    Boolean(alertId?.startsWith('alt-wd-'));

  if (clearLowFlow) {
    nextFaults.lowFlowLockout = false;
    nextFaults.lowFlowLockoutReason = undefined;
    nextFaults.lowFlowTriggeredAtMs = null;
    // Reset pump priming grace start so next OFF -> ON gets a clean 5-second grace window
    runtime.pumpStartedAtMs = null;
  }

  if (clearRefillWatchdog) {
    nextFaults.isRefillWatchdogFault = false;
    nextFaults.refillFaultReason = undefined;
    runtime.refillStartSnapshot = null;
  }

  if (clearZoneWatchdog) {
    const targetZoneId = zoneId || (alertId?.startsWith('alt-wd-') ? alertId.replace('alt-wd-', '') : undefined);
    nextZones = nextZones.map(z => {
      if (!targetZoneId || z.id === targetZoneId) {
        return {
          ...z,
          isWatchdogLocked: false,
          isLockedOut: false,
          watchdogFaultReason: undefined,
          watchdogTimerSeconds: 0,
        };
      }
      return z;
    });
  }

  const updatedDoc = await upsertSettings({
    faults: nextFaults,
    zones: nextZones,
  });

  const alertsAfterReset = await resolveAlertsInDb(
    isSpecific && alertId
      ? { alertId }
      : isSpecific && zoneId
      ? { zoneId }
      : { resolvedLabel: `Reset via Dashboard (${new Date(now).toLocaleTimeString()})` }
  );

  // Immediately recompute server commands so if pump resumes, 5s startup grace begins cleanly
  const evalResult = runServerIrrigationEvaluation(runtime, updatedDoc, now);
  if (evalResult.zonesChanged) {
    await upsertSettings({ zones: evalResult.finalEval.zones });
  }

  return {
    settingsDoc: getPersistedSettings(),
    faults: updatedDoc.faults,
    alerts: alertsAfterReset,
    commands: getEffectiveCommands(runtime, updatedDoc.simulationMode, evalResult.finalEval.zones),
    pins: runtime.pins,
  };
}
