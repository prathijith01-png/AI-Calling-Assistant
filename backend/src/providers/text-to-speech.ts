import type { ProviderMode, VoiceOption } from "../domain.js";
import { ProviderError } from "../errors.js";
import { Client } from "@gradio/client";

export interface SpeechSynthesisResult {
  provider: ProviderMode;
  voiceId: string;
  text: string;
  audio: Uint8Array | null;
  audioContentType: "audio/wav" | "audio/mpeg" | null;
}

export interface TextToSpeechProvider {
  readonly mode: ProviderMode;
  listVoices(): Promise<VoiceOption[]>;
  synthesize(text: string, voiceId: string, voiceMode: "friendly" | "professional"): Promise<SpeechSynthesisResult>;
}

const mockVoices: VoiceOption[] = [
  { id: "olivia", name: "Olivia", language: "English (US)", gender: "female", mock: true },
  { id: "daniel", name: "Daniel", language: "English (US)", gender: "male", mock: true },
  { id: "iniya-ta", name: "Iniya · Tamil", language: "Tamil (India)", gender: "female", mock: true },
];

export class MockTextToSpeechProvider implements TextToSpeechProvider {
  readonly mode = "mock" as const;

  async listVoices(): Promise<VoiceOption[]> {
    return mockVoices.map((voice) => ({ ...voice }));
  }

  async synthesize(text: string, voiceId: string): Promise<SpeechSynthesisResult> {
    if (voiceId.startsWith("browser:")) {
      return { provider: "mock", voiceId, text, audio: null, audioContentType: null };
    }
    if (!mockVoices.some((voice) => voice.id === voiceId)) {
      throw new Error(`Mock text-to-speech does not provide voice ${voiceId}.`);
    }
    return { provider: "mock", voiceId, text, audio: null, audioContentType: null };
  }
}

interface AzureVoice {
  ShortName: string;
  LocalName: string;
  Locale: string;
  LocaleName: string;
  Gender: string;
  VoiceType: string;
}

export class AzureTextToSpeechProvider implements TextToSpeechProvider {
  readonly mode = "real" as const;
  private voicesPromise: Promise<AzureVoice[]> | undefined;

  constructor(
    private readonly key: string,
    private readonly region: string,
    private readonly fetcher: typeof fetch = globalThis.fetch,
  ) {}

  async listVoices(): Promise<VoiceOption[]> {
    const voices = await this.getAzureVoices();
    return voices
      .filter((voice) => voice.Locale === "ta-IN"
        && voice.Gender.toLowerCase() === "female"
        && voice.VoiceType.toLowerCase().startsWith("neural"))
      .map((voice) => ({
        id: voice.ShortName,
        name: `${voice.LocalName || voice.ShortName} · ${voice.LocaleName || "Tamil (India)"}`,
        language: voice.Locale,
        gender: "female",
        mock: false,
      }));
  }

  async synthesize(text: string, voiceId: string, voiceMode: "friendly" | "professional"): Promise<SpeechSynthesisResult> {
    const voice = (await this.getAzureVoices()).find((candidate) =>
      candidate.ShortName === voiceId
      && candidate.Locale === "ta-IN"
      && candidate.Gender.toLowerCase() === "female"
      && candidate.VoiceType.toLowerCase().startsWith("neural"));
    if (!voice) throw new ProviderError("The selected Tamil female voice is not available from Azure Speech.");

    const pitch = voiceMode === "friendly" ? "+8%" : "+2%";
    const rate = voiceMode === "friendly" ? "+2%" : "-5%";
    const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${voice.Locale}"><voice name="${voice.ShortName}"><prosody pitch="${pitch}" rate="${rate}">${escapeXml(text)}</prosody></voice></speak>`;
    const response = await this.fetcher(
      `https://${this.region}.tts.speech.microsoft.com/cognitiveservices/v1`,
      {
        method: "POST",
        headers: {
          "Ocp-Apim-Subscription-Key": this.key,
          "Content-Type": "application/ssml+xml",
          "X-Microsoft-OutputFormat": "riff-24khz-16bit-mono-pcm",
        },
        body: ssml,
      },
    );
    if (!response.ok) throw new ProviderError(`Azure speech synthesis failed (HTTP ${response.status}).`);
    return {
      provider: "real",
      voiceId,
      text,
      audio: new Uint8Array(await response.arrayBuffer()),
      audioContentType: "audio/wav",
    };
  }

  private getAzureVoices(): Promise<AzureVoice[]> {
    if (!this.voicesPromise) {
      this.voicesPromise = this.fetcher(
        `https://${this.region}.tts.speech.microsoft.com/cognitiveservices/voices/list`,
        { headers: { "Ocp-Apim-Subscription-Key": this.key } },
      ).then(async (response) => {
        if (!response.ok) throw new ProviderError(`Azure voice listing failed (HTTP ${response.status}).`);
        const voices: unknown = await response.json();
        if (!Array.isArray(voices)) throw new ProviderError("Azure returned an invalid voice list.");
        return voices.filter(isAzureVoice);
      }).catch((error: unknown) => {
        this.voicesPromise = undefined;
        throw error;
      });
    }
    return this.voicesPromise;
  }
}

interface GradioPredictClient {
  predict(endpoint: string, data: unknown[]): Promise<{ data: unknown[] }>;
  close(): void;
  config?: { root?: string };
}

type GradioClientFactory = (token: string, spaceId: string) => Promise<GradioPredictClient>;

const defaultIndicParlerSpace = "ai4bharat/indic-parler-tts";
const defaultIndicParlerBaseUrl = "https://ai4bharat-indic-parler-tts.hf.space";
const indicParlerVoiceId = "ta-IN-Jaya";

async function connectIndicParler(token: string, spaceId: string): Promise<GradioPredictClient> {
  return Client.connect(spaceId, {
    token: token as `hf_${string}`,
    headers: { "X-HF-Authorization": `Bearer ${token}` },
  });
}

export class HuggingFaceIndicParlerTextToSpeechProvider implements TextToSpeechProvider {
  readonly mode = "real" as const;

  constructor(
    private readonly token: string,
    private readonly spaceId = defaultIndicParlerSpace,
    private readonly clientFactory: GradioClientFactory = connectIndicParler,
    private readonly fetcher: typeof fetch = globalThis.fetch,
  ) {}

  async listVoices(): Promise<VoiceOption[]> {
    return [{
      id: indicParlerVoiceId,
      name: "Jaya · Tamil female",
      language: "Tamil",
      gender: "female",
      mock: false,
    }];
  }

  async synthesize(
    text: string,
    voiceId: string,
    voiceMode: "friendly" | "professional",
  ): Promise<SpeechSynthesisResult> {
    if (voiceId !== indicParlerVoiceId) {
      throw new ProviderError("The selected Tamil voice is not available from Indic Parler-TTS.");
    }

    let client: GradioPredictClient | undefined;
    try {
      client = await this.clientFactory(this.token, this.spaceId);
      const prediction = await client.predict("/generate_finetuned", [
        text,
        buildIndicParlerDescription(voiceMode),
      ]);
      const output = prediction.data[0];
      const baseUrl = client.config?.root ?? getSpaceBaseUrl(this.spaceId);
      const audio = await downloadGradioAudio(output, this.token, baseUrl, this.fetcher);
      return {
        provider: "real",
        voiceId,
        text,
        audio: audio.bytes,
        audioContentType: audio.contentType,
      };
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      const message = error instanceof Error ? error.message : "Unknown Hugging Face error.";
      if (/401|403|unauthorized|forbidden|token|access/i.test(message)) {
        throw new ProviderError("Hugging Face denied access. Accept the Space/model terms and set a valid HF_TOKEN with access.");
      }
      if (/503|sleep|starting|busy|paused|fetch failed|could not fetch/i.test(message)) {
        throw new ProviderError("The Hugging Face Space is paused or unavailable. Use a running Space and retry.");
      }
      throw new ProviderError(`Indic Parler-TTS failed: ${message}`);
    } finally {
      client?.close();
    }
  }
}

function getSpaceBaseUrl(spaceId: string): string {
  return spaceId === defaultIndicParlerSpace
    ? defaultIndicParlerBaseUrl
    : `https://${spaceId.replace("/", "-").replace(/_/g, "-").toLowerCase()}.hf.space`;
}

function buildIndicParlerDescription(voiceMode: "friendly" | "professional"): string {
  const style = voiceMode === "friendly"
    ? "warm, friendly, conversational and moderately paced"
    : "calm, clear, professional and measured";
  return `Jaya speaks Tamil in a natural adult female voice with a ${style} tone. The recording is very high quality with no background noise.`;
}

async function downloadGradioAudio(
  output: unknown,
  token: string,
  baseUrl: string,
  fetcher: typeof fetch,
): Promise<{ bytes: Uint8Array; contentType: "audio/wav" | "audio/mpeg" }> {
  if (output instanceof Uint8Array) return { bytes: output, contentType: "audio/mpeg" };
  if (output instanceof ArrayBuffer) return { bytes: new Uint8Array(output), contentType: "audio/mpeg" };
  if (typeof Blob !== "undefined" && output instanceof Blob) {
    return { bytes: new Uint8Array(await output.arrayBuffer()), contentType: normalizeAudioContentType(output.type) };
  }

  const audioFile = asRecord(output);
  if (!audioFile) throw new ProviderError("Indic Parler-TTS returned no audio file.");
  if (typeof audioFile.data === "string" && audioFile.data.startsWith("data:audio/")) {
    const dataUri = /^data:(audio\/(?:mpeg|wav));base64,([A-Za-z0-9+/=]+)$/.exec(audioFile.data);
    if (!dataUri) throw new ProviderError("Indic Parler-TTS returned invalid audio data.");
    return {
      bytes: new Uint8Array(Buffer.from(dataUri[2], "base64")),
      contentType: normalizeAudioContentType(dataUri[1]),
    };
  }

  if (typeof audioFile.url !== "string") {
    throw new ProviderError("Indic Parler-TTS returned an audio file without a downloadable URL.");
  }
  const audioUrl = new URL(audioFile.url, baseUrl);
  if (audioUrl.protocol !== "https:" || audioUrl.origin !== baseUrl) {
    throw new ProviderError("Indic Parler-TTS returned an untrusted audio URL.");
  }
  const response = await fetcher(audioUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
      "X-HF-Authorization": `Bearer ${token}`,
    },
    redirect: "error",
  });
  if (!response.ok) {
    throw new ProviderError(`Hugging Face audio download failed (HTTP ${response.status}).`);
  }
  return {
    bytes: new Uint8Array(await response.arrayBuffer()),
    contentType: normalizeAudioContentType(response.headers.get("content-type") ?? "audio/mpeg"),
  };
}

function normalizeAudioContentType(contentType: string): "audio/wav" | "audio/mpeg" {
  return contentType.toLowerCase().includes("wav") ? "audio/wav" : "audio/mpeg";
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? value as Record<string, unknown>
    : undefined;
}

function isAzureVoice(value: unknown): value is AzureVoice {
  return typeof value === "object" && value !== null
    && "ShortName" in value && typeof value.ShortName === "string"
    && "LocalName" in value && typeof value.LocalName === "string"
    && "Locale" in value && typeof value.Locale === "string"
    && "LocaleName" in value && typeof value.LocaleName === "string"
    && "Gender" in value && typeof value.Gender === "string"
    && "VoiceType" in value && typeof value.VoiceType === "string";
}

function escapeXml(text: string): string {
  return text.replace(/[<>&'"]/g, (character) => ({
    "<": "&lt;",
    ">": "&gt;",
    "&": "&amp;",
    "'": "&apos;",
    "\"": "&quot;",
  })[character] ?? character);
}
