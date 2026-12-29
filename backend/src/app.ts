import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { ZodError, z } from "zod";
import type { AppConfig } from "./config.js";
import { SqliteStore } from "./db/store.js";
import { callStatuses, voiceModes, type ProviderMode, type TranscriptInput } from "./domain.js";
import { HttpError, ProviderError } from "./errors.js";
import { CallEventBus, type CallEvent } from "./realtime/events.js";
import { captureRawBody, verifyWebhookSignature } from "./security/webhooks.js";
import { CallService } from "./services/calls.js";
import type { SpeechToTextProvider } from "./providers/speech-to-text.js";
import type { TelephonyProvider } from "./providers/telephony.js";
import type { TextToSpeechProvider } from "./providers/text-to-speech.js";
import { buildAssistantInstructions } from "./services/assistant.js";

const settingsSchema = z.object({
  assistantName: z.string().trim().min(1).max(40),
  introduction: z.string().trim().min(1).max(280),
  customInstructions: z.string().trim().max(400),
  voiceMode: z.enum(voiceModes),
  voiceId: z.string().trim().min(1).max(100),
}).strict();

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const mockTranscriptSchema = z.object({
  text: z.string().trim().min(1).max(2000),
}).strict();
const speechLanguageSchema = z.enum(["mixed", "ta-IN", "en-IN"]);
const synthesisSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  voiceId: z.string().trim().min(1).max(100),
  voiceMode: z.enum(voiceModes),
}).strict();

const incomingWebhookSchema = z.object({
  eventId: z.string().min(1).max(128),
  providerCallId: z.string().min(1).max(256),
  callerName: z.string().trim().min(1).max(120).default("Incoming caller"),
  callerNumber: z.string().trim().max(40).nullable().optional(),
}).strict();

const statusWebhookSchema = z.object({
  eventId: z.string().min(1).max(128),
  providerCallId: z.string().min(1).max(256),
  status: z.enum(callStatuses),
  transcript: z.array(z.object({
    speaker: z.enum(["caller", "assistant"]),
    text: z.string().trim().min(1).max(2000),
    occurredAt: z.string().datetime().optional(),
  }).strict()).max(100).optional(),
}).strict();

export interface AppDependencies {
  config: Pick<AppConfig, "corsOrigins" | "webhookSecret" | "mockMode">;
  store: SqliteStore;
  events: CallEventBus;
  telephony: TelephonyProvider;
  speechToText: SpeechToTextProvider;
  textToSpeech: TextToSpeechProvider;
}

function sendCallEvent(response: express.Response, name: string, event: CallEvent): void {
  response.write(`event: ${name}\ndata: ${JSON.stringify(event)}\n\n`);
}

function settingsResponse(settings: ReturnType<SqliteStore["getSettings"]>) {
  return { settings, responseInstructions: buildAssistantInstructions(settings) };
}

export function createApp(dependencies: AppDependencies) {
  const { config, store, events, telephony, speechToText, textToSpeech } = dependencies;
  const calls = new CallService({ store, events, telephony, speechToText, textToSpeech, mockMode: config.mockMode });
  const app = express();
  const webhookSignature = verifyWebhookSignature(config.webhookSecret);
  const allowedOrigins = new Set(config.corsOrigins);

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, origin ?? false);
        return;
      }
      callback(null, false);
    },
  }));
  app.use(express.json({
    limit: "32kb",
    verify(request, _response, body) {
      captureRawBody(request, body);
    },
  }));

  app.get("/api/health", (_request, response) => {
    store.checkConnection();
    const providerModes: Record<string, ProviderMode> = {
      telephony: telephony.mode,
      speechToText: speechToText.mode,
      textToSpeech: textToSpeech.mode,
    };
    response.json({ status: "ok", providerModes, mockMode: config.mockMode });
  });

  app.get("/api/assistant/settings", (_request, response) => {
    response.json(settingsResponse(store.getSettings()));
  });

  app.put("/api/assistant/settings", async (request, response) => {
    const input = settingsSchema.parse(request.body);
    const availableVoices = await textToSpeech.listVoices();
    const isBrowserVoice = textToSpeech.mode === "mock" && /^browser:[A-Za-z0-9._~%-]+$/.test(input.voiceId);
    if (!isBrowserVoice && !availableVoices.some((voice) => voice.id === input.voiceId)) {
      throw new HttpError(400, "UNSUPPORTED_VOICE", "The selected voice is not available from the configured text-to-speech provider.");
    }
    response.json(settingsResponse(store.saveSettings(input)));
  });

  app.get("/api/voices", async (_request, response) => {
    response.json({ providerMode: textToSpeech.mode, voices: await textToSpeech.listVoices() });
  });

  app.get("/api/calls/active", (_request, response) => {
    response.json({ call: store.getActiveCall(), mockMode: config.mockMode });
  });

  app.get("/api/calls", (request, response) => {
    const { page, limit } = paginationSchema.parse(request.query);
    response.json(store.listCalls(page, limit));
  });

  app.get("/api/calls/:id", (request, response) => {
    const call = store.getCall(request.params.id);
    if (!call) throw new HttpError(404, "CALL_NOT_FOUND", "Call not found.");
    response.json({ call });
  });

  app.post("/api/mock/calls", async (_request, response) => {
    const call = await calls.createMockCall();
    response.status(201).json({ call });
  });

  app.post("/api/mock/calls/:id/transcript", async (request, response) => {
    const input = mockTranscriptSchema.parse(request.body);
    const call = await calls.addMockTranscript(request.params.id, input.text);
    response.json({ call });
  });

  app.post(
    "/api/mock/calls/:id/audio",
    express.raw({ type: "audio/wav", limit: "2mb" }),
    async (request, response) => {
      if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
        throw new HttpError(400, "INVALID_AUDIO", "Request body must contain a WAV audio recording.");
      }
      const { language } = z.object({ language: speechLanguageSchema }).parse(request.query);
      const call = await calls.addAudioTranscript(
        request.params.id,
        request.body,
        request.get("content-type") ?? "audio/wav",
        language,
      );
      response.json({ call });
    },
  );

  app.post("/api/speech/synthesize", async (request, response) => {
    const input = synthesisSchema.parse(request.body);
    const voices = await textToSpeech.listVoices();
    const isBrowserVoice = textToSpeech.mode === "mock" && input.voiceId.startsWith("browser:");
    if (!isBrowserVoice && !voices.some((voice) => voice.id === input.voiceId)) {
      throw new HttpError(400, "UNSUPPORTED_VOICE", "The selected voice is not available from the configured text-to-speech provider.");
    }
    const result = await textToSpeech.synthesize(input.text, input.voiceId, input.voiceMode);
    if (!result.audio) {
      response.json({ provider: result.provider, audioAvailable: false });
      return;
    }
    response.status(200).type(result.audioContentType ?? "audio/wav").send(Buffer.from(result.audio));
  });

  app.post("/api/calls/:id/answer", async (request, response) => {
    const call = await calls.attend(request.params.id);
    response.json({ call });
  });

  app.post("/api/calls/:id/decline", async (request, response) => {
    const call = await calls.decline(request.params.id);
    response.json({ call });
  });

  app.post("/api/calls/:id/end", async (request, response) => {
    const call = await calls.end(request.params.id);
    response.json({ call });
  });

  app.post("/api/webhooks/telephony/incoming", webhookSignature, (request, response) => {
    const input = incomingWebhookSchema.parse(request.body);
    const result = calls.receiveIncomingWebhook({
      ...input,
      callerNumber: input.callerNumber ?? null,
    });
    response.status(result.duplicate ? 200 : 201).json(result);
  });

  app.post("/api/webhooks/telephony/status", webhookSignature, (request, response) => {
    const input = statusWebhookSchema.parse(request.body);
    const transcript: TranscriptInput[] | undefined = input.transcript?.map((entry) => ({
      speaker: entry.speaker,
      text: entry.text,
      occurredAt: entry.occurredAt,
    }));
    const result = calls.applyStatusWebhook({
      eventId: input.eventId,
      providerCallId: input.providerCallId,
      status: input.status,
      transcript,
    });
    response.json(result);
  });

  app.get("/api/events", (request, response) => {
    response.status(200);
    response.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    response.flushHeaders();
    response.write("retry: 3000\n\n");

    const onCallUpdate = (event: CallEvent) => sendCallEvent(response, "call.updated", event);
    const onTranscript = (event: CallEvent) => sendCallEvent(response, "transcript.added", event);
    const heartbeat = setInterval(() => response.write(": keep-alive\n\n"), 25000);

    events.on("call.updated", onCallUpdate);
    events.on("transcript.added", onTranscript);
    response.on("close", () => {
      clearInterval(heartbeat);
      events.off("call.updated", onCallUpdate);
      events.off("transcript.added", onTranscript);
    });
  });

  app.use((_request, response) => {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "API route not found." } });
  });

  const errors: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
    if (error instanceof ZodError) {
      response.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed.",
          details: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
      });
      return;
    }
    if (error instanceof HttpError) {
      response.status(error.status).json({
        error: { code: error.code, message: error.message },
      });
      return;
    }
    if (error instanceof ProviderError) {
      response.status(502).json({
        error: { code: "SPEECH_PROVIDER_ERROR", message: error.message },
      });
      return;
    }
    if (error instanceof SyntaxError && "status" in error && error.status === 400) {
      response.status(400).json({
        error: { code: "INVALID_JSON", message: "Request body must contain valid JSON." },
      });
      return;
    }
    if (typeof error === "object" && error !== null && "status" in error && error.status === 413) {
      response.status(413).json({
        error: { code: "PAYLOAD_TOO_LARGE", message: "Request body exceeds the configured size limit." },
      });
      return;
    }
    console.error("Unhandled API error:", error);
    response.status(500).json({
      error: { code: "INTERNAL_SERVER_ERROR", message: "The server could not complete the request." },
    });
  };

  app.use(errors);
  return app;
}
