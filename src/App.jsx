import { useEffect, useState } from "react";
import {
  AudioLines,
  Check,
  ChevronDown,
  CircleHelp,
  Mic2,
  Phone,
  PhoneOff,
  Settings2,
  Sparkles,
} from "lucide-react";

const initialMessages = [
  {
    speaker: "caller",
    time: "10:42:08",
    text: "Hi, I’m calling to ask about your appointment availability this week.",
  },
  {
    speaker: "assistant",
    time: "10:42:12",
    text: "Of course. I can help with that. Do you have a day or time in mind?",
  },
  {
    speaker: "caller",
    time: "10:42:18",
    text: "Thursday afternoon would work best for me.",
  },
  {
    speaker: "assistant",
    time: "10:42:22",
    text: "Thursday afternoon — got it. I’ll check what’s available and get right back to you.",
  },
];

const phases = ["Incoming", "Connecting", "Listening", "Speaking"];

function SettingsPanel() {
  const [assistantName, setAssistantName] = useState("Maya");
  const [introduction, setIntroduction] = useState(
    "Hi, thanks for calling. I’m Maya, your virtual assistant. How can I help you today?",
  );
  const [instructions, setInstructions] = useState(
    "Be warm and concise. Ask one question at a time, and make sure the caller feels heard.",
  );
  const [voice, setVoice] = useState("Olivia");
  const [saved, setSaved] = useState(false);

  function saveSettings(event) {
    event.preventDefault();
    setSaved(true);
    window.setTimeout(() => setSaved(false), 2200);
  }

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

      <form className="settings-form" onSubmit={saveSettings}>
        <label className="field">
          <span className="field-label">Assistant name</span>
          <input
            value={assistantName}
            onChange={(event) => setAssistantName(event.target.value)}
            maxLength={40}
            required
          />
        </label>

        <label className="field">
          <span className="field-label">AI introduction</span>
          <textarea
            value={introduction}
            onChange={(event) => setIntroduction(event.target.value)}
            rows={4}
            maxLength={280}
          />
          <span className="field-hint">The first thing callers will hear.</span>
        </label>

        <label className="field">
          <span className="field-label">Custom instructions</span>
          <textarea
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            rows={4}
            maxLength={400}
          />
          <span className="field-hint">Give your assistant a little direction.</span>
        </label>

        <div className="field">
          <span className="field-label">Voice mode</span>
          <div className="mode-choice" aria-label="Voice mode: Friendly">
            <span className="mode-dot" />
            <span>Friendly</span>
            <span className="mode-note">Only mode</span>
          </div>
        </div>

        <label className="field">
          <span className="field-label">Voice selection</span>
          <span className="select-wrap">
            <select value={voice} onChange={(event) => setVoice(event.target.value)}>
              <option>Olivia</option>
              <option>Amelia</option>
              <option>James</option>
              <option>Daniel</option>
            </select>
            <ChevronDown size={16} aria-hidden="true" />
          </span>
        </label>

        <button className={`save-button${saved ? " is-saved" : ""}`} type="submit">
          {saved ? <Check size={16} /> : null}
          {saved ? "Settings saved" : "Save settings"}
        </button>
      </form>

      <div className="privacy-note">
        <CircleHelp size={15} strokeWidth={1.7} />
        <span>Preview only · no calls are placed.</span>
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

function CallPanel() {
  const [callState, setCallState] = useState("incoming");

  useEffect(() => {
    if (callState !== "connecting") return undefined;
    const timer = window.setTimeout(() => setCallState("listening"), 1100);
    return () => window.clearTimeout(timer);
  }, [callState]);

  const activePhase = phases.findIndex((phase) => phase.toLowerCase() === callState);
  const phaseLabel =
    callState === "incoming"
      ? "Incoming call"
      : callState === "connecting"
        ? "Connecting your call"
        : callState === "declined"
          ? "Call declined"
          : "Call in progress";

  function attendCall() {
    if (callState === "incoming") setCallState("connecting");
  }

  function declineCall() {
    if (callState === "incoming") setCallState("declined");
  }

  return (
    <div className="call-column">
      <section className="call-card surface-card" aria-labelledby="call-title">
        <div className="call-topline">
          <div className="call-title-block">
            <span className="eyebrow">LIVE CALL</span>
            <h2 id="call-title">{phaseLabel}</h2>
          </div>
          <span className={`live-badge${callState === "incoming" || callState === "declined" ? " is-muted" : ""}`}>
            <span />
            {callState === "declined" ? "ENDED" : callState === "incoming" ? "WAITING" : "LIVE"}
          </span>
        </div>

        <div className="caller-stage">
          <div className={`avatar-wrap${callState === "listening" ? " is-listening" : ""}`}>
            <Waveform active={callState === "connecting" || callState === "listening"} />
            <div className="caller-avatar" aria-label="Caller avatar">
              <span>JD</span>
            </div>
          </div>
          <h3>Jordan Davis</h3>
          <p className="caller-number">+1 (415) 555-0138</p>
          <div className="call-caption">
            <AudioLines size={14} strokeWidth={1.8} />
            <span>
              {callState === "incoming"
                ? "Calling your assistant"
                : callState === "connecting"
                  ? "Securely connecting…"
                  : callState === "declined"
                    ? "This call was declined"
                    : "Your assistant is listening"}
            </span>
          </div>
        </div>

        <div className="call-actions">
          <button
            className="call-action decline-action"
            type="button"
            onClick={declineCall}
            disabled={callState !== "incoming"}
          >
            <span className="action-icon"><PhoneOff size={17} /></span>
            Decline
          </button>
          <button
            className="call-action attend-action"
            type="button"
            onClick={attendCall}
            disabled={callState !== "incoming"}
          >
            <span className="action-icon"><Phone size={17} /></span>
            {callState === "connecting" ? "Connecting…" : callState === "listening" ? "Connected" : "Attend"}
          </button>
        </div>

        <div className="phase-track" aria-label="Call phases">
          {phases.map((phase, index) => {
            const completed = index < activePhase;
            const current = index === activePhase;
            return (
              <div
                className={`phase${completed ? " is-complete" : ""}${current ? " is-current" : ""}`}
                key={phase}
                aria-current={current ? "step" : undefined}
              >
                <span className="phase-marker">{completed ? <Check size={11} /> : index + 1}</span>
                <span>{phase}</span>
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
          <span className="sample-tag"><span /> Sample</span>
        </div>

        <div className="messages" role="log" aria-live="polite">
          {initialMessages.map((message, index) => (
            <article className={`message ${message.speaker}`} key={`${message.time}-${index}`}>
              <div className="message-meta">
                <span className="message-speaker">
                  {message.speaker === "caller" ? "Caller" : "Maya · AI"}
                </span>
                <time>{message.time}</time>
              </div>
              <p>{message.text}</p>
            </article>
          ))}
          {callState === "listening" && (
            <div className="listening-indicator">
              <span />
              <span />
              <span />
              <span className="listening-label">Listening</span>
            </div>
          )}
        </div>

        <div className="transcript-footnote">
          <Mic2 size={14} />
          <span>Speech is transcribed here in real time</span>
        </div>
      </section>
    </div>
  );
}

export default function App() {
  return (
    <div className="app-shell">
      <header className="site-header">
        <a className="brand" href="#" aria-label="Callnote home">
          <span className="brand-mark"><AudioLines size={18} strokeWidth={2} /></span>
          <span>callnote<span className="brand-period">.</span></span>
        </a>
        <div className="header-context">
          <span className="header-divider" />
          <span>AI call assistant</span>
        </div>
        <div className="header-right">
          <span className="local-indicator"><span /> Local preview</span>
          <span className="header-avatar">M</span>
        </div>
      </header>

      <main className="workspace">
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
          <SettingsPanel />
          <CallPanel />
        </div>

        <footer className="page-footer">
          <span>CALLNOTE <span className="footer-dot">/</span> A QUIETER KIND OF ASSISTANT</span>
          <span>DESIGNED TO KEEP THINGS SIMPLE</span>
        </footer>
      </main>
    </div>
  );
}
