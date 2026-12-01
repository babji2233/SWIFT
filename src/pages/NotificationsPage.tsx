import React from 'react';
import {
  Bell,
  AlertTriangle,
  XCircle,
  CheckCircle2,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { useSwift } from '../context/SwiftContext';

export const NotificationsPage: React.FC = () => {
  const { activeAlerts, alerts, resolveAlert, clearAllAlerts, resetZoneFault, resetSafetyFault, setActivePage } =
    useSwift();

  return (
    <div className="p-6 space-y-6 max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-800 tracking-tight flex items-center gap-2">
            <Bell className="w-5 h-5 text-emerald-600" />
            Active Alerts & Fault Notifications
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Real-time multi-tier safety trip events, hardware interlocks, and hydraulic warnings
          </p>
        </div>

        {activeAlerts.length > 0 && (
          <button
            onClick={clearAllAlerts}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold shadow-xs cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>Acknowledge All</span>
          </button>
        )}
      </div>

      {/* Active Alerts List */}
      <div className="space-y-3">
        {activeAlerts.map(alert => (
          <div
            key={alert.id}
            className={`p-4 rounded-xl border shadow-xs transition-all flex items-start justify-between gap-4 ${
              alert.severity === 'critical'
                ? 'bg-red-50/80 border-red-300 text-red-950'
                : alert.severity === 'warning'
                ? 'bg-amber-50/80 border-amber-300 text-amber-950'
                : 'bg-blue-50/80 border-blue-200 text-blue-950'
            }`}
          >
            <div className="flex items-start gap-3">
              <div className="mt-0.5 shrink-0">
                {alert.severity === 'critical' ? (
                  <XCircle className="w-5 h-5 text-red-600" />
                ) : alert.severity === 'warning' ? (
                  <AlertTriangle className="w-5 h-5 text-amber-600" />
                ) : (
                  <Bell className="w-5 h-5 text-blue-600" />
                )}
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-sm">{alert.title}</h3>
                  <span className="text-[10.5px] font-mono px-2 py-0.5 rounded bg-white/70 border border-current/20">
                    {alert.timestamp}
                  </span>
                  {alert.zoneName && (
                    <span className="text-[10.5px] font-medium px-2 py-0.5 rounded bg-white/70">
                      Zone: {alert.zoneName}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-700 leading-relaxed max-w-2xl">
                  {alert.description}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Reset Safety Fault button on Low Flow Safety Cutoff (Safety 4) and EVERY active red safety alert */}
              {alert.severity === 'critical' && (
                <button
                  onClick={() => {
                    const faultType =
                      alert.id === 'alt-low-flow-cutoff' || alert.title.includes('Low Flow')
                        ? 'low_flow'
                        : alert.id === 'alt-refill-watchdog-fault' || alert.title.includes('Refill')
                        ? 'refill_watchdog'
                        : undefined;
                    resetSafetyFault({
                      alertId: alert.id,
                      faultType,
                      zoneId: alert.zoneId,
                    });
                  }}
                  className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1 shadow-xs"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>[Reset Safety Fault]</span>
                </button>
              )}

              {/* If watchdog lockout alert, offer direct Reset */}
              {alert.zoneId && alert.title.includes('Watchdog') && (
                <button
                  onClick={() => {
                    resetZoneFault(alert.zoneId!);
                  }}
                  className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-slate-950 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1 shadow-xs"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Zone Fault</span>
                </button>
              )}

              <button
                onClick={() => resolveAlert(alert.id)}
                className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold cursor-pointer shadow-xs"
              >
                Dismiss
              </button>
            </div>
          </div>
        ))}

        {activeAlerts.length === 0 && (
          <div className="bg-white rounded-xl p-12 text-center border border-slate-200 shadow-xs space-y-2">
            <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 mx-auto flex items-center justify-center">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <h3 className="font-bold text-slate-800 text-sm">All Systems Operational</h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              No active safety trip events or hardware faults. Real-time telemetry is operating normally within acceptable bounds.
            </p>
          </div>
        )}
      </div>

      {/* Navigation link to full history */}
      <div className="pt-2 flex justify-end">
        <button
          onClick={() => setActivePage('alert-history')}
          className="text-xs font-semibold text-emerald-600 hover:text-emerald-700 cursor-pointer"
        >
          View historical log archives &rarr;
        </button>
      </div>
    </div>
  );
};
