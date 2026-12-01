import React, { useState, useEffect } from 'react';

export type TimeUnit = 'sec' | 'min' | 'hr';

export interface TimerUnitInputProps {
  label?: string;
  helperText?: string;
  totalSeconds: number;
  onChangeSeconds: (seconds: number) => void;
  defaultUnit?: TimeUnit;
  minSeconds?: number;
  maxSeconds?: number;
  allowZero?: boolean;
  error?: string;
  className?: string;
  disabled?: boolean;
}

export function formatSecondsToUnit(totalSeconds: number, unit: TimeUnit): number {
  if (unit === 'hr') {
    const hrs = totalSeconds / 3600;
    return Number(hrs.toFixed(2));
  }
  if (unit === 'min') {
    const mins = totalSeconds / 60;
    return Number(mins.toFixed(2));
  }
  return Math.round(totalSeconds);
}

export function unitToMultiplier(unit: TimeUnit): number {
  switch (unit) {
    case 'hr':
      return 3600;
    case 'min':
      return 60;
    case 'sec':
    default:
      return 1;
  }
}

export const TimerUnitInput: React.FC<TimerUnitInputProps> = ({
  label,
  helperText,
  totalSeconds,
  onChangeSeconds,
  defaultUnit,
  minSeconds = 1,
  maxSeconds,
  allowZero = false,
  error,
  className = '',
  disabled = false,
}) => {
  // Determine initial unit
  const determineBestUnit = (sec: number): TimeUnit => {
    if (defaultUnit) return defaultUnit;
    if (sec >= 3600 && sec % 3600 === 0) return 'hr';
    if (sec >= 60 && sec % 60 === 0) return 'min';
    return 'sec';
  };

  const [unit, setUnit] = useState<TimeUnit>(() => determineBestUnit(totalSeconds));
  const [displayValue, setDisplayValue] = useState<string>(() =>
    String(formatSecondsToUnit(totalSeconds, determineBestUnit(totalSeconds)))
  );

  // Sync display value when totalSeconds or unit changes from outside
  useEffect(() => {
    const formatted = formatSecondsToUnit(totalSeconds, unit);
    setDisplayValue(String(formatted));
  }, [totalSeconds, unit]);

  const handleValueChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawVal = e.target.value;
    setDisplayValue(rawVal);

    const num = parseFloat(rawVal);
    if (isNaN(num)) return;

    // Block negative values strictly
    const nonNegative = Math.max(0, num);
    const calculatedSec = Math.round(nonNegative * unitToMultiplier(unit));

    if (!allowZero && calculatedSec === 0) {
      onChangeSeconds(0);
      return;
    }

    let clampedSec = calculatedSec;
    if (maxSeconds !== undefined) {
      clampedSec = Math.min(maxSeconds, clampedSec);
    }
    onChangeSeconds(clampedSec);
  };

  const handleUnitChange = (newUnit: TimeUnit) => {
    setUnit(newUnit);
    // Keep totalSeconds constant, reformat displayValue for the new unit
    const formatted = formatSecondsToUnit(totalSeconds, newUnit);
    setDisplayValue(String(formatted));
  };

  const isZeroError = !allowZero && totalSeconds <= 0;
  const isMinError = minSeconds !== undefined && totalSeconds < minSeconds && (!allowZero || totalSeconds !== 0);
  const isMaxError = maxSeconds !== undefined && totalSeconds > maxSeconds;
  const effectiveError =
    error ||
    (isZeroError
      ? 'Duration cannot be zero. Enter a positive duration.'
      : isMinError
      ? `Minimum duration is ${minSeconds}s.`
      : isMaxError
      ? `Maximum duration is ${maxSeconds}s.`
      : undefined);

  return (
    <div className={`space-y-1 ${className}`}>
      {label && <label className="text-slate-700 font-semibold block text-xs">{label}</label>}
      <div className="flex items-center gap-1.5">
        <input
          type="number"
          min={allowZero ? '0' : '0.1'}
          step="any"
          value={displayValue}
          disabled={disabled}
          onChange={handleValueChange}
          className={`flex-1 bg-slate-50 border rounded px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-800 focus:bg-white focus:outline-none transition-colors ${
            effectiveError
              ? 'border-red-500 ring-1 ring-red-500 bg-red-50/30'
              : 'border-slate-300 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600'
          }`}
        />
        <select
          value={unit}
          disabled={disabled}
          onChange={e => handleUnitChange(e.target.value as TimeUnit)}
          className="bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded px-2.5 py-1.5 text-xs font-bold text-slate-700 cursor-pointer focus:outline-none transition-colors"
        >
          <option value="sec">sec</option>
          <option value="min">min</option>
          <option value="hr">hr</option>
        </select>
      </div>

      {effectiveError ? (
        <span className="text-[11px] text-red-600 font-semibold block">{effectiveError}</span>
      ) : helperText ? (
        <span className="text-[10.5px] text-slate-400 block">{helperText}</span>
      ) : null}
    </div>
  );
};
