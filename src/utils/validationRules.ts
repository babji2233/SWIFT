/**
 * SWIFT Strict Input Validation Rules
 * Enforces non-negative numbers, valid non-zero fields, clamped percentages (0–100%),
 * and proper ADC calibration ranges (200–4095 with Dry > Wet).
 */

export interface ValidationResult {
  isValid: boolean;
  error?: string;
}

/**
 * Validates that a numeric input is non-negative (>= 0).
 */
export function validateNonNegative(value: number, fieldName: string): ValidationResult {
  if (value < 0) {
    return {
      isValid: false,
      error: `${fieldName} cannot be negative. Value must be >= 0.`,
    };
  }
  return { isValid: true };
}

/**
 * Validates that a numeric input is strictly positive (> 0).
 * Blocks 0 and negative numbers.
 */
export function validatePositiveNonZero(value: number, fieldName: string, minAllowed = 0.001): ValidationResult {
  if (isNaN(value) || value <= 0 || value < minAllowed) {
    return {
      isValid: false,
      error: `${fieldName} must be greater than 0.`,
    };
  }
  return { isValid: true };
}

/**
 * Validates percentage values (0–100%).
 */
export function validatePercentage(value: number, fieldName = 'Percentage'): ValidationResult {
  if (isNaN(value) || value < 0 || value > 100) {
    return {
      isValid: false,
      error: `${fieldName} must be between 0% and 100%.`,
    };
  }
  return { isValid: true };
}

/**
 * Clamps a percentage value strictly to [0, 100].
 */
export function clampPercentage(value: number): number {
  if (isNaN(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

/**
 * Validates AUTO Mode moisture thresholds:
 * - Both must be in [0, 100]
 * - Start must be strictly less than Stop
 * - Start must be at least 5% below Stop (Auto Threshold Guard)
 */
export function validateAutoMoistureThresholds(
  startPct: number,
  stopPct: number
): ValidationResult {
  const startCheck = validatePercentage(startPct, 'Start Threshold');
  if (!startCheck.isValid) return startCheck;

  const stopCheck = validatePercentage(stopPct, 'Stop Threshold');
  if (!stopCheck.isValid) return stopCheck;

  if (startPct >= stopPct) {
    return {
      isValid: false,
      error: `Start Threshold (${startPct}%) must be less than Stop Threshold (${stopPct}%).`,
    };
  }

  if (startPct > stopPct - 5) {
    return {
      isValid: false,
      error: `Start Threshold (${startPct}%) must be at least 5% below Stop Threshold (${stopPct}%). Enforced limit: <= ${stopPct - 5}%.`,
    };
  }

  return { isValid: true };
}

/**
 * Validates Capacitive Soil Moisture Probes:
 * - Dry ADC and Wet ADC must be clamped within [200, 4095]
 * - Dry ADC must be strictly greater than Wet ADC
 */
export function validateSoilAdcCalibration(
  dryAdc: number,
  wetAdc: number
): ValidationResult {
  if (isNaN(dryAdc) || dryAdc < 200 || dryAdc > 4095) {
    return {
      isValid: false,
      error: `Dry ADC (${dryAdc}) must be within calibrated range 200–4095.`,
    };
  }

  if (isNaN(wetAdc) || wetAdc < 200 || wetAdc > 4095) {
    return {
      isValid: false,
      error: `Wet ADC (${wetAdc}) must be within calibrated range 200–4095.`,
    };
  }

  if (dryAdc <= wetAdc) {
    return {
      isValid: false,
      error: `Dry ADC (0% air = ${dryAdc}) must be strictly greater than Wet ADC (100% water = ${wetAdc}).`,
    };
  }

  return { isValid: true };
}

/**
 * Validates Tank Dimensions:
 * - Capacity > 0
 * - Empty distance > 0, full distance >= 0
 * - Empty distance - Full distance >= 5 cm
 */
export function validateTankParameters(
  tankCapacityLiters: number,
  emptyDistanceCm: number,
  fullDistanceCm: number
): ValidationResult {
  const capCheck = validatePositiveNonZero(tankCapacityLiters, 'Tank Capacity');
  if (!capCheck.isValid) return capCheck;

  if (emptyDistanceCm <= 0) {
    return { isValid: false, error: 'Empty Distance must be greater than 0 cm.' };
  }
  if (fullDistanceCm < 0) {
    return { isValid: false, error: 'Full Distance cannot be negative.' };
  }

  const gap = emptyDistanceCm - fullDistanceCm;
  if (gap < 5) {
    return {
      isValid: false,
      error: `Minimum 5 cm physical gap required between Empty Distance (${emptyDistanceCm} cm) and Full Distance (${fullDistanceCm} cm). Current gap is ${gap.toFixed(1)} cm.`,
    };
  }

  return { isValid: true };
}

/**
 * Validates Pump and Flow Parameters:
 * - Pump rated capacity > 0
 * - Flow meter K-factor > 0
 * - Low flow cutoff >= 0 and < pump capacity
 */
export function validatePumpFlowParameters(
  pumpCapacityLpm: number,
  flowMeterKFactor: number,
  lowFlowCutoffThresholdLpm: number
): ValidationResult {
  const pumpCheck = validatePositiveNonZero(pumpCapacityLpm, 'Pump Rated Capacity');
  if (!pumpCheck.isValid) return pumpCheck;

  const kCheck = validatePositiveNonZero(flowMeterKFactor, 'Flow Meter K-Factor (Pulses/L)');
  if (!kCheck.isValid) return kCheck;

  if (lowFlowCutoffThresholdLpm < 0) {
    return { isValid: false, error: 'Low Flow Cutoff Threshold cannot be negative.' };
  }

  if (lowFlowCutoffThresholdLpm >= pumpCapacityLpm) {
    return {
      isValid: false,
      error: `Low Flow Threshold (${lowFlowCutoffThresholdLpm} L/min) cannot be greater than or equal to Pump Capacity (${pumpCapacityLpm} L/min).`,
    };
  }

  return { isValid: true };
}
