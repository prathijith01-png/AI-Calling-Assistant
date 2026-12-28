import { randomUUID } from "node:crypto";
import type { CallStatus, ProviderMode } from "../domain.js";

export interface IncomingCallData {
  providerCallId: string;
  callerName: string;
  callerNumber: string | null;
}

export interface TelephonyProvider {
  readonly mode: ProviderMode;
  createDemoCall(): Promise<IncomingCallData>;
  answerCall(providerCallId: string): Promise<CallStatus>;
  declineCall(providerCallId: string): Promise<CallStatus>;
  endCall(providerCallId: string): Promise<CallStatus>;
}

export class MockTelephonyProvider implements TelephonyProvider {
  readonly mode = "mock" as const;

  async createDemoCall(): Promise<IncomingCallData> {
    return {
      providerCallId: `mock-${randomUUID()}`,
      callerName: "Demo caller",
      callerNumber: null,
    };
  }

  async answerCall(): Promise<CallStatus> {
    return "listening";
  }

  async declineCall(): Promise<CallStatus> {
    return "declined";
  }

  async endCall(): Promise<CallStatus> {
    return "completed";
  }
}
