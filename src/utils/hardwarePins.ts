import { GPIOPinDefinition, HardwareSettings, ZoneConfig } from '../types/swift';

// Hard-blocked system pins (Completely hidden from UI allocation)
// GPIO 6-11: Integrated SPI flash
// GPIO 0, 2, 12, 15: Strapping pins (prohibited for relay/actuator connections)
// GPIO 24: Non-existent on ESP32
export const SYSTEM_HARD_BLOCKED_PINS: number[] = [0, 2, 6, 7, 8, 9, 10, 11, 12, 15, 24];

/**
 * Physical Silkscreen to GPIO Mapping for ESP32-30PIN NodeMCU/DevKit.
 */
export const PIN_SILKSCREEN_MAP: Record<number, string> = {
  36: 'VP',
  39: 'VN',
  34: 'D34',
  35: 'D35',
  32: 'D32',
  33: 'D33',
  25: 'D25',
  26: 'D26',
  27: 'D27',
  14: 'D14',
  13: 'D13',
  23: 'D23',
  22: 'D22',
  21: 'D21',
  19: 'D19',
  18: 'D18',
  5: 'D5',
  17: 'D17',
  16: 'D16',
  4: 'D4',
};

/**
 * Formats pin as: "{Silkscreen} (GPIO {pin})" e.g., "D27 (GPIO 27)", "VP (GPIO 36)".
 */
export function formatPinLabel(pin: number): string {
  const silk = PIN_SILKSCREEN_MAP[pin];
  if (silk) {
    return `${silk} (GPIO ${pin})`;
  }
  return `GPIO ${pin}`;
}

/**
 * EXACT 20-PIN ESP32 SAFE ALLOCATOR MATRIX
 * Strictly restricted to these 20 valid safe pins:
 * • ADC1 Input-Only (Soil, 4 pins): VP (36), VN (39), D34 (34), D35 (35)
 * • ADC1 + Bidirectional (Soil or Relay/Sensor, 2 pins): D32 (32), D33 (33)
 * • Bidirectional (Relays, TRIG, ECHO, Flow, Rain, 14 pins):
 *   D25 (25), D26 (26), D27 (27), D14 (14), D13 (13), D23 (23), D22 (22),
 *   D21 (21), D19 (19), D18 (18), D5 (5), D17 (17), D16 (16), D4 (4)
 */
export const ESP32_20PIN_SAFE_POOL: number[] = [
  36, 39, 34, 35, 32, 33, 25, 26, 27, 14, 13, 23, 22, 21, 19, 18, 5, 17, 16, 4,
];

// Alias for backwards compatibility
export const ESP32_19PIN_SAFE_POOL: number[] = ESP32_20PIN_SAFE_POOL;

// ESP32 ADC1 Pins dedicated for analog capacitive soil moisture probes (Max 6)
// Note: ADC2 pins are avoided due to Wi-Fi SAR-ADC multiplexer contention
export const ADC1_SAFE_PINS: number[] = [36, 39, 34, 35, 32, 33];

// ESP32 Input-Only Pins (No internal pull-up/pull-down, cannot drive relays/valves)
export const INPUT_ONLY_PINS: number[] = [36, 39, 34, 35];

// Standard ESP32 16 Bidirectional Pins capable of driving relays / MOSFETs / TRIG / digital in
export const BIDIRECTIONAL_SAFE_PINS: number[] = [
  4, 5, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33,
];

// Alias for backwards compatibility
export const DIGITAL_OUTPUT_SAFE_PINS: number[] = BIDIRECTIONAL_SAFE_PINS;

// Default calibrated ADC values for capacitive soil probes
export const DEFAULT_SOIL_DRY_ADC = 3180; // Calibrated air range 3100–3261
export const DEFAULT_SOIL_WET_ADC = 1300; // Calibrated water range 1200–1400

// Complete 20-pin pinout catalogue for reference and validation
export const ESP32_30PIN_CATALOGUE: GPIOPinDefinition[] = [
  { pin: 36, label: 'VP (GPIO 36)', type: 'input_only', description: 'ADC1_CH0 (VP, Input Only)', isHardBlocked: false, isInputOnly: true, isADC1: true, canDriveActuator: false },
  { pin: 39, label: 'VN (GPIO 39)', type: 'input_only', description: 'ADC1_CH3 (VN, Input Only)', isHardBlocked: false, isInputOnly: true, isADC1: true, canDriveActuator: false },
  { pin: 34, label: 'D34 (GPIO 34)', type: 'input_only', description: 'ADC1_CH6 (Input Only)', isHardBlocked: false, isInputOnly: true, isADC1: true, canDriveActuator: false },
  { pin: 35, label: 'D35 (GPIO 35)', type: 'input_only', description: 'ADC1_CH7 (Input Only)', isHardBlocked: false, isInputOnly: true, isADC1: true, canDriveActuator: false },
  { pin: 32, label: 'D32 (GPIO 32)', type: 'adc1', description: 'ADC1_CH4 / Touch 9 (Bidirectional)', isHardBlocked: false, isInputOnly: false, isADC1: true, canDriveActuator: true },
  { pin: 33, label: 'D33 (GPIO 33)', type: 'adc1', description: 'ADC1_CH5 / Touch 8 (Bidirectional)', isHardBlocked: false, isInputOnly: false, isADC1: true, canDriveActuator: true },
  { pin: 25, label: 'D25 (GPIO 25)', type: 'digital_out', description: 'General IO / DAC1 (Bidirectional)', isHardBlocked: false, isInputOnly: false, isADC1: false, canDriveActuator: true },
  { pin: 26, label: 'D26 (GPIO 26)', type: 'digital_out', description: 'General IO / DAC2 (Bidirectional)', isHardBlocked: false, isInputOnly: false, isADC1: false, canDriveActuator: true },
  { pin: 27, label: 'D27 (GPIO 27)', type: 'digital_out', description: 'General IO / Touch 7 (Bidirectional)', isHardBlocked: false, isInputOnly: false, isADC1: false, canDriveActuator: true },
  { pin: 14, label: 'D14 (GPIO 14)', type: 'digital_out', description: 'General IO / Touch 6 (Bidirectional)', isHardBlocked: false, isInputOnly: false, isADC1: false, canDriveActuator: true },
  { pin: 13, label: 'D13 (GPIO 13)', type: 'digital_out', description: 'General IO / Touch 4 (Bidirectional)', isHardBlocked: false, isInputOnly: false, isADC1: false, canDriveActuator: true },
  { pin: 23, label: 'D23 (GPIO 23)', type: 'digital_out', description: 'General IO / VSPI MOSI (Bidirectional)', isHardBlocked: false, isInputOnly: false, isADC1: false, canDriveActuator: true },
  { pin: 22, label: 'D22 (GPIO 22)', type: 'digital_out', description: 'General IO / I2C SCL (Bidirectional)', isHardBlocked: false, isInputOnly: false, isADC1: false, canDriveActuator: true },
  { pin: 21, label: 'D21 (GPIO 21)', type: 'digital_out', description: 'General IO / I2C SDA (Bidirectional)', isHardBlocked: false, isInputOnly: false, isADC1: false, canDriveActuator: true },
  { pin: 19, label: 'D19 (GPIO 19)', type: 'digital_out', description: 'General IO / VSPI MISO (Bidirectional)', isHardBlocked: false, isInputOnly: false, isADC1: false, canDriveActuator: true },
  { pin: 18, label: 'D18 (GPIO 18)', type: 'digital_out', description: 'General IO / VSPI SCK (Bidirectional)', isHardBlocked: false, isInputOnly: false, isADC1: false, canDriveActuator: true },
  { pin: 5, label: 'D5 (GPIO 5)', type: 'digital_out', description: 'General IO / VSPI CS (Bidirectional)', isHardBlocked: false, isInputOnly: false, isADC1: false, canDriveActuator: true },
  { pin: 17, label: 'D17 (GPIO 17)', type: 'digital_out', description: 'General IO / UART2 TX (Bidirectional)', isHardBlocked: false, isInputOnly: false, isADC1: false, canDriveActuator: true },
  { pin: 16, label: 'D16 (GPIO 16)', type: 'digital_out', description: 'General IO / UART2 RX (Bidirectional)', isHardBlocked: false, isInputOnly: false, isADC1: false, canDriveActuator: true },
  { pin: 4, label: 'D4 (GPIO 4)', type: 'digital_out', description: 'General IO / Touch 0 (Bidirectional)', isHardBlocked: false, isInputOnly: false, isADC1: false, canDriveActuator: true },
];

/**
 * Returns all pins currently assigned across active (non-deleted) zones, pump, flow meter,
 * refill motor, rain sensor, and ultrasonic sensor pins.
 */
export function getCurrentlyAssignedPins(
  zones: ZoneConfig[],
  hardwareSettings: HardwareSettings,
  ignoreZoneId?: string
): Set<number> {
  const assigned = new Set<number>();

  if (hardwareSettings.pumpPin) assigned.add(hardwareSettings.pumpPin);
  if (hardwareSettings.flowMeterPin) assigned.add(hardwareSettings.flowMeterPin);
  if (hardwareSettings.refillMotorPin) assigned.add(hardwareSettings.refillMotorPin);
  if (hardwareSettings.ultrasonicTrigPin) assigned.add(hardwareSettings.ultrasonicTrigPin);
  if (hardwareSettings.ultrasonicEchoPin) assigned.add(hardwareSettings.ultrasonicEchoPin);
  if (hardwareSettings.rainSensorPin) assigned.add(hardwareSettings.rainSensorPin);

  for (const zone of zones) {
    if (zone.isDeleted) continue; // Deleted zones do not hold pins!
    if (ignoreZoneId && zone.id === ignoreZoneId) continue;
    if (zone.valvePin) assigned.add(zone.valvePin);
    for (const probe of zone.probes) {
      if (probe.pin) assigned.add(probe.pin);
    }
  }

  return assigned;
}

/**
 * Live list of unassigned pins ready for assignment.
 * Strictly filtered to the 20 safe pins pool, excluding assigned and user-blocked pins.
 */
export function getAvailableSafePins(
  zones: ZoneConfig[],
  hardwareSettings: HardwareSettings,
  ignoreZoneId?: string
): number[] {
  const assigned = getCurrentlyAssignedPins(zones, hardwareSettings, ignoreZoneId);
  const userBlocked = new Set(hardwareSettings.userBlockedPins.map(p => p.pin));

  return ESP32_20PIN_SAFE_POOL.filter(pin => {
    if (assigned.has(pin)) return false;
    if (userBlocked.has(pin)) return false;
    return true;
  });
}

/**
 * Dropdown pin selector for Analog Capacitive Soil Probes.
 * Restricts strictly to ADC1 pins (36/VP, 39/VN, 34, 35, 32, 33 — max 6) that are unassigned.
 */
export function getSelectablePinsForSoilSensor(
  currentPin: number | null | undefined,
  zones: ZoneConfig[],
  hardwareSettings: HardwareSettings,
  excludePins: number[] = []
): number[] {
  const assigned = getCurrentlyAssignedPins(zones, hardwareSettings);
  const userBlocked = new Set(hardwareSettings.userBlockedPins.map(p => p.pin));
  const excluded = new Set(excludePins.filter(p => p !== currentPin));

  return ADC1_SAFE_PINS.filter(pin => {
    if (excluded.has(pin)) return false;
    if (pin === currentPin) return true; // keep currently assigned pin
    if (assigned.has(pin)) return false;
    if (userBlocked.has(pin)) return false;
    return true;
  });
}

/**
 * Dropdown pin selector for Relays (Main Pump, Refill Motor, Zone Solenoid Valves).
 * Restricts strictly to the 16 bidirectional safe pins (filters out input-only pins 36, 39, 34, 35).
 */
export function getSelectablePinsForRelay(
  currentPin: number | null | undefined,
  zones: ZoneConfig[],
  hardwareSettings: HardwareSettings,
  excludePins: number[] = []
): number[] {
  const assigned = getCurrentlyAssignedPins(zones, hardwareSettings);
  const userBlocked = new Set(hardwareSettings.userBlockedPins.map(p => p.pin));
  const excluded = new Set(excludePins.filter(p => p !== currentPin));

  return BIDIRECTIONAL_SAFE_PINS.filter(pin => {
    if (excluded.has(pin)) return false;
    if (pin === currentPin) return true;
    if (assigned.has(pin)) return false;
    if (userBlocked.has(pin)) return false;
    return true;
  });
}

// Alias for backwards compatibility
export const getSelectablePinsForActuator = getSelectablePinsForRelay;

/**
 * Dropdown pin selector for Ultrasonic Sensor TRIG pin.
 * Restricts strictly to the bidirectional pins.
 */
export function getSelectablePinsForUltrasonicTrig(
  currentPin: number | null | undefined,
  zones: ZoneConfig[],
  hardwareSettings: HardwareSettings
): number[] {
  const pins = getSelectablePinsForRelay(currentPin, zones, hardwareSettings);
  if (currentPin === 5 && !pins.includes(5)) {
    return [5, ...pins];
  }
  return pins;
}

/**
 * Dropdown pin selector for Ultrasonic Sensor ECHO pin.
 * Can be assigned to any of the 20 safe pins (with 5V to 3.3V voltage divider).
 */
export function getSelectablePinsForUltrasonicEcho(
  currentPin: number | null | undefined,
  zones: ZoneConfig[],
  hardwareSettings: HardwareSettings
): number[] {
  const assigned = getCurrentlyAssignedPins(zones, hardwareSettings);
  const userBlocked = new Set(hardwareSettings.userBlockedPins.map(p => p.pin));

  return ESP32_20PIN_SAFE_POOL.filter(pin => {
    if (pin === currentPin) return true;
    if (assigned.has(pin)) return false;
    if (userBlocked.has(pin)) return false;
    return true;
  });
}

/**
 * Dropdown pin selector for Flow Meter.
 * Any of the safe pins, indicating external 10kΩ pull-up required for input-only pins.
 */
export function getSelectablePinsForFlowMeter(
  currentPin: number | null | undefined,
  zones: ZoneConfig[],
  hardwareSettings: HardwareSettings
): { pin: number; label: string; requiresPullUp: boolean }[] {
  const assigned = getCurrentlyAssignedPins(zones, hardwareSettings);
  const userBlocked = new Set(hardwareSettings.userBlockedPins.map(p => p.pin));

  return ESP32_20PIN_SAFE_POOL
    .filter(pin => {
      if (pin === currentPin) return true;
      if (assigned.has(pin)) return false;
      if (userBlocked.has(pin)) return false;
      return true;
    })
    .map(pin => {
      const isInputOnly = INPUT_ONLY_PINS.includes(pin);
      return {
        pin,
        label: isInputOnly
          ? `${formatPinLabel(pin)} (Requires external 10kΩ pull-up)`
          : formatPinLabel(pin),
        requiresPullUp: isInputOnly,
      };
    });
}

/**
 * Dropdown pin selector for Rain Sensor (Digital D0 - Active-LOW).
 */
export function getSelectablePinsForRainSensor(
  isAnalog: boolean,
  currentPin: number | null | undefined,
  zones: ZoneConfig[],
  hardwareSettings: HardwareSettings
): number[] {
  if (isAnalog) {
    return getSelectablePinsForSoilSensor(currentPin, zones, hardwareSettings);
  }
  const assigned = getCurrentlyAssignedPins(zones, hardwareSettings);
  const userBlocked = new Set(hardwareSettings.userBlockedPins.map(p => p.pin));
  return ESP32_20PIN_SAFE_POOL.filter(pin => {
    if (pin === currentPin) return true;
    if (assigned.has(pin)) return false;
    if (userBlocked.has(pin)) return false;
    return true;
  });
}

/**
 * Checks for duplicate pins across all sensors, actuators, pumps, and peripheral devices.
 * Enforces zero duplicate pins.
 */
export function checkDuplicatePins(
  zones: ZoneConfig[],
  hardwareSettings: HardwareSettings,
  candidateZone?: ZoneConfig
): { hasDuplicates: boolean; duplicatePins: number[]; message?: string } {
  const counts = new Map<number, string[]>();

  const recordPin = (pin: number, source: string) => {
    if (!pin) return;
    const existing = counts.get(pin) || [];
    existing.push(source);
    counts.set(pin, existing);
  };

  if (hardwareSettings.pumpPin) recordPin(hardwareSettings.pumpPin, 'Main Pump');
  if (hardwareSettings.flowMeterPin) recordPin(hardwareSettings.flowMeterPin, 'Flow Meter');
  if (hardwareSettings.refillMotorPin) recordPin(hardwareSettings.refillMotorPin, 'Refill Motor');
  if (hardwareSettings.ultrasonicTrigPin) recordPin(hardwareSettings.ultrasonicTrigPin, 'Ultrasonic TRIG');
  if (hardwareSettings.ultrasonicEchoPin) recordPin(hardwareSettings.ultrasonicEchoPin, 'Ultrasonic ECHO');
  if (hardwareSettings.rainSensorPin) recordPin(hardwareSettings.rainSensorPin, 'Rain Sensor');

  for (const u of hardwareSettings.userBlockedPins) {
    recordPin(u.pin, `Blocked: ${u.purpose}`);
  }

  for (const z of zones) {
    if (z.isDeleted) continue;
    if (candidateZone && z.id === candidateZone.id) continue;
    if (z.valvePin) recordPin(z.valvePin, `${z.name} Valve`);
    for (const p of z.probes) {
      if (p.pin) recordPin(p.pin, `${z.name} - ${p.label}`);
    }
  }

  if (candidateZone) {
    if (candidateZone.valvePin) recordPin(candidateZone.valvePin, `${candidateZone.name} Valve`);
    for (const p of candidateZone.probes) {
      if (p.pin) recordPin(p.pin, `${candidateZone.name} - ${p.label}`);
    }
  }

  const duplicates: number[] = [];
  const details: string[] = [];
  counts.forEach((sources, pin) => {
    if (sources.length > 1) {
      duplicates.push(pin);
      details.push(`${formatPinLabel(pin)} used by [${sources.join(', ')}]`);
    }
  });

  return {
    hasDuplicates: duplicates.length > 0,
    duplicatePins: duplicates,
    message: duplicates.length > 0
      ? `Duplicate pin collision detected: ${details.join('; ')}`
      : undefined,
  };
}

/**
 * Checks if a pin is registered in User-Blocked pins.
 */
export function isPinUserBlocked(pin: number, userBlockedPins: { pin: number }[]): boolean {
  return userBlockedPins.some(p => p.pin === pin);
}

/**
 * Checks if raw ADC reading exhibits out-of-bounds noise or open circuit.
 * Default capacitive calibration: Dry ~3180 (air range 3100-3261), Wet ~1300 (water range 1200-1400).
 * Extreme values (< 200 or > 4000) indicate disconnected probe wire, short circuit, or open circuit.
 */
export function isAdcReadingAbnormal(rawAdc: number): boolean {
  return rawAdc < 200 || rawAdc > 4000;
}

/**
 * Computes calibrated moisture percentage from raw ADC reading.
 */
export function calculateMoisturePct(rawAdc: number, dryAdc: number, wetAdc: number): number {
  if (dryAdc === wetAdc) return 0;
  // Moisture increases as capacitance increases, which lowers the oscillator frequency and ADC voltage
  // Higher rawAdc = Drier soil (0%), Lower rawAdc = Wetter soil (100%)
  const percentage = ((dryAdc - rawAdc) / (dryAdc - wetAdc)) * 100;
  return Math.max(0, Math.min(100, Math.round(percentage)));
}

export type ProbeLedStatus = 'green' | 'yellow' | 'red';

export function getProbeLedStatus(
  probe: { pin: number; status?: string; currentRawAdc?: number },
  userBlockedPins: { pin: number }[]
): { status: ProbeLedStatus; tooltip: string } {
  if (isPinUserBlocked(probe.pin, userBlockedPins)) {
    return { status: 'yellow', tooltip: 'Pin user-blocked in Settings (ignored in math average)' };
  }
  const adc = probe.currentRawAdc ?? 0;
  if (
    probe.status === 'disconnected' ||
    probe.status === 'abnormal' ||
    isAdcReadingAbnormal(adc) ||
    adc <= 0
  ) {
    return { status: 'red', tooltip: 'Probe disconnected or abnormal ADC voltage (<0.1V or >3.0V)' };
  }
  return { status: 'green', tooltip: 'Probe active, healthy, and updating' };
}
