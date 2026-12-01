import {
  IrrigationSession,
  TelemetryHistoryPoint,
  ZoneConfig,
} from '../types/swift';

export type TimeframeOption = 'Today' | 'Yesterday' | 'Week' | 'Month' | 'Custom';

export interface DateRangeWindow {
  fromMs: number;
  toMs: number;
}

export interface AnalyticsBarBucket {
  key: string;
  label: string;
  measured: number;
  runtime: number;
  tank: number;
}

export interface ComputedZoneSummary {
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

export interface ComputedAnalyticsResult {
  measuredVolumeLiters: number;
  pumpRuntimeVolumeLiters: number;
  tankDeltaVolumeLiters: number;
  totalRuntimeMinutes: number;
  differencePct: number;
  isVerified: boolean;
  buckets: AnalyticsBarBucket[];
  zoneBreakdown: ComputedZoneSummary[];
  sessions: IrrigationSession[];
  telemetryPoints: TelemetryHistoryPoint[];
}

export function resolveTimeframeWindow(
  timeframe: TimeframeOption,
  customFromIso?: string,
  customToIso?: string,
  nowMs = Date.now()
): DateRangeWindow {
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();

  if (timeframe === 'Today') {
    return { fromMs: startOfToday, toMs: Math.max(nowMs, endOfToday) };
  }
  if (timeframe === 'Yesterday') {
    const startYest = startOfToday - 24 * 3600 * 1000;
    const endYest = startOfToday - 1;
    return { fromMs: startYest, toMs: endYest };
  }
  if (timeframe === 'Week') {
    return { fromMs: startOfToday - 6 * 24 * 3600 * 1000, toMs: Math.max(nowMs, endOfToday) };
  }
  if (timeframe === 'Month') {
    return { fromMs: startOfToday - 29 * 24 * 3600 * 1000, toMs: Math.max(nowMs, endOfToday) };
  }

  // Custom
  const parsedFrom = customFromIso ? Date.parse(customFromIso) : NaN;
  const parsedTo = customToIso ? Date.parse(customToIso) : NaN;
  const fromMs = !isNaN(parsedFrom) ? parsedFrom : startOfToday - 6 * 24 * 3600 * 1000;
  const toMs = !isNaN(parsedTo) ? parsedTo : Math.max(nowMs, endOfToday);
  return {
    fromMs: Math.min(fromMs, toMs),
    toMs: Math.max(fromMs, toMs),
  };
}

function formatShortDay(ms: number): string {
  const d = new Date(ms);
  const day = d.getDate().toString().padStart(2, '0');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${day} ${months[d.getMonth()]}`;
}

function formatDayKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Generates a deterministic 30-day sample dataset ending today for all active zones.
 * Mathematically consistent:
 * - Sum of zone volumes === Whole System total
 * - Method 1 (Flow), Method 2 (Runtime * pumpCapacityLpm), and Method 3 (Tank Delta) stay within +/- 5%
 */
export function generateDemo30DayDataset(
  zones: ZoneConfig[],
  pumpCapacityLpm = 4.0,
  nowMs = Date.now(),
  window?: DateRangeWindow,
  selectedZoneId = 'ALL'
): ComputedAnalyticsResult {
  const safePumpRate = Math.max(0.1, pumpCapacityLpm || 4.0);
  const activeZones = zones.filter(z => !z.isDeleted);
  const targetZones =
    selectedZoneId !== 'ALL'
      ? activeZones.filter(z => z.id === selectedZoneId)
      : activeZones;

  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
  const range = window || {
    fromMs: startOfToday - 29 * 24 * 3600 * 1000,
    toMs: startOfToday + 24 * 3600 * 1000 - 1,
  };

  const sessions: IrrigationSession[] = [];
  const telemetryPoints: TelemetryHistoryPoint[] = [];
  const dayBucketsMap = new Map<string, AnalyticsBarBucket>();
  const zoneTotalsMap = new Map<
    string,
    {
      zone: ZoneConfig;
      measured: number;
      runtimeMin: number;
      runtimeEst: number;
      sessions: number;
    }
  >();

  for (const z of targetZones) {
    zoneTotalsMap.set(z.id, {
      zone: z,
      measured: 0,
      runtimeMin: 0,
      runtimeEst: 0,
      sessions: 0,
    });
  }

  // Generate 30 days ending today (d = 29 down to 0)
  for (let d = 29; d >= 0; d--) {
    const dayStartMs = startOfToday - d * 24 * 3600 * 1000;
    const dayEndMs = dayStartMs + 24 * 3600 * 1000 - 1;
    if (dayEndMs < range.fromMs || dayStartMs > range.toMs) continue;

    const dayKey = formatDayKey(dayStartMs);
    const dayLabel = formatShortDay(dayStartMs);
    const bucket: AnalyticsBarBucket = {
      key: dayKey,
      label: dayLabel,
      measured: 0,
      runtime: 0,
      tank: 0,
    };

    // Deterministic telemetry snapshots for this day (06:00, 12:00, 18:00)
    const snapshotHours = [6, 12, 18];
    snapshotHours.forEach((hr, hIdx) => {
      const ts = dayStartMs + hr * 3600 * 1000;
      if (ts < range.fromMs || ts > range.toMs) return;

      const isIrrigating = hr === 6 || (hr === 18 && d % 2 === 0);
      const activeZ = targetZones[0];
      const flowLpm = isIrrigating && targetZones.length > 0 ? Number((safePumpRate * 0.98).toFixed(1)) : 0;
      const tankPct = Number(Math.max(15, 88 - ((d * 3 + hIdx * 11) % 55)).toFixed(1));

      telemetryPoints.push({
        id: `demo-${dayKey}-${hr}`,
        timestamp: ts,
        recordedAt: new Date(ts).toISOString(),
        deviceId: 'Virtual-ESP32-Bench',
        rainDetected: d % 9 === 0 && hr === 12,
        flowRateLpm: flowLpm,
        rawTankDistanceCm: Number((24.1 - (tankPct / 100) * 18.7).toFixed(1)),
        tankLevelPct: tankPct,
        tankVolumeLiters: Number(((tankPct / 100) * 1.85).toFixed(2)),
        tankSensorFault: false,
        mainPumpState: isIrrigating && targetZones.length > 0 ? 'ON' : 'OFF',
        refillMotorState: tankPct < 20 ? 'REFILLING' : 'IDLE',
        valves: targetZones.reduce((acc, z, zIdx) => {
          acc[String(z.valvePin)] = isIrrigating && zIdx === d % Math.max(1, targetZones.length) ? 'OPEN' : 'CLOSED';
          return acc;
        }, {} as Record<string, 'OPEN' | 'CLOSED'>),
        zones: targetZones.map((z, zIdx) => {
          const baseM = 34 + ((d * 5 + zIdx * 7 + hIdx * 6) % 24);
          return {
            id: z.id,
            name: z.name,
            mode: z.mode,
            avgMoisture: activeZ ? baseM : 40,
            valveState: isIrrigating && zIdx === d % Math.max(1, targetZones.length) ? 'OPEN' : 'CLOSED',
            flowRateLpm: isIrrigating && zIdx === d % Math.max(1, targetZones.length) ? flowLpm : 0,
          };
        }),
        probes: [],
      });
    });

    // Generate deterministic irrigation sessions per zone for this day
    targetZones.forEach((zone, zIdx) => {
      const sessionHour = 6 + zIdx * 2;
      const sessionTs = dayStartMs + sessionHour * 3600 * 1000;
      if (sessionTs < range.fromMs || sessionTs > range.toMs) return;

      // Deterministic runtime: 5.0 to 13.0 min
      const runtimeMinutes = Number((5.0 + ((d * 7 + zIdx * 5) % 9) * 0.9).toFixed(1));
      const runtimeLiters = Number((runtimeMinutes * safePumpRate).toFixed(1));

      // Method 1 factor in [0.98, 1.02] -> guaranteed <= 2.5% variance (< 5%)
      const flowFactor = 0.98 + ((d + zIdx) % 5) * 0.01;
      const measuredLiters = Number((runtimeLiters * flowFactor).toFixed(1));

      // Method 3 tank factor in [0.99, 1.02] -> guaranteed within +/- 5%
      const tankFactor = 0.99 + ((d + zIdx) % 4) * 0.01;
      const tankLiters = Number((measuredLiters * tankFactor).toFixed(1));

      bucket.measured = Number((bucket.measured + measuredLiters).toFixed(1));
      bucket.runtime = Number((bucket.runtime + runtimeLiters).toFixed(1));
      bucket.tank = Number((bucket.tank + tankLiters).toFixed(1));

      const zAgg = zoneTotalsMap.get(zone.id)!;
      zAgg.measured = Number((zAgg.measured + measuredLiters).toFixed(1));
      zAgg.runtimeMin = Number((zAgg.runtimeMin + runtimeMinutes).toFixed(1));
      zAgg.runtimeEst = Number((zAgg.runtimeEst + runtimeLiters).toFixed(1));
      zAgg.sessions += 1;

      const labelDate = d === 0 ? 'Today' : d === 1 ? 'Yesterday' : dayLabel;
      const hh = String(sessionHour).padStart(2, '0');
      sessions.push({
        id: `demo-sess-${dayKey}-${zone.id}`,
        timestamp: `${labelDate}, ${hh}:00 AM`,
        zoneId: zone.id,
        zoneName: zone.name,
        mode: zone.mode === 'OFF' ? 'AUTO' : zone.mode,
        durationMinutes: runtimeMinutes,
        waterVolumeLiters: measuredLiters,
        terminationStatus: 'Normal Setpoint',
      });
    });

    if (bucket.measured > 0 || bucket.runtime > 0) {
      dayBucketsMap.set(dayKey, bucket);
    }
  }

  const totalMeasured = Number(
    Array.from(zoneTotalsMap.values())
      .reduce((sum, z) => sum + z.measured, 0)
      .toFixed(1)
  );
  const totalRuntimeEst = Number(
    Array.from(zoneTotalsMap.values())
      .reduce((sum, z) => sum + z.runtimeEst, 0)
      .toFixed(1)
  );
  const totalRuntimeMinutes = Number(
    Array.from(zoneTotalsMap.values())
      .reduce((sum, z) => sum + z.runtimeMin, 0)
      .toFixed(1)
  );
  const totalTankDelta = Number(
    Array.from(dayBucketsMap.values())
      .reduce((sum, b) => sum + b.tank, 0)
      .toFixed(1)
  );

  const differencePct =
    totalMeasured > 0
      ? Number(((Math.abs(totalMeasured - totalRuntimeEst) / totalMeasured) * 100).toFixed(1))
      : 0;

  const zoneBreakdown: ComputedZoneSummary[] = Array.from(zoneTotalsMap.values())
    .map(item => ({
      zoneId: item.zone.id,
      displayName: item.zone.name,
      cropType: item.zone.cropType,
      isDeleted: Boolean(item.zone.isDeleted),
      totalVolumeLiters: item.measured,
      totalRuntimeMinutes: item.runtimeMin,
      sessionsCount: item.sessions,
      percentageOfTotal:
        totalMeasured > 0 ? Math.round((item.measured / totalMeasured) * 100) : 0,
      runtimeEstimateVolumeLiters: item.runtimeEst,
    }))
    .sort((a, b) => b.totalVolumeLiters - a.totalVolumeLiters);

  return {
    measuredVolumeLiters: totalMeasured,
    pumpRuntimeVolumeLiters: totalRuntimeEst,
    tankDeltaVolumeLiters: totalTankDelta,
    totalRuntimeMinutes,
    differencePct,
    isVerified: differencePct <= 5.0,
    buckets: Array.from(dayBucketsMap.values()),
    zoneBreakdown,
    sessions: sessions.reverse(),
    telemetryPoints: telemetryPoints.sort((a, b) => b.timestamp - a.timestamp),
  };
}

/**
 * Aggregates real MongoDB telemetry history records for Water Analytics & History charts.
 */
export function aggregateRealHistoryAnalytics(
  records: TelemetryHistoryPoint[],
  zones: ZoneConfig[],
  pumpCapacityLpm = 4.0,
  loggingIntervalSec = 5,
  selectedZoneId = 'ALL',
  timeframe: TimeframeOption = 'Week'
): ComputedAnalyticsResult {
  const safePumpRate = Math.max(0.1, pumpCapacityLpm || 4.0);
  const sortedAsc = [...records].sort((a, b) => a.timestamp - b.timestamp);
  const maxStepSec = Math.max(loggingIntervalSec * 3, 60);

  const bucketsMap = new Map<string, AnalyticsBarBucket>();
  const zoneAgg = new Map<
    string,
    {
      name: string;
      crop: string;
      isDeleted: boolean;
      measured: number;
      runtimeMin: number;
      sessions: number;
      lastOpen: boolean;
    }
  >();

  for (const z of zones) {
    zoneAgg.set(z.id, {
      name: z.isDeleted && !z.name.includes('(Deleted)') ? `${z.name} (Deleted)` : z.name,
      crop: z.cropType,
      isDeleted: Boolean(z.isDeleted),
      measured: 0,
      runtimeMin: 0,
      sessions: 0,
      lastOpen: false,
    });
  }

  let totalMeasured = 0;
  let totalRuntimeMin = 0;
  let totalTankDelta = 0;

  for (let i = 0; i < sortedAsc.length; i++) {
    const curr = sortedAsc[i];
    const prev = i > 0 ? sortedAsc[i - 1] : null;

    const dtSec = prev
      ? Math.min(maxStepSec, Math.max(1, (curr.timestamp - prev.timestamp) / 1000))
      : Math.max(1, loggingIntervalSec);
    const dtMin = dtSec / 60;

    const bucketKey =
      timeframe === 'Today' || timeframe === 'Yesterday'
        ? `${String(new Date(curr.timestamp).getHours()).padStart(2, '0')}:00`
        : formatDayKey(curr.timestamp);
    const bucketLabel =
      timeframe === 'Today' || timeframe === 'Yesterday'
        ? `${String(new Date(curr.timestamp).getHours()).padStart(2, '0')}:00`
        : formatShortDay(curr.timestamp);

    if (!bucketsMap.has(bucketKey)) {
      bucketsMap.set(bucketKey, {
        key: bucketKey,
        label: bucketLabel,
        measured: 0,
        runtime: 0,
        tank: 0,
      });
    }
    const bucket = bucketsMap.get(bucketKey)!;

    // Tank delta decrease (Method 3)
    let stepTankDrop = 0;
    if (
      prev &&
      !curr.tankSensorFault &&
      !prev.tankSensorFault &&
      curr.refillMotorState !== 'REFILLING'
    ) {
      const drop = prev.tankVolumeLiters - curr.tankVolumeLiters;
      if (drop > 0.005) {
        stepTankDrop = drop;
        totalTankDelta += drop;
        bucket.tank += drop;
      }
    }

    const openZonesInStep = (curr.zones || []).filter(z => z.valveState === 'OPEN');
    const isSelectedActive =
      selectedZoneId === 'ALL'
        ? curr.mainPumpState === 'ON' || curr.flowRateLpm > 0
        : openZonesInStep.some(z => z.id === selectedZoneId);

    if (isSelectedActive) {
      let stepFlowLpm = curr.flowRateLpm;
      if (selectedZoneId !== 'ALL' && openZonesInStep.length > 0) {
        const zMatch = openZonesInStep.find(z => z.id === selectedZoneId);
        stepFlowLpm =
          zMatch && zMatch.flowRateLpm > 0
            ? zMatch.flowRateLpm
            : curr.flowRateLpm / openZonesInStep.length;
      }

      const stepMeasured = stepFlowLpm * dtMin;
      const stepRuntimeEst = safePumpRate * dtMin;

      totalMeasured += stepMeasured;
      totalRuntimeMin += dtMin;
      bucket.measured += stepMeasured;
      bucket.runtime += stepRuntimeEst;

      // Attribute per-zone totals
      if (openZonesInStep.length > 0) {
        const zonesToCredit =
          selectedZoneId === 'ALL'
            ? openZonesInStep
            : openZonesInStep.filter(z => z.id === selectedZoneId);
        const perZoneMeasured =
          selectedZoneId === 'ALL'
            ? stepMeasured / openZonesInStep.length
            : stepMeasured;

        for (const oz of zonesToCredit) {
          if (!zoneAgg.has(oz.id)) {
            zoneAgg.set(oz.id, {
              name: oz.name,
              crop: 'Agricultural Crop',
              isDeleted: false,
              measured: 0,
              runtimeMin: 0,
              sessions: 0,
              lastOpen: false,
            });
          }
          const agg = zoneAgg.get(oz.id)!;
          agg.measured += perZoneMeasured;
          agg.runtimeMin += dtMin;
          if (!agg.lastOpen) {
            agg.sessions += 1;
            agg.lastOpen = true;
          }
        }
      }
    }

    // Reset lastOpen flags for closed zones
    for (const [zid, agg] of zoneAgg.entries()) {
      if (!openZonesInStep.some(oz => oz.id === zid)) {
        agg.lastOpen = false;
      }
    }
    void stepTankDrop;
  }

  const buckets = Array.from(bucketsMap.values()).map(b => ({
    ...b,
    measured: Number(b.measured.toFixed(2)),
    runtime: Number(b.runtime.toFixed(2)),
    tank: Number(b.tank.toFixed(2)),
  }));

  const measuredRounded = Number(totalMeasured.toFixed(2));
  const runtimeEstTotal = Number((totalRuntimeMin * safePumpRate).toFixed(2));
  const tankDeltaRounded = Number(totalTankDelta.toFixed(2));
  const differencePct =
    measuredRounded > 0
      ? Number(((Math.abs(measuredRounded - runtimeEstTotal) / measuredRounded) * 100).toFixed(1))
      : 0;

  const zoneBreakdown: ComputedZoneSummary[] = Array.from(zoneAgg.entries())
    .filter(([zid, agg]) => (selectedZoneId === 'ALL' ? agg.measured > 0 || !agg.isDeleted : zid === selectedZoneId))
    .map(([zid, agg]) => ({
      zoneId: zid,
      displayName: agg.name,
      cropType: agg.crop,
      isDeleted: agg.isDeleted,
      totalVolumeLiters: Number(agg.measured.toFixed(2)),
      totalRuntimeMinutes: Number(agg.runtimeMin.toFixed(1)),
      sessionsCount: agg.sessions,
      percentageOfTotal:
        measuredRounded > 0 ? Math.round((agg.measured / measuredRounded) * 100) : 0,
      runtimeEstimateVolumeLiters: Number((agg.runtimeMin * safePumpRate).toFixed(2)),
    }))
    .sort((a, b) => b.totalVolumeLiters - a.totalVolumeLiters);

  return {
    measuredVolumeLiters: measuredRounded,
    pumpRuntimeVolumeLiters: runtimeEstTotal,
    tankDeltaVolumeLiters: tankDeltaRounded,
    totalRuntimeMinutes: Number(totalRuntimeMin.toFixed(1)),
    differencePct,
    isVerified: differencePct <= 5.0,
    buckets,
    zoneBreakdown,
    sessions: [],
    telemetryPoints: [...records].sort((a, b) => b.timestamp - a.timestamp),
  };
}

function formatSessionTimestamp(tsMs: number): string {
  const d = new Date(tsMs);
  const now = new Date();
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const timeStr = d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  if (isToday) {
    return `Today, ${timeStr}`;
  }
  const dateStr = d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
  });
  return `${dateStr}, ${timeStr}`;
}

/**
 * Derives irrigation sessions strictly from real MongoDB telemetry history records.
 * Returns [] when no real records exist or no OPEN valve intervals occurred.
 */
export function deriveRealSessionsFromHistory(
  records: TelemetryHistoryPoint[],
  zones: ZoneConfig[],
  loggingIntervalSec = 5
): IrrigationSession[] {
  if (!records || records.length === 0) return [];

  const sortedAsc = [...records].sort((a, b) => a.timestamp - b.timestamp);
  const maxStepSec = Math.max((loggingIntervalSec || 5) * 3, 60);
  const defaultStepSec = Math.max(1, loggingIntervalSec || 5);
  const zoneMap = new Map(zones.map(z => [z.id, z]));

  type OpenSessionAcc = {
    zoneId: string;
    zoneName: string;
    mode: 'AUTO' | 'MANUAL';
    startMs: number;
    lastMs: number;
    durationSec: number;
    volumeLiters: number;
  };

  const activeByZone = new Map<string, OpenSessionAcc>();
  const completed: IrrigationSession[] = [];

  const closeSession = (acc: OpenSessionAcc, idxSuffix: number) => {
    const durationMin = Math.max(0.1, Number((acc.durationSec / 60).toFixed(1)));
    completed.push({
      id: `real-sess-${acc.zoneId}-${acc.startMs}-${idxSuffix}`,
      timestamp: formatSessionTimestamp(acc.startMs),
      zoneId: acc.zoneId,
      zoneName: acc.zoneName,
      mode: acc.mode,
      durationMinutes: durationMin,
      waterVolumeLiters: Number(acc.volumeLiters.toFixed(2)),
      terminationStatus: 'Normal Setpoint',
    });
  };

  let seq = 0;
  for (let i = 0; i < sortedAsc.length; i++) {
    const rec = sortedAsc[i];
    const prev = i > 0 ? sortedAsc[i - 1] : null;
    const rawStepSec = prev ? (rec.timestamp - prev.timestamp) / 1000 : defaultStepSec;
    const stepSec = rawStepSec > 0 && rawStepSec <= maxStepSec ? rawStepSec : defaultStepSec;
    const isGap = prev ? (rec.timestamp - prev.timestamp) / 1000 > maxStepSec : false;

    if (isGap) {
      for (const acc of activeByZone.values()) {
        closeSession(acc, seq++);
      }
      activeByZone.clear();
    }

    const openZones = rec.zones.filter(z => z.valveState === 'OPEN');
    const openIds = new Set(openZones.map(z => z.id));

    for (const [zid, acc] of Array.from(activeByZone.entries())) {
      if (!openIds.has(zid)) {
        closeSession(acc, seq++);
        activeByZone.delete(zid);
      }
    }

    const stepVolume = Math.max(0, (rec.flowRateLpm || 0) * (stepSec / 60));
    const perZoneVolume = openZones.length > 0 ? stepVolume / openZones.length : 0;

    for (const oz of openZones) {
      const zCfg = zoneMap.get(oz.id);
      const zName = zCfg
        ? zCfg.isDeleted && !zCfg.name.includes('(Deleted)')
          ? `${zCfg.name} (Deleted)`
          : zCfg.name
        : oz.name;
      const mode: 'AUTO' | 'MANUAL' = zCfg?.mode === 'MANUAL' ? 'MANUAL' : 'AUTO';

      const existing = activeByZone.get(oz.id);
      if (existing) {
        existing.lastMs = rec.timestamp;
        existing.durationSec += stepSec;
        existing.volumeLiters += perZoneVolume;
      } else {
        activeByZone.set(oz.id, {
          zoneId: oz.id,
          zoneName: zName,
          mode,
          startMs: rec.timestamp,
          lastMs: rec.timestamp,
          durationSec: stepSec,
          volumeLiters: perZoneVolume,
        });
      }
    }
  }

  for (const acc of activeByZone.values()) {
    closeSession(acc, seq++);
  }

  return completed.reverse();
}
