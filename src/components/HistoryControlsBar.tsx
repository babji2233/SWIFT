import React, { useState } from 'react';
import {
  Pause,
  Play,
  Trash2,
  Calendar,
  AlertTriangle,
  Database,
  Clock,
  X,
} from 'lucide-react';
import { useSwift } from '../context/SwiftContext';

interface HistoryControlsBarProps {
  showIntervalSelector?: boolean;
  onDataDeleted?: () => void;
}

function toLocalDatetimeInputValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const HistoryControlsBar: React.FC<HistoryControlsBarProps> = ({
  showIntervalSelector = false,
  onDataDeleted,
}) => {
  const {
    simulationMode,
    hardwareSettings,
    updateHardwareSettings,
    mongoStatus,
    refreshHistory,
  } = useSwift();

  const [isRangeModalOpen, setIsRangeModalOpen] = useState(false);
  const [isDeleteAllModalOpen, setIsDeleteAllModalOpen] = useState(false);
  const [rangeStart, setRangeStart] = useState(() =>
    toLocalDatetimeInputValue(Date.now() - 24 * 3600 * 1000)
  );
  const [rangeEnd, setRangeEnd] = useState(() => toLocalDatetimeInputValue(Date.now()));
  const [isDeleting, setIsDeleting] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  // Custom interval input state
  const currentIntervalSec = hardwareSettings.loggingIntervalSec ?? 5;
  const [customUnit, setCustomUnit] = useState<'sec' | 'min'>(
    currentIntervalSec >= 60 && currentIntervalSec % 60 === 0 ? 'min' : 'sec'
  );
  const displayCustomVal =
    customUnit === 'min'
      ? Math.max(1, Math.round((currentIntervalSec / 60) * 100) / 100)
      : currentIntervalSec;

  // Strictly hidden when Demo Mode is ON
  if (simulationMode) {
    return null;
  }

  const handlePresetInterval = (sec: number) => {
    setCustomUnit(sec >= 60 && sec % 60 === 0 ? 'min' : 'sec');
    updateHardwareSettings({ loggingIntervalSec: sec });
  };

  const handleDeleteRange = async () => {
    const fromMs = Date.parse(rangeStart);
    const toMs = Date.parse(rangeEnd);
    if (isNaN(fromMs) || isNaN(toMs) || fromMs > toMs) {
      setFeedbackMsg('Please select a valid Start and End date/time range.');
      return;
    }

    setIsDeleting(true);
    try {
      const res = await fetch(
        `/api/history?from=${encodeURIComponent(fromMs)}&to=${encodeURIComponent(toMs)}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (res.ok) {
        setFeedbackMsg(`Deleted ${data.deletedCount ?? 0} real telemetry record(s).`);
        setIsRangeModalOpen(false);
        await refreshHistory();
        onDataDeleted?.();
      } else {
        setFeedbackMsg(data.error || 'Failed to delete range.');
      }
    } catch {
      setFeedbackMsg('Network error deleting history range.');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDeleteAll = async () => {
    setIsDeleting(true);
    try {
      const res = await fetch('/api/history/all', { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) {
        setFeedbackMsg(`Permanently cleared ${data.deletedCount ?? 0} real telemetry record(s).`);
        setIsDeleteAllModalOpen(false);
        await refreshHistory();
        onDataDeleted?.();
      } else {
        setFeedbackMsg(data.error || 'Failed to clear real history.');
      }
    } catch {
      setFeedbackMsg('Network error clearing history.');
    } finally {
      setIsDeleting(false);
    }
  };

  const presets = [
    { label: '5 sec', sec: 5 },
    { label: '10 sec', sec: 10 },
    { label: '30 sec', sec: 30 },
    { label: '1 min', sec: 60 },
    { label: '5 min', sec: 300 },
  ];

  return (
    <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 font-bold text-slate-800">
            <Database className="w-4 h-4 text-emerald-600" />
            <span>MongoDB Real Hardware Logging</span>
          </span>

          <span
            className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
              hardwareSettings.loggingPaused
                ? 'bg-amber-100 text-amber-900 border-amber-300'
                : 'bg-emerald-100 text-emerald-800 border-emerald-300'
            }`}
          >
            {hardwareSettings.loggingPaused ? 'Logging Paused' : 'Logging Active'}
          </span>

          <span
            className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
              mongoStatus.dbStatus === 'atlas' || mongoStatus.connected
                ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                : 'bg-amber-100 text-amber-900 border-amber-300'
            }`}
          >
            {mongoStatus.dbStatus === 'atlas' || mongoStatus.connected
              ? 'MongoDB Atlas Connected'
              : 'Local Fallback'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Pause / Resume Logging */}
          <button
            type="button"
            onClick={() =>
              updateHardwareSettings({ loggingPaused: !(hardwareSettings.loggingPaused ?? false) })
            }
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold transition-colors cursor-pointer ${
              hardwareSettings.loggingPaused
                ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                : 'bg-amber-500 hover:bg-amber-600 text-slate-950'
            }`}
          >
            {hardwareSettings.loggingPaused ? (
              <>
                <Play className="w-3.5 h-3.5" />
                <span>Resume Logging</span>
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5" />
                <span>Pause Logging</span>
              </>
            )}
          </button>

          {/* Delete by Date/Time Range */}
          <button
            type="button"
            onClick={() => setIsRangeModalOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-semibold cursor-pointer"
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Delete by Date/Time Range</span>
          </button>

          {/* Delete All Real Data */}
          <button
            type="button"
            onClick={() => setIsDeleteAllModalOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer shadow-xs"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete All Real Data</span>
          </button>
        </div>
      </div>

      {/* Log Interval Selector (shown on History & Field Data) */}
      {showIntervalSelector && (
        <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1 font-semibold text-slate-700">
              <Clock className="w-3.5 h-3.5 text-emerald-600" />
              <span>Log Interval:</span>
            </span>

            <div className="flex flex-wrap items-center gap-1">
              {presets.map(p => (
                <button
                  key={p.sec}
                  type="button"
                  onClick={() => handlePresetInterval(p.sec)}
                  className={`px-2.5 py-1 rounded-md font-mono font-semibold transition-colors cursor-pointer ${
                    currentIntervalSec === p.sec
                      ? 'bg-emerald-700 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 ml-1 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1">
              <span className="text-[11px] text-slate-500">Custom:</span>
              <input
                type="number"
                min="1"
                value={displayCustomVal}
                onChange={e => {
                  const num = Math.max(1, Number(e.target.value) || 1);
                  const sec = customUnit === 'min' ? Math.round(num * 60) : Math.round(num);
                  updateHardwareSettings({ loggingIntervalSec: Math.max(1, sec) });
                }}
                className="w-16 bg-white border border-slate-300 rounded px-1.5 py-0.5 font-mono text-xs"
              />
              <select
                value={customUnit}
                onChange={e => {
                  const nextUnit = e.target.value as 'sec' | 'min';
                  setCustomUnit(nextUnit);
                }}
                className="bg-white border border-slate-300 rounded px-1.5 py-0.5 text-xs font-semibold cursor-pointer"
              >
                <option value="sec">sec</option>
                <option value="min">min</option>
              </select>
            </div>
          </div>

          <span className="text-[11px] text-slate-400 font-mono">
            Saving every {currentIntervalSec}s when Demo Mode is OFF
          </span>
        </div>
      )}

      {feedbackMsg && (
        <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 flex items-center justify-between text-[11px]">
          <span>{feedbackMsg}</span>
          <button onClick={() => setFeedbackMsg(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Modal: Delete by Date/Time Range */}
      {isRangeModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full overflow-hidden border border-red-200">
            <div className="bg-red-600 px-5 py-3.5 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5" />
                <h3 className="font-bold text-sm">Delete Real History by Date/Time Range</h3>
              </div>
              <button onClick={() => setIsRangeModalOpen(false)} className="text-white/80 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-900 text-xs leading-relaxed">
                <strong>Warning (Irreversible):</strong> Matching telemetry records in MongoDB <code className="font-mono">history</code> will be permanently deleted and cannot be recovered.
              </div>
              <div className="space-y-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Start Date &amp; Time *</label>
                  <input
                    type="datetime-local"
                    value={rangeStart}
                    onChange={e => setRangeStart(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">End Date &amp; Time *</label>
                  <input
                    type="datetime-local"
                    value={rangeEnd}
                    onChange={e => setRangeEnd(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-2 font-mono text-xs"
                  />
                </div>
              </div>
            </div>
            <div className="bg-slate-50 px-5 py-3 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsRangeModalOpen(false)}
                className="px-4 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleDeleteRange}
                className="px-4 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-bold cursor-pointer"
              >
                {isDeleting ? 'Deleting...' : 'Permanently Delete Range'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Delete All Real Data */}
      {isDeleteAllModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full overflow-hidden border border-red-300">
            <div className="bg-red-700 px-5 py-3.5 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Trash2 className="w-5 h-5" />
                <h3 className="font-bold text-sm">Delete All Real MongoDB History</h3>
              </div>
              <button onClick={() => setIsDeleteAllModalOpen(false)} className="text-white/80 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs text-slate-700">
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-900 leading-relaxed">
                <strong>Irreversible Action:</strong> This will permanently erase <strong>ALL</strong> logged hardware telemetry documents from the MongoDB <code className="font-mono">history</code> collection. Your settings, zone calibrations, and alert logs will remain untouched.
              </div>
              <p>Are you sure you want to permanently clear all real telemetry history?</p>
            </div>
            <div className="bg-slate-50 px-5 py-3 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsDeleteAllModalOpen(false)}
                className="px-4 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleDeleteAll}
                className="px-4 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-bold cursor-pointer"
              >
                {isDeleting ? 'Clearing...' : 'Confirm Delete All Real Data'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
