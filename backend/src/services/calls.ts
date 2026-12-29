import type {
  CallRecord,
  CallStatus,
  TranscriptInput,
} from "../domain.js";
import { isActiveCallStatus } from "../domain.js";
import { HttpError } from "../errors.js";
import type { SqliteStore } from "../db/store.js";
import type { CallEventBus } from "../realtime/events.js";
import type { SpeechToTextProvider } from "../providers/speech-to-text.js";
import type { TelephonyProvider } from "../providers/telephony.js";
import type { TextToSpeechProvider } from "../providers/text-to-speech.js";

const transitions: Record<CallStatus, readonly CallStatus[]> = {
  incoming: ["connecting", "listening", "declined", "missed", "completed"],
  connecting: ["listening", "speaking", "completed", "missed"],
  listening: ["speaking", "completed", "missed"],
  speaking: ["listening", "completed", "missed"],
  completed: [],
  declined: [],
  missed: [],
};

export interface CallServiceDependencies {
  store: SqliteStore;
  events: CallEventBus;
  telephony: TelephonyProvider;
  speechToText: SpeechToTextProvider;
  textToSpeech: TextToSpeechProvider;
  mockMode: boolean;
}

export class CallService {
  constructor(private readonly dependencies: CallServiceDependencies) {}

  async createMockCall(): Promise<CallRecord> {
    const { store, telephony, events, mockMode } = this.dependencies;
    if (
      !mockMode ||
      telephony.mode !== "mock"
    ) {
      throw new HttpError(404, "NOT_FOUND", "Mock calls are disabled.");
    }
    if (store.getActiveCall()) {
      throw new HttpError(409, "ACTIVE_CALL_EXISTS", "End the active call before starting another demo.");
    }

    const incoming = await telephony.createDemoCall();
    const call = store.createCall({ ...incoming, isMock: true });
    events.publishCall(call);
    return call;
  }

  async attend(id: string): Promise<CallRecord> {
    const { store, telephony, events } = this.dependencies;
    const current = this.requireCall(id);
    this.requireMockCall(current);
    if (current.status !== "incoming") {
      throw new HttpError(409, "INVALID_CALL_STATE", "Only incoming calls can be answered.");
    }

    const providerCallId = store.getProviderCallId(current.id) ?? current.id;
    const status = await telephony.answerCall(providerCallId);
    const updated = this.updateStatus(current, status);
    const settings = store.getSettings();
    const withTranscript = store.appendTranscript(updated.id, {
      speaker: "assistant",
      text: settings.introduction,
    });
    if (!withTranscript) throw new HttpError(404, "CALL_NOT_FOUND", "Call not found.");
    events.publishCall(withTranscript, true);
    return withTranscript;
  }

  async decline(id: string): Promise<CallRecord> {
    const { telephony } = this.dependencies;
    const current = this.requireCall(id);
    this.requireMockCall(current);
    if (current.status !== "incoming") {
      throw new HttpError(409, "INVALID_CALL_STATE", "Only incoming calls can be declined.");
    }
    const providerCallId = this.dependencies.store.getProviderCallId(current.id) ?? current.id;
    const status = await telephony.declineCall(providerCallId);
    return this.updateStatus(current, status);
  }

  async end(id: string): Promise<CallRecord> {
    const { telephony } = this.dependencies;
    const current = this.requireCall(id);
    this.requireMockCall(current);
    if (!isActiveCallStatus(current.status) || current.status === "incoming") {
      throw new HttpError(409, "INVALID_CALL_STATE", "Only an answered call can be ended.");
    }
    const providerCallId = this.dependencies.store.getProviderCallId(current.id) ?? current.id;
    return this.updateStatus(current, await telephony.endCall(providerCallId));
  }

  async addMockTranscript(id: string, text: string): Promise<CallRecord> {
    const { store, speechToText, events, mockMode } = this.dependencies;
    if (!mockMode || speechToText.mode !== "mock") {
      throw new HttpError(404, "NOT_FOUND", "Mock transcripts are disabled.");
    }
    const call = this.requireCall(id);
    this.requireMockCall(call);
    if (call.status !== "listening" && call.status !== "speaking") {
      throw new HttpError(409, "INVALID_CALL_STATE", "The demo call must be answered before adding a transcript.");
    }
    const transcription = await speechToText.transcribe({ type: "mock-text", text });
    if (!transcription) throw new HttpError(400, "EMPTY_TRANSCRIPT", "Transcript text cannot be empty.");
    const updated = store.appendTranscript(id, { speaker: "caller", text: transcription });
    if (!updated) throw new HttpError(404, "CALL_NOT_FOUND", "Call not found.");
    events.publishCall(updated, true);
    return updated;
  }

  async addAudioTranscript(
    id: string,
    audio: Uint8Array,
    contentType: string,
    language: string,
  ): Promise<CallRecord> {
    const { store, speechToText, events, mockMode } = this.dependencies;
    if (!mockMode || speechToText.mode !== "real") {
      throw new HttpError(503, "SPEECH_PROVIDER_UNAVAILABLE", "Configure Azure Speech credentials to transcribe recorded audio.");
    }
    const call = this.requireCall(id);
    this.requireMockCall(call);
    if (call.status !== "listening" && call.status !== "speaking") {
      throw new HttpError(409, "INVALID_CALL_STATE", "The demo call must be answered before sending audio.");
    }
    const text = await speechToText.transcribe({ type: "audio", audio, contentType, language });
    if (!text) throw new HttpError(400, "EMPTY_TRANSCRIPT", "No speech was recognized.");
    const updated = store.appendTranscript(id, { speaker: "caller", text });
    if (!updated) throw new HttpError(404, "CALL_NOT_FOUND", "Call not found.");
    events.publishCall(updated, true);
    return updated;
  }

  receiveIncomingWebhook(input: {
    eventId: string;
    providerCallId: string;
    callerName: string;
    callerNumber: string | null;
  }): { call: CallRecord; duplicate: boolean } {
    const { store, events } = this.dependencies;
    const existing = store.findCallByProviderId(input.providerCallId);
    if (existing) {
      store.claimWebhookEvent(input.eventId, input.providerCallId);
      return { call: existing, duplicate: true };
    }
    const claimed = store.claimWebhookEvent(input.eventId, input.providerCallId);
    if (!claimed) {
      throw new HttpError(409, "DUPLICATE_WEBHOOK", "This webhook event was already processed.");
    }

    const call = store.createCall({
      providerCallId: input.providerCallId,
      callerName: input.callerName,
      callerNumber: input.callerNumber,
      isMock: false,
    });
    events.publishCall(call);
    return { call, duplicate: false };
  }

  applyStatusWebhook(input: {
    eventId: string;
    providerCallId: string;
    status: CallStatus;
    transcript?: TranscriptInput[];
  }): { call: CallRecord; duplicate: boolean } {
    const { store, events } = this.dependencies;
    const current = store.findCallByProviderId(input.providerCallId);
    if (!current) throw new HttpError(404, "CALL_NOT_FOUND", "No call matches this provider call ID.");
    if (input.status !== current.status && !transitions[current.status].includes(input.status)) {
      throw new HttpError(409, "INVALID_CALL_STATE", `A call cannot move from ${current.status} to ${input.status}.`);
    }

    const claimed = store.claimWebhookEvent(input.eventId, input.providerCallId);
    if (!claimed) return { call: current, duplicate: true };

    let updated = current;
    if (input.status !== current.status) updated = this.updateStatus(current, input.status, false);
    let transcriptChanged = false;
    for (const entry of input.transcript ?? []) {
      const next = store.appendTranscript(current.id, entry);
      if (!next) throw new HttpError(404, "CALL_NOT_FOUND", "Call not found.");
      updated = next;
      transcriptChanged = true;
    }
    events.publishCall(updated, transcriptChanged);
    return { call: updated, duplicate: false };
  }

  private requireCall(id: string): CallRecord {
    const call = this.dependencies.store.getCall(id);
    if (!call) throw new HttpError(404, "CALL_NOT_FOUND", "Call not found.");
    return call;
  }

  private requireMockCall(call: CallRecord): void {
    if (!call.isMock || this.dependencies.telephony.mode !== "mock") {
      throw new HttpError(503, "TELEPHONY_PROVIDER_UNAVAILABLE", "Real telephony control is not configured.");
    }
  }

  private updateStatus(current: CallRecord, status: CallStatus, publish = true): CallRecord {
    if (status !== current.status && !transitions[current.status].includes(status)) {
      throw new HttpError(409, "INVALID_CALL_STATE", `A call cannot move from ${current.status} to ${status}.`);
    }
    const updated = this.dependencies.store.updateCallStatus(current.id, status);
    if (!updated) throw new HttpError(404, "CALL_NOT_FOUND", "Call not found.");
    if (publish) this.dependencies.events.publishCall(updated);
    return updated;
  }
}
