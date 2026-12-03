import { AlertItem, HardwareSettings, ZoneConfig } from '../types/swift';
import { isPinUserBlocked, isAdcReadingAbnormal } from './hardwarePins';

export const NOMINAL_ZONE_FLOW_RATE = 6.0; // 6.0 L/min per active zone valve

export interface SafetyCheckResult {
  canStart: boolean;
  blockedReason?: string;
  interlockType?: 'RAIN' | 'TANK_LOW' | 'WATCHDOG_LOCKOUT' | 'ZONE_OFF' | 'FLOW_ANOMALY';
}

export interface SystemEvaluationInput {
  zones: ZoneConfig[];
  tankCurrentPct: number;
  rainDetected: boolean;
  hardwareSettings: HardwareSettings;
  currentTime?: number;
  simulateWatchdogZoneId?: string;
  simulatedFlowRateLpm?: number;
  simulateLowFlowPipe?: boolean;
  isDemoMode?: boolean; // When true, uses virtual test bench / simulation math. When false, strictly uses real hardware telemetry.
  realHardwareFlowRateLpm?: number; // Actual telemetry.flowRateLpm received from physical ESP32
  refillMotorState?: 'REFILLING' | 'IDLE';
  lowLevelTimerRemainingSeconds?: number | null;
  fullLevelTimerRemainingSeconds?: number | null;
  rawTankDistanceCm?: number;
  tankSensorFault?: boolean;
  isPumpInPrimingGrace?: boolean;
  pumpStartupTimestamp?: number;
  lowFlowLockout?: boolean;
  lowFlowLockoutReason?: string;
  skipLowFlowCheck?: boolean;
}

export interface SystemEvaluationResult {
  zones: ZoneConfig[];
  telemetry: {
    isMainPumpActive: boolean;
    mainPumpState: 'ON' | 'OFF';
    systemFlowRateLpm: number;
    tankLockoutActive: boolean;
    tankLockoutMessage?: string;
    tankSensorFault?: boolean;
    rainLockoutActive: boolean;
    activeOpenValvesCount: number;
    refillMotorState: 'REFILLING' | 'IDLE';
    isRefillMotorActive: boolean;
    isPumpInPrimingGrace?: boolean;
    lowFlowLockout?: boolean;
    lowFlowLockoutReason?: string;
    lowLevelTimerRemainingSeconds?: number | null;
    fullLevelTimerRemainingSeconds?: number | null;
  };
  alerts: AlertItem[];
}

/**
 * Computes mathematical average of healthy probes in a zone.
 * Excludes user-blocked pins and disconnected/abnormal probes.
 * Returns null if no healthy probes exist (Zero Healthy Sensors Guard).
 */
export function computeHealthyProbeAverage(
  probes: ZoneConfig['probes'],
  userBlockedPins: { pin: number }[] = []
): number | null {
  const healthyProbes = probes.filter(p => {
    if (isPinUserBlocked(p.pin, userBlockedPins)) return false;
    if (p.status === 'disconnected' || p.status === 'abnormal') return false;
    if (isAdcReadingAbnormal(p.currentRawAdc) || p.currentRawAdc <= 0) return false;
    return true;
  });

  if (healthyProbes.length === 0) {
    return null;
  }

  const sum = healthyProbes.reduce((acc, p) => acc + p.currentMoisture, 0);
  return Math.round(sum / healthyProbes.length);
}

/**
 * Evaluates whether irrigation can safely start or continue for a designated zone.
 */
export function evaluateIrrigationSafety(
  zone: ZoneConfig,
  rainDetected: boolean,
  tankCurrentPct: number,
  hardwareSettings: HardwareSettings
): SafetyCheckResult {
  // Zone OFF check
  if (zone.mode === 'OFF' || !zone.enabled) {
    return {
      canStart: false,
      blockedReason: 'Zone is in OFF mode or disabled',
      interlockType: 'ZONE_OFF',
    };
  }

  // Zone Watchdog Lockout check (Orange status)
  if (zone.isWatchdogLocked || zone.isLockedOut) {
    return {
      canStart: false,
      blockedReason: `Zone locked out: ${zone.watchdogFaultReason || 'Soil moisture failed to rise by 2%'}`,
      interlockType: 'WATCHDOG_LOCKOUT',
    };
  }

  // Tank Safety Floor Cutoff (0% Level Refill Protection)
  // While tank is > 0% (and not latched in refill), irrigation pump is allowed to run normally (even at 2%).
  // Use Math.round(tankPercent) <= 0 (or tankPercent <= 0.5) to trigger the Low-Level latch cleanly.
  if (hardwareSettings.tankMonitoringEnabled) {
    if (Math.round(tankCurrentPct) <= 0 || tankCurrentPct <= 0.5) {
      return {
        canStart: false,
        blockedReason: `Tank level (0.0%) is empty. Refill required to prevent pump cavitation.`,
        interlockType: 'TANK_LOW',
      };
    }
  }

  // Rain Cutoff with Per-Zone Override
  if (rainDetected && !zone.rainCutoffOverride) {
    return {
      canStart: false,
      blockedReason: 'Rain detected. Irrigation postponed (Per-zone rain override is OFF).',
      interlockType: 'RAIN',
    };
  }

  return { canStart: true };
}

/**
 * Checks for Zone Watchdog Lockout condition (Safety 5):
 * When a zone waters, if soil moisture fails to rise by >= minMoistureGainPercent within responseWindowMinutes,
 * fault isolation activates.
 */
export function checkWatchdogFault(
  initialMoisture: number,
  currentMoisture: number,
  elapsedMinutes: number,
  timeoutMinutes: number = 6,
  minMoistureGainPercent: number = 2.0
): boolean {
  if (elapsedMinutes < timeoutMinutes) {
    return false; // Still within safety countdown
  }
  const deltaMoisture = currentMoisture - initialMoisture;
  return deltaMoisture < minMoistureGainPercent;
}

/**
 * Checks for high sensor spread across active probes in a zone.
 * If |S1 - S2| >= 40%, flags uneven moisture warning.
 */
export function checkSensorSpreadWarning(probes: ZoneConfig['probes']): {
  hasHighSpread: boolean;
  spreadDelta: number;
  message?: string;
} {
  const activeProbes = probes.filter(
    p => p.status === 'active' && p.currentMoisture !== undefined && !isNaN(p.currentMoisture)
  );
  if (activeProbes.length >= 2) {
    const moistures = activeProbes.map(p => p.currentMoisture);
    const minM = Math.min(...moistures);
    const maxM = Math.max(...moistures);
    const spread = maxM - minM;
    if (spread >= 40) {
      return {
        hasHighSpread: true,
        spreadDelta: spread,
        message: 'High Sensor Spread: Uneven moisture detected',
      };
    }
  }
  return { hasHighSpread: false, spreadDelta: 0 };
}

/**
 * Validates cyclic & timed inputs for Semi-Auto / Manual zone settings:
 * - cycleIntervalHours MUST be > 0
 * - runtimeMinutes MUST be > 0 and strictly less than cycle interval in minutes
 */
export function validateCyclicInputs(
  cycleIntervalHours: number,
  runtimeMinutes: number
): {
  isValid: boolean;
  errors: { cycleIntervalHours?: string; runtimeMinutes?: string };
} {
  const errors: { cycleIntervalHours?: string; runtimeMinutes?: string } = {};

  if (isNaN(cycleIntervalHours) || cycleIntervalHours < 1 || !Number.isInteger(cycleIntervalHours)) {
    errors.cycleIntervalHours = 'Cycle interval must be an integer of at least 1 hour.';
  }

  const maxRuntimeMinutes = cycleIntervalHours * 60;
  if (isNaN(runtimeMinutes) || runtimeMinutes <= 0) {
    errors.runtimeMinutes = 'Pump runtime must be greater than 0 minutes.';
  } else if (maxRuntimeMinutes > 0 && runtimeMinutes >= maxRuntimeMinutes) {
    errors.runtimeMinutes = `Pump runtime must be strictly less than cycle interval (${maxRuntimeMinutes.toFixed(1)} min).`;
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Unit-safe cyclic timer validation: always compares Cycle Interval and Pump Runtime
 * in seconds so sub-hour intervals (e.g. 20 sec < 1 min = 60 sec) validate cleanly.
 */
export function validateCyclicDurationSeconds(
  cycleIntervalSeconds: number,
  runtimeSeconds: number
): {
  isValid: boolean;
  errors: { cycleIntervalHours?: string; runtimeMinutes?: string };
} {
  const errors: { cycleIntervalHours?: string; runtimeMinutes?: string } = {};
  const cycleSec = Math.round(cycleIntervalSeconds);
  const runSec = Math.round(runtimeSeconds);

  if (isNaN(cycleSec) || cycleSec < 1) {
    errors.cycleIntervalHours = 'Cycle interval must be at least 1 second.';
  }

  if (isNaN(runSec) || runSec <= 0) {
    errors.runtimeMinutes = 'Pump runtime must be greater than 0 seconds.';
  } else if (cycleSec > 0 && runSec >= cycleSec) {
    const cycleLabel =
      cycleSec >= 3600
        ? `${Number((cycleSec / 3600).toFixed(2))} hr`
        : cycleSec >= 60
        ? `${Number((cycleSec / 60).toFixed(2))} min (${cycleSec}s)`
        : `${cycleSec} sec`;
    errors.runtimeMinutes = `Pump runtime must be strictly less than cycle interval (${cycleLabel}).`;
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Returns dynamic, reactive status badges for Zone Card Actuation Display.
 * Section 3A:
 * - PUMP: WATERING (Green badge) -> when that zone's valve is open and pump is running.
 * - PUMP: ACTIVE (Manual) (Green badge) -> when actively running under manual timer.
 * - PUMP: STANDBY (Gray badge) -> when in Auto/Semi-Auto waiting for condition.
 * - PUMP: OFF (Red badge) -> when zone is in OFF mode.
 */
export function getZonePumpBadgeState(
  zone: ZoneConfig,
  isMainPumpActive: boolean
): { text: string; color: 'green' | 'gray' | 'red' | 'amber' } {
  if (zone.mode === 'OFF' || !zone.enabled) {
    return { text: 'PUMP: OFF', color: 'red' };
  }

  if (zone.isWatchdogLocked || zone.isLockedOut) {
    return { text: 'PUMP: STANDBY', color: 'gray' };
  }

  // Preempted by manual override in another zone (Yellow/Amber badge)
  if (zone.isPreemptedByManual) {
    return {
      text: zone.preemptedByZoneName
        ? `PUMP: PAUSED (Manual Override in ${zone.preemptedByZoneName})`
        : 'PUMP: PAUSED (Manual Override)',
      color: 'amber',
    };
  }

  if (zone.valveState === 'OPEN' && isMainPumpActive) {
    if (zone.mode === 'MANUAL' && zone.isManualWateringActive) {
      return { text: 'PUMP: ACTIVE (Manual)', color: 'green' };
    }
    return { text: 'PUMP: WATERING', color: 'green' };
  }

  return { text: 'PUMP: STANDBY', color: 'gray' };
}

/**
 * CENTRALIZED INTERLOCK & LOGIC ENGINE (evaluateSystemState)
 * Single reactive recalculation pipeline deriving all physical states, valve positions,
 * pump states, flow rates, and safety interlocks strictly from hardware rules.
 */
export function evaluateSystemState(input: SystemEvaluationInput): SystemEvaluationResult {
  const {
    zones,
    tankCurrentPct,
    rainDetected,
    hardwareSettings,
    simulateWatchdogZoneId,
  } = input;

  const alerts: AlertItem[] = [];

  // A. TANK HARD LOCKOUT & REFILL LATCHING (Non-Negotiable Dry-Run Protection)
  const tankEnabled = Boolean(hardwareSettings.tankMonitoringEnabled);
  const isSensorFault =
    tankEnabled &&
    Boolean(
      input.tankSensorFault ||
        (input.rawTankDistanceCm !== undefined && input.rawTankDistanceCm <= 0)
    );

  // When sensor is faulty (e.g. disconnected wire <= 0 cm):
  // Pause irrigation safely, and DO NOT trigger refill latching on invalid readings.
  const isRefilling = tankEnabled && !isSensorFault && input.refillMotorState === 'REFILLING';
  const isLowLevelDelayed =
    tankEnabled &&
    !isSensorFault &&
    Boolean(input.lowLevelTimerRemainingSeconds && input.lowLevelTimerRemainingSeconds > 0);

  // When refilling, irrigation pump is locked out until 100%.
  // When tank <= 0 (or <= 0.5%), lock out UNLESS low-level anti-ripple delay timer is active.
  // When sensor fault occurs, lock out immediately.
  const isLowTrigger = Math.round(tankCurrentPct) <= 0 || tankCurrentPct <= 0.5;
  const isTankDry =
    tankEnabled && (isSensorFault || isRefilling || (!isLowLevelDelayed && isLowTrigger));

  const tankLockoutMessage = !tankEnabled
    ? undefined
    : isSensorFault
    ? 'TANK SENSOR FAULT (ERR): Ultrasonic sensor disconnected or invalid reading (<= 0 cm). Irrigation suspended for safety.'
    : isRefilling
    ? 'TANK REFILLING (0% Triggered): Irrigation paused until tank reaches 100%.'
    : isTankDry
    ? 'PUMP LOCKED OUT: Tank Dry-Run Cutoff Active (Refill Required)'
    : undefined;

  if (isSensorFault) {
    alerts.push({
      id: 'alt-tank-sensor-fault',
      timestamp: 'Just now',
      severity: 'critical',
      title: 'Tank Sensor Fault (ERR)',
      description: 'Ultrasonic sensor reading <= 0 cm or disconnected. Irrigation suspended safely; refill latching suppressed.',
      active: true,
    });
  } else if (isRefilling) {
    alerts.push({
      id: 'alt-refill-active',
      timestamp: 'Just now',
      severity: 'warning',
      title: 'Refill Motor Active',
      description: 'TANK REFILLING (0% Triggered): Irrigation paused until tank reaches 100%.',
      active: true,
    });
  } else if (isLowLevelDelayed) {
    alerts.push({
      id: 'alt-low-level-delay',
      timestamp: 'Just now',
      severity: 'info',
      title: 'Tank Low-Level Delay Active',
      description: `Tank reached 0%. Anti-ripple delay running: ${input.lowLevelTimerRemainingSeconds}s remaining before refill lockout.`,
      active: true,
    });
  } else if (isTankDry) {
    alerts.push({
      id: 'alt-tank-lockout',
      timestamp: 'Just now',
      severity: 'critical',
      title: 'Tank Hard Lockout Active',
      description: 'PUMP LOCKED OUT: Tank Dry-Run Cutoff Active (Refill Required)',
      active: true,
    });
  }

  // B. Process each zone independently
  const updatedZones: ZoneConfig[] = zones.map(zone => {
    // If zone is deleted, it holds no pins and its valve is permanently closed
    if (zone.isDeleted) {
      return {
        ...zone,
        valveState: 'CLOSED',
        isManualWateringActive: false,
        manualTimeRemainingSeconds: 0,
        zoneFlowRate: 0.0,
      };
    }

    // Sync watchdog aliases
    const isLockedOut = Boolean(
      zone.isLockedOut ||
      zone.isWatchdogLocked ||
      (simulateWatchdogZoneId && simulateWatchdogZoneId === zone.id)
    );

    // Compute healthy average moisture across active probes (Zero Healthy Sensors Guard)
    const hasProbes = Boolean(zone.probes && zone.probes.length > 0);
    const healthyAvg = hasProbes ? computeHealthyProbeAverage(zone.probes, hardwareSettings.userBlockedPins) : null;
    const noHealthyProbes = hasProbes && healthyAvg === null;

    const currentAvgMoisture = noHealthyProbes
      ? null
      : (zone.currentAvgMoisture !== undefined ? zone.currentAvgMoisture : healthyAvg);

    let valveState: 'OPEN' | 'CLOSED' = zone.valveState;
    let isManualWateringActive = Boolean(zone.isManualWateringActive);
    let manualTimeRemainingSeconds = zone.manualTimeRemainingSeconds ?? 0;

    // Zero Healthy Sensors Guard: If all probes are ERR/disconnected or user-blocked
    // Never trigger or re-trigger No Active Sensors / Watchdog Lockout when zone mode is OFF or Demo Mode is ON
    if (currentAvgMoisture === null) {
      const suppressFault = zone.mode === 'OFF' || Boolean(input.isDemoMode);
      return {
        ...zone,
        currentAvgMoisture: null,
        valveState: 'CLOSED',
        isWatchdogLocked: suppressFault ? false : true,
        isLockedOut: suppressFault ? false : true,
        watchdogFaultReason: suppressFault
          ? undefined
          : 'No Active Sensors: All soil probes are disconnected or user-blocked.',
        isManualWateringActive: false,
        manualTimeRemainingSeconds: 0,
        zoneFlowRate: 0.0,
      };
    }

    // Handle fault simulation injection
    if (simulateWatchdogZoneId && simulateWatchdogZoneId === zone.id) {
      valveState = 'CLOSED';
      isManualWateringActive = false;
      manualTimeRemainingSeconds = 0;
      return {
        ...zone,
        currentAvgMoisture,
        valveState: 'CLOSED',
        isWatchdogLocked: true,
        isLockedOut: true,
        isManualWateringActive: false,
        manualTimeRemainingSeconds: 0,
        watchdogFaultReason: `Watchdog Alert: ${zone.name} failed to gain ${zone.minMoistureGainPercent ?? 2}% in ${zone.responseWindowMinutes ?? 6}m. Valve closed.`,
        zoneFlowRate: 0.0,
      };
    }

    // INTERLOCK ENFORCEMENT 1: Tank Lockout forces all valves CLOSED
    if (isTankDry) {
      valveState = 'CLOSED';
      isManualWateringActive = false;
      manualTimeRemainingSeconds = 0;
      return {
        ...zone,
        currentAvgMoisture,
        valveState: 'CLOSED',
        isWatchdogLocked: isLockedOut,
        isLockedOut,
        isManualWateringActive: false,
        manualTimeRemainingSeconds: 0,
        zoneFlowRate: 0.0,
      };
    }

    // INTERLOCK ENFORCEMENT 2: Zone OFF Mode forces valve CLOSED
    if (zone.mode === 'OFF' || !zone.enabled) {
      valveState = 'CLOSED';
      isManualWateringActive = false;
      manualTimeRemainingSeconds = 0;
      return {
        ...zone,
        currentAvgMoisture,
        valveState: 'CLOSED',
        isWatchdogLocked: isLockedOut,
        isLockedOut,
        isManualWateringActive: false,
        manualTimeRemainingSeconds: 0,
        zoneFlowRate: 0.0,
      };
    }

    // INTERLOCK ENFORCEMENT 3: Zone Watchdog Lockout closes ONLY this faulty valve
    if (isLockedOut) {
      valveState = 'CLOSED';
      isManualWateringActive = false;
      manualTimeRemainingSeconds = 0;
      return {
        ...zone,
        currentAvgMoisture,
        valveState: 'CLOSED',
        isWatchdogLocked: true,
        isLockedOut: true,
        isManualWateringActive: false,
        manualTimeRemainingSeconds: 0,
        zoneFlowRate: 0.0,
      };
    }

    // INTERLOCK ENFORCEMENT 4: Rain Detection with Per-Zone Override
    if (rainDetected && !zone.rainCutoffOverride) {
      valveState = 'CLOSED';
      isManualWateringActive = false;
      manualTimeRemainingSeconds = 0;
      return {
        ...zone,
        currentAvgMoisture,
        valveState: 'CLOSED',
        isWatchdogLocked: false,
        isLockedOut: false,
        isManualWateringActive: false,
        manualTimeRemainingSeconds: 0,
        zoneFlowRate: 0.0,
      };
    }

    // Priority Preemption Check:
    // If ANY other zone is actively watering in MANUAL mode, this zone is preempted/inhibited
    const anotherManualActiveZone = zones.find(
      z => !z.isDeleted && z.id !== zone.id && z.mode === 'MANUAL' && Boolean(z.isManualWateringActive)
    );

    let isPreemptedByManual = Boolean(zone.isPreemptedByManual);
    let preemptedByZoneName = zone.preemptedByZoneName;

    if (anotherManualActiveZone) {
      isPreemptedByManual = true;
      preemptedByZoneName = anotherManualActiveZone.name;
    } else if (!zones.some(z => !z.isDeleted && z.mode === 'MANUAL' && Boolean(z.isManualWateringActive))) {
      isPreemptedByManual = false;
      preemptedByZoneName = undefined;
    }

    // ZONE MODE EVALUATION
    if (zone.mode === 'MANUAL') {
      if (isManualWateringActive) {
        if (manualTimeRemainingSeconds <= 0) {
          // Manual timer expired!
          valveState = 'CLOSED';
          isManualWateringActive = false;
          manualTimeRemainingSeconds = 0;
        } else {
          valveState = 'OPEN';
        }
      } else {
        valveState = 'CLOSED';
      }
    } else if (zone.mode === 'AUTO') {
      // Inhibit Auto from opening the valve if ANY other zone is holding a manual preemption lock
      if (anotherManualActiveZone || isPreemptedByManual) {
        valveState = 'CLOSED';
      } else {
        // Hysteresis logic:
        // If currently OPEN, keep OPEN until stopMoistureThreshold
        // If currently CLOSED, open only when <= startMoistureThreshold
        if (zone.valveState === 'OPEN') {
          if (currentAvgMoisture >= zone.stopMoistureThreshold) {
            valveState = 'CLOSED';
          } else {
            valveState = 'OPEN';
          }
        } else {
          if (currentAvgMoisture <= zone.startMoistureThreshold) {
            valveState = 'OPEN';
          } else {
            valveState = 'CLOSED';
          }
        }
      }
    } else if (zone.mode === 'SEMI-AUTO') {
      // Semi-auto retains existing state or cyclic timer unless preempted by manual
      if (anotherManualActiveZone || isPreemptedByManual) {
        valveState = 'CLOSED';
      } else {
        valveState = zone.valveState;
      }
    }

    // SAFETY 5: RUNTIME WATCHDOG EXECUTION
    const minMoistureGain = zone.minMoistureGainPercent ?? 2.0;
    const responseWindowMinutes = zone.responseWindowMinutes ?? 6;
    const watchdogAction = zone.watchdogAction ?? 'STOP_VALVE';
    const applicableModes = zone.applicableModes ?? ['AUTO', 'SEMI-AUTO', 'MANUAL'];

    let zoneWatchdogLocked = false;
    let zoneLockedOut = false;
    let zoneFaultReason = zone.watchdogFaultReason;

    // Check if watchdog is triggered during active watering
    if (valveState === 'OPEN' && applicableModes.includes(zone.mode)) {
      const elapsedMinutes = (zone.watchdogTimerSeconds ?? 0) / 60;
      const initialMoisture = zone.moistureAtWateringStart ?? currentAvgMoisture;
      const moistureDelta = currentAvgMoisture - initialMoisture;

      if (elapsedMinutes >= responseWindowMinutes && moistureDelta < minMoistureGain) {
        if (watchdogAction === 'STOP_VALVE') {
          valveState = 'CLOSED';
          isManualWateringActive = false;
          manualTimeRemainingSeconds = 0;
          zoneWatchdogLocked = true;
          zoneLockedOut = true;
          zoneFaultReason = `Watchdog Alert: ${zone.name} failed to gain ${minMoistureGain}% in ${responseWindowMinutes}m. Valve closed.`;
        } else {
          // ALERT_ONLY
          alerts.push({
            id: `alt-wd-warn-${zone.id}`,
            timestamp: 'Just now',
            severity: 'warning',
            title: `Watchdog Warning: ${zone.name}`,
            description: `Zone failed to gain ${minMoistureGain}% in ${responseWindowMinutes}m (gain: ${moistureDelta.toFixed(1)}%). Valve kept open.`,
            zoneId: zone.id,
            zoneName: zone.name,
            active: true,
          });
        }
      }
    }

    return {
      ...zone,
      currentAvgMoisture,
      valveState,
      isPreemptedByManual,
      preemptedByZoneName,
      isWatchdogLocked: zoneWatchdogLocked,
      isLockedOut: zoneLockedOut,
      watchdogFaultReason: zoneFaultReason,
      isManualWateringActive,
      manualTimeRemainingSeconds,
      zoneFlowRate: 0.0, // Calculated below after pump coupling
    };
  });

  // C. REACTIVE MAIN PUMP & VALVE COUPLING
  // Main Pump has NO independent toggle. Computed strictly from physical laws:
  // isMainPumpActive = zones.some(z => z.valveOpen) && !isTankDry;
  let activeOpenValves = isTankDry
    ? []
    : updatedZones.filter(z => !z.isDeleted && z.valveState === 'OPEN');

  let activeOpenValvesCount = activeOpenValves.length;
  let isMainPumpActive = activeOpenValvesCount > 0;

  const isDemo = input.isDemoMode ?? true;

  // System Flow Rate Calculation
  // In Demo Mode (isDemoMode === true): 6.0 L/min per open valve (or simulator sliders/faults)
  // In Real Hardware Mode (isDemoMode === false): Strictly use actual telemetry.flowRateLpm from ESP32
  let systemFlowRateLpm = 0.0;
  if (isMainPumpActive) {
    if (isDemo) {
      if (input.simulateLowFlowPipe) {
        systemFlowRateLpm = 0.2;
      } else if (input.simulatedFlowRateLpm !== undefined) {
        systemFlowRateLpm = input.simulatedFlowRateLpm;
      } else {
        systemFlowRateLpm = activeOpenValvesCount * NOMINAL_ZONE_FLOW_RATE;
      }
    } else {
      // Real Hardware Mode: Strictly use the actual flow rate received from /api/esp32/sync
      // Never overwrite real ESP32 flow with a fake 6.0 L/min estimate!
      systemFlowRateLpm = input.realHardwareFlowRateLpm !== undefined
        ? input.realHardwareFlowRateLpm
        : 0.0;
    }
  } else {
    systemFlowRateLpm = 0.0;
  }

  // 5-second startup grace window when pump starts:
  // Allows water time to prime and reach the ZJ-S201 flow sensor before triggering low-flow cutoff.
  const isPrimingGrace = Boolean(
    input.isPumpInPrimingGrace ||
    (input.pumpStartupTimestamp && Date.now() - input.pumpStartupTimestamp < 5000)
  );

  const isLowFlowEnabled = hardwareSettings.lowFlowCutoffEnabled ?? true;
  const thresholdLpm = Math.max(0, hardwareSettings.lowFlowCutoffThresholdLpm ?? 0);
  let lowFlowLockoutActive = false;
  let lowFlowLockoutReason = input.lowFlowLockoutReason;

  // SAFETY 4: Low Flow Cutoff Protection (Bypassed if disabled, threshold is 0, or during 5s startup grace)
  if (!input.skipLowFlowCheck && isLowFlowEnabled) {
    const hasLatchedLockout = Boolean(input.lowFlowLockout);
    const hasNewTrip = isMainPumpActive && !isPrimingGrace && systemFlowRateLpm < thresholdLpm;

    if (hasLatchedLockout || hasNewTrip) {
      const reason =
        (hasLatchedLockout && input.lowFlowLockoutReason) ||
        `Detected low flow (${systemFlowRateLpm.toFixed(1)} L/min < ${thresholdLpm} L/min). Dry-run prevention activated.`;

      alerts.push({
        id: 'alt-low-flow-cutoff',
        code: 'LOW_FLOW_CUTOFF',
        timestamp: 'Just now',
        severity: 'critical',
        title: 'Low Flow Safety Cutoff (Safety 4)',
        description: reason,
        active: true,
      });

      if (hardwareSettings.lowFlowAction === 'alert_and_stop_pump' || hasLatchedLockout) {
        lowFlowLockoutActive = true;
        lowFlowLockoutReason = reason;
        isMainPumpActive = false;
        systemFlowRateLpm = 0.0;
        // Close all valves
        for (const z of updatedZones) {
          z.valveState = 'CLOSED';
          z.isManualWateringActive = false;
          z.manualTimeRemainingSeconds = 0;
        }
        activeOpenValves = [];
        activeOpenValvesCount = 0;
      }
    }
  }

  const mainPumpState: 'ON' | 'OFF' = isMainPumpActive ? 'ON' : 'OFF';

  // Distribute zone flow rate: strictly equal to the actual flow through each open valve
  const perValveFlowRate = activeOpenValvesCount > 0 ? (systemFlowRateLpm / activeOpenValvesCount) : 0.0;
  const finalZones = updatedZones.map(z => ({
    ...z,
    zoneFlowRate: z.valveState === 'OPEN' && isMainPumpActive ? perValveFlowRate : 0.0,
  }));

  // Alert generation
  if (rainDetected) {
    alerts.push({
      id: 'alt-rain-detected',
      timestamp: 'Just now',
      severity: 'warning',
      title: 'Rain Detected (Safety Cutoff Active)',
      description: 'Digital rain sensor asserted HIGH. Non-override zones suspended.',
      active: true,
    });
  }

  for (const z of finalZones) {
    if ((z.isLockedOut || z.isWatchdogLocked) && z.mode !== 'OFF' && !input.isDemoMode) {
      alerts.push({
        id: `alt-wd-${z.id}`,
        timestamp: 'Just now',
        severity: 'warning',
        title: `${z.name} Watchdog Lockout`,
        description: z.watchdogFaultReason || 'Soil moisture failed to rise >= 2% in 5 min.',
        zoneId: z.id,
        zoneName: z.name,
        active: true,
      });
    }
  }

  return {
    zones: finalZones,
    telemetry: {
      isMainPumpActive,
      mainPumpState,
      systemFlowRateLpm,
      tankLockoutActive: isTankDry,
      tankLockoutMessage,
      tankSensorFault: isSensorFault,
      rainLockoutActive: rainDetected,
      activeOpenValvesCount,
      refillMotorState: isRefilling ? 'REFILLING' : 'IDLE',
      isRefillMotorActive: isRefilling,
      isPumpInPrimingGrace: isMainPumpActive && isPrimingGrace,
      lowFlowLockout: lowFlowLockoutActive,
      lowFlowLockoutReason,
      lowLevelTimerRemainingSeconds: input.lowLevelTimerRemainingSeconds ?? null,
      fullLevelTimerRemainingSeconds: input.fullLevelTimerRemainingSeconds ?? null,
    },
    alerts,
  };
}

/**
 * Validates Tank Distance settings.
 * Single Validation Rule: Enforce emptyDistanceCm - fullDistanceCm >= 5 cm.
 */
export function validateTankDistanceSettings(
  emptyDistanceCm: number,
  fullDistanceCm: number
): { isValid: boolean; error?: string } {
  const gap = emptyDistanceCm - fullDistanceCm;
  if (gap < 5) {
    return {
      isValid: false,
      error: `Validation Error: Minimum 5 cm physical gap required between Empty Distance (${emptyDistanceCm} cm) and Full Distance (${fullDistanceCm} cm). Current gap is ${gap.toFixed(1)} cm.`,
    };
  }
  return { isValid: true };
}
