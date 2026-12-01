import React, { useState, useEffect, useMemo } from 'react';
import {
  Droplets,
  Clock,
  Waves,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Info,
} from 'lucide-react';
import { useSwift } from '../context/SwiftContext';
import { TelemetryHistoryPoint } from '../types/swift';
import {
  TimeframeOption,
  aggregateRealHistoryAnalytics,
  generateDemo30DayDataset,
  resolveTimeframeWindow,
} from '../utils/analyticsEngine';
import { HistoryControlsBar } from '../components/HistoryControlsBar';

function toLocalDateInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const WaterAnalyticsPage: React.FC = () => {
  const {
    zones,
    hardwareSettings,
    simulationMode,
    telemetryHistory,
    syncNow,
  } = useSwift();

  const [selectedView, setSelectedView] = useState<'whole' | 'zone'>('whole');
  const [selectedZoneId, setSelectedZoneId] = useState<string>('ALL');
  const [timeframe, setTimeframe] = useState<TimeframeOption>('Week');
  const [customFrom, setCustomFrom] = useState<string>(() =>
    toLocalDateInput(Date.now() - 7 * 24 * 3600 * 1000)
  );
  const [customTo, setCustomTo] = useState<string>(() => toLocalDateInput(Date.now()));
  const [realHistoryRecords, setRealHistoryRecords] = useState<TelemetryHistoryPoint[]>([]);
  const [isLoadingReal, setIsLoadingReal] = useState<boolean>(false);
  const [reloadTick, setReloadTick] = useState<number>(0);

  const dateWindow = useMemo(
    () => resolveTimeframeWindow(timeframe, customFrom, customTo),
    [timeframe, customFrom, customTo]
  );

  const effectiveZoneFilter = selectedView === 'zone' ? selectedZoneId : 'ALL';

  // Fetch real MongoDB history when Demo Mode is OFF
  useEffect(() => {
    if (simulationMode) return;
    let active = true;
    setIsLoadingReal(true);

    const params = new URLSearchParams({
      from: String(dateWindow.fromMs),
      to: String(dateWindow.toMs),
      limit: '5000',
    });
    if (effectiveZoneFilter !== 'ALL') {
      params.set('zone', effectiveZoneFilter);
    }

    fetch(`/api/history?${params.toString()}`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!active) return;
        if (data && Array.isArray(data.history)) {
          setRealHistoryRecords(data.history);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setIsLoadingReal(false);
      });

    return () => {
      active = false;
    };
  }, [
    simulationMode,
    dateWindow.fromMs,
    dateWindow.toMs,
    effectiveZoneFilter,
    telemetryHistory.length,
    reloadTick,
  ]);

  // Compute analytics strictly separated by Demo Mode ON vs Real MongoDB Mode
  const analytics = useMemo(() => {
    if (simulationMode) {
      return generateDemo30DayDataset(
        zones,
        hardwareSettings.pumpCapacityLpm,
        Date.now(),
        dateWindow,
        effectiveZoneFilter
      );
    }
    return aggregateRealHistoryAnalytics(
      realHistoryRecords,
      zones,
      hardwareSettings.pumpCapacityLpm,
      hardwareSettings.loggingIntervalSec ?? 5,
      effectiveZoneFilter,
      timeframe
    );
  }, [
    simulationMode,
    zones,
    hardwareSettings.pumpCapacityLpm,
    hardwareSettings.loggingIntervalSec,
    dateWindow,
    effectiveZoneFilter,
    realHistoryRecords,
    timeframe,
  ]);

  const maxBarValue = useMemo(() => {
    const vals = analytics.buckets.flatMap(b => [b.measured, b.runtime, b.tank]);
    return Math.max(10, ...vals, 1);
  }, [analytics.buckets]);

  // Dynamic Donut Arc segments matching zoneBreakdown percentages
  const donutSegments = useMemo(() => {
    const palette = ['#059669', '#3b82f6', '#06b6d4', '#f59e0b', '#8b5cf6'];
    const radius = 38;
    const circumference = 2 * Math.PI * radius;
    let cumulativePct = 0;

    return analytics.zoneBreakdown
      .filter(z => z.totalVolumeLiters > 0)
      .map((z, idx) => {
        const pct = analytics.measuredVolumeLiters > 0
          ? (z.totalVolumeLiters / analytics.measuredVolumeLiters) * 100
          : 0;
        const dashLen = (pct / 100) * circumference;
        const rotationDeg = (cumulativePct / 100) * 360;
        cumulativePct += pct;
        return {
          zoneId: z.zoneId,
          color: z.isDeleted ? '#3b82f6' : palette[idx % palette.length],
          dashArray: `${dashLen} ${circumference}`,
          rotationDeg,
        };
      });
  }, [analytics.zoneBreakdown, analytics.measuredVolumeLiters]);

  const activeZonesOnly = zones.filter(z => !z.isDeleted);

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Page Title & View Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold text-slate-800 tracking-tight">
              Water Analytics &amp; Audit
            </h1>
            <span
              className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${
                simulationMode
                  ? 'bg-amber-100 text-amber-900 border-amber-300'
                  : 'bg-emerald-100 text-emerald-800 border-emerald-300'
              }`}
            >
              {simulationMode ? 'Demo Mode (30-Day Simulation)' : 'Real MongoDB Data'}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Water usage, sources, and efficiency (
            {selectedView === 'whole'
              ? 'Whole System'
              : effectiveZoneFilter === 'ALL'
              ? 'Per Zone — All Active'
              : zones.find(z => z.id === effectiveZoneFilter)?.name || 'Per Zone'}
            )
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* View toggle Whole System vs Per Zone */}
          <div className="flex bg-slate-100 p-1 rounded-lg border border-slate-200 text-xs font-semibold">
            <button
              onClick={() => setSelectedView('whole')}
              className={`px-3 py-1.5 rounded transition-all cursor-pointer ${
                selectedView === 'whole'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Whole System
            </button>
            <button
              onClick={() => setSelectedView('zone')}
              className={`px-3 py-1.5 rounded transition-all cursor-pointer ${
                selectedView === 'zone'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Per Zone
            </button>
          </div>

          {selectedView === 'zone' && (
            <select
              value={selectedZoneId}
              onChange={e => setSelectedZoneId(e.target.value)}
              className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              <option value="ALL">All Zones (Summed)</option>
              {activeZonesOnly.map(z => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          )}

          <button
            onClick={() => {
              syncNow();
              setReloadTick(n => n + 1);
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-medium cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingReal ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Real Mode Controls Bar (Pause/Resume + Delete by Range + Delete All) */}
      <HistoryControlsBar
        showIntervalSelector={false}
        onDataDeleted={() => setReloadTick(n => n + 1)}
      />

      {/* Timeframe Filter Buttons + Custom Date/Time Pickers */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {(['Today', 'Week', 'Month', 'Custom'] as const).map(tf => (
            <button
              key={tf}
              onClick={() => setTimeframe(tf)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                timeframe === tf
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {tf}
            </button>
          ))}
        </div>

        {timeframe === 'Custom' && (
          <div className="flex flex-wrap items-center gap-2 text-xs bg-white px-3 py-1.5 rounded-lg border border-slate-200 shadow-xs">
            <span className="font-semibold text-slate-500">From:</span>
            <input
              type="datetime-local"
              value={customFrom}
              onChange={e => setCustomFrom(e.target.value)}
              className="bg-slate-50 border border-slate-300 rounded px-2 py-1 font-mono text-xs"
            />
            <span className="font-semibold text-slate-500">To:</span>
            <input
              type="datetime-local"
              value={customTo}
              onChange={e => setCustomTo(e.target.value)}
              className="bg-slate-50 border border-slate-300 rounded px-2 py-1 font-mono text-xs"
            />
          </div>
        )}
      </div>

      {/* 4 Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Measured Volume (Authoritative) */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase tracking-wider">
            <span>Measured Volume</span>
            <div className="w-7 h-7 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center">
              <Droplets className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-3xl font-extrabold text-slate-800 font-mono">
              {analytics.measuredVolumeLiters.toFixed(1)}
            </span>
            <span className="text-base font-bold text-slate-600 font-mono">L</span>
          </div>
          <p className="text-[11px] text-slate-500 leading-tight">
            Authoritative &bull; Inline turbine flow pulses
          </p>
        </div>

        {/* Card 2: Using Pump Runtime */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase tracking-wider">
            <span>Using Pump Runtime</span>
            <div className="w-7 h-7 rounded-full bg-purple-50 text-purple-600 flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-3xl font-extrabold text-slate-800 font-mono">
              {analytics.pumpRuntimeVolumeLiters.toFixed(1)}
            </span>
            <span className="text-base font-bold text-slate-600 font-mono">L</span>
          </div>
          <p className="text-[11px] text-slate-500 leading-tight">
            Estimate = {analytics.totalRuntimeMinutes} min &times; {hardwareSettings.pumpCapacityLpm.toFixed(1)} L/min
          </p>
        </div>

        {/* Card 3: Using Tank Level */}
        {hardwareSettings.tankMonitoringEnabled ? (
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase tracking-wider">
              <span>Using Tank Level</span>
              <div className="w-7 h-7 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <Waves className="w-4 h-4" />
              </div>
            </div>
            <div className="flex items-baseline gap-1">
              <span className="text-3xl font-extrabold text-slate-800 font-mono">
                {analytics.tankDeltaVolumeLiters.toFixed(1)}
              </span>
              <span className="text-base font-bold text-slate-600 font-mono">L</span>
            </div>
            <p className="text-[11px] text-slate-500 leading-tight">
              Cross-check &bull; Reservoir tank decrease
            </p>
          </div>
        ) : (
          <div className="bg-slate-50 p-5 rounded-xl border border-slate-200 shadow-xs space-y-2">
            <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
              Tank Cross-Check
            </div>
            <div className="text-base font-bold text-slate-500">
              Tank Monitor Disabled
            </div>
            <p className="text-[11px] text-slate-400">
              Direct pressurized line configured
            </p>
          </div>
        )}

        {/* Card 4: Measurement Difference & Verification */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase tracking-wider">
            <span>Measurement Difference</span>
            <div className="w-7 h-7 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center">
              {analytics.isVerified ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-600" />
              )}
            </div>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-slate-800 font-mono">
              {analytics.differencePct.toFixed(1)}%
            </span>
            <span
              className={`text-xs px-2 py-0.5 rounded-full font-semibold ${
                analytics.isVerified
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {analytics.isVerified ? 'Verified' : 'Check Cal'}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 leading-tight">
            Calibration variance within &plusmn;5% bound
          </p>
        </div>
      </div>

      {/* Main Bar Chart: 3-Way Comparative Volume Graph */}
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
          <div>
            <h3 className="font-bold text-slate-800 text-sm">
              Water Volume Comparison — {selectedView === 'whole' ? 'Whole System' : 'Per Zone'} ({timeframe})
            </h3>
            <p className="text-xs text-slate-500">
              Comparing Method 1 (Measured), Method 2 (Runtime Estimate), and Method 3 (Tank Cross-check)
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-medium">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-sm bg-blue-500" />
              Measured (Flow Meter)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-sm bg-purple-500" />
              Using Pump Runtime
            </span>
            {hardwareSettings.tankMonitoringEnabled && (
              <span className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-emerald-500" />
                Using Tank Measurement
              </span>
            )}
          </div>
        </div>

        {/* Clustered Bar Graphic */}
        {analytics.buckets.length > 0 ? (
          <div className="h-64 w-full flex items-end justify-between gap-2 pt-6 pb-2 border-b border-slate-200 overflow-x-auto">
            {analytics.buckets.slice(-15).map(d => {
              const hMeasured = Math.max(2, (d.measured / maxBarValue) * 100);
              const hRuntime = Math.max(2, (d.runtime / maxBarValue) * 100);
              const hTank = Math.max(2, (d.tank / maxBarValue) * 100);

              return (
                <div key={d.key} className="flex-1 min-w-[36px] flex flex-col items-center h-full justify-end group">
                  <div className="w-full flex items-end justify-center gap-1 h-full">
                    <div
                      className="w-1/3 bg-blue-500 hover:bg-blue-600 rounded-t transition-all relative group/bar"
                      style={{ height: `${hMeasured}%` }}
                    >
                      <span className="absolute -top-6 left-1/2 -translate-x-1/2 text-[10px] font-mono font-bold text-slate-700 opacity-0 group-hover/bar:opacity-100 bg-white px-1 rounded shadow-xs border border-slate-200 z-10 whitespace-nowrap">
                        {d.measured}L
                      </span>
                    </div>
                    <div
                      className="w-1/3 bg-purple-500 hover:bg-purple-600 rounded-t transition-all relative group/bar"
                      style={{ height: `${hRuntime}%` }}
                    >
                      <span className="absolute -top-6 left-1/2 -translate-x-1/2 text-[10px] font-mono font-bold text-slate-700 opacity-0 group-hover/bar:opacity-100 bg-white px-1 rounded shadow-xs border border-slate-200 z-10 whitespace-nowrap">
                        {d.runtime}L
                      </span>
                    </div>
                    {hardwareSettings.tankMonitoringEnabled && (
                      <div
                        className="w-1/3 bg-emerald-500 hover:bg-emerald-600 rounded-t transition-all relative group/bar"
                        style={{ height: `${hTank}%` }}
                      >
                        <span className="absolute -top-6 left-1/2 -translate-x-1/2 text-[10px] font-mono font-bold text-slate-700 opacity-0 group-hover/bar:opacity-100 bg-white px-1 rounded shadow-xs border border-slate-200 z-10 whitespace-nowrap">
                          {d.tank}L
                        </span>
                      </div>
                    )}
                  </div>
                  <span className="text-[10.5px] font-medium text-slate-500 mt-2 whitespace-nowrap">
                    {d.label}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="h-48 flex items-center justify-center text-xs text-slate-400 italic bg-slate-50 rounded-lg border border-slate-100">
            No real hardware telemetry logged for this date range yet.
          </div>
        )}
      </div>

      {/* Zone-wise Breakdown & Donut Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <div>
            <h3 className="font-bold text-slate-800 text-sm">
              Zone-wise Water Usage ({timeframe})
            </h3>
            <p className="text-xs text-slate-500">
              Volume attributed to each zone &mdash; sum matches Whole System total ({analytics.measuredVolumeLiters.toFixed(1)} L)
            </p>
          </div>

          <div className="space-y-4">
            {analytics.zoneBreakdown.map(item => (
              <div
                key={item.zoneId}
                className={`p-4 rounded-xl border transition-all ${
                  item.isDeleted
                    ? 'bg-amber-50/40 border-amber-200/80'
                    : 'bg-slate-50/70 border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-xs text-slate-800">
                      {item.displayName}
                    </span>
                    {item.isDeleted && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-200 text-amber-900 text-[10px] font-semibold">
                        Preserved History
                      </span>
                    )}
                  </div>
                  <span className="font-mono font-bold text-xs text-slate-800">
                    {item.percentageOfTotal}% ({item.totalVolumeLiters} L)
                  </span>
                </div>

                <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden mb-2">
                  <div
                    className={`h-full ${
                      item.isDeleted ? 'bg-amber-500' : 'bg-emerald-600'
                    }`}
                    style={{ width: `${Math.min(100, item.percentageOfTotal)}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono">
                  <span>Sessions: {item.sessionsCount}</span>
                  <span>Runtime: {item.totalRuntimeMinutes} min</span>
                  <span>Estimate: {item.runtimeEstimateVolumeLiters} L</span>
                </div>
              </div>
            ))}

            {analytics.zoneBreakdown.length === 0 && (
              <div className="p-6 text-center text-xs text-slate-400 italic bg-slate-50 rounded-lg border border-slate-100">
                No zone usage data for selected period.
              </div>
            )}
          </div>
        </div>

        {/* Right: Total Usage Donut Distribution */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <h3 className="font-bold text-slate-800 text-sm mb-1">
              Total Usage (Selected Period)
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Percentage split across zones
            </p>

            {/* Dynamic Donut Chart */}
            <div className="relative w-44 h-44 mx-auto my-2 flex items-center justify-center">
              <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
                <circle
                  cx="50"
                  cy="50"
                  r="38"
                  stroke="#e2e8f0"
                  strokeWidth="14"
                  fill="none"
                />
                {donutSegments.map(seg => (
                  <circle
                    key={seg.zoneId}
                    cx="50"
                    cy="50"
                    r="38"
                    stroke={seg.color}
                    strokeWidth="14"
                    fill="none"
                    strokeDasharray={seg.dashArray}
                    style={{
                      transform: `rotate(${seg.rotationDeg}deg)`,
                      transformOrigin: '50% 50%',
                    }}
                  />
                ))}
              </svg>
              <div className="absolute flex flex-col items-center">
                <span className="text-xl font-extrabold text-slate-800 font-mono">
                  {analytics.measuredVolumeLiters.toFixed(1)} L
                </span>
                <span className="text-[10px] text-slate-400 font-medium uppercase">
                  Total
                </span>
              </div>
            </div>

            {/* Legend */}
            <div className="space-y-2 text-xs mt-4">
              {analytics.zoneBreakdown.map((z, idx) => (
                <div key={z.zoneId} className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-slate-700">
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        z.isDeleted
                          ? 'bg-blue-500'
                          : idx % 2 === 0
                          ? 'bg-emerald-600'
                          : 'bg-cyan-500'
                      }`}
                    />
                    <span className="truncate max-w-[150px]">{z.displayName}</span>
                  </span>
                  <span className="font-mono text-slate-500">
                    {z.percentageOfTotal}% &bull; {z.totalVolumeLiters} L
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-3 mt-4 border-t border-slate-100 text-[10.5px] text-slate-400 leading-tight">
            *Includes all audited irrigation pulses across active lifecycle and decommissioned zones.
          </div>
        </div>
      </div>

      {/* Authoritative Measurement Methodology & Separation Policy Card */}
      <div className="bg-slate-50 rounded-xl p-5 border border-slate-200 space-y-2 text-xs text-slate-600 leading-relaxed">
        <div className="flex items-center gap-2 text-slate-800 font-bold">
          <Info className="w-4 h-4 text-emerald-600" />
          <span>Authoritative Measurement Methodology &amp; Separation Policy</span>
        </div>
        <p>
          <strong className="text-slate-700">Non-Additive Principle:</strong> SWIFT calculates water volume using three independent physical methods. These values are strictly displayed side-by-side and never added together. The primary standard is the calibrated inline turbine pulse meter. Pump-runtime calculation provides secondary validation in case of sensor fouling, and reservoir tank deltas confirm whole system retention without assuming that all tank decreases equal irrigation consumption.
        </p>
      </div>
    </div>
  );
};
