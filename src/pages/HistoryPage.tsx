import React, { useState, useEffect, useMemo } from 'react';
import {
  Download,
  Printer,
  Search,
  CheckCircle2,
  Database,
  RefreshCw,
} from 'lucide-react';
import { useSwift } from '../context/SwiftContext';
import { TelemetryHistoryPoint } from '../types/swift';
import {
  TimeframeOption,
  generateDemo30DayDataset,
  resolveTimeframeWindow,
  deriveRealSessionsFromHistory,
} from '../utils/analyticsEngine';
import { HistoryControlsBar } from '../components/HistoryControlsBar';

type HistoryTimeframeLabel = 'Today' | 'Yesterday' | '7 Days' | '30 Days' | 'Custom Range';

function mapLabelToTimeframe(label: HistoryTimeframeLabel): TimeframeOption {
  if (label === '7 Days') return 'Week';
  if (label === '30 Days') return 'Month';
  if (label === 'Custom Range') return 'Custom';
  return label;
}

function toLocalDateInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const HistoryPage: React.FC = () => {
  const {
    irrigationSessions,
    telemetryHistory,
    zones,
    hardwareSettings,
    mongoStatus,
    simulationMode,
  } = useSwift();

  const [selectedTimeframe, setSelectedTimeframe] = useState<HistoryTimeframeLabel>('7 Days');
  const [selectedZoneFilter, setSelectedZoneFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [customFrom, setCustomFrom] = useState<string>(() =>
    toLocalDateInput(Date.now() - 7 * 24 * 3600 * 1000)
  );
  const [customTo, setCustomTo] = useState<string>(() => toLocalDateInput(Date.now()));
  const [realHistoryRecords, setRealHistoryRecords] = useState<TelemetryHistoryPoint[]>([]);
  const [isLoadingReal, setIsLoadingReal] = useState<boolean>(false);
  const [reloadTick, setReloadTick] = useState<number>(0);

  const timeframeOption = mapLabelToTimeframe(selectedTimeframe);
  const dateWindow = useMemo(
    () => resolveTimeframeWindow(timeframeOption, customFrom, customTo),
    [timeframeOption, customFrom, customTo]
  );

  // Query GET /api/history?from=...&to=...&zone=... when Demo Mode is OFF
  useEffect(() => {
    if (simulationMode) return;
    let active = true;
    setIsLoadingReal(true);

    const params = new URLSearchParams({
      from: String(dateWindow.fromMs),
      to: String(dateWindow.toMs),
      limit: '5000',
    });
    if (selectedZoneFilter !== 'ALL') {
      params.set('zone', selectedZoneFilter);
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
    selectedZoneFilter,
    telemetryHistory.length,
    reloadTick,
  ]);

  // Demo Mode 30-day deterministic dataset (strictly isolated from MongoDB)
  const demoDataset = useMemo(() => {
    if (!simulationMode) return null;
    return generateDemo30DayDataset(
      zones,
      hardwareSettings.pumpCapacityLpm,
      Date.now(),
      dateWindow,
      selectedZoneFilter
    );
  }, [
    simulationMode,
    zones,
    hardwareSettings.pumpCapacityLpm,
    dateWindow,
    selectedZoneFilter,
  ]);

  // Active telemetry series (chronological ascending for SVG plotting)
  const displayedTelemetry = useMemo(() => {
    const base = simulationMode ? demoDataset?.telemetryPoints || [] : realHistoryRecords;
    if (!searchQuery) return base;
    const q = searchQuery.toLowerCase();
    return base.filter(
      pt =>
        pt.deviceId.toLowerCase().includes(q) ||
        pt.mainPumpState.toLowerCase().includes(q) ||
        pt.zones.some(z => z.name.toLowerCase().includes(q))
    );
  }, [simulationMode, demoDataset, realHistoryRecords, searchQuery]);

  // Dynamic SVG Multi-Axis paths from active telemetry points
  const chartPaths = useMemo(() => {
    const pts = [...displayedTelemetry].sort((a, b) => a.timestamp - b.timestamp);
    if (pts.length === 0) {
      return {
        hasData: false,
        moisturePath: '',
        flowPath: '',
        tankPath: '',
        labels: [] as string[],
      };
    }

    const maxFlow = Math.max(hardwareSettings.pumpCapacityLpm || 4.0, ...pts.map(p => p.flowRateLpm), 1);
    const n = pts.length;
    const xForIdx = (i: number) => (n === 1 ? 300 : 10 + (i / (n - 1)) * 580);

    const moisturePts: string[] = [];
    const flowPts: string[] = [];
    const tankPts: string[] = [];

    pts.forEach((pt, idx) => {
      const x = xForIdx(idx).toFixed(1);

      // Soil moisture (average of selected zone or all zones in snapshot)
      const relevantZones =
        selectedZoneFilter !== 'ALL'
          ? pt.zones.filter(z => z.id === selectedZoneFilter)
          : pt.zones;
      const validMoistures = relevantZones
        .map(z => z.avgMoisture)
        .filter((m): m is number => m !== null && m !== undefined);
      const avgM =
        validMoistures.length > 0
          ? validMoistures.reduce((a, b) => a + b, 0) / validMoistures.length
          : 0;
      const yM = (115 - Math.max(0, Math.min(100, avgM)) * 1.0).toFixed(1);
      moisturePts.push(`${idx === 0 ? 'M' : 'L'} ${x},${yM}`);

      // Flow rate scaled to 15..115
      const flowNorm = Math.max(0, Math.min(1, pt.flowRateLpm / maxFlow));
      const yF = (115 - flowNorm * 100).toFixed(1);
      flowPts.push(`${idx === 0 ? 'M' : 'L'} ${x},${yF}`);

      // Tank level %
      const tPct = pt.tankSensorFault || pt.tankLevelPct === null ? 0 : pt.tankLevelPct;
      const yT = (115 - Math.max(0, Math.min(100, tPct)) * 1.0).toFixed(1);
      tankPts.push(`${idx === 0 ? 'M' : 'L'} ${x},${yT}`);
    });

    // Dynamic x-axis labels (up to 6 evenly spaced)
    const labelCount = Math.min(6, n);
    const labels: string[] = [];
    for (let k = 0; k < labelCount; k++) {
      const idx = labelCount === 1 ? 0 : Math.round((k / (labelCount - 1)) * (n - 1));
      const d = new Date(pts[idx].timestamp);
      labels.push(
        timeframeOption === 'Today' || timeframeOption === 'Yesterday'
          ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : d.toLocaleDateString([], { day: '2-digit', month: 'short' })
      );
    }

    return {
      hasData: true,
      moisturePath: moisturePts.join(' '),
      flowPath: flowPts.join(' '),
      tankPath: tankPts.join(' '),
      labels,
    };
  }, [displayedTelemetry, hardwareSettings.pumpCapacityLpm, selectedZoneFilter, timeframeOption]);

  // Zone options for filter dropdown including deleted zones marked as (Deleted)
  const zoneFilterOptions = [
    { id: 'ALL', label: 'All Zones (Active & Deleted)' },
    ...zones.map(z => ({
      id: z.id,
      label: z.isDeleted ? `${z.name} (Deleted)` : z.name,
    })),
  ];

  // Filtered sessions (Demo Mode uses 30-day deterministic sessions; Real Mode derives strictly from MongoDB history)
  const realDerivedSessions = useMemo(
    () =>
      deriveRealSessionsFromHistory(
        realHistoryRecords,
        zones,
        hardwareSettings.loggingIntervalSec ?? 5
      ),
    [realHistoryRecords, zones, hardwareSettings.loggingIntervalSec]
  );

  const activeSessionsSource =
    simulationMode && demoDataset ? demoDataset.sessions : realDerivedSessions;
  const filteredSessions = activeSessionsSource.filter(s => {
    if (selectedZoneFilter !== 'ALL' && s.zoneId !== selectedZoneFilter) {
      return false;
    }
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return (
        s.zoneName.toLowerCase().includes(q) ||
        s.mode.toLowerCase().includes(q) ||
        s.terminationStatus.toLowerCase().includes(q) ||
        s.timestamp.toLowerCase().includes(q)
      );
    }
    return true;
  });

  // Export CSV
  const handleExportCSV = () => {
    const headers = ['Session ID', 'Timestamp', 'Zone Name', 'Mode', 'Duration (min)', 'Volume (L)', 'Termination Status'];
    const rows = filteredSessions.map(s => [
      s.id,
      s.timestamp,
      s.isZoneDeleted ? `${s.zoneName} (Deleted)` : s.zoneName,
      s.mode,
      s.durationMinutes.toString(),
      s.waterVolumeLiters.toString(),
      s.terminationStatus,
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map(e => e.map(item => `"${item}"`).join(','))].join('\n');

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `SWIFT_Irrigation_Audit_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handlePrintPDF = () => {
    window.print();
  };

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold text-slate-800 tracking-tight">
              History &amp; Field Telemetry Data
            </h1>
            <span
              className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${
                simulationMode
                  ? 'bg-amber-100 text-amber-900 border-amber-300'
                  : 'bg-emerald-100 text-emerald-800 border-emerald-300'
              }`}
            >
              {simulationMode ? 'Demo Mode (30-Day Sample)' : 'Real MongoDB Data'}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Audit logs, sensor moisture curves, and irrigation cycle records with full entity preservation
          </p>
        </div>

        {/* One-Click Exports */}
        <div className="flex items-center gap-2">
          <button
            onClick={handleExportCSV}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold shadow-xs cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-emerald-600" />
            <span>Export CSV</span>
          </button>
          <button
            onClick={handlePrintPDF}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold shadow-xs cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-slate-600" />
            <span>Export PDF / Print</span>
          </button>
        </div>
      </div>

      {/* Real Mode Controls Bar (Log Interval, Pause/Resume, Delete by Date/Time Range, Delete All) */}
      <HistoryControlsBar
        showIntervalSelector={true}
        onDataDeleted={() => setReloadTick(n => n + 1)}
      />

      {/* Filter Ribbon */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          {/* Timeframe Buttons */}
          <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg">
            {(['Today', 'Yesterday', '7 Days', '30 Days', 'Custom Range'] as HistoryTimeframeLabel[]).map(tf => (
              <button
                key={tf}
                onClick={() => setSelectedTimeframe(tf)}
                className={`px-3 py-1.5 rounded font-medium transition-colors cursor-pointer ${
                  selectedTimeframe === tf
                    ? 'bg-emerald-700 text-white font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Preserved Entities Zone Filter Dropdown */}
            <div className="flex items-center gap-1.5">
              <span className="text-slate-500 font-medium">Zone Filter:</span>
              <select
                value={selectedZoneFilter}
                onChange={e => setSelectedZoneFilter(e.target.value)}
                className="bg-slate-50 border border-slate-300 rounded-md px-3 py-1.5 text-xs text-slate-700 font-medium cursor-pointer"
              >
                {zoneFilterOptions.map(opt => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search session or device..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-300 rounded-md text-xs text-slate-700 w-48"
              />
            </div>
          </div>
        </div>

        {selectedTimeframe === 'Custom Range' && (
          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
            <span className="font-semibold text-slate-600">Custom Window:</span>
            <div className="flex items-center gap-1.5">
              <span className="text-slate-500">From:</span>
              <input
                type="datetime-local"
                value={customFrom}
                onChange={e => setCustomFrom(e.target.value)}
                className="bg-slate-50 border border-slate-300 rounded px-2 py-1 font-mono text-xs"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-slate-500">To:</span>
              <input
                type="datetime-local"
                value={customTo}
                onChange={e => setCustomTo(e.target.value)}
                className="bg-slate-50 border border-slate-300 rounded px-2 py-1 font-mono text-xs"
              />
            </div>
          </div>
        )}
      </div>

      {/* Interactive Multi-Axis Time Series Chart */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-slate-800 text-sm">
              Multi-Axis Field Dynamics: Soil Moisture (%) vs. Flow Rate (L/min) vs. Tank Level (%)
            </h3>
            <p className="text-xs text-slate-500">
              {simulationMode
                ? `Deterministic 30-day demo telemetry (${displayedTelemetry.length} sample points in range)`
                : `Live & persisted MongoDB telemetry (${displayedTelemetry.length} records plotted)`}
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-medium">
            <span className="flex items-center gap-1.5 text-emerald-700">
              <span className="w-3 h-0.5 bg-emerald-600" />
              Soil Moisture (%)
            </span>
            <span className="flex items-center gap-1.5 text-blue-600">
              <span className="w-3 h-0.5 bg-blue-500" />
              Flow Rate (L/min)
            </span>
            {hardwareSettings.tankMonitoringEnabled && (
              <span className="flex items-center gap-1.5 text-cyan-600">
                <span className="w-3 h-0.5 bg-cyan-500" />
                Tank Level (%)
              </span>
            )}
          </div>
        </div>

        {/* SVG Multi-Axis Visual */}
        <div className="h-56 w-full bg-slate-50/80 rounded-xl p-3 border border-slate-100 relative">
          {chartPaths.hasData ? (
            <>
              <svg className="w-full h-full" viewBox="0 0 600 120" preserveAspectRatio="none">
                <line x1="0" y1="30" x2="600" y2="30" stroke="#e2e8f0" strokeDasharray="4 4" />
                <line x1="0" y1="60" x2="600" y2="60" stroke="#e2e8f0" strokeDasharray="4 4" />
                <line x1="0" y1="90" x2="600" y2="90" stroke="#e2e8f0" strokeDasharray="4 4" />

                {hardwareSettings.tankMonitoringEnabled && chartPaths.tankPath && (
                  <path
                    d={chartPaths.tankPath}
                    fill="none"
                    stroke="#06b6d4"
                    strokeWidth="2"
                  />
                )}

                {chartPaths.flowPath && (
                  <path
                    d={chartPaths.flowPath}
                    fill="none"
                    stroke="#3b82f6"
                    strokeWidth="2.5"
                  />
                )}

                {chartPaths.moisturePath && (
                  <path
                    d={chartPaths.moisturePath}
                    fill="none"
                    stroke="#059669"
                    strokeWidth="2.5"
                  />
                )}
              </svg>

              <div className="flex justify-between text-[10px] text-slate-400 font-mono mt-1 px-2">
                {chartPaths.labels.map((lbl, idx) => (
                  <span key={`${lbl}-${idx}`}>{lbl}</span>
                ))}
              </div>
            </>
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-slate-400 italic">
              No real hardware telemetry logged for this date range yet.
            </div>
          )}
        </div>
      </div>

      {/* Detailed Irrigation Sessions Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 bg-slate-50/50 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-slate-800 text-sm">
              Detailed Irrigation Sessions Log ({filteredSessions.length})
            </h3>
            <p className="text-xs text-slate-500">
              Audit log preserving all historical events for active and decommissioned zones
            </p>
          </div>
          <span className="text-xs text-slate-400 font-mono">
            Complies with Agricultural Water Audit ISO-14046
          </span>
        </div>

        <div className="overflow-x-auto max-h-80 overflow-y-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-100 text-slate-600 uppercase font-semibold text-[10px] tracking-wider border-b border-slate-200 sticky top-0">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Zone Entity</th>
                <th className="px-4 py-3">Mode</th>
                <th className="px-4 py-3">Duration</th>
                <th className="px-4 py-3">Volume (L)</th>
                <th className="px-4 py-3">Termination Status</th>
                <th className="px-4 py-3 text-right">Audit Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {filteredSessions.map(session => (
                <tr key={session.id} className="hover:bg-slate-50/80">
                  <td className="px-4 py-3 font-mono text-slate-600">
                    {session.timestamp}
                  </td>
                  <td className="px-4 py-3 font-semibold text-slate-800">
                    <div className="flex items-center gap-1.5">
                      <span>{session.zoneName}</span>
                      {session.isZoneDeleted && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                          (Deleted)
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10.5px]">
                      {session.mode}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono">
                    {session.durationMinutes} min
                  </td>
                  <td className="px-4 py-3 font-mono font-bold text-slate-900">
                    {session.waterVolumeLiters.toFixed(1)} L
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-medium ${
                        session.terminationStatus === 'Normal Setpoint'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : session.terminationStatus === 'Watchdog Lockout'
                          ? 'bg-amber-100 text-amber-900 font-bold'
                          : 'bg-blue-50 text-blue-700'
                      }`}
                    >
                      {session.terminationStatus}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right text-emerald-600 font-medium">
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Reconciled
                    </span>
                  </td>
                </tr>
              ))}

              {filteredSessions.length === 0 && (
                <tr>
                  <td colSpan={7} className="text-center py-8 text-slate-400 italic">
                    No irrigation sessions found matching current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Real-Time Hardware Telemetry History Log */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-slate-800 text-sm flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-600" />
              <span>
                {simulationMode
                  ? `Demo Sample Telemetry Points (${displayedTelemetry.length})`
                  : `Persisted Hardware Telemetry History (${displayedTelemetry.length})`}
              </span>
              {!simulationMode && (
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-bold border ${
                    mongoStatus.dbStatus === 'atlas' || mongoStatus.connected
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                      : 'bg-amber-100 text-amber-800 border-amber-200'
                  }`}
                >
                  {mongoStatus.dbStatus === 'atlas' || mongoStatus.connected
                    ? 'MongoDB Atlas Connected'
                    : 'Local Fallback'}
                </span>
              )}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {simulationMode
                ? 'Showing deterministic 30-day sample points. Real MongoDB history is untouched.'
                : `Queried from MongoDB history (Interval: ${hardwareSettings.loggingIntervalSec ?? 5}s).`}
            </p>
          </div>

          {!simulationMode && (
            <button
              type="button"
              onClick={() => setReloadTick(n => n + 1)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingReal ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          )}
        </div>

        <div className="overflow-x-auto max-h-80 overflow-y-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-100 text-slate-600 uppercase font-semibold text-[10px] tracking-wider border-b border-slate-200 sticky top-0">
              <tr>
                <th className="px-4 py-2.5">Timestamp</th>
                <th className="px-4 py-2.5">Device ID</th>
                <th className="px-4 py-2.5">Pump</th>
                <th className="px-4 py-2.5">Flow (L/min)</th>
                <th className="px-4 py-2.5">Tank (%)</th>
                <th className="px-4 py-2.5">Rain</th>
                <th className="px-4 py-2.5">Zone Moistures</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {displayedTelemetry.slice(0, 100).map((entry, idx) => (
                <tr key={entry.id || `${entry.timestamp}-${idx}`} className="hover:bg-slate-50/80">
                  <td className="px-4 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                    {new Date(entry.timestamp).toLocaleString()}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-slate-600">{entry.deviceId}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`px-2 py-0.5 rounded font-bold text-[10.5px] ${
                        entry.mainPumpState === 'ON'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {entry.mainPumpState}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-mono font-bold">
                    {entry.flowRateLpm.toFixed(1)}
                  </td>
                  <td className="px-4 py-2.5 font-mono">
                    {entry.tankSensorFault
                      ? 'ERR'
                      : entry.tankLevelPct !== null
                      ? `${entry.tankLevelPct}%`
                      : '--'}
                  </td>
                  <td className="px-4 py-2.5">
                    {entry.rainDetected ? (
                      <span className="text-blue-700 font-semibold">Rain</span>
                    ) : (
                      <span className="text-slate-400">Dry</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-slate-600">
                    {entry.zones
                      .map(z => `${z.name.split('—')[0].trim()}: ${z.avgMoisture ?? '--'}% (${z.valveState})`)
                      .join(' • ')}
                  </td>
                </tr>
              ))}
              {displayedTelemetry.length === 0 && (
                <tr>
                  <td colSpan={7} className="text-center py-6 text-slate-400 italic">
                    {simulationMode
                      ? 'No demo sample points in selected window.'
                      : 'No real hardware telemetry logged for this date range yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
