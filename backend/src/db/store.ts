import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import type {
  AssistantSettings,
  AssistantSettingsInput,
  CallPage,
  CallRecord,
  CallStatus,
  CallSummary,
  TranscriptEntry,
  TranscriptInput,
  TranscriptSpeaker,
  VoiceMode,
} from "../domain.js";

type Row = Record<string, SQLOutputValue>;

const defaultSettings: AssistantSettingsInput = {
  assistantName: "Chinthamani",
  introduction: "Hi, thanks for calling. I’m Chinthamani, your virtual assistant. How can I help you today?",
  customInstructions: "Be warm and concise. Ask one question at a time, and make sure the caller feels heard.",
  voiceMode: "friendly",
  voiceId: "olivia",
};

function text(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== "string") throw new Error(`Database column ${key} must contain text.`);
  return value;
}

function nullableText(row: Row, key: string): string | null {
  const value = row[key];
  if (value === null) return null;
  if (typeof value !== "string") throw new Error(`Database column ${key} must contain text or null.`);
  return value;
}

function number(row: Row, key: string): number {
  const value = row[key];
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  throw new Error(`Database column ${key} must contain a number.`);
}

function nullableNumber(row: Row, key: string): number | null {
  const value = row[key];
  if (value === null) return null;
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  throw new Error(`Database column ${key} must contain a number or null.`);
}

function voiceMode(value: string): VoiceMode {
  if (value === "friendly" || value === "professional") return value;
  throw new Error("Database contains an unsupported voice mode.");
}

function callStatus(value: string): CallStatus {
  if (
    value === "incoming" ||
    value === "connecting" ||
    value === "listening" ||
    value === "speaking" ||
    value === "completed" ||
    value === "declined" ||
    value === "missed"
  ) {
    return value;
  }
  throw new Error("Database contains an unsupported call status.");
}

function transcriptSpeaker(value: string): TranscriptSpeaker {
  if (value === "caller" || value === "assistant") return value;
  throw new Error("Database contains an unsupported transcript speaker.");
}

function settingsFromRow(row: Row): AssistantSettings {
  return {
    assistantName: text(row, "assistant_name"),
    introduction: text(row, "introduction"),
    customInstructions: text(row, "custom_instructions"),
    voiceMode: voiceMode(text(row, "voice_mode")),
    voiceId: text(row, "voice_id"),
    updatedAt: text(row, "updated_at"),
  };
}

function summaryFromRow(row: Row): CallSummary {
  return {
    id: text(row, "id"),
    callerName: text(row, "caller_name"),
    callerNumber: nullableText(row, "caller_number"),
    status: callStatus(text(row, "status")),
    startedAt: text(row, "started_at"),
    endedAt: nullableText(row, "ended_at"),
    durationSeconds: nullableNumber(row, "duration_seconds"),
    isMock: number(row, "is_mock") === 1,
  };
}

export class SqliteStore {
  private readonly database: DatabaseSync;

  constructor(filename: string) {
    if (filename !== ":memory:") mkdirSync(dirname(filename), { recursive: true });
    this.database = new DatabaseSync(filename);
    this.database.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    if (filename !== ":memory:") this.database.exec("PRAGMA journal_mode = WAL;");
    this.initialize();
  }

  private initialize(): void {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS assistant_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        assistant_name TEXT NOT NULL,
        introduction TEXT NOT NULL,
        custom_instructions TEXT NOT NULL,
        voice_mode TEXT NOT NULL CHECK (voice_mode IN ('friendly', 'professional')),
        voice_id TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS calls (
        id TEXT PRIMARY KEY,
        provider_call_id TEXT UNIQUE,
        caller_name TEXT NOT NULL,
        caller_number TEXT,
        status TEXT NOT NULL CHECK (status IN ('incoming', 'connecting', 'listening', 'speaking', 'completed', 'declined', 'missed')),
        started_at TEXT NOT NULL,
        ended_at TEXT,
        duration_seconds INTEGER,
        is_mock INTEGER NOT NULL CHECK (is_mock IN (0, 1))
      );

      CREATE INDEX IF NOT EXISTS calls_started_at_idx ON calls(started_at DESC);
      CREATE INDEX IF NOT EXISTS calls_active_status_idx ON calls(status, started_at DESC);

      CREATE TABLE IF NOT EXISTS call_transcripts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        call_id TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
        speaker TEXT NOT NULL CHECK (speaker IN ('caller', 'assistant')),
        text TEXT NOT NULL,
        occurred_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS call_transcripts_call_idx ON call_transcripts(call_id, id);

      CREATE TABLE IF NOT EXISTS webhook_events (
        event_id TEXT PRIMARY KEY,
        provider_call_id TEXT NOT NULL,
        processed_at TEXT NOT NULL
      );
    `);

    const exists = this.database.prepare("SELECT id FROM assistant_settings WHERE id = 1").get();
    if (!exists) this.saveSettings(defaultSettings);
  }

  getSettings(): AssistantSettings {
    const row = this.database.prepare("SELECT * FROM assistant_settings WHERE id = 1").get();
    if (!row) throw new Error("Assistant settings are missing from the database.");
    return settingsFromRow(row);
  }

  saveSettings(input: AssistantSettingsInput): AssistantSettings {
    const updatedAt = new Date().toISOString();
    this.database.prepare(`
      INSERT INTO assistant_settings (id, assistant_name, introduction, custom_instructions, voice_mode, voice_id, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        assistant_name = excluded.assistant_name,
        introduction = excluded.introduction,
        custom_instructions = excluded.custom_instructions,
        voice_mode = excluded.voice_mode,
        voice_id = excluded.voice_id,
        updated_at = excluded.updated_at
    `).run(
      input.assistantName,
      input.introduction,
      input.customInstructions,
      input.voiceMode,
      input.voiceId,
      updatedAt,
    );
    return this.getSettings();
  }

  createCall(input: {
    providerCallId?: string;
    callerName: string;
    callerNumber?: string | null;
    isMock: boolean;
  }): CallRecord {
    const id = randomUUID();
    const startedAt = new Date().toISOString();
    this.database.prepare(`
      INSERT INTO calls (id, provider_call_id, caller_name, caller_number, status, started_at, ended_at, duration_seconds, is_mock)
      VALUES (?, ?, ?, ?, 'incoming', ?, NULL, NULL, ?)
    `).run(
      id,
      input.providerCallId ?? null,
      input.callerName,
      input.callerNumber ?? null,
      startedAt,
      input.isMock ? 1 : 0,
    );
    const call = this.getCall(id);
    if (!call) throw new Error("Created call could not be read back from the database.");
    return call;
  }

  findCallByProviderId(providerCallId: string): CallRecord | null {
    const row = this.database.prepare("SELECT id FROM calls WHERE provider_call_id = ?").get(providerCallId);
    return row ? this.getCall(text(row, "id")) : null;
  }

  getProviderCallId(id: string): string | null {
    const row = this.database.prepare("SELECT provider_call_id FROM calls WHERE id = ?").get(id);
    return row ? nullableText(row, "provider_call_id") : null;
  }

  getCall(id: string): CallRecord | null {
    const row = this.database.prepare("SELECT * FROM calls WHERE id = ?").get(id);
    if (!row) return null;
    const transcriptRows = this.database.prepare(
      "SELECT id, speaker, text, occurred_at FROM call_transcripts WHERE call_id = ? ORDER BY id",
    ).all(id);
    const transcript: TranscriptEntry[] = transcriptRows.map((entry) => ({
      id: number(entry, "id"),
      speaker: transcriptSpeaker(text(entry, "speaker")),
      text: text(entry, "text"),
      occurredAt: text(entry, "occurred_at"),
    }));
    return { ...summaryFromRow(row), transcript };
  }

  getActiveCall(): CallRecord | null {
    const row = this.database.prepare(`
      SELECT * FROM calls
      WHERE status IN ('incoming', 'connecting', 'listening', 'speaking')
      ORDER BY started_at DESC
      LIMIT 1
    `).get();
    return row ? this.getCall(text(row, "id")) : null;
  }

  listCalls(page: number, limit: number): CallPage {
    const offset = (page - 1) * limit;
    const items = this.database.prepare(`
      SELECT * FROM calls ORDER BY started_at DESC LIMIT ? OFFSET ?
    `).all(limit, offset).map(summaryFromRow);
    const countRow = this.database.prepare("SELECT COUNT(*) AS total FROM calls").get();
    if (!countRow) throw new Error("Unable to count calls.");
    return { items, page, limit, total: number(countRow, "total") };
  }

  updateCallStatus(id: string, status: CallStatus): CallRecord | null {
    const current = this.getCall(id);
    if (!current) return null;

    const terminal = status === "completed" || status === "declined" || status === "missed";
    const endedAt = terminal ? new Date().toISOString() : null;
    const durationSeconds = endedAt
      ? Math.max(0, Math.floor((Date.parse(endedAt) - Date.parse(current.startedAt)) / 1000))
      : null;
    this.database.prepare(`
      UPDATE calls
      SET status = ?, ended_at = COALESCE(?, ended_at), duration_seconds = COALESCE(?, duration_seconds)
      WHERE id = ?
    `).run(status, endedAt, durationSeconds, id);
    return this.getCall(id);
  }

  appendTranscript(callId: string, input: TranscriptInput): CallRecord | null {
    if (!this.getCall(callId)) return null;
    this.database.prepare(`
      INSERT INTO call_transcripts (call_id, speaker, text, occurred_at)
      VALUES (?, ?, ?, ?)
    `).run(callId, input.speaker, input.text, input.occurredAt ?? new Date().toISOString());
    return this.getCall(callId);
  }

  claimWebhookEvent(eventId: string, providerCallId: string): boolean {
    const result = this.database.prepare(`
      INSERT OR IGNORE INTO webhook_events (event_id, provider_call_id, processed_at)
      VALUES (?, ?, ?)
    `).run(eventId, providerCallId, new Date().toISOString());
    return Number(result.changes) === 1;
  }

  checkConnection(): void {
    const result = this.database.prepare("SELECT 1 AS ready").get();
    if (!result || number(result, "ready") !== 1) throw new Error("SQLite health check failed.");
  }

  close(): void {
    this.database.close();
  }
}
