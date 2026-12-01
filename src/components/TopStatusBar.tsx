import React from 'react';
import {
  Wifi,
  RefreshCw,
  Cpu,
  Layers,
  SlidersHorizontal,
} from 'lucide-react';
import { useSwift } from '../context/SwiftContext';

interface TopStatusBarProps {
  onToggleSimulator?: () => void;
  isSimulatorOpen?: boolean;
}

export const TopStatusBar: React.FC<TopStatusBarProps> = ({
  onToggleSimulator,
  isSimulatorOpen,
}) => {
  const {
    activePage,
    telemetry,
    activeZones,
    syncNow,
    setPollingFrequency,
    simulationMode,
    toggleSimulationMode,
  } = useSwift();

  const pageTitles: Record<string, { title: string; subtitle: string }> = {
    dashboard: {
      title: 'Dashboard — Zone View',
      subtitle: 'Real-time monitoring and control • ESP32 30-Pin Microcontroller System',
    },
    history: {
      title: 'History & Field Data',
      subtitle: 'Audited session logs, moisture time-series, and entity historical preservation',
    },
    analytics: {
      title: 'Water Analytics & Audit',
      subtitle: '3-Way reconciliation breakdown, variance verification, and zone auditing',
    },
    notifications: {
      title: 'Notifications & Faults',
      subtitle: 'Active real-time safety interlocks, watchdog trips, and hydraulic cutoffs',
    },
    settings: {
      title: 'Hardware & Zone Settings',
      subtitle: 'Dynamic pin allocation, safe pin pool, sensor calibration, pump, and tank controls',
    },
    'alert-history': {
      title: 'Alert History',
      subtitle: 'Chronological safety trip events and audit archive across active and deleted zones',
    },
    'ai-assistant': {
      title: 'AI Agronomic Assistant',
      subtitle: '3-Tier cascade failover reasoning with real-time farm telemetry integration',
    },
    account: {
      title: 'User Account & ESP32 Auth',
      subtitle: 'Operator credentials, device provisioning tokens, and firmware C++ configuration',
    },
  };

  const currentMeta = pageTitles[activePage] || pageTitles.dashboard;

  return (
    <header className="bg-white border-b border-slate-200 px-6 py-4 flex flex-wrap items-center justify-between gap-4 sticky top-0 z-20 shadow-xs">
      <div>
        <div className="flex items-center gap-2.5">
          <h1 className="text-xl font-bold text-slate-800 tracking-tight">
            {currentMeta.title}
          </h1>
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
            LIVE
          </span>
        </div>
        <p className="text-xs text-slate-500 mt-0.5">
          {currentMeta.subtitle}
        </p>
      </div>

      {/* Top Status Ribbon Badges */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {/* ESP32 Status: Green (Real Online), Amber (Demo Mode), Red (Disconnected) */}
        {telemetry.isEsp32Connected ? (
          simulationMode ? (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-amber-50 text-amber-900 font-medium border border-amber-300">
              <Cpu className="w-3.5 h-3.5 text-amber-600" />
              <span>Demo / Test Bench Active</span>
            </div>
          ) : (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-emerald-50 text-emerald-800 font-medium border border-emerald-200">
              <Cpu className="w-3.5 h-3.5 text-emerald-600" />
              <span>ESP32 Hardware Connected</span>
            </div>
          )
        ) : (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-red-50 text-red-700 font-medium border border-red-200">
            <Cpu className="w-3.5 h-3.5 text-red-500" />
            <span>ESP32 Disconnected (No Signal)</span>
          </div>
        )}

        {/* Wi-Fi Status */}
        <div
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md font-medium border ${
            telemetry.isWifiConnected
              ? 'bg-blue-50 text-blue-800 border-blue-200'
              : 'bg-slate-100 text-slate-500 border-slate-200'
          }`}
        >
          <Wifi className="w-3.5 h-3.5" />
          <span>{telemetry.isWifiConnected ? 'Wi-Fi Online' : 'Wi-Fi Standby'}</span>
        </div>

        {/* Sync Status Badge with interval dropdown & manual refresh */}
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-50 text-slate-700 font-mono border border-slate-200">
          <button
            onClick={syncNow}
            title="Click to force immediate ESP32 telemetry sync"
            className="hover:text-emerald-600 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 text-slate-500 hover:rotate-180 transition-transform duration-300" />
          </button>
          <span>
            {telemetry.lastSyncTimestamp.startsWith('Sync:')
              ? telemetry.lastSyncTimestamp
              : `Sync: ${telemetry.lastSyncTimestamp}`}
          </span>
          <select
            value={telemetry.pollingFrequencySec}
            onChange={e => setPollingFrequency(Number(e.target.value))}
            className="bg-transparent text-slate-500 text-[11px] border-l border-slate-300 pl-1 cursor-pointer focus:outline-hidden"
          >
            <option value={2}>2s</option>
            <option value={5}>5s</option>
          </select>
        </div>

        {/* Total Active Zones */}
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-100 text-slate-800 font-medium border border-slate-200">
          <Layers className="w-3.5 h-3.5 text-slate-600" />
          <span>Total {activeZones.length} Zones</span>
        </div>

        {/* Demo Mode Toggle Button */}
        <button
          onClick={toggleSimulationMode}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold border transition-colors cursor-pointer ${
            simulationMode
              ? 'bg-amber-500 text-slate-950 border-amber-600 shadow-xs'
              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
          }`}
          title="Toggle between Live Physical Hardware and Virtual Test Bench Mode"
        >
          <span>{simulationMode ? 'Demo Mode: ON' : 'Enable Demo Mode'}</span>
        </button>

        {/* Quick Hardware Simulator Toggle */}
        <button
          onClick={onToggleSimulator}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium text-xs border transition-colors cursor-pointer ${
            isSimulatorOpen
              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50 hover:border-slate-400'
          }`}
          title="Toggle Hardware Interlocks & Telemetry Simulator"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>{isSimulatorOpen ? 'Hide Test Bench' : 'Hardware Test Bench'}</span>
        </button>
      </div>
    </header>
  );
};
