import { afterEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { SqliteStore } from "../src/db/store.js";
import { CallEventBus } from "../src/realtime/events.js";
import { MockSpeechToTextProvider } from "../src/providers/speech-to-text.js";
import { MockTelephonyProvider } from "../src/providers/telephony.js";
import { HuggingFaceIndicParlerTextToSpeechProvider } from "../src/providers/text-to-speech.js";

let store: SqliteStore | undefined;

afterEach(() => {
  store?.close();
  store = undefined;
});

describe("Hugging Face Indic Parler TTS", () => {
  it("uses the Tamil Jaya prompt and downloads generated audio from the Space", async () => {
    let receivedToken = "";
    let receivedSpaceId = "";
    let receivedEndpoint = "";
    let receivedText = "";
    let receivedDescription = "";
    let clientClosed = false;
    const clientFactory = async (token: string, spaceId: string) => {
      receivedToken = token;
      receivedSpaceId = spaceId;
      return {
        async predict(endpoint: string, data: unknown[]) {
          receivedEndpoint = endpoint;
          receivedText = String(data[0]);
          receivedDescription = String(data[1]);
          return {
            data: [{
              url: "https://ai4bharat-indic-parler-tts.hf.space/gradio_api/file=voice.mp3",
              mime_type: "audio/mpeg",
            }],
          };
        },
        close() {
          clientClosed = true;
        },
      };
    };
    const fetcher: typeof fetch = async (input, init) => {
      expect(String(input)).toBe("https://ai4bharat-indic-parler-tts.hf.space/gradio_api/file=voice.mp3");
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer hf_test-token");
      return new Response(Uint8Array.from([1, 2, 3]), {
        status: 200,
        headers: { "Content-Type": "audio/mpeg" },
      });
    };
    const provider = new HuggingFaceIndicParlerTextToSpeechProvider(
      "hf_test-token",
      "ai4bharat/indic-parler-tts",
      clientFactory,
      fetcher,
    );

    const voices = await provider.listVoices();
    expect(voices.map((voice) => voice.id)).toEqual(["ta-IN-Jaya"]);

    const result = await provider.synthesize("வணக்கம்", voices[0].id, "friendly");
    expect(receivedToken).toBe("hf_test-token");
    expect(receivedSpaceId).toBe("ai4bharat/indic-parler-tts");
    expect(receivedEndpoint).toBe("/generate_finetuned");
    expect(receivedText).toBe("வணக்கம்");
    expect(receivedDescription).toContain("adult female");
    expect(receivedDescription).toContain("warm, friendly, conversational");
    expect(result.audio).toEqual(new Uint8Array([1, 2, 3]));
    expect(result.audioContentType).toBe("audio/mpeg");
    expect(clientClosed).toBe(true);
  });

  it("serves generated MP3 using the correct response content type", async () => {
    store = new SqliteStore(":memory:");
    const provider = new HuggingFaceIndicParlerTextToSpeechProvider("hf_test-token", "ai4bharat/indic-parler-tts", async () => ({
      async predict() {
        return { data: [new Blob([Uint8Array.from([4, 5, 6])], { type: "audio/mpeg" })] };
      },
      close() {},
    }));
    const app = createApp({
      config: { corsOrigins: ["http://localhost:5173"], webhookSecret: undefined, mockMode: true },
      store,
      events: new CallEventBus(),
      telephony: new MockTelephonyProvider(),
      speechToText: new MockSpeechToTextProvider(),
      textToSpeech: provider,
    });

    const response = await request(app)
      .post("/api/speech/synthesize")
      .send({ text: "வணக்கம்", voiceId: "ta-IN-Jaya", voiceMode: "friendly" })
      .expect(200);
    expect(response.headers["content-type"]).toMatch(/^audio\/mpeg/);
    expect(response.body).toEqual(Buffer.from([4, 5, 6]));
  });

  it("reports a paused or unreachable Space with a useful provider error", async () => {
    const provider = new HuggingFaceIndicParlerTextToSpeechProvider(
      "hf_test-token",
      "ai4bharat/indic-parler-tts",
      async () => {
        throw new Error("fetch failed");
      },
    );

    await expect(provider.synthesize("வணக்கம்", "ta-IN-Jaya", "friendly"))
      .rejects.toThrow("The Hugging Face Space is paused or unavailable.");
  });
});
