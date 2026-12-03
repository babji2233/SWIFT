export type SignalType = 'Digital Out' | 'Analog In' | 'Interrupt' | 'I2C' | 'UART';

export type ESP32PinType = 'adc1' | 'digital_out' | 'input_only' | 'hard_blocked' | 'general_io';

export interface GPIOPinDefinition {
  pin: number;
  label: string;
  type: ESP32PinType;
  description: string;
  isHardBlocked: boolean;
  isInputOnly: boolean;
  isADC1: boolean;
  canDriveActuator: boolean;
}

export interface SoilProbeConfig {
  id: string;
  label: string;
  pin: number;
  dryAdc: number;
  wetAdc: number;
  currentRawAdc: number;
  currentMoisture: number;
  status: 'active' | 'user_blocked' | 'disconnected' | 'abnormal';
}

export type ZoneMode = 'AUTO' | 'SEMI-AUTO' | 'MANUAL' | 'OFF';
export type ZoneWorkingStatus = 'healthy' | 'warning' | 'fault_locked' | 'off';

export interface ZoneConfig {
  id: string;
  name: string;
  cropType: string;
  enabled: boolean;
  mode: ZoneMode;
  valvePin: number;
  valveState: 'OPEN' | 'CLOSED';
  rainCutoffOverride: boolean;
  isDeleted?: boolean; // If true, preserved for analytics & audit only
  deletedAt?: string;

  // AUTO mode setpoints
  startMoistureThreshold: number; // e.g. <= 30%
  stopMoistureThreshold: number;  // e.g. >= 45%

  // SEMI-AUTO mode
  cycleIntervalHours: number;    // e.g. every 6 hours
  runtimeMinutes: number;         // e.g. run for 8 minutes
  nextScheduledRun?: string;
  semiAutoLastCycleMs?: number | null;

  // MANUAL mode
  maxManualRuntimeMinutes: number; // e.g. 15 minutes safety ceiling
  isManualWateringActive?: boolean;
  manualTimeRemainingSeconds?: number;
  manualEndsAtMs?: number | null;

  // Probes
  probes: SoilProbeConfig[];

  // Live telemetry
  currentAvgMoisture: number | null;
  zoneFlowRate: number; // L/min

  // Watchdog & Fault State (Safety 5)
  isWatchdogLocked: boolean;
  isLockedOut?: boolean; // SSOT unified lockout flag
  watchdogFaultReason?: string;
  wateringStartedAt?: string;
  moistureAtWateringStart?: number;
  watchdogTimerSeconds?: number;
  minMoistureGainPercent?: number; // default: 2%
  responseWindowMinutes?: number;  // default: 6 minutes
  watchdogAction?: 'STOP_VALVE' | 'ALERT_ONLY'; // default: 'STOP_VALVE'
  applicableModes?: ZoneMode[];    // default: ['AUTO', 'SEMI-AUTO', 'MANUAL']

  // Preemption & Priority Interlocks
  isPreemptedByManual?: boolean;
  preemptedByZoneName?: string;

  // Sparkline history (recent moisture points)
  moistureHistory: { time: string; moisture: number }[];
}

export interface IrrigationSession {
  id: string;
  timestamp: string;
  zoneId: string;
  zoneName: string;
  isZoneDeleted?: boolean;
  mode: ZoneMode;
  durationMinutes: number;
  waterVolumeLiters: number;
  terminationStatus: 'Normal Setpoint' | 'Rain Cutoff' | 'Watchdog Lockout' | 'Manual Stop' | 'Tank Floor Cutoff' | 'Low Flow Cutoff';
}

export interface HardwareSettings {
  boardProfile: string; // 'ESP32-30PIN'
  pumpPin: number;
  pumpCapacityLpm: number; // default: 4.0 L/min (for Method 2 Water Analytics)
  flowMeterPin: number; // default: 19 (D19)
  flowMeterKFactor: number; // pulses per liter: 419 p/L (calibration factor 6.98 for ZJ-S201)
  lowFlowCutoffEnabled?: boolean; // default: true — toggle Safety 4 dry-run cutoff
  lowFlowCutoffThresholdLpm: number; // default: 0.8 L/min (0 allowed for dry bench testing)
  lowFlowAction: 'alert_only' | 'alert_and_stop_pump';
  offlineAutonomousFallback: 'AUTO' | 'SEMI-AUTO'; // Fallback ON -> AUTO, OFF -> SEMI-AUTO
  loggingPaused?: boolean; // default: false — pauses MongoDB history logging when true
  loggingIntervalSec?: number; // default: 5 — minimum interval in seconds between saved history points

  // Rain Sensor (Digital ON/OFF only - Active-LOW)
  rainSensorPin: number; // default: 4 (D4)

  // Tank Configuration & Ultrasonic Calibration
  tankMonitoringEnabled: boolean;
  tankCapacityLiters: number; // e.g. 1000 L
  tankHeightCm: number;        // e.g. 120 cm
  emptyDistanceCm: number;     // e.g. 120 cm [0% level distance]
  fullDistanceCm: number;      // e.g. 20 cm [100% level distance]
  tankSensorType: 'Ultrasonic (JSN-SR04T)' | 'HC-SR04 Moisture Shield';
  tankLowLevelCutoffPct?: number; // Deprecated 10% cutoff - replaced by 0% refill latching
  tankLowLevelAlertPct: number;  // e.g. 15%

  // Ultrasonic & Refill Motor Pin Allocation
  ultrasonicTrigPin: number;   // Bidirectional pin (e.g. 5)
  ultrasonicEchoPin: number;   // 20-pin pool with 5V divider (e.g. 18)
  refillMotorPin: number;      // Relay digital out (e.g. 14)

  // 0% / 100% Anti-Ripple Sub-Minute Delay Timers (< 60 sec)
  lowLevelDelayEnabled: boolean;
  lowLevelDelaySeconds: number; // 1 - 59 sec
  fullLevelDelayEnabled: boolean;
  fullLevelDelaySeconds: number; // 1 - 59 sec

  // Tank Refill Watchdog — Pipeline Issue Detection
  refillWatchdogEnabled: boolean; // default: true
  refillWatchdogMinGainPct: number; // default: 5%
  refillWatchdogTimeoutMinutes: number; // default: 3 min
  refillWatchdogTimeoutSeconds?: number; // exact seconds SSOT (e.g. 10s when set to 10 sec)

  // User-blocked pins (for OLED, I2C, LEDs)
  userBlockedPins: { pin: number; purpose: string }[];
}

export interface SystemTelemetry {
  isEsp32Connected: boolean;
  isWifiConnected: boolean;
  lastSyncTimestamp: string;
  lastSyncTimeMs?: number;
  pollingFrequencySec: number; // 2 or 5
  rainDetected: boolean;
  isMainPumpActive?: boolean;
  mainPumpState: 'ON' | 'OFF';
  isPumpInPrimingGrace?: boolean;
  refillMotorState: 'REFILLING' | 'IDLE';
  isRefillMotorActive?: boolean;
  lowLevelTimerRemainingSeconds?: number | null;
  fullLevelTimerRemainingSeconds?: number | null;
  systemFlowRateLpm: number;
  tankCurrentVolumeLiters: number;
  tankCurrentPct: number;
  tankDistanceCm?: number;
  rawTankDistanceCm?: number;
  tankSensorFault?: boolean;
  tankLockoutActive?: boolean;
  tankLockoutMessage?: string;
  isRefillWatchdogFault?: boolean;
  refillFaultReason?: string;
  lowFlowLockout?: boolean;
  lowFlowLockoutReason?: string;
  rainLockoutActive?: boolean;
  activeOpenValvesCount?: number;
}

export interface AlertItem {
  id: string;
  code?: string;
  timestamp: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  description: string;
  zoneId?: string;
  zoneName?: string;
  isZoneDeleted?: boolean;
  active: boolean;
  resolvedAt?: string;
  createdAtMs?: number;
  resolvedAtMs?: number;
}

export interface TelemetryHistoryPoint {
  id?: string;
  timestamp: number;
  recordedAt: string;
  deviceId: string;
  rainDetected: boolean;
  flowRateLpm: number;
  rawTankDistanceCm: number | null;
  tankLevelPct: number | null;
  tankVolumeLiters: number;
  tankSensorFault: boolean;
  mainPumpState: 'ON' | 'OFF';
  refillMotorState: 'REFILLING' | 'IDLE';
  valves: Record<string, 'OPEN' | 'CLOSED'>;
  zones: {
    id: string;
    name: string;
    mode: ZoneMode;
    avgMoisture: number | null;
    valveState: 'OPEN' | 'CLOSED';
    flowRateLpm: number;
  }[];
  probes: { pin: number; rawAdc: number; moisturePct: number; fault: boolean }[];
}

export interface PersistedFaultState {
  lowFlowLockout: boolean;
  lowFlowLockoutReason?: string;
  lowFlowTriggeredAtMs?: number | null;
  isRefillWatchdogFault: boolean;
  refillFaultReason?: string;
}

export interface MongoStatusInfo {
  connected: boolean;
  configured: boolean;
  dbStatus: 'atlas' | 'local';
  database: string;
  lastError: string | null;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  providerUsed?: string;
  tierUsed?: string;
  fallbackReason?: string;
  timestamp: string;
  timestampMs: number;
}

export interface WaterReconciliation {
  measuredVolumeLiters: number;
  pumpRuntimeVolumeLiters: number;
  tankDeltaVolumeLiters: number;
  differencePct: number;
  isVerified: boolean;
}
