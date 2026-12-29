import { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  History,
  Mic2,
  Phone,
  PhoneOff,
  Settings2,
  Sparkles,
  X,
} from "lucide-react";
import {
  answerCall,
  createMockCall,
  declineCall,
  endCall,
  getActiveCall,
  getCallDetails,
  getCalls,
  getHealth,
  getSettings,
  getVoices,
  sendAudioTranscript,
  sendMockTranscript,
  synthesizeSpeech,
  subscribeToCallEvents,
  updateSettings,
} from "./api.js";
import {
  encodeRecordingAsWav,
  getSpeechRecognitionConstructor,
} from "./browserSpeech.js";

const phases = [
  { id: "incoming", label: "Incoming" },
  { id: "connecting", label: "Connecting" },
  { id: "listening", label: "Listening" },
  { id: "speaking", label: "Speaking" },
];

function errorMessage(error) {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}

function formatTime(value) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function formatShortTime(value) {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

function formatDuration(seconds) {
  if (seconds === null || seconds === undefined) return "—";
  if (seconds < 60) return `${seconds} sec`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${minutes} min ${String(remainingSeconds).padStart(2, "0")} sec`;
}

function callerInitials(name) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
}

function SettingsPanel({
  settings,
  voices,
  speechToTextMode,
  textToSpeechMode,
  loading,
  error,
  saving,
  saved,
  onRetry,
  onChange,
  onSave,
}) {
  return (
    <section className="settings-card surface-card" aria-labelledby="settings-title">
      <div className="section-heading">
        <div className="heading-icon">
          <Settings2 size={17} strokeWidth={1.8} />
        </div>
        <div>
          <h2 id="settings-title">Assistant settings</h2>
          <p>Make your assistant feel like you.</p>
        </div>
      </div>

      {!settings ? (
        <div className="api-state" role={error ? "alert" : "status"}>
          <p>{error || (loading ? "Loading assistant settings…" : "Settings are unavailable.")}</p>
          {error && <button className="secondary-button" type="button" onClick={onRetry}>Retry</button>}
        </div>
      ) : (
        <form className="settings-form" onSubmit={onSave}>
          <label className="field">
            <span className="field-label">Assistant name</span>
            <input
              value={settings.assistantName}
              onChange={(event) => onChange("assistantName", event.target.value)}
              maxLength={40}
              required
            />
          </label>

          <label className="field">
            <span className="field-label">AI introduction</span>
            <textarea
              value={settings.introduction}
              onChange={(event) => onChange("introduction", event.target.value)}
              rows={4}
              maxLength={280}
              required
            />
            <span className="field-hint">The first thing callers will hear.</span>
          </label>

          <label className="field">
            <span className="field-label">Custom instructions</span>
            <textarea
              value={settings.customInstructions}
              onChange={(event) => onChange("customInstructions", event.target.value)}
              rows={4}
              maxLength={400}
            />
            <span className="field-hint">Give your assistant a little direction.</span>
          </label>

          <div className="field">
            <span className="field-label">Voice mode</span>
            <div className="mode-options" role="group" aria-label="Voice mode">
              {[
                ["friendly", "Friendly"],
                ["professional", "Professional"],
              ].map(([value, label]) => (
                <button
                  className={`mode-option${settings.voiceMode === value ? " is-selected" : ""}`}
                  type="button"
                  key={value}
                  aria-pressed={settings.voiceMode === value}
                  onClick={() => onChange("voiceMode", value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <label className="field">
            <span className="field-label">Tamil female voice</span>
            <span className="select-wrap">
              <select
                value={voices.some((voice) => voice.id === settings.voiceId) ? settings.voiceId : ""}
                onChange={(event) => onChange("voiceId", event.target.value)}
                disabled={!voices.length}
              >
                {voices.length
                  ? voices.map((voice) => <option value={voice.id} key={voice.id}>{voice.name}</option>)
                  : <option value="">Tamil female voice requires Azure Speech</option>}
              </select>
              <ChevronDown size={16} aria-hidden="true" />
            </span>
            <span className="field-hint">
              {voices.length
                ? "Tamil female voice from the configured provider · Friendly mode is warm and conversational."
                : textToSpeechMode === "real"
                  ? "No Tamil female neural voice was returned by the configured provider."
                  : "Configure HF_TOKEN for the Hugging Face model or Azure Speech. Other system voices are not offered."}
            </span>
          </label>

          {error && <p className="form-error" role="alert">{error}</p>}
          <button className={`save-button${saved ? " is-saved" : ""}`} type="submit" disabled={saving}>
            {saved ? <Check size={16} /> : null}
            {saving ? "Saving…" : saved ? "Settings saved" : "Save settings"}
          </button>
        </form>
      )}

      <div className="privacy-note">
        <CircleHelp size={15} strokeWidth={1.7} />
        <span>
          {speechToTextMode === "real"
            ? "Microphone audio is sent to Azure for transcription."
            : "Speech recognition uses this browser."}{" "}
          {textToSpeechMode === "real"
            ? "Tamil voice audio is synthesized by the configured provider."
            : "Configure Hugging Face or Azure to enable Tamil female voice audio."}{" "}
          Phone calls remain mock-only.
        </span>
      </div>
    </section>
  );
}

function Waveform({ active }) {
  return (
    <div className={`waveform${active ? " waveform-active" : ""}`} aria-hidden="true">
      {Array.from({ length: 31 }, (_, index) => (
        <span key={index} style={{ "--bar": index }} />
      ))}
    </div>
  );
}

function CallPanel({
  call,
  mockMode,
  busy,
  error,
  voiceNotice,
  transcriptBusy,
  speechListening,
  speechRecognitionSupported,
  speechToTextMode,
  textToSpeechMode,
  speechLanguage,
  onStartDemo,
  onAttend,
  onDecline,
  onEnd,
  onSendTranscript,
  onStartSpeechInput,
  onStopSpeechInput,
  onSpeechLanguageChange,
}) {
  const [mockText, setMockText] = useState("");
  const callState = call?.status ?? "idle";
  const canControlCall = Boolean(call?.isMock && mockMode);
  const activePhase = phases.findIndex((phase) => phase.id === callState);
  const phaseLabel = call
    ? callState === "incoming"
      ? "Incoming call"
      : callState === "connecting"
        ? "Connecting your call"
        : callState === "listening" || callState === "speaking"
          ? "Call in progress"
          : "Call status"
    : "No active call";

  async function submitMockTranscript(event) {
    event.preventDefault();
    if (!mockText.trim()) return;
    const succeeded = await onSendTranscript(mockText.trim());
    if (succeeded) setMockText("");
  }

  return (
    <div className="call-column">
      <section className="call-card surface-card" aria-labelledby="call-title">
        <div className="call-topline">
          <div className="call-title-block">
            <span className="eyebrow">CALL STATUS</span>
            <h2 id="call-title">{phaseLabel}</h2>
          </div>
          <span className={`live-badge${!call || callState === "incoming" ? " is-muted" : ""}`}>
            <span />
            {call ? call.isMock ? "MOCK DEMO" : callState === "incoming" ? "WAITING" : "LIVE" : "IDLE"}
          </span>
        </div>

        <div className="caller-stage">
          <div className={`avatar-wrap${call && ["listening", "speaking"].includes(callState) ? " is-listening" : ""}`}>
            <Waveform active={Boolean(call && ["connecting", "listening", "speaking"].includes(callState))} />
            <div className="caller-avatar" aria-label={call ? `${call.callerName} avatar` : "No caller"}>
              <span>{call ? callerInitials(call.callerName) : "—"}</span>
            </div>
          </div>
          <h3>{call?.callerName ?? "Waiting for a call"}</h3>
          <p className="caller-number">
            {call?.callerNumber ?? (call?.isMock ? "No phone connection · demo only" : "No caller connected")}
          </p>
          <div className="call-caption">
            <AudioLines size={14} strokeWidth={1.8} />
            <span>
              {!call
                ? "No incoming calls"
                : call.isMock
                  ? callState === "incoming"
                    ? "Mock incoming call · no phone connection"
                    : textToSpeechMode === "real"
                      ? "Mock session · configured speech enabled"
                      : "Mock session · Tamil voice output unavailable"
                  : callState === "incoming"
                    ? "Incoming call from telephony provider"
                    : callState === "connecting"
                      ? "Securely connecting…"
                      : "Your assistant is listening"}
            </span>
          </div>
        </div>

        <div className="call-actions">
          {!call ? (
            mockMode ? (
              <button className="call-action attend-action" type="button" onClick={onStartDemo} disabled={busy}>
                <span className="action-icon"><Phone size={17} /></span>
                {busy ? "Starting…" : "Start mock call"}
              </button>
            ) : (
              <span className="empty-call-note">Waiting for an incoming call</span>
            )
          ) : callState === "incoming" ? (
            <>
              <button className="call-action decline-action" type="button" onClick={onDecline} disabled={busy || !canControlCall}>
                <span className="action-icon"><PhoneOff size={17} /></span>
                Decline
              </button>
              <button className="call-action attend-action" type="button" onClick={onAttend} disabled={busy || !canControlCall}>
                <span className="action-icon"><Phone size={17} /></span>
                {busy ? "Connecting…" : "Attend"}
              </button>
            </>
          ) : (
            <button className="call-action decline-action" type="button" onClick={onEnd} disabled={busy || !canControlCall}>
              <span className="action-icon"><PhoneOff size={17} /></span>
              {busy ? "Ending…" : "End call"}
            </button>
          )}
        </div>

        {call && !call.isMock && (
          <p className="provider-note" role="status">
            Call controls require a configured telephony provider.
          </p>
        )}

        {error && <p className="form-error call-error" role="alert">{error}</p>}
        {call && voiceNotice && <p className="call-notice" role="status">{voiceNotice}</p>}

        <div className="phase-track" aria-label="Call phases">
          {phases.map((phase, index) => {
            const completed = index < activePhase;
            const current = index === activePhase;
            return (
              <div
                className={`phase${completed ? " is-complete" : ""}${current ? " is-current" : ""}`}
                key={phase.id}
                aria-current={current ? "step" : undefined}
              >
                <span className="phase-marker">{completed ? <Check size={11} /> : index + 1}</span>
                <span>{phase.label}</span>
              </div>
            );
          })}
        </div>
      </section>

      <section className="conversation-card surface-card" aria-labelledby="conversation-title">
        <div className="conversation-heading">
          <div>
            <span className="eyebrow">TRANSCRIPT</span>
            <h2 id="conversation-title">Live conversation</h2>
          </div>
          <span className="sample-tag"><span /> From backend</span>
        </div>

        <div className="messages" role="log" aria-live="polite">
          {call?.transcript?.length ? call.transcript.map((message) => (
            <article className={`message ${message.speaker}`} key={message.id}>
              <div className="message-meta">
                <span className="message-speaker">
                  {message.speaker === "caller" ? call.callerName : "Assistant"}
                </span>
                <time dateTime={message.occurredAt}>{formatShortTime(message.occurredAt)}</time>
              </div>
              <p>{message.text}</p>
            </article>
          )) : (
            <p className="empty-transcript">
              {call ? "The transcript will appear here as the call progresses." : "Call transcripts will appear here."}
            </p>
          )}
          {callState === "listening" && (
            <div className="listening-indicator" aria-label="Listening">
              <span />
              <span />
              <span />
              <span className="listening-label">Listening</span>
            </div>
          )}
        </div>

        {call?.isMock && callState === "listening" && (
          <form className="mock-transcript-form" onSubmit={submitMockTranscript}>
            <button
              className={`secondary-button speech-input-button${speechListening ? " is-recording" : ""}`}
              type="button"
              onClick={speechListening ? onStopSpeechInput : onStartSpeechInput}
              disabled={transcriptBusy || (!speechRecognitionSupported && !speechListening)}
              aria-pressed={speechListening}
              title={speechRecognitionSupported
                ? speechToTextMode === "real" ? "Record up to 14 seconds for Azure transcription" : "Speak a demo caller message"
                : "Speech recognition is not supported by this browser"}
            >
              <Mic2 size={13} />
              {speechListening ? speechToTextMode === "real" ? "Stop & transcribe" : "Stop" : speechToTextMode === "real" ? "Record" : "Speak"}
            </button>
            <label className="speech-language-wrap" aria-label="Recognition language">
              <select aria-label="Recognition language" value={speechLanguage} onChange={(event) => onSpeechLanguageChange(event.target.value)}>
                <option value="mixed">Tamil + English</option>
                <option value="ta-IN">Tamil</option>
                <option value="en-IN">English (India)</option>
              </select>
            </label>
            <input
              aria-label="Demo caller transcript"
              placeholder="Type a demo caller message…"
              maxLength={2000}
              value={mockText}
              onChange={(event) => setMockText(event.target.value)}
            />
            <button className="secondary-button" type="submit" disabled={transcriptBusy || !mockText.trim()}>
              {transcriptBusy ? "Sending…" : "Send demo"}
            </button>
          </form>
        )}

        <div className="transcript-footnote">
          <Mic2 size={14} />
          <span>{call?.isMock
            ? speechToTextMode === "real"
              ? "Azure speech · mixed mode detects one language per utterance; code-switching may vary."
              : speechLanguage === "mixed"
                ? "Browser fallback · less accurate; mixed-language recognition varies (Tamil locale by default)."
                : "Browser recognition fallback · less accurate; configure Azure credentials for cloud recognition."
            : "Transcript updates arrive from the call provider."}</span>
        </div>
      </section>
    </div>
  );
}

function CallDetailsDialog({ call, onClose }) {
  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div className="call-detail-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="call-detail-card surface-card" role="dialog" aria-modal="true" aria-labelledby="call-detail-title">
        <div className="call-detail-heading">
          <div>
            <span className="eyebrow">CALL DETAILS</span>
            <h2 id="call-detail-title">{call.callerName}</h2>
          </div>
          <button className="icon-button" type="button" aria-label="Close call details" onClick={onClose}>
            <X size={17} />
          </button>
        </div>
        <p className="detail-subtitle">
          {call.callerNumber ?? "No phone connection"} · {formatTime(call.startedAt)}
        </p>
        {call.isMock && <span className="mock-record-label">Mock demo · no real call</span>}
        <div className="detail-transcript" role="log">
          {call.transcript.length ? call.transcript.map((entry) => (
            <article className={`message ${entry.speaker}`} key={entry.id}>
              <div className="message-meta">
                <span className="message-speaker">{entry.speaker === "caller" ? call.callerName : "Assistant"}</span>
                <time dateTime={entry.occurredAt}>{formatShortTime(entry.occurredAt)}</time>
              </div>
              <p>{entry.text}</p>
            </article>
          )) : <p className="empty-transcript">No transcript was recorded for this call.</p>}
        </div>
      </section>
    </div>
  );
}

function CallHistory({ calls, page, limit, total, loading, error, onPageChange, onSelectCall, onRetry }) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return (
    <section className="history-card surface-card" aria-labelledby="history-title">
      <div className="history-heading">
        <div className="section-heading">
          <div className="heading-icon">
            <History size={17} strokeWidth={1.8} />
          </div>
          <div>
            <h1 id="history-title">Call history</h1>
            <p>Review recent calls with your assistant.</p>
          </div>
        </div>
        <span className="sample-tag"><span /> Saved calls</span>
      </div>

      {error && (
        <p className="form-error history-error" role="alert">
          {error}
          <button className="secondary-button" type="button" onClick={onRetry}>Retry</button>
        </p>
      )}
      {loading ? (
        <p className="api-state" role="status">Loading call history…</p>
      ) : calls.length ? (
        <div className="history-list">
          {calls.map((call) => (
            <button
              className="history-entry"
              type="button"
              key={call.id}
              onClick={() => onSelectCall(call.id)}
              aria-label={`View ${call.isMock ? "mock " : ""}call details for ${call.callerName}`}
            >
              <span className="history-avatar" aria-hidden="true">{callerInitials(call.callerName)}</span>
              <span className="history-details">
                <span className="history-name">{call.callerName}</span>
                <span className="history-phone">{call.callerNumber ?? (call.isMock ? "Mock demo · no phone" : "Number unavailable")}</span>
              </span>
              <span className="history-time">
                <span><Clock3 size={13} />{formatTime(call.startedAt)}</span>
                <span>{formatDuration(call.durationSeconds)}</span>
              </span>
              <span className="history-tags">
                {call.isMock && <span className="mock-record-label">Mock</span>}
                <span className={`history-status status-${call.status}`}>{call.status}</span>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="history-empty">
          <History size={20} />
          <p>No calls have been recorded yet.</p>
          <span>Completed, missed, and declined calls will appear here.</span>
        </div>
      )}

      {total > limit && (
        <div className="history-pagination">
          <span>{total} calls · Page {page} of {totalPages}</span>
          <div>
            <button className="secondary-button" type="button" onClick={() => onPageChange(page - 1)} disabled={loading || page <= 1}>
              Previous
            </button>
            <button className="secondary-button" type="button" onClick={() => onPageChange(page + 1)} disabled={loading || page >= totalPages}>
              Next
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export default function App() {
  const recognitionRef = useRef(null);
  const recorderRef = useRef(null);
  const recordingStreamRef = useRef(null);
  const recordingTimerRef = useRef(null);
  const audioRef = useRef(null);
  const audioUrlRef = useRef(null);
  const [activePage, setActivePage] = useState("dashboard");
  const [settings, setSettings] = useState(null);
  const [voices, setVoices] = useState([]);
  const [speechToTextMode, setSpeechToTextMode] = useState("mock");
  const [textToSpeechMode, setTextToSpeechMode] = useState("mock");
  const [speechLanguage, setSpeechLanguage] = useState("mixed");
  const [activeCall, setActiveCall] = useState(null);
  const [mockMode, setMockMode] = useState(true);
  const [initialLoading, setInitialLoading] = useState(true);
  const [initialError, setInitialError] = useState("");
  const [backendStatus, setBackendStatus] = useState("checking");
  const [retryToken, setRetryToken] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const [callBusy, setCallBusy] = useState(false);
  const [callError, setCallError] = useState("");
  const [voiceNotice, setVoiceNotice] = useState("");
  const [transcriptBusy, setTranscriptBusy] = useState(false);
  const [speechListening, setSpeechListening] = useState(false);
  const [history, setHistory] = useState({ items: [], page: 1, limit: 10, total: 0 });
  const [historyPage, setHistoryPage] = useState(1);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [callDetails, setCallDetails] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function loadDashboard() {
      setInitialLoading(true);
      setInitialError("");
      setSettingsError("");
      try {
        const [health, loadedSettings, activeResponse] = await Promise.all([
          getHealth(),
          getSettings(),
          getActiveCall(),
        ]);
        if (cancelled) return;
        let voiceResponse;
        let voiceError = "";
        try {
          voiceResponse = await getVoices();
        } catch (error) {
          voiceError = errorMessage(error);
        }
        if (cancelled) return;
        const availableVoices = voiceResponse?.providerMode === "real" ? voiceResponse.voices : [];
        setSettings({
          ...loadedSettings,
          voiceId: availableVoices.some((voice) => voice.id === loadedSettings.voiceId)
            ? loadedSettings.voiceId
            : availableVoices[0]?.id ?? loadedSettings.voiceId,
        });
        setVoices(availableVoices);
        setSettingsError(voiceError);
        setSpeechToTextMode(health.providerModes.speechToText);
        setTextToSpeechMode(voiceResponse?.providerMode ?? health.providerModes.textToSpeech);
        setActiveCall(activeResponse.call);
        setMockMode(health.mockMode);
        setBackendStatus("connected");
      } catch (error) {
        if (cancelled) return;
        setBackendStatus("offline");
        setInitialError(errorMessage(error));
      } finally {
        if (!cancelled) setInitialLoading(false);
      }
    }
    void loadDashboard();
    return () => {
      cancelled = true;
    };
  }, [retryToken]);

  useEffect(() => () => {
    recognitionRef.current?.abort();
    discardAzureRecording(false);
    audioRef.current?.pause();
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
  }, []);

  useEffect(() => {
    if (!activeCall || !["listening", "speaking"].includes(activeCall.status)) {
      discardAzureRecording();
    }
  }, [activeCall?.id, activeCall?.status]);

  useEffect(() => {
    let cancelled = false;
    setHistoryLoading(true);
    setHistoryError("");
    getCalls(historyPage, history.limit)
      .then((response) => {
        if (!cancelled) setHistory(response);
      })
      .catch((error) => {
        if (!cancelled) setHistoryError(errorMessage(error));
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [historyPage, history.limit, historyRefresh]);

  useEffect(() => {
    const stream = subscribeToCallEvents();
    const onUpdate = (event) => {
      if (!(event instanceof MessageEvent)) return;
      try {
        const payload = JSON.parse(event.data);
        const call = payload?.call;
        if (!call?.id || !call?.status) throw new Error("Call event did not contain a valid call.");
        setActiveCall(["incoming", "connecting", "listening", "speaking"].includes(call.status) ? call : null);
        setBackendStatus("connected");
        setHistoryRefresh((value) => value + 1);
      } catch (error) {
        setCallError(errorMessage(error));
      }
    };
    stream.onopen = () => setBackendStatus("connected");
    stream.onerror = () => setBackendStatus("offline");
    stream.addEventListener("call.updated", onUpdate);
    stream.addEventListener("transcript.added", onUpdate);
    return () => {
      stream.removeEventListener("call.updated", onUpdate);
      stream.removeEventListener("transcript.added", onUpdate);
      stream.close();
    };
  }, []);

  function updateSetting(field, value) {
    setSettings((current) => current ? { ...current, [field]: value } : current);
    setSaved(false);
    setSettingsError("");
  }

  async function saveSettings(event) {
    event.preventDefault();
    if (!settings) return;
    setSaving(true);
    setSaved(false);
    setSettingsError("");
    try {
      const settingsInput = {
        assistantName: settings.assistantName,
        introduction: settings.introduction,
        customInstructions: settings.customInstructions,
        voiceMode: settings.voiceMode,
        voiceId: settings.voiceId,
      };
      setSettings(await updateSettings(settingsInput));
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2200);
    } catch (error) {
      setSettingsError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function startDemo() {
    setCallBusy(true);
    setCallError("");
    setVoiceNotice("");
    try {
      setActiveCall(await createMockCall());
      setHistoryRefresh((value) => value + 1);
    } catch (error) {
      setCallError(errorMessage(error));
    } finally {
      setCallBusy(false);
    }
  }

  async function runCallAction(action) {
    if (!activeCall) return;
    setCallBusy(true);
    setCallError("");
    setVoiceNotice("");
    try {
      const updated = await action(activeCall.id);
      setActiveCall(["incoming", "connecting", "listening", "speaking"].includes(updated.status) ? updated : null);
      setHistoryRefresh((value) => value + 1);
      return updated;
    } catch (error) {
      setCallError(errorMessage(error));
      return null;
    } finally {
      setCallBusy(false);
    }
  }

  async function attendCall() {
    const updated = await runCallAction(answerCall);
    if (!updated || !settings) return;
    if (textToSpeechMode !== "real") {
      setVoiceNotice("Call is listening, but Tamil female voice playback needs HF_TOKEN or Azure Speech. You can still type a demo caller message.");
      return;
    }
    try {
      const audio = await synthesizeSpeech(settings.introduction, settings.voiceId, settings.voiceMode);
      if (!audio) throw new Error("The configured text-to-speech provider did not return audio.");
      releaseAudioPlayback();
      const url = URL.createObjectURL(audio);
      audioUrlRef.current = url;
      const player = new Audio(url);
      audioRef.current = player;
      player.onended = releaseAudioPlayback;
      player.onerror = () => {
        releaseAudioPlayback();
        setCallError("Azure speech audio could not be played by this browser.");
      };
      await player.play();
    } catch (error) {
      releaseAudioPlayback();
      setCallError(errorMessage(error));
    }
  }

  function releaseAudioPlayback() {
    audioRef.current?.pause();
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioRef.current = null;
    audioUrlRef.current = null;
  }

  function startSpeechInput() {
    if (!activeCall) return;
    if (speechToTextMode === "real") {
      void startAzureRecording();
      return;
    }

    const SpeechRecognition = getSpeechRecognitionConstructor();
    if (!SpeechRecognition) {
      setCallError("Speech recognition is not supported by this browser. You can type a demo message instead.");
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = speechLanguage === "mixed"
      ? "ta-IN"
      : speechLanguage;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const text = event.results?.[0]?.[0]?.transcript?.trim();
      if (text) void submitMockTranscript(text);
    };
    recognition.onerror = (event) => {
      if (event.error !== "aborted") {
        const messages = {
          "audio-capture": "No microphone input is available. Connect or enable a microphone, check Windows Sound input and browser microphone permission, then reload. You can type the caller message instead.",
          "not-allowed": "Microphone permission was denied. Allow microphone access for this browser in Windows privacy settings and the browser site settings, then reload.",
          "no-speech": "No speech was detected. Check the selected microphone and speak again, or type the caller message.",
          "network": "The browser speech service could not be reached. Check your connection or configure Azure Speech.",
          "service-not-allowed": "This browser does not allow its speech service. Configure Azure Speech or type the caller message.",
        };
        setCallError(messages[event.error] || `Speech recognition failed (${event.error}). You can type the caller message instead.`);
      }
      recognitionRef.current = null;
      setSpeechListening(false);
    };
    recognition.onend = () => {
      recognitionRef.current = null;
      setSpeechListening(false);
    };

    try {
      recognitionRef.current = recognition;
      recognition.start();
      setSpeechListening(true);
      setCallError("");
    } catch (error) {
      recognitionRef.current = null;
      setSpeechListening(false);
      setCallError(errorMessage(error));
    }
  }

  async function startAzureRecording() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setCallError("This browser cannot record microphone audio for Azure Speech.");
      return;
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const mimeType = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus"]
        .find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onstop = () => {
        window.clearTimeout(recordingTimerRef.current);
        recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;
        recorderRef.current = null;
        setSpeechListening(false);
        if (!chunks.length) {
          setCallError("No audio was recorded. Check microphone permission and try again.");
          return;
        }
        setTranscriptBusy(true);
        setCallError("");
        void (async () => {
          try {
            const wav = await encodeRecordingAsWav(new Blob(chunks, { type: recorder.mimeType }));
            const updated = await sendAudioTranscript(activeCall.id, wav, speechLanguage);
            setActiveCall(updated);
          } catch (error) {
            setCallError(errorMessage(error));
          } finally {
            setTranscriptBusy(false);
          }
        })();
      };
      recorder.onerror = () => setCallError("Microphone recording failed. Check the browser's microphone permission.");
      recordingStreamRef.current = stream;
      recorderRef.current = recorder;
      recorder.start();
      setSpeechListening(true);
      setCallError("");
      recordingTimerRef.current = window.setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, 14000);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      setCallError(error instanceof Error && error.name === "NotAllowedError"
        ? "Microphone permission was denied. Allow microphone access and try again."
        : errorMessage(error));
    }
  }

  function stopSpeechInput() {
    if (recorderRef.current?.state === "recording") {
      window.clearTimeout(recordingTimerRef.current);
      recorderRef.current.stop();
      return;
    }
    recognitionRef.current?.stop();
  }

  function discardAzureRecording(updateState = true) {
    const recorder = recorderRef.current;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state === "recording") recorder.stop();
    }
    window.clearTimeout(recordingTimerRef.current);
    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    recordingStreamRef.current = null;
    recorderRef.current = null;
    if (updateState) setSpeechListening(false);
  }

  async function submitMockTranscript(text) {
    if (!activeCall) return false;
    setTranscriptBusy(true);
    setCallError("");
    try {
      setActiveCall(await sendMockTranscript(activeCall.id, text));
      return true;
    } catch (error) {
      setCallError(errorMessage(error));
      return false;
    } finally {
      setTranscriptBusy(false);
    }
  }

  async function showCallDetails(id) {
    setDetailsLoading(true);
    setHistoryError("");
    try {
      setCallDetails(await getCallDetails(id));
    } catch (error) {
      setHistoryError(errorMessage(error));
    } finally {
      setDetailsLoading(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="site-header">
        <a className="brand" href="#" aria-label="Callnote home">
          <span className="brand-mark"><AudioLines size={18} strokeWidth={2} /></span>
          <span>callnote<span className="brand-period">.</span></span>
        </a>
        <button
          className={`history-nav${activePage === "history" ? " is-active" : ""}`}
          type="button"
          aria-current={activePage === "history" ? "page" : undefined}
          onClick={() => {
            setActivePage(activePage === "history" ? "dashboard" : "history");
            setCallDetails(null);
          }}
        >
          <History size={15} strokeWidth={1.9} />
          <span>{activePage === "history" ? "Dashboard" : "Call history"}</span>
        </button>
        <div className="header-context">
          <span className="header-divider" />
          <span>AI call assistant</span>
        </div>
        <div className="header-right">
          <span className={`local-indicator${backendStatus === "offline" ? " is-offline" : ""}`} role="status">
            <span />
            {backendStatus === "checking" ? "Connecting…" : backendStatus === "offline" ? "Backend offline" : "Mock backend"}
          </span>
          <span className="header-avatar">{settings?.assistantName?.charAt(0).toUpperCase() ?? "C"}</span>
        </div>
      </header>

      <main className="workspace">
        {initialError && (
          <div className="app-error" role="alert">
            <span>Backend connection failed: {initialError}</span>
            <button className="secondary-button" type="button" onClick={() => setRetryToken((value) => value + 1)}>
              Retry
            </button>
          </div>
        )}

        <div className="dashboard-view" hidden={activePage !== "dashboard"}>
          <div className="page-intro">
            <div>
              <div className="intro-kicker"><Sparkles size={14} /> YOUR CALL SPACE</div>
              <h1>A little more human, <span>every call.</span></h1>
              <p>Set up your assistant, then see how a call feels.</p>
            </div>
            <div className="intro-aside">
              <span className="intro-aside-icon"><AudioLines size={17} /></span>
              <span>Everything you need,<br />nothing you don’t.</span>
            </div>
          </div>

          <div className="dashboard-grid">
            <SettingsPanel
              settings={settings}
              voices={voices}
              speechToTextMode={speechToTextMode}
              textToSpeechMode={textToSpeechMode}
              loading={initialLoading}
              error={settingsError || (!settings ? initialError : "")}
              saving={saving}
              saved={saved}
              onRetry={() => setRetryToken((value) => value + 1)}
              onChange={updateSetting}
              onSave={saveSettings}
            />
            <CallPanel
              call={activeCall}
              mockMode={mockMode}
              busy={callBusy}
              error={callError}
              voiceNotice={voiceNotice}
              transcriptBusy={transcriptBusy}
              speechToTextMode={speechToTextMode}
              textToSpeechMode={textToSpeechMode}
              speechLanguage={speechLanguage}
              onStartDemo={startDemo}
              onAttend={() => void attendCall()}
              onDecline={() => void runCallAction(declineCall)}
              onEnd={() => {
                releaseAudioPlayback();
                recognitionRef.current?.abort();
                stopSpeechInput();
                void runCallAction(endCall);
              }}
              onSendTranscript={submitMockTranscript}
              speechListening={speechListening}
              speechRecognitionSupported={speechToTextMode === "real"
                ? Boolean(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined")
                : Boolean(getSpeechRecognitionConstructor())}
              onStartSpeechInput={startSpeechInput}
              onStopSpeechInput={stopSpeechInput}
              onSpeechLanguageChange={setSpeechLanguage}
            />
          </div>
        </div>

        <div className="history-view" hidden={activePage !== "history"}>
          <CallHistory
            calls={history.items}
            page={history.page}
            limit={history.limit}
            total={history.total}
            loading={historyLoading || detailsLoading}
            error={historyError}
            onPageChange={setHistoryPage}
            onSelectCall={showCallDetails}
            onRetry={() => setHistoryRefresh((value) => value + 1)}
          />
        </div>

        {callDetails && <CallDetailsDialog call={callDetails} onClose={() => setCallDetails(null)} />}

        <footer className="page-footer">
          <span>CALLNOTE <span className="footer-dot">/</span> A QUIETER KIND OF ASSISTANT</span>
          <span>DESIGNED TO KEEP THINGS SIMPLE</span>
        </footer>
      </main>
    </div>
  );
}
