import dns from 'node:dns';
dns.setServers(['8.8.8.8', '1.1.1.1']);
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Collection, Db, MongoClient } from 'mongodb';
import {
  AiChatMessage,
  AlertItem,
  HardwareSettings,
  MongoStatusInfo,
  PersistedFaultState,
  TelemetryHistoryPoint,
  ZoneConfig,
} from './src/types/swift';
import {
  DEFAULT_FAULT_STATE,
  DEFAULT_HARDWARE_SETTINGS,
  DEFAULT_ZONES,
} from './src/utils/defaults';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface PersistedSettingsDoc {
  _id: string;
  hardwareSettings: HardwareSettings;
  zones: ZoneConfig[];
  simulationMode: boolean;
  faults: PersistedFaultState;
  updatedAt: string;
}

interface FallbackStoreData {
  settings: PersistedSettingsDoc;
  history: TelemetryHistoryPoint[];
  alerts: AlertItem[];
  aiChats: AiChatMessage[];
}

const SETTINGS_DOC_ID = 'swift_config';
const DB_NAME = 'swift_irrigation';
const DEFAULT_FALLBACK_FILE = path.resolve(__dirname, 'swift_state_fallback.json');
const LEGACY_TANK_FILE = path.resolve(__dirname, 'tank_settings.json');

let mongoClient: MongoClient | null = null;
let mongoDb: Db | null = null;
let settingsCol: Collection<PersistedSettingsDoc> | null = null;
let historyCol: Collection<TelemetryHistoryPoint> | null = null;
let alertsCol: Collection<AlertItem & { _id?: any }> | null = null;
let aiChatsCol: Collection<AiChatMessage & { _id?: any }> | null = null;

let fallbackFilePath = DEFAULT_FALLBACK_FILE;

let mongoStatus: MongoStatusInfo = {
  connected: false,
  configured: false,
  dbStatus: 'local',
  database: DB_NAME,
  lastError: null,
};

function cloneDefaults(): PersistedSettingsDoc {
  return {
    _id: SETTINGS_DOC_ID,
    hardwareSettings: JSON.parse(JSON.stringify(DEFAULT_HARDWARE_SETTINGS)),
    zones: JSON.parse(JSON.stringify(DEFAULT_ZONES)),
    simulationMode: false,
    faults: { ...DEFAULT_FAULT_STATE },
    updatedAt: new Date().toISOString(),
  };
}

function migrateLegacyTankFile(base: PersistedSettingsDoc): PersistedSettingsDoc {
  try {
    if (fs.existsSync(LEGACY_TANK_FILE)) {
      const raw = fs.readFileSync(LEGACY_TANK_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.emptyDistanceCm === 'number') {
        base.hardwareSettings = {
          ...base.hardwareSettings,
          ...parsed,
        };
      }
    }
  } catch (err) {
    console.warn('[DB] Legacy tank_settings.json read skipped:', err);
  }
  return base;
}

let inMemoryFallback: FallbackStoreData = {
  settings: migrateLegacyTankFile(cloneDefaults()),
  history: [],
  alerts: [],
  aiChats: [],
};

function loadFallbackFromDisk(): FallbackStoreData {
  try {
    if (fs.existsSync(fallbackFilePath)) {
      const raw = fs.readFileSync(fallbackFilePath, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && parsed.settings) {
        return {
          settings: normalizeSettingsDoc(parsed.settings),
          history: Array.isArray(parsed.history) ? parsed.history.slice(0, 500) : [],
          alerts: Array.isArray(parsed.alerts) ? parsed.alerts.slice(0, 500) : [],
          aiChats: Array.isArray(parsed.aiChats) ? parsed.aiChats.slice(0, 200) : [],
        };
      }
    }
  } catch (err) {
    console.warn('[DB] Failed to load fallback state file:', err);
  }
  return {
    settings: migrateLegacyTankFile(cloneDefaults()),
    history: [],
    alerts: [],
    aiChats: [],
  };
}

function saveFallbackToDisk() {
  try {
    fs.writeFileSync(fallbackFilePath, JSON.stringify(inMemoryFallback, null, 2), 'utf-8');
  } catch (err) {
    console.warn('[DB] Failed to write fallback state file:', err);
  }
}

export function normalizeSettingsDoc(doc: Partial<PersistedSettingsDoc> | null | undefined): PersistedSettingsDoc {
  const defaults = cloneDefaults();
  if (!doc) return defaults;

  const mergedHw: HardwareSettings = {
    ...defaults.hardwareSettings,
    ...(doc.hardwareSettings || {}),
    lowFlowCutoffEnabled:
      doc.hardwareSettings?.lowFlowCutoffEnabled ?? defaults.hardwareSettings.lowFlowCutoffEnabled,
    loggingPaused:
      doc.hardwareSettings?.loggingPaused ?? defaults.hardwareSettings.loggingPaused,
    loggingIntervalSec: Math.max(
      1,
      Number(doc.hardwareSettings?.loggingIntervalSec ?? defaults.hardwareSettings.loggingIntervalSec ?? 5)
    ),
    userBlockedPins: Array.isArray(doc.hardwareSettings?.userBlockedPins)
      ? doc.hardwareSettings.userBlockedPins
      : defaults.hardwareSettings.userBlockedPins,
  };

  const zones: ZoneConfig[] =
    Array.isArray(doc.zones) && doc.zones.length > 0 ? doc.zones : defaults.zones;

  const faults: PersistedFaultState = {
    ...DEFAULT_FAULT_STATE,
    ...(doc.faults || {}),
  };

  return {
    _id: SETTINGS_DOC_ID,
    hardwareSettings: mergedHw,
    zones,
    simulationMode: Boolean(doc.simulationMode),
    faults,
    updatedAt: doc.updatedAt || new Date().toISOString(),
  };
}

export interface InitDatabaseOptions {
  uri?: string;
  fallbackPath?: string;
  skipMongoConnect?: boolean;
}

export async function initDatabase(options?: InitDatabaseOptions): Promise<MongoStatusInfo> {
  if (options?.fallbackPath) {
    fallbackFilePath = options.fallbackPath;
  } else {
    fallbackFilePath = DEFAULT_FALLBACK_FILE;
  }

  inMemoryFallback = loadFallbackFromDisk();

  const uri = (options?.uri ?? process.env.MONGODB_URI ?? '').trim();
  if (!uri || options?.skipMongoConnect) {
    mongoClient = null;
    mongoDb = null;
    settingsCol = null;
    historyCol = null;
    alertsCol = null;
    aiChatsCol = null;
    mongoStatus = {
      connected: false,
      configured: Boolean(uri),
      dbStatus: 'local',
      database: DB_NAME,
      lastError: uri ? 'MongoDB connection skipped' : 'MONGODB_URI not set in .env (using local fallback)',
    };
    console.warn(`[DB] ${mongoStatus.lastError}`);
    saveFallbackToDisk();
    return mongoStatus;
  }

  try {
    mongoClient = new MongoClient(uri, {
      serverSelectionTimeoutMS: 5000,
    });
    await mongoClient.connect();
    mongoDb = mongoClient.db(DB_NAME);

    settingsCol = mongoDb.collection<PersistedSettingsDoc>('settings');
    historyCol = mongoDb.collection<TelemetryHistoryPoint>('history');
    alertsCol = mongoDb.collection<AlertItem & { _id?: any }>('alerts');
    aiChatsCol = mongoDb.collection<AiChatMessage & { _id?: any }>('ai_chats');

    // Create indexes cleanly
    await historyCol.createIndex({ timestamp: -1 });
    await alertsCol.createIndex({ createdAtMs: -1 });
    await alertsCol.createIndex({ id: 1, active: 1 });
    await aiChatsCol.createIndex({ timestampMs: 1 });

    // Load or seed the single settings document
    const existingSettings = await settingsCol.findOne({ _id: SETTINGS_DOC_ID });
    if (existingSettings) {
      inMemoryFallback.settings = normalizeSettingsDoc(existingSettings);
    } else {
      inMemoryFallback.settings = normalizeSettingsDoc(inMemoryFallback.settings);
      await settingsCol.replaceOne(
        { _id: SETTINGS_DOC_ID },
        inMemoryFallback.settings,
        { upsert: true }
      );
    }

    const recentHistory = await historyCol
      .find({}, { projection: { _id: 0 } })
      .sort({ timestamp: -1 })
      .limit(200)
      .toArray();
    inMemoryFallback.history = recentHistory;

    const existingAlerts = await alertsCol
      .find({}, { projection: { _id: 0 } })
      .sort({ createdAtMs: -1 })
      .limit(200)
      .toArray();
    inMemoryFallback.alerts = existingAlerts;

    const existingChats = await aiChatsCol
      .find({}, { projection: { _id: 0 } })
      .sort({ timestampMs: 1 })
      .limit(200)
      .toArray();
    inMemoryFallback.aiChats = existingChats;

    mongoStatus = {
      connected: true,
      configured: true,
      dbStatus: 'atlas',
      database: DB_NAME,
      lastError: null,
    };
    console.log('✅ MongoDB Atlas Connected (swift_irrigation)');
    saveFallbackToDisk();
  } catch (err: any) {
    console.error('❌ MongoDB Atlas Connection Error:', err?.message || err);
    mongoClient = null;
    mongoDb = null;
    settingsCol = null;
    historyCol = null;
    alertsCol = null;
    aiChatsCol = null;
    mongoStatus = {
      connected: false,
      configured: true,
      dbStatus: 'local',
      database: DB_NAME,
      lastError: err?.message || 'Failed to connect to MongoDB Atlas',
    };
  }

  return mongoStatus;
}

export function getMongoStatus(): MongoStatusInfo {
  return { ...mongoStatus };
}

export function getPersistedSettings(): PersistedSettingsDoc {
  return inMemoryFallback.settings;
}

export async function upsertSettings(patch: {
  hardwareSettings?: Partial<HardwareSettings>;
  zones?: ZoneConfig[];
  zone?: ZoneConfig;
  simulationMode?: boolean;
  faults?: Partial<PersistedFaultState>;
}): Promise<PersistedSettingsDoc> {
  const current = inMemoryFallback.settings;

  let nextZones = current.zones;
  if (Array.isArray(patch.zones)) {
    nextZones = patch.zones;
  } else if (patch.zone) {
    const idx = current.zones.findIndex(z => z.id === patch.zone!.id);
    if (idx >= 0) {
      nextZones = [...current.zones];
      nextZones[idx] = patch.zone;
    } else {
      nextZones = [...current.zones, patch.zone];
    }
  }

  const nextHw: HardwareSettings = patch.hardwareSettings
    ? {
        ...current.hardwareSettings,
        ...patch.hardwareSettings,
        loggingIntervalSec: Math.max(
          1,
          Number(
            patch.hardwareSettings.loggingIntervalSec ??
              current.hardwareSettings.loggingIntervalSec ??
              5
          )
        ),
        lowFlowCutoffThresholdLpm: Math.max(
          0,
          Number(
            patch.hardwareSettings.lowFlowCutoffThresholdLpm ??
              current.hardwareSettings.lowFlowCutoffThresholdLpm ??
              0.8
          )
        ),
      }
    : current.hardwareSettings;

  const nextFaults: PersistedFaultState = patch.faults
    ? { ...current.faults, ...patch.faults }
    : current.faults;

  const nextDoc: PersistedSettingsDoc = normalizeSettingsDoc({
    _id: SETTINGS_DOC_ID,
    hardwareSettings: nextHw,
    zones: nextZones,
    simulationMode:
      patch.simulationMode !== undefined ? Boolean(patch.simulationMode) : current.simulationMode,
    faults: nextFaults,
    updatedAt: new Date().toISOString(),
  });

  inMemoryFallback.settings = nextDoc;
  saveFallbackToDisk();

  // Keep legacy tank_settings.json synced for full backwards compatibility
  try {
    fs.writeFileSync(
      LEGACY_TANK_FILE,
      JSON.stringify(
        {
          emptyDistanceCm: nextHw.emptyDistanceCm,
          fullDistanceCm: nextHw.fullDistanceCm,
          tankCapacityLiters: nextHw.tankCapacityLiters,
          lowLevelDelayEnabled: nextHw.lowLevelDelayEnabled,
          lowLevelDelaySeconds: nextHw.lowLevelDelaySeconds,
          fullLevelDelayEnabled: nextHw.fullLevelDelayEnabled,
          fullLevelDelaySeconds: nextHw.fullLevelDelaySeconds,
          ultrasonicTrigPin: nextHw.ultrasonicTrigPin,
          ultrasonicEchoPin: nextHw.ultrasonicEchoPin,
          refillMotorPin: nextHw.refillMotorPin,
          refillWatchdogEnabled: nextHw.refillWatchdogEnabled,
          refillWatchdogMinGainPct: nextHw.refillWatchdogMinGainPct,
          refillWatchdogTimeoutMinutes: nextHw.refillWatchdogTimeoutMinutes,
        },
        null,
        2
      ),
      'utf-8'
    );
  } catch {}

  if (settingsCol) {
    try {
      await settingsCol.replaceOne({ _id: SETTINGS_DOC_ID }, nextDoc, { upsert: true });
    } catch (err) {
      console.error('[DB] Failed to upsert settings to MongoDB:', err);
    }
  }

  return nextDoc;
}

export async function appendHistoryRecord(record: TelemetryHistoryPoint): Promise<TelemetryHistoryPoint> {
  const cleanRecord: TelemetryHistoryPoint = {
    ...record,
    id: record.id || `hist-${record.timestamp}`,
  };

  inMemoryFallback.history = [cleanRecord, ...inMemoryFallback.history].slice(0, 500);
  saveFallbackToDisk();

  if (historyCol) {
    try {
      await historyCol.insertOne({ ...cleanRecord });
    } catch (err) {
      console.error('[DB] Failed to insert history record into MongoDB:', err);
    }
  }

  return cleanRecord;
}

export async function getRecentHistory(limit = 200): Promise<TelemetryHistoryPoint[]> {
  return queryHistory({ limit });
}

export async function queryHistory(opts?: {
  fromMs?: number;
  toMs?: number;
  zoneId?: string;
  limit?: number;
}): Promise<TelemetryHistoryPoint[]> {
  const limit = Math.max(1, Math.min(5000, opts?.limit ?? 200));
  const fromMs = opts?.fromMs;
  const toMs = opts?.toMs;
  const zoneId = opts?.zoneId && opts.zoneId !== 'ALL' ? opts.zoneId : undefined;

  if (historyCol) {
    try {
      const filter: any = {};
      if (fromMs !== undefined || toMs !== undefined) {
        filter.timestamp = {};
        if (fromMs !== undefined) filter.timestamp.$gte = fromMs;
        if (toMs !== undefined) filter.timestamp.$lte = toMs;
      }
      if (zoneId) {
        filter['zones.id'] = zoneId;
      }
      const docs = await historyCol
        .find(filter, { projection: { _id: 0 } })
        .sort({ timestamp: -1 })
        .limit(limit)
        .toArray();
      if (!fromMs && !toMs && !zoneId && limit >= 200) {
        inMemoryFallback.history = docs;
      }
      return docs;
    } catch (err) {
      console.error('[DB] Failed to query history from MongoDB:', err);
    }
  }

  return inMemoryFallback.history
    .filter(item => {
      if (fromMs !== undefined && item.timestamp < fromMs) return false;
      if (toMs !== undefined && item.timestamp > toMs) return false;
      if (zoneId && !item.zones?.some(z => z.id === zoneId)) return false;
      return true;
    })
    .slice(0, limit);
}

export async function deleteHistoryByRange(
  fromMs: number,
  toMs: number
): Promise<{ deletedCount: number }> {
  const beforeLen = inMemoryFallback.history.length;
  inMemoryFallback.history = inMemoryFallback.history.filter(
    item => item.timestamp < fromMs || item.timestamp > toMs
  );
  let deletedCount = beforeLen - inMemoryFallback.history.length;
  saveFallbackToDisk();

  if (historyCol) {
    try {
      const res = await historyCol.deleteMany({
        timestamp: { $gte: fromMs, $lte: toMs },
      });
      deletedCount = res.deletedCount ?? deletedCount;
    } catch (err) {
      console.error('[DB] Failed to delete history range from MongoDB:', err);
    }
  }

  return { deletedCount };
}

export async function deleteAllHistory(): Promise<{ deletedCount: number }> {
  let deletedCount = inMemoryFallback.history.length;
  inMemoryFallback.history = [];
  saveFallbackToDisk();

  if (historyCol) {
    try {
      const res = await historyCol.deleteMany({});
      deletedCount = res.deletedCount ?? deletedCount;
    } catch (err) {
      console.error('[DB] Failed to clear history collection in MongoDB:', err);
    }
  }

  return { deletedCount };
}

export function getCachedAlerts(): AlertItem[] {
  return inMemoryFallback.alerts;
}

export async function getAlertsFromDb(limit = 200): Promise<AlertItem[]> {
  if (alertsCol) {
    try {
      const docs = await alertsCol
        .find({}, { projection: { _id: 0 } })
        .sort({ createdAtMs: -1 })
        .limit(limit)
        .toArray();
      inMemoryFallback.alerts = docs;
      return docs;
    } catch (err) {
      console.error('[DB] Failed to fetch alerts from MongoDB:', err);
    }
  }
  return inMemoryFallback.alerts.slice(0, limit);
}

// Latched fault IDs remain active until explicitly cleared via /api/faults/reset
const LATCHED_ALERT_IDS = new Set(['alt-low-flow-cutoff', 'alt-refill-watchdog-fault']);

export async function syncSystemAlertsToDb(activeEvaluatedAlerts: AlertItem[]): Promise<AlertItem[]> {
  const now = Date.now();
  const formattedTime = new Date(now).toLocaleTimeString();
  const activeIds = new Set(activeEvaluatedAlerts.map(a => a.id));
  let changed = false;

  const updatedAlerts = [...inMemoryFallback.alerts];

  // 1. Auto-resolve transient non-latched alerts if condition cleared
  for (let i = 0; i < updatedAlerts.length; i++) {
    const a = updatedAlerts[i];
    const isLatched = LATCHED_ALERT_IDS.has(a.id) || a.id.startsWith('alt-wd-');
    if (a.active && !isLatched && !activeIds.has(a.id)) {
      updatedAlerts[i] = {
        ...a,
        active: false,
        resolvedAt: `Auto-Cleared (${formattedTime})`,
        resolvedAtMs: now,
      };
      changed = true;
      if (alertsCol) {
        try {
          await alertsCol.updateMany(
            { id: a.id, active: true },
            {
              $set: {
                active: false,
                resolvedAt: updatedAlerts[i].resolvedAt,
                resolvedAtMs: now,
              },
            }
          );
        } catch (err) {
          console.error('[DB] Failed to auto-resolve transient alert:', err);
        }
      }
    }
  }

  // 2. Upsert active alerts (keep 1 active document per alert.id)
  for (const incoming of activeEvaluatedAlerts) {
    const existingIdx = updatedAlerts.findIndex(a => a.id === incoming.id && a.active);
    if (existingIdx >= 0) {
      const existing = updatedAlerts[existingIdx];
      if (existing.description !== incoming.description || existing.title !== incoming.title) {
        updatedAlerts[existingIdx] = {
          ...existing,
          title: incoming.title,
          description: incoming.description,
          severity: incoming.severity,
        };
        changed = true;
        if (alertsCol) {
          try {
            await alertsCol.updateOne(
              { id: incoming.id, active: true },
              {
                $set: {
                  title: incoming.title,
                  description: incoming.description,
                  severity: incoming.severity,
                },
              }
            );
          } catch {}
        }
      }
    } else {
      const newAlert: AlertItem = {
        ...incoming,
        timestamp: incoming.timestamp === 'Just now' ? formattedTime : incoming.timestamp,
        active: true,
        createdAtMs: now,
      };
      updatedAlerts.unshift(newAlert);
      changed = true;
      if (alertsCol) {
        try {
          await alertsCol.insertOne({ ...newAlert });
        } catch (err) {
          console.error('[DB] Failed to insert alert:', err);
        }
      }
    }
  }

  if (changed) {
    inMemoryFallback.alerts = updatedAlerts.slice(0, 500);
    saveFallbackToDisk();
  }

  return inMemoryFallback.alerts;
}

export async function resolveAlertsInDb(filter: {
  alertId?: string;
  zoneId?: string;
  severity?: string;
  resolvedLabel?: string;
}): Promise<AlertItem[]> {
  const now = Date.now();
  const label = filter.resolvedLabel || `Reset (${new Date(now).toLocaleTimeString()})`;

  inMemoryFallback.alerts = inMemoryFallback.alerts.map(a => {
    if (!a.active) return a;
    if (filter.alertId && a.id !== filter.alertId) return a;
    if (filter.zoneId && a.zoneId !== filter.zoneId) return a;
    if (filter.severity && a.severity !== filter.severity) return a;
    return {
      ...a,
      active: false,
      resolvedAt: label,
      resolvedAtMs: now,
    };
  });
  saveFallbackToDisk();

  if (alertsCol) {
    try {
      const mongoFilter: any = { active: true };
      if (filter.alertId) mongoFilter.id = filter.alertId;
      if (filter.zoneId) mongoFilter.zoneId = filter.zoneId;
      if (filter.severity) mongoFilter.severity = filter.severity;
      await alertsCol.updateMany(mongoFilter, {
        $set: { active: false, resolvedAt: label, resolvedAtMs: now },
      });
    } catch (err) {
      console.error('[DB] Failed to resolve alerts in MongoDB:', err);
    }
  }

  return inMemoryFallback.alerts;
}

export async function getAiChatsFromDb(limit = 200): Promise<AiChatMessage[]> {
  if (aiChatsCol) {
    try {
      const docs = await aiChatsCol
        .find({}, { projection: { _id: 0 } })
        .sort({ timestampMs: 1 })
        .limit(limit)
        .toArray();
      inMemoryFallback.aiChats = docs;
      return docs;
    } catch (err) {
      console.error('[DB] Failed to fetch ai_chats from MongoDB:', err);
    }
  }
  return inMemoryFallback.aiChats.slice(-limit);
}

export async function appendAiChatMessages(messages: AiChatMessage[]): Promise<AiChatMessage[]> {
  if (!messages.length) return inMemoryFallback.aiChats;
  inMemoryFallback.aiChats = [...inMemoryFallback.aiChats, ...messages].slice(-200);
  saveFallbackToDisk();

  if (aiChatsCol) {
    try {
      await aiChatsCol.insertMany(messages.map(m => ({ ...m })));
    } catch (err) {
      console.error('[DB] Failed to insert ai_chats into MongoDB:', err);
    }
  }

  return inMemoryFallback.aiChats;
}

export async function clearAiChatsInDb(): Promise<void> {
  inMemoryFallback.aiChats = [];
  saveFallbackToDisk();

  if (aiChatsCol) {
    try {
      await aiChatsCol.deleteMany({});
    } catch (err) {
      console.error('[DB] Failed to clear ai_chats in MongoDB:', err);
    }
  }
}

export async function closeDatabase(): Promise<void> {
  if (mongoClient) {
    await mongoClient.close();
    mongoClient = null;
    mongoDb = null;
    settingsCol = null;
    historyCol = null;
    alertsCol = null;
    aiChatsCol = null;
    mongoStatus.connected = false;
    mongoStatus.dbStatus = 'local';
  }
}
