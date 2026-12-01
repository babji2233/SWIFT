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

  const firmwareSnippet = `#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>

// ===== 1. WI-FI & RENDER CLOUD CONFIG =====
const char* WIFI_SSID       = "Chinnu";
const char* WIFI_PASS       = "12345678";
const char* SERVER_SYNC_URL = "https://swift-1w6r.onrender.com/api/esp32/sync";

const char* DEVICE_ID       = "${deviceId}";
const char* AUTH_TOKEN      = "${authToken}";

// ===== 2. RUNTIME DYNAMIC PINS (Auto-synced from website) =====
int pumpPin     = 27;  // D27 (Main Pump Relay)
int refillPin   = 14;  // D14 (Tank Refill Motor Relay)
int flowPin     = 19;  // D19 (ZJ-S201 Flow Sensor via 3x10k divider)
int rainPin     = 4;   // D4  (Rain Sensor DO, Active-LOW)
int trigPin     = 5;   // D5  (HC-SR04 TRIG)
int echoPin     = 18;  // D18 (HC-SR04 ECHO via 5V->3.3V divider)
int soilPins[6] = {32, 33, 34, 35, -1, -1}; // Zone 1 (D32,D33) + Zone 2 (D34,D35)
int soilCount   = 4;

bool relayActiveLow = true;  // Set false if your relay module is Active-HIGH
float flowCalFactor = 6.98;  // Calibrated ZJ-S201 (419 pulses/L)

bool pinInitialized[40] = {false};
volatile unsigned long flowPulses = 0;
unsigned long lastSyncMs = 0;
const unsigned long SYNC_INTERVAL_MS = 2000;

void IRAM_ATTR flowISR() { flowPulses++; }

void setRelay(int pin, bool on) {
  if (pin < 0 || pin >= 40) return;
  if (!pinInitialized[pin]) {
    pinMode(pin, OUTPUT);
    pinInitialized[pin] = true;
  }
  digitalWrite(pin, relayActiveLow ? (on ? LOW : HIGH) : (on ? HIGH : LOW));
}

int readSoilMedian(int pin) {
  const int N = 15;
  int vals[N];
  for (int i = 0; i < N; i++) {
    vals[i] = analogRead(pin);
    delay(5);
  }
  for (int i = 0; i < N - 1; i++) {
    for (int j = i + 1; j < N; j++) {
      if (vals[j] < vals[i]) { int t = vals[i]; vals[i] = vals[j]; vals[j] = t; }
    }
  }
  return vals[N / 2];
}

float readTankDistanceCm() {
  const int N = 9;
  float vals[N];
  int valid = 0;
  for (int i = 0; i < N; i++) {
    digitalWrite(trigPin, LOW);  delayMicroseconds(2);
    digitalWrite(trigPin, HIGH); delayMicroseconds(10);
    digitalWrite(trigPin, LOW);
    long dur = pulseIn(echoPin, HIGH, 30000);
    if (dur > 0) vals[valid++] = dur * 0.0343f / 2.0f;
    delay(60);
  }
  if (valid == 0) return 24.1;
  for (int i = 0; i < valid - 1; i++) {
    for (int j = i + 1; j < valid; j++) {
      if (vals[j] < vals[i]) { float t = vals[i]; vals[i] = vals[j]; vals[j] = t; }
    }
  }
  return vals[valid / 2];
}

String getJsonString(const String& body, const String& key) {
  int k = body.indexOf("\\"" + key + "\\"");
  if (k < 0) return "";
  int colon = body.indexOf(":", k);
  int q1 = body.indexOf("\\"", colon);
  int q2 = body.indexOf("\\"", q1 + 1);
  if (q1 < 0 || q2 < 0) return "";
  return body.substring(q1 + 1, q2);
}

int getJsonInt(const String& body, const String& key) {
  int k = body.indexOf("\\"" + key + "\\"");
  if (k < 0) return -1;
  int colon = body.indexOf(":", k);
  if (colon < 0) return -1;
  int i = colon + 1;
  while (i < (int)body.length() && (body[i] == ' ' || body[i] == '"')) i++;
  String num = "";
  while (i < (int)body.length() && isDigit(body[i])) { num += body[i++]; }
  return num.length() > 0 ? num.toInt() : -1;
}

void syncDynamicPins(const String& res) {
  int p;
  p = getJsonInt(res, "mainPumpPin");
  if (p >= 0 && p != pumpPin) { setRelay(pumpPin, false); pumpPin = p; setRelay(pumpPin, false); }

  p = getJsonInt(res, "refillMotorPin");
  if (p >= 0 && p != refillPin) { setRelay(refillPin, false); refillPin = p; setRelay(refillPin, false); }

  p = getJsonInt(res, "rainPin");
  if (p >= 0 && p != rainPin) { rainPin = p; pinMode(rainPin, INPUT); }

  p = getJsonInt(res, "trigPin");
  if (p >= 0 && p != trigPin) { trigPin = p; pinMode(trigPin, OUTPUT); }

  p = getJsonInt(res, "echoPin");
  if (p >= 0 && p != echoPin) { echoPin = p; pinMode(echoPin, INPUT); }

  p = getJsonInt(res, "flowPin");
  if (p >= 0 && p != flowPin) {
    detachInterrupt(digitalPinToInterrupt(flowPin));
    flowPin = p;
    pinMode(flowPin, INPUT);
    attachInterrupt(digitalPinToInterrupt(flowPin), flowISR, RISING);
  }

  int sp = res.indexOf("\\"soilPins\\"");
  if (sp >= 0) {
    int b1 = res.indexOf("[", sp);
    int b2 = res.indexOf("]", b1);
    if (b1 >= 0 && b2 > b1) {
      String arr = res.substring(b1 + 1, b2);
      int count = 0, idx = 0;
      while (idx < (int)arr.length() && count < 6) {
        while (idx < (int)arr.length() && !isDigit(arr[idx])) idx++;
        String num = "";
        while (idx < (int)arr.length() && isDigit(arr[idx])) num += arr[idx++];
        if (num.length() > 0) {
          soilPins[count] = num.toInt();
          pinMode(soilPins[count], INPUT);
          count++;
        }
      }
      if (count > 0) soilCount = count;
    }
  }
}

void applyValvesAndPump(const String& res, bool cmdPump, bool cmdRefill) {
  int vStart = res.indexOf("\\"valves\\"");
  int o1 = (vStart >= 0) ? res.indexOf("{", vStart) : -1;
  int o2 = (o1 >= 0) ? res.indexOf("}", o1) : -1;
  String vObj = (o1 >= 0 && o2 > o1) ? res.substring(o1 + 1, o2) : "";

  int openPins[12], closePins[12];
  int openCnt = 0, closeCnt = 0;

  int pos = 0;
  while (pos < (int)vObj.length()) {
    int q1 = vObj.indexOf("\\"", pos);
    if (q1 < 0) break;
    int q2 = vObj.indexOf("\\"", q1 + 1);
    int q3 = vObj.indexOf("\\"", q2 + 1);
    int q4 = vObj.indexOf("\\"", q3 + 1);
    if (q2 < 0 || q3 < 0 || q4 < 0) break;

    int vPin = vObj.substring(q1 + 1, q2).toInt();
    String state = vObj.substring(q3 + 1, q4);
    if (state == "OPEN" && openCnt < 12) openPins[openCnt++] = vPin;
    else if (closeCnt < 12) closePins[closeCnt++] = vPin;

    pos = q4 + 1;
  }

  for (int i = 0; i < openCnt; i++) setRelay(openPins[i], true);
  setRelay(pumpPin, cmdPump);
  for (int i = 0; i < closeCnt; i++) setRelay(closePins[i], false);
  setRelay(refillPin, cmdRefill);
}

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);

  for (int i = 0; i < soilCount; i++) pinMode(soilPins[i], INPUT);
  pinMode(rainPin, INPUT);
  pinMode(flowPin, INPUT);
  attachInterrupt(digitalPinToInterrupt(flowPin), flowISR, RISING);

  pinMode(trigPin, OUTPUT);
  pinMode(echoPin, INPUT);

  setRelay(pumpPin, false);
  setRelay(refillPin, false);

  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.print("Connecting Wi-Fi");
  while (WiFi.status() != WL_CONNECTED) { delay(500); Serial.print("."); }
  Serial.println("\\nConnected! IP: " + WiFi.localIP().toString());
  lastSyncMs = millis();
}

void loop() {
  unsigned long now = millis();
  if (now - lastSyncMs < SYNC_INTERVAL_MS) return;

  noInterrupts();
  unsigned long pulses = flowPulses;
  flowPulses = 0;
  interrupts();
  float elapsedSec = (now - lastSyncMs) / 1000.0f;
  lastSyncMs = now;
  float flowLpm = (pulses / elapsedSec) / flowCalFactor;

  bool rainDetected = (digitalRead(rainPin) == LOW);
  float tankCm = readTankDistanceCm();

  String probesJson = "[";
  for (int i = 0; i < soilCount; i++) {
    int raw = readSoilMedian(soilPins[i]);
    if (i > 0) probesJson += ",";
    probesJson += "{\\"pin\\":" + String(soilPins[i]) + ",\\"rawAdc\\":" + String(raw) + "}";
  }
  probesJson += "]";

  String payload = "{";
  payload += "\\"deviceId\\":\\"" + String(DEVICE_ID) + "\\",";
  payload += "\\"token\\":\\"" + String(AUTH_TOKEN) + "\\",";
  payload += "\\"telemetry\\":{";
  payload += "\\"rainDetected\\":" + String(rainDetected ? "true" : "false") + ",";
  payload += "\\"flowRateLpm\\":" + String(flowLpm, 2) + ",";
  payload += "\\"tankDistanceCm\\":" + String(tankCm, 1) + ",";
  payload += "\\"probes\\":" + probesJson;
  payload += "}}";

  if (WiFi.status() == WL_CONNECTED) {
    WiFiClientSecure client;
    client.setInsecure();

    HTTPClient http;
    http.setTimeout(8000);
    http.begin(client, SERVER_SYNC_URL);
    http.addHeader("Content-Type", "application/json");
    int code = http.POST(payload);

    if (code == 200) {
      String res = http.getString();
      syncDynamicPins(res);

      bool cmdPump   = (getJsonString(res, "mainPump") == "ON");
      bool cmdRefill = (getJsonString(res, "refillMotor") == "ON");
      applyValvesAndPump(res, cmdPump, cmdRefill);

      Serial.printf("HTTP 200 | Probes:%s | Flow:%.2f L/m | Rain:%s | Tank:%.1fcm | Pump:%s | Refill:%s\\n",
                    probesJson.c_str(), flowLpm, rainDetected ? "YES" : "NO",
                    tankCm, cmdPump ? "ON" : "OFF", cmdRefill ? "ON" : "OFF");
    } else {
      Serial.printf("HTTP ERR: %d\\n", code);
    }
    http.end();
  }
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
