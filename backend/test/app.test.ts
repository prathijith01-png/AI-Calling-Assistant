import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { SqliteStore } from "../src/db/store.js";
import { CallEventBus } from "../src/realtime/events.js";
import { signWebhookPayload } from "../src/security/webhooks.js";
import { AzureSpeechToTextProvider, MockSpeechToTextProvider } from "../src/providers/speech-to-text.js";
import { MockTelephonyProvider } from "../src/providers/telephony.js";
import { MockTextToSpeechProvider } from "../src/providers/text-to-speech.js";

const webhookSecret = "test-secret-that-is-long-enough-to-be-secure";
let store: SqliteStore;
let app: ReturnType<typeof createApp>;
let events: CallEventBus;

beforeEach(() => {
  store = new SqliteStore(":memory:");
  events = new CallEventBus();
  app = createApp({
    config: {
      corsOrigins: ["http://localhost:5173"],
      webhookSecret,
      mockMode: true,
    },
    store,
    events,
    telephony: new MockTelephonyProvider(),
    speechToText: new MockSpeechToTextProvider(),
    textToSpeech: new MockTextToSpeechProvider(),
  });
});

afterEach(() => {
  store.close();
});

async function startDemoCall() {
  const response = await request(app).post("/api/mock/calls").expect(201);
  return response.body.call as { id: string; providerCallId: string };
}

function sendSignedWebhook(path: string, body: Record<string, unknown>) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const rawBody = JSON.stringify(body);
  return request(app)
    .post(path)
    .set("Content-Type", "application/json")
    .set("x-callnote-timestamp", timestamp)
    .set("x-callnote-signature", `sha256=${signWebhookPayload(webhookSecret, timestamp, rawBody)}`)
    .send(rawBody);
}

describe("assistant settings", () => {
  it("returns defaults and persists valid updates", async () => {
    const initial = await request(app).get("/api/assistant/settings").expect(200);
    expect(initial.body.settings.assistantName).toBe("Chinthamani");
    expect(initial.body.settings.voiceMode).toBe("friendly");
    expect(initial.body.responseInstructions).toContain("natural, and conversational");
    expect(initial.body.responseInstructions).toContain("Tamil or Tanglish");

    const updated = await request(app).put("/api/assistant/settings").send({
      assistantName: "Maya",
      introduction: "Welcome to our office.",
      customInstructions: "Reply in Tamil or Tanglish when appropriate.",
      voiceMode: "professional",
      voiceId: "iniya-ta",
    }).expect(200);

    expect(updated.body.settings.voiceMode).toBe("professional");
    expect(updated.body.settings.voiceId).toBe("iniya-ta");
    expect(updated.body.responseInstructions).toContain("formal, clear, and concise");
    expect((await request(app).get("/api/assistant/settings")).body.settings.introduction)
      .toBe("Welcome to our office.");
  });

  it("rejects invalid settings and voices unsupported by the provider", async () => {
    const invalid = await request(app).put("/api/assistant/settings").send({
      assistantName: "",
      introduction: "Hello",
      customInstructions: "",
      voiceMode: "casual",
      voiceId: "olivia",
    }).expect(400);
    expect(invalid.body.error.code).toBe("VALIDATION_ERROR");

    const unsupported = await request(app).put("/api/assistant/settings").send({
      assistantName: "Maya",
      introduction: "Hello",
      customInstructions: "",
      voiceMode: "friendly",
      voiceId: "unlisted-voice",
    }).expect(400);
    expect(unsupported.body.error.code).toBe("UNSUPPORTED_VOICE");
  });

  it("only lists voice profiles exposed by the configured mock provider", async () => {
    const response = await request(app).get("/api/voices").expect(200);
    expect(response.body.providerMode).toBe("mock");
    expect(response.body.voices.map((voice: { id: string }) => voice.id))
      .toEqual(["olivia", "daniel", "iniya-ta"]);
    expect(response.body.voices.every((voice: { mock: boolean }) => voice.mock)).toBe(true);
  });

  it("persists a browser speech voice and uses its text for the demo introduction", async () => {
    const settings = await request(app).put("/api/assistant/settings").send({
      assistantName: "Maya",
      introduction: "வணக்கம், எப்படி உதவலாம்?",
      customInstructions: "",
      voiceMode: "friendly",
      voiceId: "browser:ta-IN%20voice",
    }).expect(200);
    expect(settings.body.settings.voiceId).toBe("browser:ta-IN%20voice");

    const call = await startDemoCall();
    const answered = await request(app).post(`/api/calls/${call.id}/answer`).expect(200);
    expect(answered.body.call.transcript[0].text).toBe("வணக்கம், எப்படி உதவலாம்?");
  });
});

describe("Azure speech configuration and audio validation", () => {
  it("treats blank Azure environment values as unconfigured and requires both values together", async () => {
    const config = loadConfig({ AZURE_SPEECH_KEY: " ", AZURE_SPEECH_REGION: " " });
    expect(config.azureSpeechKey).toBeUndefined();
    expect(config.azureSpeechRegion).toBeUndefined();
    expect(loadConfig({ HF_TOKEN: "hf_test-token" }).huggingFaceToken).toBe("hf_test-token");
    expect(() => loadConfig({ AZURE_SPEECH_KEY: "configured-key" })).toThrow(
      "AZURE_SPEECH_KEY and AZURE_SPEECH_REGION must be configured together.",
    );
  });

  it("rejects malformed WAV audio as a client error", async () => {
    const azureApp = createApp({
      config: { corsOrigins: ["http://localhost:5173"], webhookSecret, mockMode: true },
      store,
      events,
      telephony: new MockTelephonyProvider(),
      speechToText: new AzureSpeechToTextProvider("not-a-real-key", "eastus"),
      textToSpeech: new MockTextToSpeechProvider(),
    });
    const call = (await request(azureApp).post("/api/mock/calls").expect(201)).body.call;
    await request(azureApp).post(`/api/calls/${call.id}/answer`).expect(200);
    const response = await request(azureApp)
      .post(`/api/mock/calls/${call.id}/audio?language=mixed`)
      .set("Content-Type", "audio/wav")
      .send(Buffer.from("not a wav file"))
      .expect(400);
    expect(response.body.error.code).toBe("INVALID_AUDIO");
  });
});

describe("mock calls and history", () => {
  it("answers a demo call, persists its transcript, and returns call details", async () => {
    const call = await startDemoCall();
    const answered = await request(app).post(`/api/calls/${call.id}/answer`).expect(200);
    expect(answered.body.call.status).toBe("listening");
    expect(answered.body.call.isMock).toBe(true);
    expect(answered.body.call.transcript[0].speaker).toBe("assistant");

    await request(app).post(`/api/mock/calls/${call.id}/transcript`)
      .send({ text: "I would like to book an appointment." })
      .expect(200);

    const details = await request(app).get(`/api/calls/${call.id}`).expect(200);
    expect(details.body.call.transcript).toHaveLength(2);
    expect(details.body.call.transcript[1].speaker).toBe("caller");
    expect(details.body.call.transcript[1].text).toBe("I would like to book an appointment.");
  });

  it("declines calls and paginates persisted history", async () => {
    const first = await startDemoCall();
    await request(app).post(`/api/calls/${first.id}/decline`).expect(200);
    const second = await startDemoCall();
    await request(app).post(`/api/calls/${second.id}/decline`).expect(200);
    const third = await startDemoCall();
    await request(app).post(`/api/calls/${third.id}/decline`).expect(200);

    const pageOne = await request(app).get("/api/calls?page=1&limit=2").expect(200);
    const pageTwo = await request(app).get("/api/calls?page=2&limit=2").expect(200);
    expect(pageOne.body.total).toBe(3);
    expect(pageOne.body.items).toHaveLength(2);
    expect(pageTwo.body.items).toHaveLength(1);
    expect(pageOne.body.items.every((call: { status: string }) => call.status === "declined")).toBe(true);
  });

  it("validates mock transcript input and call transitions", async () => {
    const call = await startDemoCall();
    await request(app).post(`/api/mock/calls/${call.id}/transcript`)
      .send({ text: "   " })
      .expect(400);
    await request(app).post(`/api/calls/${call.id}/end`)
      .expect(409);
    await request(app).post("/api/calls/unknown/answer")
      .expect(404);
  });

  it("rejects invalid pagination and malformed JSON", async () => {
    const invalidPage = await request(app).get("/api/calls?page=0").expect(400);
    expect(invalidPage.body.error.code).toBe("VALIDATION_ERROR");

    const malformedJson = await request(app)
      .put("/api/assistant/settings")
      .set("Content-Type", "application/json")
      .send('{"assistantName":')
      .expect(400);
    expect(malformedJson.body.error.code).toBe("INVALID_JSON");
  });
});

describe("signed telephony webhooks", () => {
  it("verifies signatures and processes duplicate incoming events once", async () => {
    const body = {
      eventId: "evt-incoming-1",
      providerCallId: "provider-call-1",
      callerName: "Incoming caller",
      callerNumber: "+1 555 0100",
    };

    await request(app).post("/api/webhooks/telephony/incoming").send(body).expect(401);
    const invalidSignature = await request(app)
      .post("/api/webhooks/telephony/incoming")
      .set("x-callnote-timestamp", String(Math.floor(Date.now() / 1000)))
      .set("x-callnote-signature", "sha256=invalid")
      .send(body)
      .expect(401);
    expect(invalidSignature.body.error.code).toBe("INVALID_WEBHOOK_SIGNATURE");
    const first = await sendSignedWebhook("/api/webhooks/telephony/incoming", body).expect(201);
    const duplicate = await sendSignedWebhook("/api/webhooks/telephony/incoming", body).expect(200);
    expect(first.body.call.id).toBe(duplicate.body.call.id);
    expect(duplicate.body.duplicate).toBe(true);
    expect((await request(app).get("/api/calls?page=1&limit=10")).body.total).toBe(1);
  });

  it("stores provider status and transcript events", async () => {
    const incoming = await sendSignedWebhook("/api/webhooks/telephony/incoming", {
      eventId: "evt-incoming-2",
      providerCallId: "provider-call-2",
      callerName: "Caller",
    }).expect(201);

    const result = await sendSignedWebhook("/api/webhooks/telephony/status", {
      eventId: "evt-status-1",
      providerCallId: "provider-call-2",
      status: "listening",
      transcript: [{ speaker: "caller", text: "Hello from the caller." }],
    }).expect(200);

    expect(result.body.call.id).toBe(incoming.body.call.id);
    expect(result.body.call.status).toBe("listening");
    expect(result.body.call.transcript[0].text).toBe("Hello from the caller.");
  });
});

describe("server-sent events", () => {
  it("broadcasts call updates to connected clients", async () => {
    const server = app.listen(0, "127.0.0.1");
    const controller = new AbortController();
    try {
      await new Promise<void>((resolve) => server.once("listening", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("SSE test server did not open a TCP port.");
      const response = await fetch(`http://127.0.0.1:${address.port}/api/events`, {
        signal: controller.signal,
      });
      expect(response.headers.get("content-type")).toContain("text/event-stream");
      const reader = response.body?.getReader();
      if (!reader) throw new Error("SSE response did not include a readable stream.");
      await reader.read();

      const nextEvent = reader.read();
      await request(app).post("/api/mock/calls").expect(201);
      const update = await nextEvent;
      expect(new TextDecoder().decode(update.value)).toContain("event: call.updated");
    } finally {
      controller.abort();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
  });
});
