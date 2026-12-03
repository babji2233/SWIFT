import React from 'react';
import {
  CloudRain,
  Droplets,
  Zap,
  AlertTriangle,
  RotateCcw,
  ShieldAlert,
  Activity,
  Sliders,
  Clock,
} from 'lucide-react';
import { useSwift } from '../context/SwiftContext';

export const SimulationBar: React.FC = () => {
  const {
    telemetry,
    toggleRainSimulation,
    setTankLevelPct,
    togglePumpSimulation,
    toggleRefillMotor,
    triggerWatchdogSim,
    fastForwardTimer,
    activeZones,
    simulationMode,
    toggleSimulationMode,
    demoHardwareRelaysLive,
    toggleDemoHardwareRelays,
    serverInfo,
    simulatedFlowRateLpm,
    setSimulatedFlowRate,
    setProbeMoisture,
    disconnectProbeSim,
    injectDeadLineSim,
    triggerLowFlowSim,
    resetSimulations,
  } = useSwift();

  const zone1 = activeZones.find(z => z.id === 'zone-1') || activeZones[0];
  const flowRateVal = simulatedFlowRateLpm ?? telemetry.systemFlowRateLpm;

  return (
    <div className="bg-slate-900 text-slate-100 border-b border-slate-800 px-6 py-3 transition-all space-y-2.5">
      {/* Top Bar: Bench Title & Hardware Mode Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2">
          <span
            className={`px-2.5 py-1 rounded font-mono font-bold border flex items-center gap-1.5 ${
              simulationMode
                ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            {simulationMode ? 'DEMO TEST BENCH (SIMULATION ACTIVE)' : 'REAL ESP32 HARDWARE MODE'}
          </span>
          <span className="text-slate-400 text-[11px] hidden lg:inline">
            {simulationMode
              ? 'Interactive virtual simulation for safety interlocks, sensor ADC ranges, and hydraulic laws.'
              : `Awaiting real telemetry packets from ESP32 at: ${serverInfo.syncUrl}`}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {simulationMode && (
            <button
              onClick={toggleDemoHardwareRelays}
              className={`px-3 py-1 rounded font-mono font-bold border transition-all cursor-pointer ${
                demoHardwareRelaysLive
                  ? 'bg-emerald-500 text-slate-950 border-emerald-400 animate-pulse'
                  : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
              }`}
              title="When LIVE, /api/esp32/sync sends active Demo commands to physical ESP32 relays without logging to MongoDB history"
            >
              Hardware Relays: {demoHardwareRelaysLive ? 'LIVE' : 'OFF'}
            </button>
          )}

          <button
            onClick={toggleSimulationMode}
            className={`px-3 py-1 rounded font-bold transition-all cursor-pointer ${
              simulationMode
                ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            {simulationMode ? 'Switch to Real Hardware' : 'Enable Demo Mode'}
          </button>

          <button
            onClick={resetSimulations}
            className="flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700 cursor-pointer font-semibold"
            title="Reset telemetry and all test bench variables to baseline"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Baseline</span>
          </button>
        </div>
      </div>

      {/* Row 2: Interactive Real-Time Sliders */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs bg-slate-950/70 p-2.5 rounded-lg border border-slate-800">
        {/* Slider 1: Tank Level (0-100%) & Synced Distance Readout */}
        <div className="flex items-center justify-between gap-2 bg-slate-900 px-3 py-1.5 rounded border border-slate-800">
          <div className="flex items-center gap-1.5 text-slate-300">
            <Droplets className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span className="font-medium whitespace-nowrap">Tank Level:</span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min="0"
              max="100"
              value={Math.round(telemetry.tankCurrentPct)}
              onChange={e => setTankLevelPct(Number(e.target.value))}
              className="w-16 accent-emerald-500 cursor-pointer"
            />
            <div className="flex flex-col items-end font-mono leading-none">
              <span
                className={`text-[11px] font-bold ${
                  telemetry.tankSensorFault
                    ? 'text-red-400 font-extrabold'
                    : telemetry.tankCurrentPct <= 0
                    ? 'text-red-400 animate-pulse'
                    : telemetry.tankCurrentPct <= 15
                    ? 'text-amber-400'
                    : 'text-emerald-400'
                }`}
              >
                {telemetry.tankSensorFault
                  ? 'ERR (FAULT)'
                  : `${Math.round(telemetry.tankCurrentPct)}%${telemetry.tankCurrentPct <= 0 ? ' (DRY)' : ''}`}
              </span>
              <span className="text-[9.5px] text-cyan-400/80 font-medium">
                {telemetry.tankSensorFault
                  ? 'Sensor Fault'
                  : telemetry.tankDistanceCm !== undefined
                  ? `${telemetry.tankDistanceCm} cm`
                  : ''}
              </span>
            </div>
          </div>
        </div>

        {/* Dynamic Per-Zone & Per-Sensor Sliders (All configured zones & probes) */}
        {activeZones.map((zone, zIdx) =>
          zone.probes.map((probe, pIdx) => {
            const val = probe.currentMoisture ?? 55;
            const zoneShort = zone.name.split('—')[0].trim() || `Zone ${zIdx + 1}`;
            return (
              <div
                key={`${zone.id}-${probe.id}`}
                className="flex items-center justify-between gap-2 bg-slate-900 px-3 py-1.5 rounded border border-slate-800"
              >
                <div className="flex items-center gap-1.5 text-slate-300">
                  <Activity
                    className={`w-3.5 h-3.5 shrink-0 ${
                      pIdx % 2 === 0 ? 'text-emerald-400' : 'text-teal-400'
                    }`}
                  />
                  <span className="font-medium whitespace-nowrap">
                    {zoneShort} - S{pIdx + 1}:
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={val}
                    onChange={e => setProbeMoisture(zone.id, probe.id, Number(e.target.value))}
                    className={`w-20 cursor-pointer ${
                      pIdx % 2 === 0 ? 'accent-emerald-500' : 'accent-teal-500'
                    }`}
                  />
                  <span
                    className={`font-mono text-[11px] font-bold w-8 text-right ${
                      pIdx % 2 === 0 ? 'text-emerald-400' : 'text-teal-400'
                    }`}
                  >
                    {val}%
                  </span>
                </div>
              </div>
            );
          })
        )}

        {/* Slider 4: Simulated Flow Rate (0-20 L/min) */}
        <div className="flex items-center justify-between gap-2 bg-slate-900 px-3 py-1.5 rounded border border-slate-800">
          <div className="flex items-center gap-1.5 text-slate-300">
            <Sliders className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span className="font-medium whitespace-nowrap">System Flow:</span>
            {simulatedFlowRateLpm !== undefined && (
              <button
                onClick={() => setSimulatedFlowRate(undefined)}
                className="text-[10px] text-amber-400 hover:text-amber-300 underline font-mono cursor-pointer ml-1"
                title="Reset flow to physical auto calculation"
              >
                (Auto)
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min="0"
              max="20"
              step="0.5"
              value={flowRateVal}
              onChange={e => setSimulatedFlowRate(Number(e.target.value))}
              className="w-20 accent-cyan-500 cursor-pointer"
            />
            <span
              className={`font-mono text-[11px] font-bold w-12 text-right ${
                flowRateVal < 0.5 && telemetry.isMainPumpActive ? 'text-red-400 animate-pulse' : 'text-cyan-400'
              }`}
            >
              {flowRateVal.toFixed(1)} L/m
            </span>
          </div>
        </div>
      </div>

      {/* Row 3: Fault Injection Action Buttons */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
          <AlertTriangle className="w-3 h-3 text-amber-500" />
          Fault Injections:
        </span>

        {/* Button: Disconnect Probe S1 */}
        {zone1 && zone1.probes[0] && (
          <button
            onClick={() => disconnectProbeSim(zone1.id, zone1.probes[0].id)}
            className="px-2.5 py-1 rounded bg-red-950/70 hover:bg-red-900 text-red-200 border border-red-800 font-semibold cursor-pointer transition-colors"
            title="Simulates 0V / ADC open circuit, flags S1 LED to RED and zone to ORANGE"
          >
            [Disconnect Probe S1]
          </button>
        )}

        {/* Button: Inject Dead-Line (0%) */}
        {zone1 && (
          <button
            onClick={() => injectDeadLineSim(zone1.id)}
            className="px-2.5 py-1 rounded bg-amber-950/70 hover:bg-amber-900 text-amber-200 border border-amber-800 font-semibold cursor-pointer transition-colors"
            title="Simulates 0% moisture gain during active irrigation, triggering Safety 5 Watchdog"
          >
            [Inject Dead-Line (0%)]
          </button>
        )}

        {/* Button: Unplug Pipe / Low Flow */}
        <button
          onClick={triggerLowFlowSim}
          className="px-2.5 py-1 rounded bg-orange-950/70 hover:bg-orange-900 text-orange-200 border border-orange-800 font-semibold cursor-pointer transition-colors"
          title="Drops simulated flow to 0.2 L/min to test Safety 4 Low Flow Cutoff"
        >
          [Unplug Pipe / Low Flow]
        </button>

        {/* Button: Trigger Watchdog Fault */}
        {zone1 && (
          <button
            onClick={() => triggerWatchdogSim(zone1.id)}
            className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 font-medium cursor-pointer transition-colors"
          >
            [Watchdog Lockout]
          </button>
        )}

        {/* Divider */}
        <div className="h-4 w-px bg-slate-700 mx-1 hidden sm:block" />

        {/* Rain Sensor Toggle */}
        <button
          onClick={toggleRainSimulation}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded font-medium transition-colors cursor-pointer ${
            telemetry.rainDetected
              ? 'bg-blue-600 text-white shadow-xs'
              : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
          }`}
        >
          <CloudRain className="w-3.5 h-3.5" />
          <span>Rain: {telemetry.rainDetected ? 'RAIN DETECTED' : 'Clear'}</span>
        </button>

        {/* Pump Relay Simulation Toggle */}
        <button
          onClick={togglePumpSimulation}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded font-medium transition-colors cursor-pointer ${
            telemetry.mainPumpState === 'ON'
              ? 'bg-emerald-600 text-white'
              : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
          }`}
        >
          <Zap className="w-3.5 h-3.5" />
          <span>Pump: {telemetry.mainPumpState}</span>
        </button>

        {/* Divider */}
        <div className="h-4 w-px bg-slate-700 mx-1 hidden sm:block" />

        {/* Tank & Refill Test Quick Buttons */}
        <button
          onClick={() => setTankLevelPct(0)}
          className="px-2 py-1 rounded bg-slate-800 hover:bg-red-950 text-red-300 border border-slate-700 hover:border-red-800 font-mono text-[11px] cursor-pointer transition-colors"
          title="Sets tank to 0% to test low-level latching and delay countdown"
        >
          [Hit 0% (Test Low Timer)]
        </button>

        <button
          onClick={() => setTankLevelPct(2)}
          className="px-2 py-1 rounded bg-slate-800 hover:bg-amber-950 text-amber-300 border border-slate-700 hover:border-amber-800 font-mono text-[11px] cursor-pointer transition-colors"
          title="Simulates 2% surface ripple to ensure low-level delay timer is not interrupted"
        >
          [Simulate Ripple (0–3%)]
        </button>

        <button
          onClick={() => setTankLevelPct(100)}
          className="px-2 py-1 rounded bg-slate-800 hover:bg-emerald-950 text-emerald-300 border border-slate-700 hover:border-emerald-800 font-mono text-[11px] cursor-pointer transition-colors"
          title="Sets tank to 100% to test full-level latching and delay countdown"
        >
          [Hit 100% (Test Full Timer)]
        </button>

        {/* Active Delay Badges */}
        {telemetry.lowLevelTimerRemainingSeconds ? (
          <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 font-mono text-[11px] font-bold animate-pulse">
            Low Timer: {telemetry.lowLevelTimerRemainingSeconds}s
          </span>
        ) : null}

        {telemetry.fullLevelTimerRemainingSeconds ? (
          <span className="px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-mono text-[11px] font-bold animate-pulse">
            Full Timer: {telemetry.fullLevelTimerRemainingSeconds}s
          </span>
        ) : null}

        {/* Refill Motor Simulation Toggle */}
        <button
          onClick={toggleRefillMotor}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded font-medium transition-colors cursor-pointer ${
            telemetry.refillMotorState === 'REFILLING'
              ? 'bg-cyan-600 text-white animate-pulse'
              : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
          }`}
        >
          <Droplets className="w-3.5 h-3.5" />
          <span>Refill: {telemetry.refillMotorState}</span>
        </button>

        {/* Expire Timer */}
        <button
          onClick={() => fastForwardTimer(900)}
          className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-mono cursor-pointer"
          title="Fast forward manual countdown timer by 15 minutes to test expiration"
        >
          <Clock className="w-3 h-3" />
          <span>Expire Timer</span>
        </button>
      </div>
    </div>
  );
};
