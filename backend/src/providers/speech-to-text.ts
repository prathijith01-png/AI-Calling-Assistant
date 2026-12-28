import type { ProviderMode } from "../domain.js";

export type SpeechInput =
  | { type: "audio"; audio: Uint8Array; contentType: string; language?: string }
  | { type: "mock-text"; text: string };

export interface SpeechToTextProvider {
  readonly mode: ProviderMode;
  transcribe(input: SpeechInput): Promise<string>;
}

export class MockSpeechToTextProvider implements SpeechToTextProvider {
  readonly mode = "mock" as const;

  async transcribe(input: SpeechInput): Promise<string> {
    if (input.type !== "mock-text") {
      throw new Error("Mock speech-to-text cannot process audio.");
    }
    return input.text.trim();
  }
}
