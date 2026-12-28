import type { ProviderMode, VoiceOption } from "../domain.js";

export interface SpeechSynthesisResult {
  provider: ProviderMode;
  voiceId: string;
  text: string;
  audioBase64: string | null;
}

export interface TextToSpeechProvider {
  readonly mode: ProviderMode;
  listVoices(): VoiceOption[];
  synthesize(text: string, voiceId: string): Promise<SpeechSynthesisResult>;
}

const mockVoices: VoiceOption[] = [
  { id: "olivia", name: "Olivia", language: "English (US)", gender: "female", mock: true },
  { id: "daniel", name: "Daniel", language: "English (US)", gender: "male", mock: true },
  { id: "iniya-ta", name: "Iniya · Tamil", language: "Tamil (India)", gender: "female", mock: true },
];

export class MockTextToSpeechProvider implements TextToSpeechProvider {
  readonly mode = "mock" as const;

  listVoices(): VoiceOption[] {
    return mockVoices.map((voice) => ({ ...voice }));
  }

  async synthesize(text: string, voiceId: string): Promise<SpeechSynthesisResult> {
    if (!mockVoices.some((voice) => voice.id === voiceId)) {
      throw new Error(`Mock text-to-speech does not provide voice ${voiceId}.`);
    }
    return { provider: "mock", voiceId, text, audioBase64: null };
  }
}
