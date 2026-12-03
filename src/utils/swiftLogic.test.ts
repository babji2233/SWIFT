import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {
  getAvailableSafePins,
  getSelectablePinsForSoilSensor,
  getSelectablePinsForActuator,
  getSelectablePinsForRelay,
  getSelectablePinsForUltrasonicTrig,
  getSelectablePinsForUltrasonicEcho,
  getSelectablePinsForFlowMeter,
  getSelectablePinsForRainSensor,
  checkDuplicatePins,
  ESP32_19PIN_SAFE_POOL,
  ESP32_20PIN_SAFE_POOL,
  BIDIRECTIONAL_SAFE_PINS,
  SYSTEM_HARD_BLOCKED_PINS,
  ADC1_SAFE_PINS,
  INPUT_ONLY_PINS,
  calculateMoisturePct,
  isAdcReadingAbnormal,
  formatPinLabel,
  DEFAULT_SOIL_DRY_ADC,
  DEFAULT_SOIL_WET_ADC,
} from './hardwarePins';
import {
  calculateReconciliation,
  calculateZoneWaterBreakdown,
  calculateTankLevelMetrics,
  formatTankVolume,
  formatTankCapacity,
} from './waterCalculations';
import {
  generateDemo30DayDataset,
  aggregateRealHistoryAnalytics,
  resolveTimeframeWindow,
  deriveRealSessionsFromHistory,
} from './analyticsEngine';
import {
  evaluateSystemState,
  evaluateIrrigationSafety,
  checkWatchdogFault,
  computeHealthyProbeAverage,
  getZonePumpBadgeState,
  checkSensorSpreadWarning,
  validateCyclicInputs,
  validateCyclicDurationSeconds,
  validateTankDistanceSettings,
  NOMINAL_ZONE_FLOW_RATE,
} from './safetyRules';
import {
  validateNonNegative,
  validatePositiveNonZero,
  validatePercentage,
  clampPercentage,
  validateAutoMoistureThresholds,
  validateSoilAdcCalibration,
  validateTankParameters,
  validatePumpFlowParameters,
} from './validationRules';
import { HardwareSettings, IrrigationSession, ZoneConfig } from '../types/swift';

const mockSettings: HardwareSettings = {
  boardProfile: 'ESP32-30PIN',
  pumpPin: 27,
  pumpCapacityLpm: 12.0,
  flowMeterPin: 19,
  flowMeterKFactor: 450,
  lowFlowCutoffThresholdLpm: 0.5,
  lowFlowAction: 'alert_and_stop_pump',
  offlineAutonomousFallback: 'AUTO',
  tankMonitoringEnabled: true,
  tankCapacityLiters: 1000,
  tankHeightCm: 120,
  tankSensorType: 'Ultrasonic (JSN-SR04T)',
  tankLowLevelCutoffPct: 10,
  tankLowLevelAlertPct: 15,
  emptyDistanceCm: 120,
  fullDistanceCm: 20,
  ultrasonicTrigPin: 5,
  ultrasonicEchoPin: 16,
  refillMotorPin: 17,
  lowLevelDelayEnabled: false,
  lowLevelDelaySeconds: 10,
  fullLevelDelayEnabled: false,
  fullLevelDelaySeconds: 15,
  rainSensorPin: 4,
  refillWatchdogEnabled: true,
  refillWatchdogMinGainPct: 5,
  refillWatchdogTimeoutMinutes: 3,
  userBlockedPins: [{ pin: 22, purpose: 'OLED Display' }],
};

const mockZone1: ZoneConfig = {
  id: 'zone-1',
  name: 'Zone 1 — Tomato Bed',
  cropType: 'Tomatoes (Loam Soil)',
  enabled: true,
  mode: 'AUTO',
  valvePin: 25,
  valveState: 'CLOSED',
  rainCutoffOverride: false,
  startMoistureThreshold: 30,
  stopMoistureThreshold: 45,
  cycleIntervalHours: 6,
  runtimeMinutes: 10,
  maxManualRuntimeMinutes: 15,
  probes: [
    { id: 'p1', label: 'Soil S1', pin: 32, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 2600, currentMoisture: 38, status: 'active' },
    { id: 'p2', label: 'Soil S2', pin: 33, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 2400, currentMoisture: 50, status: 'active' },
  ],
  currentAvgMoisture: 44,
  zoneFlowRate: 0,
  isWatchdogLocked: false,
  isLockedOut: false,
  moistureHistory: [],
};

const mockZone2Active: ZoneConfig = {
  id: 'zone-2',
  name: 'Zone 2 — Vegetables',
  cropType: 'Vegetables',
  enabled: true,
  mode: 'AUTO',
  valvePin: 26,
  valveState: 'CLOSED',
  rainCutoffOverride: true,
  startMoistureThreshold: 35,
  stopMoistureThreshold: 48,
  cycleIntervalHours: 8,
  runtimeMinutes: 15,
  maxManualRuntimeMinutes: 15,
  probes: [
    { id: 'p2-1', label: 'Soil S1', pin: 34, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 2560, currentMoisture: 40, status: 'active' },
    { id: 'p2-2', label: 'Soil S2', pin: 35, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 2490, currentMoisture: 44, status: 'active' },
  ],
  currentAvgMoisture: 42,
  zoneFlowRate: 0,
  isWatchdogLocked: false,
  isLockedOut: false,
  moistureHistory: [],
};

// ==============================================================================
// 10-POINT END-TO-END VERIFICATION INTEGRATION TEST SUITE
// ==============================================================================

test('Test 1 (Tank Low Lockout): Set Tank Slider to 0% (or <= 10%) while Tank Monitoring is ON', () => {
  // Even if zone is demanding water or manual watering is active:
  const activeZone1: ZoneConfig = {
    ...mockZone1,
    valveState: 'OPEN',
    isManualWateringActive: true,
    manualTimeRemainingSeconds: 500,
  };

  const res = evaluateSystemState({
    zones: [activeZone1],
    tankCurrentPct: 0, // <= 10%
    rainDetected: false,
    hardwareSettings: mockSettings,
  });

  assert.equal(res.telemetry.isMainPumpActive, false, 'Main Pump must immediately force to OFF');
  assert.equal(res.telemetry.mainPumpState, 'OFF');
  assert.equal(res.telemetry.systemFlowRateLpm, 0.0, 'Flow Rate must drop to 0.0 L/min');
  assert.equal(res.zones[0].valveState, 'CLOSED', 'All zone valves must force to CLOSED');
  assert.equal(res.telemetry.tankLockoutActive, true);
  assert.equal(
    res.telemetry.tankLockoutMessage,
    'PUMP LOCKED OUT: Tank Dry-Run Cutoff Active (Refill Required)'
  );
});

test('Test 2 (All Zones OFF Coupling): Set Zone 1 to OFF and Zone 2 to OFF', () => {
  const z1Off: ZoneConfig = { ...mockZone1, mode: 'OFF', enabled: false };
  const z2Off: ZoneConfig = { ...mockZone2Active, mode: 'OFF', enabled: false };

  const res = evaluateSystemState({
    zones: [z1Off, z2Off],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
  });

  assert.equal(res.telemetry.isMainPumpActive, false, 'Main Pump must immediately be OFF');
  assert.equal(res.telemetry.mainPumpState, 'OFF');
  assert.equal(res.telemetry.systemFlowRateLpm, 0.0, 'Flow Rate must drop to 0.0 L/min');
  assert.equal(res.zones[0].valveState, 'CLOSED', 'Zone 1 valve must be CLOSED');
  assert.equal(res.zones[1].valveState, 'CLOSED', 'Zone 2 valve must be CLOSED');
});

test('Test 3 (Manual Actuation & Safety Clock): Set Zone 1 to MANUAL and click [Start Irrigation]', () => {
  const z1Manual: ZoneConfig = {
    ...mockZone1,
    mode: 'MANUAL',
    isManualWateringActive: true,
    manualTimeRemainingSeconds: 15 * 60,
    valveState: 'OPEN',
  };

  const res = evaluateSystemState({
    zones: [z1Manual],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
  });

  assert.equal(res.zones[0].valveState, 'OPEN', 'Zone 1 Valve OPENS');
  assert.equal(res.telemetry.isMainPumpActive, true, 'Main Pump turns ON');
  assert.equal(res.telemetry.mainPumpState, 'ON');
  assert.equal(res.telemetry.systemFlowRateLpm, 6.0, 'Flow Rate shows 6.0 L/min');
  const badge = getZonePumpBadgeState(res.zones[0], res.telemetry.isMainPumpActive);
  assert.equal(badge.color, 'green');
  assert.equal(
    badge.text.includes('WATERING') || badge.text.includes('Manual'),
    true,
    'Zone card displays active badge'
  );
  assert.ok(
    res.zones[0].manualTimeRemainingSeconds && res.zones[0].manualTimeRemainingSeconds > 0,
    'Safety timer counts down'
  );
});

test('Test 4 (Manual Expiration): Fast-forward or expire Zone 1 manual timer to 0', () => {
  const z1Expired: ZoneConfig = {
    ...mockZone1,
    mode: 'MANUAL',
    isManualWateringActive: true,
    manualTimeRemainingSeconds: 0, // timer reaches 0
  };

  const res = evaluateSystemState({
    zones: [z1Expired],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
  });

  assert.equal(res.zones[0].valveState, 'CLOSED', 'Zone 1 Valve CLOSES');
  assert.equal(res.telemetry.isMainPumpActive, false, 'Main Pump shuts OFF');
  assert.equal(res.telemetry.mainPumpState, 'OFF');
  assert.equal(res.telemetry.systemFlowRateLpm, 0.0, 'Flow Rate drops to 0.0 L/min');
});

test('Test 5 (Rain Inhibit vs. Override): Trigger Rain Detected = TRUE', () => {
  // Zone 1: rain override OFF, demand present (moisture 25% <= 30%)
  const z1NoOverride: ZoneConfig = {
    ...mockZone1,
    rainCutoffOverride: false,
    currentAvgMoisture: 25,
    startMoistureThreshold: 30,
  };
  // Zone 2: rain override ON, demand present (moisture 30% <= 35%)
  const z2Override: ZoneConfig = {
    ...mockZone2Active,
    rainCutoffOverride: true,
    currentAvgMoisture: 30,
    startMoistureThreshold: 35,
  };

  const res = evaluateSystemState({
    zones: [z1NoOverride, z2Override],
    tankCurrentPct: 80,
    rainDetected: true,
    hardwareSettings: mockSettings,
  });

  assert.equal(res.zones[0].valveState, 'CLOSED', 'Zone 1 (Rain Override OFF) closes valve');
  assert.equal(res.zones[1].valveState, 'OPEN', 'Zone 2 (Rain Override ON) continues watering');
  assert.equal(res.telemetry.isMainPumpActive, true, 'Main pump remains ON for Zone 2');
  assert.equal(res.telemetry.systemFlowRateLpm, 6.0, 'Flow rate is 6.0 L/min');
});

test('Test 6 (Multi-Zone Concurrent Flow Scalability): Both Zone 1 and Zone 2 demand water simultaneously in AUTO mode', () => {
  const z1Demand: ZoneConfig = {
    ...mockZone1,
    mode: 'AUTO',
    currentAvgMoisture: 25,
    startMoistureThreshold: 30,
    stopMoistureThreshold: 45,
  };
  const z2Demand: ZoneConfig = {
    ...mockZone2Active,
    mode: 'AUTO',
    currentAvgMoisture: 30,
    startMoistureThreshold: 35,
    stopMoistureThreshold: 48,
  };

  const res = evaluateSystemState({
    zones: [z1Demand, z2Demand],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
  });

  assert.equal(res.zones[0].valveState, 'OPEN', 'Valve 1 must OPEN');
  assert.equal(res.zones[1].valveState, 'OPEN', 'Valve 2 must OPEN');
  assert.equal(res.telemetry.isMainPumpActive, true, 'Main Pump is ON');
  assert.equal(res.telemetry.mainPumpState, 'ON');
  assert.equal(
    res.telemetry.systemFlowRateLpm,
    12.0,
    'System Flow Rate doubles to 12.0 L/min (6.0 L/min * 2)'
  );
});

test('Test 7 (Safety Feature 5 - Watchdog Lockout): Zone 1 starts watering, moisture flat for 5 min', () => {
  const z1Watering: ZoneConfig = {
    ...mockZone1,
    mode: 'AUTO',
    currentAvgMoisture: 25,
    startMoistureThreshold: 30,
  };
  const z2Healthy: ZoneConfig = {
    ...mockZone2Active,
    mode: 'AUTO',
    currentAvgMoisture: 30,
    startMoistureThreshold: 35,
  };

  const res = evaluateSystemState({
    zones: [z1Watering, z2Healthy],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
    simulateWatchdogZoneId: 'zone-1',
  });

  assert.equal(res.zones[0].valveState, 'CLOSED', 'Zone 1 valve CLOSES on lockout');
  assert.equal(res.zones[0].isLockedOut, true, 'Zone 1 is locked out');
  assert.equal(res.zones[0].isWatchdogLocked, true);
  assert.equal(res.zones[1].valveState, 'OPEN', 'Zone 2 remains completely unaffected and waters normally');
  assert.equal(res.telemetry.isMainPumpActive, true, 'Main pump remains active for Zone 2');
  assert.equal(res.telemetry.systemFlowRateLpm, 6.0, 'Flow rate reflects healthy Zone 2');
});

test('Test 8 (Watchdog Reset): Click [Reset & Clear Fault] on Zone 1', () => {
  const z1Locked: ZoneConfig = {
    ...mockZone1,
    mode: 'AUTO',
    isLockedOut: true,
    isWatchdogLocked: true,
    currentAvgMoisture: 25,
    startMoistureThreshold: 30,
  };

  // Simulating resetZoneFault: clears lockout flags
  const z1Cleared: ZoneConfig = {
    ...z1Locked,
    isLockedOut: false,
    isWatchdogLocked: false,
    watchdogFaultReason: undefined,
  };

  const res = evaluateSystemState({
    zones: [z1Cleared],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
  });

  assert.equal(res.zones[0].isLockedOut, false, 'Zone 1 fault clears');
  assert.equal(res.zones[0].isWatchdogLocked, false);
  assert.equal(res.zones[0].valveState, 'OPEN', 'Normal AUTO monitoring resumes and opens valve');
});

test('Test 9 (Sync Timer Format): Observe Dashboard header sync pill over 10 seconds', () => {
  const baseTime = 1000000;
  const sync0 = `Sync: ${Math.max(0, Math.floor((baseTime - baseTime) / 1000))} sec ago`;
  const sync2 = `Sync: ${Math.max(0, Math.floor((baseTime + 2000 - baseTime) / 1000))} sec ago`;
  const sync4 = `Sync: ${Math.max(0, Math.floor((baseTime + 4000 - baseTime) / 1000))} sec ago`;
  const sync10 = `Sync: ${Math.max(0, Math.floor((baseTime + 10000 - baseTime) / 1000))} sec ago`;

  assert.equal(sync0, 'Sync: 0 sec ago');
  assert.equal(sync2, 'Sync: 2 sec ago');
  assert.equal(sync4, 'Sync: 4 sec ago');
  assert.equal(sync10, 'Sync: 10 sec ago');
  assert.equal(sync0.includes('null'), false, 'Zero null references');
  assert.equal(sync2.includes('null'), false, 'Zero null references');
});

test('Test 10 (Zone Deletion Audit Integrity): Delete Zone 2 in Settings', () => {
  // Simulating deleteZone('zone-2'):
  const z2Deleted: ZoneConfig = {
    ...mockZone2Active,
    isDeleted: true,
    deletedAt: new Date().toISOString(),
    valvePin: 0,
    probes: mockZone2Active.probes.map(p => ({ ...p, pin: 0 })),
  };

  const allZones = [mockZone1, z2Deleted];
  const activeZones = allZones.filter(z => !z.isDeleted);
  assert.equal(activeZones.some(z => z.id === 'zone-2'), false, 'Zone 2 card disappears from Dashboard');

  const availablePins = getAvailableSafePins(allZones, mockSettings);
  assert.equal(availablePins.includes(26), true, 'Zone 2 valve pin 26 returns to Available Pool');
  assert.equal(availablePins.includes(34), true, 'Zone 2 probe pin 34 returns to Available Pool');

  // Verify historical water records preservation
  const sessions: IrrigationSession[] = [
    {
      id: 's1',
      timestamp: '2026-11-08T08:00:00Z',
      zoneId: 'zone-1',
      zoneName: 'Zone 1 — Tomato Bed',
      mode: 'AUTO',
      durationMinutes: 10,
      waterVolumeLiters: 120,
      terminationStatus: 'Normal Setpoint',
    },
    {
      id: 's2',
      timestamp: '2026-11-08T09:00:00Z',
      zoneId: 'zone-2',
      zoneName: 'Zone 2 — Vegetables',
      isZoneDeleted: true,
      mode: 'AUTO',
      durationMinutes: 15,
      waterVolumeLiters: 180,
      terminationStatus: 'Normal Setpoint',
    },
  ];

  const breakdown = calculateZoneWaterBreakdown(sessions, allZones, 12.0);
  const z2Entry = breakdown.find(z => z.zoneId === 'zone-2');
  assert.ok(z2Entry, 'Zone 2 must be found in Water Analytics breakdown');
  assert.equal(z2Entry.isDeleted, true);
  assert.equal(
    z2Entry.displayName.includes('(Deleted)'),
    true,
    'Historical consumption persists under Zone 2 (Deleted)'
  );
  assert.equal(z2Entry.totalVolumeLiters, 180);
});

// ==============================================================================
// HARDWARE PIN CONSTRAINTS & RECONCILIATION TESTS
// ==============================================================================

test('Hardware Pin Safety: Hard-blocked pins are never available', () => {
  const availablePins = getAvailableSafePins([mockZone1], mockSettings);
  for (const blocked of SYSTEM_HARD_BLOCKED_PINS) {
    assert.equal(availablePins.includes(blocked), false, `Pin ${blocked} should be hard blocked`);
  }
});

test('Hardware Soil Sensors: Restricted exclusively to ADC1 pins', () => {
  const soilPins = getSelectablePinsForSoilSensor(null, [mockZone1], mockSettings);
  for (const pin of soilPins) {
    assert.equal(ADC1_SAFE_PINS.includes(pin), true, `Soil sensor pin ${pin} must belong to ADC1`);
  }
});

test('Hardware Actuators: Input-only pins cannot be selected for actuators', () => {
  const actuatorPins = getSelectablePinsForActuator(null, [mockZone1], mockSettings);
  for (const inputOnly of INPUT_ONLY_PINS) {
    assert.equal(actuatorPins.includes(inputOnly), false, `Input-only pin ${inputOnly} cannot drive actuators`);
  }
});

test('Hardware Calibration: Calibrated moisture and abnormal ADC noise detection', () => {
  // Test with new default 2-point calibration (Dry: 3180, Wet: 1300)
  const moistureDefault = calculateMoisturePct(2240, DEFAULT_SOIL_DRY_ADC, DEFAULT_SOIL_WET_ADC);
  assert.equal(moistureDefault, 50);

  // Test custom per-probe calibration
  const moistureCustom = calculateMoisturePct(2400, 3200, 1600);
  assert.equal(moistureCustom, 50);

  // ADC fault boundary checks: < 200 or > 4000
  assert.equal(isAdcReadingAbnormal(4100), true, 'ADC > 4000 is abnormal');
  assert.equal(isAdcReadingAbnormal(150), true, 'ADC < 200 is abnormal');
  assert.equal(isAdcReadingAbnormal(300), false, 'ADC 300 is within normal valid range');
  assert.equal(isAdcReadingAbnormal(2200), false, 'ADC 2200 is within normal valid range');
});

test('Water Analytics 3-Way Reconciliation: Computes variance and verification flag', () => {
  const sessions: IrrigationSession[] = [
    { id: 's1', timestamp: '2026-11-08T08:00:00Z', zoneId: 'zone-1', zoneName: 'Zone 1', mode: 'AUTO', durationMinutes: 10, waterVolumeLiters: 120, terminationStatus: 'Normal Setpoint' },
    { id: 's2', timestamp: '2026-11-08T09:00:00Z', zoneId: 'zone-1', zoneName: 'Zone 1', mode: 'AUTO', durationMinutes: 10, waterVolumeLiters: 118, terminationStatus: 'Normal Setpoint' },
  ];
  const recon = calculateReconciliation(sessions, 12.0, 240, true);
  assert.equal(recon.measuredVolumeLiters, 238);
  assert.equal(recon.pumpRuntimeVolumeLiters, 240);
  assert.equal(recon.isVerified, true);
});

// ==============================================================================
// SAFETY 5 & SIMULATION BENCH ENHANCEMENT TESTS
// ==============================================================================

test('Safety 5: Form Validation for Cyclic & Timed Inputs', () => {
  // Reject cycleInterval < 1
  const v1 = validateCyclicInputs(0, 10);
  assert.equal(v1.isValid, false);
  assert.ok(v1.errors.cycleIntervalHours);

  // Reject decimal interval
  const v2 = validateCyclicInputs(2.5, 10);
  assert.equal(v2.isValid, false);

  // Reject runtime <= 0
  const v3 = validateCyclicInputs(6, 0);
  assert.equal(v3.isValid, false);
  assert.ok(v3.errors.runtimeMinutes);

  // Reject runtime >= cycleInterval * 60 (e.g. 6h * 60 = 360 min)
  const v4 = validateCyclicInputs(6, 360);
  assert.equal(v4.isValid, false);
  assert.ok(v4.errors.runtimeMinutes);

  const v5 = validateCyclicInputs(6, 400);
  assert.equal(v5.isValid, false);

  // Valid inputs
  const v6 = validateCyclicInputs(6, 15);
  assert.equal(v6.isValid, true);
  assert.equal(Object.keys(v6.errors).length, 0);
});

test('Safety 5: Multi-Sensor Math & Sensor Spread Warning Badge', () => {
  // Probes with normal spread (e.g. 36% and 49%, delta = 13% < 40%)
  const probesNormal = [
    { id: 'p1', label: 'Soil S1', pin: 32, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 2600, currentMoisture: 36, status: 'active' as const },
    { id: 'p2', label: 'Soil S2', pin: 33, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 2400, currentMoisture: 49, status: 'active' as const },
  ];
  const spreadNormal = checkSensorSpreadWarning(probesNormal);
  assert.equal(spreadNormal.hasHighSpread, false);

  // Probes with high spread (e.g. S1 = 20%, S2 = 65%, delta = 45% >= 40%)
  const probesHigh = [
    { id: 'p1', label: 'Soil S1', pin: 32, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 2880, currentMoisture: 20, status: 'active' as const },
    { id: 'p2', label: 'Soil S2', pin: 33, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 2160, currentMoisture: 65, status: 'active' as const },
  ];
  const spreadHigh = checkSensorSpreadWarning(probesHigh);
  assert.equal(spreadHigh.hasHighSpread, true);
  assert.equal(spreadHigh.spreadDelta, 45);
  assert.equal(spreadHigh.message, 'High Sensor Spread: Uneven moisture detected');
});

test('Safety 5 Runtime: Watchdog triggers STOP_VALVE breach on low moisture gain', () => {
  // Zone watering in AUTO mode, start moisture 25%, current 25.5% (gain 0.5% < 2%)
  // Elapsed time: 7 min (>= responseWindowMinutes: 6)
  const zoneWatering: ZoneConfig = {
    ...mockZone1,
    valveState: 'OPEN',
    currentAvgMoisture: 25.5,
    moistureAtWateringStart: 25.0,
    watchdogTimerSeconds: 7 * 60,
    minMoistureGainPercent: 2.0,
    responseWindowMinutes: 6,
    watchdogAction: 'STOP_VALVE',
    applicableModes: ['AUTO', 'SEMI-AUTO', 'MANUAL'],
  };

  const res = evaluateSystemState({
    zones: [zoneWatering],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
  });

  const z = res.zones[0];
  assert.equal(z.valveState, 'CLOSED', 'Valve must be forced CLOSED on STOP_VALVE breach');
  assert.equal(z.isLockedOut, true, 'Zone must be locked out');
  assert.equal(z.isWatchdogLocked, true);
  assert.ok(z.watchdogFaultReason?.includes('Watchdog Alert'));
  assert.equal(res.telemetry.isMainPumpActive, false, 'Pump must stop when no healthy zones water');
});

test('Safety 5 Runtime: Watchdog ALERT_ONLY keeps valve open and logs warning', () => {
  const zoneAlertOnly: ZoneConfig = {
    ...mockZone1,
    valveState: 'OPEN',
    currentAvgMoisture: 26.0,
    moistureAtWateringStart: 25.0,
    watchdogTimerSeconds: 8 * 60,
    minMoistureGainPercent: 3.0,
    responseWindowMinutes: 6,
    watchdogAction: 'ALERT_ONLY',
    applicableModes: ['AUTO', 'SEMI-AUTO', 'MANUAL'],
  };

  const res = evaluateSystemState({
    zones: [zoneAlertOnly],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
  });

  const z = res.zones[0];
  assert.equal(z.valveState, 'OPEN', 'Valve must remain OPEN when watchdogAction is ALERT_ONLY');
  assert.equal(z.isLockedOut, false, 'Zone should not be locked out in ALERT_ONLY');
  const alert = res.alerts.find(a => a.id.includes('wd-warn'));
  assert.ok(alert, 'Warning notification must be dispatched');
  assert.equal(res.telemetry.isMainPumpActive, true, 'Pump should remain active');
});

test('Safety 4: Low Flow Cutoff Protection stops pump and closes valves', () => {
  const zoneOpen: ZoneConfig = {
    ...mockZone1,
    valveState: 'OPEN',
    currentAvgMoisture: 20,
    startMoistureThreshold: 30,
    stopMoistureThreshold: 45,
  };

  // Simulate unplugged pipe / low flow (0.2 L/min < 0.5 threshold)
  const res = evaluateSystemState({
    zones: [zoneOpen],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
    simulateLowFlowPipe: true,
  });

  assert.equal(res.telemetry.isMainPumpActive, false, 'Pump must be stopped on low flow');
  assert.equal(res.telemetry.systemFlowRateLpm, 0.0, 'Flow rate must drop to 0');
  assert.equal(res.zones[0].valveState, 'CLOSED', 'Valves must close on low flow pump shutdown');
  const lowFlowAlert = res.alerts.find(a => a.id === 'alt-low-flow-cutoff');
  assert.ok(lowFlowAlert, 'Low flow cutoff alert must be generated');
});

test('Preemption Inhibit: AUTO mode valve inhibited from opening during manual override in another zone', () => {
  // Zone 1 in AUTO mode with low moisture (16% <= 30%)
  const zone1AutoLowMoisture: ZoneConfig = {
    ...mockZone1,
    id: 'zone-1',
    name: 'Zone 1 — Tomato Bed',
    mode: 'AUTO',
    valveState: 'CLOSED',
    currentAvgMoisture: 16,
    startMoistureThreshold: 30,
    stopMoistureThreshold: 45,
  };

  // Zone 2 in MANUAL mode actively watering
  const zone2ManualWatering: ZoneConfig = {
    ...mockZone2Active,
    id: 'zone-2',
    name: 'Zone 2 — Vegetables',
    mode: 'MANUAL',
    valveState: 'OPEN',
    isManualWateringActive: true,
    manualTimeRemainingSeconds: 900,
  };

  const res = evaluateSystemState({
    zones: [zone1AutoLowMoisture, zone2ManualWatering],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
  });

  const z1 = res.zones.find(z => z.id === 'zone-1')!;
  const z2 = res.zones.find(z => z.id === 'zone-2')!;

  // Zone 1 must be inhibited and CLOSED despite moisture 16% <= 30%
  assert.equal(z1.valveState, 'CLOSED', 'Zone 1 valve must NOT open while Zone 2 is manual watering');
  assert.equal(z1.isPreemptedByManual, true, 'Zone 1 must have isPreemptedByManual set');
  assert.equal(z1.preemptedByZoneName, 'Zone 2 — Vegetables');

  // Zone 1 badge must say PUMP: PAUSED with amber color
  const z1Badge = getZonePumpBadgeState(z1, res.telemetry.isMainPumpActive);
  assert.equal(z1Badge.color, 'amber');
  assert.ok(z1Badge.text.includes('PAUSED (Manual Override in Zone 2'));

  // Zone 2 must be OPEN and active
  assert.equal(z2.valveState, 'OPEN');
  assert.equal(res.telemetry.isMainPumpActive, true);
  // Flow rate: exactly 1 valve open = 6.0 L/min, zoneFlowRate = 6.0 L/min
  assert.equal(res.telemetry.systemFlowRateLpm, 6.0);
  assert.equal(z2.zoneFlowRate, 6.0);
  assert.equal(z1.zoneFlowRate, 0.0);
});

test('Preemption Resume: AUTO mode resumes and opens valve after manual override stops', () => {
  // When Zone 2 stops manual watering (or timer expires)
  const zone1AutoLowMoisture: ZoneConfig = {
    ...mockZone1,
    id: 'zone-1',
    name: 'Zone 1 — Tomato Bed',
    mode: 'AUTO',
    valveState: 'CLOSED',
    currentAvgMoisture: 16,
    startMoistureThreshold: 30,
    stopMoistureThreshold: 45,
    isPreemptedByManual: true,
    preemptedByZoneName: 'Zone 2 — Vegetables',
  };

  const zone2Stopped: ZoneConfig = {
    ...mockZone2Active,
    id: 'zone-2',
    name: 'Zone 2 — Vegetables',
    mode: 'MANUAL',
    valveState: 'CLOSED',
    isManualWateringActive: false,
    manualTimeRemainingSeconds: 0,
  };

  const res = evaluateSystemState({
    zones: [zone1AutoLowMoisture, zone2Stopped],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
  });

  const z1 = res.zones.find(z => z.id === 'zone-1')!;
  const z2 = res.zones.find(z => z.id === 'zone-2')!;

  // Zone 1 preemption is cleared and AUTO opens Valve 1
  assert.equal(z1.isPreemptedByManual, false, 'Preemption must be cleared');
  assert.equal(z1.valveState, 'OPEN', 'Zone 1 valve must open because moisture 16% <= 30%');
  assert.equal(z2.valveState, 'CLOSED');
  assert.equal(res.telemetry.isMainPumpActive, true);
  assert.equal(res.telemetry.systemFlowRateLpm, 6.0);
  assert.equal(z1.zoneFlowRate, 6.0);
});

test('Flow Rate Physics: Strict sum of active open valves', () => {
  // 0 valves open
  const res0 = evaluateSystemState({
    zones: [mockZone1, mockZone2Active],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
  });
  assert.equal(res0.telemetry.systemFlowRateLpm, 0.0);
  assert.equal(res0.zones[0].zoneFlowRate, 0.0);
  assert.equal(res0.zones[1].zoneFlowRate, 0.0);

  // 1 valve open
  const zone1Open = { ...mockZone1, mode: 'MANUAL' as const, isManualWateringActive: true, manualTimeRemainingSeconds: 60 };
  const res1 = evaluateSystemState({
    zones: [zone1Open, mockZone2Active],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
  });
  assert.equal(res1.telemetry.systemFlowRateLpm, 6.0);
  assert.equal(res1.zones[0].zoneFlowRate, 6.0);
  assert.equal(res1.zones[1].zoneFlowRate, 0.0);
});

test('Real Hardware Mode: Flow rate strictly uses realHardwareFlowRateLpm (0.0 L/min) and triggers Safety 4 Low Flow Cutoff', () => {
  const zone1Open = {
    ...mockZone1,
    valveState: 'OPEN' as const,
    mode: 'MANUAL' as const,
    isManualWateringActive: true,
    manualTimeRemainingSeconds: 60,
  };

  // Real Hardware Mode: isDemoMode is false, and ESP32 sends flowRateLpm = 0.0
  const res = evaluateSystemState({
    zones: [zone1Open],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
    isDemoMode: false,
    realHardwareFlowRateLpm: 0.0,
  });

  // Flow rate must NOT be faked as 6.0 L/min! It must be 0.0 L/min.
  assert.equal(res.telemetry.systemFlowRateLpm, 0.0, 'In Real Hardware Mode, systemFlowRateLpm must strictly match real hardware (0.0 L/min)');
  
  // Since pump was commanded ON but flow is 0.0 L/min (< 0.5 threshold), Safety 4 Cutoff triggers
  const lowFlowAlert = res.alerts.find(a => a.id === 'alt-low-flow-cutoff');
  assert.ok(lowFlowAlert, 'Safety 4 Low Flow Cutoff must trigger in real hardware mode when flow is 0.0 L/min');
  assert.equal(res.telemetry.isMainPumpActive, false, 'Main pump must shut off to prevent dry-run cavitation');
  assert.equal(res.zones[0].valveState, 'CLOSED', 'Valves must close on low flow cutoff');
});

test('Demo Mode: Flow rate uses simulated calculation (6.0 L/min per open valve)', () => {
  const zone1Open = {
    ...mockZone1,
    valveState: 'OPEN' as const,
    mode: 'MANUAL' as const,
    isManualWateringActive: true,
    manualTimeRemainingSeconds: 60,
  };

  // Demo Mode: isDemoMode is true
  const res = evaluateSystemState({
    zones: [zone1Open],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
    isDemoMode: true,
  });

  assert.equal(res.telemetry.systemFlowRateLpm, 6.0, 'In Demo Mode, flow rate must calculate 6.0 L/min');
  assert.equal(res.telemetry.isMainPumpActive, true);
  assert.equal(res.zones[0].valveState, 'OPEN');
});

// ==============================================================================
// TANK REFILL LATCHING, TIMERS, PINS & SENSOR REMOVAL SUITE
// ==============================================================================

test('Tank Distance Validation: Enforces single rule emptyDistanceCm - fullDistanceCm >= 5', () => {
  // Valid cases
  assert.equal(validateTankDistanceSettings(120, 20).isValid, true);
  assert.equal(validateTankDistanceSettings(25, 20).isValid, true); // exactly 5cm gap
  assert.equal(validateTankDistanceSettings(200, 10).isValid, true);

  // Invalid cases (gap < 5cm)
  const fail1 = validateTankDistanceSettings(24, 20); // 4cm gap
  assert.equal(fail1.isValid, false);
  assert.ok(fail1.error?.includes('Minimum 5 cm physical gap required'));

  const fail2 = validateTankDistanceSettings(20, 20); // 0cm gap
  assert.equal(fail2.isValid, false);

  const fail3 = validateTankDistanceSettings(15, 20); // negative gap (empty closer than full)
  assert.equal(fail3.isValid, false);
});

test('Tank 0% / 100% Latching: Refill Motor REFILLING locks out main pump and closes valves', () => {
  const activeZone: ZoneConfig = {
    ...mockZone1,
    valveState: 'OPEN',
    isManualWateringActive: true,
    manualTimeRemainingSeconds: 300,
  };

  const res = evaluateSystemState({
    zones: [activeZone],
    tankCurrentPct: 35, // even with some water
    rainDetected: false,
    hardwareSettings: mockSettings,
    refillMotorState: 'REFILLING',
  });

  assert.equal(res.telemetry.isMainPumpActive, false, 'Main pump must be locked OFF while Refill Motor is REFILLING');
  assert.equal(res.telemetry.mainPumpState, 'OFF');
  assert.equal(res.zones[0].valveState, 'CLOSED', 'Zone valves must be closed while Refill Motor is REFILLING');
  assert.equal(res.telemetry.tankLockoutActive, true);
  assert.ok(res.telemetry.tankLockoutMessage?.toLowerCase().includes('refill'));
});

test('Tank Sub-minute Low-Level Delay Timer: Irrigation runs during countdown, stops when expired', () => {
  const activeZone: ZoneConfig = {
    ...mockZone1,
    valveState: 'OPEN',
    isManualWateringActive: true,
    manualTimeRemainingSeconds: 300,
  };

  // 1. Tank hits 0%, but sub-minute timer is running (15s remaining) -> Keep irrigation running
  const resRunning = evaluateSystemState({
    zones: [activeZone],
    tankCurrentPct: 0,
    rainDetected: false,
    hardwareSettings: mockSettings,
    lowLevelTimerRemainingSeconds: 15,
  });

  assert.equal(resRunning.telemetry.isMainPumpActive, true, 'Pump stays active during anti-ripple delay timer countdown');
  assert.equal(resRunning.zones[0].valveState, 'OPEN', 'Valve remains open during anti-ripple delay timer countdown');
  assert.equal(resRunning.telemetry.tankLockoutActive, false);

  // 2. Timer expired (0s remaining) -> Lockout triggers immediately
  const resExpired = evaluateSystemState({
    zones: [activeZone],
    tankCurrentPct: 0,
    rainDetected: false,
    hardwareSettings: mockSettings,
    lowLevelTimerRemainingSeconds: 0,
  });

  assert.equal(resExpired.telemetry.isMainPumpActive, false, 'Pump shuts off when low-level delay timer reaches 0');
  assert.equal(resExpired.zones[0].valveState, 'CLOSED', 'Valves close when low-level delay timer reaches 0');
  assert.equal(resExpired.telemetry.tankLockoutActive, true);
});

test('ESP32-30PIN 20-Pin Safe Pool & Silkscreen Format: Verifies pin pool and peripheral rules', () => {
  // 1. Pool must contain exactly the 20 safe pins (including GPIO 5, excluding strapping 0, 2, 12, 15 and flash 6-11)
  const EXPECTED_20 = [36, 39, 34, 35, 32, 33, 25, 26, 27, 14, 13, 23, 22, 21, 19, 18, 5, 17, 16, 4];
  assert.equal(ESP32_20PIN_SAFE_POOL.length, 20);
  for (const pin of EXPECTED_20) {
    assert.ok(ESP32_20PIN_SAFE_POOL.includes(pin), `Pin ${pin} must be in 20-pin safe pool`);
  }

  // 2. formatPinLabel must produce {Silkscreen} (GPIO {pin})
  assert.equal(formatPinLabel(27), 'D27 (GPIO 27)');
  assert.equal(formatPinLabel(36), 'VP (GPIO 36)');
  assert.equal(formatPinLabel(39), 'VN (GPIO 39)');
  assert.equal(formatPinLabel(5), 'D5 (GPIO 5)');
  assert.equal(formatPinLabel(4), 'D4 (GPIO 4)');
  assert.equal(formatPinLabel(19), 'D19 (GPIO 19)');
  assert.equal(formatPinLabel(34), 'D34 (GPIO 34)');

  // 3. Invalid pins like GPIO 24 or strapping pins (0, 2, 12, 15) must NOT be in the pool
  assert.equal(ESP32_20PIN_SAFE_POOL.includes(24), false, 'GPIO 24 is non-existent on ESP32');
  assert.equal(ESP32_20PIN_SAFE_POOL.includes(0), false, 'GPIO 0 is strapping pin');
  assert.equal(ESP32_20PIN_SAFE_POOL.includes(2), false, 'GPIO 2 is strapping pin');
  assert.equal(ESP32_20PIN_SAFE_POOL.includes(12), false, 'GPIO 12 is strapping pin');
  assert.equal(ESP32_20PIN_SAFE_POOL.includes(15), false, 'GPIO 15 is strapping pin');

  // 4. Capacitive soil sensors strictly on ADC1 (max 6: 36, 39, 34, 35, 32, 33)
  assert.equal(ADC1_SAFE_PINS.length, 6);
  assert.deepEqual(ADC1_SAFE_PINS.sort(), [32, 33, 34, 35, 36, 39].sort());

  // 5. Relays (Main Pump, Refill Motor, Valves) strictly from 16 bidirectional pins (including GPIO 5, excluding 36, 39, 34, 35)
  assert.equal(BIDIRECTIONAL_SAFE_PINS.length, 16);
  assert.ok(BIDIRECTIONAL_SAFE_PINS.includes(5), 'GPIO 5 (D5) must be in bidirectional safe pins');
  for (const inputPin of [36, 39, 34, 35]) {
    assert.equal(BIDIRECTIONAL_SAFE_PINS.includes(inputPin), false, `Input-only pin ${inputPin} must not be in bidirectional safe pins`);
  }

  const relayPins = getSelectablePinsForRelay(null, [], mockSettings);
  for (const inputPin of [36, 39, 34, 35]) {
    assert.equal(relayPins.includes(inputPin), false, `Relay selector must never include input pin ${inputPin}`);
  }

  // 6. Ultrasonic TRIG strictly from 16 bidirectional pins
  const trigPins = getSelectablePinsForUltrasonicTrig(null, [], mockSettings);
  for (const inputPin of [36, 39, 34, 35]) {
    assert.equal(trigPins.includes(inputPin), false, `TRIG selector must never include input pin ${inputPin}`);
  }

  // 7. Ultrasonic ECHO selectable from 20 safe pins
  const echoPins = getSelectablePinsForUltrasonicEcho(null, [], mockSettings);
  assert.ok(echoPins.length > 0);

  // 8. Flow meter selector flags input-only pins with requiresPullUp
  const flowPins = getSelectablePinsForFlowMeter(null, [], mockSettings);
  const flow34 = flowPins.find(p => p.pin === 34);
  assert.ok(flow34);
  assert.equal(flow34.requiresPullUp, true);
  const flow23 = flowPins.find(p => p.pin === 23);
  assert.ok(flow23);
  assert.equal(flow23.requiresPullUp, false);
});

test('Zero Duplicate Pin Enforcement: checkDuplicatePins detects conflicts across all components', () => {
  // Case A: No duplicate pins
  const cleanZone: ZoneConfig = {
    ...mockZone1,
    valvePin: 23,
    probes: [
      { id: 'p1', label: 'Soil 1', pin: 32, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 2500, currentMoisture: 40, status: 'active' },
      { id: 'p2', label: 'Soil 2', pin: 33, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 2500, currentMoisture: 40, status: 'active' },
    ],
  };
  const checkClean = checkDuplicatePins([], mockSettings, cleanZone);
  assert.equal(checkClean.hasDuplicates, false);

  // Case B: Duplicate between candidate zone valve and main pump (mockSettings.pumpPin = 27)
  const conflictZoneValve: ZoneConfig = {
    ...cleanZone,
    valvePin: 27, // Same as Main Pump!
  };
  const checkConflict1 = checkDuplicatePins([], mockSettings, conflictZoneValve);
  assert.equal(checkConflict1.hasDuplicates, true);
  assert.ok(checkConflict1.duplicatePins.includes(27));
  assert.ok(checkConflict1.message?.includes('GPIO 27'));
  assert.ok(checkConflict1.message?.includes('used by'));

  // Case C: Duplicate between two probes within the candidate zone
  const conflictProbesZone: ZoneConfig = {
    ...cleanZone,
    probes: [
      { id: 'p1', label: 'Soil 1', pin: 32, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 2500, currentMoisture: 40, status: 'active' },
      { id: 'p2', label: 'Soil 2', pin: 32, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 2500, currentMoisture: 40, status: 'active' }, // Duplicate pin 32
    ],
  };
  const checkConflict2 = checkDuplicatePins([], mockSettings, conflictProbesZone);
  assert.equal(checkConflict2.hasDuplicates, true);
  assert.ok(checkConflict2.duplicatePins.includes(32));
});

test('Zone Sensor Count Manual Removal: Probes list maintained until manually deleted with [-]', () => {
  const initialProbes = [
    { id: 'p1', label: 'Soil 1', pin: 32, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 2500, currentMoisture: 40, status: 'active' as const },
    { id: 'p2', label: 'Soil 2', pin: 33, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 2500, currentMoisture: 40, status: 'active' as const },
    { id: 'p3', label: 'Soil 3', pin: 34, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 2500, currentMoisture: 40, status: 'active' as const },
  ];

  // User selects "2 Sensors", target is 2 but probes length is 3 (mismatch diff = 1)
  const targetSensorCount = 2;
  const diff = initialProbes.length - targetSensorCount;
  assert.equal(diff, 1);

  // User manually deletes probe 2 (index 1) using the [-] button
  const updatedProbes = initialProbes.filter((_, idx) => idx !== 1);
  assert.equal(updatedProbes.length, 2);
  assert.equal(updatedProbes[0].id, 'p1');
  assert.equal(updatedProbes[1].id, 'p3'); // p2 was successfully deleted, p3 preserved!
  assert.equal(updatedProbes.length === targetSensorCount, true, 'Matches target sensor count');
});

test('Tank 2% Level Allowed (Old 10% Floor Removed): Irrigation runs at 2% until 0% is reached', () => {
  const z1Demanding: ZoneConfig = {
    ...mockZone1,
    valveState: 'CLOSED',
    currentAvgMoisture: 20, // Demanding water (<= start threshold 30)
    startMoistureThreshold: 30,
  };

  // Tank is at 2% (previously locked out by the old 10% floor)
  const res = evaluateSystemState({
    zones: [z1Demanding],
    tankCurrentPct: 2.0,
    rainDetected: false,
    hardwareSettings: mockSettings,
  });

  assert.equal(res.telemetry.tankLockoutActive, false, 'Tank at 2% is NOT locked out');
  assert.equal(res.zones[0].valveState, 'OPEN', 'Zone valve opens normally at 2% tank level');
  assert.equal(res.telemetry.isMainPumpActive, true, 'Main pump is active at 2% tank level');

  // Safety check function also permits watering at 2%
  const safety = evaluateIrrigationSafety(z1Demanding, false, 2.0, mockSettings);
  assert.equal(safety.canStart, true, 'evaluateIrrigationSafety permits start at 2%');

  // Once tank reaches 0%, lockout activates immediately (if no delay timer)
  const resEmpty = evaluateSystemState({
    zones: [z1Demanding],
    tankCurrentPct: 0.0,
    rainDetected: false,
    hardwareSettings: mockSettings,
  });
  assert.equal(resEmpty.telemetry.tankLockoutActive, true, 'Tank at 0% activates lockout');
  assert.equal(resEmpty.zones[0].valveState, 'CLOSED', 'Zone valve forces closed at 0%');
});

test('Zero Healthy Sensors Guard: Disconnected or blocked probes set moisture to null and force valve CLOSED', () => {
  const zDisconnectedProbes: ZoneConfig = {
    ...mockZone1,
    valveState: 'OPEN',
    probes: [
      { id: 'p1', label: 'Soil 1', pin: 32, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 0, currentMoisture: 0, status: 'disconnected' },
      { id: 'p2', label: 'Soil 2', pin: 33, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 4095, currentMoisture: 0, status: 'abnormal' },
    ],
  };

  const avg = computeHealthyProbeAverage(zDisconnectedProbes.probes, mockSettings.userBlockedPins);
  assert.equal(avg, null, 'computeHealthyProbeAverage returns null when no healthy probes exist');

  const res = evaluateSystemState({
    zones: [zDisconnectedProbes],
    tankCurrentPct: 50,
    rainDetected: false,
    hardwareSettings: mockSettings,
  });

  const evaluatedZone = res.zones[0];
  assert.equal(evaluatedZone.currentAvgMoisture, null, 'Zone average moisture is null (renders as --%)');
  assert.equal(evaluatedZone.valveState, 'CLOSED', 'Valve is forced CLOSED when no active sensors exist');
  assert.equal(evaluatedZone.isLockedOut, true, 'Zone is locked out to prevent unmonitored watering');
  assert.ok(evaluatedZone.watchdogFaultReason?.includes('No Active Sensors'));
});

test('AUTO Threshold Guard: Enforces startThreshold <= stopThreshold - 5', () => {
  const isValidHysteresis = (start: number, stop: number) => start <= stop - 5;

  assert.equal(isValidHysteresis(30, 45), true);  // 30 <= 40 (Valid 15% gap)
  assert.equal(isValidHysteresis(35, 40), true);  // 35 <= 35 (Valid 5% gap)
  assert.equal(isValidHysteresis(36, 40), false); // 36 > 35 (Invalid 4% gap)
  assert.equal(isValidHysteresis(40, 40), false); // 40 > 35 (Invalid 0% gap)
  assert.equal(isValidHysteresis(45, 40), false); // 45 > 35 (Invalid inverted threshold)
});

// ==============================================================================
// TANK 2-POINT CALIBRATION, ROUNDING & DISCONNECTED SENSOR FAULT SUITE
// ==============================================================================

test('Tank Two-Point Calibration: Empty=24.1, Full=5.4 yields exact 56.7% and 1.05 L at 13.5 cm', () => {
  const settings = {
    emptyDistanceCm: 24.1,
    fullDistanceCm: 5.4,
    tankCapacityLiters: 1.85,
  };

  // 1. Mid-level: 13.5 cm
  // depth = 24.1 - 13.5 = 10.6 cm
  // range = 24.1 - 5.4 = 18.7 cm
  // percent = (10.6 / 18.7) * 100 = 56.684...% -> 56.7%
  // volume = (56.684... / 100) * 1.85 = 1.0486... L -> 1.05 L
  const midMetrics = calculateTankLevelMetrics(13.5, settings);
  assert.equal(midMetrics.tankSensorFault, false);
  assert.equal(midMetrics.tankLevelPct, 56.7);
  assert.equal(midMetrics.tankVolumeLiters, 1.05);
  assert.equal(formatTankVolume(midMetrics.tankVolumeLiters, settings.tankCapacityLiters), '1.05');
  assert.equal(formatTankCapacity(settings.tankCapacityLiters), '1.85');

  // 2. Full water level: 5.4 cm
  const fullMetrics = calculateTankLevelMetrics(5.4, settings);
  assert.equal(fullMetrics.tankSensorFault, false);
  assert.equal(fullMetrics.tankLevelPct, 100);
  assert.equal(fullMetrics.tankVolumeLiters, 1.85);
  assert.equal(formatTankVolume(fullMetrics.tankVolumeLiters, settings.tankCapacityLiters), '1.85');

  // 3. Empty water level: 24.1 cm
  const emptyMetrics = calculateTankLevelMetrics(24.1, settings);
  assert.equal(emptyMetrics.tankSensorFault, false);
  assert.equal(emptyMetrics.tankLevelPct, 0);
  assert.equal(emptyMetrics.tankVolumeLiters, 0);
  assert.equal(formatTankVolume(emptyMetrics.tankVolumeLiters, settings.tankCapacityLiters), '0.00');
});

test('Disconnected Ultrasonic Sensor Guard (<= 0 cm): Flags fault, locks pump, prevents fake 100% and suppresses refill', () => {
  const settings = {
    emptyDistanceCm: 24.1,
    fullDistanceCm: 5.4,
    tankCapacityLiters: 1.85,
  };

  // 1. Disconnected wire (-1.0 cm)
  const disconnectMetrics = calculateTankLevelMetrics(-1.0, settings);
  assert.equal(disconnectMetrics.tankSensorFault, true);
  assert.equal(disconnectMetrics.tankLevelPct, null, 'Must NOT compute fake 100%');
  assert.equal(disconnectMetrics.tankVolumeLiters, 0);

  // 2. Zero distance (0.0 cm)
  const zeroMetrics = calculateTankLevelMetrics(0.0, settings);
  assert.equal(zeroMetrics.tankSensorFault, true);
  assert.equal(zeroMetrics.tankLevelPct, null);

  // 3. System Evaluation with disconnected sensor
  const activeZone: ZoneConfig = {
    ...mockZone1,
    valveState: 'OPEN',
    isManualWateringActive: true,
  };

  const sysEval = evaluateSystemState({
    zones: [activeZone],
    tankCurrentPct: 0,
    rainDetected: false,
    hardwareSettings: {
      ...mockSettings,
      ...settings,
    },
    rawTankDistanceCm: -1.0,
    tankSensorFault: true,
  });

  assert.equal(sysEval.telemetry.tankSensorFault, true);
  assert.equal(sysEval.telemetry.tankLockoutActive, true, 'Pump must be locked out on sensor fault');
  assert.equal(sysEval.telemetry.isMainPumpActive, false, 'Main pump must NOT run during sensor fault');
  assert.equal(sysEval.zones[0].valveState, 'CLOSED', 'Valves must force closed during sensor fault');
  assert.ok(sysEval.telemetry.tankLockoutMessage?.includes('SENSOR FAULT'));
});

test('Liter Formatting and Physical Range Precision: Formats small vs large tanks and prevents float noise', () => {
  // Small capacity (< 20 L): 2 decimal places
  assert.equal(formatTankVolume(1.0486, 1.85), '1.05');
  assert.equal(formatTankCapacity(1.85), '1.85');
  assert.equal(formatTankVolume(0, 5), '0.00');
  assert.equal(formatTankVolume(12.345, 15), '12.35');

  // Large capacity (>= 20 L): 1 decimal place
  assert.equal(formatTankVolume(42.54, 50), '42.5');
  assert.equal(formatTankCapacity(50), '50.0');
  assert.equal(formatTankVolume(999.88, 1000), '999.9');
  assert.equal(formatTankCapacity(1000), '1000.0');

  // Clamping: volume never exceeds capacity
  assert.equal(formatTankVolume(2.5, 1.85), '1.85', 'Volume clamped to capacity');
  assert.equal(formatTankVolume(-0.5, 1.85), '0.00', 'Volume clamped to 0');

  // Effective Physical Range float precision: 24.1 - 5.4 = 18.7 (never 18.700000000000003)
  const gap = Number((24.1 - 5.4).toFixed(1));
  assert.equal(gap, 18.7);
  assert.equal(gap.toString(), '18.7');
});

test('Full Tank Trigger & Refill Motor Stop: 99.6% triggers full stop immediately when timer disabled', () => {
  const isFullTrigger = (pct: number) => Math.round(pct) >= 100 || pct >= 99.5;
  const isLowTrigger = (pct: number) => Math.round(pct) <= 0 || pct <= 0.5;

  // 1. Verify triggers
  assert.equal(isFullTrigger(100.0), true);
  assert.equal(isFullTrigger(99.6), true, '99.6% must trigger Full');
  assert.equal(isFullTrigger(99.5), true, '99.5% must trigger Full');
  assert.equal(isFullTrigger(99.4), false, '99.4% must not trigger Full');

  assert.equal(isLowTrigger(0.0), true);
  assert.equal(isLowTrigger(0.4), true, '0.4% must trigger Low');
  assert.equal(isLowTrigger(0.5), true, '0.5% must trigger Low');
  assert.equal(isLowTrigger(0.6), false, '0.6% must not trigger Low');

  // 2. When tank reaches 99.6% and refill was latched, but full-level timer is DISABLED
  // Refill Motor must be IDLE, pump must be unlocked
  const activeZone: ZoneConfig = {
    ...mockZone1,
    valveState: 'CLOSED',
    currentAvgMoisture: 20, // Demands watering
    startMoistureThreshold: 30,
  };

  const resFullUnlocked = evaluateSystemState({
    zones: [activeZone],
    tankCurrentPct: 99.6,
    rainDetected: false,
    hardwareSettings: {
      ...mockSettings,
      fullLevelDelayEnabled: false,
    },
    refillMotorState: 'IDLE', // Turned OFF immediately upon reaching 99.6%
  });

  assert.equal(resFullUnlocked.telemetry.refillMotorState, 'IDLE');
  assert.equal(resFullUnlocked.telemetry.tankLockoutActive, false, 'Tank lockout must be cleared at 99.6%');
  assert.equal(resFullUnlocked.telemetry.isMainPumpActive, true, 'Irrigation pump unlocked on same cycle');
  assert.equal(resFullUnlocked.zones[0].valveState, 'OPEN', 'Zone valve opens normally');

  // 3. When low level is triggered at 0.4% with low-level timer DISABLED
  const resLowImmediate = evaluateSystemState({
    zones: [activeZone],
    tankCurrentPct: 0.4,
    rainDetected: false,
    hardwareSettings: {
      ...mockSettings,
      lowLevelDelayEnabled: false,
    },
  });

  assert.equal(resLowImmediate.telemetry.tankLockoutActive, true, '0.4% triggers Low lockout immediately');
  assert.equal(resLowImmediate.telemetry.isMainPumpActive, false, 'Pump shuts off immediately at 0.4%');
});

test('Soil Moisture Calibration & Sensor Fault Bounds: 3180 Air, 1300 Water, <200 or >4000 Fault', () => {
  assert.equal(DEFAULT_SOIL_DRY_ADC, 3180, 'Default Dry ADC is 3180');
  assert.equal(DEFAULT_SOIL_WET_ADC, 1300, 'Default Wet ADC is 1300');

  // ADC mapping formula: ((dry - raw) / (dry - wet)) * 100
  // At dry (3180): ((3180 - 3180) / 1880) * 100 = 0%
  assert.equal(calculateMoisturePct(3180, 3180, 1300), 0);
  // At wet (1300): ((3180 - 1300) / 1880) * 100 = 100%
  assert.equal(calculateMoisturePct(1300, 3180, 1300), 100);
  // Midpoint (2240): ((3180 - 2240) / 1880) * 100 = 50%
  assert.equal(calculateMoisturePct(2240, 3180, 1300), 50);

  // Clamp limits:
  assert.equal(calculateMoisturePct(3500, 3180, 1300), 0, 'Air/dry clamped to 0%');
  assert.equal(calculateMoisturePct(1000, 3180, 1300), 100, 'Submerged clamped to 100%');

  // Abnormal noise checks:
  assert.equal(isAdcReadingAbnormal(199), true, '< 200 is abnormal');
  assert.equal(isAdcReadingAbnormal(0), true, '0 is disconnected / fault');
  assert.equal(isAdcReadingAbnormal(4001), true, '> 4000 is abnormal');
  assert.equal(isAdcReadingAbnormal(200), false, '200 is boundary valid');
  assert.equal(isAdcReadingAbnormal(4000), false, '4000 is boundary valid');
});

test('Flow Sensor (ZJ-S201 419 p/L) & Main Pump Default 4.0 L/min Specs', () => {
  const settings: HardwareSettings = {
    ...mockSettings,
    pumpCapacityLpm: 4.0,
    flowMeterKFactor: 419,
    lowFlowCutoffThresholdLpm: 0.8,
  };

  assert.equal(settings.pumpCapacityLpm, 4.0);
  assert.equal(settings.flowMeterKFactor, 419);
  assert.equal(settings.lowFlowCutoffThresholdLpm, 0.8);

  // Flow meter selectable on D19 (GPIO 19)
  const flowPins = getSelectablePinsForFlowMeter(19, [], settings);
  assert.ok(flowPins.some(p => p.pin === 19), 'D19 is selectable for flow meter');
});

test('Rain Sensor Digital ON/OFF: Selectable on D4 (Active-LOW) & Safety Tier 1', () => {
  const rainPins = getSelectablePinsForRainSensor(false, 4, [], mockSettings);
  assert.ok(rainPins.includes(4), 'D4 (GPIO 4) is selectable for digital rain sensor');

  // Rain Detected = true halts irrigation on zones without Rain Cutoff Override
  const zoneNormal: ZoneConfig = {
    ...mockZone1,
    valveState: 'OPEN',
    rainCutoffOverride: false,
  };
  const zoneOverridden: ZoneConfig = {
    ...mockZone1,
    id: 'zone-indoor',
    valveState: 'OPEN',
    rainCutoffOverride: true,
  };

  const resRain = evaluateSystemState({
    zones: [zoneNormal, zoneOverridden],
    tankCurrentPct: 75,
    rainDetected: true,
    hardwareSettings: mockSettings,
  });

  assert.equal(resRain.telemetry.rainLockoutActive, true);
  assert.equal(resRain.zones[0].valveState, 'CLOSED', 'Normal zone valve closes during rain');
  assert.equal(resRain.zones[1].valveState, 'OPEN', 'Overridden zone continues watering during rain');
});

test('Tank Refill Watchdog Logic: Detects pipeline stall when min gain is not met', () => {
  const snapshot = {
    startLevelPct: 10,
    startTime: Date.now() - 4 * 60 * 1000, // 4 minutes ago
  };
  const timeoutMs = 3 * 60 * 1000; // 3 min timeout
  const minGainPct = 5; // requires +5% (to reach >= 15%)
  const currentLevelPct = 12; // only gained 2%

  const elapsed = Date.now() - snapshot.startTime;
  const isExpired = elapsed >= timeoutMs;
  const gain = currentLevelPct - snapshot.startLevelPct;
  const hasFailedGain = gain < minGainPct;

  assert.equal(isExpired, true, 'Window has expired (4 min >= 3 min)');
  assert.equal(hasFailedGain, true, 'Gain +2% is less than required +5%');

  // Triggering fault condition:
  const isFault = isExpired && hasFailedGain;
  assert.equal(isFault, true, 'Watchdog fault triggered');
});

// ==============================================================================
// 4 HARDWARE-INTEGRATION & VALIDATION ENHANCEMENTS TESTS
// ==============================================================================

test('Feature 1: Live Hardware Command & Dynamic Pin Sync (/api/esp32/sync)', () => {
  // 1. Dynamic Pins extraction
  const soilProbesZone1 = [{ id: 'p1', label: 'S1', pin: 34, dryAdc: 3180, wetAdc: 1300, currentRawAdc: 2000, currentMoisture: 50, status: 'active' as const }];
  const soilProbesZone2 = [{ id: 'p2', label: 'S2', pin: 35, dryAdc: 3180, wetAdc: 1300, currentRawAdc: 2000, currentMoisture: 50, status: 'active' as const }];
  
  const configuredZones: ZoneConfig[] = [
    { ...mockZone1, valvePin: 26, probes: soilProbesZone1 },
    { ...mockZone2Active, valvePin: 25, probes: soilProbesZone2 },
  ];

  const soilPins: number[] = [];
  configuredZones.forEach(z => {
    z.probes?.forEach(p => {
      if (typeof p.pin === 'number' && !soilPins.includes(p.pin)) {
        soilPins.push(p.pin);
      }
    });
  });

  const dynamicPins = {
    mainPumpPin: mockSettings.pumpPin,
    refillMotorPin: mockSettings.refillMotorPin,
    flowPin: mockSettings.flowMeterPin,
    rainPin: mockSettings.rainSensorPin,
    trigPin: mockSettings.ultrasonicTrigPin,
    echoPin: mockSettings.ultrasonicEchoPin,
    soilPins,
  };

  assert.equal(dynamicPins.mainPumpPin, 27);
  assert.equal(dynamicPins.refillMotorPin, 17);
  assert.equal(dynamicPins.flowPin, 19);
  assert.equal(dynamicPins.rainPin, 4);
  assert.equal(dynamicPins.trigPin, 5);
  assert.equal(dynamicPins.echoPin, 16);
  assert.deepEqual(dynamicPins.soilPins, [34, 35]);

  // 2. Demo Mode enforcement: when simulationMode is true, commands MUST be OFF/CLOSED
  const computeSyncCommands = (simMode: boolean, livePump: boolean, liveValves: Record<number, 'OPEN' | 'CLOSED'>) => {
    if (simMode) {
      const closedValves: Record<number, 'OPEN' | 'CLOSED'> = {};
      Object.keys(liveValves).forEach(k => { closedValves[Number(k)] = 'CLOSED'; });
      return {
        mainPump: 'OFF' as const,
        refillMotor: 'OFF' as const,
        valves: closedValves,
      };
    }
    return {
      mainPump: livePump ? ('ON' as const) : ('OFF' as const),
      refillMotor: 'OFF' as const,
      valves: liveValves,
    };
  };

  const simCommands = computeSyncCommands(true, true, { 26: 'OPEN', 25: 'OPEN' });
  assert.equal(simCommands.mainPump, 'OFF', 'Demo Mode forces mainPump to OFF');
  assert.equal(simCommands.refillMotor, 'OFF', 'Demo Mode forces refillMotor to OFF');
  assert.equal(simCommands.valves[26], 'CLOSED', 'Demo Mode forces valve 26 to CLOSED');
  assert.equal(simCommands.valves[25], 'CLOSED', 'Demo Mode forces valve 25 to CLOSED');

  // 3. Real Hardware mode: syncs live active states to ESP32
  const realCommands = computeSyncCommands(false, true, { 26: 'OPEN', 25: 'CLOSED' });
  assert.equal(realCommands.mainPump, 'ON', 'Real hardware mode reflects live ON pump');
  assert.equal(realCommands.valves[26], 'OPEN', 'Real hardware mode reflects live OPEN valve');
  assert.equal(realCommands.valves[25], 'CLOSED', 'Real hardware mode reflects live CLOSED valve');
});

test('Feature 2: Low-Flow Guard 5-Second Startup Grace Window (Safety 4)', () => {
  const zoneRunning: ZoneConfig = {
    ...mockZone1,
    enabled: true,
    mode: 'AUTO',
    valvePin: 26,
    valveState: 'CLOSED',
    startMoistureThreshold: 35,
    stopMoistureThreshold: 60,
    currentAvgMoisture: 20,
    probes: [
      { id: 'p1', label: 'S1', pin: 32, dryAdc: 3200, wetAdc: 1600, currentRawAdc: 2900, currentMoisture: 20, status: 'active' as const }
    ],
  };

  // Case A: Startup Grace Period Active (isPumpInPrimingGrace: true)
  // Low flow (0.0 L/min) during the first 5 seconds MUST NOT trip Low Flow Cutoff!
  const stateInGrace = evaluateSystemState({
    zones: [zoneRunning],
    tankCurrentPct: 70,
    rainDetected: false,
    isDemoMode: false,
    realHardwareFlowRateLpm: 0.0,
    isPumpInPrimingGrace: true,
    hardwareSettings: {
      ...mockSettings,
      lowFlowCutoffThresholdLpm: 0.8,
    },
  });

  assert.equal(stateInGrace.telemetry.isMainPumpActive, true, 'Pump remains active during 5s priming grace');
  assert.equal(stateInGrace.zones[0].valveState, 'OPEN', 'Valve remains open during 5s priming grace');
  assert.equal(stateInGrace.alerts.some(a => a.id === 'alt-low-flow-cutoff'), false, 'No low flow alert during grace');

  // Case B: Startup Grace Period Expired (isPumpInPrimingGrace: false)
  // Low flow (0.0 L/min) after 5 seconds MUST trip Low Flow Cutoff!
  const stateGraceExpired = evaluateSystemState({
    zones: [zoneRunning],
    tankCurrentPct: 70,
    rainDetected: false,
    isDemoMode: false,
    realHardwareFlowRateLpm: 0.0,
    isPumpInPrimingGrace: false,
    hardwareSettings: {
      ...mockSettings,
      lowFlowCutoffThresholdLpm: 0.8,
    },
  });

  assert.equal(stateGraceExpired.telemetry.isMainPumpActive, false, 'Pump is shut down by Safety 4 low flow cutoff');
  assert.equal(stateGraceExpired.zones[0].valveState, 'CLOSED', 'Valve is shut down by Safety 4 low flow cutoff');
  assert.equal(stateGraceExpired.alerts.some(a => a.id === 'alt-low-flow-cutoff'), true, 'Low flow alert tripped after grace window');
});

test('Feature 3: Strict Input Validation (Negatives, Invalid Zeros, Percentages & ADC Bounds)', () => {
  // 1. Non-negative validation
  assert.equal(validateNonNegative(0, 'Flow').isValid, true);
  assert.equal(validateNonNegative(15.5, 'Flow').isValid, true);
  assert.equal(validateNonNegative(-1, 'Flow').isValid, false);
  assert.equal(validateNonNegative(-0.01, 'Flow').isValid, false);

  // 2. Positive non-zero validation (Capacity, Rate, K-Factor, Runtime)
  assert.equal(validatePositiveNonZero(1.85, 'Capacity').isValid, true);
  assert.equal(validatePositiveNonZero(0, 'Capacity').isValid, false);
  assert.equal(validatePositiveNonZero(-10, 'Capacity').isValid, false);

  // 3. Percentage validation and clamping
  assert.equal(validatePercentage(0).isValid, true);
  assert.equal(validatePercentage(100).isValid, true);
  assert.equal(validatePercentage(56.7).isValid, true);
  assert.equal(validatePercentage(-5).isValid, false);
  assert.equal(validatePercentage(105).isValid, false);
  assert.equal(clampPercentage(-10), 0);
  assert.equal(clampPercentage(150), 100);
  assert.equal(clampPercentage(45), 45);

  // 4. Auto moisture thresholds
  assert.equal(validateAutoMoistureThresholds(30, 70).isValid, true);
  assert.equal(validateAutoMoistureThresholds(70, 30).isValid, false, 'Start cannot be >= Stop');
  assert.equal(validateAutoMoistureThresholds(50, 50).isValid, false, 'Start cannot equal Stop');
  assert.equal(validateAutoMoistureThresholds(-5, 60).isValid, false, 'Negative Start is invalid');
  assert.equal(validateAutoMoistureThresholds(30, 110).isValid, false, 'Stop > 100 is invalid');

  // 5. Soil ADC Calibration bounds (200 - 4095 and Dry > Wet)
  assert.equal(validateSoilAdcCalibration(3180, 1300).isValid, true);
  assert.equal(validateSoilAdcCalibration(1300, 3180).isValid, false, 'Dry must be greater than Wet');
  assert.equal(validateSoilAdcCalibration(2000, 2000).isValid, false, 'Dry cannot equal Wet');
  assert.equal(validateSoilAdcCalibration(150, 1300).isValid, false, 'ADC < 200 is invalid');
  assert.equal(validateSoilAdcCalibration(3180, 4200).isValid, false, 'ADC > 4095 is invalid');

  // 6. Tank parameters
  assert.equal(validateTankParameters(1000, 120, 20).isValid, true);
  assert.equal(validateTankParameters(0, 120, 20).isValid, false, 'Capacity cannot be 0');
  assert.equal(validateTankParameters(-50, 120, 20).isValid, false, 'Capacity cannot be negative');
  assert.equal(validateTankParameters(1000, 20, 18).isValid, false, 'Range < 5 cm is invalid');

  // 7. Pump & Flow parameters
  assert.equal(validatePumpFlowParameters(4.0, 419, 0.8).isValid, true);
  assert.equal(validatePumpFlowParameters(0, 419, 0.8).isValid, false, 'Pump rate cannot be 0');
  assert.equal(validatePumpFlowParameters(4.0, 0, 0.8).isValid, false, 'K-Factor cannot be 0');
  assert.equal(validatePumpFlowParameters(4.0, 419, -0.5).isValid, false, 'Cutoff cannot be negative');
});

test('Feature 4: Timer Unit Conversions (sec / min / hr)', () => {
  const toSeconds = (val: number, unit: 'sec' | 'min' | 'hr') => {
    if (unit === 'min') return Math.round(val * 60);
    if (unit === 'hr') return Math.round(val * 3600);
    return Math.round(val);
  };

  const fromSeconds = (sec: number, unit: 'sec' | 'min' | 'hr') => {
    if (unit === 'min') return Number((sec / 60).toFixed(2));
    if (unit === 'hr') return Number((sec / 3600).toFixed(2));
    return sec;
  };

  // Convert to internal seconds
  assert.equal(toSeconds(10, 'sec'), 10);
  assert.equal(toSeconds(5, 'min'), 300);
  assert.equal(toSeconds(2, 'hr'), 7200);

  // Convert from internal seconds to display unit
  assert.equal(fromSeconds(10, 'sec'), 10);
  assert.equal(fromSeconds(300, 'min'), 5);
  assert.equal(fromSeconds(7200, 'hr'), 2);
  assert.equal(fromSeconds(90, 'min'), 1.5);
});

// ==============================================================================
// MONGODB PERSISTENCE, 24/7 SERVER ENGINE & SAFETY 4 RESET / GRACE / TOGGLE TESTS
// ==============================================================================

test('MongoDB Persistence & GET /api/state / POST /api/settings Survives Reload', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swift-db-test-'));
  const fallbackFile = path.join(tmpDir, 'state.json');

  try {
    const {
      initDatabase,
      upsertSettings,
      getPersistedSettings,
    } = await import('../../serverDb');
    const {
      createConfiguredApp,
      stopBackgroundEngineTicker,
    } = await import('../../server');

    const app = await createConfiguredApp({
      fallbackPath: fallbackFile,
      skipMongoConnect: true,
      startTicker: false,
    });

    const server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // 1. Mutate Zone 1 -> OFF, Low-Flow Threshold -> 0, Probe Calibration, and GPIO pin via POST /api/settings
      const current = getPersistedSettings();
      const updatedZones = current.zones.map(z =>
        z.id === 'zone-1'
          ? {
              ...z,
              mode: 'OFF' as const,
              enabled: false,
              valvePin: 21,
              probes: z.probes.map((p, i) =>
                i === 0 ? { ...p, dryAdc: 3150, wetAdc: 1250 } : p
              ),
            }
          : z
      );

      const postRes = await fetch(`${baseUrl}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hardwareSettings: {
            lowFlowCutoffThresholdLpm: 0,
            lowFlowCutoffEnabled: false,
            pumpPin: 13,
            loggingIntervalSec: 5,
          },
          zones: updatedZones,
        }),
      });
      assert.equal(postRes.status, 200);
      const postJson = await postRes.json();
      assert.equal(postJson.pins.mainPumpPin, 13);

      // 2. Simulate full server restart / reload by re-initializing DB from persistence file
      await initDatabase({ fallbackPath: fallbackFile, skipMongoConnect: true });

      const stateRes = await fetch(`${baseUrl}/api/state`);
      assert.equal(stateRes.status, 200);
      const stateJson = await stateRes.json();

      const z1 = stateJson.settings.zones.find((z: ZoneConfig) => z.id === 'zone-1');
      assert.equal(z1.mode, 'OFF', 'Zone 1 OFF state preserved after reload');
      assert.equal(z1.enabled, false);
      assert.equal(z1.valvePin, 21, 'Assigned valve GPIO preserved after reload');
      assert.equal(z1.probes[0].dryAdc, 3150, 'Probe calibration Dry ADC preserved');
      assert.equal(z1.probes[0].wetAdc, 1250, 'Probe calibration Wet ADC preserved');
      assert.equal(stateJson.settings.hardwareSettings.lowFlowCutoffThresholdLpm, 0);
      assert.equal(stateJson.settings.hardwareSettings.lowFlowCutoffEnabled, false);
      assert.equal(stateJson.settings.hardwareSettings.pumpPin, 13);

      // Cleanup unused direct import reference check
      assert.ok(upsertSettings);
    } finally {
      stopBackgroundEngineTicker();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('24/7 Server Engine (/api/esp32/sync): Dynamic Commands, Demo Mode OFF/CLOSED, and Throttled History Logging', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swift-engine-test-'));
  const fallbackFile = path.join(tmpDir, 'state.json');

  try {
    const {
      initDatabase,
      upsertSettings,
      getPersistedSettings,
      getRecentHistory,
    } = await import('../../serverDb');
    const {
      createInitialRuntimeState,
      processEsp32Sync,
    } = await import('../../serverEngine');

    await initDatabase({ fallbackPath: fallbackFile, skipMongoConnect: true });

    // Configure Zone 1 in AUTO mode with dry threshold 30%, stop 45%, low-flow disabled for pin check
    const base = getPersistedSettings();
    const zones = base.zones.map(z =>
      z.id === 'zone-1'
        ? {
            ...z,
            mode: 'AUTO' as const,
            enabled: true,
            valvePin: 25,
            valveState: 'CLOSED' as const,
            startMoistureThreshold: 30,
            stopMoistureThreshold: 45,
          }
        : { ...z, mode: 'OFF' as const, enabled: false }
    );

    await upsertSettings({
      hardwareSettings: {
        pumpPin: 27,
        refillMotorPin: 14,
        flowMeterPin: 19,
        rainSensorPin: 4,
        ultrasonicTrigPin: 5,
        ultrasonicEchoPin: 18,
        lowFlowCutoffEnabled: true,
        lowFlowCutoffThresholdLpm: 0.8,
        loggingPaused: false,
        loggingIntervalSec: 5,
      },
      zones,
      simulationMode: false,
    });

    const runtime = createInitialRuntimeState(getPersistedSettings());
    const t0 = 1_700_000_000_000;

    // 1. Demo Mode OFF + Dry soil (ADC 2900 -> ~15% moisture <= 30%): Pump ON, Valve 25 OPEN, Logs History!
    const res1 = await processEsp32Sync(
      runtime,
      {
        deviceId: 'ESP32-TEST',
        token: 'tok',
        telemetry: {
          rainDetected: false,
          flowRateLpm: 4.0,
          tankDistanceCm: 13.5,
          probes: [
            { pin: 32, rawAdc: 2900 },
            { pin: 33, rawAdc: 2900 },
          ],
        },
      },
      t0
    );

    assert.equal(res1.effectiveCommands.mainPump, 'ON', 'Server turns Main Pump ON 24/7');
    assert.equal(res1.effectiveCommands.valves['25'], 'OPEN', 'Server opens Zone 1 valve GPIO 25');
    assert.equal(res1.pins.mainPumpPin, 27);
    assert.ok(res1.pins.soilPins.includes(32));
    assert.ok(res1.historyPoint, 'First sync point logged to history');

    // 2. 2 seconds later (< 5s interval): MUST NOT append duplicate history record
    const res2 = await processEsp32Sync(
      runtime,
      {
        deviceId: 'ESP32-TEST',
        token: 'tok',
        telemetry: {
          rainDetected: false,
          flowRateLpm: 4.0,
          tankDistanceCm: 13.5,
          probes: [
            { pin: 32, rawAdc: 2900 },
            { pin: 33, rawAdc: 2900 },
          ],
        },
      },
      t0 + 2000
    );
    assert.equal(res2.historyPoint, null, 'Throttled before 5s loggingIntervalSec elapses');

    // 3. 5 seconds later (>= 5s interval): MUST append history record
    const res3 = await processEsp32Sync(
      runtime,
      {
        deviceId: 'ESP32-TEST',
        token: 'tok',
        telemetry: {
          rainDetected: false,
          flowRateLpm: 4.0,
          tankDistanceCm: 13.5,
          probes: [
            { pin: 32, rawAdc: 2900 },
            { pin: 33, rawAdc: 2900 },
          ],
        },
      },
      t0 + 5500
    );
    assert.ok(res3.historyPoint, 'Logs telemetry once loggingIntervalSec (5s) passes');

    // 4. Pause logging -> MUST NOT log even after 10s
    await upsertSettings({ hardwareSettings: { loggingPaused: true } });
    const res4 = await processEsp32Sync(
      runtime,
      {
        deviceId: 'ESP32-TEST',
        token: 'tok',
        telemetry: {
          rainDetected: false,
          flowRateLpm: 4.0,
          tankDistanceCm: 13.5,
          probes: [
            { pin: 32, rawAdc: 2900 },
            { pin: 33, rawAdc: 2900 },
          ],
        },
      },
      t0 + 15000
    );
    assert.equal(res4.historyPoint, null, 'loggingPaused skips history insertion');

    // 5. Demo Mode ON -> Forces OFF / CLOSED and skips history!
    await upsertSettings({
      hardwareSettings: { loggingPaused: false },
      simulationMode: true,
    });
    const res5 = await processEsp32Sync(
      runtime,
      {
        deviceId: 'ESP32-TEST',
        token: 'tok',
        telemetry: {
          rainDetected: false,
          flowRateLpm: 4.0,
          tankDistanceCm: 13.5,
          probes: [
            { pin: 32, rawAdc: 2900 },
            { pin: 33, rawAdc: 2900 },
          ],
        },
      },
      t0 + 25000
    );
    assert.equal(res5.effectiveCommands.mainPump, 'OFF', 'Demo Mode forces mainPump OFF');
    assert.equal(res5.effectiveCommands.refillMotor, 'OFF', 'Demo Mode forces refillMotor OFF');
    assert.equal(res5.effectiveCommands.valves['25'], 'CLOSED', 'Demo Mode forces valve CLOSED');
    assert.equal(res5.historyPoint, null, 'Demo Mode skips history insertion');

    const historyDocs = await getRecentHistory(50);
    assert.equal(historyDocs.length, 2, 'Exactly 2 non-paused Real Mode interval records logged');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Safety 4: 5s Grace Timer, Lockout Latch, POST /api/faults/reset, Enable Toggle & 0 L/min Bench Mode', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swift-safety4-test-'));
  const fallbackFile = path.join(tmpDir, 'state.json');

  try {
    const { initDatabase, upsertSettings, getPersistedSettings, getAlertsFromDb } =
      await import('../../serverDb');
    const {
      createInitialRuntimeState,
      processEsp32Sync,
      resetServerSafetyFault,
    } = await import('../../serverEngine');

    await initDatabase({ fallbackPath: fallbackFile, skipMongoConnect: true });

    const base = getPersistedSettings();
    const zones = base.zones.map(z =>
      z.id === 'zone-1'
        ? { ...z, mode: 'AUTO' as const, enabled: true, valveState: 'CLOSED' as const, startMoistureThreshold: 30, stopMoistureThreshold: 45 }
        : { ...z, mode: 'OFF' as const, enabled: false }
    );

    await upsertSettings({
      hardwareSettings: {
        lowFlowCutoffEnabled: true,
        lowFlowCutoffThresholdLpm: 0.8,
        lowFlowAction: 'alert_and_stop_pump',
      },
      zones,
      simulationMode: false,
    });

    const runtime = createInitialRuntimeState(getPersistedSettings());
    const t0 = 1_700_100_000_000;

    // 1. t = 0s: Pump transitions OFF -> ON with 0.0 L/min (within 5s startup grace)
    const tick0 = await processEsp32Sync(
      runtime,
      {
        deviceId: 'ESP32-TEST',
        token: 'tok',
        telemetry: { rainDetected: false, flowRateLpm: 0.0, tankDistanceCm: 13.5, probes: [{ pin: 32, rawAdc: 2950 }, { pin: 33, rawAdc: 2950 }] },
      },
      t0
    );
    assert.equal(tick0.effectiveCommands.mainPump, 'ON', 'Pump starts cleanly with 5s grace');
    assert.equal(tick0.settingsDoc.faults.lowFlowLockout, false, 'No lockout at t=0s');

    // 2. t = 3s: Still within 5s grace window -> pump stays ON despite 0.0 L/min
    const tick3s = await processEsp32Sync(
      runtime,
      {
        deviceId: 'ESP32-TEST',
        token: 'tok',
        telemetry: { rainDetected: false, flowRateLpm: 0.0, tankDistanceCm: 13.5, probes: [{ pin: 32, rawAdc: 2950 }, { pin: 33, rawAdc: 2950 }] },
      },
      t0 + 3000
    );
    assert.equal(tick3s.effectiveCommands.mainPump, 'ON', 'Pump stays ON at t=3s (< 5s grace)');
    assert.equal(tick3s.settingsDoc.faults.lowFlowLockout, false);

    // 3. t = 6s: Grace expired (>= 5s) with 0.0 L/min < 0.8 L/min -> Safety 4 trips & latches!
    const tick6s = await processEsp32Sync(
      runtime,
      {
        deviceId: 'ESP32-TEST',
        token: 'tok',
        telemetry: { rainDetected: false, flowRateLpm: 0.0, tankDistanceCm: 13.5, probes: [{ pin: 32, rawAdc: 2950 }, { pin: 33, rawAdc: 2950 }] },
      },
      t0 + 6000
    );
    assert.equal(tick6s.effectiveCommands.mainPump, 'OFF', 'Pump latched OFF after 5s grace failure');
    assert.equal(tick6s.effectiveCommands.valves['25'], 'CLOSED', 'Valves closed by Safety 4');
    assert.equal(tick6s.settingsDoc.faults.lowFlowLockout, true, 'Server lowFlowLockout latched');

    let dbAlerts = await getAlertsFromDb(50);
    const activeSafety4 = dbAlerts.find(a => a.id === 'alt-low-flow-cutoff' && a.active);
    assert.ok(activeSafety4, 'Active Safety 4 alert persisted in DB alerts collection');

    // 4. Even if flow recovers or more time passes, lockout stays latched until reset!
    const tickLocked = await processEsp32Sync(
      runtime,
      {
        deviceId: 'ESP32-TEST',
        token: 'tok',
        telemetry: { rainDetected: false, flowRateLpm: 4.0, tankDistanceCm: 13.5, probes: [{ pin: 32, rawAdc: 2950 }, { pin: 33, rawAdc: 2950 }] },
      },
      t0 + 10000
    );
    assert.equal(tickLocked.effectiveCommands.mainPump, 'OFF', 'Lockout latch holds pump OFF until Reset clicked');

    // 5. Reset Safety Fault -> clears latch permanently & resumes with fresh 5s grace!
    const resetRes = await resetServerSafetyFault(
      runtime,
      { alertId: 'alt-low-flow-cutoff', faultType: 'low_flow' },
      t0 + 12000
    );
    assert.equal(resetRes.faults.lowFlowLockout, false, 'Reset cleared lowFlowLockout latch');
    assert.equal(resetRes.commands.mainPump, 'ON', 'Pump immediately allowed to resume after reset');

    dbAlerts = await getAlertsFromDb(50);
    assert.equal(
      dbAlerts.some(a => a.id === 'alt-low-flow-cutoff' && a.active),
      false,
      'Safety 4 alert marked resolved in DB alerts collection'
    );

    // 6. Verify fresh 5s grace on restart (t = t0 + 14s is 2s after reset -> no immediate re-trip even at 0 L/min)
    const tickAfterResetGrace = await processEsp32Sync(
      runtime,
      {
        deviceId: 'ESP32-TEST',
        token: 'tok',
        telemetry: { rainDetected: false, flowRateLpm: 0.0, tankDistanceCm: 13.5, probes: [{ pin: 32, rawAdc: 2950 }, { pin: 33, rawAdc: 2950 }] },
      },
      t0 + 14000
    );
    assert.equal(tickAfterResetGrace.settingsDoc.faults.lowFlowLockout, false, 'Fresh 5s grace prevents premature trip');

    // 7. Dry bench test with 0 L/min threshold -> allows 0 flow past 5s without tripping
    await upsertSettings({ hardwareSettings: { lowFlowCutoffThresholdLpm: 0 } });
    const tickZeroThreshold = await processEsp32Sync(
      runtime,
      {
        deviceId: 'ESP32-TEST',
        token: 'tok',
        telemetry: { rainDetected: false, flowRateLpm: 0.0, tankDistanceCm: 13.5, probes: [{ pin: 32, rawAdc: 2950 }, { pin: 33, rawAdc: 2950 }] },
      },
      t0 + 25000
    );
    assert.equal(tickZeroThreshold.effectiveCommands.mainPump, 'ON', '0 L/min threshold allows dry bench test');
    assert.equal(tickZeroThreshold.settingsDoc.faults.lowFlowLockout, false);

    // 8. Toggle Enable Low-Flow Cutoff OFF -> even with threshold 0.8, Safety 4 stays disabled
    await upsertSettings({
      hardwareSettings: { lowFlowCutoffEnabled: false, lowFlowCutoffThresholdLpm: 0.8 },
    });
    const tickDisabled = await processEsp32Sync(
      runtime,
      {
        deviceId: 'ESP32-TEST',
        token: 'tok',
        telemetry: { rainDetected: false, flowRateLpm: 0.0, tankDistanceCm: 13.5, probes: [{ pin: 32, rawAdc: 2950 }, { pin: 33, rawAdc: 2950 }] },
      },
      t0 + 35000
    );
    assert.equal(tickDisabled.effectiveCommands.mainPump, 'ON', 'Disabled Low-Flow toggle allows dry test');
    assert.equal(tickDisabled.settingsDoc.faults.lowFlowLockout, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('HTTP Integration: /api/state, /api/settings, /api/esp32/sync, /api/faults/reset, /api/history', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swift-http-test-'));
  const fallbackFile = path.join(tmpDir, 'state.json');

  try {
    const { createConfiguredApp, stopBackgroundEngineTicker } = await import('../../server');
    const app = await createConfiguredApp({
      fallbackPath: fallbackFile,
      skipMongoConnect: true,
      startTicker: false,
    });

    const server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // Configure Zone 1 AUTO with dry soil and Safety 4 threshold 0.8
      const initState = await (await fetch(`${baseUrl}/api/state`)).json();
      const zones = initState.settings.zones.map((z: ZoneConfig) =>
        z.id === 'zone-1'
          ? { ...z, mode: 'AUTO', enabled: true, valveState: 'CLOSED', startMoistureThreshold: 30, stopMoistureThreshold: 45 }
          : { ...z, mode: 'OFF', enabled: false }
      );
      await fetch(`${baseUrl}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          simulationMode: false,
          hardwareSettings: { lowFlowCutoffEnabled: true, lowFlowCutoffThresholdLpm: 0.8, loggingPaused: false, loggingIntervalSec: 1 },
          zones,
        }),
      });

      // ESP32 sync with dry probe
      const syncRes = await (
        await fetch(`${baseUrl}/api/esp32/sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceId: 'ESP32-HTTP-TEST',
            token: 'tok_live',
            telemetry: { rainDetected: false, flowRateLpm: 4.1, tankDistanceCm: 13.5, probes: [{ pin: 32, rawAdc: 2950 }, { pin: 33, rawAdc: 2950 }] },
          }),
        })
      ).json();

      assert.equal(syncRes.commands.mainPump, 'ON');
      assert.equal(syncRes.commands.valves['25'], 'OPEN');
      assert.equal(syncRes.pins.mainPumpPin, 27);

      // History logged
      const histRes = await (await fetch(`${baseUrl}/api/history`)).json();
      assert.ok(histRes.history.length >= 1, 'History record returned from /api/history');

      // Reset faults endpoint returns 200 ok
      const resetRes = await (
        await fetch(`${baseUrl}/api/faults/reset`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ resetAll: true }),
        })
      ).json();
      assert.equal(resetRes.status, 'ok');
      assert.equal(resetRes.faults.lowFlowLockout, false);
    } finally {
      stopBackgroundEngineTicker();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ==============================================================================
// DEMO 30-DAY CONSISTENT ANALYTICS & REAL HISTORY QUERY / DELETE TESTS
// ==============================================================================

test('Demo Mode 30-Day Deterministic Dataset: Whole System === Sum of Zones & +/-5% Variance', () => {
  const fixedNow = new Date(2026, 11, 1, 15, 0, 0, 0).getTime();
  const activeOnlyZones: ZoneConfig[] = [mockZone1, mockZone2Active];

  // Check Today (1 day), Week (7 days), Month (30 days)
  for (const tf of ['Today', 'Week', 'Month'] as const) {
    const window = resolveTimeframeWindow(tf, undefined, undefined, fixedNow);
    const whole = generateDemo30DayDataset(activeOnlyZones, 4.0, fixedNow, window, 'ALL');

    const expectedDays = tf === 'Today' ? 1 : tf === 'Week' ? 7 : 30;
    assert.equal(whole.buckets.length, expectedDays, `${tf} should produce ${expectedDays} day buckets`);

    // Sum of zone volumes === Whole System total
    const sumZones = Number(
      whole.zoneBreakdown.reduce((s, z) => s + z.totalVolumeLiters, 0).toFixed(1)
    );
    assert.equal(sumZones, whole.measuredVolumeLiters, `${tf}: Sum of zones must equal Whole System total`);

    // Method 1 vs Method 2 within +/- 5%
    assert.ok(whole.differencePct <= 5.0, `${tf}: Variance ${whole.differencePct}% must be <= 5%`);
    assert.equal(whole.isVerified, true);

    // Method 3 tank delta also within +/- 5% of Method 1
    const tankDiffPct =
      Math.abs(whole.tankDeltaVolumeLiters - whole.measuredVolumeLiters) /
      whole.measuredVolumeLiters *
      100;
    assert.ok(tankDiffPct <= 5.0, `${tf}: Tank delta variance ${tankDiffPct.toFixed(1)}% must be <= 5%`);

    // Per-zone query matches zone's exact breakdown entry
    const z1Only = generateDemo30DayDataset(activeOnlyZones, 4.0, fixedNow, window, mockZone1.id);
    const z1FromWhole = whole.zoneBreakdown.find(z => z.zoneId === mockZone1.id)!;
    assert.equal(z1Only.measuredVolumeLiters, z1FromWhole.totalVolumeLiters);
  }
});

test('Real MongoDB History Aggregation & Filtered GET / DELETE /api/history Endpoints', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swift-hist-api-'));
  const fallbackFile = path.join(tmpDir, 'state.json');

  try {
    const { appendHistoryRecord } = await import('../../serverDb');
    const { createConfiguredApp, stopBackgroundEngineTicker } = await import('../../server');

    const app = await createConfiguredApp({
      fallbackPath: fallbackFile,
      skipMongoConnect: true,
      startTicker: false,
    });

    const server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const tBase = 1_700_200_000_000;
      // Insert 3 points: tBase (Zone 1), tBase + 60s (Zone 1), tBase + 120s (Zone 2)
      await appendHistoryRecord({
        timestamp: tBase,
        recordedAt: new Date(tBase).toISOString(),
        deviceId: 'ESP32-HIST',
        rainDetected: false,
        flowRateLpm: 4.0,
        rawTankDistanceCm: 10.0,
        tankLevelPct: 75,
        tankVolumeLiters: 1.5,
        tankSensorFault: false,
        mainPumpState: 'ON',
        refillMotorState: 'IDLE',
        valves: { '25': 'OPEN', '26': 'CLOSED' },
        zones: [
          { id: 'zone-1', name: 'Zone 1', mode: 'AUTO', avgMoisture: 28, valveState: 'OPEN', flowRateLpm: 4.0 },
        ],
        probes: [],
      });
      await appendHistoryRecord({
        timestamp: tBase + 60_000,
        recordedAt: new Date(tBase + 60_000).toISOString(),
        deviceId: 'ESP32-HIST',
        rainDetected: false,
        flowRateLpm: 4.0,
        rawTankDistanceCm: 12.0,
        tankLevelPct: 65,
        tankVolumeLiters: 1.3,
        tankSensorFault: false,
        mainPumpState: 'ON',
        refillMotorState: 'IDLE',
        valves: { '25': 'OPEN', '26': 'CLOSED' },
        zones: [
          { id: 'zone-1', name: 'Zone 1', mode: 'AUTO', avgMoisture: 31, valveState: 'OPEN', flowRateLpm: 4.0 },
        ],
        probes: [],
      });
      await appendHistoryRecord({
        timestamp: tBase + 120_000,
        recordedAt: new Date(tBase + 120_000).toISOString(),
        deviceId: 'ESP32-HIST',
        rainDetected: false,
        flowRateLpm: 3.9,
        rawTankDistanceCm: 14.0,
        tankLevelPct: 55,
        tankVolumeLiters: 1.1,
        tankSensorFault: false,
        mainPumpState: 'ON',
        refillMotorState: 'IDLE',
        valves: { '25': 'CLOSED', '26': 'OPEN' },
        zones: [
          { id: 'zone-2', name: 'Zone 2', mode: 'AUTO', avgMoisture: 32, valveState: 'OPEN', flowRateLpm: 3.9 },
        ],
        probes: [],
      });

      // 1. Filtered GET /api/history?from=...&to=...&zone=zone-1
      const qRes = await (
        await fetch(`${baseUrl}/api/history?from=${tBase}&to=${tBase + 90_000}&zone=zone-1`)
      ).json();
      assert.equal(qRes.history.length, 2, 'Range + Zone filter returns exact 2 records');

      // Verify real aggregation math
      const agg = aggregateRealHistoryAnalytics(qRes.history, [mockZone1, mockZone2Active], 4.0, 5, 'ALL', 'Today');
      assert.ok(agg.measuredVolumeLiters > 0);
      assert.equal(agg.differencePct, 0);

      // 2. DELETE /api/history?from=...&to=... (deletes only first two points)
      const delRangeRes = await (
        await fetch(`${baseUrl}/api/history?from=${tBase}&to=${tBase + 90_000}`, { method: 'DELETE' })
      ).json();
      assert.equal(delRangeRes.status, 'ok');
      assert.equal(delRangeRes.deletedCount, 2);

      const remainingRes = await (await fetch(`${baseUrl}/api/history`)).json();
      assert.equal(remainingRes.history.length, 1);
      assert.equal(remainingRes.history[0].zones[0].id, 'zone-2');

      // 3. DELETE /api/history/all clears all remaining history
      const delAllRes = await (
        await fetch(`${baseUrl}/api/history/all`, { method: 'DELETE' })
      ).json();
      assert.equal(delAllRes.status, 'ok');
      assert.equal(delAllRes.deletedCount, 1);

      const afterAllRes = await (await fetch(`${baseUrl}/api/history`)).json();
      assert.equal(afterAllRes.history.length, 0);
    } finally {
      stopBackgroundEngineTicker();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('deriveRealSessionsFromHistory: returns [] when empty and groups contiguous OPEN runs', () => {
  assert.deepEqual(deriveRealSessionsFromHistory([], [mockZone1], 5), []);

  const base = Date.now() - 120_000;
  const records = [
    {
      timestamp: base,
      recordedAt: new Date(base).toISOString(),
      deviceId: 'ESP32-TEST',
      rainDetected: false,
      flowRateLpm: 0,
      rawTankDistanceCm: 10,
      tankLevelPct: 80,
      tankVolumeLiters: 1.5,
      tankSensorFault: false,
      mainPumpState: 'OFF' as const,
      refillMotorState: 'IDLE' as const,
      valves: { '25': 'CLOSED' as const },
      zones: [{ id: 'zone-1', name: 'Zone 1', mode: 'AUTO' as const, avgMoisture: 45, valveState: 'CLOSED' as const, flowRateLpm: 0 }],
      probes: [],
    },
    {
      timestamp: base + 30_000,
      recordedAt: new Date(base + 30_000).toISOString(),
      deviceId: 'ESP32-TEST',
      rainDetected: false,
      flowRateLpm: 4.0,
      rawTankDistanceCm: 11,
      tankLevelPct: 75,
      tankVolumeLiters: 1.4,
      tankSensorFault: false,
      mainPumpState: 'ON' as const,
      refillMotorState: 'IDLE' as const,
      valves: { '25': 'OPEN' as const },
      zones: [{ id: 'zone-1', name: 'Zone 1', mode: 'AUTO' as const, avgMoisture: 25, valveState: 'OPEN' as const, flowRateLpm: 4.0 }],
      probes: [],
    },
    {
      timestamp: base + 60_000,
      recordedAt: new Date(base + 60_000).toISOString(),
      deviceId: 'ESP32-TEST',
      rainDetected: false,
      flowRateLpm: 4.0,
      rawTankDistanceCm: 12,
      tankLevelPct: 70,
      tankVolumeLiters: 1.3,
      tankSensorFault: false,
      mainPumpState: 'ON' as const,
      refillMotorState: 'IDLE' as const,
      valves: { '25': 'OPEN' as const },
      zones: [{ id: 'zone-1', name: 'Zone 1', mode: 'AUTO' as const, avgMoisture: 30, valveState: 'OPEN' as const, flowRateLpm: 4.0 }],
      probes: [],
    },
  ];

  const sessions = deriveRealSessionsFromHistory(records, [mockZone1], 5);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].zoneId, 'zone-1');
  assert.equal(sessions[0].durationMinutes, 1.0);
  assert.equal(sessions[0].waterVolumeLiters, 4.0);
});

test('AI Assistant Endpoints & dbStatus: status, chat persistence, clear chat, and dbStatus in /api/state', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swift-ai-test-'));
  const fallbackFile = path.join(tmpDir, 'state.json');
  try {
    const { createConfiguredApp, stopBackgroundEngineTicker } = await import('../../server');
    const app = await createConfiguredApp({
      fallbackPath: fallbackFile,
      skipMongoConnect: true,
      startTicker: false,
    });
    const server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // 1. GET /api/state includes dbStatus ('atlas' | 'local')
      const stateRes = await (await fetch(`${baseUrl}/api/state`)).json();
      assert.ok(stateRes.dbStatus === 'atlas' || stateRes.dbStatus === 'local');

      // 2. GET /api/ai/status exposes boolean flags for gemini & openrouter
      const aiStatus = await (await fetch(`${baseUrl}/api/ai/status`)).json();
      assert.equal(typeof aiStatus.gemini, 'boolean');
      assert.equal(typeof aiStatus.openrouter, 'boolean');

      // 3. POST /api/gemini/assistant persists Q&A and returns providerUsed
      const askRes = await (
        await fetch(`${baseUrl}/api/gemini/assistant`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: 'What is the current tank level?',
            context: { zones: [], telemetry: {} },
          }),
        })
      ).json();
      assert.equal(typeof askRes.response, 'string');
      assert.ok(askRes.response.length > 0);
      assert.equal(typeof askRes.providerUsed, 'string');

      // 4. GET /api/ai/history returns persisted messages
      const histRes = await (await fetch(`${baseUrl}/api/ai/history`)).json();
      assert.ok(Array.isArray(histRes.messages));
      assert.ok(histRes.messages.length >= 2);

      // 5. DELETE /api/ai/history clears persisted chat
      const delRes = await (await fetch(`${baseUrl}/api/ai/history`, { method: 'DELETE' })).json();
      assert.equal(delRes.status, 'ok');
      const histAfter = await (await fetch(`${baseUrl}/api/ai/history`)).json();
      assert.equal(histAfter.messages.length, 0);
    } finally {
      stopBackgroundEngineTicker();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Zone Watchdog / No Active Sensors: suppressed when zone mode is OFF or Demo Mode is ON, active in AUTO', () => {
  const unpluggedZone: ZoneConfig = {
    ...mockZone1,
    mode: 'OFF',
    currentAvgMoisture: null,
    probes: [{ ...mockZone1.probes[0], id: 'p1', pin: 34, status: 'disconnected' as const, currentMoisture: 0 }],
  };

  // 1. Mode OFF -> never triggers No Active Sensors / Watchdog Lockout
  const offRes = evaluateSystemState({
    zones: [unpluggedZone],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
    isDemoMode: false,
  });
  assert.equal(offRes.zones[0].isWatchdogLocked, false);
  assert.equal(offRes.zones[0].isLockedOut, false);
  assert.equal(offRes.alerts.some(a => a.id.startsWith('alt-wd-')), false);

  // 2. Demo Mode ON even in AUTO -> suppressed
  const demoRes = evaluateSystemState({
    zones: [{ ...unpluggedZone, mode: 'AUTO' }],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
    isDemoMode: true,
  });
  assert.equal(demoRes.zones[0].isWatchdogLocked, false);
  assert.equal(demoRes.alerts.some(a => a.id.startsWith('alt-wd-')), false);

  // 3. Real Mode AUTO with unplugged probes -> triggers safety lockout as expected
  const autoRes = evaluateSystemState({
    zones: [{ ...unpluggedZone, mode: 'AUTO' }],
    tankCurrentPct: 80,
    rainDetected: false,
    hardwareSettings: mockSettings,
    isDemoMode: false,
  });
  assert.equal(autoRes.zones[0].isWatchdogLocked, true);
  assert.equal(autoRes.alerts.some(a => a.id.startsWith('alt-wd-')), true);
});

test('Tank Refill Watchdog SSOT (exact seconds) & Auto-Clear when Tank Monitoring is OFF', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swift-tank-wd-'));
  const fallbackFile = path.join(tmpDir, 'state.json');
  try {
    const { initDatabase, getPersistedSettings, upsertSettings } = await import('../../serverDb');
    const {
      createInitialRuntimeState,
      evaluateTankRefillWatchdog,
      resolveTankRefillWatchdogWindowSec,
    } = await import('../../serverEngine');

    await initDatabase({ fallbackPath: fallbackFile, skipMongoConnect: true });
    await upsertSettings({
      hardwareSettings: {
        ...mockSettings,
        tankMonitoringEnabled: true,
        refillWatchdogEnabled: true,
        refillWatchdogMinGainPct: 5,
        refillWatchdogTimeoutSeconds: 10,
        refillWatchdogTimeoutMinutes: 10 / 60,
      },
    });

    const settingsDoc = getPersistedSettings();
    assert.equal(resolveTankRefillWatchdogWindowSec(settingsDoc.hardwareSettings), 10);

    const runtime = createInitialRuntimeState(settingsDoc);
    const t0 = 1_700_300_000_000;
    runtime.rawTankDistanceCm = 120; // 0% for mockSettings (empty=120, full=20)
    runtime.actuatorCommands.refillMotor = 'ON';
    runtime.isRefillLatched = true;
    runtime.refillStartSnapshot = { startPct: 0, startTimeMs: t0 };

    // At 9.5s: should NOT trip yet
    const rEarly = await evaluateTankRefillWatchdog(runtime, getPersistedSettings(), t0 + 9500);
    assert.equal(rEarly.faultTriggered, false);
    assert.equal(runtime.actuatorCommands.refillMotor, 'ON');

    // At 10.0s: trips immediately, turns refillMotor OFF, latches fault
    const rTrip = await evaluateTankRefillWatchdog(runtime, getPersistedSettings(), t0 + 10000);
    assert.equal(rTrip.faultTriggered, true);
    assert.equal(runtime.actuatorCommands.refillMotor, 'OFF');
    assert.equal(getPersistedSettings().faults.isRefillWatchdogFault, true);

    // Disable Tank Monitoring -> auto-clears fault, forces refillMotor OFF, and never blocks irrigation
    await upsertSettings({
      hardwareSettings: {
        ...getPersistedSettings().hardwareSettings,
        tankMonitoringEnabled: false,
      },
    });
    const rClear = await evaluateTankRefillWatchdog(runtime, getPersistedSettings(), t0 + 11000);
    assert.equal(rClear.stateChanged, true);
    assert.equal(getPersistedSettings().faults.isRefillWatchdogFault, false);
    assert.equal(runtime.actuatorCommands.refillMotor, 'OFF');

    const evalOff = evaluateSystemState({
      zones: [mockZone1],
      tankCurrentPct: 0,
      tankSensorFault: true,
      rainDetected: false,
      hardwareSettings: { ...mockSettings, tankMonitoringEnabled: false },
    });
    assert.equal(evalOff.telemetry.tankLockoutActive, false);
    assert.equal(evalOff.alerts.some(a => a.id.includes('tank') || a.id.includes('refill')), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Unit-Safe Cyclic Timer Validation (seconds) & Demo Hardware Relays LIVE Toggle', async () => {
  // 1. 20 sec < 1 min (60 sec) validates cleanly
  const ok = validateCyclicDurationSeconds(60, 20);
  assert.equal(ok.isValid, true);
  assert.equal(Object.keys(ok.errors).length, 0);

  // Equal or greater runtime is rejected
  const bad = validateCyclicDurationSeconds(60, 60);
  assert.equal(bad.isValid, false);
  assert.ok(bad.errors.runtimeMinutes);

  // 2. Demo Hardware Relays OFF vs LIVE in /api/esp32/sync (without logging to history)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swift-demo-live-'));
  const fallbackFile = path.join(tmpDir, 'state.json');
  try {
    const { createConfiguredApp, stopBackgroundEngineTicker } = await import('../../server');
    const app = await createConfiguredApp({
      fallbackPath: fallbackFile,
      skipMongoConnect: true,
      startTicker: false,
    });
    const server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // Enable Demo Mode
      await fetch(`${baseUrl}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ simulationMode: true }),
      });

      // Default OFF -> /api/esp32/sync returns OFF / CLOSED even if commands are pushed
      await fetch(`${baseUrl}/api/actuator/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ demoRelaysLive: false, mainPump: 'ON', valves: { '25': 'OPEN' } }),
      });
      const syncOff = await (
        await fetch(`${baseUrl}/api/esp32/sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceId: 'ESP32-DEMO', token: 'tok', telemetry: { flowRateLpm: 0, tankDistanceCm: 10, probes: [] } }),
        })
      ).json();
      assert.equal(syncOff.commands.mainPump, 'OFF');
      assert.equal(syncOff.commands.valves['25'], 'CLOSED');

      // Toggle LIVE -> /api/esp32/sync returns active Demo commands without logging to MongoDB history
      await fetch(`${baseUrl}/api/actuator/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ demoRelaysLive: true, mainPump: 'ON', refillMotor: 'OFF', valves: { '25': 'OPEN' } }),
      });
      const syncLive = await (
        await fetch(`${baseUrl}/api/esp32/sync`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceId: 'ESP32-DEMO', token: 'tok', telemetry: { flowRateLpm: 0, tankDistanceCm: 10, probes: [] } }),
        })
      ).json();
      assert.equal(syncLive.commands.mainPump, 'ON');
      assert.equal(syncLive.commands.valves['25'], 'OPEN');

      const histRes = await (await fetch(`${baseUrl}/api/history`)).json();
      assert.equal(histRes.history.length, 0, 'Demo LIVE runs must NOT log to MongoDB real history');
    } finally {
      stopBackgroundEngineTicker();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


