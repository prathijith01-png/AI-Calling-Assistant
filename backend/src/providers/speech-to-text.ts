import type { ProviderMode } from "../domain.js";
import { HttpError, ProviderError } from "../errors.js";
import * as SpeechSDK from "microsoft-cognitiveservices-speech-sdk";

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

function extractPcmWav(audio: Uint8Array): Buffer {
  const buffer = Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength);
  if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") {
    throw new HttpError(400, "INVALID_AUDIO", "Audio must be a valid WAV file.");
  }

  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let pcm: Buffer | undefined;
  for (let offset = 12; offset + 8 <= buffer.length;) {
    const chunkName = buffer.toString("ascii", offset, offset + 4);
    const chunkLength = buffer.readUInt32LE(offset + 4);
    const chunkStart = offset + 8;
    const chunkEnd = chunkStart + chunkLength;
    if (chunkEnd > buffer.length) throw new HttpError(400, "INVALID_AUDIO", "WAV audio is truncated.");
    if (chunkName === "fmt " && chunkLength >= 16) {
      audioFormat = buffer.readUInt16LE(chunkStart);
      channels = buffer.readUInt16LE(chunkStart + 2);
      sampleRate = buffer.readUInt32LE(chunkStart + 4);
      bitsPerSample = buffer.readUInt16LE(chunkStart + 14);
    } else if (chunkName === "data") {
      pcm = buffer.subarray(chunkStart, chunkEnd);
    }
    offset = chunkEnd + (chunkLength % 2);
  }

  if (audioFormat !== 1 || channels !== 1 || sampleRate !== 16000 || bitsPerSample !== 16 || !pcm?.length) {
    throw new HttpError(400, "INVALID_AUDIO", "Audio must be 16 kHz, 16-bit mono PCM WAV.");
  }
  if (pcm.length > 16000 * 2 * 15) {
    throw new HttpError(400, "INVALID_AUDIO", "Speech recordings must be 15 seconds or shorter.");
  }
  return pcm;
}

export class AzureSpeechToTextProvider implements SpeechToTextProvider {
  readonly mode = "real" as const;

  constructor(
    private readonly key: string,
    private readonly region: string,
  ) {}

  async transcribe(input: SpeechInput): Promise<string> {
    if (input.type !== "audio") throw new ProviderError("Azure Speech requires recorded WAV audio.");
    const pcm = extractPcmWav(input.audio);
    const speechConfig = SpeechSDK.SpeechConfig.fromSubscription(this.key, this.region);
    const audioStream = SpeechSDK.AudioInputStream.createPushStream(
      SpeechSDK.AudioStreamFormat.getWaveFormatPCM(16000, 16, 1),
    );
    const pcmCopy = Uint8Array.from(pcm);
    audioStream.write(pcmCopy.buffer);
    audioStream.close();
    const audioConfig = SpeechSDK.AudioConfig.fromStreamInput(audioStream);
    const language = input.language ?? "mixed";
    if (language !== "mixed") speechConfig.speechRecognitionLanguage = language;
    const recognizer = language === "mixed"
      ? SpeechSDK.SpeechRecognizer.FromConfig(
        speechConfig,
        SpeechSDK.AutoDetectSourceLanguageConfig.fromLanguages(["ta-IN", "en-IN"]),
        audioConfig,
      )
      : new SpeechSDK.SpeechRecognizer(speechConfig, audioConfig);

    return new Promise((resolve, reject) => {
      recognizer.recognizeOnceAsync(
        (result) => {
          recognizer.close();
          audioConfig.close();
          if (result.reason === SpeechSDK.ResultReason.Canceled) {
            reject(new ProviderError("Azure speech recognition was canceled."));
            return;
          }
          resolve(result.text.trim());
        },
        (error) => {
          recognizer.close();
          audioConfig.close();
          reject(new ProviderError(`Azure speech recognition failed: ${error}`));
        },
      );
    });
  }
}
