import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  AlertItem,
  HardwareSettings,
  IrrigationSession,
  MongoStatusInfo,
  SystemTelemetry,
  TelemetryHistoryPoint,
  ZoneConfig,
  ZoneMode,
} from '../types/swift';
import {
  evaluateSystemState,
} from '../utils/safetyRules';
import { calculateMoisturePct, isAdcReadingAbnormal } from '../utils/hardwarePins';
import {
  DEFAULT_HARDWARE_SETTINGS,
  DEFAULT_IRRIGATION_SESSIONS,
  DEFAULT_ZONES,
} from '../utils/defaults';

export type PageId =
  | 'dashboard'
  | 'history'
  | 'analytics'
  | 'notifications'
  | 'settings'
  | 'alert-history'
  | 'ai-assistant'
  | 'account';

interface SwiftContextType {
  activePage: PageId;
  setActivePage: (page: PageId) => void;
  zones: ZoneConfig[];
  activeZones: ZoneConfig[];
  hardwareSettings: HardwareSettings;
  telemetry: SystemTelemetry;
  irrigationSessions: IrrigationSession[];
  telemetryHistory: TelemetryHistoryPoint[];
  refreshHistory: () => Promise<void>;
  mongoStatus: MongoStatusInfo;
  alerts: AlertItem[];
  activeAlerts: AlertItem[];

  // Zone actions
  setZoneMode: (zoneId: string, mode: ZoneMode) => void;
  toggleZonePower: (zoneId: string) => void;
  resetZoneFault: (zoneId: string) => void;
  saveZone: (zone: ZoneConfig) => void;
  deleteZone: (zoneId: string) => void;
  startManualWatering: (zoneId: string, durationMinutes?: number) => void;
  stopManualWatering: (zoneId: string) => void;
  setZoneMoisture: (zoneId: string, moisture: number) => void;

  // Simulation & Hardware actions
  simulationMode: boolean;
  toggleSimulationMode: () => void;
  demoHardwareRelaysLive: boolean;
  toggleDemoHardwareRelays: () => void;
  serverInfo: { ip: string; port: number; syncUrl: string };
  toggleRainSimulation: () => void;
  setTankLevelPct: (pct: number) => void;
  togglePumpSimulation: () => void;
  refillMotorState: 'REFILLING' | 'IDLE';
  toggleRefillMotor: () => void;
  triggerWatchdogSim: (zoneId: string) => void;
  fastForwardTimer: (seconds: number) => void;
  setPollingFrequency: (freq: number) => void;
  syncNow: () => void;
  blockPin: (pin: number, purpose: string) => void;
  unblockPin: (pin: number) => void;
  updateHardwareSettings: (settings: Partial<HardwareSettings>) => void;
  resolveAlert: (alertId: string) => void;
  clearAllAlerts: () => void;

  // Safety 4 & Tank Refill Watchdog Fault Reset
  lowFlowLockout: boolean;
  lowFlowLockoutReason?: string;
  isRefillWatchdogFault: boolean;
  refillFaultReason?: string;
  resetRefillWatchdogFault: () => void;
  resetSafetyFault: (opts?: { alertId?: string; faultType?: string; zoneId?: string; resetAll?: boolean }) => Promise<void>;

  // Expanded Simulation Bench
  simulatedFlowRateLpm?: number;
  realHardwareFlowRateLpm?: number;
  rawTankDistanceCm: number;
  tankSensorFault: boolean;
  setRawTankDistance: (distCm: number) => void;
  setSimulatedFlowRate: (flowRateLpm: number | undefined) => void;
  setProbeMoisture: (zoneId: string, probeIdOrPin: string | number, moisture: number) => void;
  disconnectProbeSim: (zoneId: string, probeIdOrPin: string | number) => void;
  injectDeadLineSim: (zoneId: string) => void;
  triggerLowFlowSim: () => void;
  resetSimulations: () => void;
}

const initialSettings: HardwareSettings = DEFAULT_HARDWARE_SETTINGS;

function getInitialHardwareSettings(): HardwareSettings {
  if (typeof window !== 'undefined') {
    try {
      const cached = localStorage.getItem('swift_tank_settings');
      if (cached) {
        const parsed = JSON.parse(cached);
        return { ...initialSettings, ...parsed };
      }
    } catch {}
  }
  return initialSettings;
}

const initialZones: ZoneConfig[] = DEFAULT_ZONES;
const initialSessions: IrrigationSession[] = DEFAULT_IRRIGATION_SESSIONS;

const SwiftContext = createContext<SwiftContextType | null>(null);

export const SwiftProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [rawZones, setRawZones] = useState<ZoneConfig[]>(initialZones);
  const [tankLevelPct, setTankLevelPctState] = useState<number>(56.7);
  const [rawTankDistanceCm, setRawTankDistanceCm] = useState<number>(13.5);
  const [tankSensorFault, setTankSensorFault] = useState<boolean>(false);
  const [rainDetected, setRainDetectedState] = useState<boolean>(false);
  const [hardwareSettings, setHardwareSettings] = useState<HardwareSettings>(getInitialHardwareSettings);
  const [simulateWatchdogZoneId, setSimulateWatchdogZoneId] = useState<string | undefined>(undefined);
  const [irrigationSessions, setIrrigationSessions] = useState<IrrigationSession[]>(initialSessions);
  const [telemetryHistory, setTelemetryHistory] = useState<TelemetryHistoryPoint[]>([]);
  const [mongoStatus, setMongoStatus] = useState<MongoStatusInfo>({
    connected: false,
    configured: false,
    dbStatus: 'local',
    database: 'swift_irrigation',
    lastError: null,
  });
  const [manualAlerts, setManualAlerts] = useState<AlertItem[]>([]);
  const [persistedServerAlerts, setPersistedServerAlerts] = useState<AlertItem[]>([]);

  // Simulation vs real hardware
  const [simulationMode, setSimulationMode] = useState<boolean>(false);
  const [isEsp32HardwareOnline, setIsEsp32HardwareOnline] = useState<boolean>(false);
  const [simulatedFlowRateLpm, setSimulatedFlowRateLpm] = useState<number | undefined>(undefined);
  const [realHardwareFlowRateLpm, setRealHardwareFlowRateLpm] = useState<number>(0.0);
  const [simulateLowFlowPipe, setSimulateLowFlowPipe] = useState<boolean>(false);

  // Server-side Safety 4 Lockout Latch + Tank Refill Watchdog
  const [lowFlowLockout, setLowFlowLockout] = useState<boolean>(false);
  const [lowFlowLockoutReason, setLowFlowLockoutReason] = useState<string | undefined>(undefined);

  // Tank Refill Latching & Delay Timers
  const [refillMotorState, _setRefillMotorState] = useState<'REFILLING' | 'IDLE'>('IDLE');
  const refillMotorRef = useRef<'REFILLING' | 'IDLE'>('IDLE');

  // Tank Refill Watchdog — Pipeline Issue Detection
  const [isRefillWatchdogFault, setIsRefillWatchdogFault] = useState<boolean>(false);
  const [refillFaultReason, setRefillFaultReason] = useState<string | undefined>(undefined);
  const [refillStartSnapshot, setRefillStartSnapshot] = useState<{ startPct: number; startTimeMs: number } | null>(null);

  // Refs for atomic immediate POST /api/settings upserts & stable 1s timer without stale closures
  const hasHydratedRef = useRef<boolean>(false);
  const simulationModeRef = useRef<boolean>(simulationMode);
  simulationModeRef.current = simulationMode;
  const [demoHardwareRelaysLive, setDemoHardwareRelaysLive] = useState<boolean>(false);
  const tankLevelPctRef = useRef<number>(tankLevelPct);
  tankLevelPctRef.current = tankLevelPct;
  const refillStartSnapshotRef = useRef<{ startPct: number; startTimeMs: number } | null>(refillStartSnapshot);
  refillStartSnapshotRef.current = refillStartSnapshot;
  const isRefillWatchdogFaultRef = useRef<boolean>(isRefillWatchdogFault);
  isRefillWatchdogFaultRef.current = isRefillWatchdogFault;
  const tankSensorFaultRef = useRef<boolean>(tankSensorFault);
  tankSensorFaultRef.current = tankSensorFault;

  const persistSettingsToServer = useCallback(
    (patch: {
      hardwareSettings?: Partial<HardwareSettings>;
      zones?: ZoneConfig[];
      zone?: ZoneConfig;
      simulationMode?: boolean;
    }) => {
      if (!hasHydratedRef.current) return;
      fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
        .then(res => (res.ok ? res.json() : null))
        .then(data => {
          if (data?.mongo) setMongoStatus(data.mongo);
        })
        .catch(err => console.warn('Could not POST /api/settings:', err));
    },
    []
  );

  const refreshHistory = useCallback(async () => {
    try {
      const res = await fetch('/api/history');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.history)) {
          setTelemetryHistory(data.history);
        }
      }
    } catch {}
  }, []);

  const setRefillMotorState = useCallback(
    (stateOrFn: 'REFILLING' | 'IDLE' | ((prev: 'REFILLING' | 'IDLE') => 'REFILLING' | 'IDLE')) => {
      _setRefillMotorState(prev => {
        const next = typeof stateOrFn === 'function' ? stateOrFn(prev) : stateOrFn;
        refillMotorRef.current = next;
        return next;
      });
    },
    []
  );
  const [lowLevelTimer, setLowLevelTimer] = useState<number | null>(null);
  const [fullLevelTimer, setFullLevelTimer] = useState<number | null>(null);

  // Hydrate full persistent state from MongoDB via GET /api/state on every load/reload
  useEffect(() => {
    let isMounted = true;
    fetch('/api/state')
      .then(res => res.json())
      .then(data => {
        if (!isMounted || !data) return;
        if (data.mongo) setMongoStatus(data.mongo);
        if (data.serverInfo) setServerInfo(data.serverInfo);

        if (data.settings) {
          if (data.settings.hardwareSettings) {
            const mergedHw = { ...initialSettings, ...data.settings.hardwareSettings };
            setHardwareSettings(mergedHw);
            try {
              localStorage.setItem('swift_tank_settings', JSON.stringify(mergedHw));
            } catch {}
          }
          if (Array.isArray(data.settings.zones) && data.settings.zones.length > 0) {
            setRawZones(data.settings.zones);
          }
          if (data.settings.simulationMode !== undefined) {
            setSimulationMode(Boolean(data.settings.simulationMode));
          }
        }

        if (data.faults) {
          setLowFlowLockout(Boolean(data.faults.lowFlowLockout));
          setLowFlowLockoutReason(data.faults.lowFlowLockoutReason);
          setIsRefillWatchdogFault(Boolean(data.faults.isRefillWatchdogFault));
          setRefillFaultReason(data.faults.refillFaultReason);
        }

        if (Array.isArray(data.alerts)) {
          setPersistedServerAlerts(data.alerts);
        }
        if (Array.isArray(data.history)) {
          setTelemetryHistory(data.history);
        }

        const tel = data.telemetry;
        if (tel) {
          setIsEsp32HardwareOnline(Boolean(tel.realHardwareOnline));
          if (tel.lastHeartbeat || tel.lastSyncTimestamp) {
            setLastSyncTimeMs(tel.lastHeartbeat || tel.lastSyncTimestamp);
          }
          if (tel.rainDetected !== undefined) {
            setRainDetectedState(Boolean(tel.rainDetected));
          }
          if (tel.flowRateLpm !== undefined) {
            setRealHardwareFlowRateLpm(Number(tel.flowRateLpm));
          }
          if (tel.rawTankDistanceCm !== null && tel.rawTankDistanceCm !== undefined) {
            setRawTankDistanceCm(Number(tel.rawTankDistanceCm));
          }
          setTankSensorFault(Boolean(tel.tankSensorFault));
          if (tel.tankLevelPct !== null && tel.tankLevelPct !== undefined) {
            setTankLevelPctState(Number(tel.tankLevelPct));
          }
          if (tel.refillMotorState) {
            setRefillMotorState(tel.refillMotorState);
          }
          if (tel.lowLevelTimerRemainingSeconds !== undefined) {
            setLowLevelTimer(tel.lowLevelTimerRemainingSeconds);
          }
          if (tel.fullLevelTimerRemainingSeconds !== undefined) {
            setFullLevelTimer(tel.fullLevelTimerRemainingSeconds);
          }
        }
        hasHydratedRef.current = true;
      })
      .catch(err => {
        console.warn('Could not fetch /api/state:', err);
        hasHydratedRef.current = true;
      });

    return () => {
      isMounted = false;
    };
  }, [setRefillMotorState]);

  const resetSafetyFault = useCallback(
    async (opts?: { alertId?: string; faultType?: string; zoneId?: string; resetAll?: boolean }) => {
      const clearLowFlow =
        !opts?.alertId ||
        opts.resetAll ||
        opts.faultType === 'low_flow' ||
        opts.alertId === 'alt-low-flow-cutoff';

      const clearRefill =
        !opts?.alertId ||
        opts.resetAll ||
        opts.faultType === 'refill_watchdog' ||
        opts.alertId === 'alt-refill-watchdog-fault';

      if (clearLowFlow) {
        setSimulateLowFlowPipe(false);
        setSimulatedFlowRateLpm(undefined);
        setLowFlowLockout(false);
        setLowFlowLockoutReason(undefined);
        // Restart 5s startup grace if pump starts cleanly
        wasPumpActiveRef.current = false;
        pumpGraceCountdownRef.current = 5;
        setPumpGraceCountdown(5);
      }

      if (clearRefill) {
        setIsRefillWatchdogFault(false);
        setRefillFaultReason(undefined);
        setRefillStartSnapshot(null);
      }

      if (opts?.alertId) {
        setManualAlerts(prev =>
          prev.map(a => (a.id === opts.alertId ? { ...a, active: false, resolvedAt: 'Reset' } : a))
        );
      }

      try {
        const res = await fetch('/api/faults/reset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(opts || { resetAll: true }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.faults) {
            setLowFlowLockout(Boolean(data.faults.lowFlowLockout));
            setLowFlowLockoutReason(data.faults.lowFlowLockoutReason);
            setIsRefillWatchdogFault(Boolean(data.faults.isRefillWatchdogFault));
            setRefillFaultReason(data.faults.refillFaultReason);
          }
          if (Array.isArray(data.alerts)) {
            setPersistedServerAlerts(data.alerts);
          }
          if (Array.isArray(data.zones) && !simulationModeRef.current) {
            setRawZones(data.zones);
          }
        }
      } catch (err) {
        console.warn('Could not POST /api/faults/reset:', err);
      }
    },
    []
  );

  const resetRefillWatchdogFault = useCallback(() => {
    resetSafetyFault({ alertId: 'alt-refill-watchdog-fault', faultType: 'refill_watchdog' });
  }, [resetSafetyFault]);

  // Low-Flow Guard 5-Second Startup Grace Window (Safety 4)
  const [pumpGraceCountdown, setPumpGraceCountdown] = useState<number>(0);
  const pumpGraceCountdownRef = useRef<number>(0);
  const wasPumpActiveRef = useRef<boolean>(false);

  // Sync timing
  const [lastSyncTimeMs, setLastSyncTimeMs] = useState<number>(Date.now());
  const [currentTimeMs, setCurrentTimeMs] = useState<number>(Date.now());
  const [pollingFrequencySec, setPollingFrequencySec] = useState<number>(2);

  const [serverInfo, setServerInfo] = useState<{ ip: string; port: number; syncUrl: string }>({
    ip: '10.0.14.33',
    port: 3000,
    syncUrl: 'http://10.0.14.33:3000/api/esp32/sync',
  });

  // Centralized evaluation pipeline (Single Source of Truth)
  const systemEvaluation = useMemo(() => {
    return evaluateSystemState({
      zones: rawZones,
      tankCurrentPct: tankSensorFault ? 0 : tankLevelPct,
      rainDetected,
      hardwareSettings,
      simulateWatchdogZoneId,
      simulatedFlowRateLpm,
      simulateLowFlowPipe,
      isDemoMode: simulationMode,
      realHardwareFlowRateLpm,
      refillMotorState,
      lowLevelTimerRemainingSeconds: lowLevelTimer,
      fullLevelTimerRemainingSeconds: fullLevelTimer,
      rawTankDistanceCm,
      tankSensorFault,
      isPumpInPrimingGrace: pumpGraceCountdown > 0,
      lowFlowLockout: !simulationMode ? lowFlowLockout : undefined,
      lowFlowLockoutReason: !simulationMode ? lowFlowLockoutReason : undefined,
    });
  }, [
    rawZones,
    tankLevelPct,
    tankSensorFault,
    rawTankDistanceCm,
    rainDetected,
    hardwareSettings,
    simulateWatchdogZoneId,
    simulatedFlowRateLpm,
    simulateLowFlowPipe,
    simulationMode,
    realHardwareFlowRateLpm,
    refillMotorState,
    lowLevelTimer,
    fullLevelTimer,
    pumpGraceCountdown,
    lowFlowLockout,
    lowFlowLockoutReason,
  ]);

  const zones = systemEvaluation.zones;
  const activeZones = zones.filter(z => !z.isDeleted);

  // Synchronize dynamic sync string (Section 3C: Math.max(0, Math.floor((Date.now() - lastSyncTimestamp) / 1000)))
  const secondsSinceSync = Math.max(0, Math.floor((currentTimeMs - lastSyncTimeMs) / 1000));
  const syncDisplayString = `Sync: ${secondsSinceSync} sec ago`;

  // Reactive Derived Telemetry
  const telemetry: SystemTelemetry = useMemo(() => {
    const isOnline = simulationMode ? true : isEsp32HardwareOnline;
    const emptyDist = hardwareSettings.emptyDistanceCm || 24.1;
    const fullDist = hardwareSettings.fullDistanceCm || 5.4;

    // Tank distance: use rawTankDistanceCm if valid (> 0), else calculate from percentage
    const tankDistanceCm = rawTankDistanceCm > 0
      ? Number(rawTankDistanceCm.toFixed(1))
      : Number((emptyDist - (tankLevelPct / 100) * (emptyDist - fullDist)).toFixed(1));

    // Volume calculation clamped strictly to [0, tankCapacityLiters]
    const rawLiters = (tankLevelPct / 100) * hardwareSettings.tankCapacityLiters;
    const tankLiters = Math.max(0, Math.min(hardwareSettings.tankCapacityLiters, rawLiters));

    return {
      isEsp32Connected: isOnline,
      isWifiConnected: isOnline,
      lastSyncTimestamp: isOnline ? syncDisplayString : (simulationMode ? 'Demo Active' : 'Disconnected'),
      lastSyncTimeMs,
      pollingFrequencySec,
      rainDetected,
      isMainPumpActive: systemEvaluation.telemetry.isMainPumpActive,
      mainPumpState: systemEvaluation.telemetry.mainPumpState,
      isPumpInPrimingGrace: systemEvaluation.telemetry.isPumpInPrimingGrace,
      systemFlowRateLpm: systemEvaluation.telemetry.systemFlowRateLpm,
      refillMotorState,
      isRefillMotorActive: refillMotorState === 'REFILLING',
      lowLevelTimerRemainingSeconds: lowLevelTimer,
      fullLevelTimerRemainingSeconds: fullLevelTimer,
      tankCurrentVolumeLiters: tankLiters,
      tankCurrentPct: tankSensorFault ? 0 : tankLevelPct,
      tankDistanceCm,
      rawTankDistanceCm,
      tankSensorFault,
      tankLockoutActive: systemEvaluation.telemetry.tankLockoutActive,
      tankLockoutMessage: systemEvaluation.telemetry.tankLockoutMessage,
      isRefillWatchdogFault,
      refillFaultReason,
      lowFlowLockout: systemEvaluation.telemetry.lowFlowLockout ?? lowFlowLockout,
      lowFlowLockoutReason: systemEvaluation.telemetry.lowFlowLockoutReason ?? lowFlowLockoutReason,
      rainLockoutActive: systemEvaluation.telemetry.rainLockoutActive,
      activeOpenValvesCount: systemEvaluation.telemetry.activeOpenValvesCount,
    };
  }, [
    simulationMode,
    isEsp32HardwareOnline,
    syncDisplayString,
    lastSyncTimeMs,
    pollingFrequencySec,
    rainDetected,
    systemEvaluation.telemetry,
    tankLevelPct,
    rawTankDistanceCm,
    tankSensorFault,
    isRefillWatchdogFault,
    refillFaultReason,
    lowFlowLockout,
    lowFlowLockoutReason,
    hardwareSettings.tankCapacityLiters,
    hardwareSettings.emptyDistanceCm,
    hardwareSettings.fullDistanceCm,
    refillMotorState,
    lowLevelTimer,
    fullLevelTimer,
  ]);

  // Combined alerts (Live evaluated + MongoDB persisted alerts + Manual notifications, deduplicated cleanly)
  const alerts: AlertItem[] = useMemo(() => {
    const merged: AlertItem[] = [];
    const seenActiveIds = new Set<string>();

    for (const a of systemEvaluation.alerts) {
      merged.push(a);
      if (a.active) seenActiveIds.add(a.id);
    }

    if (isRefillWatchdogFault && !seenActiveIds.has('alt-refill-watchdog-fault')) {
      merged.unshift({
        id: 'alt-refill-watchdog-fault',
        code: 'REFILL_WATCHDOG',
        timestamp: 'Just now',
        severity: 'critical',
        title: 'Tank Refill Pipeline Issue Detected',
        description: refillFaultReason || 'Refill Pipeline Issue: Tank did not gain required level in time — check supply line/motor',
        active: true,
      });
      seenActiveIds.add('alt-refill-watchdog-fault');
    }

    if (!simulationMode) {
      for (const sa of persistedServerAlerts) {
        if (sa.active && seenActiveIds.has(sa.id)) continue;
        merged.push(sa);
        if (sa.active) seenActiveIds.add(sa.id);
      }
    }

    for (const ma of manualAlerts) {
      if (ma.active && seenActiveIds.has(ma.id)) continue;
      merged.push(ma);
    }

    return merged;
  }, [
    systemEvaluation.alerts,
    persistedServerAlerts,
    manualAlerts,
    isRefillWatchdogFault,
    refillFaultReason,
    simulationMode,
  ]);

  const activeAlerts = alerts.filter(a => a.active);

  // 1-second system heartbeat clock
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTimeMs(Date.now());

      // Demo Sync Heartbeat: Periodically refresh sync timestamp so badge never freezes
      if (simulationMode) {
        setLastSyncTimeMs(prevSync => {
          const now = Date.now();
          if (now - prevSync >= pollingFrequencySec * 1000) {
            return now;
          }
          return prevSync;
        });
      }

      // Safety 4: Decrement Low-Flow 5-second startup grace countdown
      if (pumpGraceCountdownRef.current > 0) {
        pumpGraceCountdownRef.current -= 1;
        setPumpGraceCountdown(pumpGraceCountdownRef.current);
      }

      // Decrement manual countdown timers & advance watchdog timers
      setRawZones(prev => {
        let changed = false;
        let manualJustExpired = false;
        const isMainPumpActive = systemEvaluation.telemetry.isMainPumpActive;

        const next = prev.map(z => {
          let updated = { ...z };
          // Safety 5 Watchdog Pause Guard: Only increment while pump is ON and valve is OPEN
          if (z.valveState === 'OPEN' && isMainPumpActive) {
            changed = true;
            updated.watchdogTimerSeconds = (updated.watchdogTimerSeconds ?? 0) + 1;
            if (updated.moistureAtWateringStart === undefined) {
              updated.moistureAtWateringStart = updated.currentAvgMoisture ?? undefined;
            }
          } else if (z.valveState === 'CLOSED' || !isMainPumpActive) {
            // Pause/reset whenever watering stops for Tank Refill, Rain Cutoff, or Manual Preemption
            if (updated.watchdogTimerSeconds && updated.watchdogTimerSeconds > 0) {
              changed = true;
              updated.watchdogTimerSeconds = 0;
              updated.moistureAtWateringStart = undefined;
            }
          }
          if (z.isManualWateringActive && (z.manualTimeRemainingSeconds ?? 0) > 0) {
            changed = true;
            const remaining = (z.manualTimeRemainingSeconds ?? 0) - 1;
            updated.manualTimeRemainingSeconds = remaining;
            if (remaining <= 0) {
              updated.isManualWateringActive = false;
              updated.valveState = 'CLOSED';
              manualJustExpired = true;
            }
          }
          return updated;
        });

        // If manual watering expired on this tick, clear isPreemptedByManual across all zones!
        if (manualJustExpired) {
          return next.map(z => ({
            ...z,
            isPreemptedByManual: false,
            preemptedByZoneName: undefined,
          }));
        }

        return changed ? next : prev;
      });

      // 0% / 100% Anti-Ripple Sub-Minute Delay Timers (< 60 sec)
      if (!hardwareSettingsRef.current.tankMonitoringEnabled) {
        // Auto-clear tank faults/latches/timers immediately when Tank Monitoring is OFF
        if (refillMotorRef.current !== 'IDLE') setRefillMotorState('IDLE');
        if (isRefillWatchdogFaultRef.current) {
          setIsRefillWatchdogFault(false);
          setRefillFaultReason(undefined);
        }
        if (tankSensorFaultRef.current) setTankSensorFault(false);
        setLowLevelTimer(null);
        setFullLevelTimer(null);
        setRefillStartSnapshot(null);
      }

      if (hardwareSettingsRef.current.tankMonitoringEnabled) {
        const hwNow = hardwareSettingsRef.current;
        const curPct = tankLevelPctRef.current;

        // Immediate check: If tank is full and delay timer is disabled, ensure refill motor is stopped immediately
        const isCurrentlyFull = Math.round(curPct) >= 100 || curPct >= 99.5;
        if (isCurrentlyFull && !hwNow.fullLevelDelayEnabled && refillMotorRef.current === 'REFILLING') {
          setRefillMotorState('IDLE');
          setFullLevelTimer(null);
          setRefillStartSnapshot(null);
          if (!simulationModeRef.current) {
            fetch('/api/actuator/command', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ refillMotor: 'OFF' }),
            }).catch(() => {});
          }
        }

        // Tank Refill Watchdog in Real Mode is evaluated strictly by serverEngine.ts (SSOT).
        // In Demo Mode (simulationMode), run the configured watchdog using exact seconds.
        const snap = refillStartSnapshotRef.current;
        if (
          simulationModeRef.current &&
          refillMotorRef.current === 'REFILLING' &&
          hwNow.refillWatchdogEnabled &&
          snap &&
          !tankSensorFaultRef.current
        ) {
          const elapsedSec = (Date.now() - snap.startTimeMs) / 1000;
          const windowSec =
            hwNow.refillWatchdogTimeoutSeconds && hwNow.refillWatchdogTimeoutSeconds > 0
              ? hwNow.refillWatchdogTimeoutSeconds
              : Math.max(1, Math.round((hwNow.refillWatchdogTimeoutMinutes || 3) * 60));
          const minGain = hwNow.refillWatchdogMinGainPct ?? 5;
          const gain = curPct - snap.startPct;
          if (elapsedSec >= windowSec && gain < minGain) {
            const windowLabel =
              windowSec < 60 ? `${windowSec} sec` : `${Number((windowSec / 60).toFixed(1))} min`;
            setRefillMotorState('IDLE');
            setIsRefillWatchdogFault(true);
            setRefillFaultReason(
              `Refill Pipeline Issue: Tank did not gain ${minGain}% in ${windowLabel} — check supply line/motor`
            );
            setRefillStartSnapshot(null);
          }
        }

        setLowLevelTimer(prevTimer => {
          if (prevTimer !== null) {
            if (prevTimer <= 1) {
              // Delay elapsed: STOP Irrigation & START Refill Motor if not faulted
              if (!isRefillWatchdogFaultRef.current) {
                setRefillMotorState('REFILLING');
                setRefillStartSnapshot({ startPct: tankLevelPctRef.current, startTimeMs: Date.now() });
                setRawZones(rz =>
                  rz.map(z => ({
                    ...z,
                    valveState: 'CLOSED',
                    isManualWateringActive: false,
                    manualTimeRemainingSeconds: 0,
                  }))
                );
                if (!simulationModeRef.current) {
                  fetch('/api/actuator/command', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ refillMotor: 'ON' }),
                  }).catch(() => {});
                }
              }
              return null;
            }
            return prevTimer - 1;
          }
          return null;
        });

        setFullLevelTimer(prevTimer => {
          if (prevTimer !== null) {
            if (prevTimer <= 1) {
              // Delay elapsed: STOP Refill Motor & unlock Irrigation Pump
              setRefillMotorState('IDLE');
              setRefillStartSnapshot(null);
              if (!simulationModeRef.current) {
                fetch('/api/actuator/command', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ refillMotor: 'OFF' }),
                }).catch(() => {});
              }
              return null;
            }
            return prevTimer - 1;
          }
          return null;
        });
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [setRefillMotorState]);

  // Monitor pump OFF -> ON transition to trigger 5-second startup grace window (Safety 4)
  useEffect(() => {
    const isNowActive = Boolean(systemEvaluation.telemetry.isMainPumpActive);
    if (isNowActive && !wasPumpActiveRef.current) {
      // Pump transitioned from OFF to ON: start 5-second priming grace timer
      setPumpGraceCountdown(5);
      pumpGraceCountdownRef.current = 5;
    } else if (!isNowActive && wasPumpActiveRef.current) {
      setPumpGraceCountdown(0);
      pumpGraceCountdownRef.current = 0;
    }
    wasPumpActiveRef.current = isNowActive;
  }, [systemEvaluation.telemetry.isMainPumpActive]);

  // Sync live Demo Mode pin & simulation state to backend only AFTER hydration completes
  const lastSyncedSimStateRef = useRef<string>('');
  useEffect(() => {
    if (!hasHydratedRef.current) return;
    const livePump: 'ON' | 'OFF' = systemEvaluation.telemetry.isMainPumpActive ? 'ON' : 'OFF';
    const liveRefill: 'ON' | 'OFF' = refillMotorRef.current === 'REFILLING' ? 'ON' : 'OFF';
    const liveValves: Record<string, 'OPEN' | 'CLOSED'> = {};
    zones.filter(z => !z.isDeleted && z.valvePin).forEach(z => {
      liveValves[String(z.valvePin)] = z.valveState === 'OPEN' ? 'OPEN' : 'CLOSED';
    });

    const activeProbes = zones.filter(z => !z.isDeleted).flatMap(z => z.probes.map(p => p.pin)).filter(Boolean);
    const uniqueSoilPins = Array.from(new Set(activeProbes));
    const currentPins = {
      mainPumpPin: hardwareSettings.pumpPin || 27,
      refillMotorPin: hardwareSettings.refillMotorPin || 14,
      flowPin: hardwareSettings.flowMeterPin || 19,
      rainPin: hardwareSettings.rainSensorPin || 4,
      trigPin: hardwareSettings.ultrasonicTrigPin || 5,
      echoPin: hardwareSettings.ultrasonicEchoPin || 18,
      soilPins: uniqueSoilPins.length > 0 ? uniqueSoilPins : [34],
    };

    // Note: in Real Hardware mode, server.ts evaluates commands 24/7 via /api/esp32/sync & /api/settings,
    // so only send pins & simulationMode or non-conflicting command updates once hydrated.
    const syncPayload = {
      ...(simulationMode ? {} : { mainPump: lowFlowLockout ? 'OFF' : livePump, valves: lowFlowLockout ? undefined : liveValves }),
      refillMotor: liveRefill,
      pins: currentPins,
      toggleSimulation: simulationMode,
    };

    const payloadKey = JSON.stringify(syncPayload);
    if (payloadKey !== lastSyncedSimStateRef.current) {
      lastSyncedSimStateRef.current = payloadKey;
      fetch('/api/actuator/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payloadKey,
      }).catch(() => {});
    }
  }, [
    systemEvaluation.telemetry.isMainPumpActive,
    refillMotorState,
    zones,
    hardwareSettings,
    simulationMode,
    lowFlowLockout,
  ]);

  // Central 0% / 100% Tank Latching & Delay Timer Handler
  const setTankLevelPct = useCallback((pct: number) => {
    const capped = Math.max(0, Math.min(100, pct));
    setTankLevelPctState(capped);

    if (hardwareSettings.tankMonitoringEnabled && !tankSensorFault) {
      // 1. Full Trigger (Math.round(tankPercent) >= 100 || tankPercent >= 99.5)
      const isFullTrigger = Math.round(capped) >= 100 || capped >= 99.5;
      // 3. Low Trigger (Math.round(tankPercent) <= 0 || tankPercent <= 0.5)
      const isLowTrigger = Math.round(capped) <= 0 || capped <= 0.5;

      if (isFullTrigger) {
        if (refillMotorRef.current === 'REFILLING') {
          if (hardwareSettings.fullLevelDelayEnabled) {
            setFullLevelTimer(prev => prev ?? Math.max(1, Math.min(59, hardwareSettings.fullLevelDelaySeconds || 10)));
          } else {
            // fullDelayTimerEnabled === false: IMMEDIATELY set isRefillLatched = false, commands.refillMotor = "OFF", and unlock Irrigation Pump on exact same cycle
            setRefillMotorState('IDLE');
            setRefillStartSnapshot(null);
            setFullLevelTimer(null);
            fetch('/api/actuator/command', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ refillMotor: 'OFF' }),
            }).catch(() => {});
          }
        }
      } else if (isLowTrigger) {
        if (refillMotorRef.current !== 'REFILLING' && !isRefillWatchdogFault) {
          if (hardwareSettings.lowLevelDelayEnabled) {
            setLowLevelTimer(prev => prev ?? Math.max(1, Math.min(59, hardwareSettings.lowLevelDelaySeconds || 10)));
          } else {
            setRefillMotorState('REFILLING');
            setRefillStartSnapshot({ startPct: capped, startTimeMs: Date.now() });
            setLowLevelTimer(null);
            setRawZones(rz =>
              rz.map(z => ({
                ...z,
                valveState: 'CLOSED',
                isManualWateringActive: false,
                manualTimeRemainingSeconds: 0,
              }))
            );
            fetch('/api/actuator/command', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ refillMotor: 'ON' }),
            }).catch(() => {});
          }
        }
      }
    }
  }, [
    hardwareSettings.tankMonitoringEnabled,
    hardwareSettings.lowLevelDelayEnabled,
    hardwareSettings.lowLevelDelaySeconds,
    hardwareSettings.fullLevelDelayEnabled,
    hardwareSettings.fullLevelDelaySeconds,
    tankSensorFault,
    isRefillWatchdogFault,
    setRefillMotorState,
  ]);

  // Central processor for incoming ESP32 hardware telemetry & server SSE packets
  const applyHardwareTelemetry = useCallback((data: {
    type?: string;
    timestamp?: number;
    telemetry?: any;
    rawTelemetry?: any;
    isOnline?: boolean;
    realHardwareOnline?: boolean;
    lastHeartbeat?: number;
    lastSyncTimestamp?: number;
    rawTankDistanceCm?: number | null;
    tankSensorFault?: boolean;
    tankSettings?: any;
    settings?: { hardwareSettings?: HardwareSettings; zones?: ZoneConfig[]; simulationMode?: boolean };
    faults?: {
      lowFlowLockout?: boolean;
      lowFlowLockoutReason?: string;
      isRefillWatchdogFault?: boolean;
      refillFaultReason?: string;
    };
    alerts?: AlertItem[];
    zones?: ZoneConfig[];
    historyPoint?: TelemetryHistoryPoint | null;
    commands?: any;
    refillMotorState?: 'REFILLING' | 'IDLE';
    isRefillWatchdogFault?: boolean;
    refillFaultReason?: string;
    lowLevelTimerRemainingSeconds?: number | null;
    fullLevelTimerRemainingSeconds?: number | null;
  }) => {
    const syncTime = data.timestamp || data.lastHeartbeat || data.lastSyncTimestamp || Date.now();
    if (data.type === 'telemetry_sync' || data.lastHeartbeat) {
      setLastSyncTimeMs(syncTime);
    }
    setCurrentTimeMs(Date.now());

    if (data.isOnline !== undefined || data.realHardwareOnline !== undefined) {
      setIsEsp32HardwareOnline(Boolean(data.realHardwareOnline ?? data.isOnline));
    }

    if (data.settings?.hardwareSettings) {
      setHardwareSettings(prev => ({ ...prev, ...data.settings!.hardwareSettings }));
    } else if (data.tankSettings) {
      setHardwareSettings(prev => ({ ...prev, ...data.tankSettings }));
    }

    if (!simulationModeRef.current) {
      if (data.faults) {
        if (data.faults.lowFlowLockout !== undefined) {
          setLowFlowLockout(Boolean(data.faults.lowFlowLockout));
          setLowFlowLockoutReason(data.faults.lowFlowLockoutReason);
        }
        if (data.faults.isRefillWatchdogFault !== undefined) {
          setIsRefillWatchdogFault(Boolean(data.faults.isRefillWatchdogFault));
          setRefillFaultReason(data.faults.refillFaultReason);
        }
      } else {
        if (data.isRefillWatchdogFault !== undefined) {
          setIsRefillWatchdogFault(Boolean(data.isRefillWatchdogFault));
        }
        if (data.refillFaultReason !== undefined) {
          setRefillFaultReason(data.refillFaultReason);
        }
      }
    }

    if (Array.isArray(data.alerts)) {
      setPersistedServerAlerts(data.alerts);
    }

    if (data.historyPoint) {
      setTelemetryHistory(prev => {
        if (prev.some(h => h.timestamp === data.historyPoint!.timestamp)) return prev;
        return [data.historyPoint!, ...prev].slice(0, 200);
      });
    }

    if (data.type === 'history_deleted') {
      if ((data as any).all) {
        setTelemetryHistory([]);
      } else {
        refreshHistory();
      }
      return;
    }

    // Do not let live hardware SSE packets overwrite Demo Mode test bench sliders or simulated tank state
    if (simulationModeRef.current && (data.type === 'telemetry_sync' || data.type === 'actuator_update')) {
      return;
    }

    // Refill motor & delay timers synchronized from backend (Real Mode only)
    if (!simulationModeRef.current) {
      if (data.commands?.refillMotor !== undefined) {
        setRefillMotorState(data.commands.refillMotor === 'ON' ? 'REFILLING' : 'IDLE');
      } else if (data.refillMotorState !== undefined) {
        setRefillMotorState(data.refillMotorState);
      }
      if (data.lowLevelTimerRemainingSeconds !== undefined) {
        setLowLevelTimer(data.lowLevelTimerRemainingSeconds);
      }
      if (data.fullLevelTimerRemainingSeconds !== undefined) {
        setFullLevelTimer(data.fullLevelTimerRemainingSeconds);
      }
    }

    if (Array.isArray(data.zones) && !simulationModeRef.current) {
      setRawZones(data.zones);
    }

    const tel: any = data.telemetry || data.rawTelemetry;
    if (!tel) return;

    // 1. Rain sensor
    if (tel.rainDetected !== undefined) {
      setRainDetectedState(Boolean(tel.rainDetected));
    }

    // 2. Tank level & raw distance calibration (only when actual reading received, not null)
    const isFault = Boolean(data.tankSensorFault ?? tel.tankSensorFault);
    const rawDist = (data.rawTankDistanceCm !== undefined && data.rawTankDistanceCm !== null)
      ? Number(data.rawTankDistanceCm)
      : (tel.rawTankDistanceCm !== undefined && tel.rawTankDistanceCm !== null)
        ? Number(tel.rawTankDistanceCm)
        : (tel.tankDistanceCm !== undefined && tel.tankDistanceCm !== null ? Number(tel.tankDistanceCm) : undefined);

    if (rawDist !== undefined) {
      setRawTankDistanceCm(rawDist);
      if (rawDist <= 0 || isFault) {
        setTankSensorFault(true);
      } else {
        setTankSensorFault(false);
      }
    } else if (isFault) {
      setTankSensorFault(true);
    }

    if (rawDist !== undefined && rawDist <= 0) {
      setTankSensorFault(true);
    } else if (tel.tankLevelPct !== undefined && tel.tankLevelPct !== null) {
      setTankLevelPct(tel.tankLevelPct);
    } else if (rawDist !== undefined && rawDist > 0) {
      const emptyDist = hardwareSettings.emptyDistanceCm || 24.1;
      const fullDist = hardwareSettings.fullDistanceCm || 5.4;
      const range = Math.max(5, emptyDist - fullDist);
      const depth = Math.max(0, Math.min(range, emptyDist - rawDist));
      const pct = Number(((depth / range) * 100).toFixed(1));
      setTankLevelPct(pct);
    }

    // 3. Flow rate: capture real hardware flow rate strictly from telemetry packet
    if (tel.flowRateLpm !== undefined) {
      const fl = Number(tel.flowRateLpm);
      setRealHardwareFlowRateLpm(fl);
      if (fl > 0) {
        setSimulatedFlowRateLpm(fl);
      }
    }

    // 4. Map incoming telemetry.probes ADC values if zones array wasn't included
    if (!Array.isArray(data.zones)) {
      const incomingProbes: { pin: number; rawAdc: number; moisturePct?: number; fault?: boolean }[] =
        tel.mappedProbes || (tel.probes ? tel.probes.map((p: any) => ({
          pin: p.pin,
          rawAdc: p.rawAdc,
          moisturePct: calculateMoisturePct(p.rawAdc, p.dryAdc || 3180, p.wetAdc || 1300),
        })) : []);

      if (incomingProbes.length > 0) {
        setRawZones(prev =>
          prev.map(z => {
            let hasUpdated = false;
            const updatedProbes = z.probes.map(p => {
              const inc = incomingProbes.find(ip => ip.pin === p.pin);
              if (inc && inc.rawAdc !== undefined) {
                hasUpdated = true;
                const rawAdc = inc.rawAdc;
                const currentMoisture = inc.moisturePct !== undefined
                  ? inc.moisturePct
                  : calculateMoisturePct(rawAdc, p.dryAdc, p.wetAdc);
                const abnormal = isAdcReadingAbnormal(rawAdc) || rawAdc <= 0 || Boolean(inc.fault);
                return {
                  ...p,
                  currentRawAdc: rawAdc,
                  currentMoisture,
                  status: abnormal ? ('abnormal' as const) : ('active' as const),
                };
              }
              return p;
            });

            if (!hasUpdated) return z;

            const healthy = updatedProbes.filter(
              p => p.status === 'active' && p.currentRawAdc > 0 && p.currentRawAdc < 4095
            );
            const currentAvgMoisture = healthy.length > 0
              ? Math.round(healthy.reduce((s, p) => s + p.currentMoisture, 0) / healthy.length)
              : z.currentAvgMoisture;

            return {
              ...z,
              probes: updatedProbes,
              currentAvgMoisture,
            };
          })
        );
      }
    }
  }, [hardwareSettings.emptyDistanceCm, hardwareSettings.fullDistanceCm, setTankLevelPct, setRefillMotorState]);

  // Connect to live Server-Sent Events (SSE) broadcast at /api/events for zero-latency sync
  useEffect(() => {
    let eventSource: EventSource | null = null;
    try {
      eventSource = new EventSource('/api/events');

      eventSource.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          applyHardwareTelemetry(data);
        } catch (err) {
          console.warn('SSE message parse error:', err);
        }
      };

      eventSource.onerror = () => {
        // SSE will attempt to reconnect automatically
      };
    } catch (err) {
      console.warn('Failed to initialize EventSource:', err);
    }

    return () => {
      if (eventSource) {
        eventSource.close();
      }
    };
  }, [applyHardwareTelemetry]);

  // Poll real hardware status as secondary fallback
  const fetchLiveDeviceStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/device/status');
      if (res.ok) {
        const data = await res.json();
        setServerInfo({
          ip: data.serverLocalIp || '10.0.14.33',
          port: data.serverPort || 3000,
          syncUrl: data.syncUrl || 'http://10.0.14.33:3000/api/esp32/sync',
        });

        if (data.lastHeartbeat || data.lastSyncTimestamp) {
          setLastSyncTimeMs(data.lastHeartbeat || data.lastSyncTimestamp);
        }

        if ((data.telemetry || data.rawTelemetry) && !simulationMode) {
          applyHardwareTelemetry(data);
        } else {
          setIsEsp32HardwareOnline(Boolean(data.realHardwareOnline));
        }
      }
    } catch {
      setIsEsp32HardwareOnline(false);
    }
  }, [simulationMode, applyHardwareTelemetry]);

  useEffect(() => {
    fetchLiveDeviceStatus();
    const interval = setInterval(fetchLiveDeviceStatus, pollingFrequencySec * 1000);
    return () => clearInterval(interval);
  }, [fetchLiveDeviceStatus, pollingFrequencySec]);

  // Sync now
  const syncNow = useCallback(() => {
    setLastSyncTimeMs(Date.now());
    setCurrentTimeMs(Date.now());
    fetchLiveDeviceStatus();
  }, [fetchLiveDeviceStatus]);

  // Refs for atomic state mutations + immediate server persistence
  const rawZonesRef = useRef<ZoneConfig[]>(rawZones);
  rawZonesRef.current = rawZones;
  const hardwareSettingsRef = useRef<HardwareSettings>(hardwareSettings);
  hardwareSettingsRef.current = hardwareSettings;

  // ZONE ACTIONS (Persisted immediately via POST /api/settings -> MongoDB)
  const setZoneMode = useCallback((zoneId: string, mode: ZoneMode) => {
    setSimulateWatchdogZoneId(undefined);
    const nextZones = rawZonesRef.current.map(z => {
      if (z.id !== zoneId) return z;
      const isClearingFault = (z.isLockedOut || z.isWatchdogLocked) && mode !== 'OFF';
      return {
        ...z,
        mode,
        enabled: mode !== 'OFF',
        valveState: (mode === 'OFF' ? 'CLOSED' : z.valveState) as 'OPEN' | 'CLOSED',
        isWatchdogLocked: isClearingFault ? false : z.isWatchdogLocked,
        isLockedOut: isClearingFault ? false : z.isLockedOut,
        watchdogFaultReason: isClearingFault ? undefined : z.watchdogFaultReason,
        isManualWateringActive: mode === 'MANUAL' ? z.isManualWateringActive : false,
        manualTimeRemainingSeconds: mode === 'MANUAL' ? z.manualTimeRemainingSeconds : 0,
        manualEndsAtMs: mode === 'MANUAL' ? z.manualEndsAtMs : null,
      };
    });
    setRawZones(nextZones);
    persistSettingsToServer({ zones: nextZones });
  }, [persistSettingsToServer]);

  const toggleZonePower = useCallback((zoneId: string) => {
    setSimulateWatchdogZoneId(undefined);
    const nextZones = rawZonesRef.current.map(z => {
      if (z.id !== zoneId) return z;
      const newMode: ZoneMode = z.mode === 'OFF' ? 'AUTO' : 'OFF';
      return {
        ...z,
        mode: newMode,
        enabled: newMode !== 'OFF',
        valveState: (newMode === 'OFF' ? 'CLOSED' : z.valveState) as 'OPEN' | 'CLOSED',
        isWatchdogLocked: false,
        isLockedOut: false,
        watchdogFaultReason: undefined,
        isManualWateringActive: false,
        manualTimeRemainingSeconds: 0,
        manualEndsAtMs: null,
      };
    });
    setRawZones(nextZones);
    persistSettingsToServer({ zones: nextZones });
  }, [persistSettingsToServer]);

  const resetZoneFault = useCallback((zoneId: string) => {
    setSimulateWatchdogZoneId(undefined);
    const nextZones = rawZonesRef.current.map(z => {
      if (z.id !== zoneId) return z;
      return {
        ...z,
        isWatchdogLocked: false,
        isLockedOut: false,
        watchdogFaultReason: undefined,
      };
    });
    setRawZones(nextZones);
    setManualAlerts(prev =>
      prev.map(a =>
        a.zoneId === zoneId && a.title.includes('Watchdog')
          ? { ...a, active: false, resolvedAt: 'Just now (Manual Reset)' }
          : a
      )
    );
    resetSafetyFault({ faultType: 'zone_watchdog', zoneId });
  }, [resetSafetyFault]);

  const startManualWatering = useCallback((zoneId: string, durationMinutes: number = 15) => {
    // Check tank cutoff or refill motor
    if (hardwareSettings.tankMonitoringEnabled) {
      if (refillMotorState === 'REFILLING') {
        alert('PUMP LOCKED OUT: Tank Refill Motor Active (Irrigation Locked Out)');
        return;
      }
      if (tankLevelPct <= 0 && (lowLevelTimer === null || lowLevelTimer <= 0)) {
        alert('PUMP LOCKED OUT: Tank Dry (0% Level) - Refill Required');
        return;
      }
    }

    const targetZone = rawZonesRef.current.find(z => z.id === zoneId);
    const targetName = targetZone?.name || 'Manual Zone';
    const endsAtMs = Date.now() + durationMinutes * 60 * 1000;

    const nextZones: ZoneConfig[] = rawZonesRef.current.map(z => {
      if (z.id === zoneId) {
        return {
          ...z,
          mode: 'MANUAL' as ZoneMode,
          enabled: true,
          valveState: 'OPEN' as const,
          isManualWateringActive: true,
          manualTimeRemainingSeconds: durationMinutes * 60,
          manualEndsAtMs: endsAtMs,
          watchdogTimerSeconds: 0,
          moistureAtWateringStart: z.currentAvgMoisture ?? undefined,
          isPreemptedByManual: false,
          preemptedByZoneName: undefined,
        };
      } else {
        const wasOpen = z.valveState === 'OPEN' || z.isManualWateringActive;
        return {
          ...z,
          valveState: 'CLOSED' as const,
          isManualWateringActive: false,
          manualTimeRemainingSeconds: 0,
          manualEndsAtMs: null,
          isPreemptedByManual: wasOpen || z.mode === 'AUTO',
          preemptedByZoneName: targetName,
        };
      }
    });
    setRawZones(nextZones);
    persistSettingsToServer({ zones: nextZones });
  }, [hardwareSettings, tankLevelPct, refillMotorState, lowLevelTimer, persistSettingsToServer]);

  const stopManualWatering = useCallback((zoneId: string) => {
    const nextZones: ZoneConfig[] = rawZonesRef.current.map(z => {
      if (z.id === zoneId) {
        return {
          ...z,
          valveState: 'CLOSED' as const,
          isManualWateringActive: false,
          manualTimeRemainingSeconds: 0,
          manualEndsAtMs: null,
          isPreemptedByManual: false,
          preemptedByZoneName: undefined,
        };
      }
      return {
        ...z,
        isPreemptedByManual: false,
        preemptedByZoneName: undefined,
      };
    });
    setRawZones(nextZones);
    persistSettingsToServer({ zones: nextZones });
  }, [persistSettingsToServer]);

  const setZoneMoisture = useCallback((zoneId: string, moisture: number) => {
    setRawZones(prev =>
      prev.map(z => {
        if (z.id !== zoneId) return z;
        const updatedProbes = z.probes.map(p => ({
          ...p,
          currentMoisture: moisture,
          currentRawAdc: Math.round(p.dryAdc - (moisture / 100) * (p.dryAdc - p.wetAdc)),
        }));
        return {
          ...z,
          currentAvgMoisture: moisture,
          probes: updatedProbes,
        };
      })
    );
  }, []);

  const setProbeMoisture = useCallback((zoneId: string, probeIdOrPin: string | number, moisture: number) => {
    setRawZones(prev =>
      prev.map(z => {
        if (z.id !== zoneId) return z;
        const updatedProbes = z.probes.map(p => {
          if (p.id === probeIdOrPin || p.pin === probeIdOrPin || p.label === probeIdOrPin) {
            const rawAdc = Math.round(p.dryAdc - (moisture / 100) * (p.dryAdc - p.wetAdc));
            return {
              ...p,
              currentMoisture: moisture,
              currentRawAdc: rawAdc,
              status: 'active' as const,
            };
          }
          return p;
        });
        const healthyProbes = updatedProbes.filter(
          p => p.status === 'active' && p.currentRawAdc > 0 && p.currentRawAdc < 4095
        );
        const avg = healthyProbes.length > 0
          ? Math.round(healthyProbes.reduce((a, b) => a + b.currentMoisture, 0) / healthyProbes.length)
          : moisture;
        return {
          ...z,
          probes: updatedProbes,
          currentAvgMoisture: avg,
        };
      })
    );
  }, []);

  const disconnectProbeSim = useCallback((zoneId: string, probeIdOrPin: string | number) => {
    setRawZones(prev =>
      prev.map(z => {
        if (z.id !== zoneId) return z;
        const updatedProbes = z.probes.map(p => {
          if (p.id === probeIdOrPin || p.pin === probeIdOrPin || p.label === probeIdOrPin) {
            return {
              ...p,
              currentRawAdc: 0,
              currentMoisture: 0,
              status: 'disconnected' as const,
            };
          }
          return p;
        });
        return {
          ...z,
          probes: updatedProbes,
          isLockedOut: true,
          isWatchdogLocked: true,
          watchdogFaultReason: 'Probe disconnected / open-circuit 0V fault detected',
        };
      })
    );
  }, []);

  const injectDeadLineSim = useCallback((zoneId: string) => {
    setRawZones(prev =>
      prev.map(z => {
        if (z.id !== zoneId) return z;
        const updatedProbes = z.probes.map(p => ({
          ...p,
          currentMoisture: 10,
          currentRawAdc: 3100,
          status: 'active' as const,
        }));
        return {
          ...z,
          probes: updatedProbes,
          currentAvgMoisture: 10,
          valveState: 'OPEN',
          moistureAtWateringStart: 10,
          watchdogTimerSeconds: (z.responseWindowMinutes ?? 6) * 60 + 10,
        };
      })
    );
  }, []);

  const triggerLowFlowSim = useCallback(() => {
    setSimulateLowFlowPipe(true);
    setSimulatedFlowRateLpm(0.2);
  }, []);

  const setSimulatedFlowRate = useCallback((flowRateLpm: number | undefined) => {
    setSimulatedFlowRateLpm(flowRateLpm);
    if (flowRateLpm !== undefined && flowRateLpm >= 0.5) {
      setSimulateLowFlowPipe(false);
    }
  }, []);

  const resetSimulations = useCallback(() => {
    setRainDetectedState(false);
    setTankLevelPctState(77.3);
    setSimulateWatchdogZoneId(undefined);
    setSimulateLowFlowPipe(false);
    setSimulatedFlowRateLpm(undefined);
    setRawZones(initialZones);
  }, []);

  const fastForwardTimer = useCallback((seconds: number) => {
    setRawZones(prev =>
      prev.map(z => {
        if (z.isManualWateringActive) {
          const rem = Math.max(0, (z.manualTimeRemainingSeconds ?? 0) - seconds);
          return {
            ...z,
            manualTimeRemainingSeconds: rem,
            isManualWateringActive: rem > 0,
            valveState: (rem > 0 ? z.valveState : 'CLOSED') as 'OPEN' | 'CLOSED',
          };
        }
        return z;
      })
    );
  }, []);

  const saveZone = useCallback((zoneToSave: ZoneConfig) => {
    const idx = rawZonesRef.current.findIndex(z => z.id === zoneToSave.id);
    const nextZones =
      idx >= 0
        ? rawZonesRef.current.map((z, i) => (i === idx ? zoneToSave : z))
        : [...rawZonesRef.current, zoneToSave];
    setRawZones(nextZones);
    persistSettingsToServer({ zones: nextZones });
  }, [persistSettingsToServer]);

  const deleteZone = useCallback((zoneId: string) => {
    const nextZones: ZoneConfig[] = rawZonesRef.current.map(z => {
      if (z.id !== zoneId) return z;
      return {
        ...z,
        isDeleted: true,
        deletedAt: new Date().toISOString(),
        enabled: false,
        mode: 'OFF' as ZoneMode,
        valveState: 'CLOSED' as const,
        valvePin: 0,
        probes: z.probes.map(p => ({ ...p, pin: 0 })),
        isManualWateringActive: false,
        manualTimeRemainingSeconds: 0,
        manualEndsAtMs: null,
      };
    });
    setRawZones(nextZones);
    persistSettingsToServer({ zones: nextZones });

    setIrrigationSessions(prev =>
      prev.map(s => (s.zoneId === zoneId ? { ...s, isZoneDeleted: true } : s))
    );

    const target = rawZonesRef.current.find(z => z.id === zoneId);
    if (target) {
      setManualAlerts(prev => [
        {
          id: `alt-del-${Date.now()}`,
          timestamp: 'Just now',
          severity: 'info',
          title: `Zone Decommissioned: ${target.name}`,
          description: `Zone purged from dashboard. Solenoid and sensor pins reclaimed. Historical water audit data preserved with (Deleted) tag.`,
          zoneId: target.id,
          zoneName: `${target.name} (Deleted)`,
          isZoneDeleted: true,
          active: false,
          resolvedAt: 'Reclaimed',
        },
        ...prev,
      ]);
    }
  }, [persistSettingsToServer]);

  // SIMULATION ACTIONS
  const toggleRainSimulation = useCallback(() => {
    setRainDetectedState(prev => !prev);
  }, []);

  const setRawTankDistance = useCallback((distCm: number) => {
    setRawTankDistanceCm(distCm);
    if (distCm <= 0) {
      setTankSensorFault(true);
      return;
    }
    setTankSensorFault(false);
    const emptyDist = hardwareSettings.emptyDistanceCm || 24.1;
    const fullDist = hardwareSettings.fullDistanceCm || 5.4;
    const range = Math.max(5, emptyDist - fullDist);
    const depth = Math.max(0, Math.min(range, emptyDist - distCm));
    const pct = Number(((depth / range) * 100).toFixed(1));
    setTankLevelPct(pct);
  }, [hardwareSettings.emptyDistanceCm, hardwareSettings.fullDistanceCm, setTankLevelPct]);

  const toggleRefillMotor = useCallback(() => {
    setRefillMotorState(prev => {
      const next = prev === 'REFILLING' ? 'IDLE' : 'REFILLING';
      if (next === 'REFILLING') {
        setIsRefillWatchdogFault(false);
        setRefillFaultReason(undefined);
        setRefillStartSnapshot({ startPct: tankLevelPct, startTimeMs: Date.now() });
      } else {
        setRefillStartSnapshot(null);
      }
      fetch('/api/actuator/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refillMotor: next === 'REFILLING' ? 'ON' : 'OFF' }),
      }).catch(() => {});
      return next;
    });
    setLowLevelTimer(null);
    setFullLevelTimer(null);
  }, [setRefillMotorState, tankLevelPct]);

  const togglePumpSimulation = useCallback(() => {
    // Reactive Main Pump Coupling (Section 1C):
    // Main pump cannot be started if tank is dry or refilling
    if (hardwareSettings.tankMonitoringEnabled) {
      if (refillMotorState === 'REFILLING') {
        alert('PUMP LOCKED OUT: Tank Refill Motor Active (Irrigation Locked Out)');
        return;
      }
      if (tankLevelPct <= 0 && (lowLevelTimer === null || lowLevelTimer <= 0)) {
        alert('PUMP LOCKED OUT: Tank Dry (0% Level) - Refill Required');
        return;
      }
    }

    // Toggle by opening or closing active zones
    if (telemetry.mainPumpState === 'ON') {
      // Close all manual zones
      setRawZones(prev =>
        prev.map(z => ({
          ...z,
          valveState: 'CLOSED',
          isManualWateringActive: false,
          manualTimeRemainingSeconds: 0,
        }))
      );
    } else {
      // Open Zone 1 in manual mode if healthy
      if (activeZones.length > 0) {
        startManualWatering(activeZones[0].id, 15);
      }
    }
  }, [hardwareSettings, tankLevelPct, telemetry.mainPumpState, activeZones, startManualWatering]);

  const triggerWatchdogSim = useCallback((zoneId: string) => {
    setSimulateWatchdogZoneId(zoneId);
  }, []);

  const toggleDemoHardwareRelays = useCallback(() => {
    setDemoHardwareRelaysLive(prev => {
      const next = !prev;
      if (!next) {
        fetch('/api/actuator/command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ demoRelaysLive: false }),
        }).catch(() => {});
      }
      return next;
    });
  }, []);

  // Sync active Demo Mode commands to physical ESP32 relays ONLY when [Hardware Relays: LIVE] is toggled ON
  useEffect(() => {
    if (!simulationMode || !demoHardwareRelaysLive) return;
    const valveMap: Record<string, 'OPEN' | 'CLOSED'> = {};
    for (const z of systemEvaluation.zones) {
      if (!z.isDeleted && z.valvePin) {
        valveMap[String(z.valvePin)] = z.valveState;
      }
    }
    fetch('/api/actuator/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        demoRelaysLive: true,
        mainPump: systemEvaluation.telemetry.mainPumpState,
        refillMotor: systemEvaluation.telemetry.refillMotorState === 'REFILLING' ? 'ON' : 'OFF',
        valves: valveMap,
      }),
    }).catch(() => {});
  }, [
    simulationMode,
    demoHardwareRelaysLive,
    systemEvaluation.telemetry.mainPumpState,
    systemEvaluation.telemetry.refillMotorState,
    systemEvaluation.zones,
  ]);

  const toggleSimulationMode = useCallback(() => {
    const nextSim = !simulationModeRef.current;
    setSimulationMode(nextSim);
    if (!nextSim) {
      setDemoHardwareRelaysLive(false);
      fetch('/api/actuator/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ demoRelaysLive: false }),
      }).catch(() => {});
    }

    if (nextSim) {
      // Turning Demo Mode ON: initialize simulated sensors to healthy defaults (~55%)
      // and clear leftover real-hardware ERR / Watchdog lockouts.
      setSimulateWatchdogZoneId(undefined);
      setSimulateLowFlowPipe(false);
      setSimulatedFlowRateLpm(undefined);
      setLowFlowLockout(false);
      setLowFlowLockoutReason(undefined);
      setIsRefillWatchdogFault(false);
      setRefillFaultReason(undefined);
      setTankSensorFault(false);
      setRefillMotorState('IDLE');
      setLowLevelTimer(null);
      setFullLevelTimer(null);
      setRefillStartSnapshot(null);
      setTankLevelPctState(prev => (prev <= 0 || tankSensorFault ? 60 : prev));
      setRawZones(prev =>
        prev.map(z => ({
          ...z,
          isWatchdogLocked: false,
          isLockedOut: false,
          watchdogFaultReason: undefined,
          watchdogTimerSeconds: 0,
          currentAvgMoisture: 55,
          probes: z.probes.map(p => ({
            ...p,
            status: 'active' as const,
            currentMoisture: 55,
            currentRawAdc: 2146,
          })),
        }))
      );
    }

    persistSettingsToServer({ simulationMode: nextSim });
  }, [persistSettingsToServer, setRefillMotorState, tankSensorFault]);

  const setPollingFrequency = useCallback((freq: number) => {
    setPollingFrequencySec(freq);
  }, []);

  const blockPin = useCallback((pin: number, purpose: string) => {
    const nextHw = {
      ...hardwareSettingsRef.current,
      userBlockedPins: [
        ...hardwareSettingsRef.current.userBlockedPins.filter(p => p.pin !== pin),
        { pin, purpose },
      ],
    };
    setHardwareSettings(nextHw);
    persistSettingsToServer({ hardwareSettings: nextHw });
  }, [persistSettingsToServer]);

  const unblockPin = useCallback((pin: number) => {
    const nextHw = {
      ...hardwareSettingsRef.current,
      userBlockedPins: hardwareSettingsRef.current.userBlockedPins.filter(p => p.pin !== pin),
    };
    setHardwareSettings(nextHw);
    persistSettingsToServer({ hardwareSettings: nextHw });
  }, [persistSettingsToServer]);

  const updateHardwareSettings = useCallback((settingsUpdate: Partial<HardwareSettings>) => {
    const updated = { ...hardwareSettingsRef.current, ...settingsUpdate };
    setHardwareSettings(updated);
    if (settingsUpdate.tankMonitoringEnabled === false) {
      setIsRefillWatchdogFault(false);
      setRefillFaultReason(undefined);
      setRefillMotorState('IDLE');
      setLowLevelTimer(null);
      setFullLevelTimer(null);
      setRefillStartSnapshot(null);
      setTankSensorFault(false);
      setPersistedServerAlerts(prev =>
        prev.filter(
          a =>
            ![
              'alt-refill-watchdog-fault',
              'alt-refill-latch',
              'alt-tank-lockout',
              'alt-tank-sensor-fault',
              'alt-low-level-delay',
            ].includes(a.id)
        )
      );
    }
    try {
      localStorage.setItem('swift_tank_settings', JSON.stringify(updated));
    } catch {}
    persistSettingsToServer({ hardwareSettings: settingsUpdate });
  }, [persistSettingsToServer]);

  const resolveAlert = useCallback((alertId: string) => {
    setManualAlerts(prev =>
      prev.map(a => (a.id === alertId ? { ...a, active: false, resolvedAt: 'Just now' } : a))
    );
    setPersistedServerAlerts(prev =>
      prev.map(a => (a.id === alertId ? { ...a, active: false, resolvedAt: 'Dismissed' } : a))
    );
    fetch('/api/alerts/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ alertId }),
    }).catch(() => {});
  }, []);

  const clearAllAlerts = useCallback(() => {
    setManualAlerts(prev => prev.map(a => ({ ...a, active: false, resolvedAt: 'Cleared' })));
    setPersistedServerAlerts(prev => prev.map(a => ({ ...a, active: false, resolvedAt: 'Acknowledged All' })));
    fetch('/api/alerts/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clearAll: true }),
    }).catch(() => {});
  }, []);

  return (
    <SwiftContext.Provider
      value={{
        activePage,
        setActivePage,
        zones,
        activeZones,
        hardwareSettings,
        telemetry,
        irrigationSessions,
        telemetryHistory,
        refreshHistory,
        mongoStatus,
        alerts,
        activeAlerts,
        setZoneMode,
        toggleZonePower,
        resetZoneFault,
        saveZone,
        deleteZone,
        startManualWatering,
        stopManualWatering,
        setZoneMoisture,
        simulationMode,
        toggleSimulationMode,
        demoHardwareRelaysLive,
        toggleDemoHardwareRelays,
        serverInfo,
        toggleRainSimulation,
        setTankLevelPct,
        togglePumpSimulation,
        refillMotorState,
        toggleRefillMotor,
        lowFlowLockout,
        lowFlowLockoutReason,
        isRefillWatchdogFault,
        refillFaultReason,
        resetRefillWatchdogFault,
        resetSafetyFault,
        triggerWatchdogSim,
        fastForwardTimer,
        setPollingFrequency,
        syncNow,
        blockPin,
        unblockPin,
        updateHardwareSettings,
        resolveAlert,
        clearAllAlerts,
        simulatedFlowRateLpm,
        realHardwareFlowRateLpm,
        rawTankDistanceCm,
        tankSensorFault,
        setRawTankDistance,
        setSimulatedFlowRate,
        setProbeMoisture,
        disconnectProbeSim,
        injectDeadLineSim,
        triggerLowFlowSim,
        resetSimulations,
      }}
    >
      {children}
    </SwiftContext.Provider>
  );
};

export function useSwift(): SwiftContextType {
  const ctx = useContext(SwiftContext);
  if (!ctx) {
    throw new Error('useSwift must be used within a SwiftProvider');
  }
  return ctx;
}
