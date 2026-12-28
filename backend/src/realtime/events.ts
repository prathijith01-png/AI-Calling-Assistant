import { EventEmitter } from "node:events";
import type { CallRecord } from "../domain.js";

export interface CallEvent {
  call: CallRecord;
}

export class CallEventBus extends EventEmitter {
  publishCall(call: CallRecord, transcriptChanged = false): void {
    const event = { call };
    this.emit("call.updated", event);
    if (transcriptChanged) this.emit("transcript.added", event);
  }
}
