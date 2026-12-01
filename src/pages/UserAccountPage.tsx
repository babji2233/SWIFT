import React, { useState } from 'react';
import {
  User,
  Key,
  Cpu,
  Copy,
  Check,
  Shield,
  Lock,
  Code,
  FileCode,
  Terminal,
} from 'lucide-react';

export const UserAccountPage: React.FC = () => {
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [username, setUsername] = useState('agronomist_admin');
  const [password, setPassword] = useState('••••••••••••');
  const [savedSuccess, setSavedSuccess] = useState(false);

  const deviceId = 'SWIFT-ESP32-NODE-7842';
  const authToken = 'tok_live_swift_98a72cfb01934e';

  const firmwareSnippet = `// ==========================================
// PROJECT SWIFT: ESP32 FIRMWARE CONFIGURATION
// Standard 30-Pin Microcontroller Configuration
// ==========================================
#define SWIFT_DEVICE_ID   "${deviceId}"
#define SWIFT_AUTH_TOKEN  "${authToken}"
#define SWIFT_SERVER_URL  "http://10.0.14.33:3000/api/esp32/sync"

// Hardware Pin Definitions
#define PIN_MAIN_PUMP     27   // Digital Out (12V Relay)
#define PIN_FLOW_METER    19   // Interrupt
#define PIN_VALVE_ZONE_1  25   // Digital Out (12V NC Solenoid)
#define PIN_VALVE_ZONE_2  26   // Digital Out (12V NC Solenoid)

// Capacitive Soil Probes (Strictly ADC1 Pins)
#define PIN_SOIL_Z1_P1    32   // ADC1_CH4
#define PIN_SOIL_Z1_P2    33   // ADC1_CH5
#define PIN_SOIL_Z2_P1    34   // ADC1_CH6 (Input Only)

// Section 8: Asymmetric Hydraulic Actuation Sequences
void startZoneIrrigation(uint8_t valvePin) {
    digitalWrite(valvePin, HIGH);  // 1. Valve opens
    delay(500);                    // 2. Wait 500ms to relieve head pressure
    digitalWrite(PIN_MAIN_PUMP, HIGH); // 3. Pump starts
}

void stopZoneIrrigation(uint8_t valvePin) {
    digitalWrite(PIN_MAIN_PUMP, LOW); // 1. Pump stops
    delay(1000);                   // 2. Wait 1000ms to dissipate kinetic momentum
    digitalWrite(valvePin, LOW);   // 3. Valve closes (prevents water hammer)
}`;

  const copyToClipboard = (text: string, type: 'token' | 'snippet') => {
    navigator.clipboard.writeText(text);
    if (type === 'token') {
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 2000);
    } else {
      setCopiedSnippet(true);
      setTimeout(() => setCopiedSnippet(false), 2000);
    }
  };

  return (
    <div className="p-6 space-y-6 max-w-5xl mx-auto">
      {/* Page Title */}
      <div>
        <h1 className="text-xl font-bold text-slate-800 tracking-tight flex items-center gap-2">
          <User className="w-5 h-5 text-emerald-600" />
          User Account & ESP32 Device Authentication
        </h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Single-user operator credentials and secure hardware authorization tokens
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Card 1: Operator Account Profile */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
            <Shield className="w-4 h-4 text-emerald-600" />
            <h2 className="font-bold text-slate-800 text-sm">Operator Credentials</h2>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <label className="font-semibold text-slate-700 block mb-1">Username / Call-Sign</label>
              <input
                type="text"
                value={username}
                onChange={e => setUsername(e.target.value)}
                className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-2 text-slate-800"
              />
            </div>

            <div>
              <label className="font-semibold text-slate-700 block mb-1">Password</label>
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                className="w-full bg-slate-50 border border-slate-300 rounded px-3 py-2 text-slate-800 font-mono"
              />
            </div>

            <div className="pt-1">
              <span className="text-[11px] text-slate-500 block mb-1">Role / Access Level</span>
              <div className="p-2.5 rounded bg-emerald-50 text-emerald-900 border border-emerald-200 font-semibold flex items-center justify-between">
                <span>Lead Agronomist & Firmware Operator</span>
                <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-700 text-white font-mono">
                  FULL PERMISSIONS
                </span>
              </div>
            </div>

            {savedSuccess && (
              <div className="p-2 rounded bg-emerald-100 text-emerald-800 text-[11px] font-medium">
                Credentials updated successfully.
              </div>
            )}

            <button
              onClick={() => {
                setSavedSuccess(true);
                setTimeout(() => setSavedSuccess(false), 2500);
              }}
              className="w-full py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
            >
              Update Credentials
            </button>
          </div>
        </div>

        {/* Card 2: ESP32 Device Connection Card */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
            <Cpu className="w-4 h-4 text-emerald-600" />
            <h2 className="font-bold text-slate-800 text-sm">ESP32 Hardware Provisioning</h2>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <label className="font-semibold text-slate-500 block mb-1">UNIQUE DEVICE ID</label>
              <div className="p-2.5 bg-slate-100 rounded-lg font-mono font-bold text-slate-800 flex items-center justify-between">
                <span>{deviceId}</span>
                <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-sans">
                  Active
                </span>
              </div>
            </div>

            <div>
              <label className="font-semibold text-slate-500 block mb-1">PERSISTENT AUTH TOKEN</label>
              <div className="p-2.5 bg-slate-100 rounded-lg font-mono text-slate-800 flex items-center justify-between">
                <span className="truncate max-w-[220px]">{authToken}</span>
                <button
                  onClick={() => copyToClipboard(authToken, 'token')}
                  className="flex items-center gap-1 text-[11px] text-emerald-700 hover:text-emerald-800 font-semibold cursor-pointer"
                >
                  {copiedToken ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedToken ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <p className="text-[10.5px] text-slate-400 mt-1">
                Embed this bearer token into the ESP32 firmware sketch to link telemetry securely.
              </p>
            </div>

            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-1">
              <span className="font-bold text-slate-700 block">Wi-Fi Telemetry Protocol</span>
              <p className="text-slate-500 text-[11px] leading-relaxed">
                ESP32 synchronizes over WPA2 / TLS 1.3 sending JSON telemetry payloads. In case of network loss, Safety Feature 3 activates local flash autonomous fallback.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* C++ Firmware Configuration Card */}
      <div className="bg-slate-950 text-slate-100 rounded-xl border border-slate-800 shadow-md p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-emerald-400" />
            <h2 className="font-bold text-sm text-white">
              C++ Firmware Configuration Sketch (Arduino / PlatformIO)
            </h2>
          </div>
          <button
            onClick={() => copyToClipboard(firmwareSnippet, 'snippet')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors cursor-pointer"
          >
            {copiedSnippet ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedSnippet ? 'Copied to Clipboard' : 'Copy Firmware Sketch'}</span>
          </button>
        </div>

        <pre className="bg-slate-900 p-4 rounded-lg font-mono text-[11px] text-emerald-300 overflow-x-auto leading-relaxed border border-slate-800">
          {firmwareSnippet}
        </pre>
      </div>
    </div>
  );
};
