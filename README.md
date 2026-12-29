# Callnote — AI Call Assistant

Callnote is a React/Vite call-assistant dashboard with a separate Express API. The local setup uses SQLite and mock telephony. Browser speech recognition and speech synthesis can be used in the dashboard demo; they do not place real phone calls.

## Architecture

```text
frontend/                    React/Vite dashboard
  src/
    api.js                   HTTP and SSE client
  vite.config.js             Development proxy to the API
backend/
  src/
    app.ts                   Express routes, middleware, and validation
    config.ts                Environment validation
    db/store.ts              SQLite schema and persistence
    providers/               Telephony, STT, and TTS adapter interfaces/mocks
    realtime/events.ts       Server-Sent Events event bus
    security/webhooks.ts     Timestamped HMAC webhook verification
    services/                Call lifecycle and assistant prompt rules
  test/app.test.ts           Supertest integration tests
  data/                      Local SQLite database (ignored by Git)
```

The app uses Node's built-in `node:sqlite` module, which requires Node.js 22.13 or newer. SQLite access is isolated in `SqliteStore` so another persistence implementation can replace it. Azure Speech is optional and supplies cloud recognition and synthesis when its local credentials are configured; telephony remains mock-only.

## Installation and local run

Install dependencies for both workspaces from the project root:

```powershell
npm install
```

Create a local environment file and replace the webhook placeholder with a random secret of at least 32 characters:

```powershell
Copy-Item .env.example .env
```

Run both services together from the project root:

```powershell
npm run dev
```

Or run the API and frontend in separate terminals:

```powershell
npm run dev:server
```

```powershell
npm run dev:frontend
```

The frontend is available at `http://localhost:5173`; the API listens at `http://127.0.0.1:3002`. The frontend workspace's Vite config proxies `/api` requests to the backend.

## Environment configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3002` | API port |
| `HOST` | `127.0.0.1` | API bind address; localhost-only by default |
| `DATABASE_PATH` | `backend/data/callnote.sqlite` | SQLite file path, relative to the project root |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated allowed browser origins |
| `WEBHOOK_SECRET` | unset | Shared secret for signed provider webhook requests; use at least 32 random characters |
| `MOCK_MODE` | `true` | Enables demo-call and typed demo-transcript endpoints |
| `AZURE_SPEECH_KEY` | unset | Optional Azure Speech resource key; keep this only in the local `.env` |
| `AZURE_SPEECH_REGION` | unset | Region for the Azure Speech resource; must be set together with the key |
| `HF_TOKEN` | unset | Hugging Face access token for the Indic Parler-TTS Space/model; keep this only in local `.env` |
| `HF_SPACE_ID` | `ai4bharat/indic-parler-tts` | Hugging Face Space ID; use your own duplicated Space if the public demo is paused |

The webhook routes return `503` until `WEBHOOK_SECRET` is set. Do not commit `.env` or production credentials.
The app is intended for local development and has no user authentication. Do not bind it to a public interface or expose call data publicly until authentication and authorization are added.

## Mock mode

Mock telephony is enabled by default:

- **Start mock call** creates a visibly labeled demo call. It does not contact a phone network.
- Attending a demo stores the assistant introduction as text and plays it through Hugging Face Indic Parler-TTS when `HF_TOKEN` is configured, or Azure Speech when Azure credentials are configured. Hugging Face takes priority if both are set. Without either provider, audio playback is unavailable rather than substituting an unrelated system voice.
- The **Record** control uses Azure STT when configured. Otherwise, **Speak** uses the browser's speech-recognition API; typing a demo message remains available.
- Voice selection lists the Tamil female voice option provided by the configured TTS provider. Indic Parler-TTS uses a Jaya Tamil voice prompt; Azure lists only Tamil female neural voices actually exposed by the resource. No custom child voice is included.
- Browser speech recognition requires a working microphone and browser permission; the browser may use its own speech service. Audio for Azure recognition is sent to Azure Speech.
- Calls and transcripts are stored in SQLite and appear in Call History. No sample calls are pre-seeded.

Friendly and Professional modes are persisted. `buildAssistantInstructions` includes their tone guidance and Tamil/Tanglish language preference for use by a future conversation-model adapter. No LLM provider is configured in this repository.

## Speech provider setup

### Hugging Face Indic Parler-TTS

1. Sign in to Hugging Face and request/accept access to each gated model repository used by the Space. The startup error may name `ai4bharat/indic-parler-tts-pretrained`.
2. Create a Hugging Face user access token with read access. Add it as a **Secret** named `HF_TOKEN` in your duplicated Space's **Settings → Variables and secrets**, so its Python runtime can download gated model weights.
3. Add the same new token as `HF_TOKEN` in your local `.env` for this app's backend-to-Space requests. Never put the token in `.env.example`, source code, or chat.
4. Restart the duplicated Space and wait for its runtime to show **Running**. Set `HF_SPACE_ID=your-account/your-space` in local `.env`, then restart `npm run dev`.
5. The Space uses hosted ZeroGPU. Availability, queue, and account quota can vary; text sent for synthesis is processed by Hugging Face. The integration uses a Tamil female voice description with the Jaya speaker.

### Azure Speech (optional)

Create an Azure Speech resource and copy its key and region into the local `.env` file. Azure handles STT when configured and handles TTS when no `HF_TOKEN` is configured. The language selector supports Tamil, English (India), and Tamil + English detection. Recorded audio is converted to 16 kHz mono WAV in the browser and sent to Azure for transcription, up to 14 seconds per recording.

Tamil + English mode detects one language for each short utterance; it does not guarantee accurate language switching inside a single sentence. The audio is sent to Azure Speech for processing. If Azure is not configured, browser speech recognition is used when supported and is clearly labeled as the less-accurate fallback. Tamil female voice playback uses Hugging Face when `HF_TOKEN` is configured, Azure otherwise when configured, and remains unavailable if neither provider is set up. Cloud speech only handles the mock dashboard interaction; this project still does not place or answer real phone calls.

If browser recognition reports `audio-capture`, check that a microphone is connected and selected in Windows **Settings → System → Sound → Input**, allow microphone access in Windows privacy settings and the browser's site settings, and close other apps that may be using the microphone. Reload the page and retry; typing a demo caller message remains available.

## API

All API responses use JSON unless otherwise noted. Validation errors return `400`; unknown calls return `404`; invalid call-state transitions return `409`.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | API and database health |
| `GET` | `/api/assistant/settings` | Read assistant settings |
| `PUT` | `/api/assistant/settings` | Validate and save assistant settings |
| `GET` | `/api/voices` | List voices exposed by the active TTS adapter |
| `GET` | `/api/calls/active` | Read the current incoming or active call |
| `GET` | `/api/calls?page=1&limit=10` | Paginated call history |
| `GET` | `/api/calls/:id` | Call details and persisted transcript |
| `POST` | `/api/mock/calls` | Create a mock incoming call |
| `POST` | `/api/mock/calls/:id/transcript` | Add typed caller text to a mock transcript |
| `POST` | `/api/mock/calls/:id/audio?language=mixed` | Transcribe WAV audio with configured Azure Speech |
| `POST` | `/api/speech/synthesize` | Synthesize configured assistant intro to WAV when Azure is active |
| `POST` | `/api/calls/:id/answer` | Attend an incoming mock call |
| `POST` | `/api/calls/:id/decline` | Decline an incoming mock call |
| `POST` | `/api/calls/:id/end` | End an answered mock call |
| `GET` | `/api/events` | SSE stream for `call.updated` and `transcript.added` |
| `POST` | `/api/webhooks/telephony/incoming` | Record a provider incoming-call event |
| `POST` | `/api/webhooks/telephony/status` | Record provider status and transcript events |

### Webhook signing

Webhook requests must send the raw JSON body with:

- `x-callnote-timestamp`: Unix timestamp in seconds (must be within five minutes)
- `x-callnote-signature`: `sha256=<hex HMAC-SHA256>`

The signature is calculated over `timestamp + "." + rawRequestBody` using `WEBHOOK_SECRET`. `eventId` values are stored to prevent repeat processing. The included webhook format is provider-neutral; a real telephony vendor still needs an adapter that validates that vendor's signature and maps its events to this API.

## Tests and production builds

```powershell
npm test
npm run build:server
npm run build
```

Run the compiled API after building:

```powershell
npm run start:server
```

## Real provider setup

The repository includes browser speech for dashboard demos and mock telephony adapters, not vendor SDK integrations. Browser STT/TTS does not process a real phone call. To use real calls or call audio, select a telephony/STT/TTS vendor, implement its adapter in `backend/src/providers/`, configure its credentials through environment variables, validate its webhook signatures, and expose only the voices it actually supports. A conversation-model provider is also needed to generate responses from the saved tone and Tamil/Tanglish instructions. Until those adapters and credentials are configured, keep mock mode enabled; real phone calls are not available.
