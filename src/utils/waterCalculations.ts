import { IrrigationSession, WaterReconciliation, ZoneConfig } from '../types/swift';

/**
 * Formats tank volume respecting capacity thresholds:
 * - If capacity < 20: 2 decimal places (e.g. 1.05 L)
 * - If capacity >= 20: 1 decimal place (e.g. 42.5 L)
 * Clamps volume strictly to [0, capacity].
 */
export function formatTankVolume(liters: number, capacity: number): string {
  const safeCapacity = Math.max(0.1, capacity || 1.85);
  const clamped = Math.max(0, Math.min(safeCapacity, liters));
  return safeCapacity < 20 ? clamped.toFixed(2) : clamped.toFixed(1);
}

export function formatTankCapacity(capacity: number): string {
  const safeCapacity = Math.max(0.1, capacity || 1.85);
  return safeCapacity < 20 ? safeCapacity.toFixed(2) : safeCapacity.toFixed(1);
}

/**
 * Calculates 2-point ultrasonic tank percentage and liters:
 * tankPercent = clamp(((emptyDistanceCm - rawTankDistanceCm) / (emptyDistanceCm - fullDistanceCm)) * 100, 0, 100)
 */
export function calculateTankLevelMetrics(
  rawDistanceCm: number | null | undefined,
  emptyOrSettings: number | { emptyDistanceCm?: number; fullDistanceCm?: number; tankCapacityLiters?: number },
  fullDistanceCm?: number,
  tankCapacityLiters?: number
): {
  tankLevelPct: number | null;
  tankVolumeLiters: number;
  tankSensorFault: boolean;
  status: 'OK' | 'ERR';
} {
  let emptyD: number;
  let fullD: number;
  let capacity: number;

  if (typeof emptyOrSettings === 'object' && emptyOrSettings !== null) {
    emptyD = emptyOrSettings.emptyDistanceCm ?? 24.1;
    fullD = emptyOrSettings.fullDistanceCm ?? 5.4;
    capacity = emptyOrSettings.tankCapacityLiters ?? 1.85;
  } else {
    emptyD = emptyOrSettings;
    fullD = fullDistanceCm ?? 5.4;
    capacity = tankCapacityLiters ?? 1.85;
  }

  if (rawDistanceCm === null || rawDistanceCm === undefined || isNaN(rawDistanceCm) || rawDistanceCm <= 0) {
    return {
      tankLevelPct: null,
      tankVolumeLiters: 0,
      tankSensorFault: true,
      status: 'ERR',
    };
  }

  const denominator = emptyD - fullD;
  if (denominator <= 0) {
    return {
      tankLevelPct: 0,
      tankVolumeLiters: 0,
      tankSensorFault: false,
      status: 'OK',
    };
  }

  const rawPct = ((emptyD - rawDistanceCm) / denominator) * 100;
  const clampedPct = Math.max(0, Math.min(100, rawPct));
  const tankLevelPct = Number(clampedPct.toFixed(1));
  const rawLiters = (clampedPct / 100) * capacity;
  const tankVolumeLiters = Number(Math.max(0, Math.min(capacity, rawLiters)).toFixed(2));

  return {
    tankLevelPct,
    tankVolumeLiters,
    tankSensorFault: false,
    status: 'OK',
  };
}

/**
 * 3-Way Water Reconciliation calculation.
 *
 * Method 1 (Authoritative): Inline pulse meter integration.
 * Method 2 (Secondary): Pump Runtime (min) * Pump Rated Capacity (L/min).
 * Method 3 (Volumetric Check): Tank level delta in Liters.
 */
export function calculateReconciliation(
  sessions: IrrigationSession[],
  pumpCapacityLpm: number,
  tankDeltaLiters: number,
  isTankMonitoringEnabled: boolean
): WaterReconciliation {
  // Method 1: Sum of measured volumes from flow meter
  const measuredVolumeLiters = sessions.reduce((acc, s) => acc + s.waterVolumeLiters, 0);

  // Method 2: Sum of runtime * rated pump capacity
  const totalRuntimeMinutes = sessions.reduce((acc, s) => acc + s.durationMinutes, 0);
  const pumpRuntimeVolumeLiters = totalRuntimeMinutes * pumpCapacityLpm;

  // Method 3: Tank delta (0 if tank monitoring is disabled)
  const tankDeltaVolumeLiters = isTankMonitoringEnabled ? Math.max(0, tankDeltaLiters) : 0;

  // Measurement difference percentage comparing Method 1 & Method 2
  let differencePct = 0;
  if (measuredVolumeLiters > 0) {
    differencePct = Math.abs(measuredVolumeLiters - pumpRuntimeVolumeLiters) / measuredVolumeLiters * 100;
  }

  // Verified if variance is within acceptable +/- 5% bound
  const isVerified = differencePct <= 5.0;

  return {
    measuredVolumeLiters: Math.round(measuredVolumeLiters * 10) / 10,
    pumpRuntimeVolumeLiters: Math.round(pumpRuntimeVolumeLiters * 10) / 10,
    tankDeltaVolumeLiters: Math.round(tankDeltaVolumeLiters * 10) / 10,
    differencePct: Math.round(differencePct * 10) / 10,
    isVerified,
  };
}

export interface ZoneWaterSummary {
  zoneId: string;
  displayName: string;
  cropType: string;
  isDeleted: boolean;
  totalVolumeLiters: number;
  totalRuntimeMinutes: number;
  sessionsCount: number;
  percentageOfTotal: number;
  runtimeEstimateVolumeLiters: number;
}

/**
 * Computes per-zone water usage breakdown from historical irrigation sessions,
 * ensuring all past sessions for deleted zones are preserved with the "(Deleted)" tag.
 */
export function calculateZoneWaterBreakdown(
  sessions: IrrigationSession[],
  allZones: ZoneConfig[],
  pumpCapacityLpm: number
): ZoneWaterSummary[] {
  const zoneMap = new Map<string, { name: string; crop: string; isDeleted: boolean }>();

  // Map known zones
  for (const z of allZones) {
    zoneMap.set(z.id, {
      name: z.name,
      crop: z.cropType,
      isDeleted: !!z.isDeleted,
    });
  }

  // Accumulate per zone
  const breakdown = new Map<string, {
    volume: number;
    runtime: number;
    count: number;
    fallbackName: string;
    isDeleted: boolean;
  }>();

  let grandTotalVolume = 0;

  for (const session of sessions) {
    grandTotalVolume += session.waterVolumeLiters;
    const known = zoneMap.get(session.zoneId);

    const isDeleted = known ? known.isDeleted : (session.isZoneDeleted ?? true);
    const baseName = known ? known.name : session.zoneName;

    const existing = breakdown.get(session.zoneId) || {
      volume: 0,
      runtime: 0,
      count: 0,
      fallbackName: baseName,
      isDeleted,
    };

    existing.volume += session.waterVolumeLiters;
    existing.runtime += session.durationMinutes;
    existing.count += 1;
    existing.isDeleted = isDeleted;
    breakdown.set(session.zoneId, existing);
  }

  const result: ZoneWaterSummary[] = [];

  for (const [zoneId, data] of breakdown.entries()) {
    const known = zoneMap.get(zoneId);
    let displayName = known ? known.name : data.fallbackName;

    // Strict requirement: append "(Deleted)" if zone was deleted
    if (data.isDeleted && !displayName.includes('(Deleted)')) {
      displayName = `${displayName} (Deleted)`;
    }

    const percentage = grandTotalVolume > 0 ? (data.volume / grandTotalVolume) * 100 : 0;
    const runtimeEstimate = data.runtime * pumpCapacityLpm;

    result.push({
      zoneId,
      displayName,
      cropType: known ? known.crop : 'Agricultural Crop',
      isDeleted: data.isDeleted,
      totalVolumeLiters: Math.round(data.volume * 10) / 10,
      totalRuntimeMinutes: Math.round(data.runtime * 10) / 10,
      sessionsCount: data.count,
      percentageOfTotal: Math.round(percentage),
      runtimeEstimateVolumeLiters: Math.round(runtimeEstimate * 10) / 10,
    });
  }

  // Sort by volume descending
  return result.sort((a, b) => b.totalVolumeLiters - a.totalVolumeLiters);
}
