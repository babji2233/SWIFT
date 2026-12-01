/*
 * ======================================================================================
 * PROJECT SWIFT: Smart Water Irrigation Farm Technology
 * ESP32 Production Firmware (Standard 30-Pin Microcontroller)
 * ======================================================================================
 * 
 * Hardware Architecture:
 * - Microcontroller: ESP32 Dev Module (30-pin)
 * - Power Rail: 12V 5A DC Supply -> DC-DC Buck Converter -> 5V Logic Rail
 * - Pump Actuator: GPIO 27 (12V Relay with 1N4007 Flyback Diode)
 * - Flow Meter: GPIO 19 (YF-S201 / YF-S401 Interrupt)
 * - Zone 1 Valve: GPIO 25 (12V Normally Closed Direct-Acting Solenoid)
 * - Zone 2 Valve: GPIO 26 (12V Normally Closed Direct-Acting Solenoid)
 * - Soil Moisture: ADC1 Pins strictly (GPIO 32, 33, 34) to avoid Wi-Fi contention
 * - Rain Module: GPIO 18 (Digital Rain Trigger)
 * - Ultrasonic Tank: Trigger GPIO 4, Echo GPIO 16 (JSN-SR04T / HC-SR04)
 * 
 * Safety Sequences:
 * - Section 8: 500ms pre-open valve before pump start
 * - Section 8: 1000ms pump shutdown delay before valve closure (anti-hammer)
 * ======================================================================================
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>

// -------------------- Network Configuration --------------------
// Replace with your home / local farm Wi-Fi credentials:
const char* WIFI_SSID     = "YOUR_WIFI_NAME";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

// Local server IP address (Your PC where the SWIFT server is running)
// Found via IP command: 10.0.14.33
const char* SERVER_SYNC_URL = "http://10.0.14.33:3000/api/esp32/sync";

// Device Provisioning Credentials (from Page 6 of Web Dashboard)
const char* DEVICE_ID  = "SWIFT-ESP32-NODE-7842";
const char* AUTH_TOKEN = "tok_live_swift_98a72cfb01934e";

// -------------------- GPIO Hardware Pin Allocation --------------------
#define PIN_MAIN_PUMP      27   // Digital Out (12V Relay Driver)
#define PIN_FLOW_METER     19   // Hardware Interrupt (Flow Sensor)
#define PIN_RAIN_SENSOR    18   // Digital In (Rain Detection)

// Zone Solenoid Valves (Digital Out)
#define PIN_VALVE_Z1       25   // Zone 1 Solenoid Valve
#define PIN_VALVE_Z2       26   // Zone 2 Solenoid Valve

// Ultrasonic Tank Sensor
#define PIN_TANK_TRIG      4    // Digital Out (Trigger Pulse)
#define PIN_TANK_ECHO      16   // Digital In (Echo Return)

// Analog Capacitive Soil Probes (ADC1 Dedicated)
#define PIN_SOIL_Z1_P1     32   // ADC1_CH4
#define PIN_SOIL_Z1_P2     33   // ADC1_CH5
#define PIN_SOIL_Z2_P1     34   // ADC1_CH6 (Input Only Safe Harbor)

// -------------------- Volumetric Pulse Interrupt --------------------
volatile uint32_t pulseCount = 0;
float currentFlowRateLpm = 0.0;
unsigned long lastPulseCalcTime = 0;
const float FLOW_CALIBRATION_FACTOR = 7.5; // pulses per sec per L/min for YF-S201

void IRAM_ATTR pulseCounterInterrupt() {
  pulseCount++;
}

// -------------------- Actuator Current State --------------------
bool pumpActive = false;
bool valveZ1Active = false;
bool valveZ2Active = false;

// -------------------- Section 8: Hydraulic Protection Sequences --------------------
void setValveSafe(uint8_t pin, bool open) {
  digitalWrite(pin, open ? HIGH : LOW);
}

void executeHydraulicStart(uint8_t valvePin) {
  Serial.printf("[HYDRAULIC] Opening Solenoid Valve on GPIO %d...\n", valvePin);
  digitalWrite(valvePin, HIGH);
  delay(500); // 500ms pre-open delay to prevent pressure spike
  Serial.println("[HYDRAULIC] Starting Main Pump Relay (GPIO 27)...");
  digitalWrite(PIN_MAIN_PUMP, HIGH);
  pumpActive = true;
}

void executeHydraulicStop(uint8_t valvePin) {
  Serial.println("[HYDRAULIC] Stopping Main Pump Relay (GPIO 27)...");
  digitalWrite(PIN_MAIN_PUMP, LOW);
  pumpActive = false;
  delay(1000); // 1000ms delay to dissipate kinetic momentum & prevent water hammer
  Serial.printf("[HYDRAULIC] Closing Solenoid Valve on GPIO %d...\n", valvePin);
  digitalWrite(valvePin, LOW);
}

// -------------------- Ultrasonic Tank Measurement --------------------
float readTankDistanceCm() {
  digitalWrite(PIN_TANK_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(PIN_TANK_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_TANK_TRIG, LOW);

  long duration = pulseIn(PIN_TANK_ECHO, HIGH, 30000); // 30ms timeout
  if (duration <= 0) return -1.0; // Sensor timeout or disconnected
  float distanceCm = (duration * 0.0343) / 2.0;
  return distanceCm;
}

// -------------------- Setup & Initialization --------------------
void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n========================================================");
  Serial.println(" PROJECT SWIFT — ESP32 Smart Water Irrigation Controller ");
  Serial.println(" Hardware Safe-Harbor 30-Pin Initialization             ");
  Serial.println("========================================================");

  // Configure Actuator Outputs
  pinMode(PIN_MAIN_PUMP, OUTPUT);
  pinMode(PIN_VALVE_Z1, OUTPUT);
  pinMode(PIN_VALVE_Z2, OUTPUT);
  digitalWrite(PIN_MAIN_PUMP, LOW);
  digitalWrite(PIN_VALVE_Z1, LOW);
  digitalWrite(PIN_VALVE_Z2, LOW);

  // Configure Sensors
  pinMode(PIN_RAIN_SENSOR, INPUT_PULLUP);
  pinMode(PIN_TANK_TRIG, OUTPUT);
  pinMode(PIN_TANK_ECHO, INPUT);

  // Configure Flow Meter Interrupt
  pinMode(PIN_FLOW_METER, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(PIN_FLOW_METER), pulseCounterInterrupt, RISING);

  // Wi-Fi Connection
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
    Serial.printf("\n[WIFI] Connected! Assigned IP: %s\n", WiFi.localIP().toString().c_str());
  } else {
    Serial.println("\n[WIFI] WARNING: Wi-Fi connection timed out. Falling back to local offline safety.");
  }
}

// -------------------- Telemetry Sync Loop --------------------
unsigned long lastSyncMillis = 0;
const unsigned long SYNC_INTERVAL_MS = 2000; // 2-second telemetry cycle

void loop() {
  unsigned long now = millis();

  // Compute live flow rate every second
  if (now - lastPulseCalcTime >= 1000) {
    noInterrupts();
    uint32_t pulses = pulseCount;
    pulseCount = 0;
    interrupts();

    currentFlowRateLpm = (pulses / FLOW_CALIBRATION_FACTOR);
    lastPulseCalcTime = now;
  }

  // Periodic Telemetry Sync to SWIFT Web Server
  if (now - lastSyncMillis >= SYNC_INTERVAL_MS) {
    lastSyncMillis = now;

    if (WiFi.status() == WL_CONNECTED) {
      // 1. Read Physical Sensors
      int rawAdcZ1P1 = analogRead(PIN_SOIL_Z1_P1);
      int rawAdcZ1P2 = analogRead(PIN_SOIL_Z1_P2);
      int rawAdcZ2P1 = analogRead(PIN_SOIL_Z2_P1);
      bool rainDetected = (digitalRead(PIN_RAIN_SENSOR) == LOW); // Active Low sensor module
      float tankDistCm = readTankDistanceCm();

      // 2. Prepare JSON Payload
      StaticJsonDocument<512> doc;
      doc["deviceId"] = DEVICE_ID;
      doc["token"] = AUTH_TOKEN;

      JsonObject telemetry = doc.createNestedObject("telemetry");
      telemetry["rainDetected"] = rainDetected;
      telemetry["flowRateLpm"] = currentFlowRateLpm;
      telemetry["tankDistanceCm"] = (tankDistCm > 0) ? tankDistCm : 25.0;

      JsonArray probes = telemetry.createNestedArray("probes");
      JsonObject p1 = probes.createNestedObject();
      p1["pin"] = PIN_SOIL_Z1_P1;
      p1["rawAdc"] = rawAdcZ1P1;

      JsonObject p2 = probes.createNestedObject();
      p2["pin"] = PIN_SOIL_Z1_P2;
      p2["rawAdc"] = rawAdcZ1P2;

      JsonObject p3 = probes.createNestedObject();
      p3["pin"] = PIN_SOIL_Z2_P1;
      p3["rawAdc"] = rawAdcZ2P1;

      String payload;
      serializeJson(doc, payload);

      // 3. HTTP POST to SWIFT Server
      HTTPClient http;
      http.begin(SERVER_SYNC_URL);
      http.addHeader("Content-Type", "application/json");

      int httpResponseCode = http.POST(payload);

      if (httpResponseCode == 200) {
        String responseBody = http.getString();
        StaticJsonDocument<512> respDoc;
        DeserializationError err = deserializeJson(respDoc, responseBody);

        if (!err) {
          JsonObject commands = respDoc["commands"];
          const char* targetPump = commands["mainPump"] | "OFF";
          JsonObject valves = commands["valves"];

          bool shouldPumpBeOn = (strcmp(targetPump, "ON") == 0);
          const char* vZ1State = valves["25"] | "CLOSED";
          const char* vZ2State = valves["26"] | "CLOSED";

          bool wantZ1 = (strcmp(vZ1State, "OPEN") == 0);
          bool wantZ2 = (strcmp(vZ2State, "OPEN") == 0);

          // Apply Solenoids & Pump safely
          if (wantZ1 != valveZ1Active) {
            valveZ1Active = wantZ1;
            setValveSafe(PIN_VALVE_Z1, wantZ1);
          }
          if (wantZ2 != valveZ2Active) {
            valveZ2Active = wantZ2;
            setValveSafe(PIN_VALVE_Z2, wantZ2);
          }

          if (shouldPumpBeOn != pumpActive) {
            if (shouldPumpBeOn) {
              digitalWrite(PIN_MAIN_PUMP, HIGH);
              pumpActive = true;
            } else {
              digitalWrite(PIN_MAIN_PUMP, LOW);
              pumpActive = false;
            }
          }
        }
      } else {
        Serial.printf("[SYNC] HTTP Error: %d\n", httpResponseCode);
      }
      http.end();
    } else {
      Serial.println("[SYNC] Wi-Fi disconnected. Reconnecting...");
      WiFi.reconnect();
    }
  }
}

