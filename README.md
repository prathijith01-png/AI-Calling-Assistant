# Callnote — AI Call Assistant

Callnote is a React/Vite call-assistant dashboard with a separate Express API. The local setup uses SQLite and explicit mock adapters, so settings, call actions, transcripts, history, and SSE updates can be exercised without placing phone calls or generating audio.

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

The app uses Node's built-in `node:sqlite` module, which requires Node.js 22.13 or newer. SQLite access is isolated in `SqliteStore` so another persistence implementation can replace it.

## Installation and local run

Install dependencies for both workspaces from the project root:

```powershell
npm install
```

Create a local environment file and replace the webhook placeholder with a random secret of at least 32 characters:

```powershell
Copy-Item .env.example .env
```

Run both services together:

```powershell
npm run dev:full
```

Or run the API and frontend in separate terminals:

```powershell
npm run dev:server
```

```powershell
npm run dev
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

The webhook routes return `503` until `WEBHOOK_SECRET` is set. Do not commit `.env` or production credentials.
The app is intended for local development and has no user authentication. Do not bind it to a public interface or expose call data publicly until authentication and authorization are added.

## Mock mode

Mock mode is enabled by default:

- **Start mock call** creates a visibly labeled demo call. It does not contact a phone network.
- Attending a demo stores the assistant introduction as text. No voice audio is synthesized.
- The transcript input accepts typed demo caller text. No microphone is accessed.
- The `olivia`, `daniel`, and `iniya-ta` voice profiles are mock metadata only. They are listed by the active TTS adapter; none creates audio.
- Calls and transcripts are stored in SQLite and appear in Call History. No sample calls are pre-seeded.

Friendly and Professional modes are persisted. `buildAssistantInstructions` includes their tone guidance and Tamil/Tanglish language preference for use by a future conversation-model adapter. No LLM provider is configured in this repository.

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

The repository currently includes working mock adapters and provider interfaces, not vendor SDK integrations. To use real calls or audio, select a telephony/STT/TTS vendor, implement its adapter in `backend/src/providers/`, configure its credentials through environment variables, validate its webhook signatures, and expose only the voices it actually supports. A conversation-model provider is also needed to generate responses from the saved tone and Tamil/Tanglish instructions. Until those adapters and credentials are configured, keep mock mode enabled; real phone calls and audio are not available.
