import React, { useState, useEffect } from 'react';
import {
  Layers,
  Cpu,
  Sliders,
  Droplets,
  Wifi,
  Trash2,
  Edit,
  Plus,
  Minus,
  Lock,
  Unlock,
  AlertTriangle,
  CheckCircle2,
  X,
  Gauge,
  HelpCircle,
  ShieldAlert,
  Radio,
  Timer,
} from 'lucide-react';
import { useSwift } from '../context/SwiftContext';
import { HardwareSettings, SoilProbeConfig, ZoneConfig, ZoneMode } from '../types/swift';
import { validateCyclicDurationSeconds, validateTankDistanceSettings } from '../utils/safetyRules';
import { formatTankVolume, formatTankCapacity } from '../utils/waterCalculations';
import { TimerUnitInput } from '../components/TimerUnitInput';
import {
  validateNonNegative,
  validatePositiveNonZero,
  validatePercentage,
  clampPercentage,
  validateAutoMoistureThresholds,
  validateSoilAdcCalibration,
  validateTankParameters,
  validatePumpFlowParameters,
} from '../utils/validationRules';
import {
  getAvailableSafePins,
  getSelectablePinsForActuator,
  getSelectablePinsForSoilSensor,
  getSelectablePinsForRelay,
  getSelectablePinsForUltrasonicTrig,
  getSelectablePinsForUltrasonicEcho,
  getSelectablePinsForFlowMeter,
  getSelectablePinsForRainSensor,
  checkDuplicatePins,
  formatPinLabel,
  ESP32_20PIN_SAFE_POOL,
  ADC1_SAFE_PINS,
  INPUT_ONLY_PINS,
  BIDIRECTIONAL_SAFE_PINS,
  SYSTEM_HARD_BLOCKED_PINS,
} from '../utils/hardwarePins';

type SettingsTab =
  | 'zones'
  | 'gpio'
  | 'calibration'
  | 'pump_flow'
  | 'tank'
  | 'device';

export const SettingsPage: React.FC = () => {
  const {
    zones,
    activeZones,
    hardwareSettings,
    telemetry,
    mongoStatus,
    saveZone,
    deleteZone,
    blockPin,
    unblockPin,
    updateHardwareSettings,
    setTankLevelPct,
    rawTankDistanceCm,
    tankSensorFault,
    resetSafetyFault,
  } = useSwift();

  const [activeTab, setActiveTab] = useState<SettingsTab>('gpio');
  const [editingZone, setEditingZone] = useState<ZoneConfig | null>(null);
  const [isNewZoneModalOpen, setIsNewZoneModalOpen] = useState(false);
  const [newBlockedPin, setNewBlockedPin] = useState<number>(21);
  const [newBlockedPurpose, setNewBlockedPurpose] = useState('');
  const [isBlockModalOpen, setIsBlockModalOpen] = useState(false);
  const [firmwareCopied, setFirmwareCopied] = useState(false);

  // Clean Edit/Lock Mode & Live Capture States for Tank Monitoring
  const [isEditingTank, setIsEditingTank] = useState(false);
  const [tankForm, setTankForm] = useState<Partial<HardwareSettings>>({
    tankCapacityLiters: hardwareSettings.tankCapacityLiters ?? 1.85,
    tankHeightCm: hardwareSettings.tankHeightCm ?? 25,
    emptyDistanceCm: hardwareSettings.emptyDistanceCm ?? 24.1,
    fullDistanceCm: hardwareSettings.fullDistanceCm ?? 5.4,
    ultrasonicTrigPin: hardwareSettings.ultrasonicTrigPin || 5,
    ultrasonicEchoPin: hardwareSettings.ultrasonicEchoPin || 18,
    refillMotorPin: hardwareSettings.refillMotorPin || 14,
    lowLevelDelayEnabled: hardwareSettings.lowLevelDelayEnabled ?? false,
    lowLevelDelaySeconds: hardwareSettings.lowLevelDelaySeconds ?? 10,
    fullLevelDelayEnabled: hardwareSettings.fullLevelDelayEnabled ?? false,
    fullLevelDelaySeconds: hardwareSettings.fullLevelDelaySeconds ?? 10,
    refillWatchdogEnabled: hardwareSettings.refillWatchdogEnabled ?? true,
    refillWatchdogMinGainPct: hardwareSettings.refillWatchdogMinGainPct ?? 5,
    refillWatchdogTimeoutMinutes: hardwareSettings.refillWatchdogTimeoutMinutes ?? 3,
    tankSensorType: hardwareSettings.tankSensorType,
    tankLowLevelAlertPct: hardwareSettings.tankLowLevelAlertPct,
  });

  const [liveCaptureTarget, setLiveCaptureTarget] = useState<'empty' | 'full' | null>(null);
  const [liveCaptureCountdown, setLiveCaptureCountdown] = useState<number>(0);
  const [liveCaptureSamples, setLiveCaptureSamples] = useState<number[]>([]);

  // Sync tankForm when hardwareSettings updates (when not actively editing)
  useEffect(() => {
    if (!isEditingTank) {
      setTankForm({
        tankCapacityLiters: hardwareSettings.tankCapacityLiters ?? 1.85,
        tankHeightCm: hardwareSettings.tankHeightCm ?? 25,
        emptyDistanceCm: hardwareSettings.emptyDistanceCm ?? 24.1,
        fullDistanceCm: hardwareSettings.fullDistanceCm ?? 5.4,
        ultrasonicTrigPin: hardwareSettings.ultrasonicTrigPin || 5,
        ultrasonicEchoPin: hardwareSettings.ultrasonicEchoPin || 18,
        refillMotorPin: hardwareSettings.refillMotorPin || 14,
        lowLevelDelayEnabled: hardwareSettings.lowLevelDelayEnabled ?? false,
        lowLevelDelaySeconds: hardwareSettings.lowLevelDelaySeconds ?? 10,
        fullLevelDelayEnabled: hardwareSettings.fullLevelDelayEnabled ?? false,
        fullLevelDelaySeconds: hardwareSettings.fullLevelDelaySeconds ?? 10,
        refillWatchdogEnabled: hardwareSettings.refillWatchdogEnabled ?? true,
        refillWatchdogMinGainPct: hardwareSettings.refillWatchdogMinGainPct ?? 5,
        refillWatchdogTimeoutMinutes: hardwareSettings.refillWatchdogTimeoutMinutes ?? 3,
        tankSensorType: hardwareSettings.tankSensorType,
        tankLowLevelAlertPct: hardwareSettings.tankLowLevelAlertPct,
      });
    }
  }, [hardwareSettings, isEditingTank]);

  // Live Capture 5-Second Averaging Countdown using real incoming rawTankDistanceCm
  useEffect(() => {
    if (!liveCaptureTarget) return;

    if (liveCaptureCountdown > 0) {
      const timer = setTimeout(() => {
        // Sample strictly from rawTankDistanceCm (> 0)
        const currentDist = rawTankDistanceCm > 0
          ? rawTankDistanceCm
          : (telemetry.rawTankDistanceCm && telemetry.rawTankDistanceCm > 0 ? telemetry.rawTankDistanceCm : null);

        if (currentDist && currentDist > 0) {
          setLiveCaptureSamples(prev => [...prev, Number(currentDist.toFixed(1))]);
        }
        setLiveCaptureCountdown(c => c - 1);
      }, 1000);
      return () => clearTimeout(timer);
    } else {
      // Countdown complete: calculate average
      if (liveCaptureSamples.length > 0) {
        const avg = liveCaptureSamples.reduce((a, b) => a + b, 0) / liveCaptureSamples.length;
        const finalVal = Math.round(avg * 10) / 10;
        if (liveCaptureTarget === 'empty') {
          setTankForm(prev => ({ ...prev, emptyDistanceCm: finalVal }));
        } else {
          setTankForm(prev => ({ ...prev, fullDistanceCm: finalVal }));
        }
      }
      setLiveCaptureTarget(null);
      setLiveCaptureSamples([]);
    }
  }, [liveCaptureTarget, liveCaptureCountdown, rawTankDistanceCm, telemetry.rawTankDistanceCm, liveCaptureSamples]);

  // Available Safe Pins Pool
  const availablePins = getAvailableSafePins(zones, hardwareSettings);

  const handleEditZone = (zone: ZoneConfig) => {
    setEditingZone({ ...zone });
  };

  const handleCreateNewZone = () => {
    const nextNum = activeZones.length + 1;
    const newZone: ZoneConfig = {
      id: `zone-${Date.now()}`,
      name: `Zone ${nextNum} — New Bed`,
      cropType: 'Field Crop (Loam Soil)',
      enabled: true,
      mode: 'AUTO',
      valvePin: availablePins.find(p => !INPUT_ONLY_PINS.includes(p)) || 21,
      valveState: 'CLOSED',
      rainCutoffOverride: false,
      startMoistureThreshold: 30,
      stopMoistureThreshold: 45,
      cycleIntervalHours: 6,
      runtimeMinutes: 10,
      maxManualRuntimeMinutes: 15,
      probes: [
        {
          id: `p-${Date.now()}-1`,
          label: 'Soil S1',
          pin: 36, // ADC1 safe pin
          dryAdc: 3180,
          wetAdc: 1300,
          currentRawAdc: 2500,
          currentMoisture: 44,
          status: 'active',
        },
      ],
      currentAvgMoisture: 44,
      zoneFlowRate: 0,
      isWatchdogLocked: false,
      moistureHistory: [],
    };
    setEditingZone(newZone);
  };

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Page Title & Profile Badge */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-800 tracking-tight">
            Hardware & Zone Settings
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure zones, sensors, GPIO pins, calibration, pump, tank, and timing
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            ESP32 Profile: ESP32-30PIN
          </span>
        </div>
      </div>

      {/* Settings Navigation Subtabs matching user screenshot image_517401bc.png */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 pb-2">
        {[
          { id: 'zones', label: 'Zones Management', icon: Layers },
          { id: 'gpio', label: 'GPIO Mapping', icon: Cpu },
          { id: 'calibration', label: 'Sensors Calibration', icon: Sliders },
          { id: 'pump_flow', label: 'Pump & Flow', icon: Gauge },
          { id: 'tank', label: 'Tank Monitoring', icon: Droplets },
          { id: 'device', label: 'Wi-Fi & Device', icon: Wifi },
        ].map(tab => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as SettingsTab)}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${isActive
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: ZONES MANAGEMENT */}
      {activeTab === 'zones' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-slate-800">
                Active Agricultural Zones ({activeZones.length})
              </h2>
              <p className="text-xs text-slate-500">
                Manage zone physical valves, soil probes, irrigation modes, and thresholds
              </p>
            </div>
            <button
              onClick={handleCreateNewZone}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-xs transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add New Zone</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activeZones.map(zone => (
              <div
                key={zone.id}
                className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-slate-800 text-sm">{zone.name}</h3>
                    <span className="text-xs text-emerald-600 font-medium">
                      {zone.cropType}
                    </span>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[11px] font-mono bg-slate-100 text-slate-700 border border-slate-200">
                    Valve: {formatPinLabel(zone.valvePin)}
                  </span>
                </div>

                <div className="text-xs text-slate-600 space-y-1 bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                  <div className="flex justify-between">
                    <span>Probes ({zone.probes.length}):</span>
                    <span className="font-mono">
                      {zone.probes.map(p => `${p.label} (${formatPinLabel(p.pin)})`).join(', ')}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Auto Thresholds:</span>
                    <span className="font-mono">
                      &le; {zone.startMoistureThreshold}% / &ge; {zone.stopMoistureThreshold}%
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Rain Cutoff:</span>
                    <span>
                      {zone.rainCutoffOverride ? 'Override ON (Covered)' : 'Standard (Auto-Stop)'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    onClick={() => handleEditZone(zone)}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    <Edit className="w-3.5 h-3.5 text-slate-500" />
                    <span>Edit</span>
                  </button>
                  <button
                    onClick={() => {
                      if (
                        confirm(
                          `Delete ${zone.name}?\n\n• Valve GPIO ${zone.valvePin} and sensor pins will be immediately reclaimed to Available Safe Pins.\n• Dashboard controls will be stripped.\n• Historical water audit records will be 100% PRESERVED with "(Deleted)" suffix.`
                        )
                      ) {
                        deleteZone(zone.id);
                      }
                    }}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-md border border-red-200 text-red-600 hover:bg-red-50 text-xs font-medium cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Zone</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: GPIO MAPPING (Matching image_517401bc.png) */}
      {activeTab === 'gpio' && (
        <div className="space-y-6">
          {/* Header & Matrix Restrictions */}
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-slate-800 text-sm">
                  ESP32 Pinout Matrix & Restrictions
                </h2>
                <p className="text-xs text-slate-500">
                  Hardware validation within physical electrical constraints.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500 font-medium">Board Profile:</span>
                <select
                  value={hardwareSettings.boardProfile}
                  onChange={e => updateHardwareSettings({ boardProfile: e.target.value })}
                  className="text-xs bg-slate-50 border border-slate-300 rounded-md px-2 py-1 font-semibold text-slate-700 cursor-pointer"
                >
                  <option value="ESP32-30PIN">ESP32-30PIN</option>
                  <option value="ESP32-38PIN">ESP32-38PIN (Extended)</option>
                </select>
              </div>
            </div>

            {/* Quick Rules Pills */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2 pt-2 text-[11px]">
              <div className="p-2 rounded bg-emerald-50 border border-emerald-100 text-emerald-800">
                <strong>Clean 20-Pin Safe Pool:</strong> VP (36), VN (39), D34 (34), D35 (35), D32 (32), D33 (33), D25 (25), D26 (26), D27 (27), D14 (14), D13 (13), D23 (23), D22 (22), D21 (21), D19 (19), D18 (18), D5 (5), D17 (17), D16 (16), D4 (4).
              </div>
              <div className="p-2 rounded bg-cyan-50 border border-cyan-100 text-cyan-800">
                <strong>ADC1 Soil Probes (Max 6):</strong> VP (36), VN (39), D34 (34), D35 (35), D32 (32), D33 (33) analog soil probes (avoids Wi-Fi SAR-ADC conflict).
              </div>
              <div className="p-2 rounded bg-purple-50 border border-purple-100 text-purple-800">
                <strong>16 Bidirectional Pins:</strong> D25, D26, D27, D14, D13, D23, D22, D21, D19, D18, D5, D17, D16, D4, D32, D33 for Pump, Refill, Valves, Trig &amp; Rain.
              </div>
              <div className="p-2 rounded bg-blue-50 border border-blue-100 text-blue-800">
                <strong>Sensors (ECHO / Flow / Rain):</strong> ECHO on any 20 pins (5V divider); Flow on D19 (419 p/L); Rain on D4 (Active-LOW).
              </div>
            </div>
          </div>

          {/* Hardware Pin Assignment & Safe Allocator Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="p-4 border-b border-slate-200 bg-slate-50/50">
              <h3 className="font-bold text-slate-800 text-sm">
                Hardware Pin Assignment &amp; Safe Allocator (20-Pin Pool)
              </h3>
              <p className="text-xs text-slate-500">
                Dropdowns strictly display valid, unassigned GPIO pins with anti-collision enforcement.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-100 text-slate-600 uppercase font-semibold text-[10px] tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3">Component Name</th>
                    <th className="px-4 py-3">Zone / Assignment</th>
                    <th className="px-4 py-3">Assigned ESP32 Pin</th>
                    <th className="px-4 py-3">Signal Type</th>
                    <th className="px-4 py-3">Live Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {/* Main Pump */}
                  <tr className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 font-semibold text-slate-800">
                      Submersible Main Pump
                    </td>
                    <td className="px-4 py-3 text-slate-500">Primary Delivery Line</td>
                    <td className="px-4 py-3">
                      <select
                        value={hardwareSettings.pumpPin}
                        onChange={e => updateHardwareSettings({ pumpPin: Number(e.target.value) })}
                        className="bg-white border border-slate-300 rounded px-2 py-1 font-mono font-medium cursor-pointer"
                      >
                        {getSelectablePinsForRelay(hardwareSettings.pumpPin, zones, hardwareSettings).map(
                          pin => (
                            <option key={pin} value={pin}>
                              {formatPinLabel(pin)}
                            </option>
                          )
                        )}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded bg-purple-50 text-purple-700 font-mono text-[10.5px]">
                        Digital Out (Relay)
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5 text-emerald-600 font-medium">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                        Connected
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-400">12V 1A</td>
                  </tr>

                  {/* Refill Motor */}
                  <tr className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 font-semibold text-slate-800">
                      Tank Refill Motor
                    </td>
                    <td className="px-4 py-3 text-slate-500">Overhead Reservoir Refill</td>
                    <td className="px-4 py-3">
                      <select
                        value={hardwareSettings.refillMotorPin || 14}
                        onChange={e => updateHardwareSettings({ refillMotorPin: Number(e.target.value) })}
                        className="bg-white border border-slate-300 rounded px-2 py-1 font-mono font-medium cursor-pointer"
                      >
                        {getSelectablePinsForRelay(hardwareSettings.refillMotorPin || 14, zones, hardwareSettings).map(
                          pin => (
                            <option key={pin} value={pin}>
                              {formatPinLabel(pin)}
                            </option>
                          )
                        )}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded bg-purple-50 text-purple-700 font-mono text-[10.5px]">
                        Digital Out (Relay)
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5 text-cyan-600 font-medium">
                        <span className="w-1.5 h-1.5 rounded-full bg-cyan-500" />
                        {telemetry.refillMotorState === 'REFILLING' ? 'Refilling (Active)' : 'Idle (Standby)'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-400">12V 2A</td>
                  </tr>

                  {/* Primary Flow Sensor */}
                  <tr className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 font-semibold text-slate-800">
                      Primary Flow Sensor
                    </td>
                    <td className="px-4 py-3 text-slate-500">Main Delivery (ZJ-S201)</td>
                    <td className="px-4 py-3">
                      <select
                        value={hardwareSettings.flowMeterPin}
                        onChange={e =>
                          updateHardwareSettings({ flowMeterPin: Number(e.target.value) })
                        }
                        className="bg-white border border-slate-300 rounded px-2 py-1 font-mono font-medium cursor-pointer"
                      >
                        {getSelectablePinsForFlowMeter(hardwareSettings.flowMeterPin, zones, hardwareSettings).map(
                          opt => (
                            <option key={opt.pin} value={opt.pin}>
                              {opt.label}
                            </option>
                          )
                        )}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-mono text-[10.5px]">
                        Interrupt (Pulses)
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5 text-emerald-600 font-medium">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                        Connected
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-400">419 p/L (6.98)</td>
                  </tr>

                  {/* Rain Sensor (Digital) */}
                  <tr className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 font-semibold text-slate-800">
                      Rain Sensor (Digital)
                    </td>
                    <td className="px-4 py-3 text-slate-500">Precipitation Interlock</td>
                    <td className="px-4 py-3">
                      <select
                        value={hardwareSettings.rainSensorPin || 4}
                        onChange={e =>
                          updateHardwareSettings({ rainSensorPin: Number(e.target.value) })
                        }
                        className="bg-white border border-slate-300 rounded px-2 py-1 font-mono font-medium cursor-pointer"
                      >
                        {getSelectablePinsForRainSensor(false, hardwareSettings.rainSensorPin || 4, zones, hardwareSettings).map(
                          pin => (
                            <option key={pin} value={pin}>
                              {formatPinLabel(pin)}
                            </option>
                          )
                        )}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded bg-cyan-50 text-cyan-700 font-mono text-[10.5px]">
                        Digital In (Active-LOW)
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center gap-1.5 font-medium ${telemetry.rainDetected ? 'text-blue-600' : 'text-emerald-600'}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${telemetry.rainDetected ? 'bg-blue-500 animate-pulse' : 'bg-emerald-500'}`} />
                        {telemetry.rainDetected ? 'Rain Detected' : 'Dry'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-400">Digital D0</td>
                  </tr>

                  {/* Ultrasonic Sensor TRIG */}
                  <tr className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 font-semibold text-slate-800">
                      Ultrasonic Sensor (TRIG)
                    </td>
                    <td className="px-4 py-3 text-slate-500">Tank Reservoir Depth</td>
                    <td className="px-4 py-3">
                      <select
                        value={hardwareSettings.ultrasonicTrigPin || 5}
                        onChange={e =>
                          updateHardwareSettings({ ultrasonicTrigPin: Number(e.target.value) })
                        }
                        className="bg-white border border-slate-300 rounded px-2 py-1 font-mono font-medium cursor-pointer"
                      >
                        {getSelectablePinsForUltrasonicTrig(hardwareSettings.ultrasonicTrigPin || 5, zones, hardwareSettings).map(
                          pin => (
                            <option key={pin} value={pin}>
                              {formatPinLabel(pin)}
                            </option>
                          )
                        )}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-mono text-[10.5px]">
                        Digital Out (10µs Pulse)
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5 text-emerald-600 font-medium">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                        Trigger Ready
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-400">5V Vcc</td>
                  </tr>

                  {/* Ultrasonic Sensor ECHO */}
                  <tr className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 font-semibold text-slate-800">
                      Ultrasonic Sensor (ECHO)
                    </td>
                    <td className="px-4 py-3 text-slate-500">Tank Reservoir Echo (5V Divider)</td>
                    <td className="px-4 py-3">
                      <select
                        value={hardwareSettings.ultrasonicEchoPin || 18}
                        onChange={e =>
                          updateHardwareSettings({ ultrasonicEchoPin: Number(e.target.value) })
                        }
                        className="bg-white border border-slate-300 rounded px-2 py-1 font-mono font-medium cursor-pointer"
                      >
                        {getSelectablePinsForUltrasonicEcho(hardwareSettings.ultrasonicEchoPin || 18, zones, hardwareSettings).map(
                          pin => (
                            <option key={pin} value={pin}>
                              {formatPinLabel(pin)} {INPUT_ONLY_PINS.includes(pin) ? '(Input Only)' : ''}
                            </option>
                          )
                        )}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-700 font-mono text-[10.5px]">
                        Input (5V to 3.3V Divider)
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5 text-emerald-600 font-medium">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                        Echo Active
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-400">1k/2k Divider</td>
                  </tr>

                  {/* Active Zone Solenoid Valves and Probes */}
                  {activeZones.map(zone => (
                    <React.Fragment key={zone.id}>
                      {/* Solenoid Valve */}
                      <tr className="hover:bg-slate-50/80">
                        <td className="px-4 py-3 font-semibold text-slate-800">
                          Solenoid Valve {zone.name.split('—')[0]}
                        </td>
                        <td className="px-4 py-3 text-slate-500">{zone.name}</td>
                        <td className="px-4 py-3">
                          <select
                            value={zone.valvePin}
                            onChange={e => {
                              const newPin = Number(e.target.value);
                              saveZone({ ...zone, valvePin: newPin });
                            }}
                            className="bg-white border border-slate-300 rounded px-2 py-1 font-mono font-medium cursor-pointer"
                          >
                            {getSelectablePinsForActuator(zone.valvePin, zones, hardwareSettings).map(
                              pin => (
                                <option key={pin} value={pin}>
                                  GPIO {pin}
                                  {formatPinLabel(pin)}
                                </option>
                              )
                            )}
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <span className="px-2 py-0.5 rounded bg-purple-50 text-purple-700 font-mono text-[10.5px]">
                            Digital Out (NC Valve)
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-1.5 text-emerald-600 font-medium">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            Connected
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => handleEditZone(zone)}
                            className="text-emerald-600 hover:text-emerald-700 font-semibold cursor-pointer"
                          >
                            Edit
                          </button>
                        </td>
                      </tr>

                      {/* Soil Probes */}
                      {zone.probes.map(probe => (
                        <tr key={probe.id} className="hover:bg-slate-50/80 bg-slate-50/30">
                          <td className="px-4 py-3 pl-8 text-slate-700">
                            ↳ {probe.label}
                          </td>
                          <td className="px-4 py-3 text-slate-500">{zone.name}</td>
                          <td className="px-4 py-3">
                            <select
                              value={probe.pin}
                              onChange={e => {
                                const newPin = Number(e.target.value);
                                const updatedProbes = zone.probes.map(p =>
                                  p.id === probe.id ? { ...p, pin: newPin } : p
                                );
                                saveZone({ ...zone, probes: updatedProbes });
                              }}
                              className="bg-white border border-slate-300 rounded px-2 py-1 font-mono font-medium cursor-pointer"
                            >
                              {getSelectablePinsForSoilSensor(probe.pin, zones, hardwareSettings).map(
                                pin => (
                                  <option key={pin} value={pin}>
                                    GPIO {pin} (ADC1)
                                    {formatPinLabel(pin)} (ADC1)
                                  </option>
                                )
                              )}
                            </select>
                          </td>
                          <td className="px-4 py-3">
                            <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-mono text-[10.5px]">
                              Analog In (ADC1)
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <span className="inline-flex items-center gap-1.5 text-emerald-600 font-medium">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                              Active ({probe.currentMoisture}%)
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-slate-400">
                            Raw: {probe.currentRawAdc}
                          </td>
                        </tr>
                      ))}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Categories Section matching image_517401bc.png */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Category B: Available Safe Pins */}
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-bold text-slate-800 text-xs uppercase tracking-wider flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    Category B: Available Safe Pins ({availablePins.length})
                  </h4>
                  <p className="text-[11.5px] text-slate-500">
                    Free GPIO pins verified safe for assignment to new zones or sensors
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-2">
                {availablePins.map(pin => (
                  <span
                    key={pin}
                    className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white font-mono text-xs font-semibold shadow-xs"
                  >
                    {formatPinLabel(pin)}
                  </span>
                ))}
                {availablePins.length === 0 && (
                  <span className="text-xs text-slate-400 italic">No free pins available</span>
                )}
              </div>
            </div>

            {/* Category C: User-Blocked Pins */}
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-bold text-slate-800 text-xs uppercase tracking-wider flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-slate-800" />
                    Category C: User-Blocked Pins ({hardwareSettings.userBlockedPins.length})
                  </h4>
                  <p className="text-[11.5px] text-slate-500">
                    Pins reserved by user for OLED/LEDs & peripherals to guarantee safety
                  </p>
                </div>
                <button
                  onClick={() => setIsBlockModalOpen(true)}
                  className="flex items-center gap-1 px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Block Pin</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-2 pt-2">
                {hardwareSettings.userBlockedPins.map(p => (
                  <div
                    key={p.pin}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-300 text-slate-700 font-mono text-xs"
                  >
                    <span className="font-bold">{formatPinLabel(p.pin)}</span>
                    <span className="text-[10px] text-slate-500 truncate max-w-[100px]">
                      ({p.purpose})
                    </span>
                    <button
                      onClick={() => unblockPin(p.pin)}
                      className="text-slate-400 hover:text-red-500 cursor-pointer ml-1"
                      title="Unblock this pin"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: SENSORS CALIBRATION */}
      {activeTab === 'calibration' && (
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <div>
            <h2 className="font-bold text-slate-800 text-sm">
              Capacitive Soil Sensor Two-Point Calibration
            </h2>
            <p className="text-xs text-slate-500">
              Calibrate raw ADC 12-bit counts against Dry Air (0% = 3180 default, air range 3100–3261) and Wet Water (100% = 1300 default, water range 1200–1400).
            </p>
          </div>

          <div className="space-y-4">
            {activeZones.map(zone => (
              <div key={zone.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
                <h3 className="font-bold text-xs text-slate-800">{zone.name}</h3>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {zone.probes.map(probe => (
                    <div
                      key={probe.id}
                      className="bg-white p-3.5 rounded-lg border border-slate-200 shadow-xs space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between font-semibold">
                        <span className="text-slate-800">
                          {probe.label} ({formatPinLabel(probe.pin)})
                        </span>
                        <span className="font-mono text-emerald-600">
                          Live: {probe.currentMoisture}%
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[11px] text-slate-500 block">Dry ADC (0%) *</label>
                          <input
                            type="number"
                            min="200"
                            max="4095"
                            value={probe.dryAdc}
                            onChange={e => {
                              const val = Math.max(200, Math.min(4095, Number(e.target.value)));
                              const updated = zone.probes.map(p =>
                                p.id === probe.id ? { ...p, dryAdc: val } : p
                              );
                              saveZone({ ...zone, probes: updated });
                            }}
                            className={`w-full bg-slate-50 border rounded px-2 py-1 font-mono text-xs ${probe.dryAdc <= probe.wetAdc ? 'border-red-500 ring-1 ring-red-500' : 'border-slate-300'
                              }`}
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-slate-500 block">Wet ADC (100%) *</label>
                          <input
                            type="number"
                            min="200"
                            max="4095"
                            value={probe.wetAdc}
                            onChange={e => {
                              const val = Math.max(200, Math.min(4095, Number(e.target.value)));
                              const updated = zone.probes.map(p =>
                                p.id === probe.id ? { ...p, wetAdc: val } : p
                              );
                              saveZone({ ...zone, probes: updated });
                            }}
                            className={`w-full bg-slate-50 border rounded px-2 py-1 font-mono text-xs ${probe.dryAdc <= probe.wetAdc ? 'border-red-500 ring-1 ring-red-500' : 'border-slate-300'
                              }`}
                          />
                        </div>
                      </div>

                      {probe.dryAdc <= probe.wetAdc && (
                        <span className="text-[10.5px] text-red-600 font-semibold block">
                          Dry ADC ({probe.dryAdc}) must be strictly greater than Wet ADC ({probe.wetAdc}).
                        </span>
                      )}

                      <div className="text-[11px] text-slate-500 flex justify-between font-mono pt-1">
                        <span>Current Raw ADC: {probe.currentRawAdc}</span>
                        <span>Noise Floor: Safe</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: PUMP & FLOW CONFIGURATION */}
      {activeTab === 'pump_flow' && (
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-6">
          <div>
            <h2 className="font-bold text-slate-800 text-sm">Pump & Flow Sensor Parameters</h2>
            <p className="text-xs text-slate-500">
              Configure hydraulic rating and dry-run safety thresholds
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Pump Rated Capacity (L/min) *</label>
              <input
                type="number"
                step="0.1"
                min="0.1"
                value={hardwareSettings.pumpCapacityLpm}
                onChange={e => {
                  const val = Math.max(0, Number(e.target.value));
                  updateHardwareSettings({ pumpCapacityLpm: val });
                }}
                className={`w-full bg-slate-50 border rounded-md px-3 py-2 font-mono ${(hardwareSettings.pumpCapacityLpm || 0) <= 0 ? 'border-red-500 ring-1 ring-red-500 bg-red-50/30' : 'border-slate-300'
                  }`}
              />
              {(hardwareSettings.pumpCapacityLpm || 0) <= 0 ? (
                <span className="text-[11px] text-red-600 font-semibold block">Pump capacity must be greater than 0 L/min.</span>
              ) : (
                <p className="text-[11px] text-slate-400">
                  Used in Method 2 runtime estimation: Runtime (min) &times; Rated L/min (default: 4.0 L/min).
                </p>
              )}
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Flow Meter K-Factor (Pulses/L) *</label>
              <input
                type="number"
                min="1"
                value={hardwareSettings.flowMeterKFactor}
                onChange={e => {
                  const val = Math.max(0, Number(e.target.value));
                  updateHardwareSettings({ flowMeterKFactor: val });
                }}
                className={`w-full bg-slate-50 border rounded-md px-3 py-2 font-mono ${(hardwareSettings.flowMeterKFactor || 0) <= 0 ? 'border-red-500 ring-1 ring-red-500 bg-red-50/30' : 'border-slate-300'
                  }`}
              />
              {(hardwareSettings.flowMeterKFactor || 0) <= 0 ? (
                <span className="text-[11px] text-red-600 font-semibold block">Flow Meter K-Factor must be greater than 0 pulses/L.</span>
              ) : (
                <p className="text-[11px] text-slate-400">
                  Standard ZJ-S201 = 419 pulses/L (calibration factor 6.98); YF-S201 = 450 pulses/L.
                </p>
              )}
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="font-semibold text-slate-700">
                  Enable Low-Flow Cutoff (Safety 4)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const nextEnabled = !(hardwareSettings.lowFlowCutoffEnabled ?? true);
                    updateHardwareSettings({ lowFlowCutoffEnabled: nextEnabled });
                  }}
                  className={`px-3 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                    (hardwareSettings.lowFlowCutoffEnabled ?? true)
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {(hardwareSettings.lowFlowCutoffEnabled ?? true) ? 'ENABLED' : 'DISABLED'}
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                Toggle dry-run flow monitoring ON/OFF. Includes an automatic 5-second startup priming grace window after main pump starts.
              </p>
              {telemetry.lowFlowLockout && (
                <div className="mt-2 p-2.5 bg-red-50 border border-red-300 rounded-lg flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-red-800">
                    Safety 4 Lockout Currently Latched
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      resetSafetyFault({
                        alertId: 'alt-low-flow-cutoff',
                        faultType: 'low_flow',
                      })
                    }
                    className="px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white rounded text-[11px] font-bold cursor-pointer"
                  >
                    [Reset Safety Fault]
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700">Low Flow Anomaly Threshold (L/min)</label>
              <input
                type="number"
                step="0.1"
                min="0"
                disabled={!(hardwareSettings.lowFlowCutoffEnabled ?? true)}
                value={hardwareSettings.lowFlowCutoffThresholdLpm}
                onChange={e =>
                  updateHardwareSettings({ lowFlowCutoffThresholdLpm: Math.max(0, Number(e.target.value)) })
                }
                className={`w-full border rounded-md px-3 py-2 font-mono ${
                  !(hardwareSettings.lowFlowCutoffEnabled ?? true)
                    ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                    : 'bg-slate-50 border-slate-300'
                }`}
              />
              <p className="text-[11px] text-slate-400">
                Allows 0 L/min for dry bench testing. After 5s startup grace window, triggers Safety 4 if flow stays strictly below threshold.
              </p>
            </div>

            <div className="space-y-1 md:col-span-2">
              <label className="font-semibold text-slate-700">Dry-Run Protection Action</label>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => updateHardwareSettings({ lowFlowAction: 'alert_only' })}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${hardwareSettings.lowFlowAction === 'alert_only'
                    ? 'bg-emerald-700 text-white'
                    : 'bg-slate-100 text-slate-700'
                    }`}
                >
                  Alert Only
                </button>
                <button
                  type="button"
                  onClick={() => updateHardwareSettings({ lowFlowAction: 'alert_and_stop_pump' })}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${hardwareSettings.lowFlowAction === 'alert_and_stop_pump'
                    ? 'bg-emerald-700 text-white'
                    : 'bg-slate-100 text-slate-700'
                    }`}
                >
                  Alert & Stop Pump (Recommended)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: TANK MONITORING, REFILL MOTOR & 0%/100% LATCHING */}
      {activeTab === 'tank' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Master Setting Card */}
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-bold text-slate-800 text-sm">Tank Monitoring Master Setting</h3>
                  <p className="text-xs text-slate-500">
                    Enable or disable reservoir monitoring, refill motor latching, and safety cutoff
                  </p>
                </div>
                <button
                  onClick={() =>
                    updateHardwareSettings({
                      tankMonitoringEnabled: !hardwareSettings.tankMonitoringEnabled,
                    })
                  }
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${hardwareSettings.tankMonitoringEnabled
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-200 text-slate-700'
                    }`}
                >
                  {hardwareSettings.tankMonitoringEnabled ? 'ON' : 'OFF'}
                </button>
              </div>

              {/* Notice Banner */}
              <div className="p-3 bg-amber-50 rounded-lg border border-amber-200 text-xs text-amber-900 leading-relaxed">
                When Tank Monitoring is OFF, tank gauges, refill motor status, and Method 3 tank-based volume are completely removed across all pages. Operates under the assumption of an unmetered or direct pressurized line.
              </div>
            </div>

            {/* Clean Edit/Lock Mode Card */}
            {!isEditingTank ? (
              /* LOCKED VIEW: Hides edit & capture controls by default */
              <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-slate-800 text-sm flex items-center gap-1.5">
                      <Lock className="w-4 h-4 text-emerald-700" />
                      Tank &amp; Ultrasonic Calibration (Locked)
                    </h3>
                    <p className="text-xs text-slate-500">
                      Settings protected from accidental field changes. Click edit to modify pins or capture distances.
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 rounded-lg border border-slate-200 text-xs">
                      <span className="font-semibold text-slate-600">Live Sensor Reading:</span>
                      <span className={`font-mono font-bold ${!tankSensorFault && rawTankDistanceCm > 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                        {!tankSensorFault && rawTankDistanceCm > 0 ? `${rawTankDistanceCm.toFixed(1)} cm` : 'ERR'}
                      </span>
                    </div>
                    <button
                      onClick={() => {
                        setTankForm({
                          tankCapacityLiters: hardwareSettings.tankCapacityLiters ?? 1.85,
                          tankHeightCm: hardwareSettings.tankHeightCm ?? 25,
                          emptyDistanceCm: hardwareSettings.emptyDistanceCm ?? 24.1,
                          fullDistanceCm: hardwareSettings.fullDistanceCm ?? 5.4,
                          ultrasonicTrigPin: hardwareSettings.ultrasonicTrigPin || 5,
                          ultrasonicEchoPin: hardwareSettings.ultrasonicEchoPin || 18,
                          refillMotorPin: hardwareSettings.refillMotorPin || 14,
                          lowLevelDelayEnabled: hardwareSettings.lowLevelDelayEnabled ?? false,
                          lowLevelDelaySeconds: hardwareSettings.lowLevelDelaySeconds ?? 10,
                          fullLevelDelayEnabled: hardwareSettings.fullLevelDelayEnabled ?? false,
                          fullLevelDelaySeconds: hardwareSettings.fullLevelDelaySeconds ?? 10,
                          tankSensorType: hardwareSettings.tankSensorType,
                          tankLowLevelAlertPct: hardwareSettings.tankLowLevelAlertPct,
                        });
                        setIsEditingTank(true);
                      }}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-semibold cursor-pointer transition-colors shadow-xs"
                    >
                      <Edit className="w-3.5 h-3.5" />
                      <span>[Edit Tank Settings]</span>
                    </button>
                  </div>
                </div>

                {/* Read-Only Summary Grid */}
                <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-xs pt-1">
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-[11px] text-slate-400 block font-medium">Ultrasonic TRIG</span>
                    <span className="font-mono font-bold text-slate-800">GPIO {hardwareSettings.ultrasonicTrigPin || 5}</span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-[11px] text-slate-400 block font-medium">Ultrasonic ECHO</span>
                    <span className="font-mono font-bold text-slate-800">GPIO {hardwareSettings.ultrasonicEchoPin || 18} (5V Divider)</span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-[11px] text-slate-400 block font-medium">Refill Motor Pin</span>
                    <span className="font-mono font-bold text-slate-800">GPIO {hardwareSettings.refillMotorPin || 14}</span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-[11px] text-slate-400 block font-medium">Tank Capacity</span>
                    <span className="font-mono font-bold text-slate-800">{formatTankCapacity(hardwareSettings.tankCapacityLiters)}</span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-[11px] text-slate-400 block font-medium">Empty Distance [0%]</span>
                    <span className="font-mono font-bold text-slate-800">{(hardwareSettings.emptyDistanceCm ?? 24.1).toFixed(1)} cm</span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-[11px] text-slate-400 block font-medium">Full Distance [100%]</span>
                    <span className="font-mono font-bold text-slate-800">{(hardwareSettings.fullDistanceCm ?? 5.4).toFixed(1)} cm</span>
                  </div>
                </div>

                <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 text-xs space-y-1">
                  <div className="flex items-center justify-between text-slate-700">
                    <span>Effective Physical Range:</span>
                    <span className="font-mono font-bold text-emerald-700">
                      {((hardwareSettings.emptyDistanceCm ?? 24.1) - (hardwareSettings.fullDistanceCm ?? 5.4)).toFixed(1)} cm (Min 5 cm requirement satisfied)
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-slate-700 pt-1 border-t border-slate-200">
                    <span>Low-Level Delay Timer (0%):</span>
                    <span className="font-mono font-semibold text-slate-800">
                      {hardwareSettings.lowLevelDelayEnabled ? `${hardwareSettings.lowLevelDelaySeconds || 10} sec anti-ripple delay` : 'Disabled (Immediate Cutoff & Refill)'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-slate-700 pt-1 border-t border-slate-200">
                    <span>Full-Level Delay Timer (100%):</span>
                    <span className="font-mono font-semibold text-slate-800">
                      {hardwareSettings.fullLevelDelayEnabled ? `${hardwareSettings.fullLevelDelaySeconds || 10} sec delay before motor stop` : 'Disabled (Immediate Stop)'}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              /* UNLOCKED EDIT & LIVE CAPTURE MODE */
              <div className="bg-white p-5 rounded-xl border-2 border-emerald-500 shadow-sm space-y-5 animate-in fade-in duration-200">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-slate-800 text-sm flex items-center gap-1.5">
                      <Unlock className="w-4 h-4 text-emerald-600" />
                      Edit Tank &amp; Ultrasonic Calibration
                    </h3>
                    <p className="text-xs text-slate-500">
                      Modify physical GPIO pins, capacity, 0%/100% distances, or run 5s live captures.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 rounded-lg border border-emerald-200 text-xs">
                      <span className="font-semibold text-slate-600">Live Sensor Reading:</span>
                      <span className={`font-mono font-bold ${!tankSensorFault && rawTankDistanceCm > 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                        {!tankSensorFault && rawTankDistanceCm > 0 ? `${rawTankDistanceCm.toFixed(1)} cm` : 'ERR'}
                      </span>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                      Edit Unlocked
                    </span>
                  </div>
                </div>

                {/* GPIO Pin Selectors */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">
                      Ultrasonic TRIG Pin *
                    </label>
                    <select
                      value={tankForm.ultrasonicTrigPin}
                      onChange={e => setTankForm({ ...tankForm, ultrasonicTrigPin: Number(e.target.value) })}
                      className="w-full bg-slate-50 border border-slate-300 rounded px-2.5 py-2 font-mono font-medium"
                    >
                      {getSelectablePinsForUltrasonicTrig(tankForm.ultrasonicTrigPin, zones, hardwareSettings).map(pin => (
                        <option key={pin} value={pin}>
                          GPIO {pin} (Output)
                        </option>
                      ))}
                    </select>
                    <span className="text-[10.5px] text-slate-400 mt-0.5 block">15 Bidirectional pins only</span>
                  </div>

                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">
                      Ultrasonic ECHO Pin *
                    </label>
                    <select
                      value={tankForm.ultrasonicEchoPin}
                      onChange={e => setTankForm({ ...tankForm, ultrasonicEchoPin: Number(e.target.value) })}
                      className="w-full bg-slate-50 border border-slate-300 rounded px-2.5 py-2 font-mono font-medium"
                    >
                      {getSelectablePinsForUltrasonicEcho(tankForm.ultrasonicEchoPin, zones, hardwareSettings).map(pin => (
                        <option key={pin} value={pin}>
                          GPIO {pin} {INPUT_ONLY_PINS.includes(pin) ? '(Input Only)' : ''}
                        </option>
                      ))}
                    </select>
                    <span className="text-[10.5px] text-amber-600 font-medium mt-0.5 block">Requires 5V to 3.3V divider</span>
                  </div>

                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">
                      Refill Motor Pin *
                    </label>
                    <select
                      value={tankForm.refillMotorPin}
                      onChange={e => setTankForm({ ...tankForm, refillMotorPin: Number(e.target.value) })}
                      className="w-full bg-slate-50 border border-slate-300 rounded px-2.5 py-2 font-mono font-medium"
                    >
                      {getSelectablePinsForRelay(tankForm.refillMotorPin, zones, hardwareSettings).map(pin => (
                        <option key={pin} value={pin}>
                          GPIO {pin} (Relay Out)
                        </option>
                      ))}
                    </select>
                    <span className="text-[10.5px] text-slate-400 mt-0.5 block">15 Bidirectional pins only</span>
                  </div>
                </div>

                {/* Tank Capacity & Physical Height */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-2 border-t border-slate-100">
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">
                      Tank Capacity (Liters) *
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0.1"
                      value={tankForm.tankCapacityLiters}
                      onChange={e => setTankForm({ ...tankForm, tankCapacityLiters: Math.max(0, Number(e.target.value)) })}
                      className={`w-full bg-slate-50 border rounded px-3 py-2 font-mono ${(tankForm.tankCapacityLiters || 0) <= 0 ? 'border-red-500 ring-1 ring-red-500 bg-red-50/30' : 'border-slate-300'
                        }`}
                    />
                    {(tankForm.tankCapacityLiters || 0) <= 0 && (
                      <span className="text-[11px] text-red-600 font-semibold block mt-1">Tank Capacity must be greater than 0 Liters.</span>
                    )}
                  </div>

                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">
                      Tank Physical Height (cm)
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={tankForm.tankHeightCm}
                      onChange={e => setTankForm({ ...tankForm, tankHeightCm: Math.max(1, Number(e.target.value)) })}
                      className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-2 font-mono"
                    />
                  </div>
                </div>

                {/* 0% Empty Distance and 100% Full Distance with [Live Capture] Countdown */}
                <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-4 text-xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="font-bold text-slate-800">Ultrasonic Two-Point Calibration &amp; Live Capture</h4>
                      <p className="text-[11.5px] text-slate-500">
                        Enter distances manually or click Live Capture for 5-second averaging countdown.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Empty Distance (0%) */}
                    <div className="space-y-2 bg-white p-3 rounded-lg border border-slate-200">
                      <div className="flex items-center justify-between">
                        <label className="font-semibold text-slate-700">Empty Distance (cm) [0%]</label>
                        <span className="text-[10.5px] font-mono text-slate-400">Sensor to Bottom</span>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="number"
                          step="0.5"
                          value={tankForm.emptyDistanceCm}
                          onChange={e => setTankForm({ ...tankForm, emptyDistanceCm: Number(e.target.value) })}
                          className="flex-1 bg-slate-50 border border-slate-300 rounded px-3 py-1.5 font-mono font-bold text-slate-800 text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setLiveCaptureTarget('empty');
                            setLiveCaptureCountdown(5);
                            setLiveCaptureSamples([]);
                          }}
                          disabled={liveCaptureTarget !== null}
                          className={`px-3 py-1.5 rounded text-xs font-bold transition-all cursor-pointer whitespace-nowrap shadow-xs ${liveCaptureTarget === 'empty'
                            ? 'bg-amber-600 text-white animate-pulse'
                            : 'bg-emerald-700 hover:bg-emerald-800 text-white'
                            }`}
                        >
                          {liveCaptureTarget === 'empty' ? `Capturing... (${liveCaptureCountdown}s)` : '[Live Capture (0%)]'}
                        </button>
                      </div>
                    </div>

                    {/* Full Distance (100%) */}
                    <div className="space-y-2 bg-white p-3 rounded-lg border border-slate-200">
                      <div className="flex items-center justify-between">
                        <label className="font-semibold text-slate-700">Full Distance (cm) [100%]</label>
                        <span className="text-[10.5px] font-mono text-slate-400">Sensor to High Water</span>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="number"
                          step="0.5"
                          value={tankForm.fullDistanceCm}
                          onChange={e => setTankForm({ ...tankForm, fullDistanceCm: Number(e.target.value) })}
                          className="flex-1 bg-slate-50 border border-slate-300 rounded px-3 py-1.5 font-mono font-bold text-slate-800 text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setLiveCaptureTarget('full');
                            setLiveCaptureCountdown(5);
                            setLiveCaptureSamples([]);
                          }}
                          disabled={liveCaptureTarget !== null}
                          className={`px-3 py-1.5 rounded text-xs font-bold transition-all cursor-pointer whitespace-nowrap shadow-xs ${liveCaptureTarget === 'full'
                            ? 'bg-amber-600 text-white animate-pulse'
                            : 'bg-emerald-700 hover:bg-emerald-800 text-white'
                            }`}
                        >
                          {liveCaptureTarget === 'full' ? `Capturing... (${liveCaptureCountdown}s)` : '[Live Capture (100%)]'}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Single Validation Rule: emptyDistanceCm - fullDistanceCm >= 5 */}
                  {(() => {
                    const emptyD = Number(tankForm.emptyDistanceCm) || 0;
                    const fullD = Number(tankForm.fullDistanceCm) || 0;
                    const gap = emptyD - fullD;
                    const isValid = gap >= 5;

                    return (
                      <div
                        className={`p-3 rounded-lg border text-xs flex items-center justify-between ${isValid
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-red-50 border-red-200 text-red-900'
                          }`}
                      >
                        <div className="flex items-center gap-2">
                          {isValid ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                          )}
                          <span>
                            <strong>Validation Rule:</strong> Minimum 5 cm physical gap required. Current gap: <strong>{gap.toFixed(1)} cm</strong> ({emptyD}cm &minus; {fullD}cm).
                          </span>
                        </div>
                        <span className="font-bold text-[11px] uppercase tracking-wide">
                          {isValid ? 'Valid' : 'Invalid'}
                        </span>
                      </div>
                    );
                  })()}
                </div>

                {/* 0% / 100% Anti-Ripple Sub-Minute Delay Timers (< 60 sec) */}
                <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3 text-xs">
                  <div>
                    <h4 className="font-bold text-slate-800 flex items-center gap-1.5">
                      <Timer className="w-4 h-4 text-emerald-700" />
                      0% &amp; 100% Anti-Ripple Latching Delay Timers (&lt; 60 sec)
                    </h4>
                    <p className="text-[11.5px] text-slate-500">
                      Prevents motor chatter and false trips from surface ripples when tank transitions at boundary levels.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Low-Level Delay (0%) */}
                    <div className="p-3 bg-white rounded-lg border border-slate-200 space-y-2">
                      <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={tankForm.lowLevelDelayEnabled}
                          onChange={e => setTankForm({ ...tankForm, lowLevelDelayEnabled: e.target.checked })}
                          className="rounded text-emerald-600 focus:ring-emerald-500 w-4 h-4 cursor-pointer"
                        />
                        <span>[X] Low-Level Delay Timer (0%)</span>
                      </label>
                      <p className="text-[11px] text-slate-500 leading-relaxed">
                        When tank hits 0% (even once), starts timer while keeping irrigation running and ignoring ripples. When timer ends, STOPS irrigation and STARTS Refill Motor.
                      </p>
                      {tankForm.lowLevelDelayEnabled && (
                        <div className="pt-1">
                          <TimerUnitInput
                            label="Delay Duration:"
                            totalSeconds={tankForm.lowLevelDelaySeconds || 10}
                            defaultUnit="sec"
                            minSeconds={1}
                            maxSeconds={59}
                            onChangeSeconds={sec =>
                              setTankForm({
                                ...tankForm,
                                lowLevelDelaySeconds: Math.max(1, Math.min(59, sec)),
                              })
                            }
                            helperText="Sub-minute anti-ripple delay (1–59 sec)"
                          />
                        </div>
                      )}
                    </div>

                    {/* Full-Level Delay (100%) */}
                    <div className="p-3 bg-white rounded-lg border border-slate-200 space-y-2">
                      <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={tankForm.fullLevelDelayEnabled}
                          onChange={e => setTankForm({ ...tankForm, fullLevelDelayEnabled: e.target.checked })}
                          className="rounded text-emerald-600 focus:ring-emerald-500 w-4 h-4 cursor-pointer"
                        />
                        <span>[X] Full-Level Delay Timer (100%)</span>
                      </label>
                      <p className="text-[11px] text-slate-500 leading-relaxed">
                        When tank hits 100% (even once), starts timer keeping Refill Motor running. When timer ends, STOPS Refill Motor and unlocks Irrigation Pump.
                      </p>
                      {tankForm.fullLevelDelayEnabled && (
                        <div className="pt-1">
                          <TimerUnitInput
                            label="Delay Duration:"
                            totalSeconds={tankForm.fullLevelDelaySeconds || 10}
                            defaultUnit="sec"
                            minSeconds={1}
                            maxSeconds={59}
                            onChangeSeconds={sec =>
                              setTankForm({
                                ...tankForm,
                                fullLevelDelaySeconds: Math.max(1, Math.min(59, sec)),
                              })
                            }
                            helperText="Sub-minute anti-ripple delay (1–59 sec)"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Tank Refill Watchdog — Pipeline Issue Detection */}
                <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={tankForm.refillWatchdogEnabled ?? true}
                          onChange={e => setTankForm({ ...tankForm, refillWatchdogEnabled: e.target.checked })}
                          className="rounded text-emerald-600 focus:ring-emerald-500 w-4 h-4 cursor-pointer"
                        />
                        <span>[X] Enable Tank Refill Watchdog (Pipeline Guard)</span>
                      </label>
                      <p className="text-[11.5px] text-slate-500 mt-1">
                        Monitors refill progress. If the tank fails to gain the minimum level percentage within the specified time while the refill motor is ON, refill is immediately halted and an alert is triggered (detects dry source, pipe leak, air-lock).
                      </p>
                    </div>
                  </div>

                  {tankForm.refillWatchdogEnabled && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                      <div className="p-3 bg-white rounded-lg border border-slate-200 space-y-1">
                        <label className="text-[11px] font-semibold text-slate-700 block">Min Level Gain (%) *</label>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min="1"
                            max="50"
                            value={tankForm.refillWatchdogMinGainPct ?? 5}
                            onChange={e =>
                              setTankForm({
                                ...tankForm,
                                refillWatchdogMinGainPct: Math.max(1, Math.min(50, Number(e.target.value))),
                              })
                            }
                            className="w-24 bg-slate-50 border border-slate-300 rounded px-2.5 py-1 font-mono font-bold text-xs"
                          />
                          <span className="text-[11px] text-slate-400">% (1–50%, default: 5%)</span>
                        </div>
                      </div>

                      <div className="p-3 bg-white rounded-lg border border-slate-200 space-y-1">
                        <TimerUnitInput
                          label="Within Time Window *"
                          totalSeconds={
                            tankForm.refillWatchdogTimeoutSeconds && tankForm.refillWatchdogTimeoutSeconds > 0
                              ? tankForm.refillWatchdogTimeoutSeconds
                              : Math.round((tankForm.refillWatchdogTimeoutMinutes ?? 3) * 60)
                          }
                          defaultUnit="min"
                          minSeconds={10}
                          onChangeSeconds={sec =>
                            setTankForm({
                              ...tankForm,
                              refillWatchdogTimeoutSeconds: sec,
                              refillWatchdogTimeoutMinutes: sec / 60,
                            })
                          }
                          helperText="Time allowed to achieve gain (default: 3 min)"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Edit Mode Buttons */}
                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setLiveCaptureTarget(null);
                      setIsEditingTank(false);
                    }}
                    className="px-4 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={
                      ((tankForm.emptyDistanceCm || 0) - (tankForm.fullDistanceCm || 0)) < 5 ||
                      (tankForm.tankCapacityLiters || 0) <= 0 ||
                      liveCaptureTarget !== null
                    }
                    onClick={() => {
                      updateHardwareSettings(tankForm);
                      setIsEditingTank(false);
                    }}
                    className={`px-5 py-2 rounded-lg text-xs font-bold transition-all shadow-xs cursor-pointer ${((tankForm.emptyDistanceCm || 0) - (tankForm.fullDistanceCm || 0)) >= 5 &&
                      (tankForm.tankCapacityLiters || 0) > 0 &&
                      liveCaptureTarget === null
                      ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                      : 'bg-slate-300 text-slate-500 cursor-not-allowed'
                      }`}
                  >
                    [Save &amp; Confirm]
                  </button>
                </div>
              </div>
            )}

            {/* 0% Latching & Anti-Ripple Safety */}
            <div className="p-3 bg-emerald-50 rounded-lg border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
              <Lock className="w-4 h-4 text-emerald-700 shrink-0" />
              <span className="font-semibold">
                0% / 100% Latching Safety: Irrigation permitted down to &gt; 0%. When 0% is reached, refill motor latches until 100%.
              </span>
            </div>
          </div>

          {/* Right: Tank Status & Refill Motor Graphic */}
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-1">
                <h3 className="font-bold text-slate-800 text-sm">Tank Status &amp; Refill Motor</h3>
                <span className={`px-2 py-0.5 rounded text-[10.5px] font-bold ${telemetry.refillMotorState === 'REFILLING'
                  ? 'bg-cyan-100 text-cyan-800 border border-cyan-300 animate-pulse'
                  : 'bg-slate-100 text-slate-600'
                  }`}>
                  Refill: {telemetry.refillMotorState}
                </span>
              </div>
              <p className="text-xs text-slate-500 mb-6">Ultrasonic calibrated level &amp; motor latch</p>

              {/* Visual Tank Graphic */}
              <div className="w-36 h-56 mx-auto bg-slate-100 rounded-2xl border-4 border-slate-300 overflow-hidden relative flex flex-col justify-end shadow-inner">
                {/* Water Level */}
                <div
                  className={`w-full transition-all duration-700 flex flex-col items-center justify-center text-white ${telemetry.tankCurrentPct <= 10
                    ? 'bg-red-500'
                    : telemetry.tankCurrentPct <= 20
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                    }`}
                  style={{ height: `${telemetry.tankCurrentPct}%` }}
                >
                  <span className="text-xl font-bold font-mono">
                    {Math.round(telemetry.tankCurrentPct)}%
                  </span>
                  <span className="text-[11px] font-mono opacity-90">
                    {telemetry.tankCurrentVolumeLiters} L / {hardwareSettings.tankCapacityLiters} L
                  </span>
                </div>
              </div>

              {/* Live Status Summary */}
              <div className="mt-4 p-3 bg-slate-50 rounded-lg text-xs space-y-1.5 border border-slate-200">
                <div className="flex justify-between text-slate-600">
                  <span>Refill Motor:</span>
                  <span className="font-bold text-slate-800">{telemetry.refillMotorState}</span>
                </div>
                {telemetry.lowLevelTimerRemainingSeconds ? (
                  <div className="flex justify-between text-amber-700 font-bold">
                    <span>Low Delay Running:</span>
                    <span>{telemetry.lowLevelTimerRemainingSeconds}s remaining</span>
                  </div>
                ) : null}
                {telemetry.fullLevelTimerRemainingSeconds ? (
                  <div className="flex justify-between text-cyan-700 font-bold">
                    <span>Full Delay Running:</span>
                    <span>{telemetry.fullLevelTimerRemainingSeconds}s remaining</span>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="pt-4 mt-4 border-t border-slate-100">
              <button
                onClick={() => {
                  if (hardwareSettings.tankMonitoringEnabled) {
                    setIsEditingTank(true);
                  }
                }}
                className="w-full py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
              >
                Configure Tank &amp; Refill
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: WI-FI & DEVICE */}
      {activeTab === 'device' && (
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-6">
          <div>
            <h2 className="font-bold text-slate-800 text-sm">
              ESP32 Device Synchronization & Offline Fallback
            </h2>
            <p className="text-xs text-slate-500">
              Defines system behavior if the ESP32 loses Wi-Fi connectivity
            </p>
          </div>

          <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3 text-xs">
            <h3 className="font-bold text-slate-800">Safety Feature 3: Offline Autonomous Fallback</h3>
            <p className="text-slate-600">
              Select how the local ESP32 firmware should govern zones when disconnected from the cloud:
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              <div
                onClick={() => updateHardwareSettings({ offlineAutonomousFallback: 'AUTO' })}
                className={`p-3.5 rounded-lg border cursor-pointer transition-all ${hardwareSettings.offlineAutonomousFallback === 'AUTO'
                  ? 'bg-emerald-50 border-emerald-500 text-emerald-950 font-semibold'
                  : 'bg-white border-slate-200 text-slate-700'
                  }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span>Fallback = ON (Local AUTO Mode)</span>
                  {hardwareSettings.offlineAutonomousFallback === 'AUTO' && (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  )}
                </div>
                <p className="text-[11px] font-normal text-slate-500">
                  Zones continue autonomous sensor-driven control using thresholds stored in ESP32 flash memory.
                </p>
              </div>

              <div
                onClick={() => updateHardwareSettings({ offlineAutonomousFallback: 'SEMI-AUTO' })}
                className={`p-3.5 rounded-lg border cursor-pointer transition-all ${hardwareSettings.offlineAutonomousFallback === 'SEMI-AUTO'
                  ? 'bg-emerald-50 border-emerald-500 text-emerald-950 font-semibold'
                  : 'bg-white border-slate-200 text-slate-700'
                  }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span>Fallback = OFF (Local SEMI-AUTO Mode)</span>
                  {hardwareSettings.offlineAutonomousFallback === 'SEMI-AUTO' && (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  )}
                </div>
                <p className="text-[11px] font-normal text-slate-500">
                  Zones fall back to local cyclic timer runs (e.g. 8 min every 6 hours) ignoring probe readings.
                </p>
              </div>
            </div>
          </div>

          {/* Cloud MongoDB Atlas Persistence & Telemetry Logging */}
          <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-slate-800">MongoDB Atlas Persistence &amp; 24/7 Telemetry Logging</h3>
                <p className="text-slate-600 text-[11px]">
                  Database: <code className="font-mono font-bold">swift_irrigation</code> &bull; Collections: <code className="font-mono">settings</code>, <code className="font-mono">history</code>, <code className="font-mono">alerts</code>
                </p>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                  mongoStatus.dbStatus === 'atlas' || mongoStatus.connected
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    : 'bg-amber-100 text-amber-800 border-amber-300'
                }`}
              >
                {mongoStatus.dbStatus === 'atlas' || mongoStatus.connected
                  ? 'MongoDB Atlas Connected'
                  : 'Local Fallback'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
              <div className="p-3 bg-white rounded-lg border border-slate-200 flex items-center justify-between gap-3">
                <div>
                  <span className="font-semibold text-slate-800 block">Real Hardware History Logging</span>
                  <span className="text-[11px] text-slate-500">
                    Records telemetry to MongoDB only when Demo Mode is OFF
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    updateHardwareSettings({ loggingPaused: !(hardwareSettings.loggingPaused ?? false) })
                  }
                  className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer ${
                    hardwareSettings.loggingPaused
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-emerald-600 text-white'
                  }`}
                >
                  {hardwareSettings.loggingPaused ? 'Paused' : 'Active'}
                </button>
              </div>

              <div className="p-3 bg-white rounded-lg border border-slate-200 space-y-1">
                <label className="font-semibold text-slate-700 block">
                  History Logging Interval (Seconds) *
                </label>
                <input
                  type="number"
                  min="1"
                  max="3600"
                  value={hardwareSettings.loggingIntervalSec ?? 5}
                  onChange={e =>
                    updateHardwareSettings({
                      loggingIntervalSec: Math.max(1, Number(e.target.value) || 5),
                    })
                  }
                  className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-1.5 font-mono"
                />
                <span className="text-[10.5px] text-slate-400 block">
                  Minimum seconds between saved records in MongoDB history (default: 5s).
                </span>
              </div>
            </div>
          </div>

          {/* Cloud Render HTTPS ESP32 Firmware Template */}
          <div className="p-4 bg-slate-900 text-slate-100 rounded-xl border border-slate-800 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-white">ESP32 Cloud Firmware Template (Render HTTPS)</h3>
                <p className="text-[11px] text-slate-400">
                  Pre-configured for <code className="text-emerald-300">WiFiClientSecure</code>, ZJ-S201 (<code className="text-emerald-300">6.98</code> / 419 p/L), <code className="text-emerald-300">syncDynamicPins(res)</code>, and <code className="text-emerald-300">useTankSensor = true</code>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const snippet = `#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>

const char* WIFI_SSID       = "YOUR_WIFI_NAME";
const char* WIFI_PASSWORD   = "YOUR_WIFI_PASSWORD";
const char* SERVER_SYNC_URL = "https://swift-1w6r.onrender.com/api/esp32/sync";
const char* DEVICE_ID       = "SWIFT-ESP32-NODE-7842";
const char* AUTH_TOKEN      = "tok_live_swift_98a72cfb01934e";

bool useTankSensor = true; // Set to false if testing without HC-SR04 connected
const float FLOW_CALIBRATION_FACTOR = 6.98; // ZJ-S201 (419 pulses/L)

// Inside loop() sync:
WiFiClientSecure client;
client.setInsecure();
HTTPClient http;
http.begin(client, SERVER_SYNC_URL);
http.addHeader("Content-Type", "application/json");
int httpCode = http.POST(payload);
if (httpCode == 200) {
  StaticJsonDocument<1024> respDoc;
  if (!deserializeJson(respDoc, http.getString())) {
    JsonObject res = respDoc.as<JsonObject>();
    syncDynamicPins(res);
    const char* cmdPump   = res["commands"]["mainPump"]    | "OFF";
    const char* cmdRefill = res["commands"]["refillMotor"] | "OFF";
    applyValvesAndPump(res, cmdPump, cmdRefill);
  }
}`;
                  navigator.clipboard?.writeText(snippet);
                  setFirmwareCopied(true);
                  setTimeout(() => setFirmwareCopied(false), 2500);
                }}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
              >
                {firmwareCopied ? 'Copied!' : 'Copy Firmware Snippet'}
              </button>
            </div>
            <pre className="p-3 bg-slate-950 rounded-lg border border-slate-800 overflow-x-auto text-[11px] font-mono text-emerald-200 leading-relaxed">
{`const char* WIFI_SSID       = "YOUR_WIFI_NAME";
const char* WIFI_PASSWORD   = "YOUR_WIFI_PASSWORD";
const char* SERVER_SYNC_URL = "https://swift-1w6r.onrender.com/api/esp32/sync";
bool useTankSensor = true; // Set to false if testing without HC-SR04
const float FLOW_CALIBRATION_FACTOR = 6.98; // ZJ-S201 (419 pulses/L)

WiFiClientSecure client;
client.setInsecure();
http.begin(client, SERVER_SYNC_URL);
// On 200 OK:
syncDynamicPins(res);
applyValvesAndPump(res, cmdPump, cmdRefill);`}
            </pre>
          </div>
        </div>
      )}

      {/* EDIT ZONE MODAL (Matching image_9ee50506.png) */}
      {editingZone && (
        <EditZoneModal
          zone={editingZone}
          allZones={zones}
          hardwareSettings={hardwareSettings}
          onClose={() => setEditingZone(null)}
          onSave={updated => {
            saveZone(updated);
            setEditingZone(null);
          }}
        />
      )}

      {/* BLOCK PIN MODAL */}
      {isBlockModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl shadow-xl max-w-sm w-full p-5 space-y-4">
            <h3 className="font-bold text-slate-800 text-sm">Reserve / Block ESP32 Pin</h3>
            <p className="text-xs text-slate-500">
              Reserve a GPIO pin for external hardware (e.g. OLED screen, status LED, I2C bus) so irrigation actuators avoid it.
            </p>

            <div className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">GPIO Pin Number</label>
                <select
                  value={newBlockedPin}
                  onChange={e => setNewBlockedPin(Number(e.target.value))}
                  className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-2 font-mono"
                >
                  {availablePins.map(pin => (
                    <option key={pin} value={pin}>
                      GPIO {pin}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">Purpose / Hardware Device</label>
                <input
                  type="text"
                  placeholder="e.g. OLED Display I2C SDA"
                  value={newBlockedPurpose}
                  onChange={e => setNewBlockedPurpose(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-2"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setIsBlockModalOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  if (newBlockedPin) {
                    blockPin(newBlockedPin, newBlockedPurpose || 'External Peripheral');
                    setIsBlockModalOpen(false);
                  }
                }}
                className="px-4 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
              >
                Block Pin
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface EditZoneModalProps {
  zone: ZoneConfig;
  allZones: ZoneConfig[];
  hardwareSettings: any;
  onClose: () => void;
  onSave: (zone: ZoneConfig) => void;
}

const EditZoneModal: React.FC<EditZoneModalProps> = ({
  zone,
  allZones,
  hardwareSettings,
  onClose,
  onSave,
}) => {
  const [formData, setFormData] = useState<ZoneConfig>({
    ...zone,
    minMoistureGainPercent: zone.minMoistureGainPercent ?? 2,
    responseWindowMinutes: zone.responseWindowMinutes ?? 6,
    watchdogAction: zone.watchdogAction ?? 'STOP_VALVE',
    applicableModes: zone.applicableModes ?? ['AUTO', 'SEMI-AUTO', 'MANUAL'],
  });
  const [targetSensorCount, setTargetSensorCount] = useState<number>(zone.probes.length || 1);
  const [modalTab, setModalTab] = useState<1 | 2 | 3 | 4>(1);
  const [errors, setErrors] = useState<{ cycleIntervalHours?: string; runtimeMinutes?: string }>({});

  const duplicateCheck = checkDuplicatePins(allZones, hardwareSettings, formData);
  const sensorCountMismatch = formData.probes.length !== targetSensorCount;
  const isAutoThresholdInvalid =
    formData.startMoistureThreshold >= formData.stopMoistureThreshold ||
    formData.startMoistureThreshold > formData.stopMoistureThreshold - 5;
  const hasInvalidProbes = formData.probes.some(
    p => p.dryAdc <= p.wetAdc || p.dryAdc < 200 || p.dryAdc > 4095 || p.wetAdc < 200 || p.wetAdc > 4095
  );
  const cycleIntervalSec = Math.round((formData.cycleIntervalHours || 0) * 3600);
  const runtimeSec = Math.round((formData.runtimeMinutes || 0) * 60);
  const cyclicValidation = validateCyclicDurationSeconds(cycleIntervalSec, runtimeSec);
  const isCyclicInvalid = !cyclicValidation.isValid;
  const isManualCeilingInvalid = Math.round((formData.maxManualRuntimeMinutes || 0) * 60) <= 0;
  const isWatchdogTimeInvalid = Math.round((formData.responseWindowMinutes || 0) * 60) <= 0;

  const isFormInvalid =
    sensorCountMismatch ||
    duplicateCheck.hasDuplicates ||
    isAutoThresholdInvalid ||
    hasInvalidProbes ||
    isCyclicInvalid ||
    isManualCeilingInvalid ||
    isWatchdogTimeInvalid;

  const availableActuatorPins = getSelectablePinsForActuator(
    formData.valvePin,
    allZones,
    hardwareSettings
  );

  const handleSave = () => {
    if (sensorCountMismatch || duplicateCheck.hasDuplicates || hasInvalidProbes) {
      setModalTab(1);
      return;
    }
    if (isAutoThresholdInvalid) {
      setModalTab(2);
      return;
    }
    if (isCyclicInvalid || isManualCeilingInvalid) {
      setErrors(cyclicValidation.errors);
      setModalTab(3); // Switch to Semi & Manual tab to show errors
      return;
    }
    if (isWatchdogTimeInvalid) {
      setModalTab(4);
      return;
    }
    setErrors({});
    onSave(formData);
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
      <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full overflow-hidden border border-slate-200">
        {/* Modal Header matching image_9ee50506.png */}
        <div className="bg-[#0b482c] px-6 py-4 text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-emerald-400" />
            <h3 className="font-bold text-sm tracking-wide">Edit Zone: {formData.name}</h3>
          </div>
          <button
            onClick={onClose}
            className="text-white/80 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal 4 Tabs matching image_9ee50506.png */}
        <div className="flex border-b border-slate-200 text-xs font-semibold bg-slate-50">
          <button
            onClick={() => setModalTab(1)}
            className={`px-4 py-2.5 border-b-2 transition-colors cursor-pointer ${modalTab === 1
              ? 'border-emerald-600 text-emerald-700 bg-white'
              : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
          >
            1. General & Hardware
          </button>
          <button
            onClick={() => setModalTab(2)}
            className={`px-4 py-2.5 border-b-2 transition-colors cursor-pointer ${modalTab === 2
              ? 'border-emerald-600 text-emerald-700 bg-white'
              : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
          >
            2. AUTO Mode Timings
          </button>
          <button
            onClick={() => setModalTab(3)}
            className={`px-4 py-2.5 border-b-2 transition-colors cursor-pointer ${modalTab === 3
              ? 'border-emerald-600 text-emerald-700 bg-white'
              : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
          >
            3. SEMI & MANUAL
          </button>
          <button
            onClick={() => setModalTab(4)}
            className={`px-4 py-2.5 border-b-2 transition-colors cursor-pointer ${modalTab === 4
              ? 'border-emerald-600 text-emerald-700 bg-white'
              : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
          >
            4. Safety Ceilings
          </button>
        </div>

        {/* Modal Tab Contents */}
        <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* TAB 1: General & Hardware */}
          {modalTab === 1 && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">ZONE NAME *</label>
                  <input
                    type="text"
                    value={formData.name}
                    onChange={e => setFormData({ ...formData, name: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">CROP TYPE / NAME</label>
                  <input
                    type="text"
                    value={formData.cropType}
                    onChange={e => setFormData({ ...formData, cropType: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-2"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">ZONE ENABLE STATUS</label>
                  <select
                    value={formData.enabled ? 'Enabled' : 'Disabled'}
                    onChange={e => setFormData({ ...formData, enabled: e.target.value === 'Enabled' })}
                    className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-2"
                  >
                    <option value="Enabled">Enabled (Normal)</option>
                    <option value="Disabled">Disabled</option>
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">DEFAULT MODE</label>
                  <select
                    value={formData.mode}
                    onChange={e => setFormData({ ...formData, mode: e.target.value as ZoneMode })}
                    className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-2"
                  >
                    <option value="AUTO">AUTO</option>
                    <option value="SEMI-AUTO">SEMI-AUTO</option>
                    <option value="MANUAL">MANUAL</option>
                    <option value="OFF">OFF</option>
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    SOLENOID VALVE GPIO *
                  </label>
                  <select
                    value={formData.valvePin}
                    onChange={e => setFormData({ ...formData, valvePin: Number(e.target.value) })}
                    className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-2 font-mono font-semibold text-emerald-800"
                  >
                    {availableActuatorPins.map(pin => (
                      <option key={pin} value={pin}>
                        GPIO {pin} (Output)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Soil Moisture Sensors List (1, 2, or 3 sensors selector) */}
              <div className="pt-2 border-t border-slate-100 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-700">
                    SOIL MOISTURE SENSORS ({formData.probes.length})
                  </span>
                  <div>
                    <span className="font-semibold text-slate-700">
                      SOIL MOISTURE SENSORS ({formData.probes.length})
                    </span>
                    <span className="text-[11px] text-slate-500 block">
                      Target: {targetSensorCount} Sensor{targetSensorCount > 1 ? 's' : ''} (ADC1 Only: 36, 39, 34, 35, 32, 33)
                    </span>
                  </div>
                  <div className="flex gap-1 bg-slate-100 p-0.5 rounded text-[11px]">
                    {[1, 2, 3].map(count => (
                      <button
                        key={count}
                        type="button"
                        onClick={() => {
                          setTargetSensorCount(count);
                          if (formData.probes.length < count) {
                            const newProbes = [...formData.probes];
                            for (let i = formData.probes.length; i < count; i++) {
                              const usedPins = new Set([
                                ...allZones.flatMap(z => z.id === formData.id ? [] : z.probes.map(p => p.pin)),
                                ...newProbes.map(p => p.pin),
                                formData.valvePin,
                                hardwareSettings.mainPumpPin || hardwareSettings.pumpPin,
                                hardwareSettings.flowMeterPin,
                                hardwareSettings.rainPin,
                                hardwareSettings.ultrasonicTrigPin,
                                hardwareSettings.ultrasonicEchoPin,
                                hardwareSettings.refillMotorPin,
                              ]);
                              const candidatePin = ADC1_SAFE_PINS.find(p => !usedPins.has(p)) || 34;
                              newProbes.push({
                                id: `p-${Date.now()}-${i}`,
                                label: `Soil S${i + 1}`,
                                pin: candidatePin,
                                dryAdc: 3200,
                                wetAdc: 1600,
                                currentRawAdc: 2500,
                                currentMoisture: 42,
                                status: 'active',
                              });
                            }
                            setFormData({ ...formData, probes: newProbes });
                          }
                          // Note: If formData.probes.length > count, do NOT auto-delete!
                          // User manually removes sensors using the [-] button.
                        }}
                        className={`px-2.5 py-1 rounded cursor-pointer transition-colors ${targetSensorCount === count
                          ? 'bg-emerald-700 text-white font-bold'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200'
                          }`}
                      >
                        {count} Sensor{count > 1 ? 's' : ''}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Inline Alert when sensor row count does not match selected target */}
                {formData.probes.length > targetSensorCount && (
                  <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-lg flex items-center gap-2 text-amber-800 text-xs">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                    <span>
                      Target is <strong>{targetSensorCount}</strong> sensor(s), but <strong>{formData.probes.length}</strong> are present. Remove <strong>{formData.probes.length - targetSensorCount}</strong> more sensor(s) using the <span className="font-bold text-red-600">[-]</span> button on the sensor row you wish to delete.
                    </span>
                  </div>
                )}
                {formData.probes.length < targetSensorCount && (
                  <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-lg flex items-center gap-2 text-amber-800 text-xs">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                    <span>
                      Target is <strong>{targetSensorCount}</strong> sensor(s), but only <strong>{formData.probes.length}</strong> configured.
                    </span>
                  </div>
                )}

                {/* Inline Alert for GPIO pin conflicts */}
                {duplicateCheck.hasDuplicates && (
                  <div className="p-2.5 bg-red-50 border border-red-300 rounded-lg flex items-center gap-2 text-red-800 text-xs">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                    <span>
                      <strong>Pin Conflict:</strong> {duplicateCheck.message}
                    </span>
                  </div>
                )}

                <div className="space-y-2">
                  {formData.probes.map((probe, idx) => {
                    const probePins = getSelectablePinsForSoilSensor(
                      probe.pin,
                      allZones,
                      hardwareSettings
                    );
                    return (
                      <div
                        key={probe.id}
                        className="bg-slate-50 p-3 rounded-lg border border-slate-200 flex items-center gap-2"
                      >
                        <div className="grid grid-cols-4 gap-2 flex-1">
                          <div>
                            <label className="text-[10px] text-slate-500 block">Sensor Label</label>
                            <input
                              type="text"
                              value={probe.label}
                              onChange={e => {
                                const updated = [...formData.probes];
                                updated[idx] = { ...probe, label: e.target.value };
                                setFormData({ ...formData, probes: updated });
                              }}
                              className="w-full bg-white border border-slate-300 rounded px-2 py-1 text-xs"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-slate-500 block">ADC1 GPIO Pin</label>
                            <select
                              value={probe.pin}
                              onChange={e => {
                                const updated = [...formData.probes];
                                updated[idx] = { ...probe, pin: Number(e.target.value) };
                                setFormData({ ...formData, probes: updated });
                              }}
                              className="w-full bg-white border border-slate-300 rounded px-2 py-1 text-xs font-mono"
                            >
                              {probePins.map(pin => (
                                <option key={pin} value={pin}>
                                  GPIO {pin} (ADC1)
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="text-[10px] text-slate-500 block">Dry ADC (0%) *</label>
                            <input
                              type="number"
                              min="200"
                              max="4095"
                              value={probe.dryAdc}
                              onChange={e => {
                                const val = Math.max(200, Math.min(4095, Number(e.target.value)));
                                const updated = [...formData.probes];
                                updated[idx] = { ...probe, dryAdc: val };
                                setFormData({ ...formData, probes: updated });
                              }}
                              className={`w-full bg-white border rounded px-2 py-1 text-xs font-mono ${probe.dryAdc <= probe.wetAdc ? 'border-red-500 ring-1 ring-red-500 bg-red-50/20' : 'border-slate-300'
                                }`}
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-slate-500 block">Wet ADC (100%) *</label>
                            <input
                              type="number"
                              min="200"
                              max="4095"
                              value={probe.wetAdc}
                              onChange={e => {
                                const val = Math.max(200, Math.min(4095, Number(e.target.value)));
                                const updated = [...formData.probes];
                                updated[idx] = { ...probe, wetAdc: val };
                                setFormData({ ...formData, probes: updated });
                              }}
                              className={`w-full bg-white border rounded px-2 py-1 text-xs font-mono ${probe.dryAdc <= probe.wetAdc ? 'border-red-500 ring-1 ring-red-500 bg-red-50/20' : 'border-slate-300'
                                }`}
                            />
                          </div>
                        </div>

                        {probe.dryAdc <= probe.wetAdc && (
                          <span className="text-[10.5px] text-red-600 font-semibold block pt-1">
                            Dry ADC ({probe.dryAdc}) must be greater than Wet ADC ({probe.wetAdc}).
                          </span>
                        )}

                        {/* Manual [-] Remove Button on every sensor row */}
                        <button
                          type="button"
                          onClick={() => {
                            const updated = formData.probes.filter((_, i) => i !== idx);
                            setFormData({ ...formData, probes: updated });
                          }}
                          title="Remove this sensor"
                          className="p-2 mt-3.5 rounded-lg border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 hover:text-red-700 transition-colors flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Rain Cutoff Override Toggle matching image_9ee50506.png */}
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                <div>
                  <span className="font-semibold text-slate-700 block">Rain Cutoff Override</span>
                  <span className="text-[11px] text-slate-500">
                    Allow watering during rain for indoor/covered beds
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setFormData({ ...formData, rainCutoffOverride: !formData.rainCutoffOverride })
                  }
                  className={`px-3 py-1 rounded text-xs font-bold cursor-pointer ${formData.rainCutoffOverride
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-200 text-slate-600'
                    }`}
                >
                  {formData.rainCutoffOverride ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: AUTO Mode Timings */}
          {modalTab === 2 && (
            <div className="space-y-4 text-xs">
              <p className="text-slate-500">
                In AUTO Mode, SWIFT continuously calculates the mathematical average of all active probes in this zone. Irrigation starts when average moisture reaches or drops below the Start Threshold and stops upon reaching the Stop Threshold.
              </p>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    START MOISTURE THRESHOLD (&le; X%) *
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={formData.startMoistureThreshold}
                    onChange={e =>
                      setFormData({ ...formData, startMoistureThreshold: clampPercentage(Number(e.target.value)) })
                    }
                    className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-2 font-mono"
                  />
                  <span className="text-[10.5px] text-slate-400">Trigger valve open and pump start (0–100%)</span>
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    STOP MOISTURE THRESHOLD (&ge; Y%) *
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={formData.stopMoistureThreshold}
                    onChange={e =>
                      setFormData({ ...formData, stopMoistureThreshold: clampPercentage(Number(e.target.value)) })
                    }
                    className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-2 font-mono"
                  />
                  <span className="text-[10.5px] text-slate-400">Target root hydration saturation point (0–100%)</span>
                </div>

                {isAutoThresholdInvalid && (
                  <div className="col-span-2 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                    <span>
                      <strong>AUTO Threshold Guard:</strong> Start threshold ({formData.startMoistureThreshold}%) must be at least 5% below Stop threshold ({formData.stopMoistureThreshold}%). Enforced limit: Start &le; {formData.stopMoistureThreshold - 5}%.
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: SEMI & MANUAL */}
          {modalTab === 3 && (
            <div className="space-y-4 text-xs">
              <h4 className="font-semibold text-slate-700">SEMI-AUTO Cyclic Control</h4>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <TimerUnitInput
                    label="Cycle Interval *"
                    totalSeconds={Math.round((formData.cycleIntervalHours || 6) * 3600)}
                    defaultUnit="hr"
                    minSeconds={60}
                    onChangeSeconds={sec => {
                      const hrs = sec / 3600;
                      setFormData({ ...formData, cycleIntervalHours: hrs });
                      if (errors.cycleIntervalHours) {
                        setErrors(prev => ({ ...prev, cycleIntervalHours: undefined }));
                      }
                    }}
                    error={errors.cycleIntervalHours}
                    helperText="Interval between automated watering runs (e.g., 6h, 12h, 360m)"
                  />
                </div>
                <div>
                  <TimerUnitInput
                    label="Pump Runtime *"
                    totalSeconds={Math.round((formData.runtimeMinutes || 10) * 60)}
                    defaultUnit="min"
                    minSeconds={1}
                    onChangeSeconds={sec => {
                      const mins = sec / 60;
                      setFormData({ ...formData, runtimeMinutes: mins });
                      if (errors.runtimeMinutes) {
                        setErrors(prev => ({ ...prev, runtimeMinutes: undefined }));
                      }
                    }}
                    error={errors.runtimeMinutes}
                    helperText="Must be > 0 and strictly less than cycle interval"
                  />
                </div>
              </div>

              <h4 className="font-semibold text-slate-700 pt-2 border-t border-slate-100">
                MANUAL Override Ceiling
              </h4>
              <div>
                <TimerUnitInput
                  label="Mandatory Max Runtime Safety Ceiling *"
                  totalSeconds={Math.round((formData.maxManualRuntimeMinutes || 15) * 60)}
                  defaultUnit="min"
                  minSeconds={1}
                  onChangeSeconds={sec => {
                    const mins = sec / 60;
                    setFormData({ ...formData, maxManualRuntimeMinutes: mins });
                  }}
                  helperText="Prevents operator accidental overflow if browser disconnects during manual toggle."
                />
              </div>
            </div>
          )}

          {/* TAB 4: Safety Ceilings */}
          {modalTab === 4 && (
            <div className="space-y-4 text-xs text-slate-600">
              {/* Dedicated Safety 5 Watchdog Configuration Card */}
              <div className="p-4 bg-white rounded-xl border border-amber-300 shadow-xs space-y-4">
                <div className="flex items-center gap-2 pb-2 border-b border-amber-100">
                  <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0" />
                  <div>
                    <h4 className="font-bold text-slate-800 text-sm">
                      Zone Moisture Response Watchdog (Safety 5)
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Protects against broken lines, stuck valves, and dry probes during active watering.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">
                      MINIMUM REQUIRED MOISTURE GAIN (%) *
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      max="100"
                      value={formData.minMoistureGainPercent ?? 2}
                      onChange={e =>
                        setFormData({
                          ...formData,
                          minMoistureGainPercent: Math.max(0.5, Math.min(100, Number(e.target.value))),
                        })
                      }
                      className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-2 font-mono"
                    />
                    <span className="text-[10.5px] text-slate-400">
                      Default: 2%. Minimum moisture rise before timer expires (0.5–100%).
                    </span>
                  </div>

                  <div>
                    <TimerUnitInput
                      label="RESPONSE WINDOW LIMIT *"
                      totalSeconds={Math.round((formData.responseWindowMinutes ?? 6) * 60)}
                      defaultUnit="min"
                      minSeconds={1}
                      onChangeSeconds={sec => {
                        const mins = Number((sec / 60).toFixed(2));
                        setFormData({ ...formData, responseWindowMinutes: mins });
                      }}
                      helperText="Default: 6 minutes. Time limit before triggering fault."
                    />
                  </div>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    WATCHDOG ACTION
                  </label>
                  <select
                    value={formData.watchdogAction ?? 'STOP_VALVE'}
                    onChange={e =>
                      setFormData({
                        ...formData,
                        watchdogAction: e.target.value as 'STOP_VALVE' | 'ALERT_ONLY',
                      })
                    }
                    className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-2 font-semibold text-slate-800"
                  >
                    <option value="STOP_VALVE">
                      Stop Zone Valve & Alert User (Default, closes valve, sets Orange lockout)
                    </option>
                    <option value="ALERT_ONLY">
                      Send Alert Only (Keep Pumping) (Logs warning without closing valve)
                    </option>
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1.5">
                    APPLICABLE OPERATING MODES
                  </label>
                  <div className="flex flex-wrap items-center gap-4 bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                    {(['AUTO', 'SEMI-AUTO', 'MANUAL'] as ZoneMode[]).map(mode => {
                      const activeModes = formData.applicableModes ?? ['AUTO', 'SEMI-AUTO', 'MANUAL'];
                      const isChecked = activeModes.includes(mode);
                      return (
                        <label key={mode} className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={e => {
                              const nextModes = e.target.checked
                                ? [...activeModes, mode]
                                : activeModes.filter(m => m !== mode);
                              setFormData({ ...formData, applicableModes: nextModes });
                            }}
                            className="w-4 h-4 accent-emerald-600 rounded cursor-pointer"
                          />
                          <span>{mode} Mode</span>
                        </label>
                      );
                    })}
                  </div>
                  <span className="text-[10.5px] text-slate-400">
                    The watchdog checks moisture response only during the selected operating modes.
                  </span>
                </div>
              </div>

              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="font-bold text-slate-800 block mb-1">
                  Asymmetric Hydraulic Actuation
                </span>
                <p className="text-slate-600 leading-relaxed text-[11.5px]">
                  Start: Valve OPENS &rarr; 500ms delay &rarr; Pump STARTS.<br />
                  Stop: Pump STOPS &rarr; 1000ms delay &rarr; Valve CLOSES.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="bg-slate-50 px-6 py-3 border-t border-slate-200 flex items-center justify-between gap-3">
          <div className="text-xs">
            {sensorCountMismatch && (
              <span className="text-amber-700 font-medium flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                {formData.probes.length > targetSensorCount
                  ? `Remove ${formData.probes.length - targetSensorCount} more sensor(s) to match target (${targetSensorCount})`
                  : `Add ${targetSensorCount - formData.probes.length} more sensor(s) to match target (${targetSensorCount})`}
              </span>
            )}
            {!sensorCountMismatch && duplicateCheck.hasDuplicates && (
              <span className="text-red-600 font-medium flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Resolve GPIO pin conflicts before saving
              </span>
            )}
            {!sensorCountMismatch && !duplicateCheck.hasDuplicates && isAutoThresholdInvalid && (
              <span className="text-red-600 font-medium flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Start threshold must be &le; {formData.stopMoistureThreshold - 5}% (5% gap required)
              </span>
            )}
            {!sensorCountMismatch && !duplicateCheck.hasDuplicates && !isAutoThresholdInvalid && hasInvalidProbes && (
              <span className="text-red-600 font-medium flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Calibrate probes: Dry ADC (200–4095) must be &gt; Wet ADC (200–4095)
              </span>
            )}
            {!sensorCountMismatch && !duplicateCheck.hasDuplicates && !isAutoThresholdInvalid && !hasInvalidProbes && (isCyclicInvalid || isManualCeilingInvalid || isWatchdogTimeInvalid) && (
              <span className="text-red-600 font-medium flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Enter valid positive durations (Runtime must be &lt; Cycle Interval)
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={onClose}
              className="px-4 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={isFormInvalid}
              className={`px-5 py-2 rounded-lg text-xs font-bold transition-colors shadow-xs ${isFormInvalid
                ? 'bg-slate-300 text-slate-500 cursor-not-allowed'
                : 'bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer'
                }`}
              title={
                sensorCountMismatch
                  ? `Sensor count mismatch: target is ${targetSensorCount}, but ${formData.probes.length} probe(s) configured`
                  : duplicateCheck.hasDuplicates
                    ? `Cannot save: ${duplicateCheck.message}`
                    : isAutoThresholdInvalid
                      ? `Start threshold must be <= ${formData.stopMoistureThreshold - 5}%`
                      : hasInvalidProbes
                        ? 'Probes calibration invalid: Dry ADC must be > Wet ADC'
                        : isFormInvalid
                          ? 'Resolve input errors before saving'
                          : 'Save Zone Configuration'
              }
            >
              Save Zone Configuration
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
