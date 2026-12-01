/*
 * ======================================================================================
 * PROJECT SWIFT: Smart Water Irrigation Farming Technology
 * ESP32 Cloud Production Firmware (Render HTTPS + Dynamic Pin Sync)
 * ======================================================================================
 *
 * Features:
 * - Secure HTTPS sync to Render (`WiFiClientSecure` with `client.setInsecure()`)
 * - Dynamic GPIO Pin Sync (`syncDynamicPins(res)`) — updates pins from Web Settings
 * - Calibrated ZJ-S201 Flow Meter (`FLOW_CALIBRATION_FACTOR = 6.98`, 419 pulses/L)
 * - Active-LOW Rain Sensor, HC-SR04 Ultrasonic Tank Sensor (`useTankSensor = true`),
 *   and ADC1 Capacitive Soil Moisture Probes
 * - Safe Actuator Control (`applyValvesAndPump(res, cmdPump, cmdRefill)`)
 * ======================================================================================
 */

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>

// -------------------- Network Configuration --------------------
// Replace with your farm / home Wi-Fi credentials:
const char* WIFI_SSID       = "YOUR_WIFI_NAME";
const char* WIFI_PASSWORD   = "YOUR_WIFI_PASSWORD";

// Cloud Render HTTPS Sync Endpoint
const char* SERVER_SYNC_URL = "https://swift-1w6r.onrender.com/api/esp32/sync";

// Device Provisioning Credentials
const char* DEVICE_ID       = "SWIFT-ESP32-NODE-7842";
const char* AUTH_TOKEN      = "tok_live_swift_98a72cfb01934e";

// -------------------- Sensor Feature Flags --------------------
// Production mode with HC-SR04 ultrasonic tank sensor enabled.
// Set to false if testing on a bench without an HC-SR04 connected.
bool useTankSensor = true;

// -------------------- Dynamic GPIO Pin Defaults --------------------
int pinMainPump    = 27;
int pinRefillMotor = 14;
int pinFlowMeter   = 19;
int pinRainSensor  = 4;
int pinTankTrig    = 5;
int pinTankEcho    = 18;

const int MAX_SOIL_PINS = 6;
int soilPins[MAX_SOIL_PINS] = { 34, -1, -1, -1, -1, -1 };
int soilPinCount = 1;

// -------------------- ZJ-S201 Flow Sensor Calibration --------------------
volatile uint32_t pulseCount = 0;
float currentFlowRateLpm = 0.0;
unsigned long lastPulseCalcTime = 0;
const float FLOW_CALIBRATION_FACTOR = 6.98; // ZJ-S201: 419 pulses/L (6.98 Hz per L/min)

void IRAM_ATTR pulseCounterInterrupt() {
  pulseCount++;
}

// -------------------- Ultrasonic Tank Measurement --------------------
float readTankDistanceCm() {
  if (!useTankSensor) return 13.5; // Bench-test fallback when HC-SR04 is omitted

  digitalWrite(pinTankTrig, LOW);
  delayMicroseconds(2);
  digitalWrite(pinTankTrig, HIGH);
  delayMicroseconds(10);
  digitalWrite(pinTankTrig, LOW);

  long duration = pulseIn(pinTankEcho, HIGH, 30000); // 30ms timeout
  if (duration <= 0) return -1.0; // Disconnected / timeout
  return (duration * 0.0343f) / 2.0f;
}

// -------------------- Dynamic Pin Sync from Server --------------------
void syncDynamicPins(JsonObject res) {
  if (!res.containsKey("pins")) return;
  JsonObject pins = res["pins"];

  int nextPump   = pins["mainPumpPin"]    | pinMainPump;
  int nextRefill = pins["refillMotorPin"] | pinRefillMotor;
  int nextFlow   = pins["flowPin"]        | pinFlowMeter;
  int nextRain   = pins["rainPin"]        | pinRainSensor;
  int nextTrig   = pins["trigPin"]        | pinTankTrig;
  int nextEcho   = pins["echoPin"]        | pinTankEcho;

  if (nextPump != pinMainPump) {
    digitalWrite(pinMainPump, LOW);
    pinMainPump = nextPump;
    pinMode(pinMainPump, OUTPUT);
    digitalWrite(pinMainPump, LOW);
  }
  if (nextRefill != pinRefillMotor) {
    digitalWrite(pinRefillMotor, LOW);
    pinRefillMotor = nextRefill;
    pinMode(pinRefillMotor, OUTPUT);
    digitalWrite(pinRefillMotor, LOW);
  }
  if (nextFlow != pinFlowMeter) {
    detachInterrupt(digitalPinToInterrupt(pinFlowMeter));
    pinFlowMeter = nextFlow;
    pinMode(pinFlowMeter, INPUT_PULLUP);
    attachInterrupt(digitalPinToInterrupt(pinFlowMeter), pulseCounterInterrupt, RISING);
  }
  if (nextRain != pinRainSensor) {
    pinRainSensor = nextRain;
    pinMode(pinRainSensor, INPUT_PULLUP);
  }
  if (nextTrig != pinTankTrig) {
    pinTankTrig = nextTrig;
    pinMode(pinTankTrig, OUTPUT);
  }
  if (nextEcho != pinTankEcho) {
    pinTankEcho = nextEcho;
    pinMode(pinTankEcho, INPUT);
  }

  if (pins.containsKey("soilPins")) {
    JsonArray arr = pins["soilPins"].as<JsonArray>();
    soilPinCount = 0;
    for (JsonVariant v : arr) {
      if (soilPinCount < MAX_SOIL_PINS) {
        soilPins[soilPinCount++] = v.as<int>();
      }
    }
  }
}

// -------------------- Apply Valves, Main Pump & Refill Motor --------------------
void applyValvesAndPump(JsonObject res, const char* cmdPump, const char* cmdRefill) {
  if (res.containsKey("commands") && res["commands"].containsKey("valves")) {
    JsonObject valves = res["commands"]["valves"];
    for (JsonPair kv : valves) {
      int gpio = atoi(kv.key().c_str());
      const char* state = kv.value().as<const char*>();
      if (gpio > 0 && state != nullptr) {
        pinMode(gpio, OUTPUT);
        digitalWrite(gpio, (strcmp(state, "OPEN") == 0) ? HIGH : LOW);
      }
    }
  }

  digitalWrite(pinMainPump,    (cmdPump   && strcmp(cmdPump, "ON") == 0)   ? HIGH : LOW);
  digitalWrite(pinRefillMotor, (cmdRefill && strcmp(cmdRefill, "ON") == 0) ? HIGH : LOW);
}

// -------------------- Setup & Initialization --------------------
void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n========================================================");
  Serial.println(" PROJECT SWIFT — ESP32 Cloud Production Controller       ");
  Serial.println(" Render HTTPS + Dynamic GPIO Sync + ZJ-S201 (419 p/L)   ");
  Serial.println("========================================================");

  pinMode(pinMainPump, OUTPUT);
  pinMode(pinRefillMotor, OUTPUT);
  digitalWrite(pinMainPump, LOW);
  digitalWrite(pinRefillMotor, LOW);

  pinMode(pinRainSensor, INPUT_PULLUP);
  pinMode(pinTankTrig, OUTPUT);
  pinMode(pinTankEcho, INPUT);

  pinMode(pinFlowMeter, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(pinFlowMeter), pulseCounterInterrupt, RISING);

  Serial.printf("[WIFI] Connecting to SSID: %s\n", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  int attempts = 0;
  while (WiFi.status() != WL_CONNECTED && attempts < 20) {
    delay(500);
    Serial.print(".");
    attempts++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("\n[WIFI] Connected! IP: %s\n", WiFi.localIP().toString().c_str());
  } else {
    Serial.println("\n[WIFI] Connection timed out. Will retry in loop.");
  }
}

// -------------------- Telemetry Sync Loop --------------------
unsigned long lastSyncMillis = 0;
const unsigned long SYNC_INTERVAL_MS = 2000;

void loop() {
  unsigned long now = millis();

  if (now - lastPulseCalcTime >= 1000) {
    noInterrupts();
    uint32_t pulses = pulseCount;
    pulseCount = 0;
    interrupts();

    currentFlowRateLpm = pulses / FLOW_CALIBRATION_FACTOR;
    lastPulseCalcTime = now;
  }

  if (now - lastSyncMillis >= SYNC_INTERVAL_MS) {
    lastSyncMillis = now;

    if (WiFi.status() == WL_CONNECTED) {
      bool rainDetected = (digitalRead(pinRainSensor) == LOW);
      float tankDistCm  = readTankDistanceCm();

      StaticJsonDocument<768> doc;
      doc["deviceId"] = DEVICE_ID;
      doc["token"]    = AUTH_TOKEN;

      JsonObject telemetry = doc.createNestedObject("telemetry");
      telemetry["rainDetected"]   = rainDetected;
      telemetry["flowRateLpm"]    = currentFlowRateLpm;
      telemetry["tankDistanceCm"] = tankDistCm;

      JsonArray probes = telemetry.createNestedArray("probes");
      for (int i = 0; i < soilPinCount; i++) {
        if (soilPins[i] > 0) {
          JsonObject p = probes.createNestedObject();
          p["pin"]    = soilPins[i];
          p["rawAdc"] = analogRead(soilPins[i]);
        }
      }

      String payload;
      serializeJson(doc, payload);

      WiFiClientSecure client;
      client.setInsecure(); // Render HTTPS without pinned root CA

      HTTPClient http;
      http.begin(client, SERVER_SYNC_URL);
      http.addHeader("Content-Type", "application/json");

      int httpCode = http.POST(payload);
      if (httpCode == 200) {
        String responseBody = http.getString();
        StaticJsonDocument<1024> respDoc;
        DeserializationError err = deserializeJson(respDoc, responseBody);

        if (!err) {
          JsonObject res = respDoc.as<JsonObject>();
          syncDynamicPins(res);

          const char* cmdPump   = res["commands"]["mainPump"]    | "OFF";
          const char* cmdRefill = res["commands"]["refillMotor"] | "OFF";
          applyValvesAndPump(res, cmdPump, cmdRefill);
        }
      } else {
        Serial.printf("[SYNC] HTTPS Error: %d\n", httpCode);
      }
      http.end();
    } else {
      Serial.println("[WIFI] Reconnecting...");
      WiFi.reconnect();
    }
  }
}
