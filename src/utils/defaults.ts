import {
  HardwareSettings,
  IrrigationSession,
  PersistedFaultState,
  ZoneConfig,
} from '../types/swift';

export const DEFAULT_HARDWARE_SETTINGS: HardwareSettings = {
  boardProfile: 'ESP32-30PIN',
  pumpPin: 27,
  pumpCapacityLpm: 4.0,
  flowMeterPin: 19,
  flowMeterKFactor: 419, // ZJ-S201, 419 pulses/L (calibration factor 6.98)
  lowFlowCutoffEnabled: true,
  lowFlowCutoffThresholdLpm: 0.8,
  lowFlowAction: 'alert_and_stop_pump',
  offlineAutonomousFallback: 'AUTO',
  loggingPaused: false,
  loggingIntervalSec: 5,
  rainSensorPin: 4, // D4 (GPIO 4) Digital In — Active-LOW
  tankMonitoringEnabled: true,
  tankCapacityLiters: 1.85,
  tankHeightCm: 25,
  emptyDistanceCm: 24.1, // 0%
  fullDistanceCm: 5.4,   // 100%
  ultrasonicTrigPin: 5,
  ultrasonicEchoPin: 18,
  refillMotorPin: 14,
  lowLevelDelayEnabled: false,
  lowLevelDelaySeconds: 10,
  fullLevelDelayEnabled: false,
  fullLevelDelaySeconds: 10,
  refillWatchdogEnabled: true,
  refillWatchdogMinGainPct: 5,
  refillWatchdogTimeoutMinutes: 3,
  tankSensorType: 'Ultrasonic (JSN-SR04T)',
  tankLowLevelCutoffPct: 10,
  tankLowLevelAlertPct: 15,
  userBlockedPins: [
    { pin: 22, purpose: 'OLED Display (I2C SCL)' },
    { pin: 23, purpose: 'Status LED Matrix' },
    { pin: 21, purpose: 'OLED Display (I2C SDA)' },
  ],
};

export const DEFAULT_ZONES: ZoneConfig[] = [
  {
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
    isManualWateringActive: false,
    manualTimeRemainingSeconds: 0,
    isWatchdogLocked: false,
    isLockedOut: false,
    minMoistureGainPercent: 2,
    responseWindowMinutes: 6,
    watchdogAction: 'STOP_VALVE',
    applicableModes: ['AUTO', 'SEMI-AUTO', 'MANUAL'],
    probes: [
      {
        id: 'z1-p1',
        label: 'Soil S1',
        pin: 32,
        dryAdc: 3180,
        wetAdc: 1300,
        currentRawAdc: 2500,
        currentMoisture: 36,
        status: 'active',
      },
      {
        id: 'z1-p2',
        label: 'Soil S2',
        pin: 33,
        dryAdc: 3180,
        wetAdc: 1300,
        currentRawAdc: 2260,
        currentMoisture: 49,
        status: 'active',
      },
    ],
    currentAvgMoisture: 42,
    zoneFlowRate: 0.0,
    wateringStartedAt: 'Today, 12:43 AM',
    moistureHistory: [
      { time: '10:00', moisture: 34 },
      { time: '11:00', moisture: 35 },
      { time: '12:00', moisture: 36 },
      { time: '13:00', moisture: 36 },
      { time: '14:00', moisture: 37 },
      { time: '15:00', moisture: 42 },
      { time: '16:00', moisture: 42 },
    ],
  },
  {
    id: 'zone-2',
    name: 'Zone 2 — Vegetables',
    cropType: 'Vegetables (Raised Bed)',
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
    isManualWateringActive: false,
    manualTimeRemainingSeconds: 0,
    isWatchdogLocked: false,
    isLockedOut: false,
    minMoistureGainPercent: 2,
    responseWindowMinutes: 6,
    watchdogAction: 'STOP_VALVE',
    applicableModes: ['AUTO', 'SEMI-AUTO', 'MANUAL'],
    probes: [
      {
        id: 'z2-p1',
        label: 'Soil S1',
        pin: 34,
        dryAdc: 3180,
        wetAdc: 1300,
        currentRawAdc: 2430,
        currentMoisture: 40,
        status: 'active',
      },
      {
        id: 'z2-p2',
        label: 'Soil S2',
        pin: 35,
        dryAdc: 3180,
        wetAdc: 1300,
        currentRawAdc: 2350,
        currentMoisture: 44,
        status: 'active',
      },
    ],
    currentAvgMoisture: 42,
    zoneFlowRate: 0.0,
    moistureHistory: [
      { time: '10:00', moisture: 41 },
      { time: '11:00', moisture: 41 },
      { time: '12:00', moisture: 42 },
      { time: '13:00', moisture: 42 },
      { time: '14:00', moisture: 43 },
      { time: '15:00', moisture: 42 },
      { time: '16:00', moisture: 42 },
    ],
  },
  {
    id: 'zone-3-deleted',
    name: 'Zone 3 — New Bed',
    cropType: 'Berries (Acidic Soil)',
    enabled: false,
    mode: 'OFF',
    valvePin: 0,
    valveState: 'CLOSED',
    rainCutoffOverride: false,
    isDeleted: true,
    deletedAt: '2026-11-06T14:30:00Z',
    startMoistureThreshold: 30,
    stopMoistureThreshold: 45,
    cycleIntervalHours: 6,
    runtimeMinutes: 10,
    maxManualRuntimeMinutes: 15,
    probes: [],
    currentAvgMoisture: 0,
    zoneFlowRate: 0,
    isWatchdogLocked: false,
    isLockedOut: false,
    minMoistureGainPercent: 2,
    responseWindowMinutes: 6,
    watchdogAction: 'STOP_VALVE',
    applicableModes: ['AUTO', 'SEMI-AUTO', 'MANUAL'],
    moistureHistory: [],
  },
];

export const DEFAULT_IRRIGATION_SESSIONS: IrrigationSession[] = [
  {
    id: 'sess-1',
    timestamp: 'Today, 12:43 AM',
    zoneId: 'zone-1',
    zoneName: 'Zone 1 — Tomato Bed',
    mode: 'AUTO',
    durationMinutes: 10,
    waterVolumeLiters: 112.4,
    terminationStatus: 'Normal Setpoint',
  },
  {
    id: 'sess-2',
    timestamp: 'Yesterday, 02:40 PM',
    zoneId: 'zone-2',
    zoneName: 'Zone 2 — Vegetables',
    mode: 'AUTO',
    durationMinutes: 15,
    waterVolumeLiters: 130.0,
    terminationStatus: 'Normal Setpoint',
  },
  {
    id: 'sess-3',
    timestamp: 'Yesterday, 08:15 AM',
    zoneId: 'zone-1',
    zoneName: 'Zone 1 — Tomato Bed',
    mode: 'AUTO',
    durationMinutes: 4.3,
    waterVolumeLiters: 61.6,
    terminationStatus: 'Normal Setpoint',
  },
  {
    id: 'sess-4',
    timestamp: '3 Days Ago, 06:00 AM',
    zoneId: 'zone-3-deleted',
    zoneName: 'Zone 3 — New Bed',
    isZoneDeleted: true,
    mode: 'SEMI-AUTO',
    durationMinutes: 8.7,
    waterVolumeLiters: 106.7,
    terminationStatus: 'Normal Setpoint',
  },
];

export const DEFAULT_FAULT_STATE: PersistedFaultState = {
  lowFlowLockout: false,
  lowFlowLockoutReason: undefined,
  lowFlowTriggeredAtMs: null,
  isRefillWatchdogFault: false,
  refillFaultReason: undefined,
};

/**
 * Extracts live dynamic ESP32 GPIO assignments from HardwareSettings & Zones.
 */
export function extractDynamicPins(
  hardwareSettings: HardwareSettings,
  zones: ZoneConfig[]
): {
  mainPumpPin: number;
  refillMotorPin: number;
  flowPin: number;
  rainPin: number;
  trigPin: number;
  echoPin: number;
  soilPins: number[];
} {
  const activeSoilPins = zones
    .filter(z => !z.isDeleted)
    .flatMap(z => z.probes.map(p => p.pin))
    .filter((pin): pin is number => typeof pin === 'number' && pin > 0);
  const uniqueSoilPins = Array.from(new Set(activeSoilPins));

  return {
    mainPumpPin: hardwareSettings.pumpPin || 27,
    refillMotorPin: hardwareSettings.refillMotorPin || 14,
    flowPin: hardwareSettings.flowMeterPin || 19,
    rainPin: hardwareSettings.rainSensorPin || 4,
    trigPin: hardwareSettings.ultrasonicTrigPin || 5,
    echoPin: hardwareSettings.ultrasonicEchoPin || 18,
    soilPins: uniqueSoilPins.length > 0 ? uniqueSoilPins : [34],
  };
}

/**
 * Builds the `valves` command map for all active zone valve GPIOs.
 */
export function extractValveCommands(
  zones: ZoneConfig[],
  forceClosed = false
): Record<string, 'OPEN' | 'CLOSED'> {
  const valves: Record<string, 'OPEN' | 'CLOSED'> = {};
  for (const z of zones) {
    if (!z.isDeleted && z.valvePin > 0) {
      valves[String(z.valvePin)] = forceClosed ? 'CLOSED' : (z.valveState === 'OPEN' ? 'OPEN' : 'CLOSED');
    }
  }
  return valves;
}
