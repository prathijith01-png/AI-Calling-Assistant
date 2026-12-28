export const voiceModes = ["friendly", "professional"] as const;
export type VoiceMode = (typeof voiceModes)[number];

export const callStatuses = [
  "incoming",
  "connecting",
  "listening",
  "speaking",
  "completed",
  "declined",
  "missed",
] as const;
export type CallStatus = (typeof callStatuses)[number];

export type TranscriptSpeaker = "caller" | "assistant";
export type ProviderMode = "mock" | "real";

export interface AssistantSettings {
  assistantName: string;
  introduction: string;
  customInstructions: string;
  voiceMode: VoiceMode;
  voiceId: string;
  updatedAt: string;
}

export interface VoiceOption {
  id: string;
  name: string;
  language: string;
  gender: "female" | "male" | "neutral";
  mock: boolean;
}

export interface TranscriptEntry {
  id: number;
  speaker: TranscriptSpeaker;
  text: string;
  occurredAt: string;
}

export interface CallSummary {
  id: string;
  callerName: string;
  callerNumber: string | null;
  status: CallStatus;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
  isMock: boolean;
}

export interface CallRecord extends CallSummary {
  transcript: TranscriptEntry[];
}

export interface CallPage {
  items: CallSummary[];
  page: number;
  limit: number;
  total: number;
}

export interface AssistantSettingsInput {
  assistantName: string;
  introduction: string;
  customInstructions: string;
  voiceMode: VoiceMode;
  voiceId: string;
}

export interface TranscriptInput {
  speaker: TranscriptSpeaker;
  text: string;
  occurredAt?: string;
}

export function isActiveCallStatus(status: CallStatus): boolean {
  return status === "incoming" || status === "connecting" || status === "listening" || status === "speaking";
}
