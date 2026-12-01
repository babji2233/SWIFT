import React, { useMemo, useState } from 'react';
import {
  CloudRain,
  Zap,
  Gauge,
  Droplets,
  AlertTriangle,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  XCircle,
  ArrowRight,
  TrendingDown,
  Info,
  Play,
  Square,
  Clock,
  ShieldAlert,
} from 'lucide-react';
import { useSwift } from '../context/SwiftContext';
import { TelemetryHistoryPoint, ZoneConfig, ZoneMode } from '../types/swift';
import { getProbeLedStatus } from '../utils/hardwarePins';
import { getZonePumpBadgeState, checkSensorSpreadWarning } from '../utils/safetyRules';
import { formatTankVolume, formatTankCapacity } from '../utils/waterCalculations';
import {
  aggregateRealHistoryAnalytics,
  deriveRealSessionsFromHistory,
  generateDemo30DayDataset,
  resolveTimeframeWindow,
} from '../utils/analyticsEngine';

export const DashboardPage: React.FC = () => {
  const {
    zones,
    activeZones,
    hardwareSettings,
    telemetry,
    telemetryHistory,
    alerts,
    setZoneMode,
    toggleZonePower,
    resetZoneFault,
    startManualWatering,
    stopManualWatering,
    setActivePage,
    simulationMode,
    toggleSimulationMode,
    serverInfo,
    resetRefillWatchdogFault,
    resetSafetyFault,
  } = useSwift();

  // Compute today's water summary strictly from real MongoDB telemetry when Demo Mode is OFF
  const todaySummary = useMemo(() => {
    const pumpRate = hardwareSettings.pumpCapacityLpm || 4.0;
    const intervalSec = hardwareSettings.loggingIntervalSec ?? 5;

    if (simulationMode) {
      const demo = generateDemo30DayDataset(
        zones,
        pumpRate,
        Date.now(),
        resolveTimeframeWindow('Today')
      );
      const totalUsed = demo.measuredVolumeLiters;
      const runtimeMin = demo.totalRuntimeMinutes;
      const sessionsCount = demo.sessions.length;
      const pts = demo.telemetryPoints.slice(0, 24).reverse();
      const maxFlow = Math.max(1, ...pts.map(p => p.flowRateLpm || 0));
      const flowPath =
        pts.length >= 2
          ? pts
              .map((p, idx) => {
                const x = Math.round((idx / (pts.length - 1)) * 380 + 10);
                const y = Math.round(90 - ((p.flowRateLpm || 0) / maxFlow) * 70);
                return `${idx === 0 ? 'M' : 'L'} ${x},${y}`;
              })
              .join(' ')
          : '';
      return {
        todayWaterUsed: totalUsed,
        todayRuntimeMinutes: runtimeMin,
        todaySessionsCount: sessionsCount,
        waterSavingsLabel: '+24.8%',
        hasChartData: pts.length >= 2,
        flowPath,
      };
    }

    const { fromMs, toMs } = resolveTimeframeWindow('Today');
    const todayRecords = telemetryHistory.filter(
      r => r.timestamp >= fromMs && r.timestamp <= toMs
    );
    if (todayRecords.length === 0) {
      return {
        todayWaterUsed: 0,
        todayRuntimeMinutes: 0,
        todaySessionsCount: 0,
        waterSavingsLabel: '--',
        hasChartData: false,
        flowPath: '',
      };
    }

    const realAnalytics = aggregateRealHistoryAnalytics(
      todayRecords,
      zones,
      pumpRate,
      intervalSec,
      'ALL',
      'Today'
    );
    const realSessions = deriveRealSessionsFromHistory(todayRecords, zones, intervalSec);
    const sortedAsc = [...todayRecords].sort((a, b) => a.timestamp - b.timestamp);
    const maxFlow = Math.max(0.5, ...sortedAsc.map(p => p.flowRateLpm || 0));
    const flowPath =
      sortedAsc.length >= 2
        ? sortedAsc
            .map((p, idx) => {
              const x = Math.round((idx / (sortedAsc.length - 1)) * 380 + 10);
              const y = Math.round(90 - ((p.flowRateLpm || 0) / maxFlow) * 70);
              return `${idx === 0 ? 'M' : 'L'} ${x},${y}`;
            })
            .join(' ')
        : '';

    return {
      todayWaterUsed: realAnalytics.measuredVolumeLiters,
      todayRuntimeMinutes: realAnalytics.totalRuntimeMinutes,
      todaySessionsCount: realSessions.length,
      waterSavingsLabel: realAnalytics.measuredVolumeLiters > 0 ? 'Real' : '--',
      hasChartData: sortedAsc.length >= 2,
      flowPath,
    };
  }, [simulationMode, zones, telemetryHistory, hardwareSettings.pumpCapacityLpm, hardwareSettings.loggingIntervalSec]);

  const {
    todayWaterUsed,
    todayRuntimeMinutes,
    todaySessionsCount,
    waterSavingsLabel,
    hasChartData: hasTodayChartData,
    flowPath: todayFlowPath,
  } = todaySummary;

  // Pump Capacity Conflict State for Manual Overrides
  const [conflictModal, setConflictModal] = useState<{
    targetZone: ZoneConfig;
    activeZone: ZoneConfig;
    durationMinutes: number;
  } | null>(null);

  const handleRequestManualWatering = (targetZone: ZoneConfig, durationMinutes: number) => {
    // Check if another zone is currently watering (valve OPEN or manual watering active)
    const activeWateringZone = activeZones.find(
      z => z.id !== targetZone.id && (z.valveState === 'OPEN' || z.isManualWateringActive)
    );

    if (activeWateringZone) {
      setConflictModal({
        targetZone,
        activeZone: activeWateringZone,
        durationMinutes,
      });
    } else {
      startManualWatering(targetZone.id, durationMinutes);
    }
  };

  const handleResolveConflict = () => {
    if (!conflictModal) return;
    stopManualWatering(conflictModal.activeZone.id);
    startManualWatering(conflictModal.targetZone.id, conflictModal.durationMinutes);
    setConflictModal(null);
  };

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Safety 4 Low-Flow Cutoff Lockout Banner */}
      {telemetry.lowFlowLockout && (
        <div className="bg-red-700 text-white rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 shadow-lg border border-red-800 animate-in fade-in">
          <div className="flex items-center gap-3">
            <ShieldAlert className="w-6 h-6 shrink-0 text-white" />
            <div>
              <h3 className="text-sm font-extrabold uppercase tracking-wide">
                LOW FLOW SAFETY CUTOFF (SAFETY 4): Pump &amp; Valves Locked Out
              </h3>
              <p className="text-xs text-red-100 font-medium">
                {telemetry.lowFlowLockoutReason ||
                  `Flow dropped below ${hardwareSettings.lowFlowCutoffThresholdLpm} L/min after the 5-second startup priming window. Clear obstruction and reset fault to resume irrigation.`}
              </p>
            </div>
          </div>
          <button
            onClick={() =>
              resetSafetyFault({
                alertId: 'alt-low-flow-cutoff',
                faultType: 'low_flow',
              })
            }
            className="px-3.5 py-1.5 bg-white hover:bg-red-50 text-red-700 text-xs font-bold rounded-lg shadow-xs transition-colors cursor-pointer shrink-0 flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>[Reset Safety Fault]</span>
          </button>
        </div>
      )}

      {/* Tank Refill Watchdog Pipeline Issue Alert Banner */}
      {telemetry.isRefillWatchdogFault && (
        <div className="bg-amber-500 text-slate-950 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 shadow-lg border border-amber-600 animate-in fade-in">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-6 h-6 shrink-0 text-slate-950" />
            <div>
              <h3 className="text-sm font-extrabold uppercase tracking-wide">
                TANK REFILL FAULT: Pipeline / Motor Issue Detected
              </h3>
              <p className="text-xs text-amber-950 font-medium">
                {telemetry.refillFaultReason ||
                  `Tank did not gain required min level (${hardwareSettings.refillWatchdogMinGainPct || 5}%) within ${hardwareSettings.refillWatchdogTimeoutMinutes || 3} min. Refill motor halted for safety.`}
              </p>
            </div>
          </div>
          <button
            onClick={resetRefillWatchdogFault}
            className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-lg shadow-xs transition-colors cursor-pointer shrink-0"
          >
            [Reset &amp; Retry Refill]
          </button>
        </div>
      )}

      {/* Section 1A: TANK HARD LOCKOUT ALERT BANNER (Non-Negotiable Dry-Run Protection) */}
      {telemetry.tankLockoutActive && (
        <div className="bg-red-600 text-white rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 shadow-lg animate-pulse">
          <div className="flex items-center gap-3">
            <XCircle className="w-6 h-6 shrink-0 text-white" />
            <div>
              <h3 className="text-sm font-extrabold uppercase tracking-wide">
                {telemetry.tankSensorFault
                  ? 'TANK SENSOR FAULT (ERR): Disconnected or Invalid Sensor'
                  : telemetry.refillMotorState === 'REFILLING'
                  ? 'TANK REFILLING (0% Triggered): Irrigation paused until tank reaches 100%.'
                  : 'PUMP LOCKED OUT: Tank Dry (0% Level) - Refill Required'}
              </h3>
              <p className="text-xs text-red-100">
                {telemetry.tankLockoutMessage || (
                  telemetry.tankSensorFault
                    ? 'Ultrasonic sensor disconnected or reading <= 0 cm. Irrigation suspended to prevent pump damage.'
                    : telemetry.refillMotorState === 'REFILLING'
                    ? 'Reservoir reached 0% empty trigger. Refill motor is actively replenishing the tank. Irrigation pump and valves remain paused until level reaches 100%.'
                    : `Reservoir volume (${telemetry.tankCurrentPct.toFixed(1)}%) is at the 0% cutoff floor. All zone valves forced closed and pump stopped to prevent motor burnout. Manual overrides are disabled.`
                )}
              </p>
            </div>
          </div>
          <span className="px-3 py-1 bg-red-800 text-white text-xs font-bold rounded-lg border border-red-400 uppercase tracking-wider shrink-0">
            {telemetry.tankSensorFault
              ? 'Sensor Fault (ERR)'
              : telemetry.refillMotorState === 'REFILLING'
              ? 'Refilling in Progress'
              : 'Hard Lockout Active'}
          </span>
        </div>
      )}

      {/* Real Hardware Disconnected Notice */}
      {!telemetry.isEsp32Connected && !simulationMode && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 shadow-xs">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-amber-950 flex items-center gap-2">
                <span>Waiting for Physical ESP32 Hardware Signals</span>
                <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-[10px] font-bold">
                  No Device Connected
                </span>
              </h3>
              <p className="text-xs text-amber-900 mt-0.5">
                The dashboard is operating in <strong>Real Hardware Mode</strong>. It is waiting for your physical ESP32 to send telemetry packets to{' '}
                <code className="bg-amber-200/70 px-1 py-0.5 rounded font-mono text-[11px] font-bold">
                  {serverInfo.syncUrl}
                </code>
                . (Firmware ready in <code className="font-mono text-[11px]">firmware/swift_esp32.ino</code>).
              </p>
            </div>
          </div>
          <button
            onClick={toggleSimulationMode}
            className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs shadow-xs transition-colors cursor-pointer shrink-0"
          >
            Enable Demo / Virtual Mode
          </button>
        </div>
      )}

      {/* 4 Top Status Tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Tile 1: Rain Status */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-[11px] font-bold text-slate-400 tracking-wider uppercase">
              Rain Status:
            </span>
            <div className="flex items-center gap-2">
              <span
                className={`text-base font-bold ${
                  telemetry.rainDetected ? 'text-blue-600' : 'text-slate-700'
                }`}
              >
                {telemetry.rainDetected ? 'Rain Detected' : 'No Rain'}
              </span>
              {telemetry.rainDetected && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 font-semibold">
                  Cutoff Active
                </span>
              )}
            </div>
          </div>
          <div
            className={`w-10 h-10 rounded-lg flex items-center justify-center ${
              telemetry.rainDetected ? 'bg-blue-100 text-blue-600' : 'bg-slate-100 text-slate-500'
            }`}
          >
            <CloudRain className="w-5 h-5" />
          </div>
        </div>

        {/* Tile 2: Main Pump Status */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-[11px] font-bold text-slate-400 tracking-wider uppercase">
              Main Pump:
            </span>
            <div className="flex items-center gap-2">
              <span
                className={`text-base font-bold ${
                  telemetry.mainPumpState === 'ON' ? 'text-emerald-600' : 'text-slate-700'
                }`}
              >
                {telemetry.mainPumpState}
              </span>
              {telemetry.mainPumpState === 'ON' && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold animate-pulse">
                  12V Active
                </span>
              )}
            </div>
          </div>
          <div
            className={`w-10 h-10 rounded-lg flex items-center justify-center ${
              telemetry.mainPumpState === 'ON'
                ? 'bg-emerald-100 text-emerald-600'
                : 'bg-slate-100 text-slate-500'
            }`}
          >
            <Zap className="w-5 h-5" />
          </div>
        </div>

        {/* Tile 3: Flow (System) */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-[11px] font-bold text-slate-400 tracking-wider uppercase">
              Flow (System):
            </span>
            <div className="flex items-baseline gap-1">
              <span className="text-xl font-bold text-slate-800 font-mono">
                {telemetry.systemFlowRateLpm.toFixed(1)}
              </span>
              <span className="text-xs text-slate-500 font-medium">L/min</span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <Gauge className="w-5 h-5" />
          </div>
        </div>

        {/* Tile 4: Tank Level & Refill Motor */}
        {hardwareSettings.tankMonitoringEnabled && (
          <div className={`p-4 rounded-xl border shadow-xs flex flex-col justify-between transition-colors ${
            telemetry.isRefillWatchdogFault
              ? 'bg-amber-50/60 border-amber-400'
              : 'bg-white border-slate-200'
          }`}>
            <div className="flex items-center justify-between">
              <div className="space-y-1 flex-1 pr-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-slate-400 tracking-wider uppercase">
                    Tank Level:
                  </span>
                  <span
                    className={`text-xs font-bold font-mono ${
                      telemetry.tankSensorFault
                        ? 'text-red-600 font-extrabold bg-red-50 px-1.5 py-0.5 rounded border border-red-200'
                        : telemetry.isRefillWatchdogFault
                        ? 'text-amber-700 font-extrabold'
                        : telemetry.tankCurrentPct <= 10
                        ? 'text-red-600 font-extrabold'
                        : telemetry.tankCurrentPct <= 20
                        ? 'text-amber-600 font-bold'
                        : 'text-emerald-700'
                    }`}
                  >
                    {telemetry.tankSensorFault ? 'ERR' : `${telemetry.tankCurrentPct.toFixed(1)}%`}
                  </span>
                </div>
                <div className="flex items-baseline gap-1">
                  <span className="text-xl font-bold text-slate-800 font-mono">
                    {telemetry.tankSensorFault
                      ? 'ERR'
                      : formatTankVolume(telemetry.tankCurrentVolumeLiters, hardwareSettings.tankCapacityLiters).replace(' L', '')}
                  </span>
                  <span className="text-xs text-slate-500 font-medium">L</span>
                  <span className="text-[11px] text-slate-400 ml-1">
                    / {formatTankCapacity(hardwareSettings.tankCapacityLiters)}
                  </span>
                </div>
                {/* Progress bar */}
                <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden mt-1">
                  <div
                    className={`h-full transition-all duration-500 ${
                      telemetry.tankSensorFault
                        ? 'bg-red-500'
                        : telemetry.isRefillWatchdogFault
                        ? 'bg-amber-500'
                        : telemetry.tankCurrentPct <= 10
                        ? 'bg-red-500'
                        : telemetry.tankCurrentPct <= 20
                        ? 'bg-amber-500'
                        : 'bg-emerald-500'
                    }`}
                    style={{ width: `${telemetry.tankSensorFault ? 100 : Math.min(100, telemetry.tankCurrentPct)}%` }}
                  />
                </div>
                {telemetry.tankSensorFault && (
                  <div className="text-[10px] text-red-600 font-bold pt-0.5">
                    Tank Sensor Fault (ERR)
                  </div>
                )}
              </div>
              <div className="w-10 h-10 rounded-lg bg-cyan-50 text-cyan-600 flex items-center justify-center shrink-0">
                <Droplets className="w-5 h-5" />
              </div>
            </div>

            {/* Refill Motor Status */}
            <div className="flex flex-col gap-1.5 pt-2.5 mt-2.5 border-t border-slate-100 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                  Refill Motor:
                </span>
                <div className="flex items-center gap-1.5">
                  {telemetry.isRefillWatchdogFault ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-bold text-[10.5px] border border-amber-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-600" />
                      REFILL PIPELINE FAULT
                    </span>
                  ) : telemetry.refillMotorState === 'REFILLING' ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-cyan-100 text-cyan-800 font-bold text-[10.5px] border border-cyan-300 animate-pulse">
                      <span className="w-1.5 h-1.5 rounded-full bg-cyan-600 animate-ping" />
                      REFILLING
                      {telemetry.fullLevelTimerRemainingSeconds ? (
                        <span className="font-mono text-[9.5px]">({telemetry.fullLevelTimerRemainingSeconds}s)</span>
                      ) : null}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold text-[10.5px]">
                      <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                      IDLE
                      {telemetry.lowLevelTimerRemainingSeconds ? (
                        <span className="font-mono text-[9.5px] text-amber-600 font-bold">
                          (Delay: {telemetry.lowLevelTimerRemainingSeconds}s)
                        </span>
                      ) : null}
                    </span>
                  )}
                </div>
              </div>

              {telemetry.isRefillWatchdogFault && (
                <div className="flex items-center justify-between pt-1">
                  <span className="text-[10px] text-amber-900 truncate max-w-[170px]" title={telemetry.refillFaultReason}>
                    {telemetry.refillFaultReason || 'Tank level failed to rise'}
                  </span>
                  <button
                    onClick={resetRefillWatchdogFault}
                    className="px-2 py-0.5 bg-amber-600 hover:bg-amber-700 text-white rounded text-[10.5px] font-bold cursor-pointer transition-colors shadow-xs"
                  >
                    Reset &amp; Retry
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Dynamic Zone Cards Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {activeZones.map(zone => (
          <ZoneCard
            key={zone.id}
            zone={zone}
            userBlockedPins={hardwareSettings.userBlockedPins}
            isMainPumpActive={Boolean(telemetry.isMainPumpActive)}
            tankLockoutActive={Boolean(telemetry.tankLockoutActive)}
            telemetryHistory={telemetryHistory}
            simulationMode={simulationMode}
            loggingIntervalSec={hardwareSettings.loggingIntervalSec ?? 5}
            onSetMode={mode => setZoneMode(zone.id, mode)}
            onTogglePower={() => toggleZonePower(zone.id)}
            onResetFault={() => resetZoneFault(zone.id)}
            onStartManual={dur => handleRequestManualWatering(zone, dur)}
            onStopManual={() => stopManualWatering(zone.id)}
          />
        ))}

        {activeZones.length === 0 && (
          <div className="col-span-2 bg-white rounded-xl p-12 text-center border border-slate-200 shadow-xs">
            <p className="text-slate-500 text-sm">
              No active zones configured. Head to{' '}
              <button
                onClick={() => setActivePage('settings')}
                className="text-emerald-600 underline font-medium cursor-pointer"
              >
                Hardware & Zone Settings
              </button>{' '}
              to add and configure a zone.
            </p>
          </div>
        )}
      </div>

      {/* Pump Capacity Conflict Modal (Section 5) */}
      {conflictModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full overflow-hidden border border-amber-300">
            <div className="bg-amber-600 px-6 py-4 text-white flex items-center gap-3">
              <AlertTriangle className="w-6 h-6 text-amber-200 shrink-0" />
              <div>
                <h3 className="font-bold text-sm tracking-wide">
                  Pump Capacity Conflict: Active Irrigation in Progress
                </h3>
                <p className="text-xs text-amber-100">Physical Actuation Policy Enforcement</p>
              </div>
            </div>
            <div className="p-6 space-y-4 text-xs text-slate-600">
              <p className="leading-relaxed">
                Zone <strong className="text-slate-900">{conflictModal.activeZone.name}</strong> is currently irrigating. System policy restricts concurrent valve operations to prevent pump pressure drop.
              </p>
              <div className="bg-amber-50 p-3 rounded-lg border border-amber-200 text-amber-900">
                <span className="font-semibold block mb-0.5">Hydraulic Priority Rule:</span>
                Starting <strong className="text-amber-950">{conflictModal.targetZone.name}</strong> requires stopping active irrigation on <strong className="text-amber-950">{conflictModal.activeZone.name}</strong>.
              </div>
            </div>
            <div className="bg-slate-50 px-6 py-3 border-t border-slate-200 flex flex-col-reverse sm:flex-row justify-end gap-2.5">
              <button
                onClick={() => setConflictModal(null)}
                className="px-4 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Cancel / Keep {conflictModal.activeZone.name} Running
              </button>
              <button
                onClick={handleResolveConflict}
                className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer shadow-xs"
              >
                Stop {conflictModal.activeZone.name} & Start {conflictModal.targetZone.name} Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Section: Recent Activity & Today's Water Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2">
        {/* Left: Recent Activity & Alerts Feed */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-emerald-600" />
                <h3 className="font-bold text-slate-800 text-sm">Recent Activity & Alerts</h3>
              </div>
              <button
                onClick={() => setActivePage('notifications')}
                className="text-xs text-emerald-600 font-semibold hover:text-emerald-700 flex items-center gap-1 cursor-pointer"
              >
                View all logs <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <div className="space-y-3">
              {alerts.slice(0, 4).map(alert => (
                <div
                  key={alert.id}
                  className={`p-3 rounded-lg border text-xs flex items-start gap-3 ${
                    alert.severity === 'critical'
                      ? 'bg-red-50/70 border-red-200 text-red-900'
                      : alert.severity === 'warning'
                      ? 'bg-amber-50/70 border-amber-200 text-amber-900'
                      : 'bg-emerald-50/50 border-emerald-100 text-slate-800'
                  }`}
                >
                  <div className="mt-0.5 shrink-0">
                    {alert.severity === 'critical' ? (
                      <XCircle className="w-4 h-4 text-red-500" />
                    ) : alert.severity === 'warning' ? (
                      <AlertTriangle className="w-4 h-4 text-amber-500" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                    )}
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center justify-between font-semibold">
                      <span>{alert.title}</span>
                      <span className="text-[10px] text-slate-400 font-normal">{alert.timestamp}</span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">{alert.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Today's Water Summary Card */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100">
            <h3 className="font-bold text-slate-800 text-sm">Today&apos;s Water Usage</h3>
            <button
              onClick={() => setActivePage('analytics')}
              className="text-xs text-emerald-600 font-semibold hover:text-emerald-700 flex items-center gap-1 cursor-pointer"
            >
              Water Analytics <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          <div className="grid grid-cols-4 gap-2 mb-4">
            <div className="bg-emerald-50/70 p-2.5 rounded-lg border border-emerald-100 text-center">
              <span className="text-[10px] text-emerald-800 uppercase font-semibold block">
                Total Used
              </span>
              <span className="text-base font-bold text-emerald-900 font-mono">
                {todayWaterUsed.toFixed(1)} L
              </span>
            </div>
            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 text-center">
              <span className="text-[10px] text-slate-500 uppercase font-semibold block">
                Pump Runtime
              </span>
              <span className="text-base font-bold text-slate-800 font-mono">
                {Math.round(todayRuntimeMinutes)} min
              </span>
            </div>
            <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 text-center">
              <span className="text-[10px] text-slate-500 uppercase font-semibold block">
                Sessions
              </span>
              <span className="text-base font-bold text-slate-800 font-mono">
                {todaySessionsCount}
              </span>
            </div>
            <div className="bg-emerald-50/60 p-2.5 rounded-lg border border-emerald-100 text-center">
              <span className="text-[10px] text-slate-500 uppercase font-semibold block">
                Water Savings
              </span>
              <span className="text-base font-bold text-emerald-700 font-mono">
                {waterSavingsLabel}
              </span>
            </div>
          </div>

          <div className="pt-2">
            <div className="flex items-center justify-between text-[11px] text-slate-500 mb-2">
              <div className="flex items-center gap-3">
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-500" />
                  Measured Flow
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-purple-500" />
                  Pump Runtime
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                  Tank Drop
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                  Average
                </span>
              </div>
              <span className="font-mono text-[10px] text-slate-400">12:00 AM - 11:59 PM</span>
            </div>

            <div className="h-28 w-full bg-slate-50/70 rounded-lg p-2 border border-slate-100 flex items-center justify-center relative overflow-hidden">
              {hasTodayChartData ? (
                <svg className="w-full h-full" viewBox="0 0 400 100" preserveAspectRatio="none">
                  <defs>
                    <linearGradient id="gradFlow" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.2" />
                      <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.0" />
                    </linearGradient>
                  </defs>
                  <line x1="0" y1="25" x2="400" y2="25" stroke="#e2e8f0" strokeDasharray="3 3" />
                  <line x1="0" y1="50" x2="400" y2="50" stroke="#e2e8f0" strokeDasharray="3 3" />
                  <line x1="0" y1="75" x2="400" y2="75" stroke="#e2e8f0" strokeDasharray="3 3" />
                  <path d={todayFlowPath} fill="none" stroke="#3b82f6" strokeWidth="2.5" />
                  <path d={`${todayFlowPath} L 390,95 L 10,95 Z`} fill="url(#gradFlow)" />
                </svg>
              ) : (
                <span className="text-xs text-slate-400 font-medium">
                  Waiting for today&apos;s readings...
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface ZoneCardProps {
  zone: ZoneConfig;
  userBlockedPins: { pin: number }[];
  isMainPumpActive: boolean;
  tankLockoutActive: boolean;
  telemetryHistory: TelemetryHistoryPoint[];
  simulationMode: boolean;
  loggingIntervalSec: number;
  onSetMode: (mode: ZoneMode) => void;
  onTogglePower: () => void;
  onResetFault: () => void;
  onStartManual: (durationMinutes: number) => void;
  onStopManual: () => void;
}

const ZoneCard: React.FC<ZoneCardProps> = ({
  zone,
  userBlockedPins,
  isMainPumpActive,
  tankLockoutActive,
  telemetryHistory,
  simulationMode,
  loggingIntervalSec,
  onSetMode,
  onTogglePower,
  onResetFault,
  onStartManual,
  onStopManual,
}) => {
  const isOff = zone.mode === 'OFF';
  const isFault = Boolean(zone.isLockedOut || zone.isWatchdogLocked);

  // Status determination
  const statusColor = isOff ? 'red' : isFault ? 'orange' : 'green';

  // Section 3A: Dynamic, reactive PUMP status badge
  const pumpBadge = getZonePumpBadgeState(zone, isMainPumpActive);

  // Section 3C: High sensor spread calculation
  const spreadWarning = checkSensorSpreadWarning(zone.probes);

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden transition-all duration-200 hover:shadow-md">
      {/* Header Accent Banner */}
      <div className="bg-[#0b482c] px-5 py-3.5 text-white flex items-center justify-between">
        <div className="flex items-center gap-2">
          {/* Status Indicator Dot */}
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              statusColor === 'green'
                ? 'bg-emerald-400'
                : statusColor === 'orange'
                ? 'bg-amber-400 animate-pulse'
                : 'bg-red-400'
            }`}
          />
          <div>
            <h2 className="font-bold text-sm tracking-wide">{zone.name}</h2>
            <p className="text-[11px] text-emerald-200/90">{zone.cropType}</p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {/* Zone ON/OFF toggle switch */}
          <button
            onClick={onTogglePower}
            className={`px-2.5 py-1 rounded text-xs font-semibold uppercase tracking-wider transition-colors cursor-pointer ${
              zone.mode !== 'OFF'
                ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            {zone.mode !== 'OFF' ? 'ZONE ON' : 'ZONE OFF'}
          </button>

          {/* Status Badge */}
          <span
            className={`text-xs px-2.5 py-0.5 rounded-full font-semibold flex items-center gap-1 ${
              statusColor === 'green'
                ? 'bg-emerald-800 text-emerald-200 border border-emerald-600'
                : statusColor === 'orange'
                ? 'bg-amber-500 text-slate-950 font-bold'
                : 'bg-red-900/80 text-red-200 border border-red-700'
            }`}
          >
            {statusColor === 'green' && '● Healthy'}
            {statusColor === 'orange' && (zone.currentAvgMoisture === null ? '▲ No Active Sensors' : '▲ Warning')}
            {statusColor === 'red' && '■ Inactive'}
          </span>
        </div>
      </div>

      {/* High Sensor Spread Warning Badge (Section 3C) */}
      {spreadWarning.hasHighSpread && (
        <div className="bg-amber-100/90 border-b border-amber-300 px-5 py-2 flex items-center justify-between text-xs text-amber-950 animate-in fade-in">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span className="font-bold">High Sensor Spread: Uneven moisture detected</span>
          </div>
          <span className="font-mono text-[11px] font-semibold text-amber-900 bg-amber-200/80 px-2 py-0.5 rounded border border-amber-300">
            &Delta; {spreadWarning.spreadDelta}%
          </span>
        </div>
      )}

      {/* Safety Lockout Notice & Reset Button strictly rendered during Orange Lockout */}
      {isFault && (
        <div className="bg-amber-50 border-b border-amber-200 px-5 py-2.5 flex items-center justify-between text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <div>
              <span className="font-bold">
                {zone.currentAvgMoisture === null ? 'Sensor Disconnect Fault:' : 'Zone Watchdog Lockout:'}
              </span>{' '}
              <span className="text-amber-800">
                {zone.watchdogFaultReason || 'Soil moisture delta < 2% in 5 min.'}
              </span>
            </div>
          </div>
          <button
            onClick={onResetFault}
            className="px-3 py-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold rounded-md shadow-xs transition-colors cursor-pointer flex items-center gap-1 shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset & Clear Fault</span>
          </button>
        </div>
      )}

      {/* Moisture Dial & Probe Readings Section */}
      <div className="p-5 border-b border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
        {/* Left: Circular Moisture Dial Gauge */}
        <div className="flex flex-col items-center justify-center">
          <div className="relative w-32 h-32 flex items-center justify-center">
            <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
              <circle
                cx="50"
                cy="50"
                r="40"
                className="stroke-slate-100"
                strokeWidth="8"
                fill="none"
              />
              <circle
                cx="50"
                cy="50"
                r="40"
                className={`transition-all duration-700 ${
                  isOff
                    ? 'stroke-slate-300'
                    : isFault
                    ? 'stroke-amber-500'
                    : 'stroke-emerald-500'
                }`}
                strokeWidth="8"
                strokeLinecap="round"
                fill="none"
                strokeDasharray={`${2 * Math.PI * 40}`}
                strokeDashoffset={`${
                  2 * Math.PI * 40 * (1 - (zone.currentAvgMoisture !== null ? zone.currentAvgMoisture : 0) / 100)
                }`}
              />
            </svg>
            <div className="absolute flex flex-col items-center">
              <span className="text-3xl font-extrabold text-slate-800 font-mono">
                {zone.currentAvgMoisture !== null ? `${zone.currentAvgMoisture}%` : '--%'}
              </span>
              <span className="text-[10px] text-slate-400 font-medium">ave moisture</span>
            </div>
          </div>
          <div className="flex items-center justify-between w-32 text-[10px] text-slate-400 font-mono mt-1 px-1">
            <span>0%</span>
            <span>{zone.currentAvgMoisture !== null ? `${zone.currentAvgMoisture}%` : '--%'}</span>
            <span>100%</span>
          </div>
        </div>

        {/* Right: Individual Probes & Thresholds */}
        <div className="space-y-3">
          <div className="text-xs font-semibold text-slate-700 flex items-center justify-between">
            <span>Soil Moisture Probes</span>
            <span className="text-slate-400 font-normal">Moisture</span>
          </div>

          <div className="space-y-2">
            {zone.probes.map(probe => {
              // Section 3B: Multi-Probe LED Indicators
              const led = getProbeLedStatus(probe, userBlockedPins);
              return (
                <div
                  key={probe.id}
                  className="flex items-center justify-between text-xs bg-slate-50 p-2 rounded-lg border border-slate-100"
                >
                  <div className="flex items-center gap-2">
                    {/* 🟢 Green Dot, 🟡 Yellow Dot, 🔴 Red Dot */}
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                        led.status === 'green'
                          ? 'bg-emerald-500 ring-2 ring-emerald-200'
                          : led.status === 'yellow'
                          ? 'bg-amber-400 ring-2 ring-amber-200'
                          : 'bg-red-500 ring-2 ring-red-200'
                      }`}
                      title={led.tooltip}
                    />
                    <span className="font-medium text-slate-700">
                      {probe.label} (GPIO {probe.pin})
                    </span>
                  </div>
                  <span className="font-mono font-bold text-slate-800">
                    {led.status === 'red' ? 'ERR' : `${probe.currentMoisture}%`}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Moisture Thresholds Readout */}
          <div className="text-[11px] text-slate-500 flex items-center justify-between pt-1">
            <span>
              Start: <strong className="text-slate-700">&le; {zone.startMoistureThreshold}%</strong>
            </span>
            <span>
              Stop: <strong className="text-slate-700">&ge; {zone.stopMoistureThreshold}%</strong>
            </span>
          </div>
        </div>
      </div>

      {/* Zone Operating Mode Segmented Selector */}
      <div className="p-5 border-b border-slate-100 bg-slate-50/50">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-bold text-slate-700">Zone Operating Mode</span>
          <span className="text-[11px] text-slate-400">
            {zone.mode === 'AUTO' && 'Autonomous sensor-driven setpoints'}
            {zone.mode === 'SEMI-AUTO' && `Cyclic: ${zone.runtimeMinutes}m every ${zone.cycleIntervalHours}h`}
            {zone.mode === 'MANUAL' && `Manual on-demand (Max ${zone.maxManualRuntimeMinutes || 15}m ceiling)`}
            {zone.mode === 'OFF' && 'Valve forced closed, sensors ignored'}
          </span>
        </div>

        <div className="grid grid-cols-4 gap-1 bg-slate-200 p-1 rounded-lg">
          {(['AUTO', 'SEMI-AUTO', 'MANUAL', 'OFF'] as ZoneMode[]).map(mode => {
            const isSelected = zone.mode === mode;
            return (
              <button
                key={mode}
                onClick={() => onSetMode(mode)}
                className={`py-1.5 text-xs font-semibold rounded transition-all cursor-pointer ${
                  isSelected
                    ? mode === 'OFF'
                      ? 'bg-red-600 text-white shadow-xs'
                      : 'bg-emerald-700 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                {mode}
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 2.3: Explicit Manual Mode Action Button & Countdown Clock */}
      {zone.mode === 'MANUAL' && (
        <div className="px-5 py-3 bg-emerald-50/40 border-b border-emerald-100 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-emerald-700 shrink-0" />
            <span className="font-semibold text-slate-800">Manual Irrigation Timer:</span>
            {zone.isManualWateringActive ? (
              <span className="font-mono font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded border border-emerald-300">
                Remaining: {Math.floor((zone.manualTimeRemainingSeconds ?? 0) / 60)}:
                {('0' + ((zone.manualTimeRemainingSeconds ?? 0) % 60)).slice(-2)}
              </span>
            ) : (
              <span className="text-slate-500">
                Safety ceiling: {zone.maxManualRuntimeMinutes || 15} min
              </span>
            )}
          </div>

          <div>
            {zone.isManualWateringActive ? (
              <button
                onClick={onStopManual}
                className="flex items-center gap-1.5 px-3 py-1 bg-red-600 hover:bg-red-700 text-white font-bold rounded-md shadow-xs transition-colors cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>[Stop]</span>
              </button>
            ) : (
              <button
                onClick={() => onStartManual(zone.maxManualRuntimeMinutes || 15)}
                disabled={tankLockoutActive}
                className={`flex items-center gap-1.5 px-3 py-1 font-bold rounded-md shadow-xs transition-colors cursor-pointer ${
                  tankLockoutActive
                    ? 'bg-slate-300 text-slate-500 cursor-not-allowed'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>[Start Irrigation]</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Section 3A: Actuator Status Readout Grid */}
      <div className="grid grid-cols-3 divide-x divide-slate-100 border-b border-slate-100 text-center py-3">
        {/* Pump Badge */}
        <div>
          <span className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">Pump</span>
          <span
            className={`inline-block text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
              pumpBadge.color === 'green'
                ? 'bg-emerald-100 text-emerald-800 border border-emerald-300 animate-pulse'
                : pumpBadge.color === 'amber'
                ? 'bg-amber-100 text-amber-900 border border-amber-300 animate-pulse'
                : pumpBadge.color === 'red'
                ? 'bg-red-100 text-red-800 border border-red-300'
                : 'bg-slate-100 text-slate-700 border border-slate-300'
            }`}
          >
            {pumpBadge.text}
          </span>
        </div>

        {/* Valve State with GPIO */}
        <div>
          <span className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">
            Valve (GPIO {zone.valvePin})
          </span>
          <span
            className={`text-xs font-bold font-mono ${
              zone.valveState === 'OPEN' ? 'text-emerald-600' : 'text-slate-600'
            }`}
          >
            VALVE: {zone.valveState} (Pin {zone.valvePin})
          </span>
        </div>

        {/* Live Zone Flow Rate */}
        <div>
          <span className="text-[10px] text-slate-400 uppercase font-semibold block mb-1">Flow</span>
          <span className="text-xs font-bold font-mono text-slate-700">
            {zone.zoneFlowRate.toFixed(1)} L/min
          </span>
        </div>
      </div>

      {/* Sparkline Moisture Saturation Curves (Last 6 Hours) */}
      {(() => {
        const nowMs = Date.now();
        const sixHoursAgoMs = nowMs - 6 * 3600 * 1000;
        const fmtTime = (ms: number) =>
          new Date(ms).toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          });

        let sparkPoints: { ts: number; val: number }[] = [];
        if (simulationMode) {
          const base = zone.currentAvgMoisture ?? 35;
          sparkPoints = [0, 1, 2, 3, 4, 5, 6].map(i => ({
            ts: sixHoursAgoMs + i * 3600 * 1000,
            val: Math.max(0, Math.min(100, base - 3 + Math.sin(i * 0.9) * 4 + i * 0.5)),
          }));
        } else {
          sparkPoints = telemetryHistory
            .filter(r => r.timestamp >= sixHoursAgoMs)
            .sort((a, b) => a.timestamp - b.timestamp)
            .map(r => {
              const zEntry = r.zones.find(z => z.id === zone.id);
              return zEntry && zEntry.avgMoisture !== null
                ? { ts: r.timestamp, val: zEntry.avgMoisture }
                : null;
            })
            .filter((p): p is { ts: number; val: number } => p !== null);
        }

        const hasSpark = sparkPoints.length >= 2;
        const svgPts = hasSpark
          ? sparkPoints.map((p, idx) => {
              const x = Math.round((idx / (sparkPoints.length - 1)) * 300);
              const y = Math.round(56 - (Math.max(0, Math.min(100, p.val)) / 100) * 50);
              return `${x},${y}`;
            })
          : [];
        const linePath = hasSpark ? `M ${svgPts.join(' L ')}` : '';
        const areaPath = hasSpark ? `${linePath} L 300,60 L 0,60 Z` : '';

        const timeLabels = hasSpark
          ? [
              fmtTime(sparkPoints[0].ts),
              fmtTime(sparkPoints[Math.floor(sparkPoints.length / 3)].ts),
              fmtTime(sparkPoints[Math.floor((sparkPoints.length * 2) / 3)].ts),
              fmtTime(sparkPoints[sparkPoints.length - 1].ts),
            ]
          : ['--:--', '--:--', '--:--', '--:--'];

        const realLastRun = !simulationMode
          ? deriveRealSessionsFromHistory(telemetryHistory, [zone], loggingIntervalSec)[0] ?? null
          : null;

        return (
          <>
            <div className="p-4 border-b border-slate-100">
              <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1.5">
                <span className="font-semibold text-slate-700">Moisture (Last 6 Hours)</span>
                <span className="text-[10px] text-slate-400">
                  Target Range: {zone.startMoistureThreshold}% - {zone.stopMoistureThreshold}%
                </span>
              </div>
              <div className="h-16 w-full bg-slate-50 rounded-lg p-1.5 border border-slate-100 flex items-center justify-center">
                {hasSpark ? (
                  <svg className="w-full h-full" viewBox="0 0 300 60" preserveAspectRatio="none">
                    <defs>
                      <linearGradient id={`grad-${zone.id}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#10b981" stopOpacity="0.3" />
                        <stop offset="100%" stopColor="#10b981" stopOpacity="0.0" />
                      </linearGradient>
                    </defs>
                    <path d={areaPath} fill={`url(#grad-${zone.id})`} />
                    <path d={linePath} fill="none" stroke="#10b981" strokeWidth="2" />
                  </svg>
                ) : (
                  <span className="text-[11px] text-slate-400 font-medium">
                    Waiting for readings...
                  </span>
                )}
              </div>
              <div className="flex justify-between text-[10px] text-slate-400 font-mono mt-1">
                {timeLabels.map((lbl, idx) => (
                  <span key={idx}>{lbl}</span>
                ))}
              </div>
            </div>

            {/* Last Irrigation Footer */}
            <div className="px-5 py-3 bg-slate-50/70 text-[11px] text-slate-500 flex items-center justify-between">
              <div>
                <span className="font-semibold text-slate-700">Last Irrigation:</span>{' '}
                {simulationMode
                  ? `${zone.wateringStartedAt || 'Today, 12:43 AM'} • Duration: ${zone.runtimeMinutes} min`
                  : realLastRun
                  ? `${realLastRun.timestamp} • Duration: ${realLastRun.durationMinutes} min`
                  : 'No real runs recorded'}
              </div>
              {zone.rainCutoffOverride && (
                <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 text-[10px] font-medium">
                  Rain Override ON
                </span>
              )}
            </div>
          </>
        );
      })()}
    </div>
  );
};
