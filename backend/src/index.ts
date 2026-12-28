import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { SqliteStore } from "./db/store.js";
import { CallEventBus } from "./realtime/events.js";
import { MockSpeechToTextProvider } from "./providers/speech-to-text.js";
import { MockTelephonyProvider } from "./providers/telephony.js";
import { MockTextToSpeechProvider } from "./providers/text-to-speech.js";

const config = loadConfig();
const store = new SqliteStore(config.databasePath);
const events = new CallEventBus();
const app = createApp({
  config,
  store,
  events,
  telephony: new MockTelephonyProvider(),
  speechToText: new MockSpeechToTextProvider(),
  textToSpeech: new MockTextToSpeechProvider(),
});
const server = app.listen(config.port, config.host, () => {
  console.log(`Callnote API listening on http://${config.host}:${config.port} (mock mode: ${config.mockMode})`);
});

function shutdown(): void {
  server.close(() => {
    store.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
